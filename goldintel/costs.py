"""Modelo de costos: spread, comisión, deslizamiento y swap.

Convención: los precios de las velas son precios MEDIOS. Una compra entra al
ASK (medio + spread/2 + deslizamiento) y sale al BID. Los stops y objetivos se
expresan en el lado de salida (BID para largos, ASK para cortos).
"""
from __future__ import annotations


from .config import CostModel, Instrument
from .markethours import minutes_of_day, utc
from .models import LONG

ROLLOVER_START = 20 * 60 + 50
ROLLOVER_END = 22 * 60 + 15


class Costs:
    def __init__(self, model: CostModel, instrument: Instrument):
        self.m = model
        self.inst = instrument

    def spread_at(self, ts: int, news: bool = False) -> float:
        s = self.m.spread
        mins = minutes_of_day(ts)
        if ROLLOVER_START <= mins < ROLLOVER_END:
            s *= self.m.rollover_spread_mult
        if news:
            s *= self.m.news_spread_mult
        return s

    def commission_per_unit(self) -> float:
        return self.m.commission_per_lot_rt / self.inst.oz_per_lot

    def commission(self, units: float) -> float:
        return self.commission_per_unit() * units

    def entry_price(self, side: int, mid: float, ts: int, news: bool = False) -> float:
        hs = self.spread_at(ts, news) / 2
        return mid + side * (hs + self.m.slippage_entry)

    def market_exit_price(self, side: int, mid: float, ts: int, slip: float | None = None) -> float:
        hs = self.spread_at(ts) / 2
        s = self.m.slippage_market_exit if slip is None else slip
        return mid - side * (hs + s)

    def stop_fill(self, side: int, stop_level: float) -> float:
        return stop_level - side * self.m.slippage_stop

    def rollovers(self, entry_ts: int, exit_ts: int) -> int:
        """Cantidad de rollovers (21:00 UTC) entre entrada y salida; miércoles cuenta triple."""
        count = 0
        day = (entry_ts // 86400) * 86400 + 21 * 3600
        if day <= entry_ts:
            day += 86400
        while day <= exit_ts:
            count += 3 if utc(day).weekday() == self.m.triple_swap_weekday else 1
            day += 86400
        return count

    def swap(self, side: int, units: float, entry_ts: int, exit_ts: int) -> float:
        rate = self.m.swap_long_per_oz_night if side == LONG else self.m.swap_short_per_oz_night
        return rate * units * self.rollovers(entry_ts, exit_ts)

    def round_trip_cost_per_unit(self, ts: int, news: bool = False) -> float:
        """Costo estimado por onza si la operación sale por stop."""
        return self.spread_at(ts, news) + self.m.slippage_entry + self.m.slippage_stop + self.commission_per_unit()

    def worst_swap_per_unit(self, side: int, ts: int, max_hold_sec: int, close_eod: bool) -> float:
        """Peor swap posible por onza si la operación dura su máximo (sólo cuenta si es costo)."""
        rate = self.m.swap_long_per_oz_night if side == LONG else self.m.swap_short_per_oz_night
        if rate >= 0:
            return 0.0
        end = ts + max_hold_sec
        if close_eod:   # las intradía cierran a las 20:45 UTC, antes del rollover de las 21:00
            end = min(end, ts - ts % 86400 + 20 * 3600 + 45 * 60) if ts % 86400 < 20 * 3600 + 45 * 60 else end
        return -rate * self.rollovers(ts, end)

    def describe(self) -> dict:
        return {**self.m.__dict__, "is_estimate": self.m.origin != "BROKER"}
