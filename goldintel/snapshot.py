"""Construye el JSON que consume el panel web."""
from __future__ import annotations

import time

from . import SIMULATION_ONLY, __version__
from .analysis import technical_summary
from .metrics import clean, compute
from .provenance import LABEL, kind_of
from .risk import GuardContext
from .simulator import Simulator
from .timeframes import FrameSet


def _downsample(points: list, n: int = 400) -> list:
    if len(points) <= n:
        return list(points)
    step = len(points) / n
    out = [points[int(k * step)] for k in range(n)]
    out[-1] = points[-1]
    return out


def chart(fs: FrameSet, tf: str, i: int, trades: list[dict], position: dict | None, bars: int = 150) -> dict:
    k = fs.comp[tf][i]
    f = fs.frames[tf]
    lo = max(0, k - bars + 1)
    candles = [[f.ts[j], f.o[j], f.h[j], f.l[j], f.c[j]] for j in range(lo, k + 1)]
    ema20 = [f.ema20[j] and round(f.ema20[j], 2) for j in range(lo, k + 1)]
    ema50 = [f.ema50[j] and round(f.ema50[j], 2) for j in range(lo, k + 1)]
    t0 = candles[0][0] if candles else 0
    markers = []
    for t in trades:
        if t["entry_ts"] >= t0:
            markers.append({"ts": t["entry_ts"], "price": round(t["entry_price"], 2), "side": t["side"], "kind": "entrada"})
        if t["exit_ts"] >= t0:
            markers.append({"ts": t["exit_ts"], "price": round(t["exit_price"], 2), "side": t["side"], "kind": "salida",
                            "net": round(t["net_pnl"], 2)})
    if position and position["entry_ts"] >= t0:
        markers.append({"ts": position["entry_ts"], "price": round(position["entry_price"], 2),
                        "side": position["side"], "kind": "entrada"})
    return {"tf": tf, "candles": candles, "ema20": ema20, "ema50": ema50, "markers": markers}


def account_block(sim: Simulator) -> dict:
    trades = sim.trades
    m = clean(compute(trades, sim.account.initial))
    pos = sim.position.to_dict() if sim.position else None
    a = sim.account
    return {
        "mode": sim.mode,
        "label": ("Compatible con broker" if sim.mode == "broker" else "Fraccional (teórica, no ejecutable)"),
        "min_units_oz": sim.guard.inst.min_units,
        "data_kind": sim.data_kind,
        "cost_origin": sim.costs.m.origin,
        "initial": a.initial,
        "equity": round(a.equity, 2),
        "net_pnl": round(a.equity - a.initial, 2),
        "return_pct": round((a.equity / a.initial - 1) * 100, 3),
        "max_dd_usd": round(a.max_dd_usd, 2),
        "max_dd_pct": round(a.max_dd_pct, 3),
        "day_pnl": round(a.day_pnl, 2),
        "week_pnl": round(a.week_pnl, 2),
        "breaker": a.breaker,
        "metrics": m,
        "position": pos,
        "rejections": sim.rejections,
        "rejection_reasons": dict(sorted(sim.rejection_reasons.items(), key=lambda x: -x[1])[:8]),
        "equity_curve": _downsample([[trades[0].entry_ts if trades else 0, a.initial]] +
                                    [list(p) for p in sim.equity_curve]),
        "trades": [t.to_dict() for t in trades][::-1][:200],
    }


def provenance_block(fs: FrameSet, fetch_log: list[dict] | None = None) -> dict:
    srcs = sorted({c.src for c in fs.base[-2000:]})
    kind = fs.kind
    return {
        "kind": kind,
        "label": LABEL.get(kind, kind),
        "sources": srcs[-6:],
        "source_count": len(srcs),
        "first_ts": fs.base[0].ts,
        "last_ts": fs.base[-1].ts,
        "last_fetched_at": max(c.fetched_at for c in fs.base[-50:]),
        "fetch_log": (fetch_log or [])[:30],
    }


def learning_block(evaluation: dict, tracker, source: str) -> dict:
    keep = ("id", "strategy", "side", "decided_at", "status", "entry_ts", "entry_price", "exit_ts", "exit_reason",
            "r", "mfe_r", "mae_r", "effective_codes", "unique_code", "stage")
    recent = [{k: r.get(k) for k in keep} for r in tracker.records[-60:]][::-1]
    return {"source": source, "evaluation": evaluation, "counts": tracker.counts(),
            "not_evaluable": tracker.not_evaluable, "recent": recent,
            "note": ("Contabilidad EXPERIMENTAL separada: simula las oportunidades rechazadas para medir si los rechazos "
                     "fueron acertados. No afecta al capital ni modifica reglas.")}


