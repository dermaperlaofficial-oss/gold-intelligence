"""v0.4.1: noticias del oro desde fuentes especializadas, con análisis estructurado."""
import os
import re
import unittest
from urllib.parse import urlparse

from goldintel import goldnews as G
from goldintel import fundamentals as F
from goldintel.net import ALLOWED_HOSTS, FetchError
from goldintel.notify import news_message

NOW = 1796916000          # 10/12/2026 15:20 UTC
RFC = "Thu, 10 Dec 2026 14:00:00 GMT"

FED = f"""<?xml version="1.0"?><rss version="2.0"><channel><title>Fed</title><link>x</link><description>x</description>
<item><title>Federal Reserve issues FOMC statement</title><link>https://www.federalreserve.gov/a.htm</link><pubDate>Wed, 09 Dec 2026 19:00:00 GMT</pubDate></item>
<item><title>Federal Reserve Board announces approval of application by First Bancorp</title><link>https://www.federalreserve.gov/b.htm</link><pubDate>{RFC}</pubDate></item>
</channel></rss>""".encode()

FXS = f"""<?xml version="1.0"?><rss version="2.0"><channel><title>FXStreet</title><link>x</link><description>x</description>
<item><title>Gold struggles below $3,800 as USD sticks to gains amid hawkish Fed, ahead of US CPI</title><link>https://www.fxstreet.com/a</link><pubDate>{RFC}</pubDate></item>
<item><title>Swiss National Bank leaves interest rates unchanged at 0%</title><link>https://www.fxstreet.com/b</link><pubDate>{RFC}</pubDate></item>
<item><title>Turkish Lira: Reactive tightening offers little lasting support - Commerzbank</title><link>https://www.fxstreet.com/c</link><pubDate>{RFC}</pubDate></item>
</channel></rss>""".encode()

INV = b"""<?xml version="1.0"?><rss version="2.0"><channel><title>Commodities</title><link>x</link>
<item><title>Iran's navy says three tankers on fire after hitting mines in Hormuz</title><pubDate>2026-12-10 12:10:00</pubDate><author>Reuters</author><link>https://www.investing.com/n/1</link></item>
<item><title>SpaceX's Starship nears end of 15th test flight and return-landing attempt</title><pubDate>2026-12-10 12:00:00</pubDate><author>Reuters</author><link>https://www.investing.com/n/2</link></item>
<item><title>Spot gold posts worst week since March amid jump in Fed rate hike expectations</title><pubDate>2026-12-10 11:00:00</pubDate><author>Reuters</author><link>https://www.investing.com/n/3</link></item>
<item><title>Goldman Sachs just slashed its 2027 gold forecast. Here are the new numbers</title><pubDate>2026-12-10 10:00:00</pubDate><author>Investing.com</author><link>https://www.investing.com/n/4</link></item>
</channel></rss>"""

GN = f"""<?xml version="1.0"?><rss version="2.0"><channel><title>Google News</title>
<item><title>Gold rises as dollar weakens ahead of Fed decision - Reuters</title><link>https://news.google.com/r/1</link><pubDate>{RFC}</pubDate><source url="https://www.reuters.com">Reuters</source></item>
<item><title>New war video game tops the charts as players flock to battlefield - IGN</title><link>https://news.google.com/r/2</link><pubDate>{RFC}</pubDate><source url="https://www.ign.com">IGN</source></item>
<item><title>Call of Duty war game sales jump, lifting gold-rated stocks - Bloomberg</title><link>https://news.google.com/r/3</link><pubDate>{RFC}</pubDate><source url="https://www.bloomberg.com">Bloomberg</source></item>
<item><title>Gold price hits record on safe-haven demand - Random Blog</title><link>https://news.google.com/r/4</link><pubDate>{RFC}</pubDate><source url="https://goldpricesblog.example">Random Blog</source></item>
<item><title>Gold rises as the dollar weakens ahead of the Fed decision - CNBC</title><link>https://news.google.com/r/5</link><pubDate>{RFC}</pubDate><source url="https://www.cnbc.com">CNBC</source></item>
</channel></rss>""".encode()


def fake_fetch(url):
    host = urlparse(url).hostname
    if host == "www.federalreserve.gov":
        return FED
    if host == "www.fxstreet.com":
        return FXS
    if host == "www.investing.com":
        return INV
    if "gold+price" in url or "%22gold%20price%22" in url:
        return GN
    raise FetchError("sin respuesta")


