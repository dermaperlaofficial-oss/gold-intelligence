"""Noticias del oro (v0.4.1): fuentes financieras especializadas y análisis estructurado.

Por qué cambió (10/12/2026): el bot buscaba titulares GENERALES ("war", "sanctions"…) en
Google News y aceptaba cualquier medio, así que entraban videojuegos, películas o deportes.
Ahora el problema se corta en el ORIGEN:

1. Sólo se consultan fuentes oficiales o financieras especializadas (gratuitas, sin clave):
   * Reserva Federal (oficial) — sólo comunicados de política monetaria.
   * FXStreet (forex y materias primas) e Investing.com (materias primas, notas de Reuters).
   * Google News con consultas ESPECÍFICAS sobre oro y sus factores, aceptando únicamente
     notas cuyo medio de origen esté en una lista de medios financieros (TRUSTED_DOMAINS).
2. Se descarta todo lo que no tenga un canal de transmisión al precio del oro.
3. Cada noticia se analiza en: relevancia, posible impacto, magnitud, horizonte,
   confianza y explicación; separando el HECHO (lo que informa la fuente) de la
   INTERPRETACIÓN (reglas automáticas, nunca una predicción ni una certeza).

Las noticias SÓLO informan: no abren, cierran ni bloquean operaciones y no modifican
ninguna regla de riesgo. Los bloqueos vienen del calendario oficial y de shocks de precio.
"""
from __future__ import annotations

import re
import time
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from html import unescape
from urllib.parse import quote, urlparse

from .net import FetchError
from .news import cluster

# ------------------------------------------------------------------ fuentes
GNEWS = "https://news.google.com/rss/search?q={q}&hl=en-US&gl=US&ceid=US:en"
GNEWS_QUERIES = [
    ("oro", '"gold price" OR "spot gold" OR "gold futures" OR XAUUSD OR "XAU/USD" when:2d'),
    ("Fed y tasas", '"Federal Reserve" (rates OR "rate cut" OR "rate hike" OR Powell OR FOMC) when:2d'),
    ("dólar y rendimientos", '("Treasury yields" OR "real yields" OR "dollar index") when:2d'),
    ("bancos centrales y ETF", '("central bank" gold) OR "gold ETF" OR "gold reserves" when:7d'),
    ("refugio y geopolítica", 'gold ("safe haven" OR geopolitical OR sanctions OR conflict) when:2d'),
]

# (nombre, nivel, url, tipo de lector)
SOURCES = [
    ("Reserva Federal", "oficial", "https://www.federalreserve.gov/feeds/press_all.xml", "fed"),
    ("FXStreet", "especializada", "https://www.fxstreet.com/rss/news", "rss"),
    ("Investing.com · materias primas", "especializada", "https://www.investing.com/rss/news_11.rss", "rss"),
] + [(f"Google News · {n}", "agregador filtrado", GNEWS.format(q=quote(q)), "gnews") for n, q in GNEWS_QUERIES]

# Medios aceptados cuando la nota llega por Google News (se verifica el dominio real del medio)
TRUSTED_DOMAINS = {
    "reuters.com": "Reuters", "bloomberg.com": "Bloomberg", "cnbc.com": "CNBC", "ft.com": "Financial Times",
    "wsj.com": "The Wall Street Journal", "marketwatch.com": "MarketWatch", "barrons.com": "Barron's",
    "kitco.com": "Kitco", "fxstreet.com": "FXStreet", "investing.com": "Investing.com", "mining.com": "MINING.COM",
    "gold.org": "World Gold Council", "forexlive.com": "ForexLive", "economist.com": "The Economist",
    "federalreserve.gov": "Reserva Federal", "ecb.europa.eu": "BCE", "imf.org": "FMI", "bis.org": "BIS",
}
TIER_RANK = {"oficial": 2, "especializada": 1, "agregador filtrado": 1}


def _rx(patterns):
    return re.compile(r"(?<![\w-])(?:" + "|".join(patterns) + r")(?![\w-])", re.IGNORECASE)


