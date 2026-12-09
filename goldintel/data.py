"""Fuentes de precios, control de créditos y control de calidad de datos."""
from __future__ import annotations

import csv
import hashlib
import json
import os
import time
from datetime import datetime, timezone

from .markethours import is_expected_gap, market_open
from .models import Candle
from .net import FetchError, get_json, redact
from .provenance import EXTERNAL, REAL, SYNTHETIC, ProvenanceError, check_uniform, kind_of, make
from .timeframes import TF_SECONDS

TD_INTERVAL = {"M5": "5min", "M15": "15min", "H1": "1h", "H4": "4h", "D1": "1day"}
FUTURE_TOLERANCE = 300


def parse_ts(s: str) -> int:
    s = s.strip()
    if s.replace(".", "", 1).isdigit():
        v = float(s)
        return int(v / 1000 if v > 1e11 else v)
    s = s.replace("T", " ").replace("Z", "")
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M", "%Y-%m-%d", "%Y.%m.%d %H:%M:%S", "%Y.%m.%d %H:%M",
                "%d.%m.%Y %H:%M:%S.%f", "%d.%m.%Y %H:%M:%S"):
        try:
            return int(datetime.strptime(s[:26], fmt).replace(tzinfo=timezone.utc).timestamp())
        except ValueError:
            continue
    raise ValueError(f"fecha no reconocida: {s!r}")


def iso(ts: int) -> str:
    return datetime.fromtimestamp(ts, timezone.utc).strftime("%Y-%m-%d %H:%M:%S")


