"""Demora de datos y ejecución: ninguna orden simulada se ejecuta a un precio anterior al momento
en que el bot pudo actuar (v0.3.3)."""
import json
import unittest

from goldintel import fundamentals as F
from goldintel.backtest import run_backtest
from goldintel.config import CostModel, FRACTIONAL_INSTRUMENT, RiskLimits, Settings
from goldintel.markethours import market_open
from goldintel.models import LONG, Signal
from goldintel.paper import PaperTrader
from goldintel.risk import GuardContext
from goldintel.simulator import Simulator
from goldintel.store import Store
from goldintel.strategies import IntradayBreakout
from goldintel.timeframes import FrameSet
from tests.helpers import MON, bar
from tests.test_io import FakeRealProvider, real_like


def sig(ts=MON, hold=7200, eod=False):
    return Signal("test", LONG, ts, 3800.0, 3790.0, 3820.0, "prueba", hold, eod)


def sim(**kw):
    return Simulator("t", RiskLimits(), FRACTIONAL_INSTRUMENT, CostModel(), **kw)


def entries_respect_orders(journal_items):
    """Cada ENTRADA ocurre en o después del 'listo' de la ORDEN que la originó."""
    ready = {}
    for d in journal_items:
        acct = d.data.get("account")
        if d.kind == "ORDEN" and "ready" in d.data and "id" not in d.data:
            ready[acct] = d.data["ready"]
        elif d.kind == "ENTRADA":
            if d.ts < ready.get(acct, 0):
                return False
    return True


class TestEntryDelay(unittest.TestCase):
    def test_no_fill_before_ready_then_fill_at_first_open_after(self):
        s = sim(latency_sec=600)
        self.assertTrue(s.submit(sig(), MON, GuardContext()))
        s.on_bar(bar(MON, 3800, 3801, 3799, 3800))            # 0 min: demasiado pronto
        s.on_bar(bar(MON + 300, 3801, 3802, 3800, 3801))      # 5 min: demasiado pronto
        self.assertIsNone(s.position)
        s.on_bar(bar(MON + 600, 3801.5, 3802, 3801, 3801.5))  # 10 min: primer precio posible
        self.assertIsNotNone(s.position)
        self.assertEqual(s.position.entry_ts, MON + 600)
        self.assertAlmostEqual(s.position.entry_price, 3801.5 + 0.15 + 0.10)   # a ese precio, no al de la señal

    def test_late_price_that_ruins_reward_risk_is_rejected(self):
        s = sim(latency_sec=600)
        s.submit(sig(), MON, GuardContext())
        s.on_bar(bar(MON + 600, 3805, 3806, 3804, 3805))       # el precio ya corrió hacia el objetivo
        self.assertIsNone(s.position)
        self.assertIn("beneficio/riesgo", s.journal.items[-1].message)

    def test_ready_floor_is_wall_clock(self):
        s = sim()
        s.ready_floor = MON + 900                              # el bot recién supo de la señal 15 min después
        s.submit(sig(), MON, GuardContext())
        for k in range(3):
            s.on_bar(bar(MON + 300 * k, 3800, 3801, 3799, 3800))
        self.assertIsNone(s.position)                          # nunca a precios del pasado
        s.on_bar(bar(MON + 900, 3800.5, 3801, 3800, 3800.5))
        self.assertEqual(s.position.entry_ts, MON + 900)

    def test_order_expires_if_no_price_soon_after_ready(self):
        s = sim(latency_sec=600)
        s.submit(sig(), MON, GuardContext())
        s.on_bar(bar(MON + 600 + 3600, 3800, 3801, 3799, 3800))   # hueco de una hora
        self.assertIsNone(s.position)
        self.assertEqual(s.rejections, 1)

    def test_pending_ready_survives_between_runs(self):
        s = sim(latency_sec=600)
        s.submit(sig(), MON, GuardContext())
        s2 = sim(latency_sec=600)
        s2.load_dict(json.loads(json.dumps(s.to_dict())))
        s2.on_bar(bar(MON + 300, 3800, 3801, 3799, 3800))
        self.assertIsNone(s2.position)
        s2.on_bar(bar(MON + 600, 3800, 3801, 3799, 3800))
        self.assertIsNotNone(s2.position)