# ------------------------------------------------------------------ exclusiones (origen no financiero)
EXCLUDE_RX = _rx([
    r"video ?games?", r"videojuegos?", r"gaming", r"gamers?", r"e-?sports?", r"call of duty", r"battlefield",
    r"fortnite", r"playstation", r"xbox", r"nintendo", r"steam", r"game of thrones", r"board games?",
    r"movies?", r"films?", r"box office", r"trailer", r"netflix", r"tv series", r"season \d+", r"episodes?",
    r"celebrit\w*", r"album", r"concert", r"olympics?", r"olympic gold", r"gold medals?", r"golden globes?",
    r"world cup", r"nfl", r"nba", r"premier league", r"heart attack", r"panic attack", r"star wars",
    r"console wars?", r"price war", r"talent war", r"bidding war", r"award\w*", r"warner", r"gold rush",
    r"recipe", r"horoscope", r"lottery",
])

# ------------------------------------------------------------------ canales de transmisión al oro
GOLD = _rx([r"gold", r"bullion", r"xau(?:/?usd)?", r"precious metals?", r"spot gold", r"oro"])
FED = _rx([r"fed", r"federal reserve", r"fomc", r"powell", r"federal funds"])
FED_MONETARY = _rx([r"fomc", r"monetary policy", r"federal funds", r"interest rates?", r"discount rate",
                    r"economic projections", r"minutes", r"statement", r"rate"])
INFL = _rx([r"cpi", r"inflation", r"pce", r"ppi", r"consumer prices?", r"inflación"])
USD = _rx([r"dollar", r"dxy", r"greenback", r"usd", r"dólar"])
YIELDS = _rx([r"treasury yields?", r"real yields?", r"bond yields?", r"yields?", r"treasuries"])
CB_GOLD = _rx([r"central banks?", r"gold reserves?", r"gold holdings?", r"etfs?", r"pboc", r"reserve bank"])
JOBS = _rx([r"non-?farm payrolls?", r"payrolls?", r"jobs report", r"unemployment rate", r"jobless claims"])
GEO = _rx([r"war", r"invasion", r"invades?", r"missiles?", r"air ?strikes?", r"strikes? on", r"attacks? on",
           r"sanctions?", r"military", r"troops", r"nuclear", r"escalat\w*", r"conflict", r"blockade",
           r"hormuz", r"drones?", r"ceasefire", r"truce", r"tariffs?", r"trade war", r"geopolitic\w*",
           r"guerra", r"sanciones", r"aranceles"])
MARKET = _rx([r"gold", r"oil", r"crude", r"energy", r"hormuz", r"shipping", r"markets?", r"stocks?", r"safe[- ]haven", r"investors?", r"prices?",
              r"dollar", r"yields?", r"risk", r"traders?"])
OPINION = _rx([r"forecasts?", r"outlook", r"predicts?", r"prediction", r"expects?", r"sees", r"could", r"may",
               r"might", r"analysts?", r"strategists?", r"targets?", r"view", r"says? gold"])

