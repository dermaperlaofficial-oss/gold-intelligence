import dataclasses
import os
import tempfile
import unittest

from goldintel.config import (BROKER, FRACTIONAL, FRACTIONAL_INSTRUMENT, HARD_CAPS, ConfigError, CostModel,
                              Instrument, RiskLimits, Settings, costs_from_env, load_dotenv)
from goldintel.costs import Costs
from goldintel.markethours import market_open, trading_day_key, is_expected_gap
from goldintel.models import LONG, SHORT, Signal
from goldintel.risk import Account, GuardContext, RiskGuard
from goldintel.simulator import Simulator
from tests.helpers import MON, bar


def sig(side=LONG, ref=3800.0, stop=3790.0, target=3820.0, ts=MON, hold=7200, eod=False):
    return Signal("test", side, ts, ref, stop, target, "prueba", hold, eod)


FINE = Instrument(min_lot=0.001, lot_step=0.001)   # 0,1 oz (mínimo admitido en modo broker)


class TestConfig(unittest.TestCase):
    def test_defaults_match_requirements(self):
        L = RiskLimits()
        self.assertEqual((L.initial_capital, L.risk_per_trade_pct, L.daily_loss_pct, L.weekly_loss_pct,
                          L.max_open_positions), (1000.0, 0.25, 0.5, 1.5, 1))

    def test_limits_are_immutable(self):
        L = RiskLimits()
        with self.assertRaises(dataclasses.FrozenInstanceError):
            L.risk_per_trade_pct = 5.0
        with self.assertRaises(TypeError):
            HARD_CAPS["risk_per_trade_pct"] = 5.0

    def test_cannot_exceed_hard_caps(self):
        for kw in ({"risk_per_trade_pct": 0.5}, {"daily_loss_pct": 1}, {"weekly_loss_pct": 2},
                   {"max_open_positions": 2}, {"risk_per_trade_pct": 0}, {"max_cost_to_risk": 0.5},
                   {"min_net_reward_risk": 1.0}, {"max_consecutive_losses": 4}, {"max_trades_per_day": 5},
                   {"max_total_drawdown_pct": 6}, {"max_spread_mult": 3}, {"loss_overrun_tolerance": 0.2},
                   {"risk_per_trade_pct": float("nan")}, {"initial_capital": -1}):
            with self.assertRaises(ConfigError, msg=str(kw)):
                RiskLimits(**kw)
        RiskLimits(risk_per_trade_pct=0.1, max_trades_per_day=2)  # más estricto sí se permite

    def test_rejects_broker_credentials(self):
        for line in ("BROKER_PASSWORD=x", "MT5_LOGIN=1", "OANDA_TOKEN=x", "ACCOUNT_ID=1"):
            with tempfile.NamedTemporaryFile("w", suffix=".env", delete=False) as fh:
                fh.write(line + "\n")
            with self.assertRaises(ConfigError):
                load_dotenv(fh.name)
            os.unlink(fh.name)

    def test_settings_env(self):
        s = Settings.from_env({"MIN_LOT": "0.001", "POLL_SECONDS": "5"})
        self.assertAlmostEqual(s.instrument.min_units, 0.1)
        self.assertEqual(s.instrument.mode, BROKER)
        self.assertEqual(s.poll_seconds, 150)
        for bad in ({"TD_DAILY_BUDGET": "900"}, {"TD_PER_MINUTE": "8"}, {"MIN_LOT": "abc"}):
            with self.assertRaises(ConfigError):
                Settings.from_env(bad)


