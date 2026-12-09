import json
import os
import tempfile
import threading
import unittest
import urllib.request

from goldintel import fundamentals as F
from goldintel.config import Settings
from goldintel.data import CreditMeter, TwelveData, check_quality, parse_ts
from goldintel.markethours import market_open
from goldintel.models import Candle
from goldintel.net import FetchError, get, redact
from goldintel.paper import PaperTrader
from goldintel.server import serve
from goldintel.store import Store
from goldintel.synthetic import generate
from goldintel.timeframes import resample
from tests.helpers import FETCHED, MON, SRC_TEST, flat_series, relabel

FIX = os.path.join(os.path.dirname(__file__), "fixtures")
NOW_FIX = parse_ts("2026-12-09 15:20:00")


class Clock:
    def __init__(self, t):
        self.t = t
        self.slept = []

    def __call__(self):
        return self.t

    def sleep(self, s):
        self.slept.append(s)
        self.t += s


class TestTwelveDataParsing(unittest.TestCase):
    def payload(self):
        return json.load(open(os.path.join(FIX, "twelvedata_m5.json")))

    def test_parse_with_provenance(self):
        cs = TwelveData.parse(self.payload(), NOW_FIX, "XAU/USD", "5min")
        self.assertEqual(len(cs), 3)
        self.assertEqual(cs[0].ts, parse_ts("2026-12-09 15:00:00"))
        self.assertTrue(all(c.src.startswith("real|twelvedata|XAU/USD 5min sha256:") for c in cs))
        self.assertTrue(all(c.fetched_at == NOW_FIX for c in cs))

    def test_parse_rejections(self):
        with self.assertRaises(FetchError):
            TwelveData.parse({"status": "error", "code": 429, "message": "límite"}, NOW_FIX)
        with self.assertRaises(FetchError):
            TwelveData.parse(self.payload(), NOW_FIX, "XAU/USD", "1min")           # intervalo distinto
        p = self.payload(); p["meta"]["symbol"] = "XAG/USD"
        with self.assertRaises(FetchError):
            TwelveData.parse(p, NOW_FIX)
        with self.assertRaises(FetchError):
            TwelveData.parse(self.payload(), NOW_FIX - 3600, "XAU/USD", "5min")    # velas "del futuro"
        p = self.payload(); p["values"].append(dict(p["values"][0]))
        with self.assertRaises(FetchError):
            TwelveData.parse(p, NOW_FIX, "XAU/USD", "5min")                        # duplicadas