# señales de dirección (sobre el oro)
SIG = {
    "pm_up": _rx([r"rate cuts?", r"cuts? (?:interest )?rates", r"dovish\w*", r"easing", r"lower rates",
                  r"pause[sd]? (?:rate )?hikes"]),
    "pm_down": _rx([r"rate hikes?", r"rais\w* (?:interest )?rates", r"hikes? (?:interest )?rates", r"hawkish\w*",
                    r"higher for longer", r"tightening", r"fewer (?:rate )?cuts"]),
    "pm_hold": _rx([r"holds? (?:interest )?rates?(?: steady)?", r"keeps? (?:interest )?rates?", r"leaves? (?:interest )?rates?",
                    r"rates? unchanged", r"fomc statement", r"fomc minutes"]),
    "infl_hot": _rx([r"hotter", r"higher than expected", r"above (?:expectations|forecasts?)", r"accelerat\w*",
                     r"(?:rises?|jumps?|surges?) more than"]),
    "infl_cool": _rx([r"cooler", r"lower than expected", r"below (?:expectations|forecasts?)", r"slows?", r"cools?",
                      r"moderat\w*", r"eases?"]),
    "usd_up": _rx([r"(?:dollar|greenback|usd|dxy)\W+(?:\w+\W+){0,2}?(?:rises?|gains?|jumps?|climbs?|strengthens?|firms?|rall\w*|advances?|sticks? to gains)",
                   r"stronger dollar", r"dollar strength"]),
    "usd_down": _rx([r"(?:dollar|greenback|usd|dxy)\W+(?:\w+\W+){0,2}?(?:falls?|slips?|drops?|weakens?|eases?|slides?|retreats?|declines?)",
                     r"weaker dollar", r"dollar weakness"]),
    "yld_up": _rx([r"yields?\W+(?:\w+\W+){0,2}?(?:rises?|rise|jumps?|climbs?|surges?|spikes?|advances?)", r"higher yields"]),
    "yld_down": _rx([r"yields?\W+(?:\w+\W+){0,2}?(?:falls?|fall|drops?|eases?|slides?|declines?|retreats?)", r"lower yields"]),
    "cb_buy": _rx([r"central banks?\W+(?:\w+\W+){0,3}?(?:buy\w*|bought|purchases?|purchasing|add\w*)",
                   r"gold (?:reserves|holdings) (?:rise|increase|grow)\w*", r"etf inflows?", r"inflows? into gold"]),
    "cb_sell": _rx([r"etf outflows?", r"outflows? from gold", r"central banks?\W+(?:\w+\W+){0,3}?sell\w*"]),
    "geo_esc": _rx([r"missiles?", r"air ?strikes?", r"strikes? on", r"invasion", r"invades?", r"attacks? on",
                    r"escalat\w*", r"declares? war", r"troops", r"blockade", r"mines? in", r"tankers? (?:on fire|attacked)",
                    r"new sanctions", r"nuclear (?:test|threat)\w*", r"tariffs?", r"trade war"]),
    "geo_calm": _rx([r"ceasefire", r"truce", r"peace (?:deal|agreement|talks?)", r"de-?escalat\w*",
                     r"easing tensions", r"tensions ease"]),
    "job_strong": _rx([r"payrolls?\W+(?:\w+\W+){0,2}?(?:beat|surge|jump|rise)\w*", r"strong jobs", r"unemployment (?:falls|drops)"]),
    "job_weak": _rx([r"payrolls?\W+(?:\w+\W+){0,2}?(?:miss|fall|drop)\w*", r"weak jobs", r"unemployment (?:rises|jumps)",
                     r"job losses"]),
    "gold_up": _rx([r"(?:gold|bullion|xau\S*)\W+(?:\w+\W+){0,3}?(?:rises?|gains?|climbs?|jumps?|rall\w*|surges?|advances?|firms?|hits? (?:a )?record)",
                    r"record high", r"all-time high"]),
    "gold_down": _rx([r"(?:gold|bullion|xau\S*)\W+(?:\w+\W+){0,3}?(?:falls?|drops?|slides?|slips?|declines?|tumbles?|struggles?|retreats?|eases?)",
                      r"worst week"]),
    "fc_up": _rx([r"(?:raises?|lifts?|ups|boosts?)\W+(?:\w+\W+){0,3}?(?:gold )?(?:price )?(?:forecasts?|targets?)"]),
    "fc_down": _rx([r"(?:cuts?|slash\w*|lowers?|trims?)\W+(?:\w+\W+){0,3}?(?:gold )?(?:price )?(?:forecasts?|targets?)"]),
    "high_event": _rx([r"rate decision", r"rate (?:cut|hike)s?", r"fomc statement", r"cpi", r"non-?farm",
                       r"invasion", r"declares? war", r"record high", r"all-time high", r"emergency"]),
}

