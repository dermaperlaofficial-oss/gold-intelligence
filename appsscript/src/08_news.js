/* 08_news.js — news.py (duplicados y calendario), goldnews.py (fuentes especializadas y análisis),
 * fundamentals.py (FRED, calendario) y data.py (Twelve Data, calidad de datos).
 * Las noticias SÓLO informan: no abren, cierran ni bloquean operaciones.
 */
function FetchError(msg) { var e = new Error(msg); e.name = 'FetchError'; return e; }

// ---------------------------------------------------------------- expresiones regulares con \w de Python (Unicode)
var _W = '[\\p{L}\\p{N}_]', _NW = '[^\\p{L}\\p{N}_]';
function _pyPat(p) { return p.replace(/\\w/g, _W).replace(/\\W/g, _NW).replace(/\\d/g, '\\p{Nd}'); }
function pyRx(patterns, flags) {
  return new RegExp('(?<![\\p{L}\\p{N}_-])(?:' + patterns.map(_pyPat).join('|') + ')(?![\\p{L}\\p{N}_-])', flags || 'iu');
}

// ---------------------------------------------------------------- XML/RSS y entidades HTML
var _ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’',
  ldquo: '“', rdquo: '”', hellip: '…', euro: '€', pound: '£', yen: '¥', copy: '©', reg: '®', trade: '™', deg: '°', middot: '·',
  laquo: '«', raquo: '»', aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', ntilde: 'ñ', Aacute: 'Á', Eacute: 'É',
  Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú', Ntilde: 'Ñ', uuml: 'ü', ouml: 'ö', auml: 'ä', ccedil: 'ç', times: '×', minus: '−' };
