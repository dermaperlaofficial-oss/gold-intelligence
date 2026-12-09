from goldintel.models import Candle
from goldintel.provenance import REAL, SYNTHETIC, make

MON = 1767571200 + 8 * 3600   # lunes 2026-01-05 08:00 UTC
SRC_TEST = make(REAL, "twelvedata", "XAU/USD 5min sha256:prueba")   # etiqueta "real" SOLO para pruebas unitarias
SRC_SYN = make(SYNTHETIC, "generador", "seed=0")
FETCHED = 1800000000


def bar(ts, o, h, l, c, src=SRC_TEST):
    return Candle(ts, o, h, l, c, src=src, fetched_at=FETCHED)


def flat_series(n, start=MON, price=3800.0, rng=1.0, src=SRC_TEST):
    return [Candle(start + i * 300, price, price + rng, price - rng, price, src=src, fetched_at=FETCHED)
            for i in range(n)]


def relabel(candles, src=SRC_TEST, shift=0):
    """Copia velas con otra etiqueta/fecha (sólo pruebas)."""
    return [Candle(c.ts + shift, c.o, c.h, c.l, c.c, c.v, src=src, fetched_at=FETCHED) for c in candles]
