"""v0.4: filtro de noticias, seguimiento experimental de rechazos y evaluación estadística."""
import ast
import inspect
import json
import os
import unittest

from goldintel import evaluation as EV
from goldintel import experiments as EX
from goldintel import fundamentals as F
from goldintel.config import CostModel, FRACTIONAL_INSTRUMENT, RiskLimits, Settings
from goldintel.engine import Runner, market_shock
from goldintel.evaluation import evaluate, holm
from goldintel.experiments import CounterfactualTracker
from goldintel.markethours import market_open
from goldintel.models import LONG, Candle, Signal
from goldintel.news import calendar_blackout, classify, cluster
from goldintel.notify import collect
from goldintel.paper import PaperTrader
from goldintel.risk import RULES, Account, GuardContext, RiskGuard
from goldintel.costs import Costs
from goldintel.config import Instrument
from goldintel.simulator import Simulator
from goldintel.store import Store
from goldintel.strategies import BY_KEY
from goldintel.timeframes import FrameSet
from tests.helpers import FETCHED, MON, SRC_TEST, bar, flat_series
from tests.test_io import FakeRealProvider, real_like

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def sig(ts=MON, side=LONG, stop=3790.0, target=3820.0, hold=7200, eod=False, strategy="test"):
    return Signal(strategy, side, ts, 3800.0, stop, target, "prueba", hold, eod)


class TestNewsClassifier(unittest.TestCase):
    def test_no_substring_false_positives(self):
        for t in ("Software stocks rally toward record", "Analysts warn of slower growth", "Netflix wins award",
                  "Forward guidance from the ECB", "Heart attack risk linked to diet", "Warner Bros shares jump",
                  "Bidding war for the startup heats up"):
            self.assertEqual(classify(t)["impact"], "bajo", t)

    def test_gold_relevant_news(self):
        self.assertEqual(classify("Gold hits record high as Fed signals rate cuts")["impact"], "alto")
        self.assertEqual(classify("US CPI rises more than expected, dollar jumps")["impact"], "alto")
        self.assertEqual(classify("Gold steady as dollar eases")["impact"], "medio")
        c = classify("Missile strikes escalate conflict; gold jumps as safe haven")
        self.assertEqual((c["impact"], c["tone"]), ("alto", 1))
        self.assertEqual(classify("Ukraine war: talks stall in Geneva")["impact"], "bajo")   # poca relevancia para el oro

    def test_duplicates_are_grouped(self):
        items = [{"title": "Ukraine war talks stall in Geneva - Reuters", "ts": 1000, "source": "A"},
                 {"title": "Ukraine war: talks stall in Geneva", "ts": 1200, "source": "B"},
                 {"title": "Ukraine-Russia war talks stall, officials say", "ts": 1500, "source": "C"},
                 {"title": "Gold hits record high", "ts": 1300, "source": "A"}]
        out = cluster(items)
        self.assertEqual(len(out), 2)
        ukr = next(c for c in out if "Ukraine" in c["title"])
        self.assertEqual((ukr["count"], ukr["sources"]), (3, ["A", "B", "C"]))

    def test_headlines_never_block(self):
        news = [{"title": "Gold hits record high as Fed signals rate cuts", "impact": "alto", "ts": MON - 60}] * 20
        snap = F.FundamentalSnapshot(news=news, events=[], calendar_ok=True)
        self.assertEqual(snap.blackout(MON), (False, ""))

    def test_calendar_windows_by_event_and_style(self):
        fomc = {"title": "Federal Funds Rate", "country": "USD", "impact": "High", "ts": MON}
        cpi = {"title": "CPI m/m", "country": "USD", "impact": "High", "ts": MON}
        other = {"title": "Crude Oil Inventories", "country": "USD", "impact": "High", "ts": MON}
        self.assertTrue(calendar_blackout([fomc], MON - 29 * 60)[0])
        self.assertTrue(calendar_blackout([fomc], MON + 59 * 60)[0])
        self.assertFalse(calendar_blackout([fomc], MON + 61 * 60)[0])
        self.assertTrue(calendar_blackout([fomc], MON, "swing")[0])          # la Fed también pausa el swing
        self.assertTrue(calendar_blackout([cpi], MON - 14 * 60)[0])
        self.assertFalse(calendar_blackout([cpi], MON - 16 * 60)[0])
        self.assertFalse(calendar_blackout([cpi], MON, "swing")[0])          # un dato no pausa el swing
        self.assertTrue(calendar_blackout([other], MON + 19 * 60)[0])
        self.assertFalse(calendar_blackout([other], MON + 21 * 60)[0])


