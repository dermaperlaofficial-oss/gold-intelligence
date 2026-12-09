"""Origen obligatorio de los datos y aislamiento de los datos sintéticos."""
import os
import tempfile
import unittest
from unittest import mock

from goldintel import __main__ as cli
from goldintel.backtest import validate_strategy
from goldintel.config import CostModel, FRACTIONAL_INSTRUMENT, RiskLimits, Settings
from goldintel.data import load_csv, save_csv
from goldintel.models import Candle
from goldintel.paper import PaperTrader
from goldintel.provenance import ProvenanceError, check_uniform, kind_of, make
from goldintel.risk import GuardContext
from goldintel.simulator import Simulator
from goldintel.store import Store
from goldintel.strategies import IntradayBreakout
from goldintel.synthetic import SYNTHETIC_START, generate
from goldintel.timeframes import FrameSet
from tests.helpers import FETCHED, MON, SRC_SYN, SRC_TEST, bar, flat_series, relabel
from tests.test_io import FakeRealProvider, _fund, real_like


class TestCandleProvenance(unittest.TestCase):
    def test_source_is_mandatory(self):
        with self.assertRaises(TypeError):
            Candle(MON, 1, 2, 0, 1)
        with self.assertRaises(TypeError):
            Candle(MON, 1, 2, 0, 1, src=SRC_TEST)        # falta fetched_at
        with self.assertRaises(ProvenanceError):
            check_uniform([Candle(MON, 1, 2, 0, 1, src="", fetched_at=FETCHED)])
        with self.assertRaises(ProvenanceError):
            check_uniform([Candle(MON, 1, 2, 0, 1, src=SRC_TEST, fetched_at=0)])
        with self.assertRaises(ProvenanceError):
            kind_of("inventado|x|y")
        with self.assertRaises(ProvenanceError):
            make("real", "a|b", "c")

    def test_no_mixing(self):
        with self.assertRaises(ProvenanceError):
            check_uniform(flat_series(3) + flat_series(3, src=SRC_SYN))
        with self.assertRaises(ProvenanceError):
            FrameSet(flat_series(100), {"H1": flat_series(10, src=SRC_SYN)})

    def test_simulator_refuses_source_switch(self):
        s = Simulator("t", RiskLimits(), FRACTIONAL_INSTRUMENT, CostModel())
        s.on_bar(bar(MON, 1, 2, 0, 1))
        with self.assertRaises(ProvenanceError):
            s.on_bar(bar(MON + 300, 1, 2, 0, 1, src=SRC_SYN))

    def test_trades_and_reports_carry_origin(self):
        fs = FrameSet(real_like(90, seed=3))
        r = validate_strategy(fs, IntradayBreakout(), RiskLimits(), CostModel())
        self.assertEqual(r["data_kind"], "real")
        self.assertEqual(r["cost_origin"], "ESTIMADO")
        for t in r["oos_trades"]:
            self.assertTrue(t["data_source"].startswith("real|"))
            self.assertEqual(t["account_mode"], "fraccional")


class TestSyntheticIsolation(unittest.TestCase):
    def test_synthetic_dates_are_impossible(self):
        cs = generate(days=3)
        self.assertGreaterEqual(cs[0].ts, SYNTHETIC_START)
        self.assertTrue(all(kind_of(c.src) == "synthetic" for c in cs))
        with self.assertRaises(ValueError):
            generate(days=3, start_ts=MON)

    def test_real_store_rejects_synthetic(self):
        st = Store(":memory:", purpose="real")
        with self.assertRaises(ProvenanceError):
            st.upsert_candles("M5", generate(days=1))
        st.upsert_candles("M5", flat_series(5))
        back = st.load_candles("M5")
        self.assertEqual((back[0].src, back[0].fetched_at), (SRC_TEST, FETCHED))

    def test_store_purpose_is_fixed(self):
        with tempfile.TemporaryDirectory() as d:
            p = os.path.join(d, "x.db")
            Store(p, purpose="demo")
            with self.assertRaises(ProvenanceError):
                Store(p, purpose="real")

    def test_paper_refuses_demo_store(self):
        with self.assertRaises(ProvenanceError):
            PaperTrader(Settings.from_env({}), Store(":memory:", purpose="demo"), None)

    def test_paper_rejects_synthetic_provider(self):
        syn = generate(days=40, seed=2)
        now = [syn[-500].ts]
        st = Store(":memory:")
        tr = PaperTrader(Settings.from_env({}), st, FakeRealProvider(syn, now), fund_refresh=_fund,
                         clock=lambda: now[0])
        snap = tr.cycle()
        self.assertEqual(snap["status"]["state"], "DETENIDO")
        self.assertEqual(st.count_candles("M5"), 0)          # nada sintético quedó guardado
        self.assertTrue(any("rechazados" in d["message"] for d in st.decisions(20)))

    def test_paper_rejects_external_csv_data_live(self):
        ext = relabel(real_like(20), src=make("external", "csv", "sha256:abc x.csv"))
        now = [ext[-100].ts]
        st = Store(":memory:")
        tr = PaperTrader(Settings.from_env({}), st, FakeRealProvider(ext, now), fund_refresh=_fund,
                         clock=lambda: now[0])
        tr.cycle()
        self.assertEqual(st.count_candles("M5"), 0)

    def test_paper_ignores_synthetic_validation(self):
        st = Store(":memory:")
        st.put("validation", {"reports": [], "active": "intraday", "data_kind": "synthetic"})
        tr = PaperTrader(Settings.from_env({}), st, None, fund_refresh=_fund)
        self.assertIsNone(tr.active)

    def test_csv_provenance(self):
        with tempfile.TemporaryDirectory() as d:
            p = os.path.join(d, "syn.csv")
            save_csv(p, generate(days=2))
            back = load_csv(p)
            self.assertEqual(check_uniform(back), "synthetic")
            # CSV sin columna source → EXTERNO con hash del archivo
            q = os.path.join(d, "ext.csv")
            with open(q, "w") as fh:
                fh.write("timestamp,open,high,low,close\n2026-01-05 08:00:00,3800,3801,3799,3800\n")
            e = load_csv(q)
            self.assertTrue(e[0].src.startswith("external|csv|sha256:"))
            # un CSV "real" con fechas en 2099 es imposible
            r = os.path.join(d, "fake_real.csv")
            save_csv(r, relabel(generate(days=1)))
            with self.assertRaises(ProvenanceError):
                load_csv(r)

    def test_cli_backtest_refuses_synthetic_csv(self):
        with tempfile.TemporaryDirectory() as d:
            p = os.path.join(d, "syn.csv")
            save_csv(p, generate(days=2))
            with mock.patch.dict(os.environ, {"DB_PATH": os.path.join(d, "gold.db")}):
                self.assertEqual(cli.main(["backtest", "--csv", p]), 2)
                st = Store(os.path.join(d, "gold.db"))
                self.assertIsNone(st.get("validation"))

    def test_demo_uses_separate_database(self):
        with tempfile.TemporaryDirectory() as d:
            with mock.patch.dict(os.environ, {"DB_PATH": os.path.join(d, "gold.db")}):
                self.assertEqual(cli.main(["demo", "--days", "40", "--export", os.path.join(d, "p.html")]), 0)
            self.assertTrue(os.path.exists(os.path.join(d, "demo.db")))
            self.assertFalse(os.path.exists(os.path.join(d, "gold.db")))
            html = open(os.path.join(d, "p.html"), encoding="utf-8").read()
            self.assertIn("synthetic|generador", html)


if __name__ == "__main__":
    unittest.main()
