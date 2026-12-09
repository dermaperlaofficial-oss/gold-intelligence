import unittest
from collections import defaultdict

from goldintel import indicators as ind
from goldintel.backtest import degradation, run_backtest, select_strategy, validate_strategy
from goldintel.config import CostModel, FRACTIONAL_INSTRUMENT, Instrument, RiskLimits, RESEARCH_INSTRUMENT
from goldintel.synthetic import SYNTHETIC_START
from goldintel.markethours import trading_day_key, trading_week_key
from goldintel.metrics import compute
from goldintel.models import Candle
from goldintel.strategies import ALL_STRATEGIES, IntradayBreakout
from goldintel.synthetic import generate
from goldintel.timeframes import FrameSet, resample
from tests.helpers import MON, SRC_TEST, FETCHED, relabel


class TestIndicators(unittest.TestCase):
    def test_ema_constant(self):
        e = ind.ema([5.0] * 30, 10)
        self.assertIsNone(e[8])
        self.assertAlmostEqual(e[9], 5.0)
        self.assertAlmostEqual(e[-1], 5.0)

    def test_ema_known(self):
        e = ind.ema([1, 2, 3, 4], 3)
        self.assertAlmostEqual(e[2], 2.0)
        self.assertAlmostEqual(e[3], 3.0)

    def test_atr_rsi(self):
        h = [11.0] * 20; l = [9.0] * 20; c = [10.0] * 20
        self.assertAlmostEqual(ind.atr(h, l, c, 14)[-1], 2.0)
        self.assertEqual(ind.rsi(list(range(30)), 14)[-1], 100.0)
        self.assertEqual(ind.rsi(list(range(30, 0, -1)), 14)[-1], 0.0)

    def test_donchian_excludes_current(self):
        hi, lo = ind.donchian_prev([1, 2, 3, 10], [1, 2, 3, 0], 3)
        self.assertEqual(hi[3], 3)
        self.assertEqual(lo[3], 1)


class TestTimeframes(unittest.TestCase):
    def test_resample(self):
        base = [Candle(MON + i * 300, 1 + i, 2 + i, 0 + i, 1.5 + i, src=SRC_TEST, fetched_at=FETCHED) for i in range(12)]
        h1 = resample(base, "H1")
        self.assertEqual(len(h1), 1)
        self.assertEqual((h1[0].o, h1[0].h, h1[0].l, h1[0].c), (1, 13, 0, 12.5))

    def test_no_lookahead_completion(self):
        base = [Candle(MON + i * 300, 1, 2, 0, 1, src=SRC_TEST, fetched_at=FETCHED) for i in range(30)]
        fs = FrameSet(base)
        self.assertEqual(fs.comp["H1"][10], -1)   # la primera hora aún no terminó
        self.assertEqual(fs.comp["H1"][11], 0)    # termina con la vela 11 (08:55-09:00)
        self.assertTrue(fs.event("H1", 11))
        self.assertFalse(fs.event("H1", 12))

    def test_future_changes_do_not_alter_past_decisions(self):
        base = generate(days=60, seed=5)
        cut = int(len(base) * 0.8)
        altered = base[:cut] + [Candle(c.ts, c.o * 1.3, c.h * 1.3, c.l * 1.3, c.c * 1.3, src=c.src, fetched_at=c.fetched_at) for c in base[cut:]]
        s = IntradayBreakout()
        a = run_backtest(FrameSet(base), s, RiskLimits(), RESEARCH_INSTRUMENT, CostModel(), end=cut - 200)
        b = run_backtest(FrameSet(altered), s, RiskLimits(), RESEARCH_INSTRUMENT, CostModel(), end=cut - 200)
        self.assertEqual([(t.entry_ts, round(t.net_pnl, 6)) for t in a.trades],
                         [(t.entry_ts, round(t.net_pnl, 6)) for t in b.trades])


