"""El diagnóstico no debe tocar la red sin doble autorización y nunca debe exponer la clave."""
import json
import os
import sys
import unittest
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(__file__)), "tools"))
import diagnostico_twelvedata as D  # noqa: E402
from goldintel.net import FetchError  # noqa: E402

KEY = "CLAVE-DE-PRUEBA-123"


def fake_fetch(url, params):
    ep = url.rsplit("/", 1)[-1]
    assert url.startswith("https://api.twelvedata.com/")
    if ep == "api_usage":
        fake_fetch.n = getattr(fake_fetch, "n", 0) + 1
        return {"timestamp": "x", "current_usage": 1, "plan_limit": 8, "plan_category": "basic",
                "daily_usage": 10 if fake_fetch.n == 1 else 20, "plan_daily_limit": 800}
    if ep == "quote":
        return {"symbol": "XAU/USD", "close": "3781.2", "timestamp": 1765290000, "is_market_open": True, "type": "Commodity"}
    if ep == "price":
        return {"price": "3781.2"}
    if ep == "earliest_timestamp":
        return {"datetime": "2010-01-01", "unix_time": 1262304000}
    if params.get("interval") == "1min" and "start_date" in params:
        return {"code": 403, "status": "error", "message": f"apikey {KEY} — available starting with Grow plan"}
    return {"meta": {"symbol": "XAU/USD", "interval": params["interval"], "type": "Commodity"},
            "values": [{"datetime": "2026-12-09 15:00:00", "open": "1", "high": "1", "low": "1", "close": "1"}],
            "status": "ok"}


class TestDiagnostico(unittest.TestCase):
    def test_dry_run_makes_no_requests(self):
        with mock.patch.object(D, "get_json", side_effect=AssertionError("no debe llamar a la red")), \
             mock.patch.object(D, "run", side_effect=AssertionError("no debe ejecutar")):
            self.assertEqual(D.main([]), 0)
            self.assertEqual(D.main(["--ejecutar"]), 0)                       # falta la 2ª bandera
            self.assertEqual(D.main(["--autorizo-consumo-de-creditos"]), 0)

    def test_requires_typed_authorization(self):
        with mock.patch.dict(os.environ, {"TWELVEDATA_API_KEY": KEY}), \
             mock.patch.object(D, "run", side_effect=AssertionError("no debe ejecutar")):
            self.assertEqual(D.main(["--ejecutar", "--autorizo-consumo-de-creditos"], input_fn=lambda _: "si"), 1)

    def test_report_and_key_never_exposed(self):
        fake_fetch.n = 0
        logs = []
        rep = D.run(KEY, fetch=fake_fetch, clock=lambda: 1765290300, sleep=lambda s: None, log=logs.append)
        txt = json.dumps(rep, ensure_ascii=False)
        self.assertNotIn(KEY, txt)
        self.assertEqual(len(rep["resultados"]), 11)
        self.assertTrue(rep["resultados"]["m1_hace_1_anio"]["posible_restriccion_de_plan"])
        c = "\n".join(rep["conclusiones"])
        self.assertIn("Commodity", c)
        self.assertIn("Créditos consumidos por el diagnóstico: 10", c)
        self.assertIn("1 min de hace 1 año: NO", c)

    def test_network_errors_are_reported_not_raised(self):
        def boom(url, params):
            raise FetchError(f"HTTP 401 apikey={KEY}")
        rep = D.run(KEY, fetch=boom, clock=lambda: 1765290300, sleep=lambda s: None, log=lambda *_: None)
        self.assertNotIn(KEY, json.dumps(rep))
        self.assertFalse(any(r["ok"] for r in rep["resultados"].values()))

    def test_only_get_to_twelvedata_and_small_requests(self):
        for st in D.plan(1765290300):
            self.assertLessEqual(st["params"].get("outputsize", 0), 5)
        self.assertEqual(len(D.plan(0)), 11)


NOW = 1765290300.0                      # instante simulado del diagnóstico
DAY_OPEN = NOW - NOW % 86400             # apertura de la vela diaria (lo que trae `timestamp`)