def system_state(ctx: GuardContext, sim: Simulator, active: str | None, degraded_reason: str = "") -> dict:
    if ctx.operational_error or not ctx.data_ok:
        return {"state": "DETENIDO", "reason": ctx.operational_error or "; ".join(ctx.data_issues)}
    if sim.guard.kill_switch:
        return {"state": "DETENIDO", "reason": "Interruptor manual activado"}
    if sim.account.breaker:
        return {"state": "DETENIDO", "reason": "Cortacircuitos: " + sim.account.breaker_reason}
    if not active:
        return {"state": "OBSERVANDO", "reason": "Ninguna estrategia tiene evidencia suficiente: no se abren operaciones"}
    if ctx.strategy_degraded:
        return {"state": "OBSERVANDO", "reason": f"Estrategia suspendida por deterioro: {degraded_reason}"}
    if not ctx.market_open:
        return {"state": "EN PAUSA", "reason": "Mercado cerrado"}
    if ctx.news_blackout or ctx.abnormal:
        return {"state": "EN PAUSA", "reason": ctx.news_reason or ctx.abnormal_reason}
    return {"state": "OPERANDO", "reason": f"Estrategia activa validada: {active}"}


def build(*, mode: str, source: str, fs: FrameSet, main: Simulator, frac: Simulator, active: str | None,
          reports: list[dict], shadows: dict[str, Simulator], ctx: GuardContext, journal_tail: list[dict],
          fundamentals: dict | None, now: int | None = None, live: dict | None = None, notes: list[str] | None = None,
          degraded_reason: str = "", period: dict | None = None, fetch_log: list[dict] | None = None,
          credits: dict | None = None, learning: dict | None = None) -> dict:
    i = len(fs.base) - 1
    last = fs.base[i]
    kind_of(last.src)
    d1 = fs.frames["D1"]
    kd = fs.comp["D1"][i]
    prev_close = d1.c[kd] if kd >= 0 else None
    price = (live or {}).get("price", last.c)
    spread = main.costs.spread_at(last.ts)
    main_trades = [t.to_dict() for t in main.trades]
    shadow_trades = []
    for key, s in shadows.items():
        shadow_trades += [{**t.to_dict(), "strategy": key} for t in s.trades]
    shadow_trades.sort(key=lambda t: -t["exit_ts"])
    signals = [d for d in journal_tail if d["kind"] in ("SEÑAL", "RECHAZO", "ORDEN", "ENTRADA")][:15]
    return {
        "version": __version__,
        "simulation_only": SIMULATION_ONLY,
        "generated_at": int(now or time.time()),
        "mode": mode,
        "source": source,
        "provenance": provenance_block(fs, fetch_log),
        "credits": credits,
        "notes": notes or [],
        "period": period,
        "price": {"last": round(price, 2), "ts": (live or {}).get("ts", last.ts + 300),
                  "data_ts": last.ts, "fetched_at": last.fetched_at, "src": last.src,
                  "data_age_min": round((int(now) - (last.ts + 300)) / 60, 1) if now else None,
                  "change_pct": round((price / prev_close - 1) * 100, 2) if prev_close else None,
                  "bid_est": round(price - spread / 2, 2), "ask_est": round(price + spread / 2, 2),
                  "spread_est": round(spread, 2)},
        "status": system_state(ctx, main, active, degraded_reason),
        "protections": main.guard.status(main.account, ctx, int(main.busy), last.ts + 300),
        "limits": {k: getattr(main.limits, k) for k in main.limits.__dataclass_fields__},
        "costs_model": main.costs.describe(),
        "account": account_block(main),
        "account_fractional": account_block(frac),
        "charts": {tf: chart(fs, tf, i, main_trades, main.position.to_dict() if main.position else None)
                   for tf in ("M15", "H1", "H4", "D1")},
        "analysis": technical_summary(fs, i),
        "fundamentals": fundamentals,
        "active_strategy": active,
        "strategies": [{k: v for k, v in r.items() if k != "oos_trades"} for r in reports],
        "signals": signals,
        "trades": main_trades[::-1][:200],
        "shadow_trades": shadow_trades[:200],
        "shadow_metrics": {k: clean(compute(s.trades, s.account.initial)) for k, s in shadows.items()},
        "decisions": journal_tail[:300],
        "learning": learning,
    }
