"""Clasificación de noticias para el oro (v0.4).

Cambios respecto del filtro anterior (auditado el 10/12/2026):
  * Coincidencias por PALABRA o FRASE completa (antes "war" coincidía con warn, award,
    toward, forward, software, Warner; "attack" con "heart attack").
  * Puntaje de RELEVANCIA PARA EL ORO por categorías con pesos; el impacto exige
    relevancia, no sólo una palabra suelta.
  * AGRUPACIÓN DE DUPLICADOS: la misma noticia de varios medios cuenta una vez.
  * Los titulares NUNCA bloquean operaciones: sólo informan. Los bloqueos vienen del
    calendario oficial (ventanas según el tipo de evento) y de shocks de PRECIO.
"""
from __future__ import annotations

import re
import time

# (categoría, peso, patrones) — patrones con límites de palabra
CATEGORIES = [
    ("Oro y metales", 3.0, [r"gold", r"bullion", r"xau(?:/?usd)?", r"precious metals?", r"oro"]),
    ("Fed / tasas", 2.0, [r"fed", r"federal reserve", r"fomc", r"powell", r"rate (?:cut|cuts|hike|hikes|decision)",
                          r"interest rates?", r"treasury yields?", r"real yields?", r"bond yields?", r"tasas?"]),
    ("Inflación y datos", 2.0, [r"cpi", r"inflation", r"pce", r"ppi", r"non-?farm payrolls?", r"payrolls?",
                                r"jobs report", r"unemployment rate", r"gdp", r"inflación"]),
    ("Dólar", 1.5, [r"dollar", r"dxy", r"greenback", r"dólar"]),
    ("Bancos centrales / ETF", 2.0, [r"central banks?", r"gold reserves?", r"etf (?:inflows?|outflows?)", r"pboc"]),
    ("Geopolítica", 1.0, [r"war", r"invasion", r"missiles?", r"air ?strikes?", r"sanctions?", r"military",
                          r"ceasefire", r"nuclear", r"tariffs?", r"escalat\w*", r"guerra", r"sanciones", r"aranceles",
                          r"conflict", r"troops"]),
]
# Eventos de alto impacto (frases). Sólo cuentan si la noticia es relevante para el oro.
HIGH_EVENTS = [r"rate decision", r"rate (?:cut|hike)s?", r"fomc", r"cpi", r"non-?farm", r"payrolls?",
               r"invasion", r"missile strikes?", r"air ?strikes?", r"declares? war", r"nuclear",
               r"emergency (?:meeting|rate)", r"record high", r"all-time high", r"default"]
EXCLUDE = [r"heart attack", r"panic attack", r"star wars", r"console wars?", r"price war", r"talent war",
           r"bidding war", r"award", r"warner"]
BULLISH = [r"rate cuts?", r"dovish", r"escalat\w*", r"safe[- ]haven", r"weaker dollar", r"dollar (?:falls|slips|drops)",
           r"record high", r"all-time high", r"central banks? buy\w*", r"etf inflows?"]
BEARISH = [r"rate hikes?", r"hawkish", r"ceasefire", r"peace deal", r"stronger dollar", r"dollar (?:rises|jumps|gains)",
           r"yields? (?:rise|jump|climb)", r"etf outflows?", r"profit[- ]taking"]
STOPWORDS = {"the", "a", "an", "of", "to", "in", "on", "for", "and", "as", "at", "by", "with", "is", "are", "after",
             "amid", "says", "say", "said", "over", "from", "its", "it", "that", "this", "be", "will", "new", "us",
             "u", "s", "el", "la", "de", "en", "y", "los", "las", "por", "con", "del", "se"}

HIGH_THRESHOLD = 2.0     # relevancia mínima para impacto "alto" (con evento) o "medio"


def _rx(patterns):
    return re.compile(r"(?<![\w-])(?:" + "|".join(patterns) + r")(?![\w-])", re.IGNORECASE)


CAT_RX = [(name, w, _rx(p)) for name, w, p in CATEGORIES]
HIGH_RX, EXCLUDE_RX = _rx(HIGH_EVENTS), _rx(EXCLUDE)
BULL_RX, BEAR_RX = _rx(BULLISH), _rx(BEARISH)


