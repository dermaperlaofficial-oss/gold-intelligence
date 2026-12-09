"""Métricas de rendimiento, siempre NETAS de costos."""
from __future__ import annotations

import math


def compute(trades: list, initial: float) -> dict:
    n = len(trades)
    nets = [t.net_pnl for t in trades]
    rs = [t.r_multiple for t in trades]
    wins = [x for x in nets if x > 0]
    losses = [x for x in nets if x <= 0]
    gross_profit = sum(wins)
    gross_loss = -sum(losses)
    net = sum(nets)
    eq, peak, max_dd, max_dd_pct = initial, initial, 0.0, 0.0
    for x in nets:
        eq += x
        peak = max(peak, eq)
        dd = peak - eq
        max_dd = max(max_dd, dd)
        max_dd_pct = max(max_dd_pct, dd / peak * 100 if peak else 0)
    # Drawdown en R
    cum, pk, dd_r = 0.0, 0.0, 0.0
    for r in rs:
        cum += r
        pk = max(pk, cum)
        dd_r = max(dd_r, pk - cum)
    mean_r = sum(rs) / n if n else 0.0
    sd_r = math.sqrt(sum((r - mean_r) ** 2 for r in rs) / (n - 1)) if n > 1 else 0.0
    se_r = sd_r / math.sqrt(n) if n > 1 else float("inf")
    avg_win = gross_profit / len(wins) if wins else 0.0
    avg_loss = gross_loss / len(losses) if losses else 0.0
    costs = {
        "spread": sum(t.spread_cost for t in trades),
        "slippage": sum(t.slippage_cost for t in trades),
        "commission": sum(t.commission for t in trades),
        "swap": -sum(t.swap for t in trades),
    }
    costs["total"] = sum(costs.values())
    return {
        "trades": n,
        "wins": len(wins),
        "losses": len(losses),
        "win_rate": len(wins) / n * 100 if n else 0.0,
        "net_profit": net,
        "gross_profit_before_costs": sum(t.gross_pnl for t in trades),
        "return_pct": net / initial * 100 if initial else 0.0,
        "profit_factor": (gross_profit / gross_loss) if gross_loss > 0 else (float("inf") if gross_profit > 0 else 0.0),
        "expectancy_usd": net / n if n else 0.0,
        "expectancy_r": mean_r,
        "sd_r": sd_r,
        "t_stat": (mean_r / se_r) if (n > 1 and se_r > 0 and se_r != float("inf")) else 0.0,
        "lcb_r": (mean_r - se_r) if n > 1 else -1.0,
        "avg_win": avg_win,
        "avg_loss": avg_loss,
        "payoff": (avg_win / avg_loss) if avg_loss > 0 else 0.0,
        "max_dd_usd": max_dd,
        "max_dd_pct": max_dd_pct,
        "max_dd_r": dd_r,
        "costs": costs,
    }


def clean(m: dict) -> dict:
    """Convierte inf/nan en valores serializables."""
    out = {}
    for k, v in m.items():
        if isinstance(v, dict):
            out[k] = clean(v)
        elif isinstance(v, float) and (math.isinf(v) or math.isnan(v)):
            out[k] = None
        elif isinstance(v, float):
            out[k] = round(v, 4)
        else:
            out[k] = v
    return out