class TestOrigin(unittest.TestCase):
    def test_only_specialized_sources_and_specific_queries(self):
        for name, tier, url, kind in G.SOURCES:
            self.assertIn(urlparse(url).hostname, ALLOWED_HOSTS, name)
            self.assertTrue(url.startswith("https://"))
        queries = [q for _, q in G.GNEWS_QUERIES]
        for q in queries:     # cada consulta nombra al oro o a un factor macro concreto
            self.assertRegex(q, r"gold|Federal Reserve|Treasury|dollar index")
        self.assertFalse(any(re.fullmatch(r"geopolitical OR sanctions OR war OR tariffs", q) for q in queries))
        self.assertEqual(F.NEWS_SOURCES, G.SOURCES)
        self.assertFalse(hasattr(F, "NEWS_FEEDS"))      # se eliminaron las búsquedas generales

    def test_war_video_games_are_rejected_from_any_source(self):
        for t in ("New war video game tops the charts", "Battlefield 6: the war game everyone plays",
                  "Videojuego de guerra rompe récords de ventas", "Call of Duty war game sales jump, lifting stocks",
                  "Olympic gold medal for US sprinter", "Gold Rush season 15 episode review",
                  "Netflix war movie box office", "Esports: gold tournament war"):
            score, ch, drop = G.relevance(t)
            self.assertEqual(score, 0.0, t)
            self.assertIn("no financiero", drop)

    def test_untrusted_media_dropped_even_if_about_gold(self):
        items, st = G.parse_feed(GN, "Google News · oro", "agregador filtrado", "gnews")
        srcs = {n["source"] for n in items}
        self.assertEqual(srcs, {"Reuters", "CNBC"})
        self.assertEqual(st["dropped"]["medio no especializado"], 2)          # IGN y blog
        self.assertEqual(st["dropped"]["tema no financiero (entretenimiento, deportes u otros)"], 1)
        self.assertTrue(all(not n["title"].endswith(("Reuters", "CNBC")) for n in items))

    def test_fed_only_monetary_policy(self):
        items, st = G.parse_feed(FED, "Reserva Federal", "oficial", "fed")
        self.assertEqual([n["title"] for n in items], ["Federal Reserve issues FOMC statement"])
        self.assertEqual(sum(st["dropped"].values()), 1)

    def test_real_headlines_from_verified_feeds(self):
        """Titulares reales de FXStreet e Investing.com (10/12/2026 y 15/11/2026)."""
        keep = ["Gold struggles below $3,800 as USD sticks to gains amid hawkish Fed, ahead of US CPI",
                "Spot gold posts worst week since March amid jump in Fed rate hike expectations",
                "Goldman Sachs just slashed its 2027 gold forecast. Here are the new numbers",
                "Iran's navy says three tankers on fire after hitting mines in Hormuz",
                "Silver Price Forecast: XAG/USD drops to near $45.00 on hawkish Fed outlook",
                "Saudi-led coalition intercepts missiles towards Riyadh, drones in Eastern Province - oil markets on edge"]
        drop = ["SpaceX's Starship nears end of 15th test flight and return-landing attempt",
                "As smog hangs over Lahore, Pakistan's new pollution squad races to douse stubble fires",
                "Swiss National Bank leaves interest rates unchanged at 0%",
                "Turkish Lira: Reactive tightening offers little lasting support - Commerzbank",
                "Venezuela to send extra gas output to Colombia by 2028",
                "As Democrats seek changes to bill on energy permits, divisions emerge"]
        for t in keep:
            self.assertEqual(G.relevance(t)[2], "", t)
        for t in drop:
            self.assertNotEqual(G.relevance(t)[2], "", t)

    def test_investing_date_and_author(self):
        items, _ = G.parse_feed(INV, "Investing.com · materias primas", "especializada", "rss")
        hormuz = next(n for n in items if "Hormuz" in n["title"])
        self.assertEqual(hormuz["source"], "Reuters vía Investing.com")
        self.assertEqual(hormuz["ts"], 1796904600)
        self.assertEqual(len(items), 3)                                     # SpaceX descartada


def A(title, source="Reuters", tier="especializada", n=1):
    return G.analyze(title, source, tier, n)


