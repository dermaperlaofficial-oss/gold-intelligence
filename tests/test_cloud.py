"""Versión en la nube: cifrado, avisos por Telegram, ciclo único y flujos de GitHub Actions."""
import contextlib
import io
import json
import os
import shutil
import subprocess
import unittest

from goldintel import fundamentals as F
from goldintel.__main__ import run_cycle_once
from goldintel.config import CostModel, FRACTIONAL_INSTRUMENT, RiskLimits, Settings
from goldintel.markethours import market_open
from goldintel.models import LONG, Signal
from goldintel.notify import Telegram, collect, split, why_not_trading
from goldintel.risk import GuardContext
from goldintel.simulator import Simulator
from goldintel.store import Store
from tests.helpers import MON, bar
from tests.test_io import FakeRealProvider, real_like

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
KEY = "clave-del-panel-de-prueba-123"


class FakeTG:
    enabled = True

    def __init__(self):
        self.out = []

    def send(self, m):
        self.out.append(m)
        return True


def cycles(n, seed=4, tg=None, news=None):
    base = real_like(150, seed=seed)
    now = [base[-3000].ts]
    while not market_open(now[0]):
        now[0] += 300
    st, tg = Store(":memory:"), tg or FakeTG()
    fund = lambda k: F.FundamentalSnapshot(calendar_ok=True, updated=int(now[0]), news=news(now[0]) if news else [])
    snap = None
    for _ in range(n):
        with contextlib.redirect_stdout(io.StringIO()):
            snap = run_cycle_once(Settings.from_env({}), st, FakeRealProvider(base, now), None, telegram=tg,
                                  clock=lambda: now[0], fund_refresh=fund)
        now[0] += 300
    return st, tg, snap


class TestCryptoMoved(unittest.TestCase):
    def test_cipher_tests_live_in_test_crypto(self):
        from goldintel.crypto import MAGIC
        self.assertEqual(MAGIC, b"GI2")   # detalle completo en tests/test_crypto.py


class TestTelegram(unittest.TestCase):
    def test_send_uses_get_to_telegram_and_splits(self):
        calls = []
        tg = Telegram("123:ABC", "999", fetch=lambda url, p: calls.append((url, p)) or {"ok": True})
        self.assertTrue(tg.send("a" * 9000))
        self.assertEqual(len(calls), 3)
        self.assertTrue(all(u.startswith("https://api.telegram.org/bot") for u, _ in calls))
        self.assertTrue(all(p["chat_id"] == "999" for _, p in calls))
        self.assertFalse(Telegram("", "").enabled)
        self.assertTrue(all(len(x) <= 3900 for x in split("línea\n" * 3000)))


class TestNotifications(unittest.TestCase):
    def test_first_run_and_hourly_and_no_secrets(self):
        st, tg, snap = cycles(30)
        self.assertTrue(tg.out[0].startswith("🚀"))
        hourly = [m for m in tg.out if m.startswith("📊")]
        self.assertGreaterEqual(len(hourly), 2)
        self.assertLessEqual(len(hourly), 4)                       # una por hora, no por ciclo
        self.assertTrue(any("Por qué no opera" in m for m in hourly))
        txt = "\n".join(tg.out)
        for secret in ("TWELVEDATA_API_KEY", "apikey", "PANEL_KEY", "bot123"):
            self.assertNotIn(secret, txt)

    def test_opportunities_shadows_and_trends(self):
        st, tg, snap = cycles(300)
        kinds = {m.split()[0] for m in tg.out}
        self.assertIn("🔍", kinds)                                 # oportunidades detectadas/descartadas
        self.assertIn("🧪", kinds)                                 # operaciones de cuentas sombra
        self.assertIn("📈", kinds)                                 # cambios de tendencia
        opp = next(m for m in tg.out if m.startswith("🔍"))
        self.assertIn("descartada", opp)
        self.assertIn("validación", opp)                           # explica por qué no se ejecuta
        self.assertLess(len(tg.out), 300)                          # agrupa: no un aviso por ciclo

    def test_news_sent_once(self):
        news = lambda now: [{"title": "FOMC rate decision: Fed holds rates", "impact": "alto", "ts": int(now) - 600,
                             "source": "Fed", "tags": ["Fed / tasas"]}]
        st, tg, snap = cycles(6, news=news)
        self.assertEqual(sum(1 for m in tg.out if m.startswith("📰")), 1)

    def test_status_change_and_errors(self):
        snap = {"status": {"state": "OBSERVANDO", "reason": "x"}, "analysis": {"timeframes": []}, "price": {"last": 1},
                "generated_at": MON}
        msgs, st = collect(snap, [], {}, {}, MON)
        snap2 = dict(snap, status={"state": "DETENIDO", "reason": "fallo al obtener precios"})
        msgs2, st2 = collect(snap2, [{"id": 1, "ts": MON, "kind": "BLOQUEO", "strategy": "sistema",
                                       "message": "Error interno", "data": {}}], {}, st, MON + 300)
        self.assertTrue(any("OBSERVANDO → DETENIDO" in m for m in msgs2))
        self.assertTrue(any(m.startswith("⚠️ BLOQUEO") for m in msgs2))

    def test_why_not_trading_explains_each_strategy(self):
        snap = {"status": {"state": "OBSERVANDO", "reason": "sin evidencia"}, "active_strategy": None,
                "analysis": {"timeframes": [{"tf": "H1", "trend": "alcista", "trend_dir": 1},
                                            {"tf": "H4", "trend": "lateral / sin tendencia clara", "trend_dir": 0}]},
                "protections": [{"name": "Mercado abierto", "ok": False, "detail": "Cerrado"}]}
        out = "\n".join(why_not_trading(snap))
        for word in ("scalping", "intraday", "swing", "sin tendencia clara en H4", "no validada", "Mercado abierto"):
            self.assertIn(word, out)


