"""Exporta casos de prueba con los resultados del bot ORIGINAL en Python, para comparar con JavaScript.

Uso: python appsscript/tools/export_parity.py <salida.json> [parte]
No usa red ni créditos: velas de prueba generadas localmente.
"""
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, ROOT)

from goldintel import markethours as MH                      # noqa: E402
from goldintel.analysis import technical_summary              # noqa: E402
from goldintel.config import CostModel, Instrument, FRACTIONAL_INSTRUMENT  # noqa: E402
from goldintel.costs import Costs                             # noqa: E402
from goldintel.strategies import ALL_STRATEGIES               # noqa: E402
from goldintel.timeframes import FrameSet, resample           # noqa: E402
from tests.test_io import real_like                           # noqa: E402

FRAME_KEYS = ("ts", "o", "h", "l", "c", "ema20", "ema50", "ema200", "atr14", "atr_slow", "atr_ratio", "rsi14", "dch20", "dcl20")


def candles_json(cs):
    return [c.__dict__ for c in cs]


def foundation(n_base=6000, seed=4):
    base = real_like(150, seed=seed)[-n_base:]
    fs = FrameSet(base)
    h1 = resample(base, "H1")
    fs2 = FrameSet(base, {"H1": h1})
    out = {"candles": candles_json(base), "frames": {}, "comp": fs.comp, "events": {}, "signals": [], "summaries": [],
           "comp2": fs2.comp, "h1len2": {tf: len(f) for tf, f in fs2.frames.items()}}
    for tf, fr in fs.frames.items():
        out["frames"][tf] = {k: getattr(fr, k) for k in FRAME_KEYS}
    for tf in ("M15", "H1", "H4", "D1"):
        out["events"][tf] = [fs.event(tf, i) for i in range(len(base))]
    for i in range(len(base)):
        now = base[i].ts + 300
        for st in ALL_STRATEGIES:
            if not fs.event(st.decision_tf, i):
                continue
            mv = fs.view(st.tfs, i)
            if mv is None:
                continue
            sig = st.evaluate(mv, now)
            if sig is not None:
                out["signals"].append({"i": i, **sig.__dict__})
    for i in range(0, len(base), 97):
        out["summaries"].append({"i": i, **technical_summary(fs, i)})
    # horario y costos en instantes variados (incluye cambios de horario de verano)
    ts_list = list(range(1772000000, 1799000000, 7919))
    out["hours"] = [[t, MH.market_open(t), MH.trading_day_key(t), MH.trading_week_key(t), MH.near_session_end(t),
                     MH.before_weekend(t), MH.minutes_of_day(t)] for t in ts_list]
    out["gaps"] = [[t, t + d, MH.is_expected_gap(t, t + d)] for t in ts_list[:400] for d in (900, 3900, 90000)]
    costs = []
    for inst in (Instrument(), FRACTIONAL_INSTRUMENT):
        c = Costs(CostModel(), inst)
        for t in ts_list[:300]:
            for side in (1, -1):
                costs.append([inst.mode, t, side, c.spread_at(t), c.spread_at(t, True), c.entry_price(side, 3800.5, t),
                              c.market_exit_price(side, 3800.5, t), c.stop_fill(side, 3790.0), c.rollovers(t, t + 400000),
                              c.swap(side, 0.37, t, t + 300000), c.round_trip_cost_per_unit(t),
                              c.worst_swap_per_unit(side, t, 7200, True), c.worst_swap_per_unit(side, t, 864000, False)])
    out["costs"] = costs
    return out


