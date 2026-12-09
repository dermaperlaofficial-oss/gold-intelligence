"""Horario del mercado de oro spot, ajustado automáticamente al horario de Nueva York.

El oro opera de domingo 18:00 a viernes 17:00 (hora de Nueva York), con una
pausa diaria de 17:00 a 18:00. En UTC eso cambia con el horario de verano de EE. UU.:
  * Invierno (EST, UTC-5): pausa 22:00–23:00 UTC · Buenos Aires 19:00–20:00.
  * Verano  (EDT, UTC-4): pausa 21:00–22:00 UTC · Buenos Aires 18:00–19:00.
El "día de trading" empieza a las 18:00 de Nueva York.

La regla de horario de verano de EE. UU. (vigente desde 2007) se calcula aquí
directamente, sin depender de la base de zonas horarias del sistema:
empieza el 2.º domingo de marzo a las 02:00 locales y termina el 1.er domingo
de noviembre a las 02:00 locales.

`minutes_of_day` sigue devolviendo minutos UTC (lo usan las ventanas de sesión
de las estrategias y la ventana de rollover de costos, que no cambian en esta versión).
"""
from __future__ import annotations

from datetime import datetime, timezone

# Desplazamiento de las velas H4/D1 (timeframes.py): los cubos diarios empiezan a las 22:00 UTC.
# Sirve en ambas estaciones: en verano la sesión abre a las 22:00 UTC; en invierno abre a las
# 23:00 UTC y la hora 22:00–23:00 está cerrada (sin velas), así que los cubos no mezclan sesiones.
DAY_OFFSET = 2 * 3600

NY_CLOSE_MIN = 17 * 60          # 17:00 Nueva York
NY_REOPEN_MIN = 18 * 60         # 18:00 Nueva York
NY_SESSION_END_MIN = 16 * 60 + 45   # 15 min antes del cierre diario


def utc(ts: int) -> datetime:
    return datetime.fromtimestamp(ts, timezone.utc)


def _nth_sunday(year: int, month: int, n: int) -> int:
    first = datetime(year, month, 1, tzinfo=timezone.utc).weekday()   # lunes = 0
    return 1 + (6 - first) % 7 + 7 * (n - 1)


def ny_offset_hours(ts: int) -> int:
    """-4 con horario de verano de Nueva York (EDT), -5 en invierno (EST)."""
    y = utc(ts).year
    start = datetime(y, 3, _nth_sunday(y, 3, 2), 7, tzinfo=timezone.utc).timestamp()   # 02:00 EST
    end = datetime(y, 11, _nth_sunday(y, 11, 1), 6, tzinfo=timezone.utc).timestamp()  # 02:00 EDT
    return -4 if start <= ts < end else -5


def ny(ts: int) -> datetime:
    """Hora local de Nueva York (devuelta como datetime 'ingenuo' en el campo UTC)."""
    return utc(ts + ny_offset_hours(ts) * 3600)


def market_open(ts: int) -> bool:
    d = ny(ts)
    wd, m = d.weekday(), d.hour * 60 + d.minute
    if wd == 5:                                  # sábado
        return False
    if wd == 6:                                  # domingo: abre a las 18:00 NY
        return m >= NY_REOPEN_MIN
    if NY_CLOSE_MIN <= m < NY_REOPEN_MIN:        # pausa diaria
        return False
    if wd == 4 and m >= NY_CLOSE_MIN:            # viernes: cierra a las 17:00 NY
        return False
    return True


def _trading_date(ts: int) -> datetime:
    # 18:00 NY + 6 h = medianoche: a partir de la reapertura cuenta como el día siguiente
    return utc(ts + ny_offset_hours(ts) * 3600 + 6 * 3600)


def trading_day_key(ts: int) -> str:
    return _trading_date(ts).strftime("%Y-%m-%d")


def trading_week_key(ts: int) -> str:
    y, w, _ = _trading_date(ts).isocalendar()
    return f"{y}-W{w:02d}"


def minutes_of_day(ts: int) -> int:
    """Minutos desde la medianoche UTC (no cambia con el horario de verano)."""
    d = utc(ts)
    return d.hour * 60 + d.minute


def is_expected_gap(prev_ts: int, ts: int, step: int = 300) -> bool:
    """True si todas las velas faltantes entre prev_ts y ts caen con el mercado cerrado."""
    t = prev_ts + step
    while t < ts:
        if market_open(t):
            return False
        t += step
    return True


def near_session_end(close_ts: int) -> bool:
    """True desde las 16:45 de Nueva York hasta la reapertura (fin de jornada operativa)."""
    d = ny(close_ts)
    return NY_SESSION_END_MIN <= d.hour * 60 + d.minute < NY_REOPEN_MIN


def before_weekend(close_ts: int) -> bool:
    return ny(close_ts).weekday() == 4 and near_session_end(close_ts)