class TestContexts(unittest.TestCase):
    def setUp(self):
        base = real_like(40, seed=4)
        self.now = base[-200].ts
        while not market_open(self.now):
            self.now += 300
        self.tr = PaperTrader(Settings.from_env({}), Store(":memory:"), FakeRealProvider(base, [self.now]),
                              fund_refresh=lambda k: F.FundamentalSnapshot(calendar_ok=True), clock=lambda: self.now)
        self.fs = FrameSet([c for c in base if c.ts + 300 <= self.now])
        self.tr.fund = F.FundamentalSnapshot(calendar_ok=True, bias=-0.9, events=[
            {"title": "CPI m/m", "country": "USD", "impact": "High", "ts": self.now}])

    def ctx(self, runner, issues=()):
        return self.tr._context(self.now, list(issues), None, self.fs)(runner, len(self.fs.base) - 1, self.now)

    def test_main_account_blocked_by_calendar_experimental_not(self):
        st = BY_KEY["intraday"]
        main = self.ctx(Runner(st, self.tr.main))
        exp = self.ctx(Runner(st, self.tr.shadows["intraday"], experimental=True))
        self.assertTrue(main.news_blackout)
        self.assertFalse(exp.news_blackout)
        self.assertIsNone(exp.fundamental_bias)
        self.assertEqual(main.fundamental_bias, -0.9)

    def test_experimental_still_respects_data_quality(self):
        exp = self.ctx(Runner(BY_KEY["intraday"], self.tr.shadows["intraday"], experimental=True), ["M5: faltan velas"])
        self.assertFalse(exp.data_ok)

    def test_swing_not_blocked_by_cpi(self):
        self.assertFalse(self.ctx(Runner(BY_KEY["swing"], self.tr.main)).news_blackout)

    def test_market_shock_detector(self):
        cs = flat_series(200)
        cs[-1] = Candle(cs[-1].ts, 3800, 3830, 3790, 3825, src=SRC_TEST, fetched_at=FETCHED)
        fs = FrameSet(cs)
        self.assertTrue(market_shock(fs, len(cs) - 1)[0])
        self.assertFalse(market_shock(fs, len(cs) - 2)[0])


class TestRuleCodes(unittest.TestCase):
    def test_every_reason_has_a_known_code(self):
        g = RiskGuard(RiskLimits(), Instrument(), Costs(CostModel(), Instrument()))
        acc = Account(1000)
        acc.roll(MON)
        ctx = GuardContext(data_ok=False, data_issues=["x"], abnormal=True, abnormal_reason="x", news_blackout=True,
                           strategy_validated=False, fundamental_bias=-0.9, short_term=True, calendar_ok=False)
        r = g.evaluate_entry(acc, sig(), 3800.25, ctx, 1)
        self.assertEqual(len(r.codes), len(r.reasons))
        self.assertTrue(all(c in RULES for c in r.codes))
        for c in ("DATA", "ABNORMAL", "NEWS", "NOT_VALIDATED", "FUNDAMENTAL", "CALENDAR", "MAX_POSITIONS", "MIN_SIZE"):
            self.assertIn(c, r.codes)

    def test_rule_categories(self):
        risk = {c for c, (cat, _) in RULES.items() if cat == "riesgo"}
        self.assertTrue({"DAILY_LOSS", "WEEKLY_LOSS", "BREAKER", "MAX_POSITIONS", "MIN_SIZE"} <= risk)
        self.assertEqual(RULES["DATA"][0], "datos")
        self.assertEqual(RULES["NEWS"][0], "filtro")