def classify(title: str) -> dict:
    """Devuelve etiquetas, relevancia para el oro (0–10), impacto (alto/medio/bajo) y tono (+1/0/-1)."""
    clean = EXCLUDE_RX.sub(" ", title or "")
    tags, score = [], 0.0
    for name, w, rx in CAT_RX:
        if rx.search(clean):
            tags.append(name)
            score += w
    score = min(score, 10.0)
    has_event = bool(HIGH_RX.search(clean))
    if score >= HIGH_THRESHOLD and has_event:
        impact = "alto"
    elif score >= HIGH_THRESHOLD:
        impact = "medio"
    else:
        impact = "bajo"
    tone = len(BULL_RX.findall(clean)) - len(BEAR_RX.findall(clean))
    return {"tags": tags, "relevance": round(score, 1), "impact": impact, "tone": (tone > 0) - (tone < 0)}


def _tokens(title: str) -> set:
    t = re.sub(r"\s[-–|]\s[^-–|]{2,40}$", "", title or "")          # quita " - Reuters" al final
    words = re.findall(r"[a-záéíóúñ0-9]+", t.lower())
    return {w for w in words if w not in STOPWORDS and len(w) > 2}


def similar(a: set, b: set) -> float:
    return len(a & b) / len(a | b) if a and b else 0.0


def cluster(items: list[dict], threshold: float = 0.5, window_h: float = 12) -> list[dict]:
    """Agrupa titulares de la misma noticia (Jaccard de palabras ≥ umbral dentro de la ventana)."""
    out: list[dict] = []
    for it in sorted(items, key=lambda x: x.get("ts", 0)):
        toks = _tokens(it["title"])
        for c in out:
            if abs(it.get("ts", 0) - c["ts"]) <= window_h * 3600 and similar(toks, c["_tokens"]) >= threshold:
                c["sources"] = sorted(set(c["sources"]) | {it.get("source", "")})
                c["count"] += 1
                c["_tokens"] |= toks
                if it.get("relevance", 0) > c.get("relevance", 0):   # conserva la versión más relevante
                    keep = {k: c[k] for k in ("ts", "sources", "count", "_tokens")}
                    c.update(it)
                    c.update(keep)
                break
        else:
            out.append({**it, "sources": [it.get("source", "")], "count": 1, "_tokens": toks})
    for c in out:
        c.pop("_tokens", None)
    return sorted(out, key=lambda x: -x.get("ts", 0))


# ------------------------------------------------------------------ calendario
# (nombre, patrones, minutos antes, minutos después, afecta al swing)
EVENT_RULES = [
    ("Fed (FOMC)", [r"fomc", r"federal funds rate", r"fed chair", r"powell", r"interest rate decision"], 30, 60, True),
    ("Dato clave EE. UU.", [r"cpi", r"non-?farm", r"unemployment rate", r"pce", r"gdp", r"ppi",
                            r"retail sales", r"ism"], 15, 30, False),
]
DEFAULT_RULE = ("Evento de alto impacto", 10, 20, False)
_EVENT_RX = [(n, _rx(p), b, a, s) for n, p, b, a, s in EVENT_RULES]


def event_window(title: str) -> tuple[str, int, int, bool]:
    for name, rx, before, after, swing in _EVENT_RX:
        if rx.search(title or ""):
            return name, before, after, swing
    return DEFAULT_RULE


def calendar_blackout(events: list[dict], now: int, style: str = "intraday") -> tuple[bool, str]:
    """Ventana de bloqueo por eventos USD de alto impacto. Los titulares no bloquean."""
    for ev in events or []:
        if ev.get("impact") != "High" or ev.get("country") != "USD":
            continue
        kind, before, after, swing = event_window(ev.get("title", ""))
        if style == "swing" and not swing:
            continue
        if ev["ts"] - before * 60 <= now <= ev["ts"] + after * 60:
            when = time.strftime("%H:%M", time.gmtime(ev["ts"]))
            return True, f"{ev.get('title')} ({kind}, {when} UTC; ventana −{before}/+{after} min)"
    return False, ""
