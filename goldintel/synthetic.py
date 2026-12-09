"""Generador de velas M5 SINTÉTICAS para pruebas y demostración.

NO son datos de mercado. Para que nunca se confundan con datos reales:
  * cada vela lleva origen "synthetic|generador|seed=N";
  * las fechas empiezan en el año 2099 (imposibles para datos reales: el sistema
    rechaza datos reales con fechas futuras);
  * la base de datos real y el paper trading rechazan este origen.
"""
from __future__ import annotations

import random
import time
from datetime import datetime, timezone

from .markethours import market_open
from .models import Candle
from .provenance import SYNTHETIC, make

SYNTHETIC_START = int(datetime(2099, 1, 5, tzinfo=timezone.utc).timestamp())   # lunes 5/1/2099


def generate(days: int = 120, start_ts: int = SYNTHETIC_START, start_price: float = 3800.0,
             seed: int = 7, trend_strength: float = 1.0) -> list[Candle]:
    if start_ts < SYNTHETIC_START:
        raise ValueError("Los datos sintéticos deben fecharse desde 2099 para no confundirse con datos reales")
    rng = random.Random(seed)
    src = make(SYNTHETIC, "generador", f"seed={seed}")
    made = int(time.time())
    price, vol, drift, regime_left = start_price, 1.0, 0.0, 0
    out: list[Candle] = []
    t = start_ts - start_ts % 300
    end = t + days * 86400
    while t < end:
        if not market_open(t):
            t += 300
            continue
        if regime_left <= 0:
            regime_left = rng.randint(200, 1500)
            drift = rng.choice([-1, 0, 0, 1]) * rng.uniform(0.02, 0.08) * trend_strength
        regime_left -= 1
        hour = (t // 3600) % 24
        season = 1.4 if 12 <= hour < 17 else (1.1 if 7 <= hour < 12 else 0.7)
        vol = max(0.4, min(3.0, vol * 0.995 + 0.005 + rng.gauss(0, 0.03)))
        if rng.random() < 0.0008:
            vol = min(3.0, vol * 2.2)
        sigma = 0.9 * vol * season * price / 3800.0
        o = hi = lo = p = price
        for _ in range(5):
            p += drift + rng.gauss(0, sigma)
            hi, lo = max(hi, p), min(lo, p)
        hi += abs(rng.gauss(0, sigma * 0.3))
        lo -= abs(rng.gauss(0, sigma * 0.3))
        out.append(Candle(t, round(o, 2), round(hi, 2), round(lo, 2), round(p, 2), 0, src=src, fetched_at=made))
        price = p
        t += 300
    return out