WHY = {
    ("Política monetaria (Fed)", "alcista"): "Tasas más bajas o expectativas de recortes reducen el costo de mantener oro, que no paga intereses, y suelen debilitar el dólar.",
    ("Política monetaria (Fed)", "bajista"): "Tasas más altas o un tono más duro de la Fed aumentan el costo de mantener oro frente a los bonos y suelen fortalecer el dólar.",
    ("Política monetaria (Fed)", "neutral"): "Decisión o comunicación de la Fed: el efecto depende de si sorprende frente a lo que el mercado ya esperaba.",
    ("Inflación", "alcista"): "Una inflación menor a la esperada puede aumentar las expectativas de recortes de tasas, algo que suele favorecer al oro.",
    ("Inflación", "bajista"): "Una inflación mayor a la esperada puede postergar recortes de tasas (presión a corto plazo), aunque a largo plazo el oro se usa como cobertura contra la inflación: efecto ambiguo.",
    ("Inflación", "neutral"): "Dato de inflación: puede mover el precio con fuerza en cualquier dirección según la sorpresa frente a lo esperado.",
    ("Dólar", "alcista"): "El oro cotiza en dólares: un dólar más débil lo abarata para compradores de otras monedas y suele acompañar subas.",
    ("Dólar", "bajista"): "El oro cotiza en dólares: un dólar más fuerte lo encarece para compradores de otras monedas y suele presionarlo.",
    ("Dólar", "neutral"): "Movimiento del dólar sin dirección clara en el titular.",
    ("Rendimientos de bonos", "alcista"): "Rendimientos más bajos reducen el atractivo de los bonos frente al oro, que no paga intereses.",
    ("Rendimientos de bonos", "bajista"): "Rendimientos más altos aumentan el atractivo de los bonos frente al oro, que no paga intereses.",
    ("Rendimientos de bonos", "neutral"): "Rendimientos de bonos sin dirección clara en el titular.",
    ("Bancos centrales y ETF", "alcista"): "Compras de bancos centrales o entradas a fondos de oro aumentan la demanda; su efecto suele ser gradual.",
    ("Bancos centrales y ETF", "bajista"): "Ventas de bancos centrales o salidas de fondos de oro reducen la demanda; su efecto suele ser gradual.",
    ("Bancos centrales y ETF", "neutral"): "Información sobre reservas o fondos de oro sin dirección clara.",
    ("Empleo", "alcista"): "Datos de empleo débiles pueden aumentar las expectativas de recortes de tasas.",
    ("Empleo", "bajista"): "Datos de empleo fuertes pueden reducir las expectativas de recortes de tasas.",
    ("Empleo", "neutral"): "Dato de empleo: el efecto depende de la sorpresa frente a lo esperado.",
    ("Riesgo geopolítico", "alcista"): "Una escalada o tensión comercial puede aumentar la demanda de activos de refugio como el oro; suele ser un efecto breve si no se agrava.",
    ("Riesgo geopolítico", "bajista"): "Una distensión puede quitarle al oro parte de la prima de refugio.",
    ("Riesgo geopolítico", "neutral"): "Tensión geopolítica sin señal clara de escalada o distensión.",
    ("Precio del oro", "alcista"): "Un pronóstico más alto de un banco o analista puede mejorar el ánimo de los inversores hacia el oro, pero no determina el precio.",
    ("Precio del oro", "bajista"): "Un pronóstico más bajo de un banco o analista puede enfriar el ánimo de los inversores hacia el oro, pero no determina el precio.",
    ("Precio del oro", "neutral"): "Describe un movimiento de precio ya ocurrido; no anticipa el próximo.",
}
HORIZON = {
    "Política monetaria (Fed)": "días a semanas", "Inflación": "horas a 1 día", "Empleo": "horas a 1 día",
    "Dólar": "horas a días", "Rendimientos de bonos": "horas a días", "Bancos centrales y ETF": "semanas a meses",
    "Riesgo geopolítico": "horas a días", "Precio del oro": "ya ocurrido",
}
WEIGHT = {"Precio del oro": 4.0, "Política monetaria (Fed)": 3.0, "Bancos centrales y ETF": 3.0, "Inflación": 2.5,
          "Rendimientos de bonos": 2.5, "Dólar": 2.0, "Empleo": 1.5, "Riesgo geopolítico": 1.0}
# Qué informa la fuente, en español (frases fijas por señal detectada; no es una traducción literal)
SAID = [
    ("fc_up", "un banco o analista subió su pronóstico para el oro"),
    ("fc_down", "un banco o analista bajó su pronóstico para el oro"),
    ("gold_up", "el oro subió"), ("gold_down", "el oro bajó"),
    ("pm_down", "la Fed muestra un tono más duro o crecen las expectativas de subas de tasas"),
    ("pm_up", "crecen las expectativas de recortes de tasas de la Fed o su tono es más flexible"),
    ("pm_hold", "la Fed mantuvo las tasas o publicó su comunicado"),
    ("infl_hot", "la inflación de EE. UU. salió más alta de lo esperado"),
    ("infl_cool", "la inflación de EE. UU. salió más baja de lo esperado"),
    ("usd_up", "el dólar se fortalece"), ("usd_down", "el dólar se debilita"),
    ("yld_up", "suben los rendimientos de los bonos"), ("yld_down", "bajan los rendimientos de los bonos"),
    ("cb_buy", "bancos centrales compran oro o entran fondos a los ETF de oro"),
    ("cb_sell", "bancos centrales venden oro o salen fondos de los ETF de oro"),
    ("job_strong", "el dato de empleo de EE. UU. salió fuerte"), ("job_weak", "el dato de empleo de EE. UU. salió débil"),
    ("geo_esc", "hay una escalada de tensión geopolítica o comercial"),
    ("geo_calm", "hay señales de distensión (alto el fuego o acuerdos)"),
]
SAID_CHANNEL = {
    "Inflación": "se espera o se publicó un dato de inflación de EE. UU.",
    "Empleo": "se espera o se publicó un dato de empleo de EE. UU.",
    "Política monetaria (Fed)": "hay novedades sobre la Reserva Federal",
    "Dólar": "hay movimientos en el dólar", "Rendimientos de bonos": "hay movimientos en los bonos",
    "Bancos centrales y ETF": "hay novedades sobre reservas o fondos de oro",
    "Riesgo geopolítico": "hay tensión geopolítica que puede afectar a los mercados",
    "Precio del oro": "hay novedades sobre el precio del oro",
}


