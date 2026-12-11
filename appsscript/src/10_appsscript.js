/* 10_appsscript.js — Infraestructura en Google Apps Script (gratis, sin tarjeta).
 *
 * Funciones para ejecutar a mano desde el editor (menú de funciones → Ejecutar):
 *   medirRendimiento()      Prueba el entorno y mide tiempos con datos de prueba. NO usa créditos ni claves.
 *   verificarConfiguracion() Comprueba las propiedades (sin mostrarlas). NO usa créditos.
 *   activar() / desactivar() Crea o borra el disparador cada 5 minutos y la vigilancia horaria.
 *   estado()                Resumen del último ciclo.
 *   detenerEntradas() / reanudarEntradas() / reiniciarCortacircuitos()
 *   probarTelegram()        Envía un mensaje de prueba.
 *   validarEstrategias()    Descarga historial y valida (USA CRÉDITOS: exige la propiedad AUTORIZO_VALIDACION=AUTORIZO).
 *
 * Claves: SOLO en Configuración del proyecto → Propiedades del script (nunca en el código):
 *   TWELVEDATA_API_KEY, TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, FRED_API_KEY (opcional).
 * Seguridad: sólo simulación; red limitada a hosts de datos; los registros nunca muestran claves.
 */
var GAS_ALLOWED_HOSTS = ['api.twelvedata.com', 'api.stlouisfed.org', 'www.federalreserve.gov', 'news.google.com', 'nfs.faireconomy.media',
  'api.telegram.org', 'www.fxstreet.com', 'www.investing.com', 'www.googleapis.com'];
var STATE_NAME = 'gold-intelligence-estado.json.gz', HIST_NAME = 'gold-intelligence-historial.json.gz';
var UA = 'GOLD-INTELLIGENCE/' + GI_VERSION + ' (simulación; Google Apps Script)';
var ALERT_EVERY_SEC = 3600, STALE_ALERT_SEC = 20 * 60;

