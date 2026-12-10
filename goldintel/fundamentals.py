"""Contexto fundamental: dólar, tasas, noticias y calendario económico.

Fuentes (todas opcionales; si faltan, el sistema lo indica y se vuelve más conservador):
  * FRED (Reserva Federal de St. Louis, gratis con clave): dólar amplio, tasa real 10 años,
    tasa nominal 2 años, inflación implícita.
  * RSS públicos (sin clave): comunicados de la Fed y titulares de Google News.
  * Calendario semanal JSON de faireconomy.media (no oficial, gratuito).

El sesgo fundamental es lento y orientativo; sólo se usa como VETO cuando
contradice claramente una señal, nunca para generar operaciones por sí mismo.
"""
from __future__ import annotations

import html
import re
import time
import xml.etree.ElementTree as ET
from dataclasses import dataclass, field
from email.utils import parsedate_to_datetime

from .data import parse_ts
from .net import FetchError, get, get_json
from . import goldnews
from .news import calendar_blackout, classify as news_classify, cluster

FRED_SERIES = [
    # id, nombre, peso, efecto sobre el oro (+1 sube oro si la serie sube), umbral de cambio "significativo"
    ("DTWEXBGS", "Dólar (índice amplio)", 0.35, -1, 1.0),
    ("DFII10", "Tasa real EE. UU. 10 años (%)", 0.35, -1, 0.15),
    ("DGS2", "Tasa nominal EE. UU. 2 años (%)", 0.15, -1, 0.20),
    ("T10YIE", "Inflación implícita 10 años (%)", 0.15, +1, 0.10),
]

# v0.4.1: sólo fuentes oficiales y financieras especializadas, con consultas específicas sobre oro
# (ver goldnews.py). Se eliminaron las búsquedas generales ("war", "sanctions"…) que traían
# videojuegos, cine o deportes.
NEWS_SOURCES = goldnews.SOURCES

CALENDAR_URL = "https://nfs.faireconomy.media/ff_calendar_thisweek.json"

# Clasificación de titulares y ventanas de calendario: ver news.py (v0.4).


@dataclass
class FundamentalSnapshot:
    updated: int = 0
    macro_available: bool = False
    macro: list = field(default_factory=list)
    bias: float | None = None
    bias_text: str = "Sin datos macro (configura FRED_API_KEY)"
    news: list = field(default_factory=list)
    news_tone: float = 0.0
    news_sources: list = field(default_factory=list)
    news_ok: bool = False
    events: list = field(default_factory=list)
    calendar_ok: bool = False
    errors: list = field(default_factory=list)

    def blackout(self, now: int, minutes: int = 30, style: str = "intraday") -> tuple[bool, str]:
        """Bloqueo SÓLO por eventos del calendario (ventana según el tipo de evento y el estilo de la
        estrategia). Los titulares no bloquean (v0.4). `minutes` se conserva por compatibilidad."""
        return calendar_blackout(self.events, now, style)

    def to_dict(self, now: int | None = None, minutes: int = 30) -> dict:
        d = dict(self.__dict__)
        if now is not None:
            d["blackout"], d["blackout_reason"] = self.blackout(now, minutes)
            d["blackout_swing"], d["blackout_swing_reason"] = self.blackout(now, minutes, "swing")
        return d


# ------------------------------------------------------------------ FRED
def parse_fred(payload: dict) -> list[tuple[str, float]]:
    obs = payload.get("observations", []) if isinstance(payload, dict) else []
    out = []
    for o in obs:
        try:
            out.append((o["date"], float(o["value"])))
        except (KeyError, ValueError):
            continue  # "." = sin dato
    out.sort()
    return out


def macro_bias(series: dict[str, list[tuple[str, float]]], lookback: int = 20) -> tuple[float | None, list, str]:
    items, score, wsum = [], 0.0, 0.0
    for sid, name, w, effect, thr in FRED_SERIES:
        obs = series.get(sid) or []
        if len(obs) <= lookback:
            continue
        last, prev = obs[-1][1], obs[-1 - lookback][1]
        chg = last - prev
        comp = max(-1.0, min(1.0, chg / (2 * thr))) * effect
        score += w * comp
        wsum += w
        arrow = "sube" if chg > 0 else "baja"
        eff = "favorable" if comp > 0.15 else ("desfavorable" if comp < -0.15 else "neutral")
        items.append({"id": sid, "name": name, "value": round(last, 3), "change": round(chg, 3),
                      "date": obs[-1][0], "effect": eff,
                      "text": f"{name} {arrow} {abs(chg):.2f} en {lookback} observaciones → {eff} para el oro"})
    if wsum < 0.5:
        return None, items, "Datos macro insuficientes"
    b = round(score / wsum, 2)
    label = "favorable al oro" if b > 0.2 else ("desfavorable al oro" if b < -0.2 else "neutral")
    return b, items, f"Sesgo macro {label} ({b:+.2f}). Variables lentas: orientan, no disparan operaciones."