def what_happened(title: str, source: str, ch: list[str], hit: dict) -> str:
    if source == "Reserva Federal":
        return "La Reserva Federal publicó un comunicado oficial de política monetaria."
    parts = [txt for key, txt in SAID if hit.get(key)]
    covered = {"Precio del oro": ("gold_up", "gold_down", "fc_up", "fc_down"), "Política monetaria (Fed)": ("pm_up", "pm_down", "pm_hold"),
               "Inflación": ("infl_hot", "infl_cool"), "Dólar": ("usd_up", "usd_down"), "Rendimientos de bonos": ("yld_up", "yld_down"),
               "Bancos centrales y ETF": ("cb_buy", "cb_sell"), "Empleo": ("job_strong", "job_weak"), "Riesgo geopolítico": ("geo_esc", "geo_calm")}
    for c in ch:
        if not any(hit.get(k) for k in covered.get(c, ())):
            parts.append(SAID_CHANNEL[c])
    parts = list(dict.fromkeys(parts))
    if not parts:
        return f"Según {source}, hay una novedad relacionada con el oro."
    return (f"Según {source}: " + "; ".join(parts)).rstrip(".") + "."


NOTE = "Interpretación automática por reglas: indica una posibilidad, no una predicción ni una certeza."


def _channels(t: str, tier: str, source: str) -> list[str]:
    ch = []
    gold = bool(GOLD.search(t))
    if gold:
        ch.append("Precio del oro")
    if FED.search(t) or (source == "Reserva Federal" and FED_MONETARY.search(t)):
        ch.append("Política monetaria (Fed)")
    if INFL.search(t):
        ch.append("Inflación")
    if YIELDS.search(t):
        ch.append("Rendimientos de bonos")
    if USD.search(t):
        ch.append("Dólar")
    if CB_GOLD.search(t) and gold:
        ch.append("Bancos centrales y ETF")
    if JOBS.search(t):
        ch.append("Empleo")
    if GEO.search(t):
        ch.append("Riesgo geopolítico")
    return ch


def relevance(title: str, tier: str = "especializada", source: str = "") -> tuple[float, list[str], str]:
    """Puntaje 0–10 de relevancia para el oro, canales y motivo de descarte ("" si se conserva)."""
    if EXCLUDE_RX.search(title or ""):
        return 0.0, [], "tema no financiero (entretenimiento, deportes u otros)"
    if source == "Reserva Federal" and not FED_MONETARY.search(title):
        return 0.0, [], "comunicado de la Fed sin relación con la política monetaria"
    ch = _channels(title, tier, source)
    score = sum(WEIGHT[c] for c in ch)
    if tier == "oficial":
        score += 1.0                                      # comunicado oficial de política monetaria
    if "Riesgo geopolítico" in ch and len(ch) == 1:
        score += 1.0 if MARKET.search(title) else 0.0     # geopolítica sólo cuenta si toca mercados
    score = min(round(score, 1), 10.0)
    if score < 2.0:
        return score, ch, "sin un canal claro hacia el precio del oro"
    return score, ch, ""