class TestInstrumentModes(unittest.TestCase):
    def test_invalid_lots(self):
        for kw in ({"min_lot": 0}, {"min_lot": -0.01}, {"lot_step": 0}, {"min_lot": 0.0001, "lot_step": 0.0001},
                   {"min_lot": 0.01, "lot_step": 0.02}, {"min_lot": 0.015, "lot_step": 0.01},
                   {"min_lot": float("inf")}, {"mode": "real"}):
            with self.assertRaises(ConfigError, msg=str(kw)):
                Instrument(**kw)

    def test_modes_are_separate(self):
        self.assertEqual(Instrument().mode, BROKER)
        self.assertEqual(Instrument().min_units, 1.0)
        self.assertEqual(FRACTIONAL_INSTRUMENT.mode, FRACTIONAL)
        self.assertLess(FRACTIONAL_INSTRUMENT.min_units, 0.01)
        sb = Simulator("b", RiskLimits(), Instrument(), CostModel())
        sf = Simulator("f", RiskLimits(), FRACTIONAL_INSTRUMENT, CostModel())
        with self.assertRaises(ValueError):
            sb.load_dict(sf.to_dict())   # el estado de una cuenta fraccional no puede cargarse en una broker


class TestCostConfig(unittest.TestCase):
    def test_default_is_marked_estimate(self):
        c = CostModel()
        self.assertEqual(c.origin, "ESTIMADO")
        self.assertIn("no son de ningún broker", c.reference)
        self.assertTrue(Costs(c, Instrument()).describe()["is_estimate"])

    def test_env_override_stays_estimate(self):
        c = costs_from_env({"COST_SPREAD": "0.45"})
        self.assertEqual((c.spread, c.origin), (0.45, "ESTIMADO"))
        self.assertIn("no verificados", c.reference)

    def test_broker_requires_all_values_and_reference(self):
        full = {"COST_ORIGIN": "BROKER", "COST_SPREAD": "0.25", "COST_COMMISSION_PER_LOT": "6",
                "COST_SLIPPAGE_ENTRY": "0.05", "COST_SLIPPAGE_STOP": "0.2", "COST_SLIPPAGE_EXIT": "0.05",
                "COST_SWAP_LONG": "-0.5", "COST_SWAP_SHORT": "0.1"}
        with self.assertRaises(ConfigError):
            costs_from_env({"COST_ORIGIN": "BROKER", "COST_SPREAD": "0.25"})
        with self.assertRaises(ConfigError):
            costs_from_env(full)                         # falta COST_REFERENCE
        c = costs_from_env({**full, "COST_REFERENCE": "Broker X, ficha XAUUSD 2026-12-09"})
        self.assertEqual((c.origin, c.spread), ("BROKER", 0.25))
        self.assertFalse(Costs(c, Instrument()).describe()["is_estimate"])

    def test_invalid_costs(self):
        for env in ({"COST_SPREAD": "-1"}, {"COST_SPREAD": "0"}, {"COST_SLIPPAGE_STOP": "nan"},
                    {"COST_COMMISSION_PER_LOT": "x"}, {"COST_ORIGIN": "INVENTADO"}):
            with self.assertRaises(ConfigError, msg=str(env)):
                costs_from_env(env)


class TestMarketHours(unittest.TestCase):
    """MON = lunes 5/1/2026 08:00 UTC (invierno: Nueva York en EST, UTC-5). Detalle en test_markethours.py."""

    def test_sessions(self):
        self.assertTrue(market_open(MON))
        self.assertFalse(market_open(MON + 5 * 86400))           # sábado
        sun_22 = MON - 10 * 3600                                  # domingo 22:00 UTC = 17:00 NY
        self.assertFalse(market_open(sun_22))
        self.assertTrue(market_open(sun_22 + 3600))               # 23:00 UTC = 18:00 NY: abre
        self.assertTrue(market_open(MON + 13 * 3600))             # lunes 21:00 UTC: abierto en invierno
        self.assertFalse(market_open(MON + 14 * 3600))            # lunes 22:00 UTC: pausa en invierno

    def test_trading_day_starts_at_ny_reopen(self):
        self.assertEqual(trading_day_key(MON + 15 * 3600), trading_day_key(MON + 86400))      # 23:00 UTC
        self.assertNotEqual(trading_day_key(MON + 14 * 3600 - 1), trading_day_key(MON + 86400))

    def test_expected_gap_weekend(self):
        fri_2155 = MON + 4 * 86400 + 13 * 3600 + 55 * 60          # última vela del viernes (invierno)
        sun_2300 = MON + 6 * 86400 + 15 * 3600                    # reapertura del domingo
        self.assertTrue(is_expected_gap(fri_2155, sun_2300))
        self.assertFalse(is_expected_gap(MON, MON + 3600))
        self.assertFalse(is_expected_gap(fri_2155 - 3600, sun_2300))   # faltaría la última hora del viernes