// ---------------------------------------------------------------- utilidades
function props_() { return PropertiesService.getScriptProperties(); }
function secretsOf_() { var p = props_().getProperties(); return ['TWELVEDATA_API_KEY', 'TELEGRAM_BOT_TOKEN', 'FRED_API_KEY'].map(function (k) { return p[k]; }).filter(function (x) { return x && x.length >= 6; }); }
function redact_(text) {
  var s = String(text === undefined ? '' : text);
  secretsOf_().forEach(function (k) { s = s.split(k).join('***'); });
  return s.replace(/(apikey|api_key|token|key)=[^&\s"]+/gi, '$1=***').replace(/bot\d+:[A-Za-z0-9_-]+/g, 'bot***');
}
function log_(msg) { console.log(redact_(msg)); }
function hostOf_(url) { var m = /^https:\/\/([^\/?#:]+)/.exec(url); return m ? m[1].toLowerCase() : ''; }
/** Única puerta de salida a internet: sólo HTTPS y sólo hosts de datos. */
function http_(url, opts) {
  var host = hostOf_(url);
  if (!host || GAS_ALLOWED_HOSTS.indexOf(host) < 0) throw FetchError('Host no permitido: ' + (host || url.slice(0, 30)));
  opts = Object.assign({ muteHttpExceptions: true, followRedirects: true }, opts || {});
  opts.headers = Object.assign({ 'User-Agent': UA }, opts.headers || {});
  try { return UrlFetchApp.fetch(url, opts); } catch (e) { throw FetchError(host + ': ' + redact_(e.message).slice(0, 160)); }
}
function getJson_(url) {
  var r = http_(url), code = r.getResponseCode(), text = r.getContentText();
  if (code !== 200) throw FetchError('HTTP ' + code + ' en ' + hostOf_(url) + ': ' + redact_(text).slice(0, 200));
  try { return JSON.parse(text); } catch (e) { throw FetchError('JSON inválido de ' + hostOf_(url)); }
}
function query_(params) { return Object.keys(params).map(function (k) { return encodeURIComponent(k) + '=' + encodeURIComponent(params[k]); }).join('&'); }

// ---------------------------------------------------------------- configuración
function config_() {
  var p = props_().getProperties();
  // Cuenta compatible con broker: 0,1 oz (lote 0,001). Existen contratos micro de 0,1 oz (p. ej. CMC Markets) y de
  // 0,01 oz (Capital.com, cuentas cent); con 1 oz el riesgo de USD 2,50 no alcanza para casi ningún stop.
  // El riesgo por operación NO cambia (0,25%). Se puede ajustar con la propiedad MIN_LOT.
  if (!p.MIN_LOT) p.MIN_LOT = '0.001';
  return settingsFromEnv(p);
}
function requireKeys_(s) {
  if (!s.twelvedata_api_key) throw new Error('Falta TWELVEDATA_API_KEY en Propiedades del script.');
}

// ---------------------------------------------------------------- almacenamiento en Google Drive (sólo archivos creados por el script)
function driveToken_() { return ScriptApp.getOAuthToken(); }
function driveFind_(name) {
  var id = props_().getProperty('DRIVE_ID_' + name);
  if (id) {
    var r = http_('https://www.googleapis.com/drive/v3/files/' + id + '?fields=id,trashed', { headers: { Authorization: 'Bearer ' + driveToken_() } });
    if (r.getResponseCode() === 200 && !JSON.parse(r.getContentText()).trashed) return id;
  }
  return null;
}
function driveErr_(what, name, r) {
  var code = r.getResponseCode(), reason = '', msg = '';
  try { var e = JSON.parse(r.getContentText()).error || {}; reason = (e.errors && e.errors[0] && e.errors[0].reason) || e.status || ''; msg = e.message || ''; } catch (x) {}
  var hint = '';
  if (/accessNotConfigured|SERVICE_DISABLED|has not been used|is disabled/i.test(reason + ' ' + msg))
    hint = ' → La API de Drive está apagada en el proyecto. Solución: en el editor, Servicios (+) → Drive API → Agregar, y volvé a ejecutar.';
  else if (/insufficient|scope|PERMISSION_DENIED/i.test(reason + ' ' + msg))
    hint = ' → Falta el permiso de archivos de Drive. Ejecutá de nuevo desde el editor y marcá todas las casillas al autorizar.';
  return new Error('Drive: no se pudo ' + what + ' ' + name + ' (HTTP ' + code + (reason ? ', ' + reason : '') + ')' + hint +
    (msg && !hint ? ' Detalle: ' + redact_(msg).slice(0, 160) : ''));
}
function driveWrite_(name, text) {
  var gz = Utilities.gzip(Utilities.newBlob(text, 'application/json'), name).getBytes(), id = driveFind_(name), auth = { Authorization: 'Bearer ' + driveToken_() };
  if (!id) {
    var c = http_('https://www.googleapis.com/drive/v3/files', { method: 'post', contentType: 'application/json', headers: auth,
      payload: JSON.stringify({ name: name, mimeType: 'application/gzip', description: 'GOLD INTELLIGENCE (simulación). No editar.' }) });
    if (c.getResponseCode() !== 200) throw driveErr_('crear', name, c);
    id = JSON.parse(c.getContentText()).id;
    props_().setProperty('DRIVE_ID_' + name, id);
  }
  var u = http_('https://www.googleapis.com/upload/drive/v3/files/' + id + '?uploadType=media', { method: 'patch', contentType: 'application/gzip', headers: auth, payload: gz });
  if (u.getResponseCode() !== 200) throw driveErr_('guardar', name, u);
  return gz.length;
}
function driveRead_(name) {
  var id = driveFind_(name);
  if (!id) return null;
  var r = http_('https://www.googleapis.com/drive/v3/files/' + id + '?alt=media', { headers: { Authorization: 'Bearer ' + driveToken_() } });
  if (r.getResponseCode() !== 200) throw driveErr_('leer', name, r);
  return Utilities.ungzip(r.getBlob().setContentType('application/x-gzip')).getDataAsString();
}
function loadStore_() { var t = driveRead_(STATE_NAME); return new Store(t ? JSON.parse(t) : null, 'real'); }
function saveStore_(store) { return driveWrite_(STATE_NAME, JSON.stringify(store.toData())); }

// ---------------------------------------------------------------- Twelve Data (precios reales, con presupuesto de créditos)
function TwelveDataGAS(settings, store) {
  this.key = settings.twelvedata_api_key; this.store = store; this.symbol = 'XAU/USD';
  this.meter = new CreditMeter(store.get('td_credits'), settings.td_daily_budget, settings.td_per_minute);
}
TwelveDataGAS.prototype.candles = function (tf, outputsize, endDate) {
  var params = { symbol: this.symbol, interval: TD_INTERVAL[tf], outputsize: Math.min(outputsize || 500, 5000), timezone: 'UTC', order: 'ASC' };
  if (endDate) params.end_date = endDate;
  this.meter.acquire(1);
  this.store.put('td_credits', this.meter.state());
  var fetchedAt = nowSec(), entry = { ts: fetchedAt, provider: 'twelvedata', endpoint: '/time_series', params: Object.assign({}, params, { apikey: '***' }), attempt: 1 };
  var r = http_('https://api.twelvedata.com/time_series?' + query_(Object.assign({}, params, { apikey: this.key })));
  var text = r.getContentText(), payload;
  try { payload = JSON.parse(text); } catch (e) { entry.status = 'error_red'; entry.detail = 'HTTP ' + r.getResponseCode(); this.store.add_fetch_log(entry); throw FetchError('Twelve Data: respuesta no válida (HTTP ' + r.getResponseCode() + ')'); }
  if (payload && payload.status === 'error') {
    entry.status = 'error_api_' + payload.code; entry.detail = redact_(payload.message).slice(0, 300); this.store.add_fetch_log(entry);
    throw FetchError('Twelve Data ' + payload.code + ': ' + redact_(payload.message));
  }
  var sha = sha256Hex(text), vals = payload.values || [];
  entry.sha256 = sha; entry.status = 'ok'; entry.count = vals.length;
  if (vals.length) { entry.first = vals[0].datetime; entry.last = vals[vals.length - 1].datetime; }
  this.store.add_fetch_log(entry);
  return parseTwelveData(payload, fetchedAt, this.symbol, TD_INTERVAL[tf], sha);
};

// ---------------------------------------------------------------- fundamentales (FRED opcional, noticias especializadas, calendario)
function fetchAllText_(urls) {
  urls.forEach(function (u) { if (GAS_ALLOWED_HOSTS.indexOf(hostOf_(u)) < 0) throw FetchError('Host no permitido'); });
  var reqs = urls.map(function (u) { return { url: u, muteHttpExceptions: true, followRedirects: true, headers: { 'User-Agent': UA, Accept: 'application/rss+xml, application/xml, text/xml, */*' } }; });
  var res;
  try { res = UrlFetchApp.fetchAll(reqs); } catch (e) { return urls.map(function () { return FetchError(redact_(e.message)); }); }
  return res.map(function (r, i) { return r.getResponseCode() === 200 ? r.getContentText() : FetchError('HTTP ' + r.getResponseCode() + ' en ' + hostOf_(urls[i])); });
}
function refreshFundamentals_(fredKey) {
  var snap = FundamentalSnapshot({ updated: nowSec() });
  if (fredKey) {
    try {
      var series = {};
      FRED_SERIES.forEach(function (s) {
        series[s[0]] = parseFred(getJson_('https://api.stlouisfed.org/fred/series/observations?' + query_({ series_id: s[0], api_key: fredKey, file_type: 'json', sort_order: 'desc', limit: 90 })));
      });
      var mb = macroBias(series); snap.bias = mb[0]; snap.macro = mb[1]; snap.bias_text = mb[2]; snap.macro_available = mb[0] !== null;
    } catch (e) { snap.errors.push('FRED: ' + redact_(e.message)); snap.bias_text = 'FRED no disponible'; }
  }
  try {
    var gn = fetchGoldNews(fetchAllText_, nowSec());
    snap.news = gn[0]; snap.news_sources = gn[1];
    snap.news_ok = gn[1].some(function (s) { return s.ok; }); snap.news_tone = newsTone(snap.news);
  } catch (e2) { snap.errors.push('Noticias: ' + redact_(e2.message)); }
  try {
    snap.events = parseCalendar(getJson_(CALENDAR_URL)).filter(function (e) { return (e.country === 'USD' || e.country === 'All') && (e.impact === 'High' || e.impact === 'Medium'); });
    snap.calendar_ok = true;
  } catch (e3) { snap.errors.push('Calendario: ' + redact_(e3.message)); }
  return snap;
}

// ---------------------------------------------------------------- Telegram (sólo mensajes salientes al chat del usuario)
function telegram_(s) {
  var enabled = !!(s.telegram_bot_token && s.telegram_chat_id);
  return { enabled: enabled, send: function (text) {
    if (!enabled) return false;
    var ok = true;
    splitMessage(text).forEach(function (part) {
      try {
        var r = http_('https://api.telegram.org/bot' + s.telegram_bot_token + '/sendMessage', { method: 'post', contentType: 'application/json',
          payload: JSON.stringify({ chat_id: s.telegram_chat_id, text: part, disable_web_page_preview: true }) });
        ok = ok && r.getResponseCode() === 200 && JSON.parse(r.getContentText()).ok === true;
      } catch (e) { ok = false; }
    });
    return ok;
  } };
}
function alertOnce_(key, text) {
  var p = props_(), last = Number(p.getProperty('ALERTA_' + key) || 0), now = nowSec();
  if (now - last < ALERT_EVERY_SEC) return false;
  p.setProperty('ALERTA_' + key, String(now));
  try { return telegram_(config_()).send(text); } catch (e) { return false; }
}

// ---------------------------------------------------------------- ciclo (disparador cada 5 minutos)
function ciclo() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(3000)) { log_('Otro ciclo sigue en curso: se omite este (sin ejecuciones duplicadas).'); return 'omitido'; }
  var p = props_(), now = nowSec(), t0 = Date.now();
  try {
    var last = Number(p.getProperty('ULTIMO_CICLO_OK') || 0);
    if (!marketOpen(now) && now - last < 3300) return 'mercado cerrado';     // con el mercado cerrado: un ciclo por hora
    var s = config_(); requireKeys_(s);
    var store = loadStore_(), provider = new TwelveDataGAS(s, store);
    var res = runCycleOnce(s, store, provider, telegram_(s), nowSec, function (k) { return refreshFundamentals_(k); }, { release: GI_RELEASE, experiments: true });
    store.put('td_credits', provider.meter.state());
    var bytes = saveStore_(store);
    p.setProperty('ULTIMO_CICLO_OK', String(now));
    p.setProperty('ULTIMO_CICLO_INFO', JSON.stringify({ ts: now, ms: Date.now() - t0, kb: Math.round(bytes / 1024), estado: (res.snapshot.status || {}).state,
      avisos: res.messages.length, enviados: res.sent, creditos: provider.meter.status().used }));
    if (Number(p.getProperty('FALLOS_SEGUIDOS') || 0) > 0) {
      telegram_(s).send('✅ GOLD INTELLIGENCE se recuperó: el ciclo volvió a completarse con normalidad.');
      p.deleteProperty('FALLOS_SEGUIDOS');
    }
    log_('Ciclo OK · ' + (res.snapshot.status || {}).state + ' · ' + (Date.now() - t0) + ' ms · avisos ' + res.messages.length);
    return 'ok';
  } catch (e) {
    var n = Number(p.getProperty('FALLOS_SEGUIDOS') || 0) + 1;
    p.setProperty('FALLOS_SEGUIDOS', String(n));
    log_('Ciclo fallido (' + n + ' seguidos): ' + e.message);
    // El estado NO se guarda si el ciclo falló: el próximo disparador reintenta desde el último estado bueno.
    alertOnce_('FALLA', '⚠️ GOLD INTELLIGENCE: ciclo fallido (' + n + ' seguidos). Motivo: ' + redact_(e.message).slice(0, 300) +
      '\nSe reintenta solo cada 5 minutos. No se abren operaciones simuladas mientras tanto.');
    return 'error';
  } finally { lock.releaseLock(); }
}

/** Vigilancia horaria: recrea el disparador si desapareció y avisa si los ciclos se detuvieron. */
function vigilar() {
  var p = props_(), now = nowSec();
  if (p.getProperty('ACTIVO') !== 'SI') return 'inactivo';
  var has = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'ciclo'; });
  if (!has) { ScriptApp.newTrigger('ciclo').timeBased().everyMinutes(5).create(); alertOnce_('DISPARADOR', '🔧 GOLD INTELLIGENCE: el disparador cada 5 minutos había desaparecido y se volvió a crear.'); }
  var last = Number(p.getProperty('ULTIMO_CICLO_OK') || 0);
  if (marketOpen(now) && marketOpen(now - STALE_ALERT_SEC) && now - last > STALE_ALERT_SEC)
    alertOnce_('SIN_CICLOS', '⚠️ GOLD INTELLIGENCE: con el mercado abierto pasaron ' + Math.round((now - last) / 60) + ' minutos sin un ciclo exitoso. Revisá Apps Script → Ejecuciones.');
  return 'ok';
}

// ---------------------------------------------------------------- funciones para ejecutar a mano
function activar() {
  verificarConfiguracion();
  desactivar(true);
  ScriptApp.newTrigger('ciclo').timeBased().everyMinutes(5).create();
  ScriptApp.newTrigger('vigilar').timeBased().everyHours(1).create();
  props_().setProperty('ACTIVO', 'SI');
  log_('GOLD INTELLIGENCE activo: un ciclo cada 5 minutos (1 por hora con el mercado cerrado) y vigilancia horaria. Sólo simulación.');
  return 'activo';
}
function desactivar(silencioso) {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (['ciclo', 'vigilar', 'continuarValidacion_'].indexOf(t.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(t); });
  props_().setProperty('ACTIVO', 'NO');
  if (silencioso !== true) log_('GOLD INTELLIGENCE detenido. El estado queda guardado en Drive.');
  return 'detenido';
}
function verificarConfiguracion() {
  var s = config_(), out = [];
  out.push('Twelve Data: ' + (s.twelvedata_api_key ? 'clave presente (' + s.twelvedata_api_key.length + ' caracteres)' : 'FALTA'));
  out.push('Telegram: ' + (s.telegram_bot_token && s.telegram_chat_id ? 'token y chat presentes' : 'no configurado (opcional, recomendado)'));
  out.push('FRED: ' + (s.fred_api_key ? 'clave presente' : 'no configurado (opcional)'));
  out.push('Capital inicial: USD ' + s.limits.initial_capital + ' · riesgo por operación ' + s.limits.risk_per_trade_pct + '% · sólo simulación');
  log_(out.join('\n'));
  requireKeys_(s);
  return out.join('\n');
}
function estado() {
  var info = props_().getProperty('ULTIMO_CICLO_INFO');
  var trig = ScriptApp.getProjectTriggers().map(function (t) { return t.getHandlerFunction(); });
  var msg = 'Activo: ' + (props_().getProperty('ACTIVO') || 'NO') + ' · disparadores: ' + (trig.join(', ') || 'ninguno') + '\nÚltimo ciclo: ' + (info || 'todavía no hubo');
  log_(msg);
  return msg;
}
function withStore_(fn) {
  var lock = LockService.getScriptLock(); lock.waitLock(30000);
  try { var st = loadStore_(), r = fn(st); saveStore_(st); return r; } finally { lock.releaseLock(); }
}
function detenerEntradas() { withStore_(function (st) { st.put('kill_switch', true); }); log_('Interruptor manual ACTIVADO: no se abren nuevas operaciones simuladas.'); return 'detenido'; }
function reanudarEntradas() { withStore_(function (st) { st.put('kill_switch', false); }); log_('Interruptor manual desactivado.'); return 'reanudado'; }
function reiniciarCortacircuitos() {
  withStore_(function (st) {
    ['sim_broker', 'sim_fraccional'].forEach(function (k) { var d = st.get(k); if (d) { d.account.breaker = false; d.account.breaker_reason = ''; st.put(k, d); } });
  });
  log_('Cortacircuitos reiniciado tras revisión humana.');
  return 'ok';
}
function probarTelegram() {
  var ok = telegram_(config_()).send('✅ Prueba de GOLD INTELLIGENCE en Google Apps Script. Sólo simulación, sin dinero real.');
  log_(ok ? 'Mensaje de prueba enviado.' : 'No se pudo enviar: revisá TELEGRAM_BOT_TOKEN y TELEGRAM_CHAT_ID.');
  return ok;
}

// ---------------------------------------------------------------- panel (aplicación web privada)
function doGet() {
  return HtmlService.createHtmlOutputFromFile('Panel').setTitle('GOLD INTELLIGENCE · panel (simulación)')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}
function panelData() {
  var me = Session.getEffectiveUser().getEmail(), who = Session.getActiveUser().getEmail();
  if (!who || who !== me) throw new Error('Acceso denegado: el panel sólo puede abrirlo la cuenta dueña del proyecto.');
  var st = loadStore_(), snap = st.get('snapshot') || { status: { state: 'DETENIDO', reason: 'Todavía no hubo ciclos' } };
  snap.kill_switch = !!st.get('kill_switch', false);
  snap.infra = { plataforma: 'Google Apps Script', ultimo_ciclo: JSON.parse(props_().getProperty('ULTIMO_CICLO_INFO') || 'null'), activo: props_().getProperty('ACTIVO') === 'SI' };
  return JSON.stringify(snap);
}

// ---------------------------------------------------------------- validación de estrategias (USA CRÉDITOS: requiere autorización)
function validarEstrategias() {
  var p = props_();
  if (p.getProperty('AUTORIZO_VALIDACION') !== 'AUTORIZO')
    throw new Error('La validación consume créditos de Twelve Data (≈ 1 por cada 5000 velas). Para autorizarla, creá la propiedad AUTORIZO_VALIDACION con el valor AUTORIZO.');
  var months = Math.min(Math.max(Number(p.getProperty('VALIDACION_MESES') || 24), 3), 36);
  driveWrite_(HIST_NAME, JSON.stringify({ months: months, target: nowSec() - months * 30 * 86400, end: null, prev_first: null, candles: null, done: false }));
  log_('Validación iniciada: se descargan ' + months + ' meses de velas M5 en tandas de hasta 7 por minuto.');
  return continuarValidacion_();
}
function continuarValidacion_() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'continuarValidacion_') ScriptApp.deleteTrigger(t); });
  var lock = LockService.getScriptLock(); lock.waitLock(60000);
  try {
    var s = config_(); requireKeys_(s);
    if (props_().getProperty('AUTORIZO_VALIDACION') !== 'AUTORIZO') throw new Error('Validación sin autorización vigente.');
    var h = JSON.parse(driveRead_(HIST_NAME)), st = loadStore_(), td = new TwelveDataGAS(s, st);
    var all = {}; (h.candles ? Store.unpackCandles(h.candles) : []).forEach(function (c) { all[c.ts] = c; });
    for (var k = 0; k < 7 && !h.done; k++) {
      var chunk = td.candles('M5', 5000, h.end);
      if (!chunk.length) { h.done = true; break; }
      var first = chunk[0].ts;
      if (h.end && chunk[chunk.length - 1].ts > parseTs(h.end)) throw new Error('La paginación devolvió velas posteriores a end_date');
      if (h.prev_first !== null && first >= h.prev_first) throw new Error('La paginación no avanza hacia el pasado');
      chunk.forEach(function (c) { all[c.ts] = c; });
      if (first <= h.target || chunk.length < 100) { h.done = true; break; }
      h.prev_first = first; h.end = strftimeUTC('%Y-%m-%d %H:%M:%S', first - 1);
    }
    var candles = Object.keys(all).map(Number).sort(function (a, b) { return a - b; }).map(function (t) { return all[t]; });
    h.candles = Store.packCandles(candles);
    st.put('td_credits', td.meter.state()); saveStore_(st);
    driveWrite_(HIST_NAME, JSON.stringify(h));
    log_('Historial: ' + candles.length + ' velas M5' + (h.done ? ' (completo)' : ' (sigue en 1 minuto)'));
    if (!h.done) { ScriptApp.newTrigger('continuarValidacion_').timeBased().after(65 * 1000).create(); return 'descargando'; }
    var r = runValidation_(s, candles);
    var st2 = loadStore_(); st2.put('validation', r); saveStore_(st2);   // ya tenemos el bloqueo: se guarda directo
    props_().deleteProperty('AUTORIZO_VALIDACION');
    var txt = '🧪 Validación terminada (' + candles.length + ' velas M5, ' + strftimeUTC('%Y-%m-%d', candles[0].ts) + ' → ' + strftimeUTC('%Y-%m-%d', candles[candles.length - 1].ts) + ')\n' +
      r.reports.map(function (x) { return (x.passed ? '✅ ' : '❌ ') + x.key + ': ' + x.reasons[0]; }).join('\n') + '\nEstrategia activa: ' + (r.active || 'ninguna (el bot sólo observa)');
    telegram_(s).send(txt); log_(txt);
    return 'validada';
  } finally { lock.releaseLock(); }
}
function runValidation_(s, candles) {
  var fs = new FrameSet(candles), flags = gapFlags(candles), reports = ALL_STRATEGIES.map(function (st) {
    return validateStrategy(fs, st, s.limits, s.costs, null, flags, s.execution_latency_sec);
  });
  var best = selectStrategy(reports);
  return { reports: reports.map(function (r) { var c = Object.assign({}, r); delete c.oos_trades; return c; }), active: best ? best.key : null,
           ts: nowSec(), source: 'Twelve Data (XAU/USD) · Google Apps Script', data_kind: fs.kind, cost_origin: s.costs.origin };
}

