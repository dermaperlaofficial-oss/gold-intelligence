/* 01_market.js — markethours.py, provenance.py, models.py */

// ---------------------------------------------------------------- horario (markethours.py)
var DAY_OFFSET = 2 * 3600;
var NY_CLOSE_MIN = 17 * 60, NY_REOPEN_MIN = 18 * 60, NY_SESSION_END_MIN = 16 * 60 + 45;

function _nthSunday(year, month, n) {
  var first = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7;   // lunes = 0
  return 1 + pymod(6 - first, 7) + 7 * (n - 1);
}
function nyOffsetHours(ts) {
  var y = utcParts(ts).y;
  var start = utcTs(y, 3, _nthSunday(y, 3, 2), 7), end = utcTs(y, 11, _nthSunday(y, 11, 1), 6);
  return (start <= ts && ts < end) ? -4 : -5;
}
function ny(ts) { return utcParts(ts + nyOffsetHours(ts) * 3600); }
function marketOpen(ts) {
  var d = ny(ts), wd = d.wd, m = d.H * 60 + d.M;
  if (wd === 5) return false;
  if (wd === 6) return m >= NY_REOPEN_MIN;
  if (NY_CLOSE_MIN <= m && m < NY_REOPEN_MIN) return false;
  if (wd === 4 && m >= NY_CLOSE_MIN) return false;
  return true;
}
function _tradingDateTs(ts) { return ts + nyOffsetHours(ts) * 3600 + 6 * 3600; }
function tradingDayKey(ts) { return strftimeUTC('%Y-%m-%d', _tradingDateTs(ts)); }
function tradingWeekKey(ts) {
  var p = utcParts(_tradingDateTs(ts)), w = isoWeek(p.y, p.m, p.d);
  return w[0] + '-W' + _p2(w[1]);
}
function minutesOfDay(ts) { var p = utcParts(ts); return p.H * 60 + p.M; }
function isExpectedGap(prevTs, ts, step) {
  step = step || 300;
  for (var t = prevTs + step; t < ts; t += step) if (marketOpen(t)) return false;
  return true;
}
function nearSessionEnd(closeTs) { var d = ny(closeTs), m = d.H * 60 + d.M; return NY_SESSION_END_MIN <= m && m < NY_REOPEN_MIN; }
function beforeWeekend(closeTs) { return ny(closeTs).wd === 4 && nearSessionEnd(closeTs); }

// ---------------------------------------------------------------- origen de los datos (provenance.py)
var REAL = 'real', EXTERNAL = 'external', SYNTHETIC = 'synthetic', KINDS = [REAL, EXTERNAL, SYNTHETIC];
function ProvenanceError(msg) { var e = new Error(msg); e.name = 'ProvenanceError'; return e; }
function kindOf(src) {
  if (typeof src !== 'string' || (src.match(/\|/g) || []).length < 2) throw ProvenanceError('origen ausente o mal formado: ' + src);
  var k = src.split('|')[0];
  if (KINDS.indexOf(k) < 0) throw ProvenanceError('tipo de origen desconocido: ' + k);
  return k;
}
function checkUniform(candles) {
  var kinds = {};
  for (var i = 0; i < candles.length; i++) {
    var c = candles[i];
    kinds[kindOf(c.src)] = 1;
    if (!Number.isInteger(c.fetched_at) || c.fetched_at <= 0) throw ProvenanceError('vela sin timestamp de obtención (' + c.ts + ')');
  }
  var ks = Object.keys(kinds).sort();
  if (ks.length > 1) throw ProvenanceError('no se pueden mezclar orígenes de datos: ' + ks.join(', '));
  return ks.length ? ks[0] : null;
}
function assertReal(candles, where) {
  for (var i = 0; i < candles.length; i++)
    if (kindOf(candles[i].src) !== REAL)
      throw ProvenanceError(where + ' sólo acepta datos REALES de un proveedor verificado (recibido ' + candles[i].src + ')');
}

// ---------------------------------------------------------------- modelos (models.py)
var LONG = 1, SHORT = -1;
function sideName(side) { return side === LONG ? 'COMPRA' : 'VENTA'; }
/** Vela: {ts, o, h, l, c, v, src, fetched_at} */
function Candle(ts, o, h, l, c, v, src, fetchedAt) {
  if (!src || !fetchedAt) throw ProvenanceError('vela sin origen');
  return { ts: ts, o: o, h: h, l: l, c: c, v: v || 0.0, src: src, fetched_at: fetchedAt };
}
function Signal(strategy, side, ts, refPrice, stop, target, reason, maxHoldSec, closeEod) {
  return { strategy: strategy, side: side, ts: ts, ref_price: refPrice, stop: stop, target: target,
           reason: reason, max_hold_sec: maxHoldSec, close_eod: !!closeEod };
}
