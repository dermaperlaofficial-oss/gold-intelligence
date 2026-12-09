"""Estrategias candidatas.

Diseño anti-sobreajuste: reglas clásicas, pocos parámetros, valores fijos
(no se optimizan sobre los datos). La validación decide si alguna tiene
evidencia suficiente; si ninguna la tiene, el sistema NO opera.
"""
from __future__ import annotations

from .markethours import minutes_of_day
from .models import LONG, SHORT, Signal
from .timeframes import Cursor


def trend_dir(cur: Cursor, slope_back: int = 5) -> int:
    c, e20, e50, e50b = cur.val("c"), cur.val("ema20"), cur.val("ema50"), cur.val("ema50", slope_back)
    if None in (c, e20, e50, e50b):
        return 0
    if c > e50 and e20 > e50 and e50 > e50b:
        return LONG
    if c < e50 and e20 < e50 and e50 < e50b:
        return SHORT
    return 0


def in_session(ts: int, start_h: int, end_h: int) -> bool:
    m = minutes_of_day(ts)
    return start_h * 60 <= m < end_h * 60


class Strategy:
    key = ""
    label = ""
    style = ""
    decision_tf = ""
    tfs: tuple = ()
    description = ""
    short_term = False

    def evaluate(self, mv: dict[str, Cursor], now: int) -> Signal | None:
        raise NotImplementedError

    def info(self) -> dict:
        return {"key": self.key, "label": self.label, "style": self.style,
                "decision_tf": self.decision_tf, "tfs": list(self.tfs), "description": self.description}


class ScalpingPullback(Strategy):
    key = "scalping"
    label = "Scalping M5: retroceso a EMA20 a favor de H1"
    style = "scalping"
    decision_tf = "M5"
    tfs = ("M5", "H1")
    short_term = True
    description = ("Opera sólo 07–17 UTC. Tendencia definida en H1 (precio y EMA20 sobre/bajo EMA50 con "
                   "pendiente). Entra cuando M5 retrocede a la EMA20 y cierra de nuevo a favor con vela de "
                   "rechazo. Stop bajo/sobre el extremo de 3 velas, objetivo 1,5R, máximo 2 h.")
    rr = 1.5

    def evaluate(self, mv, now):
        if not in_session(now, 7, 17):
            return None
        m5, h1 = mv["M5"], mv["H1"]
        trend = trend_dir(h1)
        if trend == 0:
            return None
        c, o, e20, atr, rsi = (m5.val(x) for x in ("c", "o", "ema20", "atr14", "rsi14"))
        l1, h1v, e20b = m5.val("l", 1), m5.val("h", 1), m5.val("ema20", 1)
        if None in (c, o, e20, atr, rsi, l1, h1v, e20b) or atr <= 0:
            return None
        if trend == LONG:
            touched = l1 <= e20b or m5.val("l") <= e20
            if not (touched and c > e20 and c > o and 40 <= rsi <= 65):
                return None
            stop = min(m5.window("l", 3)) - 0.2 * atr
        else:
            touched = h1v >= e20b or m5.val("h") >= e20
            if not (touched and c < e20 and c < o and 35 <= rsi <= 60):
                return None
            stop = max(m5.window("h", 3)) + 0.2 * atr
        dist = (c - stop) * trend
        if dist < 0.5 * atr:
            stop = c - trend * 0.5 * atr
            dist = 0.5 * atr
        if dist > 2.0 * atr:
            return None
        target = c + trend * self.rr * dist
        reason = (f"Tendencia H1 {'alcista' if trend > 0 else 'bajista'} (cierre {h1.val('c'):.2f} vs EMA50 "
                  f"{h1.val('ema50'):.2f}); retroceso a EMA20 M5 ({e20:.2f}) con vela de rechazo; RSI M5 {rsi:.0f}; "
                  f"ATR M5 {atr:.2f}")
        return Signal(self.key, trend, now, c, stop, target, reason, 2 * 3600, close_eod=True)