class TestCreditsAndRetries(unittest.TestCase):
    def test_per_minute_and_daily_budget(self):
        clk = Clock(NOW_FIX)
        m = CreditMeter(daily_budget=10, per_minute=3, clock=clk, sleep=clk.sleep)
        for _ in range(3):
            m.acquire()
        self.assertEqual(clk.slept, [])
        m.acquire()                       # la 4ª dentro del mismo minuto espera
        self.assertTrue(clk.slept and clk.slept[0] >= 59)
        for _ in range(6):
            m.acquire()
        with self.assertRaises(FetchError):
            m.acquire()                   # presupuesto diario agotado
        clk.t += 86400
        m.acquire()                       # nuevo día UTC

    def test_meter_persists(self):
        store = Store(":memory:")
        clk = Clock(NOW_FIX)
        CreditMeter(5, 5, store=store, clock=clk, sleep=clk.sleep).acquire()
        m2 = CreditMeter(5, 5, store=store, clock=clk, sleep=clk.sleep)
        self.assertEqual(m2.used_today, 1)

    def test_retry_429_then_ok_and_log_redacts_key(self):
        clk = Clock(NOW_FIX)
        calls, logs = [], []
        ok = json.load(open(os.path.join(FIX, "twelvedata_m5.json")))

        def fetch(url, params):
            calls.append(params)
            return {"status": "error", "code": 429, "message": "Rate limit"} if len(calls) == 1 else ok
        td = TwelveData("CLAVE-SECRETA", CreditMeter(100, 7, clock=clk, sleep=clk.sleep), fetch=fetch,
                        log_sink=logs.append, clock=clk, sleep=clk.sleep)
        cs = td.candles("M5", 3)
        self.assertEqual(len(cs), 3)
        self.assertEqual(len(calls), 2)
        self.assertIn(15, clk.slept)
        self.assertEqual([l["status"] for l in logs], ["error_api_429", "ok"])
        self.assertNotIn("CLAVE-SECRETA", json.dumps(logs))
        self.assertEqual(len(logs[1]["sha256"]), 64)

    def test_permission_error_not_retried(self):
        clk = Clock(NOW_FIX)
        calls = []

        def fetch(url, params):
            calls.append(1)
            return {"status": "error", "code": 403, "message": "available starting with Grow"}
        td = TwelveData("k", CreditMeter(100, 7, clock=clk, sleep=clk.sleep), fetch=fetch, clock=clk, sleep=clk.sleep)
        with self.assertRaises(FetchError) as cm:
            td.candles("M5", 3)
        self.assertIn("403", str(cm.exception))
        self.assertEqual(len(calls), 1)

    def _block(self, end_ts, n=150):
        vals = [{"datetime": __import__("goldintel.data", fromlist=["iso"]).iso(end_ts - i * 300),
                 "open": "3800", "high": "3801", "low": "3799", "close": "3800"} for i in range(n)][::-1]
        return {"meta": {"symbol": "XAU/USD", "interval": "5min"}, "values": vals, "status": "ok"}

    def test_pagination_must_advance(self):
        clk = Clock(NOW_FIX)
        same = self._block(NOW_FIX - 600)
        td = TwelveData("k", CreditMeter(100, 7, clock=clk, sleep=clk.sleep), fetch=lambda u, p: same,
                        clock=clk, sleep=clk.sleep)
        with self.assertRaises(FetchError) as cm:
            td.history("M5", 12, log=lambda *_: None)
        self.assertIn("end_date", str(cm.exception))

    def test_pagination_advances(self):
        clk = Clock(NOW_FIX)
        ends = iter([NOW_FIX - 600, NOW_FIX - 600 - 150 * 300, NOW_FIX - 600 - 300 * 300])
        blocks = {}

        def fetch(url, params):
            n = 150 if len(blocks) < 2 else 20
            blocks[len(blocks)] = params.get("end_date")
            return self._block(next(ends), n)
        td = TwelveData("k", CreditMeter(100, 7, clock=clk, sleep=clk.sleep), fetch=fetch, clock=clk, sleep=clk.sleep)
        cs = td.history("M5", 12, log=lambda *_: None)
        self.assertEqual(len(cs), 320)
        self.assertIsNone(blocks[0])
        self.assertIsNotNone(blocks[1])

    def test_redact(self):
        self.assertEqual(redact({"apikey": "x", "symbol": "XAU/USD"}), {"apikey": "***", "symbol": "XAU/USD"})


class TestNetworkSafety(unittest.TestCase):
    def test_only_allowlisted_https_hosts(self):
        for url in ("https://example.com/x", "http://api.twelvedata.com/time_series",
                    "https://api.broker.com/orders", "https://evil.api.twelvedata.com.attacker.io/"):
            with self.assertRaises(FetchError):
                get(url)


class TestQuality(unittest.TestCase):
    def test_quality(self):
        good = flat_series(80)
        self.assertEqual(check_quality(good, "M5", now=good[-1].ts + 300), [])
        gap = good[:40] + relabel(good[40:], shift=3600)
        self.assertTrue(any("faltan" in x for x in check_quality(gap, "M5")))
        self.assertTrue(any("desactualizados" in x for x in check_quality(good, "M5", now=good[-1].ts + 3 * 3600)))
        bad = good[:-1] + [Candle(good[-1].ts, 3800, 3790, 3810, 3800, src=SRC_TEST, fetched_at=FETCHED)]
        self.assertTrue(any("inconsistente" in x for x in check_quality(bad, "M5")))
        spike = good[:-1] + [Candle(good[-1].ts, 3800, 3900, 3800, 3900, src=SRC_TEST, fetched_at=FETCHED)]
        self.assertTrue(any("salto" in x for x in check_quality(spike, "M5")))
        self.assertEqual(check_quality([], "M5"), ["M5: sin datos"])
        self.assertTrue(any("futura" in x for x in check_quality(good, "M5", now=good[0].ts)))


