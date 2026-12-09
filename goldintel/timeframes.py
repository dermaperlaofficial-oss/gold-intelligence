"""Temporalidades: re-muestreo, indicadores por temporalidad y vista sin futuro.

`FrameSet` construye M5/M15/H1/H4/D1 a partir de velas base M5 (o de H1
provistas) y calcula, para cada vela base i, el índice de la última vela
COMPLETA de cada temporalidad. Las estrategias sólo pueden leer esos índices.
"""
from __future__ import annotations

from . import indicators as ind
from .markethours import DAY_OFFSET
from .models import Candle
from .provenance import ProvenanceError, check_uniform

TF_SECONDS = {"M5": 300, "M15": 900, "H1": 3600, "H4": 14400, "D1": 86400}
TF_OFFSET = {"M5": 0, "M15": 0, "H1": 0, "H4": DAY_OFFSET, "D1": DAY_OFFSET}
WARMUP = 60


def bucket_start(ts: int, tf: str) -> int:
    sec, off = TF_SECONDS[tf], TF_OFFSET[tf]
    return ((ts + off) // sec) * sec - off


def resample(candles: list[Candle], tf: str) -> list[Candle]:
    out: list[Candle] = []
    cur = None
    for c in candles:
        b = bucket_start(c.ts, tf)
        if cur is None or cur.ts != b:
            cur = Candle(b, c.o, c.h, c.l, c.c, c.v, src=c.src, fetched_at=c.fetched_at)
            out.append(cur)
        else:
            cur.h = max(cur.h, c.h)
            cur.l = min(cur.l, c.l)
            cur.c = c.c
            cur.v += c.v
            cur.fetched_at = max(cur.fetched_at, c.fetched_at)
    return out


class Frame:
    def __init__(self, name: str, candles: list[Candle]):
        self.name = name
        self.candles = candles
        self.ts = [c.ts for c in candles]
        self.o = [c.o for c in candles]
        self.h = [c.h for c in candles]
        self.l = [c.l for c in candles]
        self.c = [c.c for c in candles]
        self.ema20 = ind.ema(self.c, 20)
        self.ema50 = ind.ema(self.c, 50)
        self.ema200 = ind.ema(self.c, 200)
        self.atr14 = ind.atr(self.h, self.l, self.c, 14)
        self.atr_slow = ind.ema(self.atr14, 100)
        self.atr_ratio = ind.ratio(self.atr14, self.atr_slow)
        self.rsi14 = ind.rsi(self.c, 14)
        self.dch20, self.dcl20 = ind.donchian_prev(self.h, self.l, 20)

    def __len__(self):
        return len(self.candles)


class Cursor:
    """Vista de una temporalidad hasta el índice i (incluido)."""
    __slots__ = ("f", "i")

    def __init__(self, frame: Frame, i: int):
        self.f, self.i = frame, i

    def val(self, name: str, back: int = 0):
        j = self.i - back
        if j < 0:
            return None
        return getattr(self.f, name)[j]

    def window(self, name: str, n: int) -> list:
        j = self.i + 1
        return getattr(self.f, name)[max(0, j - n):j]


class FrameSet:
    def __init__(self, base: list[Candle], provided: dict[str, list[Candle]] | None = None):
        provided = provided or {}
        self.kind = check_uniform(base)
        for tf, cs in provided.items():
            k = check_uniform(cs)
            if k is not None and k != self.kind:
                raise ProvenanceError(f"{tf} tiene origen {k} y M5 tiene {self.kind}: no se mezclan")
        self.base = base
        self.frames: dict[str, Frame] = {"M5": Frame("M5", base)}
        h1_src = provided.get("H1")
        for tf in ("M15", "H1", "H4", "D1"):
            if tf in provided:
                candles = provided[tf]
            elif tf in ("H4", "D1") and h1_src:
                candles = resample(h1_src, tf)
            else:
                candles = resample(base, tf)
            self.frames[tf] = Frame(tf, candles)
        self.comp: dict[str, list[int]] = {}
        closes = [c.ts + 300 for c in base]
        for tf, fr in self.frames.items():
            if tf == "M5":
                self.comp[tf] = list(range(len(base)))
                continue
            dur, k, arr, comp = TF_SECONDS[tf], -1, fr.ts, []
            for close in closes:
                while k + 1 < len(arr) and arr[k + 1] + dur <= close:
                    k += 1
                comp.append(k)
            self.comp[tf] = comp

    def event(self, tf: str, i: int) -> bool:
        """True si en la vela base i se completó una vela de `tf`."""
        if tf == "M5":
            return True
        c = self.comp[tf]
        return c[i] >= 0 and (i == 0 or c[i] != c[i - 1])

    def view(self, tfs, i: int, warmup: int = WARMUP) -> dict[str, Cursor] | None:
        out = {}
        for tf in tfs:
            k = self.comp[tf][i]
            if k < warmup:
                return None
            out[tf] = Cursor(self.frames[tf], k)
        return out
