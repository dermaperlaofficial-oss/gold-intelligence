"""Garantías de seguridad: sin dinero real, sin credenciales, sin dependencias externas."""
import ast
import os
import unittest

import goldintel
from goldintel.net import ALLOWED_HOSTS

PKG = os.path.dirname(goldintel.__file__)
ROOT = os.path.dirname(PKG)
STDLIB_OK = {"__future__", "argparse", "csv", "dataclasses", "datetime", "email", "hashlib", "hmac", "html",
             "http", "json", "math", "os", "random", "re", "sqlite3", "sys", "threading", "time", "traceback",
             "types", "typing", "urllib", "xml", "zlib"}


def py_files(*dirs):
    for d in dirs:
        for base, _, files in os.walk(d):
            for f in files:
                if f.endswith(".py"):
                    yield os.path.join(base, f)


class TestSafety(unittest.TestCase):
    def test_simulation_only_flag(self):
        self.assertTrue(goldintel.SIMULATION_ONLY)

    def test_no_third_party_dependencies(self):
        for path in py_files(PKG, os.path.join(ROOT, "tools")):
            tree = ast.parse(open(path, encoding="utf-8").read())
            for n in ast.walk(tree):
                mods = []
                if isinstance(n, ast.Import):
                    mods = [a.name for a in n.names]
                elif isinstance(n, ast.ImportFrom) and n.level == 0:
                    mods = [n.module]
                for m in mods:
                    top = m.split(".")[0]
                    if top == "cryptography" and path.endswith(os.path.join("goldintel", "crypto.py")):
                        continue   # única dependencia externa, sólo para el cifrado del servidor
                    self.assertTrue(top in STDLIB_OK or top == "goldintel", f"{path}: importa {m}")

    def test_cryptography_version_is_pinned(self):
        req = open(os.path.join(ROOT, "requirements-servidor.txt"), encoding="utf-8").read().split("\n")
        pins = [l.strip() for l in req if l.strip() and not l.strip().startswith("#")]
        self.assertEqual(pins, ["cryptography==50.0.1"])
        for wf in ("bot.yml", "validar.yml"):
            t = open(os.path.join(ROOT, ".github", "workflows", wf), encoding="utf-8").read()
            self.assertIn("pip install --no-cache-dir -r requirements-servidor.txt", t)

    def test_no_order_execution_code(self):
        forbidden = ("order_send", "place_order", "create_order", "MetaTrader5", "oandapy", "ccxt",
                     "/orders", "submit_order")
        for path in py_files(PKG, os.path.join(ROOT, "tools")):
            src = open(path, encoding="utf-8").read()
            for word in forbidden:
                self.assertNotIn(word, src, f"{path} contiene {word}")

    def test_network_allowlist_has_only_data_hosts(self):
        # Datos + Telegram (sólo avisos). Ningún host de broker.
        self.assertEqual(ALLOWED_HOSTS, {"api.twelvedata.com", "api.stlouisfed.org", "www.federalreserve.gov",
                                         "news.google.com", "nfs.faireconomy.media", "api.telegram.org",
                                         "www.fxstreet.com", "www.investing.com"})

    def test_outbound_requests_are_get_only(self):
        src = open(os.path.join(PKG, "net.py"), encoding="utf-8").read()
        self.assertIn('method="GET"', src)
        self.assertNotIn('method="POST"', src)

    def test_env_example_loads_and_is_estimate(self):
        import os as _os
        from unittest import mock
        from goldintel.config import Settings, load_dotenv
        with mock.patch.dict(_os.environ, {}, clear=True):
            load_dotenv(_os.path.join(ROOT, ".env.example"))
            s = Settings.from_env()
        self.assertEqual(s.costs.origin, "ESTIMADO")
        self.assertEqual(s.instrument.min_units, 1.0)

    def test_env_example_has_no_broker_credentials(self):
        txt = open(os.path.join(ROOT, ".env.example"), encoding="utf-8").read().upper()
        for word in ("PASSWORD", "BROKER_", "MT5_", "ACCOUNT_ID", "OANDA"):
            self.assertNotIn(word + "=", txt)


if __name__ == "__main__":
    unittest.main()