class TestAnalysis(unittest.TestCase):
    FIELDS = ("relevancia", "direccion", "magnitud", "horizonte", "confianza", "tipo", "hecho", "interpretacion", "aviso")

    def test_every_item_has_full_analysis(self):
        news, _ = G.fetch_gold_news(fake_fetch, now=NOW)
        self.assertTrue(news)
        for n in news:
            for k in self.FIELDS:
                self.assertIn(k, n)
            self.assertIn(n["direccion"], ("alcista", "bajista", "neutral", "incierta"))
            self.assertIn(n["magnitud"], ("baja", "media", "alta"))
            self.assertIn(n["confianza"], ("baja", "media", "alta"))
            self.assertIn("no una predicción", n["aviso"])
            self.assertTrue(n["interpretacion"])

    def test_directions(self):
        self.assertEqual(A("Fed signals rate cuts as inflation cools")["direccion"], "alcista")
        a = A("Gold struggles below $3,800 as USD sticks to gains amid hawkish Fed, ahead of US CPI", "FXStreet")
        self.assertEqual(a["direccion"], "bajista")
        self.assertIn("Política monetaria (Fed)", a["relevancia"]["canales"])
        self.assertEqual(A("Treasury yields fall, dollar slips")["direccion"], "alcista")
        self.assertEqual(A("Central banks keep buying gold, reserves rise")["direccion"], "alcista")
        self.assertEqual(A("Gold ETF outflows deepen")["direccion"], "bajista")
        self.assertEqual(A("Dollar falls but Treasury yields jump")["direccion"], "incierta")

    def test_geopolitics_is_never_high_confidence(self):
        a = A("Missile strikes on oil terminals rattle markets; gold seen as safe haven")
        self.assertEqual(a["direccion"], "alcista")
        self.assertEqual(a["confianza"], "baja")
        self.assertIn("refugio", a["interpretacion"])
        b = A("Ceasefire agreed, easing tensions; gold slips as safe-haven demand fades")
        self.assertEqual(b["direccion"], "bajista")
        self.assertNotEqual(b["confianza"], "alta")

    def test_facts_vs_interpretation(self):
        a = A("Gold rises 1% to $3,850 an ounce")
        self.assertEqual(a["tipo"], "movimiento de precio ya ocurrido")
        self.assertEqual(a["direccion"], "neutral")
        self.assertEqual(a["horizonte"], "ya ocurrido")
        self.assertIn("no anticipa", a["interpretacion"])
        o = A("Goldman Sachs just slashed its 2027 gold forecast", "Investing.com")
        self.assertEqual(o["tipo"], "opinión o pronóstico de terceros")
        self.assertEqual(o["direccion"], "bajista")
        self.assertEqual(o["confianza"], "baja")
        self.assertTrue(o["interpretacion"].startswith("Es una opinión"))
        self.assertEqual(o["horizonte"], "semanas a meses")
        self.assertIn("sin confirmar", o["hecho"]["estado"])
        f = A("Federal Reserve issues FOMC statement", "Reserva Federal", "oficial")
        self.assertEqual((f["tipo"], f["hecho"]["estado"]), ("comunicado oficial", "confirmado: comunicado oficial"))
        self.assertEqual(f["direccion"], "neutral")
        self.assertEqual(f["relevancia"]["nivel"], "alta")

    def test_hot_inflation_is_ambiguous_and_low_confidence(self):
        a = A("US CPI rises more than expected in November")
        self.assertEqual(a["direccion"], "bajista")
        self.assertEqual(a["confianza"], "baja")
        self.assertIn("ambiguo", a["interpretacion"])

    def test_confidence_rules(self):
        one = A("Gold ETF inflows rise for third week")
        two = A("Gold ETF inflows rise for third week", n=3)
        rank = {"baja": 0, "media": 1, "alta": 2}
        self.assertGreater(rank[two["confianza"]], rank[one["confianza"]])
        self.assertIn("3 medios", two["hecho"]["estado"])
        # Ningún medio solo, sin confirmar, llega a confianza alta
        for t in ("Fed signals rate cuts", "Gold hits record high on safe-haven demand", "Dollar jumps as yields climb"):
            self.assertNotEqual(A(t)["confianza"], "alta", t)

    def test_duplicates_grouped_and_corroboration(self):
        news, status = G.fetch_gold_news(fake_fetch, now=NOW)
        dup = [n for n in news if "dollar weakens" in n["title"].lower()]
        self.assertEqual(len(dup), 1)
        self.assertEqual(sorted(dup[0]["sources"]), ["CNBC", "Reuters"])
        self.assertIn("2 medios", dup[0]["hecho"]["estado"])
        titles = " ".join(n["title"] for n in news).lower()
        for bad in ("video game", "call of duty", "spacex", "first bancorp", "swiss national bank"):
            self.assertNotIn(bad, titles)
        failed = [s for s in status if not s["ok"]]
        self.assertEqual(len(failed), 4)                    # 4 consultas sin respuesta: las demás siguen
        self.assertTrue(all("error" in s for s in failed))

    def test_old_news_discarded(self):
        news, _ = G.fetch_gold_news(fake_fetch, now=NOW + 5 * 86400)
        self.assertEqual(news, [])