class TestTracker(unittest.TestCase):
    def tracker(self, **kw):
        return CounterfactualTracker(CostModel(), FRACTIONAL_INSTRUMENT, **kw)

    def test_entry_never_before_ready_and_at_next_open(self):
        t = self.tracker(latency_sec=600)
        t.on_reject(sig(), MON, ["NEWS"], ["x"], "señal", MON + 600, SRC_TEST)
        t.on_bar(bar(MON, 3800, 3801, 3799, 3800))
        t.on_bar(bar(MON + 300, 3800, 3801, 3799, 3800))
        self.assertEqual(t.records[0]["status"], "pendiente")
        t.on_bar(bar(MON + 600, 3801, 3802, 3800, 3801))
        r = t.records[0]
        self.assertEqual((r["status"], r["entry_ts"]), ("abierta", MON + 600))
        self.assertAlmostEqual(r["entry_price"], 3801 + 0.15 + 0.10)

    def test_result_uses_only_bars_after_decision(self):
        def run(pre_price):
            t = self.tracker(latency_sec=300)
            t.on_bar(bar(MON - 300, pre_price, pre_price + 1, pre_price - 1, pre_price))   # antes: no debe influir
            t.on_reject(sig(), MON, ["REWARD_RISK"], ["x"], "señal", MON + 300, SRC_TEST)
            for k, (o, h, l, c) in enumerate([(3800, 3801, 3799, 3800), (3800, 3801, 3799, 3800),
                                              (3800, 3821, 3800, 3820)]):
                t.on_bar(bar(MON + 300 * k, o, h, l, c))
            return t.records[0]
        a, b = run(3800), run(3500)
        self.assertEqual((a["status"], a["exit_reason"]), ("cerrada", "objetivo"))
        self.assertAlmostEqual(a["r"], b["r"])

    def test_same_result_as_real_simulator(self):
        """Paridad: el experimento da el mismo R que habría dado la cuenta fraccional."""
        bars = [bar(MON + 300 * k, o, h, l, c) for k, (o, h, l, c) in enumerate(
            [(3800, 3801, 3799, 3800), (3800, 3803, 3798, 3802), (3802, 3804, 3780, 3785)])]
        sim = Simulator("t", RiskLimits(), FRACTIONAL_INSTRUMENT, CostModel())
        sim.submit(sig(), MON, GuardContext())
        t = self.tracker()
        t.on_reject(sig(), MON, ["NEWS"], ["x"], "señal", MON, SRC_TEST)
        for b in bars:
            sim.on_bar(b)
            t.on_bar(b)
        self.assertAlmostEqual(t.records[0]["r"], sim.trades[0].r_multiple, places=3)
        self.assertEqual(t.records[0]["exit_reason"], sim.trades[0].exit_reason)

    def test_data_rejections_not_simulated(self):
        t = self.tracker()
        t.on_reject(sig(), MON, ["DATA", "NEWS"], ["x"], "señal", MON, SRC_TEST)
        t.on_reject(sig(ts=MON + 1), MON, ["MARKET_CLOSED"], ["x"], "señal", MON, SRC_TEST)
        t.on_reject(sig(ts=MON + 2), MON, ["EXPIRED"], ["x"], "ejecución", MON, SRC_TEST)
        self.assertEqual(t.records, [])
        self.assertEqual(t.counts()["no_evaluables"], 3)          # una vez por rechazo
        self.assertEqual(t.not_evaluable, {"DATA": 1, "MARKET_CLOSED": 1, "EXPIRED": 1})

    def test_gap_interrupts_and_late_price_expires(self):
        t = self.tracker()
        t.on_reject(sig(), MON, ["NEWS"], ["x"], "señal", MON, SRC_TEST)
        t.on_bar(bar(MON, 3800, 3801, 3799, 3800))
        t.on_bar(bar(MON + 3600, 3800, 3801, 3799, 3800))          # falta una hora de velas
        self.assertEqual(t.records[0]["status"], "interrumpida")
        t2 = self.tracker()
        t2.on_reject(sig(), MON, ["NEWS"], ["x"], "señal", MON, SRC_TEST)
        t2.last_bar_ts = MON + 1800                                  # sin hueco previo
        t2.on_bar(bar(MON + 1800, 3800, 3801, 3799, 3800))
        self.assertEqual(t2.records[0]["status"], "vencida")

    def test_unique_code_ignores_validation_gate_and_persistence(self):
        t = self.tracker()
        t.on_reject(sig(), MON, ["NOT_VALIDATED", "SPREAD"], ["x"], "señal", MON, SRC_TEST)
        t.on_reject(sig(ts=MON + 300), MON + 300, ["NOT_VALIDATED"], ["x"], "señal", MON + 300, SRC_TEST)
        self.assertEqual(t.records[0]["unique_code"], "SPREAD")
        self.assertIsNone(t.records[1]["unique_code"])
        t2 = self.tracker()
        t2.load_dict(json.loads(json.dumps(t.to_dict())))
        t2.on_reject(sig(), MON, ["NOT_VALIDATED", "SPREAD"], ["x"], "señal", MON, SRC_TEST)   # duplicado
        self.assertEqual(len(t2.records), 2)

    def test_experiments_do_not_touch_accounts(self):
        sim = Simulator("t", RiskLimits(), FRACTIONAL_INSTRUMENT, CostModel())
        t = self.tracker()
        sim.on_reject = t.on_reject
        sim.submit(sig(), MON, GuardContext(news_blackout=True, news_reason="CPI"))
        for k in range(3):
            b = bar(MON + 300 * k, 3800, 3821 if k == 2 else 3801, 3799, 3800)
            sim.on_bar(b)
            t.on_bar(b)
        self.assertEqual(t.records[0]["status"], "cerrada")
        self.assertEqual(sim.account.equity, 1000.0)
        self.assertEqual(sim.trades, [])