class TestBacktest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.base = relabel(generate(days=150, seed=21), shift=1767571200 - SYNTHETIC_START)  # mismas velas, etiquetadas como datos de prueba
        cls.fs = FrameSet(cls.base)

    def test_invariants_all_strategies(self):
        L = RiskLimits()
        for st in ALL_STRATEGIES:
            sim = run_backtest(self.fs, st, L, FRACTIONAL_INSTRUMENT, CostModel())
            # saldo = inicial + suma de netos
            self.assertAlmostEqual(sim.account.equity, 1000 + sum(t.net_pnl for t in sim.trades), places=6)
            # nunca más de una posición a la vez
            for a, b in zip(sim.trades, sim.trades[1:]):
                self.assertGreaterEqual(b.entry_ts, a.exit_ts)
            # pérdida por operación acotada por el riesgo (tolerancia: gaps y swap)
            eq = 1000.0
            gap_days = set()
            for t in sim.trades:
                # 0,25% de min(capital vigente, inicial): nunca más de USD 2,50
                self.assertLessEqual(t.risk_usd, min(eq, 1000) * 0.0025 + 1e-6)
                if "gap" in t.exit_reason:
                    gap_days.add(trading_day_key(t.exit_ts))
                else:   # sin gaps, la pérdida nunca supera el riesgo planificado
                    self.assertGreaterEqual(t.net_pnl, -t.risk_usd - 1e-6, (st.key, t.exit_reason))
                eq += t.net_pnl
            # límites diarios y semanales
            day, week = defaultdict(float), defaultdict(float)
            for t in sim.trades:
                day[trading_day_key(t.exit_ts)] += t.net_pnl
                week[trading_week_key(t.exit_ts)] += t.net_pnl
            for k, v in day.items():
                if k not in gap_days:
                    self.assertGreaterEqual(v, -5.0 - 1e-6, (st.key, k))   # 0,5% de 1.000
            self.assertGreaterEqual(min(week.values(), default=0), -15.0 * 1.05, st.key)
            # nunca más de 4 operaciones por día
            per_day = defaultdict(int)
            for t in sim.trades:
                per_day[trading_day_key(t.entry_ts)] += 1
            self.assertLessEqual(max(per_day.values(), default=0), 4)
            # costos siempre aplicados
            for t in sim.trades:
                self.assertGreater(t.spread_cost + t.commission, 0)

    def test_real_min_lot_blocks_everything_with_1000usd(self):
        sim = run_backtest(self.fs, IntradayBreakout(), RiskLimits(), Instrument(), CostModel())
        self.assertEqual(len(sim.trades), 0)
        self.assertGreater(sim.rejections, 0)

    def test_validation_report_and_selection(self):
        reps = [validate_strategy(self.fs, s, RiskLimits(), CostModel()) for s in ALL_STRATEGIES]
        for r in reps:
            self.assertIn("out_of_sample", r)
            self.assertTrue(r["reasons"])
            self.assertEqual(len(r["folds"]), 4)
        chosen = select_strategy(reps)
        if chosen:
            self.assertTrue(chosen["passed"])
        self.assertIsNone(select_strategy([dict(r, passed=False) for r in reps]))

    def test_unvalidated_strategy_never_trades(self):
        sim = run_backtest(self.fs, IntradayBreakout(), RiskLimits(), RESEARCH_INSTRUMENT, CostModel(), validated=False)
        self.assertEqual(len(sim.trades), 0)


class TestMetricsAndDegradation(unittest.TestCase):
    class T:
        def __init__(self, r):
            self.net_pnl, self.r_multiple, self.gross_pnl = r * 2.5, r, r * 2.5 + 0.5
            self.spread_cost, self.slippage_cost, self.commission, self.swap = 0.3, 0.1, 0.1, 0.0

    def test_metrics(self):
        m = compute([self.T(1.5), self.T(-1), self.T(-1), self.T(1.5)], 1000)
        self.assertEqual(m["trades"], 4)
        self.assertAlmostEqual(m["win_rate"], 50)
        self.assertAlmostEqual(m["expectancy_r"], 0.25)
        self.assertAlmostEqual(m["profit_factor"], 1.5)
        self.assertAlmostEqual(m["max_dd_usd"], 5.0)

    def test_degradation(self):
        bad = [self.T(-1)] * 15 + [self.T(0.5)] * 5
        deg, why = degradation(bad, 0.3)
        self.assertTrue(deg, why)
        ok, _ = degradation([self.T(1), self.T(-1)] * 10, 0.0)
        self.assertFalse(ok)
        few, msg = degradation([self.T(-1)] * 5, 0.3)
        self.assertFalse(few)


if __name__ == "__main__":
    unittest.main()