def quote_fetch(quote: dict, m1_last_open: float | None):
    def fetch(url, params):
        ep = url.rsplit("/", 1)[-1]
        if ep == "quote":
            return quote
        if ep == "time_series" and params.get("interval") == "1min" and "start_date" not in params:
            if m1_last_open is None:
                return {"code": 403, "status": "error", "message": "1min available starting with Grow"}
            vals = [{"datetime": D._iso(m1_last_open - i * 60), "open": "1", "high": "1", "low": "1", "close": "1"}
                    for i in range(5)]                                   # orden por defecto: más reciente primero
            return {"meta": {"symbol": "XAU/USD", "interval": "1min", "type": "Commodity"}, "values": vals, "status": "ok"}
        return fake_fetch(url, params)
    return fetch


def run_with(quote, m1_last_open):
    fake_fetch.n = 0
    rep = D.run(KEY, fetch=quote_fetch(quote, m1_last_open), clock=lambda: NOW, sleep=lambda s: None,
                log=lambda *_: None)
    return rep["resultados"], "\n".join(rep["conclusiones"])


class TestDemora(unittest.TestCase):
    """v0.2.1: la demora se mide con last_quote_at y se verifica con la última vela de 1 minuto."""

    def test_uses_last_quote_at_not_daily_timestamp(self):
        q = {"close": "3781.2", "timestamp": DAY_OPEN, "last_quote_at": NOW - 60, "is_market_open": True}
        res, c = run_with(q, NOW - 120)                     # última vela 1 min abrió hace 2 min, cerró hace 1
        self.assertEqual(res["cotizacion"]["demora_min"], 1.0)
        self.assertEqual(res["cotizacion"]["fuente_demora"], "last_quote_at")
        self.assertEqual(res["cotizacion"]["inicio_vela_quote"], DAY_OPEN)   # se conserva sólo como dato
        self.assertEqual(res["m1_reciente"]["demora_ultima_vela_1min"], 1.0)
        self.assertIn("TIEMPO REAL", c)
        self.assertNotIn(f"{round((NOW - DAY_OPEN) / 60, 1)} min", c)       # nunca la distancia a la vela diaria

    def test_delayed_feed_detected(self):
        q = {"close": "3781.2", "timestamp": DAY_OPEN, "last_quote_at": NOW - 15 * 60, "is_market_open": True}
        res, c = run_with(q, NOW - 16 * 60)
        self.assertIn("DEMORADO ≈ 15.0 min", c)

    def test_missing_last_quote_at_falls_back_to_1min_not_timestamp(self):
        q = {"close": "3781.2", "timestamp": DAY_OPEN, "is_market_open": True}
        res, c = run_with(q, NOW - 120)
        self.assertIsNone(res["cotizacion"]["demora_min"])
        self.assertIn("Demora según last_quote_at: no medible", c)
        self.assertIn("TIEMPO REAL", c)                        # decide la 2ª verificación

    def test_nothing_measurable(self):
        q = {"close": "3781.2", "timestamp": DAY_OPEN, "is_market_open": True}
        res, c = run_with(q, None)
        self.assertIn("NO DETERMINADO", c)

    def test_discrepancy_is_flagged(self):
        q = {"close": "3781.2", "timestamp": DAY_OPEN, "last_quote_at": NOW - 60, "is_market_open": True}
        res, c = run_with(q, NOW - 30 * 60)
        self.assertIn("NO CONCLUYENTE", c)

    def test_market_closed_is_not_called_realtime(self):
        q = {"close": "3781.2", "timestamp": DAY_OPEN, "last_quote_at": NOW - 3000 * 60, "is_market_open": False}
        res, c = run_with(q, NOW - 3001 * 60)
        self.assertIn("Mercado cerrado", c)
        self.assertNotIn("TIEMPO REAL", c)
        self.assertNotIn("DEMORADO", c)

    def test_quote_error_reported(self):
        q = {"code": 403, "status": "error", "message": "plan"}
        res, c = run_with(q, NOW - 120)
        self.assertIn("Precio actual: NO", c)


if __name__ == "__main__":
    unittest.main()