def fetch_fred(api_key: str, fetch=get_json) -> dict:
    out = {}
    for sid, *_ in FRED_SERIES:
        p = fetch("https://api.stlouisfed.org/fred/series/observations",
                  {"series_id": sid, "api_key": api_key, "file_type": "json", "sort_order": "desc", "limit": 90})
        out[sid] = parse_fred(p)
    return out


# ------------------------------------------------------------------ Noticias
def _clean(s: str | None) -> str:
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", s or ""))).strip()


def classify(title: str) -> tuple[list[str], str, int]:
    """Compatibilidad: (etiquetas, impacto, tono) del clasificador v0.4 (news.py)."""
    c = news_classify(title)
    return c["tags"], c["impact"], c["tone"]


def parse_rss(raw: bytes, source: str) -> list[dict]:
    if b"<!ENTITY" in raw[:4000]:
        raise FetchError("RSS con entidades DTD rechazado")
    root = ET.fromstring(raw)
    out = []
    for item in root.iter("item"):
        title = _clean(item.findtext("title"))
        if not title:
            continue
        link = (item.findtext("link") or "").strip()
        pub = item.findtext("pubDate")
        try:
            ts = int(parsedate_to_datetime(pub).timestamp()) if pub else 0
        except (TypeError, ValueError):
            ts = 0
        c = news_classify(title)
        out.append({"title": title[:240], "link": link if link.startswith("http") else "", "source": source,
                    "ts": ts, "tags": c["tags"], "impact": c["impact"], "tone": c["tone"],
                    "relevance": c["relevance"]})
    return out


def fetch_news(fetch=get, max_age_h: int = 48) -> tuple[list[dict], list[dict]]:
    """Noticias del oro desde fuentes especializadas, analizadas (v0.4.1). Devuelve (noticias, estado de fuentes)."""
    return goldnews.fetch_gold_news(fetch, max_age_h=max_age_h)


# ------------------------------------------------------------------ Calendario
def parse_calendar(payload) -> list[dict]:
    out = []
    for e in payload if isinstance(payload, list) else []:
        try:
            ts = parse_ts(e["date"][:19])
            off = e["date"][19:]
            if off and off[0] in "+-":
                sign = 1 if off[0] == "+" else -1
                hh, mm = off[1:].split(":")
                ts -= sign * (int(hh) * 3600 + int(mm) * 60)
        except (KeyError, ValueError, TypeError):
            continue
        out.append({"ts": ts, "title": str(e.get("title", ""))[:120], "country": e.get("country", ""),
                    "impact": e.get("impact", ""), "forecast": e.get("forecast", ""), "previous": e.get("previous", "")})
    return sorted(out, key=lambda x: x["ts"])


def fetch_calendar(fetch=get_json) -> list[dict]:
    return parse_calendar(fetch(CALENDAR_URL))


def refresh(fred_key: str = "", fetch_json=get_json, fetch_raw=get) -> FundamentalSnapshot:
    snap = FundamentalSnapshot(updated=int(time.time()))
    if fred_key:
        try:
            b, items, text = macro_bias(fetch_fred(fred_key, fetch_json))
            snap.bias, snap.macro, snap.bias_text = b, items, text
            snap.macro_available = b is not None
        except Exception as e:
            snap.errors.append(f"FRED: {e}")
            snap.bias_text = "FRED no disponible"
    try:
        snap.news, snap.news_sources = fetch_news(fetch=fetch_raw)
        snap.news_ok = any(s.get("ok") for s in snap.news_sources)
        snap.news_tone = goldnews.tone(snap.news)          # orientativo: no interviene en las decisiones
    except Exception as e:
        snap.errors.append(f"Noticias: {e}")
    try:
        snap.events = [e for e in fetch_calendar(fetch_json) if e["country"] in ("USD", "All") and e["impact"] in ("High", "Medium")]
        snap.calendar_ok = True
    except Exception as e:
        snap.errors.append(f"Calendario: {e}")
    return snap