def analyze(title: str, source: str, tier: str, n_sources: int = 1) -> dict:
    """Análisis estructurado de un titular ya considerado relevante."""
    score, ch, _ = relevance(title, tier, source)
    hit = {k: bool(rx.search(title)) for k, rx in SIG.items()}
    votes: list[tuple[str, str]] = []           # (canal, dirección)

    def vote(canal, up, down):
        if canal in ch:
            if hit[up] and not hit[down]:
                votes.append((canal, "alcista"))
            elif hit[down] and not hit[up]:
                votes.append((canal, "bajista"))

    vote("Política monetaria (Fed)", "pm_up", "pm_down")
    vote("Dólar", "usd_down", "usd_up")
    vote("Rendimientos de bonos", "yld_down", "yld_up")
    vote("Bancos centrales y ETF", "cb_buy", "cb_sell")
    vote("Empleo", "job_weak", "job_strong")
    vote("Riesgo geopolítico", "geo_esc", "geo_calm")
    if "Inflación" in ch:
        if hit["infl_cool"] and not hit["infl_hot"]:
            votes.append(("Inflación", "alcista"))
        elif hit["infl_hot"] and not hit["infl_cool"]:
            votes.append(("Inflación", "bajista"))

    opinion = bool(OPINION.search(title)) or hit["fc_up"] or hit["fc_down"]
    if hit["fc_up"] != hit["fc_down"]:
        votes.append(("Precio del oro", "alcista" if hit["fc_up"] else "bajista"))
    if hit["cb_buy"] or hit["cb_sell"]:          # "reservas de oro suben" es demanda, no precio
        hit["gold_up"] = hit["gold_down"] = False
    price_move = "Precio del oro" in ch and (hit["gold_up"] or hit["gold_down"]) and not opinion

    dirs = {d for _, d in votes}
    direction = "incierta" if len(dirs) > 1 else (dirs.pop() if dirs else "neutral")

    if source == "Reserva Federal":
        kind = "comunicado oficial"
    elif opinion:
        kind = "opinión o pronóstico de terceros"
    elif price_move:
        kind = "movimiento de precio ya ocurrido"
    else:
        kind = "noticia nueva"

    drivers = [c for c in ch if c != "Precio del oro"] or ch
    main = next((c for c, _ in votes), drivers[0] if drivers else "Precio del oro")
    magnitude = "alta" if hit["high_event"] and score >= 3 else "media" if score >= 4 or votes else "baja"
    if main == "Riesgo geopolítico" and magnitude == "alta" and not GOLD.search(title):
        magnitude = "media"
    horizon = HORIZON.get(main, "horas a días")
    if kind == "movimiento de precio ya ocurrido" and not votes:
        horizon = "ya ocurrido"
    if hit["fc_up"] != hit["fc_down"]:
        horizon = "semanas a meses"                      # pronósticos de precio a mediano plazo

    # Confianza en la INTERPRETACIÓN (no en el hecho)
    c = TIER_RANK.get(tier, 1) + (1 if n_sources >= 2 else 0)
    if votes and direction != "incierta" and main in ("Política monetaria (Fed)", "Dólar", "Rendimientos de bonos"):
        c += 1
    if main == "Riesgo geopolítico":
        c -= 1
    if kind == "opinión o pronóstico de terceros":
        c -= 1
    if direction == "incierta" or not votes:
        c -= 1
    if main == "Inflación" and direction == "bajista":
        c -= 1
    confidence = "alta" if c >= 4 else "media" if c >= 2 else "baja"

    if votes:
        why = " ".join(dict.fromkeys(WHY.get((cn, d), "") for cn, d in votes))
        if direction == "incierta":
            why = "Señales en direcciones opuestas: " + why
    else:
        why = WHY.get((main, "neutral"), WHY[("Precio del oro", "neutral")])
    if kind == "opinión o pronóstico de terceros":
        why = "Es una opinión o pronóstico de terceros, no un hecho. " + why
    if kind == "movimiento de precio ya ocurrido" and votes:
        why = "El movimiento de precio ya ocurrió; el factor mencionado podría seguir influyendo. " + why

    if tier == "oficial":
        state = "confirmado: comunicado oficial"
    elif n_sources >= 2:
        state = f"informado por {n_sources} medios"
    else:
        state = "informado por un solo medio (sin confirmar por otras fuentes)"
    return {
        "relevancia": {"nivel": "alta" if score >= 4 else "media", "puntaje": score, "canales": ch},
        "direccion": direction, "magnitud": magnitude, "horizonte": horizon, "confianza": confidence,
        "tipo": kind,
        "hecho": {"texto": f"{source} informa: «{title}»", "estado": state},
        "que_paso": what_happened(title, source, ch, hit),
        "interpretacion": why, "aviso": NOTE,
    }


# ------------------------------------------------------------------ lectura de feeds
def _clean(s: str | None) -> str:
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", "", unescape(s or ""))).strip()