def fake_records(n, mean, code="SPREAD", start=MON, spread=1.0, seed=1):
    import random
    rng = random.Random(seed)
    out = []
    for i in range(n):
        out.append({"status": "cerrada", "r": mean + rng.uniform(-spread, spread), "unique_code": code,
                    "effective_codes": [code], "decided_at": start + (i // 5) * 86400 + (i % 5) * 600})
    return out


class TestEvaluation(unittest.TestCase):
    def test_holm(self):
        adj = holm({"a": 0.01, "b": 0.04, "c": 0.03})
        self.assertAlmostEqual(adj["a"], 0.03)
        self.assertAlmostEqual(adj["c"], 0.06)
        self.assertAlmostEqual(adj["b"], 0.06)

    def test_verdicts_and_two_stage_confirmation(self):
        recs = fake_records(200, 0.4) + fake_records(200, -0.4, "COSTS", seed=2) + fake_records(40, 0.5, "NEWS", seed=3)
        out, st = evaluate(recs, {}, now=MON + 100 * 86400)
        rows = {r["code"]: r for r in out["rows"]}
        self.assertEqual(rows["SPREAD"]["verdict"], "posible exceso de restricción")
        self.assertTrue(rows["COSTS"]["verdict"].startswith("protege"))
        self.assertTrue(rows["NEWS"]["verdict"].startswith("evidencia insuficiente"))
        self.assertEqual(len(out["proposals"]), 1)
        self.assertIn("pendiente de confirmación", out["proposals"][0]["status"])
        self.assertFalse(out["auto_changes"])
        later = fake_records(200, 0.4, start=MON + 101 * 86400, seed=4)
        out2, _ = evaluate(recs + later, st, now=MON + 200 * 86400)
        self.assertIn("CONFIRMADA", out2["proposals"][0]["status"])

    def test_risk_rules_are_never_proposed(self):
        out, _ = evaluate(fake_records(200, 0.5, "DAILY_LOSS"), {}, now=MON)
        row = out["rows"][0]
        self.assertIn("RIESGO", row["verdict"])
        self.assertEqual(out["proposals"], [])

    def test_deterministic(self):
        recs = fake_records(160, 0.1)
        self.assertEqual(evaluate(recs, {}, now=MON)[0], evaluate(recs, {}, now=MON)[0])

    def test_no_code_path_can_change_rules(self):
        for mod in (EV, EX):
            src = inspect.getsource(mod)
            tree = ast.parse(src)
            imported = {a.name for n in ast.walk(tree) if isinstance(n, ast.ImportFrom) for a in n.names}
            self.assertNotIn("RiskLimits", imported)
            self.assertNotIn("HARD_CAPS", imported)
            self.assertNotIn("setattr", src)


class TestReports(unittest.TestCase):
    def base_snap(self, proposals=()):
        return {"status": {"state": "OBSERVANDO", "reason": "x"}, "analysis": {"timeframes": []}, "price": {"last": 1},
                "generated_at": MON, "account": None,
                "learning": {"counts": {"cerrada": 10}, "evaluation": {"rows": [], "proposals": list(proposals)}}}

    def test_weekly_report_on_week_change(self):
        _, st = collect(self.base_snap(), [], {}, {}, MON)
        msgs, st = collect(self.base_snap(), [], {}, st, MON + 7 * 86400)
        self.assertTrue(any(m.startswith("🧠 Informe semanal") for m in msgs))
        self.assertTrue(any("no hay evidencia suficiente" in m for m in msgs))

    def test_proposal_alert_sent_once(self):
        p = {"code": "SPREAD", "status": "pendiente de confirmación", "text": "Revisar «Spread ampliado»"}
        _, st = collect(self.base_snap([p]), [], {}, {}, MON)
        msgs, st = collect(self.base_snap([p]), [], {}, st, MON + 300)
        self.assertFalse(any("Evidencia nueva" in m for m in msgs))

    def test_panel_has_learning_tab(self):
        html = open(os.path.join(ROOT, "goldintel", "web", "index.html"), encoding="utf-8").read()
        self.assertIn('data-s="aprendizaje"', html)
        self.assertIn("nunca los aplica por sí mismo", html)


class TestEndToEndLearning(unittest.TestCase):
    def test_paper_cycle_tracks_rejections_separately(self):
        base = real_like(120, seed=4)
        now = [base[-2500].ts]
        while not market_open(now[0]):
            now[0] += 300
        st = Store(":memory:")
        tr = PaperTrader(Settings.from_env({}), st, FakeRealProvider(base, now),
                         fund_refresh=lambda k: F.FundamentalSnapshot(calendar_ok=True), clock=lambda: now[0])
        snap = None
        for _ in range(200):
            snap = tr.cycle()
            now[0] += 300
        self.assertTrue(tr.tracker.records)
        self.assertIn("learning", snap)
        self.assertEqual(snap["account_fractional"]["equity"], 1000.0)     # la cuenta no se movió por los experimentos
        for r in tr.tracker.records:
            if r["entry_ts"]:
                self.assertGreaterEqual(r["entry_ts"], r["ready"])
        self.assertIsNotNone(st.get("experiments"))


if __name__ == "__main__":
    unittest.main()


class TestNotifyDedupeOrder(unittest.TestCase):
    def test_recent_news_hashes_survive_truncation(self):
        """v0.4.2: al recortar a 300 huellas se conservan las más recientes (antes un set podía repetir avisos)."""
        from goldintel.notify import _h
        old = [f"{i:016x}" for i in range(300)]
        snap = {"status": {"state": "OBSERVANDO", "reason": "x"}, "analysis": {"timeframes": []}, "price": {"last": 1},
                "generated_at": MON, "fundamentals": {"news": [{"title": "Fed signals rate cuts", "impact": "alto", "ts": MON}]}}
        msgs, st = collect(snap, [], {}, {"started": 1, "status": "OBSERVANDO", "news": old}, MON)
        self.assertEqual(len(st["news"]), 300)
        self.assertEqual(st["news"][-1], _h("Fed signals rate cuts"))
        msgs2, st2 = collect(snap, [], {}, st, MON + 300)
        self.assertFalse(any(m.startswith("📰") for m in msgs2))