class TestIntegration(unittest.TestCase):
    def test_refresh_uses_new_sources_and_tone_is_informative_only(self):
        snap = F.refresh("", fetch_json=lambda u, **k: [], fetch_raw=fake_fetch)
        self.assertTrue(snap.news)
        self.assertTrue(snap.news_ok)
        self.assertEqual(len(snap.news_sources), len(G.SOURCES))
        self.assertTrue(-1 <= snap.news_tone <= 1)
        root = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "goldintel")
        for mod in ("paper.py", "risk.py", "engine.py", "simulator.py", "strategies.py", "backtest.py"):
            src = open(os.path.join(root, mod), encoding="utf-8").read()
            self.assertNotIn("news_tone", src, mod)
            self.assertNotIn("goldnews", src, mod)
            self.assertNotIn("direccion", src, mod)

    def test_telegram_message_separates_fact_and_interpretation(self):
        news, _ = G.fetch_gold_news(fake_fetch, now=NOW)
        m = news_message(news[0])
        for part in ("Qué pasó:", "Hecho:", "relevancia", "Posible impacto:", "magnitud", "horizonte",
                     "confianza", "Por qué importa para el oro", "Titular original:", "no una predicción"):
            self.assertIn(part, m)
        self.assertIn("📰 Old", news_message({"title": "Old", "source": "x", "ts": NOW, "tags": []}))

    def test_panel_shows_analysis(self):
        root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        html = open(os.path.join(root, "goldintel", "web", "index.html"), encoding="utf-8").read()
        for s in ("Posible impacto", "horizonte", "confianza", "Por qué", "news_sources", "no son predicciones"):
            self.assertIn(s, html)
        self.assertEqual(html, open(os.path.join(root, "docs", "index.html"), encoding="utf-8").read())


if __name__ == "__main__":
    unittest.main()


class TestSpanishAndKinds(unittest.TestCase):
    CASES = {
        "noticia nueva": ["Fed signals rate cuts as inflation cools", "US CPI rises more than expected in November",
                          "Central banks keep buying gold, reserves rise", "Iran's navy says three tankers on fire after hitting mines in Hormuz"],
        "opinión o pronóstico de terceros": ["Goldman Sachs just slashed its 2027 gold forecast",
                                             "Analysts see gold at $4,200 by mid-2027", "UBS raises gold price forecast to $4,000",
                                             "Silver Price Forecast: XAG/USD drops to near $45.00 on hawkish Fed outlook"],
        "movimiento de precio ya ocurrido": ["Gold rises 1% to $3,850 an ounce", "Spot gold posts worst week since March amid jump in Fed rate hike expectations",
                                             "Gold hits record high"],
    }

    def test_three_kinds_are_distinguished(self):
        for kind, titles in self.CASES.items():
            for t in titles:
                self.assertEqual(A(t)["tipo"], kind, t)
        self.assertEqual(A("Federal Reserve issues FOMC statement", "Reserva Federal", "oficial")["tipo"], "comunicado oficial")

    def test_message_is_in_spanish_with_what_why_and_impact(self):
        english = re.compile(r"\b(the|rises|falls|gold|dollar|forecast|says)\b", re.I)
        for titles in self.CASES.values():
            for t in titles:
                a = A(t)
                n = {"title": t, "source": "Reuters", "ts": NOW, "sources": ["Reuters"], **a}
                m = news_message(n)
                lines = {l.split(":")[0]: l for l in m.splitlines()}
                for k in ("🗞️ Qué pasó", "✅ Hecho", "📊 Posible impacto", "🔤 Titular original", "ℹ️ Interpretación automática por reglas"):
                    self.assertTrue(any(x.startswith(k) for x in lines), (k, t))
                self.assertTrue(any(x.startswith("🎯 Por qué importa para el oro") for x in m.splitlines()))
                # todo el mensaje, salvo el titular original, está en español
                body = "\n".join(l for l in m.splitlines() if not l.startswith("🔤"))
                body = body.replace("Reuters", "")
                self.assertIsNone(english.search(body), (t, english.search(body)))
                self.assertNotIn("..", a["que_paso"])
                self.assertTrue(a["interpretacion"].strip())