class IntradayBreakout(Strategy):
    key = "intraday"
    label = "Intradía M15: ruptura de canal 20 a favor de H4"
    style = "intraday"
    decision_tf = "M15"
    tfs = ("M15", "H4")
    short_term = True
    description = ("Opera 07–19 UTC. Tendencia definida en H4. Entra cuando M15 cierra por encima del máximo "
                   "(o debajo del mínimo) de las 20 velas previas, con volatilidad no extrema. Stop 1,5×ATR, "
                   "objetivo 2R, máximo 8 h y cierre antes del fin de jornada.")
    rr = 2.0

    def evaluate(self, mv, now):
        if not in_session(now, 7, 19):
            return None
        m15, h4 = mv["M15"], mv["H4"]
        trend = trend_dir(h4, 3)
        if trend == 0:
            return None
        c, o, atr, hi, lo, ar = (m15.val(x) for x in ("c", "o", "atr14", "dch20", "dcl20", "atr_ratio"))
        if None in (c, o, atr, hi, lo) or atr <= 0:
            return None
        if ar is not None and ar > 2.0:
            return None
        if trend == LONG and not (c > hi and c > o):
            return None
        if trend == SHORT and not (c < lo and c < o):
            return None
        stop = c - trend * 1.5 * atr
        target = c + trend * self.rr * 1.5 * atr
        lvl = hi if trend == LONG else lo
        reason = (f"Tendencia H4 {'alcista' if trend > 0 else 'bajista'}; M15 rompe el "
                  f"{'máximo' if trend > 0 else 'mínimo'} de 20 velas ({lvl:.2f}) con cierre {c:.2f}; ATR M15 {atr:.2f}")
        return Signal(self.key, trend, now, c, stop, target, reason, 8 * 3600, close_eod=True)


class SwingPullback(Strategy):
    key = "swing"
    label = "Swing H4: retroceso a EMA20 a favor de D1"
    style = "swing"
    decision_tf = "H4"
    tfs = ("H4", "D1")
    description = ("Tendencia definida en D1. Entra cuando H4 retrocede a la EMA20 y cierra a favor. "
                   "Stop bajo/sobre el extremo de 3 velas H4 (entre 1 y 3 ATR), objetivo 2R, máximo 10 días; "
                   "cierra antes del fin de semana para evitar gaps.")
    rr = 2.0

    def evaluate(self, mv, now):
        h4, d1 = mv["H4"], mv["D1"]
        trend = trend_dir(d1, 3)
        if trend == 0:
            return None
        c, o, e20, atr, rsi = (h4.val(x) for x in ("c", "o", "ema20", "atr14", "rsi14"))
        if None in (c, o, e20, atr, rsi) or atr <= 0:
            return None
        if trend == LONG:
            if not (h4.val("l") <= e20 * 1.001 and c > e20 and c > o and 40 <= rsi <= 70):
                return None
            stop = min(h4.window("l", 3)) - 0.5 * atr
        else:
            if not (h4.val("h") >= e20 * 0.999 and c < e20 and c < o and 30 <= rsi <= 60):
                return None
            stop = max(h4.window("h", 3)) + 0.5 * atr
        dist = (c - stop) * trend
        if dist < atr:
            stop, dist = c - trend * atr, atr
        if dist > 3 * atr:
            return None
        target = c + trend * self.rr * dist
        reason = (f"Tendencia D1 {'alcista' if trend > 0 else 'bajista'} (EMA20 {d1.val('ema20'):.2f} vs EMA50 "
                  f"{d1.val('ema50'):.2f}); retroceso H4 a EMA20 ({e20:.2f}); RSI H4 {rsi:.0f}; ATR H4 {atr:.2f}")
        return Signal(self.key, trend, now, c, stop, target, reason, 10 * 86400, close_eod=False)


ALL_STRATEGIES = [ScalpingPullback(), IntradayBreakout(), SwingPullback()]
BY_KEY = {s.key: s for s in ALL_STRATEGIES}