class TestCosts(unittest.TestCase):
    def setUp(self):
        self.c = Costs(CostModel(), Instrument())

    def test_entry_exit(self):
        self.assertAlmostEqual(self.c.entry_price(LONG, 3800, MON), 3800 + 0.15 + 0.10)
        self.assertAlmostEqual(self.c.entry_price(SHORT, 3800, MON), 3800 - 0.25)
        self.assertAlmostEqual(self.c.market_exit_price(LONG, 3800, MON), 3800 - 0.25)

    def test_rollover_and_news_spread(self):
        self.assertAlmostEqual(self.c.spread_at(MON + 13 * 3600), 0.90)
        self.assertAlmostEqual(self.c.spread_at(MON, news=True), 0.60)
        self.assertAlmostEqual(self.c.entry_price(LONG, 3800, MON, news=True), 3800 + 0.30 + 0.10)

    def test_commission(self):
        self.assertAlmostEqual(self.c.commission(100), 7.0)

    def test_swap_triple_wednesday(self):
        mon_10 = MON + 2 * 3600
        self.assertEqual(self.c.rollovers(mon_10, mon_10 + 3600), 0)
        self.assertEqual(self.c.rollovers(mon_10, mon_10 + 86400), 1)
        self.assertEqual(self.c.rollovers(mon_10, mon_10 + 3 * 86400), 5)
        self.assertAlmostEqual(self.c.swap(LONG, 2, mon_10, mon_10 + 86400), -0.80)

    def test_worst_swap(self):
        self.assertEqual(self.c.worst_swap_per_unit(LONG, MON, 7200, False), 0.0)
        self.assertAlmostEqual(self.c.worst_swap_per_unit(LONG, MON, 3 * 86400, False), 0.40 * 5)
        self.assertEqual(self.c.worst_swap_per_unit(LONG, MON, 12 * 3600, True), 0.0)


