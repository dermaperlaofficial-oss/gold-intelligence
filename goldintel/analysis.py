"""Análisis técnico multi-temporalidad: tendencia, soportes/resistencias, volatilidad."""
from __future__ import annotations

from .strategies import trend_dir
from .timeframes import Cursor, FrameSet

TREND_LABEL = {1: "alcista", -1: "bajista", 0: "lateral / sin tendencia clara"}


def vol_regime(ar) -> str:
    if ar is None:
        return "s/d"
    if ar < 0.7:
        return "baja"
    if ar < 1.3:
        return "normal"
    if ar < 2.0:
        return "alta"
    return "extrema"


def pivots(cur: Cursor, lookback: int = 120, k: int = 2) -> tuple[list[float], list[float]]:
    f, i = cur.f, cur.i
    highs, lows = [], []
    for j in range(max(k, i - lookback), i - k + 1):
        if f.h[j] == max(f.h[j - k:j + k + 1]):
            highs.append(f.h[j])
        if f.l[j] == min(f.l[j - k:j + k + 1]):
            lows.append(f.l[j])
    return highs, lows


def cluster(levels: list[float], tol: float) -> list[tuple[float, int]]:
    out: list[list[float]] = []
    for lv in sorted(levels):
        if out and lv - out[-1][-1] <= tol:
            out[-1].append(lv)
        else:
            out.append([lv])
    return [(sum(g) / len(g), len(g)) for g in out]


def technical_summary(fs: FrameSet, i: int) -> dict:
    rows = []
    trends = {}
    for tf in ("M5", "M15", "H1", "H4", "D1"):
        k = fs.comp[tf][i]
        if k < 1:
            continue
        cur = Cursor(fs.frames[tf], k)
        t = trend_dir(cur) if k >= 60 else 0
        trends[tf] = t
        c, atr = cur.val("c"), cur.val("atr14")
        rows.append({
            "tf": tf, "trend": TREND_LABEL[t], "trend_dir": t, "close": c,
            "ema20": _r(cur.val("ema20")), "ema50": _r(cur.val("ema50")), "ema200": _r(cur.val("ema200")),
            "rsi": _r(cur.val("rsi14"), 1), "atr": _r(atr), "atr_pct": _r(atr / c * 100, 3) if atr and c else None,
            "volatility": vol_regime(cur.val("atr_ratio")),
        })
    price = fs.base[i].c
    levels = {"supports": [], "resistances": []}
    k1 = fs.comp["H1"][i]
    if k1 >= 30:
        cur1 = Cursor(fs.frames["H1"], k1)
        atr1 = cur1.val("atr14") or price * 0.002
        hs, ls = [], []
        for tf in ("H1", "H4"):
            kk = fs.comp[tf][i]
            if kk >= 10:
                h, l = pivots(Cursor(fs.frames[tf], kk))
                hs += h
                ls += l
        cl = cluster(hs + ls, 0.35 * atr1)
        sup = sorted([(p, n) for p, n in cl if p < price], key=lambda x: -x[0])[:3]
        res = sorted([(p, n) for p, n in cl if p > price], key=lambda x: x[0])[:3]
        levels["supports"] = [{"price": round(p, 2), "touches": n} for p, n in sup]
        levels["resistances"] = [{"price": round(p, 2), "touches": n} for p, n in res]
    kd = fs.comp["D1"][i]
    if kd >= 0:
        d = fs.frames["D1"]
        H, L, C = d.h[kd], d.l[kd], d.c[kd]
        P = (H + L + C) / 3
        levels["daily_pivots"] = {"P": round(P, 2), "R1": round(2 * P - L, 2), "S1": round(2 * P - H, 2),
                                  "prev_high": H, "prev_low": L}
    score = sum(trends.get(tf, 0) * w for tf, w in (("D1", 0.35), ("H4", 0.3), ("H1", 0.2), ("M15", 0.1), ("M5", 0.05)))
    bias = "alcista" if score >= 0.4 else ("bajista" if score <= -0.4 else "neutral / mixto")
    aligned = [tf for tf, t in trends.items() if t != 0]
    summary = (f"Sesgo técnico {bias} (puntaje {score:+.2f}). "
               + ("Tendencias: " + ", ".join(f"{tf} {TREND_LABEL[trends[tf]]}" for tf in aligned) + "."
                  if aligned else "Ninguna temporalidad muestra tendencia clara."))
    return {"timeframes": rows, "levels": levels, "bias_score": round(score, 2), "bias": bias, "summary": summary}


def _r(x, n=2):
    return round(x, n) if isinstance(x, (int, float)) else None