class TestCloudCycle(unittest.TestCase):
    def test_pending_order_survives_between_runs(self):
        s = Simulator("t", RiskLimits(), FRACTIONAL_INSTRUMENT, CostModel())
        sig = Signal("test", LONG, MON, 3800.0, 3790.0, 3820.0, "prueba", 7200)
        self.assertTrue(s.submit(sig, MON, GuardContext()))
        s2 = Simulator("t", RiskLimits(), FRACTIONAL_INSTRUMENT, CostModel())
        s2.load_dict(json.loads(json.dumps(s.to_dict())))       # como entre dos ejecuciones de GitHub
        s2.on_bar(bar(MON, 3800, 3801, 3799, 3800))
        self.assertIsNotNone(s2.position)

    def test_state_persists_and_db_stays_small(self):
        st, tg, snap = cycles(60)
        self.assertIsNotNone(st.get("notify_state"))
        self.assertGreater(st.get("notify_last_id"), 0)
        self.assertIsNotNone(st.get("h1_next"))
        self.assertLessEqual(st.count_candles("M5"), 9000)


class TestWorkflows(unittest.TestCase):
    def read(self, name):
        return open(os.path.join(ROOT, ".github", "workflows", name), encoding="utf-8").read()

    def test_no_secret_is_printed(self):
        for f in os.listdir(os.path.join(ROOT, ".github", "workflows")):
            t = self.read(f)
            for var in ("TWELVEDATA_API_KEY", "TELEGRAM_BOT_TOKEN", "PANEL_KEY", "FRED_API_KEY"):
                self.assertNotIn(f"echo ${var}", t)
                self.assertNotIn(f"echo \"${var}", t)

    def test_credit_consuming_workflows_require_authorization(self):
        for f in ("diagnostico.yml", "validar.yml"):
            t = self.read(f)
            self.assertIn("inputs.autorizacion == 'AUTORIZO'", t)
            self.assertNotIn("schedule", t)

    def test_bot_publishes_only_encrypted_files(self):
        t = self.read("bot.yml")
        self.assertIn("git add gold.db.enc snapshot.enc", t)
        self.assertIn("rm -f pub/snapshot.json", t)
        self.assertIn("test ${#PANEL_KEY} -ge 16", t)

    def test_pages_copy_matches_panel(self):
        a = open(os.path.join(ROOT, "docs", "index.html"), encoding="utf-8").read()
        b = open(os.path.join(ROOT, "goldintel", "web", "index.html"), encoding="utf-8").read()
        self.assertEqual(a, b)


if __name__ == "__main__":
    unittest.main()


class TestFirstCycleLimits(unittest.TestCase):
    def test_first_cycle_snapshot_shows_real_limits(self):
        st, tg, snap = cycles(1)
        detail = {p["name"]: p["detail"] for p in snap["protections"]}
        self.assertIn("de 5.00", detail["Pérdida diaria"])
        self.assertIn("de 15.00", detail["Pérdida semanal"])
        self.assertTrue(next(p for p in snap["protections"] if p["name"] == "Pérdida diaria")["ok"])