class TestRiskGuard(unittest.TestCase):
    def setUp(self):
        self.costs = Costs(CostModel(), FINE)
        self.g = RiskGuard(RiskLimits(), FRACTIONAL_INSTRUMENT, self.costs)
        self.acc = Account(1000)
        self.acc.roll(MON)

    def ok(self, s=None, ctx=None, positions=0):
        return self.g.evaluate_entry(self.acc, s or sig(), 3800.25, ctx or GuardContext(), positions)

    def test_size_never_exceeds_risk(self):
        r = self.ok()
        self.assertTrue(r.ok, r.reasons)
        self.assertLessEqual(r.risk_usd, 2.5 + 1e-9)
        self.assertGreater(r.risk_usd, 2.45)

    def test_min_lot_rejection(self):
        g = RiskGuard(RiskLimits(), Instrument(), self.costs)
        r = g.evaluate_entry(self.acc, sig(), 3800.25, GuardContext(), 0)
        self.assertFalse(r.ok)
        self.assertTrue(any("tamaño mínimo" in x for x in r.reasons))

    def test_context_blocks(self):
        cases = [
            (GuardContext(data_ok=False, data_issues=["x"]), "Datos"),
            (GuardContext(market_open=False), "Mercado cerrado"),
            (GuardContext(abnormal=True, abnormal_reason="x"), "anormal"),
            (GuardContext(news_blackout=True, news_reason="CPI"), "noticias"),
            (GuardContext(operational_error="timeout"), "Incertidumbre"),
            (GuardContext(strategy_validated=False), "validación"),
            (GuardContext(strategy_degraded=True), "deteriorado"),
            (GuardContext(short_term=True, calendar_ok=False), "Calendario"),
            (GuardContext(fundamental_bias=-0.8), "sesgo fundamental"),
        ]
        for ctx, word in cases:
            r = self.ok(ctx=ctx)
            self.assertFalse(r.ok, word)
            self.assertTrue(any(word in x for x in r.reasons), (word, r.reasons))

    def test_max_open_positions(self):
        self.assertFalse(self.ok(positions=1).ok)

    def test_kill_switch(self):
        self.g.kill_switch = True
        self.assertFalse(self.ok().ok)

    def test_daily_limit_blocks_and_shrinks(self):
        self.acc.apply(-3.0, MON)
        r = self.ok()
        self.assertTrue(r.ok)
        self.assertLessEqual(r.risk_usd, 2.0 + 1e-9)
        self.acc.apply(-2.0, MON)
        r = self.ok()
        self.assertFalse(r.ok)
        self.assertTrue(any("diaria" in x for x in r.reasons))

    def test_weekly_limit(self):
        for d in range(3):
            self.acc.apply(-4.99, MON + d * 86400)
        r = self.g.evaluate_entry(self.acc, sig(ts=MON + 3 * 86400), 3800.25, GuardContext(), 0)
        self.assertFalse(r.ok)
        self.assertTrue(any("semanal" in x for x in r.reasons))

    def test_no_martingale_after_losses(self):
        r1 = self.ok()
        self.acc.apply(-2.5, MON)
        self.assertLessEqual(self.ok().units, r1.units)

    def test_bad_geometry_and_costs(self):
        self.assertFalse(self.ok(sig(stop=3801)).ok)
        r = self.ok(sig(stop=3799.5, target=3801.5))
        self.assertFalse(r.ok)
        self.assertTrue(any("Costos" in x or "beneficio/riesgo" in x for x in r.reasons))


