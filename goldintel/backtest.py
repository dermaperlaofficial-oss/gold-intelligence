"""Backtesting, validación fuera de muestra y detección de deterioro."""
from __future__ import annotations

import math
from dataclasses import dataclass

from .config import RESEARCH_INSTRUMENT, CostModel, Instrument, RiskLimits
from .engine import Engine, Runner, backtest_context, gap_flags
from .journal import Journal
from .metrics import clean, compute
from .simulator import Simulator
from .strategies import Strategy
from .timeframes import FrameSet


def run_backtest(fs: FrameSet, strategy: Strategy, limits: RiskLimits, instrument: Instrument,
                 costs: CostModel, start: int = 0, end: int | None = None, journal: Journal | None = None,
                 flags: list[bool] | None = None, validated: bool = True, name: str = "backtest",
                 log_rejections: bool = True, latency_sec: int = 600) -> Simulator:
    end = len(fs.base) if end is None else end
    flags = flags if flags is not None else gap_flags(fs.base)
    sim = Simulator(name, limits, instrument, costs, journal or Journal(keep=20000), log_rejections=log_rejections,
                    latency_sec=latency_sec, exit_lead_sec=1800 if latency_sec else 0)
    runner = Runner(strategy, sim, validated=validated)
    eng = Engine([runner], backtest_context(fs, flags))
    for i in range(start, end):
        eng.step(fs, i)
    if end > start:
        sim.force_close(fs.base[end - 1])
    return sim


@dataclass(frozen=True)
class Criteria:
    """Criterios mínimos de evidencia (sobre el tramo FUERA de muestra)."""
    oos_fraction: float = 0.4
    folds: int = 4
    min_trades: int = 30
    min_expectancy_r: float = 0.05
    min_profit_factor: float = 1.15
    max_dd_r: float = 12.0
    min_positive_folds: float = 0.6
    max_decay: float = 0.5      # el tramo OOS no puede rendir < 50% del tramo IS


def validate_strategy(fs: FrameSet, strategy: Strategy, limits: RiskLimits, costs: CostModel,
                      criteria: Criteria = Criteria(), flags=None, latency_sec: int = 600) -> dict:
    """Mide la estrategia en múltiplos de R (instrumento de investigación, netos de costos)."""
    flags = flags if flags is not None else gap_flags(fs.base)
    n = len(fs.base)
    split = int(n * (1 - criteria.oos_fraction))
    common = dict(limits=limits, instrument=RESEARCH_INSTRUMENT, costs=costs, flags=flags, log_rejections=False,
                  latency_sec=latency_sec)
    is_sim = run_backtest(fs, strategy, start=0, end=split, **common)
    oos_sim = run_backtest(fs, strategy, start=split, end=n, **common)
    m_is = compute(is_sim.trades, limits.initial_capital)
    m_oos = compute(oos_sim.trades, limits.initial_capital)
    folds = []
    size = n // criteria.folds
    for k in range(criteria.folds):
        s = run_backtest(fs, strategy, start=k * size, end=(k + 1) * size if k < criteria.folds - 1 else n, **common)
        fm = compute(s.trades, limits.initial_capital)
        folds.append({"fold": k + 1, "trades": fm["trades"], "expectancy_r": round(fm["expectancy_r"], 4),
                      "net_profit": round(fm["net_profit"], 2)})
    active_folds = [f for f in folds if f["trades"] >= 5]
    pos_frac = (sum(1 for f in active_folds if f["expectancy_r"] > 0) / len(active_folds)) if active_folds else 0.0

    c = criteria
    fails = []
    if m_oos["trades"] < c.min_trades:
        fails.append(f"Pocas operaciones fuera de muestra ({m_oos['trades']} < {c.min_trades})")
    if m_oos["expectancy_r"] < c.min_expectancy_r:
        fails.append(f"Expectativa neta OOS {m_oos['expectancy_r']:+.3f} R < {c.min_expectancy_r} R")
    pf = m_oos["profit_factor"]
    if pf is None or (not math.isinf(pf) and pf < c.min_profit_factor):
        fails.append(f"Factor de beneficio OOS {pf:.2f} < {c.min_profit_factor}")
    if m_oos["max_dd_r"] > c.max_dd_r:
        fails.append(f"Drawdown OOS {m_oos['max_dd_r']:.1f} R > {c.max_dd_r} R")
    if not active_folds:
        fails.append("Ningún tramo walk-forward tiene operaciones suficientes (≥5) para evaluar estabilidad")
    elif pos_frac < c.min_positive_folds:
        fails.append(f"Sólo {pos_frac:.0%} de los tramos walk-forward son positivos (< {c.min_positive_folds:.0%})")
    if m_is["expectancy_r"] <= 0:
        fails.append("Expectativa negativa también dentro de muestra")
    elif m_oos["expectancy_r"] < m_is["expectancy_r"] * c.max_decay:
        fails.append("Deterioro fuerte entre dentro y fuera de muestra (posible sobreajuste)")

    return {
        **strategy.info(),
        "data_kind": fs.kind,
        "data_sources": sorted({c.src for c in (fs.base[0], fs.base[-1])}),
        "cost_origin": costs.origin,
        "measured_in": "R (simulación fraccional, neta de costos)",
        "execution_latency_sec": latency_sec,
        "passed": not fails,
        "reasons": fails or ["Cumple todos los criterios de evidencia fuera de muestra"],
        "score": round(m_oos["lcb_r"], 4) if m_oos["trades"] > 1 else None,
        "in_sample": clean(m_is),
        "out_of_sample": clean(m_oos),
        "folds": folds,
        "positive_folds": round(pos_frac, 3),
        "oos_rejections": oos_sim.rejections,
        "oos_trades": [t.to_dict() for t in oos_sim.trades],
        "period": {"start": fs.base[0].ts, "split": fs.base[split].ts if split < n else None, "end": fs.base[-1].ts},
    }


def select_strategy(reports: list[dict]) -> dict | None:
    """Elige la validada con mayor límite inferior de expectativa (evidencia ajustada al riesgo)."""
    ok = [r for r in reports if r["passed"]]
    if not ok:
        return None
    return max(ok, key=lambda r: r["score"] if r["score"] is not None else -1e9)


def degradation(trades: list, baseline_r: float, window: int = 20, z_limit: float = -2.0,
                max_dd_r: float = 8.0) -> tuple[bool, str]:
    rs = [t.r_multiple if hasattr(t, "r_multiple") else t["r_multiple"] for t in trades][-window:]
    if len(rs) < window:
        return False, f"Muestra reciente insuficiente ({len(rs)}/{window} operaciones)"
    mean = sum(rs) / len(rs)
    sd = math.sqrt(sum((r - mean) ** 2 for r in rs) / (len(rs) - 1))
    se = sd / math.sqrt(len(rs)) if sd > 0 else 1e-9
    z = (mean - baseline_r) / se
    cum = pk = dd = 0.0
    for r in rs:
        cum += r
        pk = max(pk, cum)
        dd = max(dd, pk - cum)
    if mean < 0 and z < z_limit:
        return True, f"Expectativa reciente {mean:+.2f} R muy inferior a la validada {baseline_r:+.2f} R (z={z:.1f})"
    if dd > max_dd_r:
        return True, f"Drawdown reciente {dd:.1f} R supera {max_dd_r} R"
    return False, f"Sin deterioro (reciente {mean:+.2f} R vs validada {baseline_r:+.2f} R)"