// ---------------------------------------------------------------- prueba de rendimiento (sin créditos, sin claves, sin tocar el estado real)
function medirRendimiento() {
  var out = [], t;
  // 1) capacidades del motor
  out.push('BigInt: ' + (typeof BigInt === 'function' ? 'sí' : 'NO'));
  out.push('Regex Unicode: ' + (pyRx(['oro']).test('el oro sube') && !pyRx(['oro']).test('tesoros') ? 'sí' : 'NO'));
  out.push('Formato Python 2.675→' + pyFmt(2.675, '.2f') + ' (debe ser 2.67)');
  // 2) 200 ciclos con datos de prueba en memoria (nunca se guardan)
  var base = [], p0 = 3800, ts0 = utcTs(2026, 4, 6, 0, 0, 0), seed = 7;
  function rnd() { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; }
  for (var i = 0; i < 9000; i++) { var o = p0; p0 += (rnd() - 0.5) * 3; base.push({ ts: ts0 + i * 300, o: o, h: Math.max(o, p0) + rnd(), l: Math.min(o, p0) - rnd(), c: p0, v: 0, src: 'real|prueba-local|rendimiento', fetched_at: ts0 }); }
  base = base.filter(function (c) { return marketOpen(c.ts); });
  var now = [base[base.length - 1300].ts + 360], store = new Store(), s = settingsFromEnv({});
  var prov = { candles: function (tf, n) { var a = base.filter(function (c) { return c.ts < now[0]; }); return (tf === 'M5' ? a : resample(a, tf)).slice(-n); } };
  var silent = { enabled: false, send: function () { return false; } }, fund = function () { return FundamentalSnapshot({ updated: now[0], calendar_ok: true }); };
  t = Date.now();
  for (var k = 0; k < 200; k++) { runCycleOnce(s, store, prov, silent, function () { return now[0]; }, fund); now[0] += 300; }
  var msCycle = (Date.now() - t) / 200;
  out.push('Ciclo con datos de prueba: ' + msCycle.toFixed(0) + ' ms de cálculo');
  // 3) guardado comprimido en Drive (archivo temporal que se borra)
  var data = JSON.stringify(store.toData()), name = 'gold-intelligence-prueba.json.gz';
  t = Date.now(); var bytes = driveWrite_(name, data); var tw = Date.now() - t;
  t = Date.now(); var back = driveRead_(name); var tr = Date.now() - t;
  out.push('Drive: guardar ' + Math.round(bytes / 1024) + ' KB en ' + tw + ' ms, leer en ' + tr + ' ms, ' + (back === data ? 'contenido idéntico' : 'ERROR de contenido'));
  var id = driveFind_(name);
  if (id) http_('https://www.googleapis.com/drive/v3/files/' + id, { method: 'delete', headers: { Authorization: 'Bearer ' + driveToken_() } });
  props_().deleteProperty('DRIVE_ID_' + name);
  // 4) red: una fuente gratuita (comunicados de la Reserva Federal), sin claves ni créditos
  t = Date.now(); var fed = fetchAllText_([NEWS_SOURCES[0][2]])[0]; var tn = Date.now() - t;
  out.push('Red (Reserva Federal RSS): ' + (fed instanceof Error ? 'error ' + fed.message : tn + ' ms, ' + parseRssItems(fed).length + ' comunicados'));
  var perCycle = msCycle + tw + tr + 1500, perDay = perCycle * 276 / 60000;
  out.push('Estimado por ciclo real: ~' + (perCycle / 1000).toFixed(1) + ' s · por día: ~' + perDay.toFixed(0) + ' min de los 90 min que permite Google');
  out.push(perDay < 70 ? 'RESULTADO: VIABLE' : 'RESULTADO: AJUSTAR (demasiado tiempo diario)');
  log_(out.join('\n'));
  return out.join('\n');
}