def _ts(pub: str | None) -> int:
    if not pub:
        return 0
    try:
        return int(parsedate_to_datetime(pub).timestamp())
    except (TypeError, ValueError, IndexError):
        pass
    try:   # Investing.com: "2026-11-15 03:12:19" (GMT)
        return int(datetime.strptime(pub.strip()[:19], "%Y-%m-%d %H:%M:%S").replace(tzinfo=timezone.utc).timestamp())
    except ValueError:
        return 0


def _trusted(url: str) -> str:
    host = (urlparse(url or "").hostname or "").lower()
    for dom, name in TRUSTED_DOMAINS.items():
        if host == dom or host.endswith("." + dom):
            return name
    return ""


def parse_feed(raw: bytes, name: str, tier: str, kind: str) -> tuple[list[dict], dict]:
    """Devuelve (noticias conservadas, estadística de la fuente)."""
    if b"<!ENTITY" in raw[:4000]:
        raise FetchError("feed con entidades DTD rechazado")
    root = ET.fromstring(raw)
    kept, stats = [], {"name": name, "tier": tier, "ok": True, "read": 0, "kept": 0, "dropped": {}}
    for item in root.iter("item"):
        title = _clean(item.findtext("title"))
        if not title:
            continue
        stats["read"] += 1
        source = name
        if kind == "fed":
            source = "Reserva Federal"
        elif kind == "gnews":
            src = item.find("source")
            source = _trusted(src.get("url", "") if src is not None else "")
            if not source:
                stats["dropped"]["medio no especializado"] = stats["dropped"].get("medio no especializado", 0) + 1
                continue
            title = re.sub(r"\s[-–]\s[^-–]{2,60}$", "", title)       # quita " - Medio" del final
        elif kind == "rss":
            author = _clean(item.findtext("author"))
            source = f"{author} vía {name.split(' ·')[0]}" if author and author.lower() not in name.lower() else name.split(" ·")[0]
        score, ch, drop = relevance(title, tier, source)
        if drop:
            stats["dropped"][drop] = stats["dropped"].get(drop, 0) + 1
            continue
        link = (item.findtext("link") or "").strip()
        kept.append({"title": title[:240], "link": link if link.startswith("https://") else "",
                     "source": source, "via": name, "tier": tier, "ts": _ts(item.findtext("pubDate")),
                     "relevance": score})
    stats["kept"] = len(kept)
    return kept, stats


def fetch_gold_news(fetch, sources=SOURCES, max_age_h: int = 48, now: float | None = None,
                    limit: int = 40) -> tuple[list[dict], list[dict]]:
    now = now or time.time()
    items, status = [], []
    for name, tier, url, kind in sources:
        try:
            got, st = parse_feed(fetch(url), name, tier, kind)
            items += got
            status.append(st)
        except Exception as e:                                         # una fuente caída no frena las demás
            status.append({"name": name, "tier": tier, "ok": False, "read": 0, "kept": 0,
                           "error": type(e).__name__})
    max_age = {"oficial": 72}
    items = [n for n in items if n["ts"] and now - n["ts"] <= max_age.get(n["tier"], max_age_h) * 3600]
    out = []
    for c in cluster(items):
        best_tier = "oficial" if any(s == "Reserva Federal" for s in c["sources"]) else c["tier"]
        a = analyze(c["title"], c["source"], best_tier, n_sources=len(set(c["sources"])))
        c.update(a)
        c["tier"] = best_tier
        # compatibilidad con el panel/avisos anteriores
        c["tags"] = a["relevancia"]["canales"]
        c["impact"] = "alto" if a["relevancia"]["nivel"] == "alta" and a["magnitud"] == "alta" else \
                      "medio" if a["magnitud"] != "baja" else "bajo"
        c["tone"] = {"alcista": 1, "bajista": -1}.get(a["direccion"], 0)
        out.append(c)
    out.sort(key=lambda n: (-(n["relevancia"]["nivel"] == "alta"), -n["ts"]))
    return out[:limit], status


def tone(news: list[dict]) -> float:
    """Promedio orientativo (−1 a +1) ponderado por confianza. Sólo se muestra: no decide operaciones."""
    w = {"baja": 0.5, "media": 1.0, "alta": 1.5}
    num = den = 0.0
    for n in news[:30]:
        if n.get("direccion") in ("alcista", "bajista"):
            k = w.get(n.get("confianza"), 0.5)
            num += k * (1 if n["direccion"] == "alcista" else -1)
            den += k
    return round(num / den, 2) if den else 0.0