def sha256_file(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


# ---------------------------------------------------------------- CSV
def load_csv(path: str, now: int | None = None) -> list[Candle]:
    """CSV con columnas fecha (UTC), open, high, low, close[, volume][, source, fetched_at].

    * Si trae `source`/`fetched_at` (archivos creados por `download`), se conservan.
    * Si no, el origen es EXTERNO (no verificado) e incluye el SHA-256 del archivo.
    * Se rechazan fechas futuras salvo en datos sintéticos.
    """
    now = int(time.time()) if now is None else now
    digest = sha256_file(path)
    ext_src = make(EXTERNAL, "csv", f"sha256:{digest[:16]} {os.path.basename(path)[:60].replace('|', '_')}")
    imported = now
    out = []
    with open(path, newline="", encoding="utf-8") as fh:
        rd = csv.DictReader(fh)
        cols = {c.lower().strip(): c for c in rd.fieldnames or []}
        tcol = next((cols[c] for c in ("timestamp", "time", "datetime", "date", "gmt time", "local time") if c in cols), None)
        if not tcol:
            raise ValueError("El CSV necesita una columna de fecha (timestamp/time/datetime/date)")
        g = lambda row, k: float(row[cols[k]])
        bad = 0
        for row in rd:
            try:
                src = row[cols["source"]].strip() if "source" in cols and row.get(cols["source"]) else ext_src
                kind_of(src)
                fa = int(float(row[cols["fetched_at"]])) if "fetched_at" in cols and row.get(cols["fetched_at"]) else imported
                c = Candle(parse_ts(row[tcol]), g(row, "open"), g(row, "high"), g(row, "low"), g(row, "close"),
                           float(row[cols["volume"]]) if "volume" in cols and row[cols["volume"]] else 0.0,
                           src=src, fetched_at=fa)
            except (ValueError, KeyError):
                bad += 1
                continue
            out.append(c)
    kind = check_uniform(out)
    if kind != SYNTHETIC:
        future = [c for c in out if c.ts > now + FUTURE_TOLERANCE]
        if future:
            raise ProvenanceError(f"El CSV tiene {len(future)} velas con fecha futura ({iso(future[0].ts)}): "
                                  "no pueden ser datos reales")
    out.sort(key=lambda c: c.ts)
    dedup = []
    for c in out:
        if dedup and dedup[-1].ts == c.ts:
            dedup[-1] = c
        else:
            dedup.append(c)
    return dedup


def save_csv(path: str, candles: list[Candle]) -> None:
    check_uniform(candles)
    with open(path, "w", newline="", encoding="utf-8") as fh:
        w = csv.writer(fh)
        w.writerow(["timestamp", "open", "high", "low", "close", "volume", "source", "fetched_at"])
        for c in candles:
            w.writerow([iso(c.ts), c.o, c.h, c.l, c.c, c.v, c.src, c.fetched_at])


# ---------------------------------------------------------- créditos
class CreditMeter:
    """Presupuesto de créditos de Twelve Data (por minuto y por día UTC). Persistible."""

    def __init__(self, daily_budget: int = 700, per_minute: int = 7, store=None, clock=time.time, sleep=time.sleep):
        self.daily_budget, self.per_minute = daily_budget, per_minute
        self.store, self.clock, self.sleep = store, clock, sleep
        st = (store.get("td_credits") if store else None) or {}
        self.day = st.get("day", "")
        self.used_today = st.get("used", 0)
        self.recent: list[float] = []

    def _today(self) -> str:
        return datetime.fromtimestamp(self.clock(), timezone.utc).strftime("%Y-%m-%d")

    def acquire(self, n: int = 1) -> None:
        if self._today() != self.day:
            self.day, self.used_today = self._today(), 0
        if self.used_today + n > self.daily_budget:
            raise FetchError(f"Presupuesto diario de créditos agotado ({self.used_today}/{self.daily_budget}); "
                             "se reanuda a medianoche UTC")
        while True:
            now = self.clock()
            self.recent = [t for t in self.recent if now - t < 60]
            if len(self.recent) + n <= self.per_minute:
                break
            self.sleep(max(0.5, 60 - (now - self.recent[0]) + 0.5))
        self.recent += [self.clock()] * n
        self.used_today += n
        if self.store:
            self.store.put("td_credits", {"day": self.day, "used": self.used_today, "budget": self.daily_budget})

    def status(self) -> dict:
        return {"day": self.day, "used": self.used_today, "budget": self.daily_budget, "per_minute": self.per_minute}


# ---------------------------------------------------------- Twelve Data
class TwelveData:
    """Precios XAU/USD vía Twelve Data. Cada respuesta se registra (sin la clave) con su SHA-256."""
    BASE = "https://api.twelvedata.com"
    RETRY_WAITS = (15, 45)

    def __init__(self, api_key: str, meter: CreditMeter | None = None, symbol: str = "XAU/USD",
                 fetch=get_json, log_sink=None, clock=time.time, sleep=time.sleep):
        if not api_key:
            raise ValueError("Falta TWELVEDATA_API_KEY")
        self.key, self.symbol, self.fetch = api_key, symbol, fetch
        self.meter = meter or CreditMeter(clock=clock, sleep=sleep)
        self.log_sink, self.clock, self.sleep = log_sink, clock, sleep
        self.calls = 0

    @staticmethod
    def parse(payload: dict, fetched_at: int, symbol: str = "XAU/USD", interval: str | None = None) -> list[Candle]:
        if not isinstance(payload, dict) or payload.get("status") == "error":
            msg = payload.get("message") if isinstance(payload, dict) else "respuesta inválida"
            code = payload.get("code") if isinstance(payload, dict) else None
            raise FetchError(f"Twelve Data {code or ''}: {msg}")
        meta = payload.get("meta") or {}
        if meta.get("symbol") and meta["symbol"] != symbol:
            raise FetchError(f"Símbolo inesperado en la respuesta: {meta['symbol']}")
        if interval and meta.get("interval") and meta["interval"] != interval:
            raise FetchError(f"Intervalo inesperado en la respuesta: {meta['interval']}")
        digest = hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()
        src = make(REAL, "twelvedata", f"{symbol} {interval or meta.get('interval', '?')} sha256:{digest[:16]}")
        out = []
        for v in payload.get("values", []):
            c = Candle(parse_ts(v["datetime"]), float(v["open"]), float(v["high"]), float(v["low"]),
                       float(v["close"]), float(v.get("volume") or 0), src=src, fetched_at=int(fetched_at))
            if c.ts > fetched_at + FUTURE_TOLERANCE:
                raise FetchError(f"Vela con fecha futura ({iso(c.ts)}): respuesta descartada")
            out.append(c)
        out.sort(key=lambda c: c.ts)
        if len({c.ts for c in out}) != len(out):
            raise FetchError("Velas duplicadas en la respuesta")
        return out

    def _call(self, endpoint: str, params: dict) -> tuple[dict, int]:
        full = {**params, "apikey": self.key}
        last_err = None
        for attempt in range(len(self.RETRY_WAITS) + 1):
            self.meter.acquire(1)
            self.calls += 1
            fetched_at = int(self.clock())
            entry = {"ts": fetched_at, "provider": "twelvedata", "endpoint": endpoint, "params": redact(full),
                     "attempt": attempt + 1}
            try:
                payload = self.fetch(self.BASE + endpoint, full)
            except FetchError as e:
                last_err = e
                self._log({**entry, "status": "error_red", "detail": str(e)[:200]})
            else:
                if isinstance(payload, dict) and payload.get("status") == "error":
                    code = payload.get("code")
                    self._log({**entry, "status": f"error_api_{code}", "detail": str(payload.get("message"))[:300]})
                    if code != 429:   # permisos/plan/símbolo: no se reintenta
                        raise FetchError(f"Twelve Data {code}: {payload.get('message')}")
                    last_err = FetchError(f"Twelve Data 429: {payload.get('message')}")
                else:
                    entry["sha256"] = hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()
                    vals = payload.get("values") if isinstance(payload, dict) else None
                    entry.update(status="ok", count=len(vals) if vals else 0)
                    if vals:
                        entry.update(first=vals[0].get("datetime"), last=vals[-1].get("datetime"))
                    self._log(entry)
                    return payload, fetched_at
            if attempt < len(self.RETRY_WAITS):
                self.sleep(self.RETRY_WAITS[attempt])
        raise last_err or FetchError("Twelve Data: fallo desconocido")

    def _log(self, entry: dict) -> None:
        if self.log_sink:
            self.log_sink(entry)

    def candles(self, tf: str, outputsize: int = 500, end_date: str | None = None) -> list[Candle]:
        params = {"symbol": self.symbol, "interval": TD_INTERVAL[tf], "outputsize": min(outputsize, 5000),
                  "timezone": "UTC", "order": "ASC"}
        if end_date:
            params["end_date"] = end_date
        payload, fetched_at = self._call("/time_series", params)
        return self.parse(payload, fetched_at, self.symbol, TD_INTERVAL[tf])

    def history(self, tf: str, months: int, log=print) -> list[Candle]:
        """Descarga hacia atrás en bloques de 5000 velas, verificando que la paginación avance."""
        target = self.clock() - months * 30 * 86400
        allc: dict[int, Candle] = {}
        end, prev_first = None, None
        while True:
            chunk = self.candles(tf, 5000, end)
            if not chunk:
                break
            first = chunk[0].ts
            if end is not None and chunk[-1].ts > parse_ts(end):
                raise FetchError("La paginación devolvió velas posteriores a end_date: descarga detenida")
            if prev_first is not None and first >= prev_first:
                raise FetchError("La paginación no avanza hacia el pasado: descarga detenida")
            for c in chunk:
                allc[c.ts] = c
            log(f"  {len(allc)} velas, desde {iso(first)[:10]}")
            if first <= target or len(chunk) < 100:
                break
            prev_first = first
            end = iso(first - 1)
        return [allc[k] for k in sorted(allc)]


# ---------------------------------------------------------- Calidad
def check_quality(candles: list[Candle], tf: str, now: int | None = None, lookback: int = 60,
                  max_missing: int = 2, stale_bars: int = 3, spike_mult: float = 8.0) -> list[str]:
    """Devuelve una lista de problemas. Lista vacía = datos aptos."""
    if not candles:
        return [f"{tf}: sin datos"]
    issues = []
    try:
        check_uniform(candles)
    except ProvenanceError as e:
        issues.append(f"{tf}: {e}")
    step = TF_SECONDS[tf]
    recent = candles[-lookback:]
    if now is not None and recent[-1].ts > now + FUTURE_TOLERANCE:
        issues.append(f"{tf}: vela con fecha futura")
    for c in recent:
        if min(c.o, c.h, c.l, c.c) <= 0 or c.h < max(c.o, c.c) - 1e-9 or c.l > min(c.o, c.c) + 1e-9:
            issues.append(f"{tf}: vela inconsistente ({datetime.fromtimestamp(c.ts, timezone.utc):%d/%m %H:%M})")
            break
    if step <= 3600:
        for a, b in zip(recent, recent[1:]):
            if (b.ts - a.ts) // step - 1 > max_missing and not is_expected_gap(a.ts, b.ts, step):
                issues.append(f"{tf}: faltan velas antes de {datetime.fromtimestamp(b.ts, timezone.utc):%d/%m %H:%M}")
                break
    ranges = sorted(c.h - c.l for c in recent)
    med = ranges[len(ranges) // 2] if ranges else 0
    if med > 0 and len(recent) > 1:
        jump = abs(recent[-1].c - recent[-2].c)
        if jump > spike_mult * med:
            issues.append(f"{tf}: salto anormal de precio ({jump:.2f} vs rango típico {med:.2f})")
    if now is not None and market_open(now) and step <= 3600:
        open_slots, t = 0, candles[-1].ts + step
        while t + step <= now and open_slots <= stale_bars:
            open_slots += market_open(t)
            t += step
        if open_slots > stale_bars:
            issues.append(f"{tf}: datos desactualizados (última vela {datetime.fromtimestamp(candles[-1].ts, timezone.utc):%d/%m %H:%M} UTC)")
    return issues