function htmlUnescape(s) {
  return String(s).replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[A-Za-z][A-Za-z0-9]*);/g, function (m, e) {
    if (e[0] === '#') { var cp = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return (cp > 0 && cp < 0x110000) ? String.fromCodePoint(cp) : '\uFFFD'; }
    return _ENT[e] !== undefined ? _ENT[e] : m;
  });
}
function _xmlText(s) {
  if (s === null || s === undefined) return null;
  var cd = /^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/.exec(s);
  if (cd) return cd[1];
  return s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g, function (m, e) {
    if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[e];
  });
}
/** Lector RSS mínimo y estricto: devuelve [{title, link, pubDate, author, source, source_url}]. */
function parseRssItems(raw) {
  if (String(raw).slice(0, 4000).indexOf('<!ENTITY') >= 0) throw FetchError('feed con entidades DTD rechazado');
  var s = String(raw);
  if (!/<(rss|rdf:RDF|feed)[\s>]/.test(s)) throw FetchError('respuesta que no es un feed RSS');
  var items = [], re = /<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/g, m;
  function tag(body, name) { var r = new RegExp('<' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + name + '>').exec(body); return r ? _xmlText(r[1]) : null; }
  while ((m = re.exec(s)) !== null) {
    var b = m[1], src = /<source\s[^>]*url="([^"]*)"[^>]*>/.exec(b);
    items.push({ title: tag(b, 'title'), link: tag(b, 'link'), pubDate: tag(b, 'pubDate'), author: tag(b, 'author'),
                 source_url: src ? _xmlText(src[1]) : null, has_source: /<source[\s>]/.test(b) });
  }
  return items;
}
function _cleanText(s) { return htmlUnescape(String(s || '').replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim(); }
var _MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
var _TZ = { GMT: 0, UT: 0, UTC: 0, Z: 0, EST: -5, EDT: -4, CST: -6, CDT: -5, MST: -7, MDT: -6, PST: -8, PDT: -7 };
/** email.utils.parsedate_to_datetime + formato de Investing.com ("2026-11-15 03:12:19", GMT). */
function parseNewsTs(pub) {
  if (!pub) return 0;
  var m = /^\s*(?:[A-Za-z]{3},?\s*)?(\d{1,2})\s+([A-Za-z]{3})[a-z]*\s+(\d{2,4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([+-]\d{4}|[A-Z]{1,3})?/.exec(pub);
  if (m && _MONTHS[m[2].toLowerCase()]) {
    var y = Number(m[3]); if (y < 100) y += y > 68 ? 1900 : 2000;
    var t = utcTs(y, _MONTHS[m[2].toLowerCase()], Number(m[1]), Number(m[4]), Number(m[5]), Number(m[6] || 0)), off = 0;
    if (m[7] && /^[+-]/.test(m[7])) off = (m[7][0] === '-' ? -1 : 1) * (Number(m[7].slice(1, 3)) * 3600 + Number(m[7].slice(3, 5)) * 60);
    else if (m[7] && _TZ[m[7]] !== undefined) off = _TZ[m[7]] * 3600;
    return t - off;
  }
  var d = /^\s*(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})/.exec(pub);
  return d ? utcTs(+d[1], +d[2], +d[3], +d[4], +d[5], +d[6]) : 0;
}

// ---------------------------------------------------------------- duplicados (news.py)
var STOPWORDS = {}; ['the', 'a', 'an', 'of', 'to', 'in', 'on', 'for', 'and', 'as', 'at', 'by', 'with', 'is', 'are', 'after', 'amid', 'says',
  'say', 'said', 'over', 'from', 'its', 'it', 'that', 'this', 'be', 'will', 'new', 'us', 'u', 's', 'el', 'la', 'de', 'en', 'y', 'los', 'las',
  'por', 'con', 'del', 'se'].forEach(function (w) { STOPWORDS[w] = 1; });
function newsTokens(title) {
  var t = String(title || '').replace(/\s[-–|]\s[^-–|]{2,40}$/u, '');
  var words = t.toLowerCase().match(/[a-záéíóúñ0-9]+/g) || [], out = {};
  words.forEach(function (w) { if (!STOPWORDS[w] && w.length > 2) out[w] = 1; });
  return out;
}
function _jaccard(a, b) {
  var ka = Object.keys(a), kb = Object.keys(b);
  if (!ka.length || !kb.length) return 0.0;
  var inter = ka.filter(function (k) { return b[k]; }).length, uni = ka.length + kb.length - inter;
  return inter / uni;
}
function clusterNews(items, threshold, windowH) {
  threshold = threshold === undefined ? 0.5 : threshold; windowH = windowH === undefined ? 12 : windowH;
  var out = [], sorted = items.slice().sort(function (x, y) { return (x.ts || 0) - (y.ts || 0); });
  sorted.forEach(function (it) {
    var toks = newsTokens(it.title), placed = false;
    for (var i = 0; i < out.length; i++) {
      var c = out[i];
      if (Math.abs((it.ts || 0) - c.ts) <= windowH * 3600 && _jaccard(toks, c._tokens) >= threshold) {
        var set = {}; c.sources.forEach(function (s) { set[s] = 1; }); set[it.source || ''] = 1;
        c.sources = Object.keys(set).sort(); c.count += 1;
        Object.keys(toks).forEach(function (k) { c._tokens[k] = 1; });
        if ((it.relevance || 0) > (c.relevance || 0)) {
          var keep = { ts: c.ts, sources: c.sources, count: c.count, _tokens: c._tokens };
          Object.keys(it).forEach(function (k) { c[k] = it[k]; });
          Object.keys(keep).forEach(function (k) { c[k] = keep[k]; });
        }
        placed = true; break;
      }
    }
    if (!placed) { var n = Object.assign({}, it); n.sources = [it.source || '']; n.count = 1; n._tokens = toks; out.push(n); }
  });
  out.forEach(function (c) { delete c._tokens; });
  return out.sort(function (x, y) { return (y.ts || 0) - (x.ts || 0); });
}

// ---------------------------------------------------------------- calendario (news.py)
var EVENT_RULES = [
  ['Fed (FOMC)', pyRx(['fomc', 'federal funds rate', 'fed chair', 'powell', 'interest rate decision']), 30, 60, true],
  ['Dato clave EE. UU.', pyRx(['cpi', 'non-?farm', 'unemployment rate', 'pce', 'gdp', 'ppi', 'retail sales', 'ism']), 15, 30, false]
];
var DEFAULT_EVENT_RULE = ['Evento de alto impacto', 10, 20, false];
function eventWindow(title) {
  for (var i = 0; i < EVENT_RULES.length; i++) { var r = EVENT_RULES[i]; if (r[1].test(title || '')) return [r[0], r[2], r[3], r[4]]; }
  return DEFAULT_EVENT_RULE;
}
function calendarBlackout(events, now, style) {
  style = style || 'intraday';
  for (var i = 0; i < (events || []).length; i++) {
    var ev = events[i];
    if (ev.impact !== 'High' || ev.country !== 'USD') continue;
    var w = eventWindow(ev.title || ''), before = w[1], after = w[2];
    if (style === 'swing' && !w[3]) continue;
    if (ev.ts - before * 60 <= now && now <= ev.ts + after * 60)
      return [true, ev.title + ' (' + w[0] + ', ' + strftimeUTC('%H:%M', ev.ts) + ' UTC; ventana −' + before + '/+' + after + ' min)'];
  }
  return [false, ''];
}

// ---------------------------------------------------------------- noticias del oro (goldnews.py)
var GNEWS = 'https://news.google.com/rss/search?q={q}&hl=en-US&gl=US&ceid=US:en';
var GNEWS_QUERIES = [
  ['oro', '"gold price" OR "spot gold" OR "gold futures" OR XAUUSD OR "XAU/USD" when:2d'],
  ['Fed y tasas', '"Federal Reserve" (rates OR "rate cut" OR "rate hike" OR Powell OR FOMC) when:2d'],
  ['dólar y rendimientos', '("Treasury yields" OR "real yields" OR "dollar index") when:2d'],
  ['bancos centrales y ETF', '("central bank" gold) OR "gold ETF" OR "gold reserves" when:7d'],
  ['refugio y geopolítica', 'gold ("safe haven" OR geopolitical OR sanctions OR conflict) when:2d']
];
function _pyQuote(s) { return encodeURIComponent(s).replace(/[!'()*]/g, function (c) { return '%' + c.charCodeAt(0).toString(16).toUpperCase(); }).replace(/%2F/g, '/'); }
var NEWS_SOURCES = [
  ['Reserva Federal', 'oficial', 'https://www.federalreserve.gov/feeds/press_all.xml', 'fed'],
  ['FXStreet', 'especializada', 'https://www.fxstreet.com/rss/news', 'rss'],
  ['Investing.com · materias primas', 'especializada', 'https://www.investing.com/rss/news_11.rss', 'rss']
].concat(GNEWS_QUERIES.map(function (x) { return ['Google News · ' + x[0], 'agregador filtrado', GNEWS.replace('{q}', _pyQuote(x[1])), 'gnews']; }));
var TRUSTED_DOMAINS = [['reuters.com', 'Reuters'], ['bloomberg.com', 'Bloomberg'], ['cnbc.com', 'CNBC'], ['ft.com', 'Financial Times'],
  ['wsj.com', 'The Wall Street Journal'], ['marketwatch.com', 'MarketWatch'], ['barrons.com', "Barron's"], ['kitco.com', 'Kitco'],
  ['fxstreet.com', 'FXStreet'], ['investing.com', 'Investing.com'], ['mining.com', 'MINING.COM'], ['gold.org', 'World Gold Council'],
  ['forexlive.com', 'ForexLive'], ['economist.com', 'The Economist'], ['federalreserve.gov', 'Reserva Federal'], ['ecb.europa.eu', 'BCE'],
  ['imf.org', 'FMI'], ['bis.org', 'BIS']];
var TIER_RANK = { oficial: 2, especializada: 1, 'agregador filtrado': 1 };
var EXCLUDE_RX = pyRx(['video ?games?', 'videojuegos?', 'gaming', 'gamers?', 'e-?sports?', 'call of duty', 'battlefield', 'fortnite',
  'playstation', 'xbox', 'nintendo', 'steam', 'game of thrones', 'board games?', 'movies?', 'films?', 'box office', 'trailer', 'netflix',
  'tv series', 'season \\d+', 'episodes?', 'celebrit\\w*', 'album', 'concert', 'olympics?', 'olympic gold', 'gold medals?', 'golden globes?',
  'world cup', 'nfl', 'nba', 'premier league', 'heart attack', 'panic attack', 'star wars', 'console wars?', 'price war', 'talent war',
  'bidding war', 'award\\w*', 'warner', 'gold rush', 'recipe', 'horoscope', 'lottery']);
var GOLD_RX = pyRx(['gold', 'bullion', 'xau(?:/?usd)?', 'precious metals?', 'spot gold', 'oro']);
var FED_RX = pyRx(['fed', 'federal reserve', 'fomc', 'powell', 'federal funds']);
var FED_MONETARY = pyRx(['fomc', 'monetary policy', 'federal funds', 'interest rates?', 'discount rate', 'economic projections', 'minutes', 'statement', 'rate']);
var INFL_RX = pyRx(['cpi', 'inflation', 'pce', 'ppi', 'consumer prices?', 'inflación']);
var USD_RX = pyRx(['dollar', 'dxy', 'greenback', 'usd', 'dólar']);
var YIELDS_RX = pyRx(['treasury yields?', 'real yields?', 'bond yields?', 'yields?', 'treasuries']);
var CB_GOLD_RX = pyRx(['central banks?', 'gold reserves?', 'gold holdings?', 'etfs?', 'pboc', 'reserve bank']);
var JOBS_RX = pyRx(['non-?farm payrolls?', 'payrolls?', 'jobs report', 'unemployment rate', 'jobless claims']);
var GEO_RX = pyRx(['war', 'invasion', 'invades?', 'missiles?', 'air ?strikes?', 'strikes? on', 'attacks? on', 'sanctions?', 'military', 'troops',
  'nuclear', 'escalat\\w*', 'conflict', 'blockade', 'hormuz', 'drones?', 'ceasefire', 'truce', 'tariffs?', 'trade war', 'geopolitic\\w*',
  'guerra', 'sanciones', 'aranceles']);
var MARKET_RX = pyRx(['gold', 'oil', 'crude', 'energy', 'hormuz', 'shipping', 'markets?', 'stocks?', 'safe[- ]haven', 'investors?', 'prices?',
  'dollar', 'yields?', 'risk', 'traders?']);
var OPINION_RX = pyRx(['forecasts?', 'outlook', 'predicts?', 'prediction', 'expects?', 'sees', 'could', 'may', 'might', 'analysts?',
  'strategists?', 'targets?', 'view', 'says? gold']);
var SIG = {
  pm_up: pyRx(['rate cuts?', 'cuts? (?:interest )?rates', 'dovish\\w*', 'easing', 'lower rates', 'pause[sd]? (?:rate )?hikes']),
  pm_down: pyRx(['rate hikes?', 'rais\\w* (?:interest )?rates', 'hikes? (?:interest )?rates', 'hawkish\\w*', 'higher for longer', 'tightening', 'fewer (?:rate )?cuts']),
  pm_hold: pyRx(['holds? (?:interest )?rates?(?: steady)?', 'keeps? (?:interest )?rates?', 'leaves? (?:interest )?rates?', 'rates? unchanged', 'fomc statement', 'fomc minutes']),
  infl_hot: pyRx(['hotter', 'higher than expected', 'above (?:expectations|forecasts?)', 'accelerat\\w*', '(?:rises?|jumps?|surges?) more than']),
  infl_cool: pyRx(['cooler', 'lower than expected', 'below (?:expectations|forecasts?)', 'slows?', 'cools?', 'moderat\\w*', 'eases?']),
  usd_up: pyRx(['(?:dollar|greenback|usd|dxy)\\W+(?:\\w+\\W+){0,2}?(?:rises?|gains?|jumps?|climbs?|strengthens?|firms?|rall\\w*|advances?|sticks? to gains)', 'stronger dollar', 'dollar strength']),
  usd_down: pyRx(['(?:dollar|greenback|usd|dxy)\\W+(?:\\w+\\W+){0,2}?(?:falls?|slips?|drops?|weakens?|eases?|slides?|retreats?|declines?)', 'weaker dollar', 'dollar weakness']),
  yld_up: pyRx(['yields?\\W+(?:\\w+\\W+){0,2}?(?:rises?|rise|jumps?|climbs?|surges?|spikes?|advances?)', 'higher yields']),
  yld_down: pyRx(['yields?\\W+(?:\\w+\\W+){0,2}?(?:falls?|fall|drops?|eases?|slides?|declines?|retreats?)', 'lower yields']),
  cb_buy: pyRx(['central banks?\\W+(?:\\w+\\W+){0,3}?(?:buy\\w*|bought|purchases?|purchasing|add\\w*)', 'gold (?:reserves|holdings) (?:rise|increase|grow)\\w*', 'etf inflows?', 'inflows? into gold']),
  cb_sell: pyRx(['etf outflows?', 'outflows? from gold', 'central banks?\\W+(?:\\w+\\W+){0,3}?sell\\w*']),
  geo_esc: pyRx(['missiles?', 'air ?strikes?', 'strikes? on', 'invasion', 'invades?', 'attacks? on', 'escalat\\w*', 'declares? war', 'troops',
    'blockade', 'mines? in', 'tankers? (?:on fire|attacked)', 'new sanctions', 'nuclear (?:test|threat)\\w*', 'tariffs?', 'trade war']),
  geo_calm: pyRx(['ceasefire', 'truce', 'peace (?:deal|agreement|talks?)', 'de-?escalat\\w*', 'easing tensions', 'tensions ease']),
  job_strong: pyRx(['payrolls?\\W+(?:\\w+\\W+){0,2}?(?:beat|surge|jump|rise)\\w*', 'strong jobs', 'unemployment (?:falls|drops)']),
  job_weak: pyRx(['payrolls?\\W+(?:\\w+\\W+){0,2}?(?:miss|fall|drop)\\w*', 'weak jobs', 'unemployment (?:rises|jumps)', 'job losses']),
  gold_up: pyRx(['(?:gold|bullion|xau\\S*)\\W+(?:\\w+\\W+){0,3}?(?:rises?|gains?|climbs?|jumps?|rall\\w*|surges?|advances?|firms?|hits? (?:a )?record)', 'record high', 'all-time high']),
  gold_down: pyRx(['(?:gold|bullion|xau\\S*)\\W+(?:\\w+\\W+){0,3}?(?:falls?|drops?|slides?|slips?|declines?|tumbles?|struggles?|retreats?|eases?)', 'worst week']),
  fc_up: pyRx(['(?:raises?|lifts?|ups|boosts?)\\W+(?:\\w+\\W+){0,3}?(?:gold )?(?:price )?(?:forecasts?|targets?)']),
  fc_down: pyRx(['(?:cuts?|slash\\w*|lowers?|trims?)\\W+(?:\\w+\\W+){0,3}?(?:gold )?(?:price )?(?:forecasts?|targets?)']),
  high_event: pyRx(['rate decision', 'rate (?:cut|hike)s?', 'fomc statement', 'cpi', 'non-?farm', 'invasion', 'declares? war', 'record high', 'all-time high', 'emergency'])
};
var WHY = {
  'Política monetaria (Fed)|alcista': 'Tasas más bajas o expectativas de recortes reducen el costo de mantener oro, que no paga intereses, y suelen debilitar el dólar.',
  'Política monetaria (Fed)|bajista': 'Tasas más altas o un tono más duro de la Fed aumentan el costo de mantener oro frente a los bonos y suelen fortalecer el dólar.',
  'Política monetaria (Fed)|neutral': 'Decisión o comunicación de la Fed: el efecto depende de si sorprende frente a lo que el mercado ya esperaba.',
  'Inflación|alcista': 'Una inflación menor a la esperada puede aumentar las expectativas de recortes de tasas, algo que suele favorecer al oro.',
  'Inflación|bajista': 'Una inflación mayor a la esperada puede postergar recortes de tasas (presión a corto plazo), aunque a largo plazo el oro se usa como cobertura contra la inflación: efecto ambiguo.',
  'Inflación|neutral': 'Dato de inflación: puede mover el precio con fuerza en cualquier dirección según la sorpresa frente a lo esperado.',
  'Dólar|alcista': 'El oro cotiza en dólares: un dólar más débil lo abarata para compradores de otras monedas y suele acompañar subas.',
  'Dólar|bajista': 'El oro cotiza en dólares: un dólar más fuerte lo encarece para compradores de otras monedas y suele presionarlo.',
  'Dólar|neutral': 'Movimiento del dólar sin dirección clara en el titular.',
  'Rendimientos de bonos|alcista': 'Rendimientos más bajos reducen el atractivo de los bonos frente al oro, que no paga intereses.',
  'Rendimientos de bonos|bajista': 'Rendimientos más altos aumentan el atractivo de los bonos frente al oro, que no paga intereses.',
  'Rendimientos de bonos|neutral': 'Rendimientos de bonos sin dirección clara en el titular.',
  'Bancos centrales y ETF|alcista': 'Compras de bancos centrales o entradas a fondos de oro aumentan la demanda; su efecto suele ser gradual.',
  'Bancos centrales y ETF|bajista': 'Ventas de bancos centrales o salidas de fondos de oro reducen la demanda; su efecto suele ser gradual.',
  'Bancos centrales y ETF|neutral': 'Información sobre reservas o fondos de oro sin dirección clara.',
  'Empleo|alcista': 'Datos de empleo débiles pueden aumentar las expectativas de recortes de tasas.',
  'Empleo|bajista': 'Datos de empleo fuertes pueden reducir las expectativas de recortes de tasas.',
  'Empleo|neutral': 'Dato de empleo: el efecto depende de la sorpresa frente a lo esperado.',
  'Riesgo geopolítico|alcista': 'Una escalada o tensión comercial puede aumentar la demanda de activos de refugio como el oro; suele ser un efecto breve si no se agrava.',
  'Riesgo geopolítico|bajista': 'Una distensión puede quitarle al oro parte de la prima de refugio.',
  'Riesgo geopolítico|neutral': 'Tensión geopolítica sin señal clara de escalada o distensión.',
  'Precio del oro|alcista': 'Un pronóstico más alto de un banco o analista puede mejorar el ánimo de los inversores hacia el oro, pero no determina el precio.',
  'Precio del oro|bajista': 'Un pronóstico más bajo de un banco o analista puede enfriar el ánimo de los inversores hacia el oro, pero no determina el precio.',
  'Precio del oro|neutral': 'Describe un movimiento de precio ya ocurrido; no anticipa el próximo.'
};
var HORIZON = { 'Política monetaria (Fed)': 'días a semanas', 'Inflación': 'horas a 1 día', 'Empleo': 'horas a 1 día', 'Dólar': 'horas a días',
  'Rendimientos de bonos': 'horas a días', 'Bancos centrales y ETF': 'semanas a meses', 'Riesgo geopolítico': 'horas a días', 'Precio del oro': 'ya ocurrido' };
var WEIGHT = { 'Precio del oro': 4.0, 'Política monetaria (Fed)': 3.0, 'Bancos centrales y ETF': 3.0, 'Inflación': 2.5, 'Rendimientos de bonos': 2.5,
  'Dólar': 2.0, 'Empleo': 1.5, 'Riesgo geopolítico': 1.0 };
var SAID = [['fc_up', 'un banco o analista subió su pronóstico para el oro'], ['fc_down', 'un banco o analista bajó su pronóstico para el oro'],
  ['gold_up', 'el oro subió'], ['gold_down', 'el oro bajó'],
  ['pm_down', 'la Fed muestra un tono más duro o crecen las expectativas de subas de tasas'],
  ['pm_up', 'crecen las expectativas de recortes de tasas de la Fed o su tono es más flexible'],
  ['pm_hold', 'la Fed mantuvo las tasas o publicó su comunicado'], ['infl_hot', 'la inflación de EE. UU. salió más alta de lo esperado'],
  ['infl_cool', 'la inflación de EE. UU. salió más baja de lo esperado'], ['usd_up', 'el dólar se fortalece'], ['usd_down', 'el dólar se debilita'],
  ['yld_up', 'suben los rendimientos de los bonos'], ['yld_down', 'bajan los rendimientos de los bonos'],
  ['cb_buy', 'bancos centrales compran oro o entran fondos a los ETF de oro'], ['cb_sell', 'bancos centrales venden oro o salen fondos de los ETF de oro'],
  ['job_strong', 'el dato de empleo de EE. UU. salió fuerte'], ['job_weak', 'el dato de empleo de EE. UU. salió débil'],
  ['geo_esc', 'hay una escalada de tensión geopolítica o comercial'], ['geo_calm', 'hay señales de distensión (alto el fuego o acuerdos)']];
var SAID_CHANNEL = { 'Inflación': 'se espera o se publicó un dato de inflación de EE. UU.', 'Empleo': 'se espera o se publicó un dato de empleo de EE. UU.',
  'Política monetaria (Fed)': 'hay novedades sobre la Reserva Federal', 'Dólar': 'hay movimientos en el dólar', 'Rendimientos de bonos': 'hay movimientos en los bonos',
  'Bancos centrales y ETF': 'hay novedades sobre reservas o fondos de oro', 'Riesgo geopolítico': 'hay tensión geopolítica que puede afectar a los mercados',
  'Precio del oro': 'hay novedades sobre el precio del oro' };
var COVERED = { 'Precio del oro': ['gold_up', 'gold_down', 'fc_up', 'fc_down'], 'Política monetaria (Fed)': ['pm_up', 'pm_down', 'pm_hold'],
  'Inflación': ['infl_hot', 'infl_cool'], 'Dólar': ['usd_up', 'usd_down'], 'Rendimientos de bonos': ['yld_up', 'yld_down'],
  'Bancos centrales y ETF': ['cb_buy', 'cb_sell'], 'Empleo': ['job_strong', 'job_weak'], 'Riesgo geopolítico': ['geo_esc', 'geo_calm'] };
var NEWS_NOTE = 'Interpretación automática por reglas: indica una posibilidad, no una predicción ni una certeza.';

function whatHappened(title, source, ch, hit) {
  if (source === 'Reserva Federal') return 'La Reserva Federal publicó un comunicado oficial de política monetaria.';
  var parts = SAID.filter(function (x) { return hit[x[0]]; }).map(function (x) { return x[1]; });
  ch.forEach(function (c) { if (!(COVERED[c] || []).some(function (k) { return hit[k]; })) parts.push(SAID_CHANNEL[c]); });
  parts = parts.filter(function (p, i) { return parts.indexOf(p) === i; });
  if (!parts.length) return 'Según ' + source + ', hay una novedad relacionada con el oro.';
  return ('Según ' + source + ': ' + parts.join('; ')).replace(/\.+$/, '') + '.';
}
function newsChannels(t, tier, source) {
  var ch = [], gold = GOLD_RX.test(t);
  if (gold) ch.push('Precio del oro');
  if (FED_RX.test(t) || (source === 'Reserva Federal' && FED_MONETARY.test(t))) ch.push('Política monetaria (Fed)');
  if (INFL_RX.test(t)) ch.push('Inflación');
  if (YIELDS_RX.test(t)) ch.push('Rendimientos de bonos');
  if (USD_RX.test(t)) ch.push('Dólar');
  if (CB_GOLD_RX.test(t) && gold) ch.push('Bancos centrales y ETF');
  if (JOBS_RX.test(t)) ch.push('Empleo');
  if (GEO_RX.test(t)) ch.push('Riesgo geopolítico');
  return ch;
}
function newsRelevance(title, tier, source) {
  tier = tier || 'especializada'; source = source || '';
  if (EXCLUDE_RX.test(title || '')) return [0.0, [], 'tema no financiero (entretenimiento, deportes u otros)'];
  if (source === 'Reserva Federal' && !FED_MONETARY.test(title)) return [0.0, [], 'comunicado de la Fed sin relación con la política monetaria'];
  var ch = newsChannels(title, tier, source), score = pySum(ch.map(function (c) { return WEIGHT[c]; }));
  if (tier === 'oficial') score += 1.0;
  if (ch.indexOf('Riesgo geopolítico') >= 0 && ch.length === 1) score += MARKET_RX.test(title) ? 1.0 : 0.0;
  score = Math.min(pyRound(score, 1), 10.0);
  if (score < 2.0) return [score, ch, 'sin un canal claro hacia el precio del oro'];
  return [score, ch, ''];
}
function analyzeNews(title, source, tier, nSources) {
  nSources = nSources || 1;
  var rel = newsRelevance(title, tier, source), score = rel[0], ch = rel[1], hit = {};
  Object.keys(SIG).forEach(function (k) { hit[k] = SIG[k].test(title); });
  var votes = [];
  function vote(canal, up, down) {
    if (ch.indexOf(canal) >= 0) { if (hit[up] && !hit[down]) votes.push([canal, 'alcista']); else if (hit[down] && !hit[up]) votes.push([canal, 'bajista']); }
  }
  vote('Política monetaria (Fed)', 'pm_up', 'pm_down'); vote('Dólar', 'usd_down', 'usd_up'); vote('Rendimientos de bonos', 'yld_down', 'yld_up');
  vote('Bancos centrales y ETF', 'cb_buy', 'cb_sell'); vote('Empleo', 'job_weak', 'job_strong'); vote('Riesgo geopolítico', 'geo_esc', 'geo_calm');
  if (ch.indexOf('Inflación') >= 0) {
    if (hit.infl_cool && !hit.infl_hot) votes.push(['Inflación', 'alcista']); else if (hit.infl_hot && !hit.infl_cool) votes.push(['Inflación', 'bajista']);
  }
  var opinion = OPINION_RX.test(title) || hit.fc_up || hit.fc_down;
  if (hit.fc_up !== hit.fc_down) votes.push(['Precio del oro', hit.fc_up ? 'alcista' : 'bajista']);
  if (hit.cb_buy || hit.cb_sell) { hit.gold_up = false; hit.gold_down = false; }
  var priceMove = ch.indexOf('Precio del oro') >= 0 && (hit.gold_up || hit.gold_down) && !opinion;
  var dirs = {}; votes.forEach(function (v) { dirs[v[1]] = 1; });
  var dk = Object.keys(dirs), direction = dk.length > 1 ? 'incierta' : (dk.length ? dk[0] : 'neutral'), kind;
  if (source === 'Reserva Federal') kind = 'comunicado oficial';
  else if (opinion) kind = 'opinión o pronóstico de terceros';
  else if (priceMove) kind = 'movimiento de precio ya ocurrido';
  else kind = 'noticia nueva';
  var drivers = ch.filter(function (c) { return c !== 'Precio del oro'; }); if (!drivers.length) drivers = ch;
  var main = votes.length ? votes[0][0] : (drivers.length ? drivers[0] : 'Precio del oro');
  var magnitude = (hit.high_event && score >= 3) ? 'alta' : ((score >= 4 || votes.length) ? 'media' : 'baja');
  if (main === 'Riesgo geopolítico' && magnitude === 'alta' && !GOLD_RX.test(title)) magnitude = 'media';
  var horizon = HORIZON[main] || 'horas a días';
  if (kind === 'movimiento de precio ya ocurrido' && !votes.length) horizon = 'ya ocurrido';
  if (hit.fc_up !== hit.fc_down) horizon = 'semanas a meses';
  var c = (TIER_RANK[tier] || 1) + (nSources >= 2 ? 1 : 0);
  if (votes.length && direction !== 'incierta' && ['Política monetaria (Fed)', 'Dólar', 'Rendimientos de bonos'].indexOf(main) >= 0) c += 1;
  if (main === 'Riesgo geopolítico') c -= 1;
  if (kind === 'opinión o pronóstico de terceros') c -= 1;
  if (direction === 'incierta' || !votes.length) c -= 1;
  if (main === 'Inflación' && direction === 'bajista') c -= 1;
  var confidence = c >= 4 ? 'alta' : (c >= 2 ? 'media' : 'baja'), why;
  if (votes.length) {
    var ws = votes.map(function (v) { return WHY[v[0] + '|' + v[1]] || ''; });
    why = ws.filter(function (w, i) { return ws.indexOf(w) === i; }).join(' ');
    if (direction === 'incierta') why = 'Señales en direcciones opuestas: ' + why;
  } else why = WHY[main + '|neutral'] || WHY['Precio del oro|neutral'];
  if (kind === 'opinión o pronóstico de terceros') why = 'Es una opinión o pronóstico de terceros, no un hecho. ' + why;
  if (kind === 'movimiento de precio ya ocurrido' && votes.length) why = 'El movimiento de precio ya ocurrió; el factor mencionado podría seguir influyendo. ' + why;
  var state = tier === 'oficial' ? 'confirmado: comunicado oficial'
    : (nSources >= 2 ? 'informado por ' + nSources + ' medios' : 'informado por un solo medio (sin confirmar por otras fuentes)');
  return { relevancia: { nivel: score >= 4 ? 'alta' : 'media', puntaje: score, canales: ch }, direccion: direction, magnitud: magnitude,
    horizonte: horizon, confianza: confidence, tipo: kind, hecho: { texto: source + ' informa: «' + title + '»', estado: state },
    que_paso: whatHappened(title, source, ch, hit), interpretacion: why, aviso: NEWS_NOTE };
}
function _trusted(url) {
  var m = /^[a-z]+:\/\/(?:[^@\/]*@)?([^:\/?#]+)/i.exec(url || ''), host = m ? m[1].toLowerCase() : '';
  for (var i = 0; i < TRUSTED_DOMAINS.length; i++) {
    var d = TRUSTED_DOMAINS[i][0];
    if (host === d || host.slice(-(d.length + 1)) === '.' + d) return TRUSTED_DOMAINS[i][1];
  }
  return '';
}
function parseFeed(raw, name, tier, kind) {
  var items = parseRssItems(raw), kept = [], stats = { name: name, tier: tier, ok: true, read: 0, kept: 0, dropped: {} };
  items.forEach(function (it) {
    var title = _cleanText(it.title);
    if (!title) return;
    stats.read += 1;
    var source = name;
    if (kind === 'fed') source = 'Reserva Federal';
    else if (kind === 'gnews') {
      source = _trusted(it.has_source ? (it.source_url || '') : '');
      if (!source) { stats.dropped['medio no especializado'] = (stats.dropped['medio no especializado'] || 0) + 1; return; }
      title = title.replace(/\s[-–]\s[^-–]{2,60}$/u, '');
    } else if (kind === 'rss') {
      var author = _cleanText(it.author), short = name.split(' ·')[0];
      source = (author && name.toLowerCase().indexOf(author.toLowerCase()) < 0) ? author + ' vía ' + short : short;
    }
    var rel = newsRelevance(title, tier, source);
    if (rel[2]) { stats.dropped[rel[2]] = (stats.dropped[rel[2]] || 0) + 1; return; }
    var link = String(it.link || '').trim();
    kept.push({ title: Array.from(title).slice(0, 240).join(''), link: link.indexOf('https://') === 0 ? link : '', source: source, via: name,
                tier: tier, ts: parseNewsTs(it.pubDate), relevance: rel[0] });
  });
  stats.kept = kept.length;
  return [kept, stats];
}
/** fetchAll(urls) -> lista de textos o errores (en Apps Script se piden todas las fuentes en paralelo). */
function fetchGoldNews(fetchAll, now, maxAgeH, limit) {
  maxAgeH = maxAgeH || 48; limit = limit || 40; now = now || nowSec();
  var urls = NEWS_SOURCES.map(function (s) { return s[2]; }), bodies = fetchAll(urls), items = [], status = [];
  NEWS_SOURCES.forEach(function (s, i) {
    try {
      if (bodies[i] instanceof Error) throw bodies[i];
      var r = parseFeed(bodies[i], s[0], s[1], s[3]); items = items.concat(r[0]); status.push(r[1]);
    } catch (e) { status.push({ name: s[0], tier: s[1], ok: false, read: 0, kept: 0, error: e.name || 'Error' }); }
  });
  items = items.filter(function (n) { return n.ts && now - n.ts <= (n.tier === 'oficial' ? 72 : maxAgeH) * 3600; });
  var out = clusterNews(items).map(function (c) {
    var bestTier = c.sources.indexOf('Reserva Federal') >= 0 ? 'oficial' : c.tier;
    var uniq = {}; c.sources.forEach(function (s) { uniq[s] = 1; });
    var a = analyzeNews(c.title, c.source, bestTier, Object.keys(uniq).length);
    Object.keys(a).forEach(function (k) { c[k] = a[k]; });
    c.tier = bestTier; c.tags = a.relevancia.canales;
    c.impact = (a.relevancia.nivel === 'alta' && a.magnitud === 'alta') ? 'alto' : (a.magnitud !== 'baja' ? 'medio' : 'bajo');
    c.tone = { alcista: 1, bajista: -1 }[a.direccion] || 0;
    return c;
  });
  out.sort(function (x, y) { var ax = x.relevancia.nivel === 'alta' ? 1 : 0, ay = y.relevancia.nivel === 'alta' ? 1 : 0; return (ay - ax) || (y.ts - x.ts); });
  return [out.slice(0, limit), status];
}
function newsTone(news) {
  var w = { baja: 0.5, media: 1.0, alta: 1.5 }, num = 0.0, den = 0.0;
  news.slice(0, 30).forEach(function (n) {
    if (n.direccion === 'alcista' || n.direccion === 'bajista') { var k = w[n.confianza] || 0.5; num += k * (n.direccion === 'alcista' ? 1 : -1); den += k; }
  });
  return den ? pyRound(num / den, 2) : 0.0;
}

// ---------------------------------------------------------------- fundamentales (fundamentals.py)
var FRED_SERIES = [['DTWEXBGS', 'Dólar (índice amplio)', 0.35, -1, 1.0], ['DFII10', 'Tasa real EE. UU. 10 años (%)', 0.35, -1, 0.15],
  ['DGS2', 'Tasa nominal EE. UU. 2 años (%)', 0.15, -1, 0.20], ['T10YIE', 'Inflación implícita 10 años (%)', 0.15, 1, 0.10]];
var CALENDAR_URL = 'https://nfs.faireconomy.media/ff_calendar_thisweek.json';
function FundamentalSnapshot(o) {
  var d = { updated: 0, macro_available: false, macro: [], bias: null, bias_text: 'Sin datos macro (configura FRED_API_KEY)', news: [],
            news_tone: 0.0, news_sources: [], news_ok: false, events: [], calendar_ok: false, errors: [] };
  if (o) Object.keys(o).forEach(function (k) { d[k] = o[k]; });
  return d;
}
function fundBlackout(f, now, minutes, style) { return calendarBlackout(f.events, now, style || 'intraday'); }
function fundToDict(f, now, minutes) {
  var d = Object.assign({}, f);
  if (now !== undefined && now !== null) {
    var b = fundBlackout(f, now, minutes), s = fundBlackout(f, now, minutes, 'swing');
    d.blackout = b[0]; d.blackout_reason = b[1]; d.blackout_swing = s[0]; d.blackout_swing_reason = s[1];
  }
  return d;
}
function parseFred(payload) {
  var obs = (payload && payload.observations) || [], out = [];
  obs.forEach(function (o) { var v = Number(o.value); if (o.date !== undefined && o.value !== '.' && String(o.value).trim() !== '' && isFinite(v)) out.push([o.date, v]); });
  return out.sort(function (a, b) { return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] - b[1]; });
}
function macroBias(series, lookback) {
  lookback = lookback || 20;
  var items = [], score = 0.0, wsum = 0.0;
  FRED_SERIES.forEach(function (s) {
    var obs = series[s[0]] || [];
    if (obs.length <= lookback) return;
    var last = obs[obs.length - 1][1], prev = obs[obs.length - 1 - lookback][1], chg = last - prev;
    var comp = Math.max(-1.0, Math.min(1.0, chg / (2 * s[4]))) * s[3];
    score += s[2] * comp; wsum += s[2];
    var eff = comp > 0.15 ? 'favorable' : (comp < -0.15 ? 'desfavorable' : 'neutral');
    items.push({ id: s[0], name: s[1], value: pyRound(last, 3), change: pyRound(chg, 3), date: obs[obs.length - 1][0], effect: eff,
                 text: s[1] + ' ' + (chg > 0 ? 'sube' : 'baja') + ' ' + pyFmt(Math.abs(chg), '.2f') + ' en ' + lookback + ' observaciones → ' + eff + ' para el oro' });
  });
  if (wsum < 0.5) return [null, items, 'Datos macro insuficientes'];
  var b = pyRound(score / wsum, 2), label = b > 0.2 ? 'favorable al oro' : (b < -0.2 ? 'desfavorable al oro' : 'neutral');
  return [b, items, 'Sesgo macro ' + label + ' (' + pyFmt(b, '+.2f') + '). Variables lentas: orientan, no disparan operaciones.'];
}
function parseTs(s) {
  s = String(s).trim();
  if (/^\d+(\.\d+)?$/.test(s)) { var v = Number(s); return Math.trunc(v > 1e11 ? v / 1000 : v); }
  s = s.replace('T', ' ').replace('Z', '');
  var m = /^(\d{4})[-.](\d{2})[-.](\d{2})(?: (\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(s);
  if (m) return utcTs(+m[1], +m[2], +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  m = /^(\d{2})\.(\d{2})\.(\d{4}) (\d{2}):(\d{2}):(\d{2})/.exec(s);
  if (m) return utcTs(+m[3], +m[2], +m[1], +m[4], +m[5], +m[6]);
  throw new Error('fecha no reconocida: ' + s);
}
function parseCalendar(payload) {
  var out = [];
  (Array.isArray(payload) ? payload : []).forEach(function (e) {
    var ts;
    try {
      ts = parseTs(e.date.slice(0, 19));
      var off = e.date.slice(19);
      if (off && (off[0] === '+' || off[0] === '-')) { var hm = off.slice(1).split(':'); ts -= (off[0] === '+' ? 1 : -1) * (Number(hm[0]) * 3600 + Number(hm[1]) * 60); }
    } catch (err) { return; }
    out.push({ ts: ts, title: String(e.title === undefined ? '' : e.title).slice(0, 120), country: e.country || '', impact: e.impact || '',
               forecast: e.forecast || '', previous: e.previous || '' });
  });
  return out.sort(function (a, b) { return a.ts - b.ts; });
}

// ---------------------------------------------------------------- precios (data.py)
var TD_INTERVAL = { M5: '5min', M15: '15min', H1: '1h', H4: '4h', D1: '1day' }, FUTURE_TOLERANCE = 300;
/** Twelve Data → velas REALES con origen verificable (SHA-256 de la respuesta, sin la clave). */
function parseTwelveData(payload, fetchedAt, symbol, interval, sha256hex) {
  symbol = symbol || 'XAU/USD';
  if (!payload || typeof payload !== 'object' || payload.status === 'error')
    throw FetchError('Twelve Data ' + ((payload && payload.code) || '') + ': ' + (payload && typeof payload === 'object' ? payload.message : 'respuesta inválida'));
  var meta = payload.meta || {};
  if (meta.symbol && meta.symbol !== symbol) throw FetchError('Símbolo inesperado en la respuesta: ' + meta.symbol);
  if (interval && meta.interval && meta.interval !== interval) throw FetchError('Intervalo inesperado en la respuesta: ' + meta.interval);
  var src = 'real|twelvedata|' + symbol + ' ' + (interval || meta.interval || '?') + ' sha256:' + String(sha256hex).slice(0, 16), out = [], seen = {};
  (payload.values || []).forEach(function (v) {
    var c = Candle(parseTs(v.datetime), Number(v.open), Number(v.high), Number(v.low), Number(v.close), Number(v.volume || 0), src, Math.trunc(fetchedAt));
    [c.o, c.h, c.l, c.c].forEach(function (x) { if (!isFinite(x)) throw FetchError('Precio no numérico en la respuesta'); });
    if (c.ts > fetchedAt + FUTURE_TOLERANCE) throw FetchError('Vela con fecha futura: respuesta descartada');
    seen[c.ts] = (seen[c.ts] || 0) + 1;
    out.push(c);
  });
  out.sort(function (a, b) { return a.ts - b.ts; });
  if (Object.keys(seen).length !== out.length) throw FetchError('Velas duplicadas en la respuesta');
  return out;
}
function checkQuality(candles, tf, now, lookback, maxMissing, staleBars, spikeMult) {
  lookback = lookback || 60; maxMissing = maxMissing === undefined ? 2 : maxMissing; staleBars = staleBars || 3; spikeMult = spikeMult || 8.0;
  if (!candles.length) return [tf + ': sin datos'];
  var issues = [];
  try { checkUniform(candles); } catch (e) { issues.push(tf + ': ' + e.message); }
  var step = TF_SECONDS[tf], recent = candles.slice(-lookback), dm = function (ts) { return strftimeUTC('%d/%m %H:%M', ts); };
  if (now !== undefined && now !== null && recent[recent.length - 1].ts > now + FUTURE_TOLERANCE) issues.push(tf + ': vela con fecha futura');
  for (var i = 0; i < recent.length; i++) {
    var c = recent[i];
    if (Math.min(c.o, c.h, c.l, c.c) <= 0 || c.h < Math.max(c.o, c.c) - 1e-9 || c.l > Math.min(c.o, c.c) + 1e-9) { issues.push(tf + ': vela inconsistente (' + dm(c.ts) + ')'); break; }
  }
  if (step <= 3600)
    for (var j = 0; j + 1 < recent.length; j++) {
      var a = recent[j], b = recent[j + 1];
      if (floordiv(b.ts - a.ts, step) - 1 > maxMissing && !isExpectedGap(a.ts, b.ts, step)) { issues.push(tf + ': faltan velas antes de ' + dm(b.ts)); break; }
    }
  var ranges = recent.map(function (x) { return x.h - x.l; }).sort(function (x, y) { return x - y; }), med = ranges.length ? ranges[floordiv(ranges.length, 2)] : 0;
  if (med > 0 && recent.length > 1) {
    var jump = Math.abs(recent[recent.length - 1].c - recent[recent.length - 2].c);
    if (jump > spikeMult * med) issues.push(tf + ': salto anormal de precio (' + pyFmt(jump, '.2f') + ' vs rango típico ' + pyFmt(med, '.2f') + ')');
  }
  if (now !== undefined && now !== null && marketOpen(now) && step <= 3600) {
    var openSlots = 0, t = candles[candles.length - 1].ts + step;
    while (t + step <= now && openSlots <= staleBars) { openSlots += marketOpen(t) ? 1 : 0; t += step; }
    if (openSlots > staleBars) issues.push(tf + ': datos desactualizados (última vela ' + dm(candles[candles.length - 1].ts) + ' UTC)');
  }
  return issues;
}
/** Presupuesto de créditos de Twelve Data por día UTC y por minuto (no puede superar el plan gratuito). */
function CreditMeter(state, dailyBudget, perMinute, clock) {
  this.daily_budget = dailyBudget || 700; this.per_minute = perMinute || 7; this.clock = clock || nowSec;
  state = state || {}; this.day = state.day || ''; this.used_today = state.used || 0; this.recent = state.recent || [];
}
CreditMeter.prototype._today = function () { return strftimeUTC('%Y-%m-%d', this.clock()); };
CreditMeter.prototype.acquire = function (n) {
  n = n || 1;
  if (this._today() !== this.day) { this.day = this._today(); this.used_today = 0; }
  if (this.used_today + n > this.daily_budget)
    throw FetchError('Presupuesto diario de créditos agotado (' + this.used_today + '/' + this.daily_budget + '); se reanuda a medianoche UTC');
  var now = this.clock();
  this.recent = this.recent.filter(function (t) { return now - t < 60; });
  if (this.recent.length + n > this.per_minute) throw FetchError('Límite por minuto de Twelve Data: se reintenta en el próximo ciclo');
  for (var i = 0; i < n; i++) this.recent.push(now);
  this.used_today += n;
};
CreditMeter.prototype.state = function () { return { day: this.day, used: this.used_today, budget: this.daily_budget, recent: this.recent }; };
CreditMeter.prototype.status = function () {
  var today = this._today(), used = today === this.day ? this.used_today : 0;
  return { day: today, used: used, budget: this.daily_budget, remaining: Math.max(this.daily_budget - used, 0), per_minute: this.per_minute };
};