def engine_case(n_base=8000, seed=11):
    """Motor completo: 4 cuentas, demora, noticias, veto fundamental, no validadas y seguimiento de rechazos."""
    from goldintel.config import RiskLimits
    from goldintel.engine import Engine, Runner, backtest_context, gap_flags
    from goldintel.experiments import CounterfactualTracker
    from goldintel.simulator import Simulator
    base = real_like(200, seed=seed)[-n_base:]
    # huecos de datos para probar el bloqueo por calidad
    base = base[:3000] + base[3040:]
    fs = FrameSet(base)
    flags = gap_flags(base)
    L = RiskLimits()
    frac = Simulator("fraccional", L, FRACTIONAL_INSTRUMENT, CostModel(), latency_sec=600, exit_lead_sec=1800)
    broker = Simulator("broker", L, Instrument(), CostModel(), latency_sec=600, exit_lead_sec=1800)
    nolat = Simulator("sin demora", L, FRACTIONAL_INSTRUMENT, CostModel())
    tracker = CounterfactualTracker(CostModel(), FRACTIONAL_INSTRUMENT, latency_sec=600)
    frac.on_reject = tracker.on_reject
    shadows = {st.key: Simulator("sombra-" + st.key, L, FRACTIONAL_INSTRUMENT, CostModel(), latency_sec=600, exit_lead_sec=1800)
               for st in ALL_STRATEGIES}
    runners = [Runner(st, frac, validated=(st.key != "swing")) for st in ALL_STRATEGIES]
    runners += [Runner(st, broker) for st in ALL_STRATEGIES]
    runners += [Runner(st, nolat) for st in ALL_STRATEGIES]
    runners += [Runner(st, shadows[st.key], experimental=True) for st in ALL_STRATEGIES]
    bt = backtest_context(fs, flags)

    def ctx_builder(r, i, now):
        ctx = bt(r, i, now)
        if not r.experimental:
            if i % 37 == 0:
                ctx.news_blackout, ctx.news_reason = True, "CPI m/m (Dato clave EE. UU., 13:30 UTC; ventana −15/+30 min)"
            ctx.fundamental_bias = -0.9 if (i // 500) % 2 else 0.6
            ctx.calendar_ok = (i // 900) % 5 != 4
        return ctx
    eng = Engine(runners, ctx_builder, news_fn=lambda ts: (ts // 300) % 53 == 0, observers=[tracker])
    for i in range(len(base)):
        eng.step(fs, i)
    sims = {s.name: s for s in [frac, broker, nolat, *shadows.values()]}
    return {"candles": candles_json(base),
            "sims": {n: {"state": s.to_dict(), "journal": [d.to_dict() for d in s.journal.items],
                         "counts": s.journal.counts} for n, s in sims.items()},
            "tracker": tracker.to_dict(), "tracker_counts": tracker.counts()}


def stats_case():
    """Generador aleatorio, evaluación estadística, métricas, validación y deterioro."""
    import random as _r
    from goldintel.backtest import degradation, select_strategy, validate_strategy
    from goldintel.config import RiskLimits
    from goldintel.evaluation import evaluate, holm, block_bootstrap
    from goldintel.metrics import clean, compute
    rng = _r.Random(20261210)
    out = {"rand": [rng.getrandbits(32) for _ in range(1500)] + [rng.randrange(7) for _ in range(500)] + [rng.choice([1, 2, 3, 4, 5]) for _ in range(500)]}
    # experimentos sintéticos: varias reglas con efectos distintos y días agrupados
    g = _r.Random(7)
    recs = []
    t0 = 1796904600
    for i in range(900):
        code = ["SPREAD", "COSTS", "NEWS", "DAILY_LOSS", "REWARD_RISK"][i % 5]
        mean = {"SPREAD": 0.35, "COSTS": -0.4, "NEWS": 0.02, "DAILY_LOSS": 0.5, "REWARD_RISK": -0.05}[code]
        eff = [] if i % 41 == 0 else [code]
        recs.append({"status": "cerrada", "r": mean + g.uniform(-1.2, 1.2), "unique_code": code if eff else None,
                     "effective_codes": eff, "decided_at": t0 + (i // 6) * 86400 + (i % 6) * 900})
    e1, st1 = evaluate(recs, {}, now=t0 + 200 * 86400)
    later = [dict(r, decided_at=r["decided_at"] + 300 * 86400) for r in recs]
    e2, st2 = evaluate(recs + later, st1, now=t0 + 600 * 86400)
    out.update(recs=recs, later=later, e1=e1, st1=st1, e2=e2, st2=st2, holm=holm({"a": 0.01, "b": 0.04, "c": 0.03, "d": 0.5}),
               boot=block_bootstrap(recs[:300])[:50])
    # validación sobre velas de prueba
    base = real_like(140, seed=3)
    fs = FrameSet(base)
    L = RiskLimits()
    reports = [validate_strategy(fs, st, L, CostModel()) for st in ALL_STRATEGIES]
    out["candles"] = candles_json(base)
    out["reports"] = reports
    sel = select_strategy(reports)
    out["selected"] = sel["key"] if sel else None
    trades = [t for r in reports for t in r["oos_trades"]]
    out["metrics"] = clean(compute([type("T", (), t) for t in trades], 1000.0))
    out["degr"] = [list(degradation(trades[:k], b)) for k in (5, 20, 25, 40, len(trades)) for b in (0.3, -0.2)]
    return out


def fake_fund(now):
    """Fundamentales deterministas: noticias analizadas, eventos USD de alto impacto y sesgo alternante."""
    from goldintel import fundamentals as F
    from goldintel.goldnews import analyze
    heads = [("Gold rises as dollar weakens ahead of Fed decision", "Reuters"),
             ("Fed signals rate cuts as inflation cools", "CNBC"),
             ("Missile strikes on oil terminals rattle markets; gold seen as safe haven", "Reuters"),
             ("Goldman Sachs just slashed its 2027 gold forecast", "Investing.com"),
             ("US CPI rises more than expected in November", "FXStreet")]
    k = (now // 900) % len(heads)
    news = []
    for j in range(3):
        t, src = heads[(k + j) % len(heads)]
        n = {"title": t + (" (%d)" % (now // 3600)), "source": src, "sources": [src], "ts": now - 600 * j, "tier": "especializada",
             "via": src, "link": "", "relevance": 5.0, "count": 1}
        a = analyze(n["title"], src, "especializada", 1)
        n.update(a)
        n["tags"] = a["relevancia"]["canales"]
        n["impact"] = "alto" if a["relevancia"]["nivel"] == "alta" and a["magnitud"] == "alta" else ("medio" if a["magnitud"] != "baja" else "bajo")
        n["tone"] = {"alcista": 1, "bajista": -1}.get(a["direccion"], 0)
        news.append(n)
    ev_t = now - now % 7200 + 5400
    events = [{"ts": ev_t, "title": ["CPI m/m", "FOMC Statement", "Crude Oil Inventories"][(now // 7200) % 3], "country": "USD",
               "impact": "High", "forecast": "0.3%", "previous": "0.2%"}]
    bias = [None, -0.9, 0.7, 0.1][(now // 10800) % 4]
    return F.FundamentalSnapshot(updated=now, bias=bias, bias_text="Sesgo de prueba %s" % bias, news=news, news_tone=0.2,
                                 news_ok=True, events=events, calendar_ok=(now // 18000) % 6 != 5,
                                 news_sources=[{"name": "prueba", "tier": "especializada", "ok": True, "read": 3, "kept": 3, "dropped": {}}])


def cycles_case(n_cycles=420, active=None, seed=4):
    from goldintel.__main__ import run_cycle_once
    from goldintel.config import Settings
    from goldintel.store import Store
    from tests.test_io import FakeRealProvider
    base = real_like(120, seed=seed)
    start = base[-3500].ts - base[-3500].ts % 300 + 60
    now = [start]
    store = Store(":memory:")
    if active:
        store.put("validation", {"data_kind": "real", "active": active,
                                 "reports": [{"key": active, "passed": True, "score": 0.1, "out_of_sample": {"expectancy_r": 0.25}}]})
    prov = FakeRealProvider(base, now)
    sent = []

    class TG:
        enabled = True

        def send(self, m):
            sent.append(m)
            return True
    s = Settings.from_env({})
    out = {"candles": candles_json(base), "start": start, "cycles": []}
    for k in range(n_cycles):
        before = len(sent)
        snap = run_cycle_once(s, store, prov, None, telegram=TG(), clock=lambda: now[0], fund_refresh=lambda key: fake_fund(now[0]))
        rec = {"now": now[0], "messages": sent[before:], "status": snap.get("status")}
        if k % 35 == 0 or k == n_cycles - 1:
            rec["snapshot"] = snap
            ns = store.get("notify_state")
            rec["notify_state"] = {**ns, "news": sorted(ns.get("news", [])), "events": sorted(ns.get("events", []))}
        out["cycles"].append(rec)
        now[0] += 300 * (4 if k % 47 == 46 else 1)     # a veces el ciclo se demora (como GitHub)
    out["final"] = {k: store.get(k) for k in ("sim_broker", "sim_fraccional", "sim_shadow_scalping", "sim_shadow_intraday",
                                               "sim_shadow_swing", "experiments", "learning_state", "last_processed_ts",
                                               "h1_next", "notify_last_id")}
    out["decisions"] = store.decisions(3000)
    return out


if __name__ == "__main__":
    part = sys.argv[2] if len(sys.argv) > 2 else "foundation"
    data = {"foundation": foundation, "engine": engine_case, "stats": stats_case, "cycles": cycles_case, "cycles_active": lambda: cycles_case(1500, "scalping", 9)}[part]()
    with open(sys.argv[1], "w") as fh:
        json.dump(data, fh)
    print(sys.argv[1], os.path.getsize(sys.argv[1]) // 1024, "KB")