class TestFundamentals(unittest.TestCase):
    def test_fred_bias(self):
        def fake(url, params):
            sid = params["series_id"]
            up = sid in ("DTWEXBGS", "DFII10", "DGS2")
            obs = [{"date": f"2026-10-{i:02d}", "value": str(100 + (i if up else -i) * 0.1)} for i in range(1, 31)]
            obs.append({"date": "2026-10-31", "value": "."})
            return {"observations": obs}
        bias, items, _ = F.macro_bias(F.fetch_fred("k", fake))
        self.assertLess(bias, -0.3)
        self.assertEqual(len(items), 4)

    def test_rss_and_classification(self):
        items = F.parse_rss(open(os.path.join(FIX, "news.xml"), "rb").read(), "test")
        self.assertEqual(len(items), 3)
        self.assertEqual(items[0]["impact"], "alto")
        self.assertNotIn("<", items[1]["title"])
        self.assertEqual(items[2]["link"], "")          # enlaces no http descartados
        with self.assertRaises(FetchError):
            F.parse_rss(b'<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "b">]><rss/>', "x")

    def test_calendar_blackout(self):
        ev = F.parse_calendar(json.load(open(os.path.join(FIX, "calendar.json"))))
        cpi = next(e for e in ev if e["country"] == "USD")
        self.assertEqual(cpi["ts"], parse_ts("2026-12-09 13:30:00"))
        snap = F.FundamentalSnapshot(events=ev, calendar_ok=True)
        self.assertTrue(snap.blackout(cpi["ts"] - 600)[0])
        self.assertFalse(snap.blackout(cpi["ts"] - 7200)[0])
        eur = next(e for e in ev if e["country"] == "EUR")
        self.assertFalse(snap.blackout(eur["ts"])[0])


class FakeRealProvider:
    """Simula un proveedor real a partir de velas de prueba (etiquetadas 'real' sólo en pruebas)."""
    def __init__(self, base, now_ref):
        self.base, self.now, self.calls = base, now_ref, 0

    def candles(self, tf, n):
        self.calls += 1
        avail = [c for c in self.base if c.ts < self.now[0]]
        return (avail if tf == "M5" else resample(avail, tf))[-n:]


class FailingProvider:
    def candles(self, tf, n):
        raise FetchError("sin conexión")


def _fund(key):
    return F.FundamentalSnapshot(calendar_ok=True, updated=1)


def real_like(days=150, seed=4):
    return relabel(generate(days=days, seed=seed), shift=1767571200 - generate.__globals__["SYNTHETIC_START"])


class TestPaperAndServer(unittest.TestCase):
    def test_paper_cycle_and_failure_stops_entries(self):
        base = real_like()
        now = [base[-2000].ts]
        while not market_open(now[0]):
            now[0] += 300
        store = Store(":memory:")
        tr = PaperTrader(Settings.from_env({}), store, FakeRealProvider(base, now), fund_refresh=_fund,
                         clock=lambda: now[0])
        snap = tr.cycle()
        self.assertEqual(snap["mode"], "paper")
        self.assertEqual(snap["provenance"]["kind"], "real")
        for _ in range(60):
            now[0] += 300
            snap = tr.cycle()
        self.assertEqual(len(tr.main.trades) + len(tr.frac.trades), 0)   # sin validación: no opera
        self.assertIn("account_fractional", snap)
        self.assertEqual(snap["account"]["mode"], "broker")
        self.assertEqual(snap["account_fractional"]["mode"], "fraccional")
        tr.provider = FailingProvider()
        now[0] += 3 * 3600
        while not market_open(now[0]):
            now[0] += 3600
        snap = tr.cycle()
        self.assertEqual(snap["status"]["state"], "DETENIDO")

    def test_no_api_calls_when_market_closed(self):
        base = real_like(30)
        sat = base[-1].ts
        while market_open(sat):
            sat += 3600
        prov = FakeRealProvider(base, [sat])
        tr = PaperTrader(Settings.from_env({}), Store(":memory:"), prov, fund_refresh=_fund, clock=lambda: sat)
        tr.cycle()
        self.assertEqual(prov.calls, 0)

    def test_server_endpoints_and_token(self):
        store = Store(":memory:")
        store.put("snapshot", {"mode": "demo", "status": {"state": "OBSERVANDO"}})
        httpd = serve(store, "127.0.0.1", 0, token="abc")
        port = httpd.server_address[1]
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        try:
            self.assertIn(b"GOLD", urllib.request.urlopen(f"http://127.0.0.1:{port}/").read())
            with self.assertRaises(urllib.error.HTTPError) as cm:
                urllib.request.urlopen(f"http://127.0.0.1:{port}/api/snapshot")
            self.assertEqual(cm.exception.code, 401)
            j = json.loads(urllib.request.urlopen(f"http://127.0.0.1:{port}/api/snapshot?token=abc").read())
            self.assertEqual(j["mode"], "demo")
            urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:{port}/api/kill?token=abc", method="POST"))
            self.assertTrue(store.get("kill_switch"))
        finally:
            httpd.shutdown()


if __name__ == "__main__":
    unittest.main()