class TestStricterProtections(unittest.TestCase):
    """Pruebas específicas de las protecciones endurecidas."""

    def setUp(self):
        self.costs = Costs(CostModel(), FRACTIONAL_INSTRUMENT)
        self.g = RiskGuard(RiskLimits(), FRACTIONAL_INSTRUMENT, self.costs)
        self.acc = Account(1000)
        self.acc.roll(MON)

    def ev(self, s=None):
        return self.g.evaluate_entry(self.acc, s or sig(), 3800.25, GuardContext(), 0)

    def test_risk_does_not_grow_with_profits(self):
        self.acc.apply(+500, MON)
        r = self.ev()
        self.assertTrue(r.ok)
        self.assertLessEqual(r.risk_usd, 2.5 + 1e-9)
        self.assertLessEqual(self.g.daily_limit_usd(self.acc), 5.0 + 1e-9)

    def test_risk_shrinks_with_losses(self):
        acc = Account(1000)
        acc.equity = 900
        acc.roll(MON)
        r = self.g.evaluate_entry(acc, sig(), 3800.25, GuardContext(), 0)
        self.assertLessEqual(r.risk_usd, 900 * 0.0025 + 1e-9)

    def test_consecutive_losses_pause_until_next_day(self):
        for _ in range(3):
            self.acc.apply(-0.5, MON)
        r = self.ev()
        self.assertFalse(r.ok)
        self.assertTrue(any("pérdidas seguidas" in x for x in r.reasons))
        nxt = sig(ts=MON + 86400)
        self.acc.roll(MON + 86400)
        self.assertTrue(self.g.evaluate_entry(self.acc, nxt, 3800.25, GuardContext(), 0).ok)

    def test_win_resets_losing_streak(self):
        self.acc.apply(-0.5, MON); self.acc.apply(-0.5, MON); self.acc.apply(+0.3, MON); self.acc.apply(-0.5, MON)
        self.assertEqual(self.acc.consec_losses, 1)
        self.assertTrue(self.ev().ok)

    def test_max_trades_per_day(self):
        for _ in range(4):
            self.acc.on_entry(MON)
        r = self.ev()
        self.assertFalse(r.ok)
        self.assertTrue(any("operaciones por día" in x for x in r.reasons))

    def test_circuit_breaker_persists_across_days(self):
        self.acc.apply(-50.0, MON, max_total_dd_pct=5.0)
        self.assertTrue(self.acc.breaker)
        self.acc.roll(MON + 7 * 86400)
        r = self.g.evaluate_entry(self.acc, sig(ts=MON + 7 * 86400), 3800.25, GuardContext(), 0)
        self.assertFalse(r.ok)
        self.assertTrue(any("Cortacircuitos" in x for x in r.reasons))

    def test_wide_spread_blocks_entry(self):
        rollover = MON + 12 * 3600 + 55 * 60   # 20:55 UTC
        r = self.g.evaluate_entry(self.acc, sig(ts=rollover), 3800.25, GuardContext(), 0)
        self.assertFalse(r.ok)
        self.assertTrue(any("Spread" in x for x in r.reasons))

    def test_swap_is_part_of_risk(self):
        swing = sig(hold=10 * 86400, stop=3780, target=3850)
        r = self.ev(swing)
        self.assertTrue(r.ok, r.reasons)
        self.assertGreater(r.loss_per_unit, 20.25 + 0.25 + 0.07)   # incluye swap
        self.assertLessEqual(r.risk_usd, 2.5 + 1e-9)

    def test_loss_overrun_pauses_day(self):
        s = Simulator("t", RiskLimits(), FRACTIONAL_INSTRUMENT, CostModel())
        s.submit(sig(), MON, GuardContext())
        s.on_bar(bar(MON, 3800, 3801, 3799, 3800))
        s.on_bar(bar(MON + 300, 3770, 3771, 3769, 3770))   # gap muy por debajo del stop
        t = s.trades[0]
        self.assertLess(t.net_pnl, -t.risk_usd * 1.1)
        self.assertEqual(s.account.halted_day, s.account.day_key)
        self.assertFalse(s.submit(sig(ts=MON + 600), MON + 600, GuardContext()))
        self.assertTrue(any(d.kind == "BLOQUEO" for d in s.journal.items))

    def test_strategies_cannot_touch_guard_or_account(self):
        import ast, inspect
        import goldintel.strategies as st
        tree = ast.parse(inspect.getsource(st))
        imported = {n.module for n in ast.walk(tree) if isinstance(n, ast.ImportFrom)}
        self.assertFalse({".risk", ".simulator", ".config", ".engine"} & imported)
        self.assertNotIn("units", {f.name for f in dataclasses.fields(Signal)})   # la estrategia no decide el tamaño