class TestExitDelay(unittest.TestCase):
    def open_position(self, s, t=MON):
        s.submit(sig(ts=t, hold=600), t, GuardContext())
        s.on_bar(bar(t + s.latency_sec, 3800, 3801, 3799, 3800))
        self.assertIsNotNone(s.position)

    def test_time_exit_executes_after_ready_at_next_open(self):
        s = sim(latency_sec=600)
        self.open_position(s)
        t = MON + 600
        s.on_bar(bar(t + 300, 3800, 3801, 3799, 3800))           # 10 min de tenencia: se decide salir
        self.assertIsNotNone(s.pending_exit)
        s.on_bar(bar(t + 600, 3802, 3803, 3801, 3802))           # todavía no "listo"
        self.assertIsNotNone(s.position)
        s.on_bar(bar(t + 1200, 3804, 3805, 3803, 3804))          # primer precio posterior
        tr = s.trades[0]
        self.assertEqual((tr.exit_reason, tr.exit_ts), ("tiempo máximo", t + 1200))
        self.assertAlmostEqual(tr.exit_price, 3804 - 0.15 - 0.10)

    def test_stop_still_active_while_exit_pending(self):
        s = sim(latency_sec=600)
        self.open_position(s)
        t = MON + 600
        s.on_bar(bar(t + 300, 3800, 3801, 3799, 3800))
        s.on_bar(bar(t + 600, 3800, 3801, 3780, 3785))           # toca el stop antes de poder salir
        self.assertEqual(s.trades[0].exit_reason, "stop")

    def test_session_end_is_anticipated(self):
        late = MON + 182 * 86400 + 12 * 3600 + 10 * 60          # julio 20:10 UTC = 16:10 NY
        s = sim(latency_sec=600, exit_lead_sec=1800)
        s.submit(sig(ts=late, hold=8 * 3600, eod=True), late, GuardContext())
        s.on_bar(bar(late + 600, 3800, 3801, 3799, 3800))        # entra 16:20 NY
        s.on_bar(bar(late + 900, 3800, 3801, 3799, 3800))        # cierre 16:30 NY: con 30 min de anticipación
        self.assertIsNotNone(s.pending_exit)
        self.assertEqual(s.pending_exit[0], "fin de jornada")

    def test_pending_exit_persists(self):
        s = sim(latency_sec=600)
        self.open_position(s)
        s.on_bar(bar(MON + 900, 3800, 3801, 3799, 3800))
        s2 = sim(latency_sec=600)
        s2.load_dict(json.loads(json.dumps(s.to_dict())))
        self.assertEqual(s2.pending_exit, s.pending_exit)


class TestEndToEnd(unittest.TestCase):
    def test_backtest_fills_respect_latency(self):
        fs = FrameSet(real_like(90, seed=3))
        b = run_backtest(fs, IntradayBreakout(), RiskLimits(), FRACTIONAL_INSTRUMENT, CostModel(), latency_sec=600)
        self.assertTrue(b.trades)
        self.assertTrue(entries_respect_orders(b.journal.items))
        z = run_backtest(fs, IntradayBreakout(), RiskLimits(), FRACTIONAL_INSTRUMENT, CostModel(), latency_sec=0)
        self.assertNotEqual([t.entry_price for t in b.trades][:5], [t.entry_price for t in z.trades][:5])

    def test_paper_never_fills_before_the_cycle_that_decided(self):
        base = real_like(150, seed=4)
        now = [base[-3000].ts]
        while not market_open(now[0]):
            now[0] += 300
        tr = PaperTrader(Settings.from_env({}), Store(":memory:"), FakeRealProvider(base, now),
                         fund_refresh=lambda k: F.FundamentalSnapshot(calendar_ok=True, updated=1), clock=lambda: now[0])
        for k in range(300):
            tr.cycle()
            now[0] += 300 if k % 3 else 900        # ciclos irregulares, como GitHub con demoras
        trades = [t for s in tr.shadows.values() for t in s.trades]
        self.assertTrue(trades)
        for s in tr.shadows.values():
            self.assertTrue(entries_respect_orders(s.journal.items))

    def test_settings_latency(self):
        self.assertEqual(Settings.from_env({}).execution_latency_sec, 600)
        self.assertEqual(Settings.from_env({"EXECUTION_LATENCY_SEC": "60"}).execution_latency_sec, 300)


if __name__ == "__main__":
    unittest.main()
