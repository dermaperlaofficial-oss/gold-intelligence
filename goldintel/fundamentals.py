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

FRED_SERIES = [
    # id, nombre, peso, efecto sobre el oro (+1 sube oro si la serie sube), umbral de cambio "significativo"
    ("DTWEXBGS", "Dólar (índice amplio)", 0.35, -1, 1.0),
    ("DFII10", "Tasa real EE. UU. 10 años (%)", 0.35, -1, 0.15),
    ("DGS2", "Tasa nominal EE. UU. 2 años (%)", 0.15, -1, 0.20),
    ("T10YIE", "Inflación implícita 10 años (%)", 0.15, +1, 0.10),
]

NEWS_FEEDS = [
    ("Fed", "https://www.federalreserve.gov/feeds/press_all.xml"),
    ("Google News · oro", "https://news.google.com/rss/search?q=gold+price+OR+XAUUSD&hl=en-US&gl=US&ceid=US:en"),
    ("Google News · Fed/dólar", "https://news.google.com/rss/search?q=Federal+Reserve+OR+%22US+dollar%22+OR+treasury+yields&hl=en-US&gl=US&ceid=US:en"),
    ("Google News · geopolítica", "https://news.google.com/rss/search?q=geopolitical+OR+sanctions+OR+war+OR+tariffs&hl=en-US&gl=US&ceid=US:en"),
]

CALENDAR_URL = "https://nfs.faireconomy.media/ff_calendar_thisweek.json"

TAGS = {
    "Fed / tasas": ["fed", "fomc", "powell", "rate cut", "rate hike", "interest rate", "treasury", "yield", "tasas"],
    "Inflación": ["cpi", "inflation", "pce", "ppi", "inflación"],
    "Empleo": ["payroll", "nonfarm", "jobs report", "unemployment", "jobless", "empleo"],
    "Dólar": ["dollar", "dxy", "greenback", "dólar"],
    "Geopolítica": ["war", "attack", "missile", "sanction", "conflict", "invasion", "tariff", "ceasefire",
                    "geopolit", "guerra", "sanciones", "aranceles"],
    "Bancos centrales / ETF": ["central bank", "pboc", "gold reserves", "etf inflows", "etf outflows"],
}
HIGH_IMPACT = ["fomc", "rate decision", "rate cut", "rate hike", "cpi", "nonfarm", "payrolls", "war", "invasion",
               "missile", "attack", "default", "emergency"]
BULLISH = ["rate cut", "dovish", "escalat", "safe haven", "safe-haven", "sanction", "war", "attack", "weaker dollar",
           "dollar falls", "record high", "central bank buying", "etf inflows"]
BEARISH = ["rate hike", "hawkish", "ceasefire", "peace deal", "stronger dollar", "dollar rises", "yields rise",
           "yields jump", "etf outflows", "profit-taking"]


@dataclass
class FundamentalSnapshot:
    updated: int = 0
    macro_available: bool = False
    macro: list = field(default_factory=list)
    bias: float | None = None
    bias_text: str = "Sin datos macro (configura FRED_API_KEY)"
    news: list = field(default_factory=list)
    news_tone: float = 0.0
    news_ok: bool = False
    events: list = field(default_factory=list)
    calendar_ok: bool = False
    errors: list = field(default_factory=list)

    def blackout(self, now: int, minutes: int = 30) -> tuple[bool, str]:
        for ev in self.events:
            if ev.get("impact") == "High" and ev.get("country") == "USD":
                if abs(ev["ts"] - now) <= minutes * 60:
                    return True, f"{ev['title']} ({time.strftime('%H:%M', time.gmtime(ev['ts']))} UTC)"
        recent_hi = [n for n in self.news if n.get("impact") == "alto" and now - n.get("ts", 0) <= 3600]
        if len(recent_hi) >= 3:
            return True, f"{len(recent_hi)} titulares de alto impacto en la última hora"
        return False, ""

    def to_dict(self, now: int | None = None, minutes: int = 30) -> dict:
        d = dict(self.__dict__)
        if now is not None:
            d["blackout"], d["blackout_reason"] = self.blackout(now, minutes)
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
    t = title.lower()
    tags = [k for k, words in TAGS.items() if any(w in t for w in words)]
    impact = "alto" if any(w in t for w in HIGH_IMPACT) else ("medio" if tags else "bajo")
    tone = sum(w in t for w in BULLISH) - sum(w in t for w in BEARISH)
    return tags, impact, (1 if tone > 0 else -1 if tone < 0 else 0)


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
        tags, impact, tone = classify(title)
        out.append({"title": title[:240], "link": link if link.startswith("http") else "", "source": source,
                    "ts": ts, "tags": tags, "impact": impact, "tone": tone})
    return out


def fetch_news(feeds=NEWS_FEEDS, fetch=get, max_age_h: int = 48) -> list[dict]:
    items, now = [], time.time()
    for name, url in feeds:
        try:
            items += parse_rss(fetch(url), name)
        except Exception:
            continue
    items = [n for n in items if not n["ts"] or now - n["ts"] <= max_age_h * 3600]
    seen, uniq = set(), []
    for n in sorted(items, key=lambda x: -x["ts"]):
        k = n["title"][:80].lower()
        if k not in seen:
            seen.add(k)
            uniq.append(n)
    return uniq[:60]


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
        snap.news = fetch_news(fetch=fetch_raw)
        snap.news_ok = bool(snap.news)
        tones = [n["tone"] for n in snap.news[:30]]
        snap.news_tone = round(sum(tones) / len(tones), 2) if tones else 0.0
    except Exception as e:
        snap.errors.append(f"Noticias: {e}")
    try:
        snap.events = [e for e in fetch_calendar(fetch_json) if e["country"] in ("USD", "All") and e["impact"] in ("High", "Medium")]
        snap.calendar_ok = True
    except Exception as e:
        snap.errors.append(f"Calendario: {e}")
    return snap