class TestSimulator(unittest.TestCase):
    def make(self, inst=FRACTIONAL_INSTRUMENT):
        return Simulator("t", RiskLimits(), inst, CostModel())

    def test_target_hit_net_of_costs(self):
        s = self.make()
        self.assertTrue(s.submit(sig(), MON, GuardContext()))
        s.on_bar(bar(MON, 3800, 3801, 3799, 3800.5))
        self.assertIsNotNone(s.position)
        s.on_bar(bar(MON + 300, 3800.5, 3821, 3800, 3820))
        t = s.trades[0]
        self.assertEqual(t.exit_reason, "objetivo")
        self.assertAlmostEqual(t.net_pnl, (3820 - 3800.25) * t.units - 0.07 * t.units, places=6)
        self.assertAlmostEqual(s.account.equity, 1000 + t.net_pnl)
        self.assertAlmostEqual(t.gross_pnl - t.net_pnl, t.spread_cost + t.slippage_cost + t.commission - t.swap)
        self.assertEqual((t.cost_origin, t.account_mode), ("ESTIMADO", "fraccional"))
        self.assertTrue(t.data_source.startswith("real|"))

    def test_stop_first_and_loss_within_plan(self):
        s = self.make()
        s.submit(sig(), MON, GuardContext())
        s.on_bar(bar(MON, 3800, 3801, 3799, 3800))
        s.on_bar(bar(MON + 300, 3800, 3830, 3780, 3800))
        t = s.trades[0]
        self.assertEqual(t.exit_reason, "stop")
        self.assertAlmostEqual(t.exit_price, 3790 - 0.25)
        self.assertGreaterEqual(t.net_pnl, -t.risk_usd - 1e-9)

    def test_gap_through_stop(self):
        s = self.make()
        s.submit(sig(), MON, GuardContext())
        s.on_bar(bar(MON, 3800, 3801, 3799, 3800))
        s.on_bar(bar(MON + 300, 3780, 3781, 3779, 3780))
        self.assertIn("gap", s.trades[0].exit_reason)

    def test_time_exit_and_eod(self):
        s = self.make()
        s.submit(sig(hold=600), MON, GuardContext())
        s.on_bar(bar(MON, 3800, 3801, 3799, 3800))
        s.on_bar(bar(MON + 300, 3800, 3801, 3799, 3800))
        self.assertEqual(s.trades[0].exit_reason, "tiempo máximo")
        s2 = self.make()
        late = MON + 182 * 86400 + 12 * 3600 + 35 * 60   # lunes 6/7/2026 20:35 UTC = 16:35 NY (verano)
        s2.submit(sig(ts=late, eod=True), late, GuardContext())
        s2.on_bar(bar(late, 3800, 3801, 3799, 3800))
        s2.on_bar(bar(late + 300, 3800, 3801, 3799, 3800))
        self.assertEqual(s2.trades[0].exit_reason, "fin de jornada")

    def test_news_spread_applied_to_fill(self):
        s = self.make()
        s.submit(sig(), MON, GuardContext())
        s.on_bar(bar(MON, 3800, 3801, 3799, 3800), news=True)
        self.assertAlmostEqual(s.position.spread_entry, 0.60)
        self.assertAlmostEqual(s.position.entry_price, 3800 + 0.30 + 0.10)

    def test_rejected_signal_logged(self):
        s = self.make()
        self.assertFalse(s.submit(sig(), MON, GuardContext(news_blackout=True, news_reason="NFP")))
        self.assertEqual(s.rejections, 1)
        self.assertEqual(s.journal.items[-1].kind, "RECHAZO")

    def test_stale_order_cancelled(self):
        s = self.make()
        s.submit(sig(), MON, GuardContext())
        s.on_bar(bar(MON + 3600, 3800, 3801, 3799, 3800))
        self.assertIsNone(s.position)
        self.assertEqual(s.rejections, 1)

    def test_state_roundtrip(self):
        s = self.make()
        s.submit(sig(), MON, GuardContext())
        s.on_bar(bar(MON, 3800, 3801, 3799, 3800))
        s2 = self.make()
        s2.load_dict(s.to_dict())
        self.assertEqual(s2.position.units, s.position.units)
        self.assertEqual(s2.data_kind, "real")


if __name__ == "__main__":
    unittest.main()


class TestLimitsAtStartup(unittest.TestCase):
    """v0.3.4: los límites diario y semanal valen USD 5 y USD 15 desde el arranque (antes se mostraban en 0)."""

    def test_new_account_has_budgets(self):
        g = RiskGuard(RiskLimits(), Instrument(), Costs(CostModel(), Instrument()))
        acc = Account(1000)
        self.assertEqual((g.daily_limit_usd(acc), g.weekly_limit_usd(acc)), (5.0, 15.0))
        detail = {p["name"]: p["detail"] for p in g.status(acc, GuardContext(), 0)}
        self.assertIn("de 5.00", detail["Pérdida diaria"])
        self.assertIn("de 15.00", detail["Pérdida semanal"])

    def test_saved_state_with_zero_budgets_is_repaired_by_roll(self):
        old = Account(1000).to_dict()
        old.update(day_key="", day_start_equity=0.0, week_key="", week_start_equity=0.0)
        acc = Account.from_dict(old)
        acc.roll(MON)
        g = RiskGuard(RiskLimits(), Instrument(), Costs(CostModel(), Instrument()))
        self.assertEqual((g.daily_limit_usd(acc), g.weekly_limit_usd(acc)), (5.0, 15.0))
