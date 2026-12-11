// ===== 00_py.js =====
/* GOLD INTELLIGENCE — versión JavaScript para Google Apps Script.
 * Traducción fiel del bot en Python (paquete goldintel). Cada archivo indica su módulo de origen.
 * Sólo simulación: no existe código para operar con dinero real ni para conectar brokers.
 *
 * 00_py.js — utilidades que reproducen EXACTAMENTE el comportamiento numérico de Python
 * (redondeo bancario sobre el valor binario exacto, formatos f/%/g, división entera, fechas UTC).
 */
var GI_VERSION = '0.4.3-js';

// ---------------------------------------------------------------- valor decimal exacto de un double
function _exactDecimal(x) {
  var buf = new DataView(new ArrayBuffer(8));
  buf.setFloat64(0, x);
  var hi = buf.getUint32(0), lo = buf.getUint32(4);
  var neg = (hi >>> 31) === 1;
  var exp = (hi >>> 20) & 0x7ff;
  var mant = (BigInt(hi & 0xfffff) << BigInt(32)) | BigInt(lo);
  if (exp === 0) exp = 1; else mant |= (BigInt(1) << BigInt(52));
  var e = exp - 1075;                       // valor = mant * 2^e
  if (e >= 0) return { neg: neg, digits: mant << BigInt(e), scale: 0 };
  return { neg: neg, digits: mant * (BigInt(5) ** BigInt(-e)), scale: -e };   // mant*5^-e / 10^-e
}

/** Python: format(x, '.nf') — redondeo mitad-al-par sobre el valor binario exacto. */
function pyFixed(x, n) {
  if (x !== x) return 'nan';
  if (x === Infinity) return 'inf';
  if (x === -Infinity) return '-inf';
  var d = _exactDecimal(x), q;
  if (d.scale <= n) {
    q = d.digits * (BigInt(10) ** BigInt(n - d.scale));
  } else {
    var div = BigInt(10) ** BigInt(d.scale - n);
    q = d.digits / div;
    var r = d.digits % div, half = div / BigInt(2);
    if (r > half || (r === half && (q & BigInt(1)) === BigInt(1))) q += BigInt(1);
  }
  var s = q.toString();
  if (n > 0) {
    while (s.length <= n) s = '0' + s;
    s = s.slice(0, s.length - n) + '.' + s.slice(s.length - n);
  }
  return (d.neg ? '-' : '') + s;
}

/** Python: round(x, n) para floats (n >= 1) y round(x) (n = 0 devuelve entero, mitad al par). */
function pyRound(x, n) {
  if (x === null || x === undefined) return x;
  if (n === undefined || n === 0) return Number(pyFixed(x, 0)) + 0;
  return Number(pyFixed(x, n));
}

function _sigRound(x, p) {   // dígitos significativos con mitad al par; devuelve {mant:string, exp:int}
  if (x === 0) return { s: '0', exp: 0 };
  var d = _exactDecimal(Math.abs(x));
  var str = d.digits.toString();
  var exp10 = str.length - 1 - d.scale;     // exponente decimal del primer dígito
  var keep = p - 1 - exp10;                 // decimales a conservar
  var fixed = pyFixed(Math.abs(x), Math.max(keep, 0));
  if (keep < 0) {                           // redondeo a la izquierda del punto
    var big = BigInt(pyFixed(Math.abs(x), 0)), div = BigInt(10) ** BigInt(-keep);
    var q = big / div, r = big % div, half = div / BigInt(2);
    if (r > half || (r === half && (q & BigInt(1)) === BigInt(1))) q += BigInt(1);
    fixed = (q * div).toString();
  }
  var digits = fixed.replace('.', '').replace(/^0+/, '');
  var intLen = fixed.indexOf('.') >= 0 ? fixed.indexOf('.') : fixed.length;
  var lead = fixed.replace('.', '').search(/[1-9]/);
  return { s: digits, exp: intLen - 1 - lead };
}

/** Python: format(x, 'g') (precisión 6). */
function pyG(x, p) {
  p = p || 6;
  if (x !== x) return 'nan';
  if (!isFinite(x)) return x > 0 ? 'inf' : '-inf';
  if (x === 0) return (1 / x < 0) ? '-0' : '0';
  var neg = x < 0, sr = _sigRound(x, p), exp = sr.exp, out;
  if (exp >= -4 && exp < p) {
    out = pyFixed(Math.abs(x), Math.max(p - 1 - exp, 0));
    if (out.indexOf('.') >= 0) out = out.replace(/0+$/, '').replace(/\.$/, '');
  } else {
    var m = sr.s.slice(0, 1) + (sr.s.length > 1 ? '.' + sr.s.slice(1) : '');
    m = m.indexOf('.') >= 0 ? m.replace(/0+$/, '').replace(/\.$/, '') : m;
    out = m + 'e' + (exp < 0 ? '-' : '+') + (Math.abs(exp) < 10 ? '0' : '') + Math.abs(exp);
  }
  return (neg ? '-' : '') + out;
}

/** Formatos usados por el bot: '.2f', '+.2f', '.0%', '.2%', 'g', '02d'. */
function pyFmt(x, spec) {
  var m = /^(\+)?(?:\.(\d+))?([f%g]|02d)$/.exec(spec);
  if (!m) throw new Error('formato no soportado: ' + spec);
  var plus = !!m[1], n = m[2] === undefined ? 6 : Number(m[2]), kind = m[3], s;
  if (kind === '02d') return (x < 0 ? '-' : '') + String(Math.abs(x)).padStart(2, '0');
  if (kind === 'g') s = pyG(x);
  else if (kind === '%') s = pyFixed(x * 100, n) + '%';
  else s = pyFixed(x, n);
  if (plus && s[0] !== '-') s = '+' + s;
  return s;
}

/** str(float) de Python para números en textos (repr más corto, con '.0' en enteros). */
function pyStr(x) {
  if (typeof x === 'boolean') return x ? 'True' : 'False';
  if (x === null || x === undefined) return 'None';
  if (typeof x !== 'number') return String(x);
  if (Number.isInteger(x) && Math.abs(x) < 1e16 && !Object.is(x, -0)) return x.toFixed(1);
  var s = String(x);
  if (/e/.test(s)) {           // Python: 1e-05, 1e+16
    var parts = s.split('e'), e = Number(parts[1]);
    s = parts[0] + 'e' + (e < 0 ? '-' : '+') + (Math.abs(e) < 10 ? '0' : '') + Math.abs(e);
  }
  return s;
}

/** str() de Python para enteros o floats según el tipo original. */
function pyInt(x) { return String(Math.trunc(x)); }
function floordiv(a, b) { return Math.floor(a / b); }
function pymod(a, b) { var r = a % b; return (r !== 0 && (r < 0) !== (b < 0)) ? r + b : r; }
/** sum() de Python >= 3.12: suma compensada de Neumaier (igual que CPython, mismo resultado bit a bit). */
function pySum(arr) {
  var f = 0.0, c = 0.0;
  for (var i = 0; i < arr.length; i++) {
    var x = arr[i], t = f + x;
    if (Math.abs(f) >= Math.abs(x)) c += (f - t) + x; else c += (x - t) + f;
    f = t;
  }
  if (c && isFinite(c)) f += c;
  return f;
}
function pyMax(arr) { var m = arr[0]; for (var i = 1; i < arr.length; i++) if (arr[i] > m) m = arr[i]; return m; }
function pyMin(arr) { var m = arr[0]; for (var i = 1; i < arr.length; i++) if (arr[i] < m) m = arr[i]; return m; }
function isNum(x) { return typeof x === 'number' && !isNaN(x); }
function truthy(x) { return !(x === null || x === undefined || x === 0 || x === '' || x === false || (Array.isArray(x) && x.length === 0)); }

// ---------------------------------------------------------------- fechas UTC (equivalentes a datetime)
function utcParts(ts) {
  var d = new Date(ts * 1000);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), H: d.getUTCHours(),
           M: d.getUTCMinutes(), S: d.getUTCSeconds(), wd: (d.getUTCDay() + 6) % 7 };   // lunes = 0
}
function _p2(n) { return (n < 10 ? '0' : '') + n; }
/** strftime con %Y %m %d %H %M %S sobre UTC. */
function strftimeUTC(fmt, ts) {
  var p = utcParts(ts);
  return fmt.replace(/%([YmdHMS])/g, function (_, k) {
    return k === 'Y' ? String(p.y) : _p2({ m: p.m, d: p.d, H: p.H, M: p.M, S: p.S }[k]);
  });
}
function utcTs(y, m, d, H, M, S) { return Math.floor(Date.UTC(y, m - 1, d, H || 0, M || 0, S || 0) / 1000); }
/** ISO año-semana (datetime.isocalendar). */
function isoWeek(y, m, d) {
  var t = Date.UTC(y, m - 1, d), wd = (new Date(t).getUTCDay() + 6) % 7;   // lunes = 0
  var thu = new Date(t + (3 - wd) * 86400000);
  var yy = thu.getUTCFullYear();
  var jan4 = Date.UTC(yy, 0, 4), jan4wd = (new Date(jan4).getUTCDay() + 6) % 7;
  var week1 = jan4 - jan4wd * 86400000;
  return [yy, Math.floor((t - week1) / (7 * 86400000)) + 1];
}
function nowSec() { return Math.floor(Date.now() / 1000); }

/** Copia profunda simple de datos JSON. */
function clone(o) { return o === undefined ? undefined : JSON.parse(JSON.stringify(o)); }

// ===== 01_market.js =====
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

// ===== 02_frames.js =====
/* 02_frames.js — indicators.py, timeframes.py */

// ---------------------------------------------------------------- indicadores
function ema(values, n) {
  var out = new Array(values.length).fill(null), k = 2.0 / (n + 1), start = -1;
  for (var s = 0; s < values.length; s++) if (values[s] !== null && values[s] !== undefined) { start = s; break; }
  if (start < 0) return out;
  var acc = 0.0, prev = null;
  for (var i = start; i < values.length; i++) {
    var v = values[i];
    if (v === null || v === undefined) return out;
    var j = i - start;
    if (j < n - 1) acc += v;
    else if (j === n - 1) { acc += v; prev = acc / n; out[i] = prev; }
    else { prev = prev + k * (v - prev); out[i] = prev; }
  }
  return out;
}
function trueRange(h, l, c) {
  var tr = [];
  for (var i = 0; i < c.length; i++) {
    if (i === 0) tr.push(h[0] - l[0]);
    else { var pc = c[i - 1]; tr.push(Math.max(h[i] - l[i], Math.abs(h[i] - pc), Math.abs(l[i] - pc))); }
  }
  return tr;
}
function atr(h, l, c, n) {
  n = n || 14;
  var tr = trueRange(h, l, c), out = new Array(tr.length).fill(null);
  if (tr.length < n) return out;
  var prev = pySum(tr.slice(0, n)) / n;
  out[n - 1] = prev;
  for (var i = n; i < tr.length; i++) { prev = (prev * (n - 1) + tr[i]) / n; out[i] = prev; }
  return out;
}
function rsi(c, n) {
  n = n || 14;
  var out = new Array(c.length).fill(null);
  if (c.length <= n) return out;
  var gains = 0.0, losses = 0.0;
  for (var i = 1; i <= n; i++) { var d = c[i] - c[i - 1]; gains += Math.max(d, 0); losses += Math.max(-d, 0); }
  var ag = gains / n, al = losses / n;
  function val(ag, al) { if (al === 0) return ag > 0 ? 100.0 : 50.0; return 100 - 100 / (1 + ag / al); }
  out[n] = val(ag, al);
  for (var j = n + 1; j < c.length; j++) {
    var dd = c[j] - c[j - 1];
    ag = (ag * (n - 1) + Math.max(dd, 0)) / n;
    al = (al * (n - 1) + Math.max(-dd, 0)) / n;
    out[j] = val(ag, al);
  }
  return out;
}
function donchianPrev(h, l, n) {
  n = n || 20;
  var hi = new Array(h.length).fill(null), lo = new Array(l.length).fill(null);
  for (var i = n; i < h.length; i++) { hi[i] = pyMax(h.slice(i - n, i)); lo[i] = pyMin(l.slice(i - n, i)); }
  return [hi, lo];
}
function ratio(a, b) {
  var out = [];
  for (var i = 0; i < Math.min(a.length, b.length); i++) {
    var x = a[i], y = b[i];
    out.push((x !== null && y) ? x / y : null);
  }
  return out;
}

// ---------------------------------------------------------------- temporalidades
var TF_SECONDS = { M5: 300, M15: 900, H1: 3600, H4: 14400, D1: 86400 };
var TF_OFFSET = { M5: 0, M15: 0, H1: 0, H4: DAY_OFFSET, D1: DAY_OFFSET };
var WARMUP = 60;
function bucketStart(ts, tf) { var sec = TF_SECONDS[tf], off = TF_OFFSET[tf]; return floordiv(ts + off, sec) * sec - off; }
function resample(candles, tf) {
  var out = [], cur = null;
  for (var i = 0; i < candles.length; i++) {
    var c = candles[i], b = bucketStart(c.ts, tf);
    if (cur === null || cur.ts !== b) {
      cur = { ts: b, o: c.o, h: c.h, l: c.l, c: c.c, v: c.v, src: c.src, fetched_at: c.fetched_at };
      out.push(cur);
    } else {
      cur.h = Math.max(cur.h, c.h); cur.l = Math.min(cur.l, c.l); cur.c = c.c; cur.v += c.v;
      cur.fetched_at = Math.max(cur.fetched_at, c.fetched_at);
    }
  }
  return out;
}
function Frame(name, candles) {
  this.name = name; this.candles = candles;
  this.ts = candles.map(function (c) { return c.ts; });
  this.o = candles.map(function (c) { return c.o; });
  this.h = candles.map(function (c) { return c.h; });
  this.l = candles.map(function (c) { return c.l; });
  this.c = candles.map(function (c) { return c.c; });
  this.ema20 = ema(this.c, 20); this.ema50 = ema(this.c, 50); this.ema200 = ema(this.c, 200);
  this.atr14 = atr(this.h, this.l, this.c, 14);
  this.atr_slow = ema(this.atr14, 100);
  this.atr_ratio = ratio(this.atr14, this.atr_slow);
  this.rsi14 = rsi(this.c, 14); this.rsi2 = rsi(this.c, 2);
  var dc = donchianPrev(this.h, this.l, 20); this.dch20 = dc[0]; this.dcl20 = dc[1];
  this.length = candles.length;
}
/** Vista de una temporalidad hasta el índice i (incluido). */
function Cursor(frame, i) { this.f = frame; this.i = i; }
Cursor.prototype.val = function (name, back) {
  var j = this.i - (back || 0);
  if (j < 0) return null;
  var v = this.f[name][j];
  return v === undefined ? null : v;
};
Cursor.prototype.window = function (name, n) { var j = this.i + 1; return this.f[name].slice(Math.max(0, j - n), j); };

function FrameSet(base, provided) {
  provided = provided || {};
  this.kind = checkUniform(base);
  var self = this;
  Object.keys(provided).forEach(function (tf) {
    var k = checkUniform(provided[tf]);
    if (k !== null && k !== self.kind) throw ProvenanceError(tf + ' tiene origen ' + k + ' y M5 tiene ' + self.kind + ': no se mezclan');
  });
  this.base = base;
  this.frames = { M5: new Frame('M5', base) };
  var h1src = provided.H1;
  ['M15', 'H1', 'H4', 'D1'].forEach(function (tf) {
    var candles;
    if (provided[tf]) candles = provided[tf];
    else if ((tf === 'H4' || tf === 'D1') && h1src && h1src.length) candles = resample(h1src, tf);
    else candles = resample(base, tf);
    self.frames[tf] = new Frame(tf, candles);
  });
  this.comp = {};
  var closes = base.map(function (c) { return c.ts + 300; });
  Object.keys(this.frames).forEach(function (tf) {
    if (tf === 'M5') { self.comp[tf] = closes.map(function (_, i) { return i; }); return; }
    var dur = TF_SECONDS[tf], k = -1, arr = self.frames[tf].ts, comp = [];
    for (var i = 0; i < closes.length; i++) {
      while (k + 1 < arr.length && arr[k + 1] + dur <= closes[i]) k++;
      comp.push(k);
    }
    self.comp[tf] = comp;
  });
}
FrameSet.prototype.event = function (tf, i) {
  if (tf === 'M5') return true;
  var c = this.comp[tf];
  return c[i] >= 0 && (i === 0 || c[i] !== c[i - 1]);
};
FrameSet.prototype.view = function (tfs, i, warmup) {
  warmup = warmup === undefined ? WARMUP : warmup;
  var out = {};
  for (var t = 0; t < tfs.length; t++) {
    var k = this.comp[tfs[t]][i];
    if (k < warmup) return null;
    out[tfs[t]] = new Cursor(this.frames[tfs[t]], k);
  }
  return out;
};

// ===== 03_config.js =====
/* 03_config.js — config.py y costs.py
 * Los límites de riesgo son INMUTABLES: los objetos se congelan y ningún módulo puede elevarlos.
 */
var HARD_CAPS = Object.freeze({
  risk_per_trade_pct: 0.25, daily_loss_pct: 0.5, weekly_loss_pct: 1.5,
  max_open_positions: 1,           // operaciones simultáneas: el diseño admite más, pero el tope sigue en 1
  max_consecutive_losses: 3, max_trades_per_day: 4, max_total_drawdown_pct: 5.0, max_spread_mult: 2.0,
  loss_overrun_tolerance: 0.10, max_cost_to_risk: 0.30, fundamental_veto: 0.5
});
var MIN_NET_REWARD_RISK = 1.2;
function ConfigError(msg) { var e = new Error(msg); e.name = 'ConfigError'; return e; }

function RiskLimits(opts) {
  opts = opts || {};
  var d = { initial_capital: 1000.0, risk_per_trade_pct: 0.25, daily_loss_pct: 0.5, weekly_loss_pct: 1.5,
            max_open_positions: 1, max_consecutive_losses: 3, max_trades_per_day: 4, max_total_drawdown_pct: 5.0,
            max_spread_mult: 2.0, loss_overrun_tolerance: 0.10, max_cost_to_risk: 0.30, fundamental_veto: 0.5,
            min_net_reward_risk: 1.2 };
  Object.keys(opts).forEach(function (k) { if (!(k in d)) throw ConfigError('parámetro desconocido: ' + k); d[k] = opts[k]; });
  if (!(isNum(d.initial_capital) && isFinite(d.initial_capital) && d.initial_capital > 0))
    throw ConfigError('El capital inicial debe ser un número positivo');
  Object.keys(HARD_CAPS).forEach(function (k) {
    var v = d[k], cap = HARD_CAPS[k];
    if (!isNum(v) || !isFinite(v) || !(0 < v && v <= cap)) throw ConfigError(k + '=' + v + ' fuera del rango permitido (0, ' + cap + ']');
  });
  if (d.min_net_reward_risk < MIN_NET_REWARD_RISK) throw ConfigError('min_net_reward_risk no puede ser menor a ' + MIN_NET_REWARD_RISK);
  d.risk_per_trade = d.risk_per_trade_pct / 100.0;
  d.daily_loss = d.daily_loss_pct / 100.0;
  d.weekly_loss = d.weekly_loss_pct / 100.0;
  return Object.freeze(d);
}

var BROKER = 'broker', FRACTIONAL = 'fraccional';
function Instrument(opts) {
  opts = opts || {};
  var d = { symbol: 'XAU/USD', oz_per_lot: 100.0, min_lot: 0.01, lot_step: 0.01, mode: BROKER };
  Object.keys(opts).forEach(function (k) { d[k] = opts[k]; });
  ['oz_per_lot', 'min_lot', 'lot_step'].forEach(function (k) {
    if (!isNum(d[k]) || !isFinite(d[k]) || d[k] <= 0) throw ConfigError(k + ' debe ser un número positivo');
  });
  if (d.mode !== BROKER && d.mode !== FRACTIONAL) throw ConfigError('modo de instrumento desconocido: ' + d.mode);
  if (d.lot_step > d.min_lot * (1 + 1e-9)) throw ConfigError('lot_step no puede ser mayor que min_lot');
  var r = d.min_lot / d.lot_step;
  if (Math.abs(r - pyRound(r)) > 1e-6) throw ConfigError('min_lot debe ser múltiplo de lot_step');
  if (d.mode === BROKER && !(0.001 - 1e-12 <= d.min_lot && d.min_lot <= 1.0)) throw ConfigError('En modo broker el lote mínimo debe estar entre 0,001 y 1');
  d.min_units = d.min_lot * d.oz_per_lot;
  d.unit_step = d.lot_step * d.oz_per_lot;
  return Object.freeze(d);
}
var FRACTIONAL_INSTRUMENT = Instrument({ min_lot: 0.00001, lot_step: 0.00001, mode: FRACTIONAL });

var ESTIMATED = 'ESTIMADO', BROKER_COSTS = 'BROKER';
var COST_FIELDS = { spread: 'COST_SPREAD', commission_per_lot_rt: 'COST_COMMISSION_PER_LOT', slippage_entry: 'COST_SLIPPAGE_ENTRY',
  slippage_stop: 'COST_SLIPPAGE_STOP', slippage_market_exit: 'COST_SLIPPAGE_EXIT', swap_long_per_oz_night: 'COST_SWAP_LONG',
  swap_short_per_oz_night: 'COST_SWAP_SHORT' };
function CostModel(opts) {
  opts = opts || {};
  var d = { spread: 0.30, rollover_spread_mult: 3.0, news_spread_mult: 2.0, commission_per_lot_rt: 7.0, slippage_entry: 0.10,
            slippage_stop: 0.25, slippage_market_exit: 0.10, swap_long_per_oz_night: -0.40, swap_short_per_oz_night: -0.10,
            triple_swap_weekday: 2, origin: ESTIMATED,
            reference: 'Supuestos genéricos de GOLD INTELLIGENCE (no son de ningún broker)' };
  Object.keys(opts).forEach(function (k) { d[k] = opts[k]; });
  ['spread', 'commission_per_lot_rt', 'slippage_entry', 'slippage_stop', 'slippage_market_exit'].forEach(function (k) {
    if (!isNum(d[k]) || !isFinite(d[k]) || d[k] < 0) throw ConfigError('Costo ' + k + ' inválido');
  });
  if (d.spread <= 0) throw ConfigError('El spread debe ser positivo');
  if (d.rollover_spread_mult < 1 || d.news_spread_mult < 1) throw ConfigError('multiplicador de spread menor a 1');
  if (d.origin !== ESTIMATED && d.origin !== BROKER_COSTS) throw ConfigError('COST_ORIGIN debe ser ESTIMADO o BROKER');
  if (d.origin === BROKER_COSTS && String(d.reference).trim().length < 10) throw ConfigError('Con COST_ORIGIN=BROKER hay que indicar COST_REFERENCE');
  return Object.freeze(d);
}
function _num(e, key, def) {
  var raw = e[key];
  if (raw === undefined || raw === null || String(raw).trim() === '') return def;
  var v = Number(String(raw).trim());
  if (!isFinite(v)) throw ConfigError(key + '=' + raw + ' no es un número');
  return v;
}
function costsFromEnv(e) {
  var origin = String(e.COST_ORIGIN || ESTIMATED).trim().toUpperCase();
  if (origin === BROKER_COSTS) {
    var missing = Object.keys(COST_FIELDS).map(function (f) { return COST_FIELDS[f]; }).filter(function (k) { return !String(e[k] || '').trim(); });
    if (missing.length) throw ConfigError('Con COST_ORIGIN=BROKER todos los costos deben venir del broker. Faltan: ' + missing.join(', '));
  }
  var base = CostModel(), kw = { origin: origin };
  Object.keys(COST_FIELDS).forEach(function (f) { kw[f] = _num(e, COST_FIELDS[f], base[f]); });
  var ref = e.COST_REFERENCE || (origin === ESTIMATED ? base.reference : '');
  var anyUser = Object.keys(COST_FIELDS).some(function (f) { return String(e[COST_FIELDS[f]] || '').trim(); });
  if (origin === ESTIMATED && anyUser) ref = 'Supuestos ajustados por el usuario (no verificados contra un broker)';
  kw.reference = ref;
  return CostModel(kw);
}
var FORBIDDEN_ENV_HINTS = ['BROKER_', 'MT5_', 'MT4_', 'PASSWORD', 'OANDA', 'ACCOUNT_ID', 'SECRET'];
/** Settings a partir de propiedades (equivale a Settings.from_env). Rechaza credenciales de broker. */
function settingsFromEnv(e) {
  e = e || {};
  Object.keys(e).forEach(function (k) {
    if (FORBIDDEN_ENV_HINTS.some(function (h) { return k.toUpperCase().indexOf(h) >= 0; }))
      throw ConfigError(k + ': esta versión no admite credenciales de broker. Eliminá esa propiedad.');
  });
  var minLot = _num(e, 'MIN_LOT', 0.01);
  var budget = Math.trunc(_num(e, 'TD_DAILY_BUDGET', 700)), perMin = Math.trunc(_num(e, 'TD_PER_MINUTE', 7));
  if (!(1 <= budget && budget <= 790)) throw ConfigError('TD_DAILY_BUDGET debe estar entre 1 y 790 (el plan gratuito permite 800)');
  if (!(1 <= perMin && perMin <= 7)) throw ConfigError('TD_PER_MINUTE debe estar entre 1 y 7 (el plan gratuito permite 8)');
  return {
    twelvedata_api_key: e.TWELVEDATA_API_KEY || '', fred_api_key: e.FRED_API_KEY || '',
    telegram_bot_token: String(e.TELEGRAM_BOT_TOKEN || '').trim(), telegram_chat_id: String(e.TELEGRAM_CHAT_ID || '').trim(),
    execution_latency_sec: Math.max(300, Math.trunc(_num(e, 'EXECUTION_LATENCY_SEC', 600))),
    td_daily_budget: budget, td_per_minute: perMin,
    require_calendar: String(e.REQUIRE_CALENDAR === undefined ? 'true' : e.REQUIRE_CALENDAR).toLowerCase() !== 'false',
    news_blackout_minutes: Math.trunc(_num(e, 'NEWS_BLACKOUT_MINUTES', 30)),
    limits: RiskLimits({ initial_capital: _num(e, 'INITIAL_CAPITAL', 1000.0) }),
    instrument: Instrument({ min_lot: minLot, lot_step: _num(e, 'LOT_STEP', minLot), mode: BROKER }),
    costs: costsFromEnv(e)
  };
}

// ---------------------------------------------------------------- costos (costs.py)
var ROLLOVER_START = 20 * 60 + 50, ROLLOVER_END = 22 * 60 + 15;
function Costs(model, instrument) { this.m = model; this.inst = instrument; }
Costs.prototype.spread_at = function (ts, news) {
  var s = this.m.spread, mins = minutesOfDay(ts);
  if (ROLLOVER_START <= mins && mins < ROLLOVER_END) s *= this.m.rollover_spread_mult;
  if (news) s *= this.m.news_spread_mult;
  return s;
};
Costs.prototype.commission_per_unit = function () { return this.m.commission_per_lot_rt / this.inst.oz_per_lot; };
Costs.prototype.commission = function (units) { return this.commission_per_unit() * units; };
Costs.prototype.entry_price = function (side, mid, ts, news) { var hs = this.spread_at(ts, news) / 2; return mid + side * (hs + this.m.slippage_entry); };
Costs.prototype.market_exit_price = function (side, mid, ts, slip) {
  var hs = this.spread_at(ts) / 2, s = (slip === undefined || slip === null) ? this.m.slippage_market_exit : slip;
  return mid - side * (hs + s);
};
Costs.prototype.stop_fill = function (side, stopLevel) { return stopLevel - side * this.m.slippage_stop; };
Costs.prototype.rollovers = function (entryTs, exitTs) {
  var count = 0, day = floordiv(entryTs, 86400) * 86400 + 21 * 3600;
  if (day <= entryTs) day += 86400;
  while (day <= exitTs) { count += utcParts(day).wd === this.m.triple_swap_weekday ? 3 : 1; day += 86400; }
  return count;
};
Costs.prototype.swap = function (side, units, entryTs, exitTs) {
  var rate = side === LONG ? this.m.swap_long_per_oz_night : this.m.swap_short_per_oz_night;
  return rate * units * this.rollovers(entryTs, exitTs);
};
Costs.prototype.round_trip_cost_per_unit = function (ts, news) {
  return this.spread_at(ts, news) + this.m.slippage_entry + this.m.slippage_stop + this.commission_per_unit();
};
Costs.prototype.worst_swap_per_unit = function (side, ts, maxHoldSec, closeEod) {
  var rate = side === LONG ? this.m.swap_long_per_oz_night : this.m.swap_short_per_oz_night;
  if (rate >= 0) return 0.0;
  var end = ts + maxHoldSec, lim = 20 * 3600 + 45 * 60;
  if (closeEod) end = pymod(ts, 86400) < lim ? Math.min(end, ts - pymod(ts, 86400) + lim) : end;
  return -rate * this.rollovers(ts, end);
};
Costs.prototype.describe = function () {
  var o = {}, m = this.m;
  Object.keys(m).forEach(function (k) { o[k] = m[k]; });
  o.is_estimate = m.origin !== 'BROKER';
  return o;
};

// ===== 04_strategies.js =====
/* 04_strategies.js — strategies.py y analysis.py */

function trendDir(cur, slopeBack) {
  slopeBack = slopeBack === undefined ? 5 : slopeBack;
  var c = cur.val('c'), e20 = cur.val('ema20'), e50 = cur.val('ema50'), e50b = cur.val('ema50', slopeBack);
  if (c === null || e20 === null || e50 === null || e50b === null) return 0;
  if (c > e50 && e20 > e50 && e50 > e50b) return LONG;
  if (c < e50 && e20 < e50 && e50 < e50b) return SHORT;
  return 0;
}
function inSession(ts, startH, endH) { var m = minutesOfDay(ts); return startH * 60 <= m && m < endH * 60; }
function _anyNull(arr) { for (var i = 0; i < arr.length; i++) if (arr[i] === null || arr[i] === undefined) return true; return false; }
function _info() { return { key: this.key, label: this.label, style: this.style, decision_tf: this.decision_tf, tfs: this.tfs.slice(), description: this.description }; }

var ScalpingPullback = {
  key: 'scalping', label: 'Scalping M5: retroceso a EMA20 a favor de H1', style: 'scalping', decision_tf: 'M5', tfs: ['M5', 'H1'],
  short_term: true, rr: 1.5, info: _info,
  description: 'Opera sólo 07–17 UTC. Tendencia definida en H1 (precio y EMA20 sobre/bajo EMA50 con pendiente). Entra cuando M5 retrocede a la EMA20 y cierra de nuevo a favor con vela de rechazo. Stop bajo/sobre el extremo de 3 velas, objetivo 1,5R, máximo 2 h.',
  evaluate: function (mv, now) {
    if (!inSession(now, 7, 17)) return null;
    var m5 = mv.M5, h1 = mv.H1, trend = trendDir(h1);
    if (trend === 0) return null;
    var c = m5.val('c'), o = m5.val('o'), e20 = m5.val('ema20'), a = m5.val('atr14'), r = m5.val('rsi14');
    var l1 = m5.val('l', 1), h1v = m5.val('h', 1), e20b = m5.val('ema20', 1), stop;
    if (_anyNull([c, o, e20, a, r, l1, h1v, e20b]) || a <= 0) return null;
    if (trend === LONG) {
      var touched = l1 <= e20b || m5.val('l') <= e20;
      if (!(touched && c > e20 && c > o && 40 <= r && r <= 65)) return null;
      stop = pyMin(m5.window('l', 3)) - 0.2 * a;
    } else {
      var touched2 = h1v >= e20b || m5.val('h') >= e20;
      if (!(touched2 && c < e20 && c < o && 35 <= r && r <= 60)) return null;
      stop = pyMax(m5.window('h', 3)) + 0.2 * a;
    }
    var dist = (c - stop) * trend;
    if (dist < 0.5 * a) { stop = c - trend * 0.5 * a; dist = 0.5 * a; }
    if (dist > 2.0 * a) return null;
    var target = c + trend * this.rr * dist;
    var reason = 'Tendencia H1 ' + (trend > 0 ? 'alcista' : 'bajista') + ' (cierre ' + pyFmt(h1.val('c'), '.2f') + ' vs EMA50 ' +
      pyFmt(h1.val('ema50'), '.2f') + '); retroceso a EMA20 M5 (' + pyFmt(e20, '.2f') + ') con vela de rechazo; RSI M5 ' +
      pyFmt(r, '.0f') + '; ATR M5 ' + pyFmt(a, '.2f');
    return Signal(this.key, trend, now, c, stop, target, reason, 2 * 3600, true);
  }
};
var IntradayBreakout = {
  key: 'intraday', label: 'Intradía M15: ruptura de canal 20 a favor de H4', style: 'intraday', decision_tf: 'M15', tfs: ['M15', 'H4'],
  short_term: true, rr: 2.0, info: _info,
  description: 'Opera 07–19 UTC. Tendencia definida en H4. Entra cuando M15 cierra por encima del máximo (o debajo del mínimo) de las 20 velas previas, con volatilidad no extrema. Stop 1,5×ATR, objetivo 2R, máximo 8 h y cierre antes del fin de jornada.',
  evaluate: function (mv, now) {
    if (!inSession(now, 7, 19)) return null;
    var m15 = mv.M15, h4 = mv.H4, trend = trendDir(h4, 3);
    if (trend === 0) return null;
    var c = m15.val('c'), o = m15.val('o'), a = m15.val('atr14'), hi = m15.val('dch20'), lo = m15.val('dcl20'), ar = m15.val('atr_ratio');
    if (_anyNull([c, o, a, hi, lo]) || a <= 0) return null;
    if (ar !== null && ar > 2.0) return null;
    if (trend === LONG && !(c > hi && c > o)) return null;
    if (trend === SHORT && !(c < lo && c < o)) return null;
    var stop = c - trend * 1.5 * a, target = c + trend * this.rr * 1.5 * a, lvl = trend === LONG ? hi : lo;
    var reason = 'Tendencia H4 ' + (trend > 0 ? 'alcista' : 'bajista') + '; M15 rompe el ' + (trend > 0 ? 'máximo' : 'mínimo') +
      ' de 20 velas (' + pyFmt(lvl, '.2f') + ') con cierre ' + pyFmt(c, '.2f') + '; ATR M15 ' + pyFmt(a, '.2f');
    return Signal(this.key, trend, now, c, stop, target, reason, 8 * 3600, true);
  }
};
var SwingPullback = {
  key: 'swing', label: 'Swing H4: retroceso a EMA20 a favor de D1', style: 'swing', decision_tf: 'H4', tfs: ['H4', 'D1'],
  short_term: false, rr: 2.0, info: _info,
  description: 'Tendencia definida en D1. Entra cuando H4 retrocede a la EMA20 y cierra a favor. Stop bajo/sobre el extremo de 3 velas H4 (entre 1 y 3 ATR), objetivo 2R, máximo 10 días; cierra antes del fin de semana para evitar gaps.',
  evaluate: function (mv, now) {
    var h4 = mv.H4, d1 = mv.D1, trend = trendDir(d1, 3);
    if (trend === 0) return null;
    var c = h4.val('c'), o = h4.val('o'), e20 = h4.val('ema20'), a = h4.val('atr14'), r = h4.val('rsi14'), stop;
    if (_anyNull([c, o, e20, a, r]) || a <= 0) return null;
    if (trend === LONG) {
      if (!(h4.val('l') <= e20 * 1.001 && c > e20 && c > o && 40 <= r && r <= 70)) return null;
      stop = pyMin(h4.window('l', 3)) - 0.5 * a;
    } else {
      if (!(h4.val('h') >= e20 * 0.999 && c < e20 && c < o && 30 <= r && r <= 60)) return null;
      stop = pyMax(h4.window('h', 3)) + 0.5 * a;
    }
    var dist = (c - stop) * trend;
    if (dist < a) { stop = c - trend * a; dist = a; }
    if (dist > 3 * a) return null;
    var target = c + trend * this.rr * dist;
    var reason = 'Tendencia D1 ' + (trend > 0 ? 'alcista' : 'bajista') + ' (EMA20 ' + pyFmt(d1.val('ema20'), '.2f') + ' vs EMA50 ' +
      pyFmt(d1.val('ema50'), '.2f') + '); retroceso H4 a EMA20 (' + pyFmt(e20, '.2f') + '); RSI H4 ' + pyFmt(r, '.0f') + '; ATR H4 ' + pyFmt(a, '.2f');
    return Signal(this.key, trend, now, c, stop, target, reason, 10 * 86400, false);
  }
};
var ALL_STRATEGIES = [ScalpingPullback, IntradayBreakout, SwingPullback];
var BY_KEY = { scalping: ScalpingPullback, intraday: IntradayBreakout, swing: SwingPullback };

// ---------------------------------------------------------------- análisis técnico (analysis.py)
var TREND_LABEL = { '1': 'alcista', '-1': 'bajista', '0': 'lateral / sin tendencia clara' };
function volRegime(ar) {
  if (ar === null || ar === undefined) return 's/d';
  if (ar < 0.7) return 'baja';
  if (ar < 1.3) return 'normal';
  if (ar < 2.0) return 'alta';
  return 'extrema';
}
function pivots(cur, lookback, k) {
  lookback = lookback || 120; k = k || 2;
  var f = cur.f, i = cur.i, highs = [], lows = [];
  for (var j = Math.max(k, i - lookback); j < i - k + 1; j++) {
    if (f.h[j] === pyMax(f.h.slice(j - k, j + k + 1))) highs.push(f.h[j]);
    if (f.l[j] === pyMin(f.l.slice(j - k, j + k + 1))) lows.push(f.l[j]);
  }
  return [highs, lows];
}
function clusterLevels(levels, tol) {
  var out = [], s = levels.slice().sort(function (a, b) { return a - b; });
  s.forEach(function (lv) {
    if (out.length && lv - out[out.length - 1][out[out.length - 1].length - 1] <= tol) out[out.length - 1].push(lv);
    else out.push([lv]);
  });
  return out.map(function (g) { return [pySum(g) / g.length, g.length]; });
}
function _r(x, n) { return isNum(x) ? pyRound(x, n === undefined ? 2 : n) : null; }
function technicalSummary(fs, i) {
  var rows = [], trends = {}, order = [];
  ['M5', 'M15', 'H1', 'H4', 'D1'].forEach(function (tf) {
    var k = fs.comp[tf][i];
    if (k < 1) return;
    var cur = new Cursor(fs.frames[tf], k), t = k >= 60 ? trendDir(cur) : 0;
    trends[tf] = t; order.push(tf);
    var c = cur.val('c'), a = cur.val('atr14');
    rows.push({ tf: tf, trend: TREND_LABEL[t], trend_dir: t, close: c, ema20: _r(cur.val('ema20')), ema50: _r(cur.val('ema50')),
      ema200: _r(cur.val('ema200')), rsi: _r(cur.val('rsi14'), 1), atr: _r(a), atr_pct: (truthy(a) && truthy(c)) ? _r(a / c * 100, 3) : null,
      volatility: volRegime(cur.val('atr_ratio')) });
  });
  var price = fs.base[i].c, levels = { supports: [], resistances: [] }, k1 = fs.comp.H1[i];
  if (k1 >= 30) {
    var cur1 = new Cursor(fs.frames.H1, k1), atr1 = cur1.val('atr14') || price * 0.002, hs = [], ls = [];
    ['H1', 'H4'].forEach(function (tf) {
      var kk = fs.comp[tf][i];
      if (kk >= 10) { var pv = pivots(new Cursor(fs.frames[tf], kk)); hs = hs.concat(pv[0]); ls = ls.concat(pv[1]); }
    });
    var cl = clusterLevels(hs.concat(ls), 0.35 * atr1);
    var sup = cl.filter(function (x) { return x[0] < price; }).sort(function (a, b) { return b[0] - a[0]; }).slice(0, 3);
    var res = cl.filter(function (x) { return x[0] > price; }).sort(function (a, b) { return a[0] - b[0]; }).slice(0, 3);
    levels.supports = sup.map(function (x) { return { price: pyRound(x[0], 2), touches: x[1] }; });
    levels.resistances = res.map(function (x) { return { price: pyRound(x[0], 2), touches: x[1] }; });
  }
  var kd = fs.comp.D1[i];
  if (kd >= 0) {
    var d = fs.frames.D1, H = d.h[kd], L = d.l[kd], C = d.c[kd], P = (H + L + C) / 3;
    levels.daily_pivots = { P: pyRound(P, 2), R1: pyRound(2 * P - L, 2), S1: pyRound(2 * P - H, 2), prev_high: H, prev_low: L };
  }
  var score = pySum([['D1', 0.35], ['H4', 0.3], ['H1', 0.2], ['M15', 0.1], ['M5', 0.05]].map(function (x) { return (trends[x[0]] || 0) * x[1]; }));
  var bias = score >= 0.4 ? 'alcista' : (score <= -0.4 ? 'bajista' : 'neutral / mixto');
  var aligned = order.filter(function (tf) { return trends[tf] !== 0; });
  var summary = 'Sesgo técnico ' + bias + ' (puntaje ' + pyFmt(score, '+.2f') + '). ' + (aligned.length
    ? 'Tendencias: ' + aligned.map(function (tf) { return tf + ' ' + TREND_LABEL[trends[tf]]; }).join(', ') + '.'
    : 'Ninguna temporalidad muestra tendencia clara.');
  return { timeframes: rows, levels: levels, bias_score: pyRound(score, 2), bias: bias, summary: summary };
}

// ===== 04b_families.js =====
/* 04b_families.js — Familias de estrategias parametrizables para investigar y operar oro (XAU/USD).
 * Todas deciden sólo con velas CERRADAS (sin información futura) y devuelven stop, objetivo y tiempo máximo.
 * Las 3 estrategias originales (04_strategies.js) no cambian. Horarios en UTC (Buenos Aires = UTC−3).
 */
function _hUTC(ts) { var p = utcParts(ts); return p.H + p.M / 60; }
function _inWin(ts, win) { if (!win) return true; var h = _hUTC(ts); return win[0] <= h && h < win[1]; }
function _styleOf(tf) { return tf === 'M5' ? 'scalping' : (tf === 'M15' || tf === 'H1') ? 'intraday' : 'swing'; }
function _baseInfo(spec) {
  return { key: spec.key, label: spec.label, style: _styleOf(spec.tf), decision_tf: spec.tf, short_term: _styleOf(spec.tf) !== 'swing',
           family: spec.family, params: spec.params, description: spec.description || spec.label };
}
function _mk(spec, evaluate) {
  var s = _baseInfo(spec), tfs = [spec.tf];
  if (spec.trend && tfs.indexOf(spec.trend) < 0) tfs.push(spec.trend);
  s.tfs = tfs; s.evaluate = evaluate;
  s.info = function () { return { key: s.key, label: s.label, style: s.style, decision_tf: s.decision_tf, tfs: s.tfs.slice(), description: s.description, family: s.family, params: s.params }; };
  return s;
}
function _fmtWin(w) { return w ? (_p2((w[0] + 21) % 24) + '–' + _p2((w[1] + 21) % 24) + ' h BA') : 'todo el día'; }

/** Retroceso a la EMA20 a favor de la tendencia de una temporalidad mayor. */
function pullbackStrategy(o) {
  var spec = { family: 'retroceso', tf: o.tf, trend: o.trend, key: o.key, params: o };
  spec.label = 'Retroceso ' + o.tf + ' a EMA20 a favor de ' + o.trend + ' · ' + o.rr + 'R · ' + _fmtWin(o.win);
  return _mk(spec, function (mv, now) {
    if (!_inWin(now, o.win)) return null;
    var cur = mv[o.tf], trend = trendDir(mv[o.trend], o.slope || 3);
    if (trend === 0) return null;
    var c = cur.val('c'), op = cur.val('o'), e20 = cur.val('ema20'), a = cur.val('atr14'), r = cur.val('rsi14');
    var l1 = cur.val('l', 1), h1 = cur.val('h', 1), e20b = cur.val('ema20', 1), stop;
    if (_anyNull([c, op, e20, a, r, l1, h1, e20b]) || a <= 0) return null;
    if (trend === LONG) {
      if (!((l1 <= e20b || cur.val('l') <= e20) && c > e20 && c > op && 40 <= r && r <= 68)) return null;
      stop = pyMin(cur.window('l', 3)) - o.pad * a;
    } else {
      if (!((h1 >= e20b || cur.val('h') >= e20) && c < e20 && c < op && 32 <= r && r <= 60)) return null;
      stop = pyMax(cur.window('h', 3)) + o.pad * a;
    }
    var dist = (c - stop) * trend;
    if (dist < o.minStop * a) { stop = c - trend * o.minStop * a; dist = o.minStop * a; }
    if (dist > o.maxStop * a) return null;
    return Signal(o.key, trend, now, c, stop, c + trend * o.rr * dist,
      'Tendencia ' + o.trend + ' ' + (trend > 0 ? 'alcista' : 'bajista') + '; retroceso ' + o.tf + ' a EMA20 (' + pyFmt(e20, '.2f') + ') con cierre a favor; RSI ' + pyFmt(r, '.0f') + '; ATR ' + pyFmt(a, '.2f'),
      o.holdH * 3600, !!o.eod);
  });
}

/** Ruptura del máximo/mínimo de N velas, con o sin filtro de tendencia mayor. */
function breakoutStrategy(o) {
  var spec = { family: 'ruptura', tf: o.tf, trend: o.trend, key: o.key, params: o };
  spec.label = 'Ruptura ' + o.n + ' velas ' + o.tf + (o.trend ? ' a favor de ' + o.trend : ' sin filtro') + ' · ' + o.rr + 'R · ' + _fmtWin(o.win);
  return _mk(spec, function (mv, now) {
    if (!_inWin(now, o.win)) return null;
    var cur = mv[o.tf], c = cur.val('c'), op = cur.val('o'), a = cur.val('atr14'), ar = cur.val('atr_ratio');
    if (_anyNull([c, op, a]) || a <= 0 || cur.i < o.n + 1) return null;
    if (ar !== null && ar > o.maxVol) return null;
    var hs = cur.window('h', o.n + 1).slice(0, o.n), ls = cur.window('l', o.n + 1).slice(0, o.n);
    var hi = pyMax(hs), lo = pyMin(ls), side = c > hi && c > op ? LONG : (c < lo && c < op ? SHORT : 0);
    if (!side) return null;
    if (o.trend) { var t = trendDir(mv[o.trend], 3); if (t !== side) return null; }
    var stop = c - side * o.stopAtr * a;
    return Signal(o.key, side, now, c, stop, c + side * o.rr * o.stopAtr * a,
      o.tf + ' cierra ' + (side > 0 ? 'sobre el máximo' : 'bajo el mínimo') + ' de ' + o.n + ' velas (' + pyFmt(side > 0 ? hi : lo, '.2f') + '); ATR ' + pyFmt(a, '.2f'),
      o.holdH * 3600, !!o.eod);
  });
}

/** Ruptura del rango asiático (00–07 UTC) durante Londres/Nueva York: sólo la primera ruptura del día. */
function rangeBreakoutStrategy(o) {
  var spec = { family: 'rango asiático', tf: o.tf, trend: null, key: o.key, params: o };
  spec.label = 'Ruptura del rango ' + o.r0 + '–' + o.r1 + ' UTC en ' + o.tf + ' hasta las ' + o.until + ' UTC · ' + o.rr + 'R · stop ' + o.stopMode;
  return _mk(spec, function (mv, now) {
    var h = _hUTC(now);
    if (!(o.r1 <= h && h < o.until)) return null;
    var cur = mv[o.tf], f = cur.f, i = cur.i, a = cur.val('atr14'), c = cur.val('c');
    if (_anyNull([a, c]) || a <= 0) return null;
    var day0 = now - pymod(now, 86400), r0 = day0 + o.r0 * 3600, r1 = day0 + o.r1 * 3600, step = TF_SECONDS[o.tf];
    var hi = -Infinity, lo = Infinity, nIn = 0, j;
    for (j = i; j >= 0 && f.ts[j] >= r0; j--) if (f.ts[j] + step <= r1) { hi = Math.max(hi, f.h[j]); lo = Math.min(lo, f.l[j]); nIn++; }
    if (nIn < Math.floor((o.r1 - o.r0) * 3600 / step * 0.8)) return null;          // rango incompleto (datos faltantes)
    var width = hi - lo;
    if (width < o.minW * a || width > o.maxW * a) return null;
    var side = c > hi ? LONG : (c < lo ? SHORT : 0);
    if (!side) return null;
    for (j = i - 1; j >= 0 && f.ts[j] + step > r1; j--) if ((side > 0 && f.c[j] > hi) || (side < 0 && f.c[j] < lo)) return null;   // no es la primera
    var stop = o.stopMode === 'rango' ? (side > 0 ? lo : hi) : c - side * o.stopAtr * a;
    var dist = (c - stop) * side;
    if (dist <= 0) return null;
    return Signal(o.key, side, now, c, stop, c + side * o.rr * dist,
      'Ruptura ' + (side > 0 ? 'alcista' : 'bajista') + ' del rango asiático ' + pyFmt(lo, '.2f') + '–' + pyFmt(hi, '.2f') + ' (ancho ' + pyFmt(width / a, '.1f') + ' ATR)',
      o.holdH * 3600, true);
  });
}

/** Reversión a la media: RSI(2) extremo a favor de la tendencia de fondo (EMA200 o temporalidad mayor). */
function meanReversionStrategy(o) {
  var spec = { family: 'reversión', tf: o.tf, trend: o.trend || null, key: o.key, params: o };
  spec.label = 'Reversión RSI2<' + o.th + ' en ' + o.tf + ' a favor de ' + (o.trend || 'EMA200') + ' · objetivo ' + o.tp + ' ATR / stop ' + o.sl + ' ATR';
  return _mk(spec, function (mv, now) {
    if (!_inWin(now, o.win)) return null;
    var cur = mv[o.tf], c = cur.val('c'), r2 = cur.val('rsi2'), a = cur.val('atr14'), e200 = cur.val('ema200');
    if (_anyNull([c, r2, a]) || a <= 0) return null;
    var bias;
    if (o.trend) bias = trendDir(mv[o.trend], 3);
    else { if (e200 === null) return null; bias = c > e200 ? LONG : SHORT; }
    var side = (bias === LONG && r2 < o.th) ? LONG : ((bias === SHORT && r2 > 100 - o.th) ? SHORT : 0);
    if (!side) return null;
    return Signal(o.key, side, now, c, c - side * o.sl * a, c + side * o.tp * a,
      'RSI(2) ' + pyFmt(r2, '.0f') + ' extremo contra una tendencia de fondo ' + (side > 0 ? 'alcista' : 'bajista') + '; ATR ' + pyFmt(a, '.2f'),
      o.holdH * 3600, !!o.eod);
  });
}

/** Catálogo de variantes a investigar (se generan con parámetros fijos y conocidos de antemano). */
function strategyCatalog() {
  var out = [], k = 0;
  function key(p) { k++; return p + String(k).padStart(2, '0'); }
  [['M5', 'H1', 2, 0.2, 0.5, 2.0, [7, 17]], ['M5', 'H1', 2, 0.2, 0.5, 2.0, [12, 17]], ['M15', 'H4', 8, 0.3, 0.7, 2.5, [7, 19]],
   ['M15', 'H4', 8, 0.3, 0.7, 2.5, [12, 19]], ['H1', 'D1', 48, 0.5, 1.0, 3.0, null], ['H4', 'D1', 240, 0.5, 1.0, 3.0, null]].forEach(function (x) {
    [1.5, 2.0, 3.0].forEach(function (rr) {
      out.push(pullbackStrategy({ key: key('RE'), tf: x[0], trend: x[1], holdH: x[2], pad: x[3], minStop: x[4], maxStop: x[5], win: x[6], rr: rr, eod: x[0] === 'M5' || x[0] === 'M15' }));
    });
  });
  [['M15', 'H4', [7, 19], 8], ['M15', null, [7, 19], 8], ['H1', 'D1', null, 48], ['H1', null, null, 48]].forEach(function (x) {
    [20, 40].forEach(function (n) {
      [1.5, 2.5].forEach(function (rr) {
        out.push(breakoutStrategy({ key: key('RU'), tf: x[0], trend: x[1], win: x[2], holdH: x[3], n: n, rr: rr, stopAtr: 1.5, maxVol: 2.0, eod: x[0] === 'M15' }));
      });
    });
  });
  [12, 16].forEach(function (until) {
    [1.0, 1.5, 2.0].forEach(function (rr) {
      ['rango', 'atr'].forEach(function (sm) {
        out.push(rangeBreakoutStrategy({ key: key('RA'), tf: 'M15', r0: 0, r1: 7, until: until, rr: rr, stopMode: sm, stopAtr: 1.5, minW: 1.0, maxW: 8.0, holdH: 8 }));
      });
    });
  });
  [['M15', null, 8], ['M15', 'H4', 8], ['H1', null, 24], ['H1', 'D1', 24]].forEach(function (x) {
    [5, 10].forEach(function (th) {
      [[1.0, 1.5], [1.5, 1.5]].forEach(function (tpsl) {
        out.push(meanReversionStrategy({ key: key('RM'), tf: x[0], trend: x[1], holdH: x[2], th: th, tp: tpsl[0], sl: tpsl[1], win: null, eod: x[0] === 'M15' }));
      });
    });
  });
  return out;
}
var CATALOG_BY_KEY = null;
function catalogStrategy(key) {
  if (!CATALOG_BY_KEY) { CATALOG_BY_KEY = {}; strategyCatalog().forEach(function (s) { CATALOG_BY_KEY[s.key] = s; }); }
  return BY_KEY[key] || CATALOG_BY_KEY[key] || null;
}

// ===== 04c_release.js =====
/* 04c_release.js — resultado de la investigación histórica con datos reales (generado por research/release.mjs). */
var GI_RELEASE = {
 "data": {
  "candles": 175000,
  "first": "2025-01-22",
  "last": "2026-12-11",
  "kind": "real",
  "sha256": "5cd38e7a41162508",
  "train_until": "2026-06-12",
  "holdout_days": 182,
  "variants": 65
 },
 "active": null,
 "validated": [],
 "shadows": [
  "RU30",
  "RE18",
  "RU28",
  "RU29",
  "RU34",
  "swing"
 ],
 "eligible": [
  "RU30",
  "RE18",
  "RU28",
  "RU34",
  "swing"
 ],
 "train": {
  "RU30": {
   "n": 143,
   "exp_r": 0.3451,
   "pf": 1.629,
   "label": "Ruptura 40 velas H1 a favor de D1 · 2.5R · todo el día"
  },
  "RE18": {
   "n": 71,
   "exp_r": 0.3327,
   "pf": 1.8057,
   "label": "Retroceso H4 a EMA20 a favor de D1 · 3R · todo el día"
  },
  "RU28": {
   "n": 191,
   "exp_r": 0.2046,
   "pf": 1.3568,
   "label": "Ruptura 20 velas H1 a favor de D1 · 2.5R · todo el día"
  },
  "RU29": {
   "n": 132,
   "exp_r": 0.188,
   "pf": 1.3571,
   "label": "Ruptura 40 velas H1 a favor de D1 · 1.5R · todo el día"
  },
  "RU34": {
   "n": 294,
   "exp_r": 0.1589,
   "pf": 1.2805,
   "label": "Ruptura 40 velas H1 sin filtro · 2.5R · todo el día"
  },
  "swing": {
   "n": 73,
   "exp_r": 0.1844,
   "pf": 1.4602,
   "label": "Swing H4: retroceso a EMA20 a favor de D1"
  }
 },
 "holdout": {
  "RU30": {
   "n": 67,
   "exp_r": 0.1358,
   "pf": 1.2075,
   "validated": false
  },
  "RE18": {
   "n": 34,
   "exp_r": -0.0731,
   "pf": 0.8635,
   "validated": false
  },
  "RU28": {
   "n": 80,
   "exp_r": 0.0893,
   "pf": 1.161,
   "validated": false
  },
  "RU34": {
   "n": 79,
   "exp_r": -0.1767,
   "pf": 0.7222,
   "validated": false
  },
  "swing": {
   "n": 38,
   "exp_r": -0.0424,
   "pf": 0.9171,
   "validated": false
  }
 },
 "evidence": [],
 "report": "Protocolo: entrenamiento hasta 2026-06-12, reserva de 182 días usada una vez; Holm, estrés de costos ×1,5 y demora ×2. Huella de datos 5cd38e7a41162508."
};

// ===== 05_risk.js =====
/* 05_risk.js — risk.py (protecciones con poder de veto). Ninguna estrategia ve la cuenta ni el guardián. */
var EPS = 1e-9;
var RULES = {
  KILL: ['riesgo', 'Interruptor manual'], BREAKER: ['riesgo', 'Cortacircuitos'], LOSS_OVERRUN: ['riesgo', 'Pérdida mayor a la planificada'],
  CONSECUTIVE_LOSSES: ['riesgo', 'Pérdidas seguidas'], TRADES_PER_DAY: ['riesgo', 'Operaciones por día'], MAX_POSITIONS: ['riesgo', 'Posiciones abiertas'],
  DAILY_LOSS: ['riesgo', 'Pérdida diaria'], WEEKLY_LOSS: ['riesgo', 'Pérdida semanal'], MIN_SIZE: ['riesgo', 'Tamaño mínimo del broker'],
  SIZE_ERROR: ['riesgo', 'Error de tamaño'], OPEN_RISK: ['riesgo', 'Riesgo abierto total'],
  OPERATIONAL: ['datos', 'Error operativo'], DATA: ['datos', 'Calidad de datos'], MARKET_CLOSED: ['datos', 'Mercado cerrado'],
  STOP_INVALID: ['datos', 'Stop inválido'], TARGET_INVALID: ['datos', 'Objetivo inválido'], EXPIRED: ['datos', 'Orden vencida'],
  ABNORMAL: ['filtro', 'Shock de precio / volatilidad'], NEWS: ['filtro', 'Ventana de noticias'], CALENDAR: ['filtro', 'Calendario no disponible'],
  FUNDAMENTAL: ['filtro', 'Veto fundamental'], SPREAD: ['filtro', 'Spread ampliado'], COSTS: ['filtro', 'Costos sobre riesgo'],
  REWARD_RISK: ['filtro', 'Beneficio/riesgo mínimo'],
  NOT_VALIDATED: ['validación', 'Estrategia no validada'], DEGRADED: ['validación', 'Estrategia deteriorada']
};
function GuardContext(o) {
  var d = { data_ok: true, data_issues: [], market_open: true, abnormal: false, abnormal_reason: '', news_blackout: false,
            news_reason: '', calendar_ok: true, strategy_validated: true, strategy_degraded: false, operational_error: null,
            fundamental_bias: null, short_term: false };
  if (o) Object.keys(o).forEach(function (k) { d[k] = o[k]; });
  return d;
}

// ---------------------------------------------------------------- cuenta
function Account(initial) {
  this.initial = initial; this.equity = 0.0; this.peak = 0.0; this.max_dd_usd = 0.0; this.max_dd_pct = 0.0;
  this.day_key = ''; this.day_start_equity = 0.0; this.day_pnl = 0.0; this.day_trades = 0; this.consec_losses = 0;
  this.halted_day = ''; this.halted_reason = ''; this.week_key = ''; this.week_start_equity = 0.0; this.week_pnl = 0.0;
  this.breaker = false; this.breaker_reason = '';
  if (this.equity === 0.0) this.equity = this.initial;
  this.peak = Math.max(this.peak, this.equity);
  this.day_start_equity = this.day_start_equity || this.equity;
  this.week_start_equity = this.week_start_equity || this.equity;
}
Account.prototype.roll = function (ts) {
  var dk = tradingDayKey(ts), wk = tradingWeekKey(ts);
  if (dk !== this.day_key) { this.day_key = dk; this.day_start_equity = this.equity; this.day_pnl = 0.0; this.day_trades = 0; this.consec_losses = 0; }
  if (wk !== this.week_key) { this.week_key = wk; this.week_start_equity = this.equity; this.week_pnl = 0.0; }
};
Account.prototype.on_entry = function (ts) { this.roll(ts); this.day_trades += 1; };
Account.prototype.apply = function (net, ts, maxTotalDdPct) {
  this.roll(ts);
  this.equity += net; this.day_pnl += net; this.week_pnl += net;
  this.consec_losses = net < 0 ? this.consec_losses + 1 : 0;
  this.peak = Math.max(this.peak, this.equity);
  var dd = this.peak - this.equity;
  this.max_dd_usd = Math.max(this.max_dd_usd, dd);
  this.max_dd_pct = Math.max(this.max_dd_pct, this.peak > 0 ? dd / this.peak * 100 : 0);
  if (maxTotalDdPct !== undefined && maxTotalDdPct !== null && !this.breaker) {
    var drop = (this.peak - this.equity) / this.initial * 100;
    if (drop >= maxTotalDdPct - EPS) {
      this.breaker = true;
      this.breaker_reason = 'Drawdown de ' + pyFmt(drop, '.2f') + '% del capital inicial (límite ' + pyStr(maxTotalDdPct) + '%). ' +
        'Requiere revisión humana: ejecutá reiniciarCortacircuitos() en Apps Script';
    }
  }
};
Account.prototype.to_dict = function () { var o = {}, s = this; Object.keys(this).forEach(function (k) { o[k] = s[k]; }); return o; };
Account.from_dict = function (d) { var a = new Account(d.initial); Object.keys(d).forEach(function (k) { a[k] = d[k]; }); return a; };

// ---------------------------------------------------------------- guardián
function RiskGuard(limits, instrument, costs) { this.limits = limits; this.inst = instrument; this.costs = costs; this.kill_switch = false; }
RiskGuard.prototype.risk_base = function (acc) { return Math.min(acc.equity, acc.initial); };
RiskGuard.prototype.per_trade_usd = function (acc) { return this.risk_base(acc) * this.limits.risk_per_trade; };
RiskGuard.prototype.daily_limit_usd = function (acc) { return Math.min(acc.day_start_equity, acc.initial) * this.limits.daily_loss; };
RiskGuard.prototype.weekly_limit_usd = function (acc) { return Math.min(acc.week_start_equity, acc.initial) * this.limits.weekly_loss; };
RiskGuard.prototype.remaining_budget = function (acc) {
  return [this.daily_limit_usd(acc) + Math.min(acc.day_pnl, 0.0), this.weekly_limit_usd(acc) + Math.min(acc.week_pnl, 0.0)];
};
RiskGuard.prototype.round_units = function (units) { var step = this.inst.unit_step; return Math.floor(units / step + EPS) * step; };
RiskGuard.prototype.account_block_items = function (acc) {
  var L = this.limits, out = [];
  if (acc.breaker) out.push(['BREAKER', 'Cortacircuitos activado: ' + acc.breaker_reason]);
  if (acc.halted_day && acc.halted_day === acc.day_key) out.push(['LOSS_OVERRUN', 'Pausa hasta el próximo día: ' + acc.halted_reason]);
  if (acc.consec_losses >= L.max_consecutive_losses)
    out.push(['CONSECUTIVE_LOSSES', acc.consec_losses + ' pérdidas seguidas hoy (máximo ' + L.max_consecutive_losses + '): pausa hasta el próximo día']);
  if (acc.day_trades >= L.max_trades_per_day) out.push(['TRADES_PER_DAY', 'Máximo de ' + L.max_trades_per_day + ' operaciones por día alcanzado']);
  return out;
};
RiskGuard.prototype.account_blocks = function (acc) { return this.account_block_items(acc).map(function (x) { return x[1]; }); };

RiskGuard.prototype.status = function (acc, ctx, openPositions, ts) {
  var L = this.limits, rem = this.remaining_budget(acc), dayRem = rem[0], weekRem = rem[1], perTrade = this.per_trade_usd(acc);
  var spreadOk = true, spreadTxt = 'Normal';
  if (ts !== undefined && ts !== null) {
    var s = this.costs.spread_at(ts, ctx.news_blackout);
    spreadOk = s <= this.costs.m.spread * L.max_spread_mult + EPS;
    spreadTxt = pyFmt(s, '.2f') + ' USD/oz (máx. ' + pyFmt(this.costs.m.spread * L.max_spread_mult, '.2f') + ')';
  }
  var drop = (acc.peak - acc.equity) / acc.initial * 100, halted = acc.halted_day && acc.halted_day === acc.day_key;
  var items = [
    ['Interruptor manual', !this.kill_switch, this.kill_switch ? 'Nuevas entradas detenidas manualmente' : 'Inactivo'],
    ['Cortacircuitos (drawdown total)', !acc.breaker, acc.breaker_reason || ('Drawdown actual ' + pyFmt(drop, '.2f') + '% de ' + pyStr(L.max_total_drawdown_pct) + '% permitido')],
    ['Errores operativos', ctx.operational_error === null || ctx.operational_error === undefined, ctx.operational_error || 'Sin errores'],
    ['Calidad y origen de datos', ctx.data_ok, ctx.data_issues.length ? ctx.data_issues.join('; ') : 'Datos completos, actualizados y con origen verificado'],
    ['Mercado abierto', ctx.market_open, ctx.market_open ? 'Abierto' : 'Cerrado'],
    ['Condiciones normales', !ctx.abnormal, ctx.abnormal_reason || 'Volatilidad normal'],
    ['Spread', spreadOk, spreadTxt],
    ['Ventana de noticias', !ctx.news_blackout, ctx.news_reason || 'Sin eventos de alto impacto cercanos'],
    ['Calendario económico', ctx.calendar_ok, ctx.calendar_ok ? 'Disponible' : 'No disponible'],
    ['Estrategia validada', ctx.strategy_validated && !ctx.strategy_degraded,
      ctx.strategy_degraded ? 'Deterioro detectado' : (ctx.strategy_validated ? 'Validada fuera de muestra' : 'Ninguna estrategia superó la validación')],
    ['Posiciones abiertas', openPositions < L.max_open_positions, openPositions + '/' + L.max_open_positions],
    ['Pérdidas seguidas', acc.consec_losses < L.max_consecutive_losses, acc.consec_losses + '/' + L.max_consecutive_losses + ' hoy'],
    ['Operaciones del día', acc.day_trades < L.max_trades_per_day, acc.day_trades + '/' + L.max_trades_per_day],
    ['Pérdida mayor a la planificada', !halted, (acc.halted_day === acc.day_key && acc.halted_day) ? acc.halted_reason : 'Sin excesos'],
    ['Pérdida diaria', dayRem > perTrade * 0.05, 'Disponible USD ' + pyFmt(Math.max(dayRem, 0), '.2f') + ' de ' + pyFmt(this.daily_limit_usd(acc), '.2f') + ' (' + pyStr(L.daily_loss_pct) + '%)'],
    ['Pérdida semanal', weekRem > perTrade * 0.05, 'Disponible USD ' + pyFmt(Math.max(weekRem, 0), '.2f') + ' de ' + pyFmt(this.weekly_limit_usd(acc), '.2f') + ' (' + pyStr(L.weekly_loss_pct) + '%)'],
    ['Riesgo por operación', true, 'Máx. USD ' + pyFmt(perTrade, '.2f') + ' (' + pyStr(L.risk_per_trade_pct) + '% de min(capital, inicial)) — sin martingala']
  ];
  return items.map(function (x) { return { name: x[0], ok: !!x[1], detail: x[2] }; });
};

/** openRiskUsd: riesgo de otras posiciones abiertas (sólo cuenta si se permiten operaciones simultáneas). */
RiskGuard.prototype.evaluate_entry = function (acc, sig, entryPrice, ctx, openPositions, openRiskUsd) {
  var reasons = [], codes = [], L = this.limits;
  function add(code, text) { codes.push(code); reasons.push(text); }
  if (this.kill_switch) add('KILL', 'Interruptor manual activo: nuevas entradas detenidas');
  this.account_block_items(acc).forEach(function (x) { add(x[0], x[1]); });
  if (ctx.operational_error) add('OPERATIONAL', 'Incertidumbre operativa: ' + ctx.operational_error);
  if (!ctx.data_ok) add('DATA', 'Datos incompletos o dudosos: ' + (ctx.data_issues.join('; ') || 'sin detalle'));
  if (!ctx.market_open) add('MARKET_CLOSED', 'Mercado cerrado');
  if (ctx.abnormal) add('ABNORMAL', 'Condición anormal: ' + ctx.abnormal_reason);
  if (ctx.news_blackout) add('NEWS', 'Ventana de noticias de alto impacto: ' + ctx.news_reason);
  if (ctx.short_term && !ctx.calendar_ok) add('CALENDAR', 'Calendario económico no disponible (requerido para scalping/intradía)');
  if (!ctx.strategy_validated) add('NOT_VALIDATED', 'La estrategia no superó la validación fuera de muestra');
  if (ctx.strategy_degraded) add('DEGRADED', 'Rendimiento reciente de la estrategia deteriorado: suspendida');
  if (openPositions >= L.max_open_positions) add('MAX_POSITIONS', 'Ya hay ' + openPositions + ' operación(es) abierta(s); máximo ' + L.max_open_positions);
  if (ctx.fundamental_bias !== null && ctx.fundamental_bias !== undefined && sig.side * ctx.fundamental_bias <= -L.fundamental_veto)
    add('FUNDAMENTAL', 'La señal contradice el sesgo fundamental (' + pyFmt(ctx.fundamental_bias, '+.2f') + ')');
  var spreadNow = this.costs.spread_at(sig.ts, ctx.news_blackout);
  if (spreadNow > this.costs.m.spread * L.max_spread_mult + EPS) add('SPREAD', 'Spread ampliado ' + pyFmt(spreadNow, '.2f') + ' > ' + pyStr(L.max_spread_mult) + '× el normal');
  var stopDist = (entryPrice - sig.stop) * sig.side, rewardDist = (sig.target - entryPrice) * sig.side;
  if (stopDist <= 0) { add('STOP_INVALID', 'Stop inválido (del lado equivocado del precio de entrada)'); return GuardResult(false, reasons, 0, 0, 0, 0, 0, codes); }
  if (rewardDist <= 0) { add('TARGET_INVALID', 'Objetivo inválido (ya alcanzado o del lado equivocado)'); return GuardResult(false, reasons, 0, 0, 0, 0, 0, codes); }
  var comm = this.costs.commission_per_unit();
  var swapRisk = this.costs.worst_swap_per_unit(sig.side, sig.ts, sig.max_hold_sec, sig.close_eod);
  var lossPerUnit = stopDist + this.costs.m.slippage_stop + comm + swapRisk;
  var costPerUnit = this.costs.round_trip_cost_per_unit(sig.ts, ctx.news_blackout) + swapRisk;
  var netRr = (rewardDist - comm - swapRisk) / lossPerUnit;
  if (costPerUnit / lossPerUnit > L.max_cost_to_risk)
    add('COSTS', 'Costos demasiado altos: ' + pyFmt(costPerUnit / lossPerUnit, '.0%') + ' de la pérdida máxima (límite ' + pyFmt(L.max_cost_to_risk, '.0%') + ')');
  if (netRr < L.min_net_reward_risk) add('REWARD_RISK', 'Relación beneficio/riesgo neta ' + pyFmt(netRr, '.2f') + ' < mínimo ' + pyStr(L.min_net_reward_risk));
  var perTrade = this.per_trade_usd(acc), rem = this.remaining_budget(acc), dayRem = rem[0], weekRem = rem[1];
  if (L.max_open_positions > 1 && openRiskUsd > 0) {
    // Operaciones simultáneas (preparado para el futuro): el riesgo ya abierto consume el presupuesto diario y semanal.
    dayRem -= openRiskUsd; weekRem -= openRiskUsd;
    if (dayRem <= perTrade * 0.05 || weekRem <= perTrade * 0.05) add('OPEN_RISK', 'El riesgo de las posiciones abiertas agota el presupuesto disponible');
  }
  if (dayRem <= perTrade * 0.05) add('DAILY_LOSS', 'Límite de pérdida diaria alcanzado (' + pyStr(L.daily_loss_pct) + '%)');
  if (weekRem <= perTrade * 0.05) add('WEEKLY_LOSS', 'Límite de pérdida semanal alcanzado (' + pyStr(L.weekly_loss_pct) + '%)');
  var budget = Math.max(0.0, Math.min(perTrade, dayRem, weekRem));
  var units = budget > 0 ? this.round_units(budget / lossPerUnit) : 0.0;
  if (budget > 0 && units + EPS < this.inst.min_units) {
    var minRisk = this.inst.min_units * lossPerUnit;
    add('MIN_SIZE', 'El tamaño mínimo (' + pyFmt(this.inst.min_units, 'g') + ' oz) arriesgaría USD ' + pyFmt(minRisk, '.2f') +
      ' (' + pyFmt(minRisk / acc.equity, '.2%') + ') > presupuesto USD ' + pyFmt(budget, '.2f'));
  }
  var riskUsd = units * lossPerUnit;
  if (riskUsd > budget + 1e-6) add('SIZE_ERROR', 'Error de cálculo de tamaño: el riesgo supera el presupuesto');
  return GuardResult(!reasons.length && units > 0, reasons, units, riskUsd, lossPerUnit, costPerUnit, netRr, codes);
};
function GuardResult(ok, reasons, units, riskUsd, lossPerUnit, costPerUnit, netRr, codes) {
  return { ok: ok, reasons: reasons, units: units || 0.0, risk_usd: riskUsd || 0.0, loss_per_unit: lossPerUnit || 0.0,
           cost_per_unit: costPerUnit || 0.0, net_rr: netRr || 0.0, codes: codes || [] };
}

// ===== 06_sim.js =====
/* 06_sim.js — journal.py, simulator.py, engine.py, experiments.py
 * Diseño preparado para operaciones simultáneas: las posiciones se guardan en una lista y cada una
 * tiene su propia orden de cierre pendiente. Con el tope actual (1) el comportamiento es idéntico al bot en Python.
 */

// ---------------------------------------------------------------- registro de decisiones
function Journal(sink, keep) { this.items = []; this.sink = sink || null; this.keep = keep || 5000; this.counts = {}; }
Journal.prototype.log = function (ts, kind, strategy, message, data) {
  var d = { ts: Math.trunc(ts), kind: kind, strategy: strategy, message: message, data: data || {} };
  this.items.push(d);
  this.counts[kind] = (this.counts[kind] || 0) + 1;
  if (this.items.length > this.keep) this.items.splice(0, this.items.length - this.keep);
  if (this.sink) this.sink(d);
  return d;
};
Journal.prototype.tail = function (n) { return this.items.slice(-(n || 200)).reverse(); };

function _hhmm(ts) { return strftimeUTC('%H:%M', ts); }

// ---------------------------------------------------------------- simulador
function Simulator(name, limits, instrument, costModel, opts) {
  opts = opts || {};
  this.name = name; this.limits = limits;
  this.costs = new Costs(costModel, instrument);
  this.guard = new RiskGuard(limits, instrument, this.costs);
  this.account = new Account(limits.initial_capital);
  this.journal = opts.journal || new Journal();
  this.base_tf = opts.base_tf || 300;
  this.log_rejections = opts.log_rejections === undefined ? true : opts.log_rejections;
  this.positions = [];        // posiciones abiertas (cada una con su pending_exit)
  this.pendings = [];         // órdenes de entrada aprobadas esperando un precio posterior a la decisión
  this.latency_sec = opts.latency_sec || 0;
  this.ready_floor = 0;
  this.exit_lead_sec = opts.exit_lead_sec || 0;
  this.on_reject = null;
  this.trades = []; this.equity_curve = []; this.rejections = 0; this.rejection_reasons = {};
  this.next_id = 1; this.last_ctx = GuardContext(); this.mode = instrument.mode; this.data_kind = null; this.last_src = ''; this.news = false;
}
Object.defineProperty(Simulator.prototype, 'position', { get: function () { return this.positions[0] || null; } });
Object.defineProperty(Simulator.prototype, 'pending', { get: function () { return this.pendings[0] || null; } });
Simulator.prototype.openCount = function () { return this.positions.length + this.pendings.length; };
Object.defineProperty(Simulator.prototype, 'busy', { get: function () { return this.openCount() >= this.limits.max_open_positions; } });
Simulator.prototype.openRisk = function () { return pySum(this.positions.map(function (p) { return p.risk_usd; })); };
Object.defineProperty(Simulator.prototype, 'delayed', { get: function () { return !!(this.latency_sec || this.ready_floor); } });
Simulator.prototype.ready_time = function (decidedAt) { return Math.max(decidedAt + this.latency_sec, this.ready_floor); };

Simulator.prototype._reject = function (sig, ts, reasons, stage, codes, created) {
  this.rejections += 1;
  var at = (created !== undefined && created !== null) ? created : ts;
  if (this.on_reject) this.on_reject(sig, at, (codes || []).slice(), reasons.slice(), stage, this.ready_time(at), this.last_src);
  var self = this;
  reasons.forEach(function (r) {
    var key = r.split(':')[0].replace(/\d+(?:[.,]\d+)?/g, 'N').trim().slice(0, 70);
    self.rejection_reasons[key] = (self.rejection_reasons[key] || 0) + 1;
  });
  if (this.log_rejections)
    this.journal.log(ts, 'RECHAZO', sig.strategy, sideName(sig.side) + ' rechazada (' + stage + '): ' + reasons.join(' | '),
      { side: sig.side, ref: pyRound(sig.ref_price, 2), stop: pyRound(sig.stop, 2), target: pyRound(sig.target, 2),
        signal_reason: sig.reason, account: this.name, data_source: this.last_src });
};

Simulator.prototype.submit = function (sig, now, ctx) {
  this.account.roll(now);
  this.last_ctx = ctx;
  this.journal.log(now, 'SEÑAL', sig.strategy, sideName(sig.side) + ': ' + sig.reason,
    { side: sig.side, ref: pyRound(sig.ref_price, 2), stop: pyRound(sig.stop, 2), target: pyRound(sig.target, 2),
      account: this.name, data_source: this.last_src });
  var est = this.costs.entry_price(sig.side, sig.ref_price, now, ctx.news_blackout);
  var res = this.guard.evaluate_entry(this.account, sig, est, ctx, this.openCount(), this.openRisk());
  if (!res.ok) { this._reject(sig, now, res.reasons, 'señal', res.codes); return false; }
  var ready = this.ready_time(now);
  this.pendings.push({ signal: sig, created: now, ctx: ctx, ready: ready });
  var when = ready <= now ? 'en la próxima apertura'
    : 'con el primer precio disponible desde las ' + _hhmm(ready) + ' UTC (se considera la demora de los datos)';
  this.journal.log(now, 'ORDEN', sig.strategy, 'Orden de ' + sideName(sig.side) + ' aprobada por las protecciones: ~' + pyFmt(res.units, 'g') +
    ' oz, riesgo ~USD ' + pyFmt(res.risk_usd, '.2f') + ', B/R neto ' + pyFmt(res.net_rr, '.2f') + '. Se ejecuta ' + when + '.',
    { units: res.units, risk: pyRound(res.risk_usd, 2), account: this.name, ready: ready });
  return true;
};

Simulator.prototype.on_bar = function (bar, news) {
  var k = kindOf(bar.src);
  if (this.data_kind === null) this.data_kind = k;
  else if (k !== this.data_kind) throw ProvenanceError('La cuenta ' + this.name + ' recibió datos ' + k + ' tras operar con datos ' + this.data_kind);
  this.last_src = bar.src; this.news = !!news;
  this.account.roll(bar.ts);
  var pend = this.pendings.slice();
  for (var i = 0; i < pend.length; i++) this._fill(bar, pend[i]);
  var pos = this.positions.slice();
  for (var j = 0; j < pos.length; j++) if (this.positions.indexOf(pos[j]) >= 0) this._manage(bar, pos[j]);
};

Simulator.prototype._fill = function (bar, pd) {
  var sig = pd.signal, created = pd.created, ctx = pd.ctx, ready = pd.ready;
  if (bar.ts < ready) return;
  this.pendings.splice(this.pendings.indexOf(pd), 1);
  if (bar.ts - Math.max(ready, created) > 2 * this.base_tf || !marketOpen(bar.ts)) {
    this._reject(sig, bar.ts, ['Orden vencida: no hubo un precio válido poco después de la decisión'], 'ejecución', ['EXPIRED'], created);
    return;
  }
  var entry = this.costs.entry_price(sig.side, bar.o, bar.ts, this.news);
  var res = this.guard.evaluate_entry(this.account, sig, entry, ctx, this.openCount(), this.openRisk());
  if (!res.ok) { this._reject(sig, bar.ts, res.reasons, 'ejecución', res.codes, created); return; }
  var spread = this.costs.spread_at(bar.ts, this.news);
  this.account.on_entry(bar.ts);
  var p = { id: this.next_id, strategy: sig.strategy, side: sig.side, units: res.units, entry_ts: bar.ts, entry_price: entry,
            stop: sig.stop, target: sig.target, risk_usd: res.risk_usd, reason: sig.reason, max_hold_sec: sig.max_hold_sec,
            close_eod: sig.close_eod, spread_entry: spread, slip_entry: this.costs.m.slippage_entry, data_source: bar.src };
  Object.defineProperty(p, 'pending_exit', { value: null, writable: true, enumerable: false });
  this.positions.push(p);
  this.next_id += 1;
  this.journal.log(bar.ts, 'ENTRADA', sig.strategy, sideName(sig.side) + ' ' + pyFmt(res.units, 'g') + ' oz a ' + pyFmt(entry, '.2f') +
    ' (stop ' + pyFmt(sig.stop, '.2f') + ', objetivo ' + pyFmt(sig.target, '.2f') + '). Riesgo USD ' + pyFmt(res.risk_usd, '.2f') +
    ' = ' + pyFmt(res.risk_usd / this.account.equity, '.2%') + ' del capital.', { id: p.id, account: this.name });
};

Simulator.prototype._manage = function (bar, p) {
  var side = p.side, hs = this.costs.spread_at(bar.ts, this.news) / 2, m = this.costs.m;
  var openedNow = p.entry_ts === bar.ts, exitSideOpen = bar.o - side * hs;
  if (p.pending_exit && bar.ts >= p.pending_exit[1] && !openedNow)
    return this._close(p, exitSideOpen - side * m.slippage_market_exit, bar.ts, p.pending_exit[0], 2 * hs, m.slippage_market_exit);
  if (!openedNow) {
    if ((exitSideOpen - p.stop) * side <= 0) return this._close(p, exitSideOpen - side * m.slippage_stop, bar.ts, 'stop (gap de apertura)', 2 * hs, m.slippage_stop);
    if ((exitSideOpen - p.target) * side >= 0) return this._close(p, exitSideOpen, bar.ts, 'objetivo (gap de apertura)', 2 * hs, 0.0);
  }
  var worst = (side > 0 ? bar.l : bar.h) - side * hs, best = (side > 0 ? bar.h : bar.l) - side * hs;
  if ((worst - p.stop) * side <= 0) return this._close(p, this.costs.stop_fill(side, p.stop), bar.ts + this.base_tf, 'stop', 2 * hs, m.slippage_stop);
  if ((best - p.target) * side >= 0) return this._close(p, p.target, bar.ts + this.base_tf, 'objetivo', 2 * hs, 0.0);
  var closeT = bar.ts + this.base_tf;
  if (p.pending_exit) return;
  var reason = null;
  if (closeT - p.entry_ts >= p.max_hold_sec) reason = 'tiempo máximo';
  else if (p.close_eod && nearSessionEnd(closeT + this.exit_lead_sec)) reason = 'fin de jornada';
  else if (beforeWeekend(closeT + this.exit_lead_sec)) reason = 'cierre antes del fin de semana';
  if (reason && !this.delayed) {
    this._close(p, bar.c - side * (hs + m.slippage_market_exit), closeT, reason, 2 * hs, m.slippage_market_exit);
  } else if (reason) {
    var ready = this.ready_time(closeT);
    p.pending_exit = [reason, ready];
    this.journal.log(closeT, 'ORDEN', p.strategy, 'Cierre de ' + sideName(side) + ' por ' + reason + ' decidido; se ejecuta con el primer precio ' +
      'disponible desde las ' + _hhmm(ready) + ' UTC (stop y objetivo siguen activos).', { id: p.id, account: this.name, ready: ready });
  }
};

Simulator.prototype.force_close = function (bar, reason) {
  var self = this;
  this.positions.slice().forEach(function (p) {
    var hs = self.costs.spread_at(bar.ts) / 2;
    self._close(p, self.costs.market_exit_price(p.side, bar.c, bar.ts), bar.ts + self.base_tf, reason || 'fin de datos', 2 * hs, self.costs.m.slippage_market_exit);
  });
  this.pendings = [];
};

Simulator.prototype._close = function (p, exitPrice, exitTs, reason, exitSpread, exitSlip) {
  this.positions.splice(this.positions.indexOf(p), 1);
  p.pending_exit = null;
  var commission = this.costs.commission(p.units), swap = this.costs.swap(p.side, p.units, p.entry_ts, exitTs);
  var net = (exitPrice - p.entry_price) * p.side * p.units - commission + swap;
  var spreadCost = (p.spread_entry / 2 + exitSpread / 2) * p.units, slipCost = (p.slip_entry + exitSlip) * p.units;
  var gross = net + spreadCost + slipCost + commission - swap, r = p.risk_usd > 0 ? net / p.risk_usd : 0.0;
  var t = { id: p.id, strategy: p.strategy, side: p.side, units: p.units, entry_ts: p.entry_ts, entry_price: p.entry_price,
            exit_ts: exitTs, exit_price: exitPrice, exit_reason: reason, stop: p.stop, target: p.target, gross_pnl: gross,
            spread_cost: spreadCost, slippage_cost: slipCost, commission: commission, swap: swap, net_pnl: net, risk_usd: p.risk_usd,
            r_multiple: r, reason: p.reason, data_source: p.data_source, exit_data_source: this.last_src || p.data_source,
            cost_origin: this.costs.m.origin, account_mode: this.mode };
  this.trades.push(t);
  var wasBreaker = this.account.breaker;
  this.account.apply(net, exitTs, this.limits.max_total_drawdown_pct);
  if (net < -p.risk_usd * (1 + this.limits.loss_overrun_tolerance)) {
    this.account.halted_day = this.account.day_key;
    this.account.halted_reason = 'la operación #' + p.id + ' perdió USD ' + pyFmt(-net, '.2f') + ', más que el riesgo planificado USD ' +
      pyFmt(p.risk_usd, '.2f') + ' (+' + pyFmt(this.limits.loss_overrun_tolerance, '.0%') + ')';
    this.journal.log(exitTs, 'BLOQUEO', p.strategy, 'Pausa hasta el próximo día: ' + this.account.halted_reason, { account: this.name });
  }
  if (this.account.breaker && !wasBreaker)
    this.journal.log(exitTs, 'BLOQUEO', 'riesgo', 'CORTACIRCUITOS: ' + this.account.breaker_reason, { account: this.name });
  this.equity_curve.push([exitTs, this.account.equity]);
  this.journal.log(exitTs, 'SALIDA', p.strategy, 'Cierre de ' + sideName(p.side) + ' por ' + reason + ' a ' + pyFmt(exitPrice, '.2f') +
    '. Resultado neto USD ' + pyFmt(net, '+.2f') + ' (' + pyFmt(r, '+.2f') + ' R). Costos: spread ' + pyFmt(spreadCost, '.2f') +
    ', deslizamiento ' + pyFmt(slipCost, '.2f') + ', comisión ' + pyFmt(commission, '.2f') + ', swap ' + pyFmt(swap, '+.2f') +
    '. Saldo USD ' + pyFmt(this.account.equity, '.2f') + '.', { id: p.id, net: pyRound(net, 2), r: pyRound(r, 3), account: this.name });
};

// ---- persistencia: mismo formato que el bot en Python (+ listas para operaciones simultáneas)
function _posDict(p) { var o = {}; Object.keys(p).forEach(function (k) { o[k] = p[k]; }); return o; }
Simulator.prototype.to_dict = function () {
  var p0 = this.positions[0], pd = this.pendings[0];
  return {
    account: this.account.to_dict(),
    position: p0 ? _posDict(p0) : null,
    pending: pd ? { signal: pd.signal, created: pd.created, ctx: pd.ctx, ready: pd.ready } : null,
    pending_exit: (p0 && p0.pending_exit) ? p0.pending_exit.slice() : null,
    trades: this.trades, equity_curve: this.equity_curve, rejections: this.rejections, rejection_reasons: this.rejection_reasons,
    next_id: this.next_id, kill_switch: this.guard.kill_switch, mode: this.mode, data_kind: this.data_kind,
    positions: this.positions.map(function (p) { var o = _posDict(p); o.pending_exit = p.pending_exit; return o; }),
    pendings: this.pendings.map(function (x) { return { signal: x.signal, created: x.created, ctx: x.ctx, ready: x.ready }; })
  };
};
Simulator.prototype.load_dict = function (d) {
  this.account = Account.from_dict(d.account);
  var plist = d.positions || (d.position ? [Object.assign({}, d.position, { pending_exit: d.pending_exit || null })] : []);
  this.positions = plist.map(function (x) {
    var p = {}; Object.keys(x).forEach(function (k) { if (k !== 'pending_exit') p[k] = x[k]; });
    Object.defineProperty(p, 'pending_exit', { value: x.pending_exit ? [x.pending_exit[0], Math.trunc(x.pending_exit[1])] : null, writable: true, enumerable: false });
    return p;
  });
  var pl = d.pendings || (d.pending ? [d.pending] : []);
  this.pendings = pl.map(function (x) { return { signal: x.signal, created: x.created, ctx: GuardContext(x.ctx), ready: x.ready === undefined ? x.created : x.ready }; });
  this.trades = d.trades || []; this.equity_curve = d.equity_curve || []; this.rejections = d.rejections || 0;
  this.rejection_reasons = d.rejection_reasons || {}; this.next_id = d.next_id || 1; this.guard.kill_switch = !!d.kill_switch;
  this.data_kind = d.data_kind === undefined ? null : d.data_kind;
  if (d.mode && d.mode !== this.mode) throw ProvenanceError('Estado guardado de modo ' + d.mode + ' no puede cargarse en una cuenta ' + this.mode);
};

// ---------------------------------------------------------------- motor (engine.py)
var GAP_LOOKBACK = 12, MAX_TOLERATED_MISSING = 2;
function Runner(strategy, sim, opts) {
  opts = opts || {};
  return { strategy: strategy, sim: sim, validated: opts.validated === undefined ? true : opts.validated,
           degraded: !!opts.degraded, experimental: !!opts.experimental };
}
function gapFlags(base) {
  var flags = new Array(base.length).fill(false);
  for (var i = 1; i < base.length; i++) {
    var prev = base[i - 1].ts, cur = base[i].ts, missing = floordiv(cur - prev, 300) - 1;
    if (missing > MAX_TOLERATED_MISSING && !isExpectedGap(prev, cur)) flags[i] = true;
  }
  return flags;
}
function recentGap(flags, i) { for (var j = Math.max(0, i - GAP_LOOKBACK + 1); j <= i; j++) if (flags[j]) return true; return false; }
function marketShock(fs, i) {
  var f = fs.frames.M5, ar = f.atr_ratio[i], a = i > 0 ? f.atr14[i - 1] : null;
  if (ar !== null && ar !== undefined && ar > 3.0) return [true, 'volatilidad M5 ' + pyFmt(ar, '.1f') + '× su media'];
  if (a) {
    var rng = f.h[i] - f.l[i];
    if (rng > 4.0 * a) return [true, 'vela M5 de ' + pyFmt(rng, '.2f') + ' USD (> 4× ATR ' + pyFmt(a, '.2f') + ')'];
    var gap = Math.abs(f.o[i] - f.c[i - 1]);
    if (gap > 3.0 * a && !isExpectedGap(fs.base[i - 1].ts, fs.base[i].ts)) return [true, 'salto de ' + pyFmt(gap, '.2f') + ' USD entre velas (> 3× ATR)'];
  }
  return [false, ''];
}
function backtestContext(fs, flags) {
  return function (runner, i, now) {
    var ctx = GuardContext({ short_term: runner.strategy.short_term, strategy_validated: runner.validated, strategy_degraded: runner.degraded });
    ctx.market_open = marketOpen(now);
    if (recentGap(flags, i)) { ctx.data_ok = false; ctx.data_issues = ['faltan velas en la última hora']; }
    var sh = marketShock(fs, i); ctx.abnormal = sh[0]; ctx.abnormal_reason = sh[1];
    return ctx;
  };
}
function Engine(runners, contextBuilder, newsFn, observers) {
  this.runners = runners; this.context_builder = contextBuilder; this.news_fn = newsFn || null; this.observers = observers || [];
}
Engine.prototype.step = function (fs, i) {
  var bar = fs.base[i], now = bar.ts + 300, news = this.news_fn ? !!this.news_fn(bar.ts) : false, seen = [];
  for (var a = 0; a < this.runners.length; a++) {
    var s = this.runners[a].sim;
    if (seen.indexOf(s) < 0) { seen.push(s); s.on_bar(bar, news); }
  }
  this.observers.forEach(function (ob) { ob.on_bar(bar); });
  for (var b = 0; b < this.runners.length; b++) {
    var r = this.runners[b], st = r.strategy;
    if (r.sim.busy || !fs.event(st.decision_tf, i)) continue;
    var mv = fs.view(st.tfs, i);
    if (!mv) continue;
    var sig = st.evaluate(mv, now);
    if (!sig) continue;
    r.sim.submit(sig, now, this.context_builder(r, i, now));
  }
};

// ---------------------------------------------------------------- seguimiento experimental (experiments.py)
var MAX_RECORDS = 5000, EVALUABLE_EXCLUDE = { datos: 1 };
function ruleCategory(code) { return (RULES[code] || ['otro', code])[0]; }
function _sortedUnique(arr) { return Object.keys(arr.reduce(function (o, x) { o[x] = 1; return o; }, {})).sort(); }
function CounterfactualTracker(costModel, instrument, opts) {
  opts = opts || {};
  this.costs = new Costs(costModel, instrument);
  this.latency_sec = opts.latency_sec || 0; this.exit_lead_sec = opts.exit_lead_sec === undefined ? 1800 : opts.exit_lead_sec;
  this.base_tf = opts.base_tf || 300; this.ready_floor = 0; this.records = []; this.not_evaluable = {};
  this.last_bar_ts = null; this.next_id = 1; this._keys = {};
}
CounterfactualTracker.prototype.on_reject = function (sig, decidedAt, codes, reasons, stage, ready, dataSource) {
  var dataCodes = codes.filter(function (c) { return EVALUABLE_EXCLUDE[ruleCategory(c)]; });
  if (!codes.length || dataCodes.length) {
    var key0 = dataCodes.length ? dataCodes[0] : 'SIN_CODIGO';
    this.not_evaluable[key0] = (this.not_evaluable[key0] || 0) + 1;
    return;
  }
  var key = [sig.strategy, sig.side, Math.trunc(sig.ts), stage].join('|');
  if (this._keys[key]) return;
  this._keys[key] = 1;
  var effective = _sortedUnique(codes.filter(function (c) { return ruleCategory(c) !== 'validación'; }));
  this.records.push({
    id: this.next_id, strategy: sig.strategy, side: sig.side, decided_at: Math.trunc(decidedAt),
    ready: Math.trunc(Math.max(ready, decidedAt + this.latency_sec, this.ready_floor)), stage: stage, ref: sig.ref_price,
    stop: sig.stop, target: sig.target, max_hold_sec: sig.max_hold_sec, close_eod: sig.close_eod, codes: _sortedUnique(codes),
    effective_codes: effective, unique_code: effective.length === 1 ? effective[0] : null,
    reasons: reasons.map(function (r) { return r.slice(0, 160); }).slice(0, 6), data_source: dataSource,
    status: 'pendiente', entry_ts: null, entry_price: null, loss_per_unit: null, exit_ts: null, exit_price: null,
    exit_reason: null, r: null, mfe_r: 0.0, mae_r: 0.0, pending_exit: null
  });
  this.next_id += 1;
  if (this.records.length > MAX_RECORDS) this.records = this.records.slice(this.records.length - MAX_RECORDS);
};
CounterfactualTracker.prototype.ready_time = function (d) { return Math.max(d + this.latency_sec, this.ready_floor); };
CounterfactualTracker.prototype.on_bar = function (bar) {
  var self = this;
  if (this.last_bar_ts !== null && bar.ts - this.last_bar_ts > 3 * this.base_tf && !isExpectedGap(this.last_bar_ts, bar.ts, this.base_tf))
    this.records.forEach(function (r) { if (r.status === 'pendiente' || r.status === 'abierta') { r.status = 'interrumpida'; r.exit_reason = 'faltan velas (calidad de datos)'; } });
  this.last_bar_ts = bar.ts;
  this.records.forEach(function (r) {
    if (r.status === 'pendiente') self._try_open(r, bar);
    if (r.status === 'abierta') self._manage(r, bar);
  });
};
CounterfactualTracker.prototype._try_open = function (r, bar) {
  if (bar.ts < r.ready) return;
  if (bar.ts - r.ready > 2 * this.base_tf || !marketOpen(bar.ts)) { r.status = 'vencida'; r.exit_reason = 'sin precio válido poco después de la decisión'; return; }
  var side = r.side, c = this.costs, m = c.m, entry = c.entry_price(side, bar.o, bar.ts), stopDist = (entry - r.stop) * side;
  if (stopDist <= 0 || (r.target - entry) * side <= 0) { r.status = 'vencida'; r.exit_reason = 'el precio ya había superado el stop u objetivo'; return; }
  var loss = stopDist + m.slippage_stop + c.commission_per_unit() + c.worst_swap_per_unit(side, r.decided_at, r.max_hold_sec, r.close_eod);
  r.status = 'abierta'; r.entry_ts = bar.ts; r.entry_price = entry; r.loss_per_unit = loss; r.spread_entry = c.spread_at(bar.ts);
};
CounterfactualTracker.prototype._manage = function (r, bar) {
  var side = r.side, c = this.costs, m = c.m, hs = c.spread_at(bar.ts) / 2, entry = r.entry_price, loss = r.loss_per_unit;
  var openedNow = r.entry_ts === bar.ts, eso = bar.o - side * hs;
  var best = (side > 0 ? bar.h : bar.l) - side * hs, worst = (side > 0 ? bar.l : bar.h) - side * hs;
  r.mfe_r = Math.max(r.mfe_r, (best - entry) * side / loss);
  r.mae_r = Math.min(r.mae_r, (worst - entry) * side / loss);
  if (r.pending_exit && bar.ts >= r.pending_exit[1] && !openedNow) return this._close(r, eso - side * m.slippage_market_exit, bar.ts, r.pending_exit[0]);
  if (!openedNow) {
    if ((eso - r.stop) * side <= 0) return this._close(r, eso - side * m.slippage_stop, bar.ts, 'stop (gap de apertura)');
    if ((eso - r.target) * side >= 0) return this._close(r, eso, bar.ts, 'objetivo (gap de apertura)');
  }
  if ((worst - r.stop) * side <= 0) return this._close(r, c.stop_fill(side, r.stop), bar.ts + this.base_tf, 'stop');
  if ((best - r.target) * side >= 0) return this._close(r, r.target, bar.ts + this.base_tf, 'objetivo');
  if (r.pending_exit) return;
  var closeT = bar.ts + this.base_tf, reason = null;
  if (closeT - r.entry_ts >= r.max_hold_sec) reason = 'tiempo máximo';
  else if (r.close_eod && nearSessionEnd(closeT + this.exit_lead_sec)) reason = 'fin de jornada';
  else if (beforeWeekend(closeT + this.exit_lead_sec)) reason = 'cierre antes del fin de semana';
  if (reason) r.pending_exit = [reason, this.ready_time(closeT)];
};
CounterfactualTracker.prototype._close = function (r, exitPrice, exitTs, reason) {
  var side = r.side, c = this.costs, swap = c.swap(side, 1.0, r.entry_ts, exitTs);
  var net = (exitPrice - r.entry_price) * side - c.commission_per_unit() + swap;
  r.status = 'cerrada'; r.exit_ts = exitTs; r.exit_price = exitPrice; r.exit_reason = reason; r.r = net / r.loss_per_unit;
  r.net_per_oz = net; r.pending_exit = null;
};
CounterfactualTracker.prototype.closed = function () { return this.records.filter(function (r) { return r.status === 'cerrada'; }); };
CounterfactualTracker.prototype.counts = function () {
  var out = {}, ne = this.not_evaluable;
  this.records.forEach(function (r) { out[r.status] = (out[r.status] || 0) + 1; });
  out.no_evaluables = pySum(Object.keys(ne).map(function (k) { return ne[k]; }));
  return out;
};
CounterfactualTracker.prototype.to_dict = function () { return { records: this.records, not_evaluable: this.not_evaluable, last_bar_ts: this.last_bar_ts, next_id: this.next_id }; };
CounterfactualTracker.prototype.load_dict = function (d) {
  this.records = d.records || []; this.not_evaluable = d.not_evaluable || {};
  this.last_bar_ts = d.last_bar_ts === undefined ? null : d.last_bar_ts; this.next_id = d.next_id || this.records.length + 1;
  var keys = {}; this.records.forEach(function (r) { keys[[r.strategy, r.side, r.decided_at, r.stage].join('|')] = 1; }); this._keys = keys;
};

// ===== 07_stats.js =====
/* 07_stats.js — evaluation.py, metrics.py, backtest.py (validación fuera de muestra y deterioro) */

// ---------------------------------------------------------------- random.Random de Python (MT19937, idéntico)
function PyRandom(seed) {
  this.mt = new Uint32Array(624); this.mti = 625;
  var key = [], s = Math.abs(seed);
  if (s === 0) key = [0];
  while (s > 0) { key.push(s % 4294967296); s = Math.floor(s / 4294967296); }
  this._initByArray(key);
}
PyRandom.prototype._initGenrand = function (s) {
  var mt = this.mt; mt[0] = s >>> 0;
  for (var i = 1; i < 624; i++) {
    var p = mt[i - 1] ^ (mt[i - 1] >>> 30);
    mt[i] = (Math.imul(1812433253, p) + i) >>> 0;
  }
  this.mti = 624;
};
PyRandom.prototype._initByArray = function (key) {
  this._initGenrand(19650218);
  var mt = this.mt, i = 1, j = 0, k = Math.max(624, key.length);
  for (; k; k--) {
    var p = mt[i - 1] ^ (mt[i - 1] >>> 30);
    mt[i] = ((mt[i] ^ Math.imul(p, 1664525)) + key[j] + j) >>> 0;
    i++; j++;
    if (i >= 624) { mt[0] = mt[623]; i = 1; }
    if (j >= key.length) j = 0;
  }
  for (k = 623; k; k--) {
    var q = mt[i - 1] ^ (mt[i - 1] >>> 30);
    mt[i] = ((mt[i] ^ Math.imul(q, 1566083941)) - i) >>> 0;
    i++;
    if (i >= 624) { mt[0] = mt[623]; i = 1; }
  }
  mt[0] = 0x80000000;
};
PyRandom.prototype.genrand = function () {
  var mt = this.mt, y, kk;
  if (this.mti >= 624) {
    for (kk = 0; kk < 624 - 397; kk++) { y = (mt[kk] & 0x80000000) | (mt[kk + 1] & 0x7fffffff); mt[kk] = mt[kk + 397] ^ (y >>> 1) ^ (y & 1 ? 0x9908b0df : 0); }
    for (; kk < 623; kk++) { y = (mt[kk] & 0x80000000) | (mt[kk + 1] & 0x7fffffff); mt[kk] = mt[kk - 227] ^ (y >>> 1) ^ (y & 1 ? 0x9908b0df : 0); }
    y = (mt[623] & 0x80000000) | (mt[0] & 0x7fffffff); mt[623] = mt[396] ^ (y >>> 1) ^ (y & 1 ? 0x9908b0df : 0);
    this.mti = 0;
  }
  y = mt[this.mti++];
  y ^= (y >>> 11); y ^= (y << 7) & 0x9d2c5680; y ^= (y << 15) & 0xefc60000; y ^= (y >>> 18);
  return y >>> 0;
};
PyRandom.prototype.getrandbits = function (k) { return this.genrand() >>> (32 - k); };   // k <= 32
PyRandom.prototype.randbelow = function (n) {
  var k = n.toString(2).length, r = this.getrandbits(k);
  while (r >= n) r = this.getrandbits(k);
  return r;
};
PyRandom.prototype.choice = function (seq) { return seq[this.randbelow(seq.length)]; };

// ---------------------------------------------------------------- evaluación estadística (evaluation.py)
var EVAL_MIN_N = 150, EVAL_ALPHA = 0.05, EVAL_BOOT = 2000, EVAL_SEED = 20261210;
function _mean(xs) { return xs.length ? pySum(xs) / xs.length : 0.0; }
function blockBootstrap(records, b, seed) {
  b = b || EVAL_BOOT; seed = seed || EVAL_SEED;
  var days = {}, order = [];
  records.forEach(function (r) { var k = tradingDayKey(r.decided_at); if (!days[k]) { days[k] = []; order.push(k); } days[k].push(r.r); });
  var groups = order.map(function (k) { return days[k]; });
  if (!groups.length) return [];
  var rng = new PyRandom(seed), out = [];
  for (var i = 0; i < b; i++) {
    var sample = [];
    for (var j = 0; j < groups.length; j++) { var gch = rng.choice(groups); for (var q = 0; q < gch.length; q++) sample.push(gch[q]); }
    out.push(_mean(sample));
  }
  return out.sort(function (a, c) { return a - c; });
}
function describeRecords(records) {
  var rs = records.map(function (r) { return r.r; }), n = rs.length;
  if (!n) return { n: 0 };
  var boots = blockBootstrap(records), lo = boots[Math.trunc(0.025 * boots.length)], hi = boots[Math.trunc(0.975 * boots.length) - 1];
  var pPos = boots.filter(function (m) { return m <= 0; }).length / boots.length;
  var pNeg = boots.filter(function (m) { return m >= 0; }).length / boots.length;
  var srt = rs.slice().sort(function (a, b) { return a - b; }), days = {};
  records.forEach(function (r) { days[tradingDayKey(r.decided_at)] = 1; });
  return { n: n, days: Object.keys(days).length, mean_r: pyRound(_mean(rs), 4), median_r: pyRound(srt[floordiv(n, 2)], 4),
           win_rate: pyRound(rs.filter(function (x) { return x > 0; }).length / n * 100, 1),
           ci95: [pyRound(lo, 4), pyRound(hi, 4)], p_pos: pPos, p_neg: pNeg };
}
function holm(pvals) {
  var items = Object.keys(pvals).map(function (k) { return [k, pvals[k]]; }).sort(function (a, b) { return a[1] - b[1]; });
  var m = items.length, out = {}, running = 0.0;
  items.forEach(function (kv, i) { running = Math.max(running, Math.min(1.0, (m - i) * kv[1])); out[kv[0]] = running; });
  return out;
}
function evaluateRecords(records, state, now, minN) {
  minN = minN || EVAL_MIN_N;
  state = Object.assign({}, state || {});
  var closed = records.filter(function (r) { return r.status === 'cerrada' && r.r !== null && r.r !== undefined; });
  var byCode = {}, codeOrder = [];
  closed.forEach(function (r) { if (r.unique_code) { if (!byCode[r.unique_code]) { byCode[r.unique_code] = []; codeOrder.push(r.unique_code); } byCode[r.unique_code].push(r); } });
  var onlyValidation = closed.filter(function (r) { return !(r.effective_codes && r.effective_codes.length); });
  var rows = {}, rowOrder = [];
  codeOrder.forEach(function (code) {
    var d = describeRecords(byCode[code]), row = { code: code, category: (RULES[code] || ['otro', code])[0], name: (RULES[code] || ['', code])[1] };
    Object.keys(d).forEach(function (k) { row[k] = d[k]; });
    rows[code] = row; rowOrder.push(code);
  });
  var pp = {}, pn = {};
  rowOrder.forEach(function (c) { if (rows[c].n >= minN) { pp[c] = rows[c].p_pos; pn[c] = rows[c].p_neg; } });
  var adjPos = holm(pp), adjNeg = holm(pn), hist = state.proposals || {}, proposals = [];
  rowOrder.forEach(function (code) {
    var v = rows[code], cat = v.category;
    if (v.n < minN) { v.verdict = 'evidencia insuficiente (' + v.n + '/' + minN + ')'; return; }
    v.p_pos_holm = pyRound(adjPos[code], 4); v.p_neg_holm = pyRound(adjNeg[code], 4);
    if (adjNeg[code] < EVAL_ALPHA) v.verdict = 'protege: las operaciones que bloqueó habrían perdido';
    else if (adjPos[code] < EVAL_ALPHA) {
      if (cat === 'riesgo') v.verdict = 'habría ganado, pero es una regla de RIESGO: no se ajusta (sólo informativo)';
      else if (cat === 'validación') v.verdict = 'habría ganado: revisar con una nueva validación fuera de muestra';
      else {
        v.verdict = 'posible exceso de restricción';
        var h = hist[code], status;
        if (!h) { hist[code] = { first_seen: now === undefined ? null : now, stats: { n: v.n, mean_r: v.mean_r, ci95: v.ci95 } }; status = 'pendiente de confirmación en un período posterior'; }
        else {
          var later = byCode[code].filter(function (r) { return now === undefined || now === null || r.decided_at > (h.first_seen || 0); });
          var dl = describeRecords(later);
          status = (dl.n >= minN && dl.ci95[0] > 0) ? 'CONFIRMADA: lista para revisión humana'
            : 'pendiente de confirmación (' + (dl.n || 0) + '/' + minN + ' experimentos nuevos)';
        }
        proposals.push({ code: code, name: v.name, status: status,
          text: 'Revisar «' + v.name + '»: las oportunidades bloqueadas sólo por esta regla habrían dado ' + pyFmt(v.mean_r, '+.2f') +
            ' R de media (IC95 ' + pyFmt(v.ci95[0], '+.2f') + ' a ' + pyFmt(v.ci95[1], '+.2f') + ', n=' + v.n + '). ' +
            'No se aplica automáticamente: requiere confirmación, aprobación humana y nueva validación.' });
      }
    } else v.verdict = 'sin diferencia significativa';
  });
  state.proposals = hist;
  return [{ rows: rowOrder.map(function (c) { return rows[c]; }).sort(function (a, b) { return b.n - a.n; }),
            only_validation: describeRecords(onlyValidation), closed: closed.length, min_n: minN, proposals: proposals,
            method: 'bloqueo único · R neto con costos y demora · bootstrap por días (2000) · Holm · n≥150',
            auto_changes: false }, state];
}

// ---------------------------------------------------------------- métricas (metrics.py), siempre netas de costos
function computeMetrics(trades, initial) {
  var n = trades.length, nets = trades.map(function (t) { return t.net_pnl; }), rs = trades.map(function (t) { return t.r_multiple; });
  var wins = nets.filter(function (x) { return x > 0; }), losses = nets.filter(function (x) { return x <= 0; });
  var gp = pySum(wins), gl = -pySum(losses), net = pySum(nets);
  var eq = initial, peak = initial, maxDd = 0.0, maxDdPct = 0.0;
  nets.forEach(function (x) { eq += x; peak = Math.max(peak, eq); var dd = peak - eq; maxDd = Math.max(maxDd, dd); maxDdPct = Math.max(maxDdPct, peak ? dd / peak * 100 : 0); });
  var cum = 0.0, pk = 0.0, ddR = 0.0;
  rs.forEach(function (r) { cum += r; pk = Math.max(pk, cum); ddR = Math.max(ddR, pk - cum); });
  var meanR = n ? pySum(rs) / n : 0.0;
  var sdR = n > 1 ? Math.sqrt(pySum(rs.map(function (r) { return (r - meanR) * (r - meanR); })) / (n - 1)) : 0.0;
  var seR = n > 1 ? sdR / Math.sqrt(n) : Infinity;
  var avgWin = wins.length ? gp / wins.length : 0.0, avgLoss = losses.length ? gl / losses.length : 0.0;
  var costs = { spread: pySum(trades.map(function (t) { return t.spread_cost; })), slippage: pySum(trades.map(function (t) { return t.slippage_cost; })),
                commission: pySum(trades.map(function (t) { return t.commission; })), swap: -pySum(trades.map(function (t) { return t.swap; })) };
  costs.total = pySum([costs.spread, costs.slippage, costs.commission, costs.swap]);
  return { trades: n, wins: wins.length, losses: losses.length, win_rate: n ? wins.length / n * 100 : 0.0, net_profit: net,
    gross_profit_before_costs: pySum(trades.map(function (t) { return t.gross_pnl; })), return_pct: initial ? net / initial * 100 : 0.0,
    profit_factor: gl > 0 ? gp / gl : (gp > 0 ? Infinity : 0.0), expectancy_usd: n ? net / n : 0.0, expectancy_r: meanR, sd_r: sdR,
    t_stat: (n > 1 && seR > 0 && seR !== Infinity) ? meanR / seR : 0.0, lcb_r: n > 1 ? meanR - seR : -1.0,
    avg_win: avgWin, avg_loss: avgLoss, payoff: avgLoss > 0 ? avgWin / avgLoss : 0.0, max_dd_usd: maxDd, max_dd_pct: maxDdPct,
    max_dd_r: ddR, costs: costs };
}
function cleanMetrics(m) {
  var out = {};
  Object.keys(m).forEach(function (k) {
    var v = m[k];
    if (v && typeof v === 'object' && !Array.isArray(v)) out[k] = cleanMetrics(v);
    else if (typeof v === 'number' && !isFinite(v)) out[k] = null;
    else if (typeof v === 'number' && !Number.isInteger(v)) out[k] = pyRound(v, 4);
    else out[k] = v;
  });
  return out;
}

// ---------------------------------------------------------------- validación (backtest.py)
function runBacktest(fs, strategy, limits, instrument, costs, o) {
  o = o || {};
  var start = o.start || 0, end = (o.end === undefined || o.end === null) ? fs.base.length : o.end;
  var flags = o.flags || gapFlags(fs.base), lat = o.latency_sec === undefined ? 600 : o.latency_sec;
  var sim = new Simulator(o.name || 'backtest', limits, instrument, costs, { journal: o.journal || new Journal(null, 20000),
    log_rejections: o.log_rejections === undefined ? true : o.log_rejections, latency_sec: lat, exit_lead_sec: lat ? 1800 : 0 });
  var eng = new Engine([Runner(strategy, sim, { validated: o.validated === undefined ? true : o.validated })], backtestContext(fs, flags));
  for (var i = start; i < end; i++) eng.step(fs, i);
  if (end > start) sim.force_close(fs.base[end - 1]);
  return sim;
}
var CRITERIA = Object.freeze({ oos_fraction: 0.4, folds: 4, min_trades: 30, min_expectancy_r: 0.05, min_profit_factor: 1.15,
  max_dd_r: 12.0, min_positive_folds: 0.6, max_decay: 0.5 });
function validateStrategy(fs, strategy, limits, costs, criteria, flags, latencySec) {
  var c = criteria || CRITERIA; flags = flags || gapFlags(fs.base); latencySec = latencySec === undefined ? 600 : latencySec;
  var n = fs.base.length, split = Math.trunc(n * (1 - c.oos_fraction));
  var common = function (s, e) { return { start: s, end: e, flags: flags, log_rejections: false, latency_sec: latencySec }; };
  var isSim = runBacktest(fs, strategy, limits, FRACTIONAL_INSTRUMENT, costs, common(0, split));
  var oosSim = runBacktest(fs, strategy, limits, FRACTIONAL_INSTRUMENT, costs, common(split, n));
  var mIs = computeMetrics(isSim.trades, limits.initial_capital), mOos = computeMetrics(oosSim.trades, limits.initial_capital);
  var folds = [], size = floordiv(n, c.folds);
  for (var k = 0; k < c.folds; k++) {
    var s = runBacktest(fs, strategy, limits, FRACTIONAL_INSTRUMENT, costs, common(k * size, k < c.folds - 1 ? (k + 1) * size : n));
    var fm = computeMetrics(s.trades, limits.initial_capital);
    folds.push({ fold: k + 1, trades: fm.trades, expectancy_r: pyRound(fm.expectancy_r, 4), net_profit: pyRound(fm.net_profit, 2) });
  }
  var active = folds.filter(function (f) { return f.trades >= 5; });
  var posFrac = active.length ? active.filter(function (f) { return f.expectancy_r > 0; }).length / active.length : 0.0;
  var fails = [];
  if (mOos.trades < c.min_trades) fails.push('Pocas operaciones fuera de muestra (' + mOos.trades + ' < ' + c.min_trades + ')');
  if (mOos.expectancy_r < c.min_expectancy_r) fails.push('Expectativa neta OOS ' + pyFmt(mOos.expectancy_r, '+.3f') + ' R < ' + pyStr(c.min_expectancy_r) + ' R');
  var pf = mOos.profit_factor;
  if (pf === null || (isFinite(pf) && pf < c.min_profit_factor)) fails.push('Factor de beneficio OOS ' + pyFmt(pf, '.2f') + ' < ' + pyStr(c.min_profit_factor));
  if (mOos.max_dd_r > c.max_dd_r) fails.push('Drawdown OOS ' + pyFmt(mOos.max_dd_r, '.1f') + ' R > ' + pyStr(c.max_dd_r) + ' R');
  if (!active.length) fails.push('Ningún tramo walk-forward tiene operaciones suficientes (≥5) para evaluar estabilidad');
  else if (posFrac < c.min_positive_folds) fails.push('Sólo ' + pyFmt(posFrac, '.0%') + ' de los tramos walk-forward son positivos (< ' + pyFmt(c.min_positive_folds, '.0%') + ')');
  if (mIs.expectancy_r <= 0) fails.push('Expectativa negativa también dentro de muestra');
  else if (mOos.expectancy_r < mIs.expectancy_r * c.max_decay) fails.push('Deterioro fuerte entre dentro y fuera de muestra (posible sobreajuste)');
  var info = strategy.info(), srcs = {};
  srcs[fs.base[0].src] = 1; srcs[fs.base[n - 1].src] = 1;
  return Object.assign(info, {
    data_kind: fs.kind, data_sources: Object.keys(srcs).sort(), cost_origin: costs.origin,
    measured_in: 'R (simulación fraccional, neta de costos)', execution_latency_sec: latencySec, passed: !fails.length,
    reasons: fails.length ? fails : ['Cumple todos los criterios de evidencia fuera de muestra'],
    score: mOos.trades > 1 ? pyRound(mOos.lcb_r, 4) : null, in_sample: cleanMetrics(mIs), out_of_sample: cleanMetrics(mOos),
    folds: folds, positive_folds: pyRound(posFrac, 3), oos_rejections: oosSim.rejections, oos_trades: oosSim.trades,
    period: { start: fs.base[0].ts, split: split < n ? fs.base[split].ts : null, end: fs.base[n - 1].ts } });
}
function selectStrategy(reports) {
  var ok = reports.filter(function (r) { return r.passed; });
  if (!ok.length) return null;
  var best = ok[0];
  ok.forEach(function (r) { var a = r.score === null ? -1e9 : r.score, b = best.score === null ? -1e9 : best.score; if (a > b) best = r; });
  return best;
}
function degradation(trades, baselineR, window, zLimit, maxDdR) {
  window = window || 20; zLimit = zLimit === undefined ? -2.0 : zLimit; maxDdR = maxDdR === undefined ? 8.0 : maxDdR;
  var rs = trades.map(function (t) { return t.r_multiple; }).slice(-window);
  if (rs.length < window) return [false, 'Muestra reciente insuficiente (' + rs.length + '/' + window + ' operaciones)'];
  var mean = pySum(rs) / rs.length;
  var sd = Math.sqrt(pySum(rs.map(function (r) { return (r - mean) * (r - mean); })) / (rs.length - 1));
  var se = sd > 0 ? sd / Math.sqrt(rs.length) : 1e-9, z = (mean - baselineR) / se, cum = 0, pk = 0, dd = 0;
  rs.forEach(function (r) { cum += r; pk = Math.max(pk, cum); dd = Math.max(dd, pk - cum); });
  if (mean < 0 && z < zLimit) return [true, 'Expectativa reciente ' + pyFmt(mean, '+.2f') + ' R muy inferior a la validada ' + pyFmt(baselineR, '+.2f') + ' R (z=' + pyFmt(z, '.1f') + ')'];
  if (dd > maxDdR) return [true, 'Drawdown reciente ' + pyFmt(dd, '.1f') + ' R supera ' + pyStr(maxDdR) + ' R'];
  return [false, 'Sin deterioro (reciente ' + pyFmt(mean, '+.2f') + ' R vs validada ' + pyFmt(baselineR, '+.2f') + ' R)'];
}

// ===== 08_news.js =====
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

// ===== 09_paper.js =====
/* 09_paper.js — store.py (en memoria, se guarda comprimido en Google Drive), snapshot.py (panel),
 * notify.py (Telegram) y paper.py + run_cycle_once (un ciclo cada 5 minutos).
 * Paper trading: datos REALES, operaciones 100% simuladas. No existe código para operar con dinero real.
 */
var SIMULATION_ONLY = true;

// ---------------------------------------------------------------- SHA-256 (para huellas de avisos y orígenes)
function sha256Hex(text) {
  var bytes = unescape(encodeURIComponent(String(text))), l = bytes.length, words = [], i;
  for (i = 0; i < l; i++) words[i >> 2] |= (bytes.charCodeAt(i) & 0xff) << (24 - (i % 4) * 8);
  words[l >> 2] |= 0x80 << (24 - (l % 4) * 8);
  words[((l + 8 >> 6) + 1) * 16 - 1] = l * 8;
  var K = [], H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  var primes = [], n = 2;
  while (primes.length < 64) { var p = true; for (var d = 2; d * d <= n; d++) if (n % d === 0) { p = false; break; } if (p) primes.push(n); n++; }
  primes.forEach(function (q, k) { K[k] = (Math.pow(q, 1 / 3) % 1) * 4294967296 | 0; });
  for (i = 0; i < words.length; i += 16) {
    var w = [], a = H[0], b = H[1], c = H[2], dd = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
    for (var j = 0; j < 64; j++) {
      if (j < 16) w[j] = words[i + j] | 0;
      else {
        var x = w[j - 15], y = w[j - 2];
        w[j] = (((x >>> 7 | x << 25) ^ (x >>> 18 | x << 14) ^ (x >>> 3)) + w[j - 7] + ((y >>> 17 | y << 15) ^ (y >>> 19 | y << 13) ^ (y >>> 10)) + w[j - 16]) | 0;
      }
      var t1 = (h + ((e >>> 6 | e << 26) ^ (e >>> 11 | e << 21) ^ (e >>> 25 | e << 7)) + ((e & f) ^ (~e & g)) + K[j] + w[j]) | 0;
      var t2 = (((a >>> 2 | a << 30) ^ (a >>> 13 | a << 19) ^ (a >>> 22 | a << 10)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      h = g; g = f; f = e; e = (dd + t1) | 0; dd = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    H = [H[0] + a, H[1] + b, H[2] + c, H[3] + dd, H[4] + e, H[5] + f, H[6] + g, H[7] + h].map(function (v) { return v | 0; });
  }
  return H.map(function (v) { return ('00000000' + (v >>> 0).toString(16)).slice(-8); }).join('');
}
function pySlice(s, n) { var a = Array.from(String(s)); return a.length <= n ? String(s) : a.slice(0, n).join(''); }
function pyLen(s) { return Array.from(String(s)).length; }

// ---------------------------------------------------------------- almacenamiento (store.py)
function Store(data, purpose) {
  purpose = purpose || 'real';
  data = data || {};
  this.kv = data.kv || {}; this.candles = {}; this.decisionsList = data.decisions || []; this.fetchLog = data.fetch_log || [];
  this.next_decision_id = data.next_decision_id || 1; this.next_fetch_id = data.next_fetch_id || 1;
  var self = this;
  Object.keys(data.candles || {}).forEach(function (tf) { self.candles[tf] = Store.unpackCandles(data.candles[tf]); });
  var existing = this.get('db_purpose');
  if (existing === null) this.put('db_purpose', purpose);
  else if (existing !== purpose) throw ProvenanceError('La base es de propósito ' + existing + ', no ' + purpose);
  this.purpose = purpose;
}
Store.packCandles = function (cs) {
  var srcs = [], idx = {};
  var rows = cs.map(function (c) { if (idx[c.src] === undefined) { idx[c.src] = srcs.length; srcs.push(c.src); } return [c.ts, c.o, c.h, c.l, c.c, c.v, idx[c.src], c.fetched_at]; });
  return { srcs: srcs, rows: rows };
};
Store.unpackCandles = function (p) { return p.rows.map(function (r) { return { ts: r[0], o: r[1], h: r[2], l: r[3], c: r[4], v: r[5], src: p.srcs[r[6]], fetched_at: r[7] }; }); };
Store.prototype.toData = function () {
  var self = this, c = {};
  Object.keys(this.candles).forEach(function (tf) { c[tf] = Store.packCandles(self.candles[tf]); });
  return { kv: this.kv, candles: c, decisions: this.decisionsList, fetch_log: this.fetchLog, next_decision_id: this.next_decision_id, next_fetch_id: this.next_fetch_id };
};
Store.prototype.put = function (key, value) { this.kv[key] = value === undefined ? null : clone(value); };
Store.prototype.get = function (key, def) { return (key in this.kv) ? clone(this.kv[key]) : (def === undefined ? null : def); };
Store.prototype.upsert_candles = function (tf, candles) {
  if (!candles.length) return;
  var kind = checkUniform(candles);
  if (this.purpose === 'real' && kind === SYNTHETIC) throw ProvenanceError('La base real no acepta datos sintéticos');
  var cur = this.candles[tf] || [];
  if (cur.length && kindOf(cur[0].src) !== kind) throw ProvenanceError(tf + ': la base ya tiene datos ' + kindOf(cur[0].src) + '; no se mezclan con ' + kind);
  var map = {}; cur.forEach(function (c) { map[c.ts] = c; });
  candles.forEach(function (c) { map[c.ts] = { ts: c.ts, o: c.o, h: c.h, l: c.l, c: c.c, v: c.v, src: c.src, fetched_at: c.fetched_at }; });
  this.candles[tf] = Object.keys(map).map(Number).sort(function (a, b) { return a - b; }).map(function (t) { return map[t]; });
};
Store.prototype.load_candles = function (tf, limit) { var cs = this.candles[tf] || []; return cs.slice(-(limit || 20000)).map(function (c) { return Object.assign({}, c); }); };
Store.prototype.count_candles = function (tf) { return (this.candles[tf] || []).length; };
Store.prototype.add_fetch_log = function (entry) { this.fetchLog.push({ id: this.next_fetch_id++, entry: clone(entry) }); };
Store.prototype.fetch_log = function (limit) { return this.fetchLog.slice(-(limit || 50)).reverse().map(function (x) { return clone(x.entry); }); };
Store.prototype.add_decision = function (d) { this.decisionsList.push({ id: this.next_decision_id++, ts: d.ts, kind: d.kind, strategy: d.strategy, message: d.message, data: clone(d.data) }); };
Store.prototype.decisions = function (limit, kind) {
  var l = kind ? this.decisionsList.filter(function (d) { return d.kind === kind; }) : this.decisionsList;
  return l.slice(-(limit || 200)).reverse().map(function (d) { return { ts: d.ts, kind: d.kind, strategy: d.strategy, message: d.message, data: clone(d.data) }; });
};
Store.prototype.decisions_since = function (lastId, limit) {
  return this.decisionsList.filter(function (d) { return d.id > lastId; }).slice(0, limit || 500).map(function (d) { return clone(d); });
};
Store.prototype.last_decision_id = function () { var l = this.decisionsList; return l.length ? l[l.length - 1].id : 0; };
Store.prototype.prune = function (keepDecisions, keepFetch, keepCandles) {
  keepDecisions = keepDecisions || 3000; keepFetch = keepFetch || 300; keepCandles = keepCandles || { M5: 9000, H1: 3000 };
  var maxD = this.last_decision_id();
  this.decisionsList = this.decisionsList.filter(function (d) { return d.id > maxD - keepDecisions; });
  var maxF = this.fetchLog.length ? this.fetchLog[this.fetchLog.length - 1].id : 0;
  this.fetchLog = this.fetchLog.filter(function (x) { return x.id > maxF - keepFetch; });
  var self = this;
  Object.keys(keepCandles).forEach(function (tf) { if (self.candles[tf]) self.candles[tf] = self.candles[tf].slice(-keepCandles[tf]); });
};

// ---------------------------------------------------------------- panel (snapshot.py)
var LIMIT_FIELDS = ['initial_capital', 'risk_per_trade_pct', 'daily_loss_pct', 'weekly_loss_pct', 'max_open_positions', 'max_consecutive_losses',
  'max_trades_per_day', 'max_total_drawdown_pct', 'max_spread_mult', 'loss_overrun_tolerance', 'max_cost_to_risk', 'fundamental_veto', 'min_net_reward_risk'];
var PROV_LABEL = { real: 'REAL (proveedor verificado)', external: 'EXTERNO (CSV no verificado)', synthetic: 'SINTÉTICO (no son precios reales)' };
function _downsample(points, n) {
  n = n || 400;
  if (points.length <= n) return points.slice();
  var step = points.length / n, out = [];
  for (var k = 0; k < n; k++) out.push(points[Math.trunc(k * step)]);
  out[out.length - 1] = points[points.length - 1];
  return out;
}
function chartBlock(fs, tf, i, trades, position, bars) {
  bars = bars || 150;
  var k = fs.comp[tf][i], f = fs.frames[tf], lo = Math.max(0, k - bars + 1), candles = [], e20 = [], e50 = [];
  for (var j = lo; j <= k; j++) {
    candles.push([f.ts[j], f.o[j], f.h[j], f.l[j], f.c[j]]);
    e20.push(f.ema20[j] === null ? null : pyRound(f.ema20[j], 2)); e50.push(f.ema50[j] === null ? null : pyRound(f.ema50[j], 2));
  }
  var t0 = candles.length ? candles[0][0] : 0, markers = [];
  trades.forEach(function (t) {
    if (t.entry_ts >= t0) markers.push({ ts: t.entry_ts, price: pyRound(t.entry_price, 2), side: t.side, kind: 'entrada' });
    if (t.exit_ts >= t0) markers.push({ ts: t.exit_ts, price: pyRound(t.exit_price, 2), side: t.side, kind: 'salida', net: pyRound(t.net_pnl, 2) });
  });
  if (position && position.entry_ts >= t0) markers.push({ ts: position.entry_ts, price: pyRound(position.entry_price, 2), side: position.side, kind: 'entrada' });
  return { tf: tf, candles: candles, ema20: e20, ema50: e50, markers: markers };
}
function accountBlock(sim) {
  var trades = sim.trades, a = sim.account, rr = sim.rejection_reasons;
  var top = Object.keys(rr).map(function (k) { return [k, rr[k]]; }).sort(function (x, y) { return y[1] - x[1]; }).slice(0, 8), reasons = {};
  top.forEach(function (x) { reasons[x[0]] = x[1]; });
  var pos = sim.position ? _posDict(sim.position) : null;
  return { mode: sim.mode, label: sim.mode === 'broker' ? 'Compatible con broker' : 'Fraccional (teórica, no ejecutable)',
    min_units_oz: sim.guard.inst.min_units, data_kind: sim.data_kind, cost_origin: sim.costs.m.origin, initial: a.initial,
    equity: pyRound(a.equity, 2), net_pnl: pyRound(a.equity - a.initial, 2), return_pct: pyRound((a.equity / a.initial - 1) * 100, 3),
    max_dd_usd: pyRound(a.max_dd_usd, 2), max_dd_pct: pyRound(a.max_dd_pct, 3), day_pnl: pyRound(a.day_pnl, 2), week_pnl: pyRound(a.week_pnl, 2),
    breaker: a.breaker, metrics: cleanMetrics(computeMetrics(trades, a.initial)), position: pos,
    positions: sim.positions.map(_posDict), rejections: sim.rejections, rejection_reasons: reasons,
    equity_curve: _downsample([[trades.length ? trades[0].entry_ts : 0, a.initial]].concat(sim.equity_curve.map(function (p) { return p.slice(); }))),
    trades: trades.slice().reverse().slice(0, 200) };
}
function provenanceBlock(fs, fetchLog) {
  var set = {}; fs.base.slice(-2000).forEach(function (c) { set[c.src] = 1; });
  var srcs = Object.keys(set).sort();
  return { kind: fs.kind, label: PROV_LABEL[fs.kind] || fs.kind, sources: srcs.slice(-6), source_count: srcs.length, first_ts: fs.base[0].ts,
    last_ts: fs.base[fs.base.length - 1].ts, last_fetched_at: pyMax(fs.base.slice(-50).map(function (c) { return c.fetched_at; })), fetch_log: (fetchLog || []).slice(0, 30) };
}
function learningBlock(evaluation, tracker, source) {
  var keep = ['id', 'strategy', 'side', 'decided_at', 'status', 'entry_ts', 'entry_price', 'exit_ts', 'exit_reason', 'r', 'mfe_r', 'mae_r', 'effective_codes', 'unique_code', 'stage'];
  var recent = tracker.records.slice(-60).map(function (r) { var o = {}; keep.forEach(function (k) { o[k] = r[k] === undefined ? null : r[k]; }); return o; }).reverse();
  return { source: source, evaluation: evaluation, counts: tracker.counts(), not_evaluable: tracker.not_evaluable, recent: recent,
    note: 'Contabilidad EXPERIMENTAL separada: simula las oportunidades rechazadas para medir si los rechazos fueron acertados. No afecta al capital ni modifica reglas.' };
}
function _stLabel(key) { var s = catalogStrategy(key); return s ? s.label : key; }
/** Experimentos: cuentas sombra (una por estrategia) y seguimiento de rechazos, netos de costos y en USD. */
function experimentsBlock(shadows, tracker, riskUsd) {
  var rows = [], open = [], closed = [];
  Object.keys(shadows).forEach(function (key) {
    var sim = shadows[key], tr = sim.trades, w = tr.filter(function (t) { return t.net_pnl > 0; });
    var gp = pySum(w.map(function (t) { return t.net_pnl; })), gl = -pySum(tr.filter(function (t) { return t.net_pnl <= 0; }).map(function (t) { return t.net_pnl; }));
    rows.push({ source: 'sombra', key: key, label: _stLabel(key), open: sim.positions.length, closed: tr.length, wins: w.length, losses: tr.length - w.length,
      net_usd: pyRound(pySum(tr.map(function (t) { return t.net_pnl; })), 2), mean_r: tr.length ? pyRound(pySum(tr.map(function (t) { return t.r_multiple; })) / tr.length, 3) : null,
      pf: gl > 0 ? pyRound(gp / gl, 2) : null, equity: pyRound(sim.account.equity, 2) });
    sim.positions.forEach(function (p) { open.push({ source: 'sombra', key: key, side: p.side, entry_ts: p.entry_ts, entry_price: pyRound(p.entry_price, 2), stop: pyRound(p.stop, 2), target: pyRound(p.target, 2), units: p.units, risk_usd: pyRound(p.risk_usd, 2) }); });
    tr.forEach(function (t) { closed.push({ source: 'sombra', key: key, side: t.side, entry_ts: t.entry_ts, entry_price: pyRound(t.entry_price, 2), exit_ts: t.exit_ts, exit_price: pyRound(t.exit_price, 2), reason: t.exit_reason, net_usd: pyRound(t.net_pnl, 2), r: pyRound(t.r_multiple, 3), costs_usd: pyRound(t.spread_cost + t.slippage_cost + t.commission - t.swap, 2) }); });
  });
  var by = {};
  tracker.records.forEach(function (r) {
    var b = by[r.strategy] || (by[r.strategy] = { source: 'rechazos', key: r.strategy, label: _stLabel(r.strategy), open: 0, closed: 0, wins: 0, losses: 0, sum_r: 0, pending: 0, expired: 0 });
    if (r.status === 'abierta') { b.open++; open.push({ source: 'rechazos', key: r.strategy, side: r.side, entry_ts: r.entry_ts, entry_price: pyRound(r.entry_price, 2), stop: pyRound(r.stop, 2), target: pyRound(r.target, 2), blocked_by: (r.effective_codes || []).join(', ') || 'validación' }); }
    else if (r.status === 'cerrada') { b.closed++; b.sum_r += r.r; if (r.r > 0) b.wins++; else b.losses++;
      closed.push({ source: 'rechazos', key: r.strategy, side: r.side, entry_ts: r.entry_ts, entry_price: pyRound(r.entry_price, 2), exit_ts: r.exit_ts, exit_price: pyRound(r.exit_price, 2), reason: r.exit_reason, net_usd: pyRound(r.r * riskUsd, 2), r: pyRound(r.r, 3), blocked_by: (r.effective_codes || []).join(', ') || 'validación' }); }
    else if (r.status === 'pendiente') b.pending++; else b.expired++;
  });
  Object.keys(by).forEach(function (k) { var b = by[k]; b.net_usd = pyRound(b.sum_r * riskUsd, 2); b.mean_r = b.closed ? pyRound(b.sum_r / b.closed, 3) : null; delete b.sum_r; rows.push(b); });
  closed.sort(function (a, b) { return b.exit_ts - a.exit_ts; });
  var tot = function (src) { var rs = rows.filter(function (r) { return r.source === src; }); return { closed: pySum(rs.map(function (r) { return r.closed; })), open: pySum(rs.map(function (r) { return r.open; })), net_usd: pyRound(pySum(rs.map(function (r) { return r.net_usd || 0; })), 2) }; };
  return { risk_usd: pyRound(riskUsd, 2), rows: rows, open: open, closed: closed.slice(0, 120), totals: { sombra: tot('sombra'), rechazos: tot('rechazos') },
    note: 'Simulación separada de la cuenta principal. Entradas sólo con el primer precio posterior a la decisión (sin precios pasados); resultados netos de spread, comisión, deslizamiento y swap. En el seguimiento de rechazos, USD = R × riesgo planificado de USD ' + pyFmt(riskUsd, '.2f') + ' por operación.' };
}
/** Promoción por prueba en vivo: una candidata elegible pasa a la cuenta principal sólo con evidencia NUEVA y significativa. */
var PROMOTION_RULE = Object.freeze({ min_n: 40, min_exp: 0.05, min_pf: 1.15, max_dd_r: 12, alpha: 0.05 });
function promotionCheck(shadows, eligible) {
  var rows = {}, pv = {};
  (eligible || []).forEach(function (k) {
    var sim = shadows[k]; if (!sim) return;
    var tr = sim.trades, m = computeMetrics(tr, sim.account.initial);
    var d = tr.length ? describeRecords(tr.map(function (t) { return { decided_at: t.entry_ts, r: t.r_multiple }; })) : { p_pos: 1 };
    rows[k] = { n: m.trades, exp_r: m.expectancy_r, pf: m.profit_factor, dd_r: m.max_dd_r, p: d.p_pos }; pv[k] = d.p_pos;
  });
  var adj = holm(pv), best = null;
  Object.keys(rows).forEach(function (k) {
    var r = rows[k], R = PROMOTION_RULE;
    r.p_holm = adj[k];
    r.passed = r.n >= R.min_n && r.exp_r >= R.min_exp && (r.pf === Infinity || r.pf >= R.min_pf) && r.dd_r <= R.max_dd_r && adj[k] < R.alpha;
    if (r.passed && (!best || r.exp_r > rows[best].exp_r)) best = k;
  });
  return { best: best, rows: rows };
}
function systemState(ctx, sim, active, degradedReason) {
  if (ctx.operational_error || !ctx.data_ok) return { state: 'DETENIDO', reason: ctx.operational_error || ctx.data_issues.join('; ') };
  if (sim.guard.kill_switch) return { state: 'DETENIDO', reason: 'Interruptor manual activado' };
  if (sim.account.breaker) return { state: 'DETENIDO', reason: 'Cortacircuitos: ' + sim.account.breaker_reason };
  if (!active) return { state: 'OBSERVANDO', reason: 'Ninguna estrategia tiene evidencia suficiente: no se abren operaciones' };
  if (ctx.strategy_degraded) return { state: 'OBSERVANDO', reason: 'Estrategia suspendida por deterioro: ' + degradedReason };
  if (!ctx.market_open) return { state: 'EN PAUSA', reason: 'Mercado cerrado' };
  if (ctx.news_blackout || ctx.abnormal) return { state: 'EN PAUSA', reason: ctx.news_reason || ctx.abnormal_reason };
  return { state: 'OPERANDO', reason: 'Estrategia activa validada: ' + active };
}
function buildSnapshot(o) {
  var fs = o.fs, main = o.main, i = fs.base.length - 1, last = fs.base[i];
  kindOf(last.src);
  var d1 = fs.frames.D1, kd = fs.comp.D1[i], prevClose = kd >= 0 ? d1.c[kd] : null, live = o.live || {};
  var price = live.price !== undefined ? live.price : last.c, spread = main.costs.spread_at(last.ts), now = o.now;
  var mainTrades = main.trades, shadowTrades = [];
  Object.keys(o.shadows).forEach(function (key) { o.shadows[key].trades.forEach(function (t) { shadowTrades.push(Object.assign({}, t, { strategy: key })); }); });
  shadowTrades.sort(function (a, b) { return b.exit_ts - a.exit_ts; });
  var tail = o.journal_tail, signals = tail.filter(function (d) { return ['SEÑAL', 'RECHAZO', 'ORDEN', 'ENTRADA'].indexOf(d.kind) >= 0; }).slice(0, 15);
  var limits = {}; LIMIT_FIELDS.forEach(function (k) { limits[k] = main.limits[k]; });
  var charts = {}, posd = main.position ? _posDict(main.position) : null;
  ['M15', 'H1', 'H4', 'D1'].forEach(function (tf) { charts[tf] = chartBlock(fs, tf, i, mainTrades, posd); });
  var shadowMetrics = {}; Object.keys(o.shadows).forEach(function (k) { shadowMetrics[k] = cleanMetrics(computeMetrics(o.shadows[k].trades, o.shadows[k].account.initial)); });
  var snap = {
    version: GI_VERSION, simulation_only: SIMULATION_ONLY, generated_at: Math.trunc(now || nowSec()), mode: o.mode, source: o.source,
    provenance: provenanceBlock(fs, o.fetch_log), credits: o.credits === undefined ? null : o.credits, notes: o.notes || [], period: o.period || null,
    price: { last: pyRound(price, 2), ts: live.ts !== undefined ? live.ts : last.ts + 300, data_ts: last.ts, fetched_at: last.fetched_at, src: last.src,
      data_age_min: now ? pyRound((Math.trunc(now) - (last.ts + 300)) / 60, 1) : null,
      change_pct: prevClose ? pyRound((price / prevClose - 1) * 100, 2) : null,
      bid_est: pyRound(price - spread / 2, 2), ask_est: pyRound(price + spread / 2, 2), spread_est: pyRound(spread, 2) },
    status: systemState(o.ctx, main, o.active, o.degraded_reason || ''),
    protections: main.guard.status(main.account, o.ctx, main.openCount(), last.ts + 300),
    limits: limits, costs_model: main.costs.describe(), account: accountBlock(main), account_fractional: accountBlock(o.frac), charts: charts,
    analysis: technicalSummary(fs, i), fundamentals: o.fundamentals, active_strategy: o.active || null,
    strategies: (o.reports || []).map(function (r) { var c = {}; Object.keys(r).forEach(function (k) { if (k !== 'oos_trades') c[k] = r[k]; }); return c; }),
    signals: signals, trades: mainTrades.slice().reverse().slice(0, 200), shadow_trades: shadowTrades.slice(0, 200), shadow_metrics: shadowMetrics,
    decisions: tail.slice(0, 300), learning: o.learning || null
  };
  if (o.experiments) snap.experiments = o.experiments;
  if (o.research) snap.research = o.research;
  if (o.promotion) snap.promotion = o.promotion;
  return snap;
}

// ---------------------------------------------------------------- avisos por Telegram (notify.py)
var TG_MAX = 3900, TREND_TFS = ['H1', 'H4', 'D1'], VOL_TFS = ['M15', 'H1'];
var STRATEGY_NEEDS = [['scalping', 'H1', 'retroceso a la EMA20 en M5 con vela de rechazo, entre 04:00 y 14:00 de Buenos Aires'],
  ['intraday', 'H4', 'ruptura del máximo/mínimo de 20 velas M15, entre 04:00 y 16:00 de Buenos Aires'],
  ['swing', 'D1', 'retroceso a la EMA20 en H4 con cierre a favor']];
var STATE_ICON = { OPERANDO: '🟢', OBSERVANDO: '🟡', 'EN PAUSA': '⏸️', DETENIDO: '🛑' };
function baTime(ts) { return strftimeUTC('%d/%m %H:%M', ts - 3 * 3600); }
function _h(text) { return sha256Hex(text).slice(0, 16); }
function splitMessage(text, n) {
  n = n || TG_MAX;
  var parts = [], cur = '';
  String(text).split('\n').forEach(function (line) {
    var cps = Array.from(line);
    while (cps.length > n) { parts.push(cps.slice(0, n).join('')); cps = cps.slice(n); }
    line = cps.join('');
    if (pyLen(cur) + cps.length + 1 > n) { parts.push(cur); cur = ''; }
    cur = cur ? cur + '\n' + line : line;
  });
  if (cur) parts.push(cur);
  return parts;
}
function whyNotTrading(snap) {
  var out = [], st = snap.status || {};
  if (st.state !== 'OPERANDO') out.push('Estado ' + pyStr(st.state) + ': ' + pyStr(st.reason));
  var trends = {}; ((snap.analysis || {}).timeframes || []).forEach(function (r) { trends[r.tf] = r; });
  var active = snap.active_strategy;
  STRATEGY_NEEDS.forEach(function (x) {
    var key = x[0], tf = x[1], cond = x[2], row = trends[tf], msg;
    if (!row || (row.trend_dir || 0) === 0) msg = key + ': sin tendencia clara en ' + tf + ', no busca entradas';
    else msg = key + ': tendencia ' + tf + ' ' + row.trend + '; espera ' + cond;
    if (key !== active) msg += ' (si aparece señal, se registra pero no se ejecuta: estrategia no validada)';
    out.push(msg);
  });
  (snap.protections || []).filter(function (p) { return !p.ok; }).slice(0, 5).forEach(function (p) { out.push('Protección activa: ' + p.name + ' — ' + p.detail); });
  return out;
}
function accountLine(a) {
  var m = a.metrics || {};
  return a.label + ': USD ' + pyFmt(a.equity, '.2f') + ' (' + pyFmt(a.return_pct, '+.2f') + '% neto), ' + (m.trades === undefined ? 0 : m.trades) +
    ' ops, DD máx ' + pyFmt(a.max_dd_pct, '.2f') + '%';
}
function hourlySummary(snap) {
  var p = snap.price, an = snap.analysis || {}, age = p.data_age_min;
  var lines = ['📊 Análisis XAU/USD · ' + baTime(snap.generated_at),
    'Precio ' + pyFmt(p.last, '.2f') + (p.change_pct !== null && p.change_pct !== undefined ? ' (' + pyFmt(p.change_pct, '+.2f') + '% día)' : '') +
      (age !== null && age !== undefined ? ' · datos con ' + pyFmt(age, '.0f') + ' min de demora' : ''),
    (STATE_ICON[snap.status.state] || '') + ' ' + snap.status.state + ': ' + snap.status.reason, an.summary || ''];
  var vols = (an.timeframes || []).filter(function (r) { return VOL_TFS.indexOf(r.tf) >= 0; }).map(function (r) { return r.tf + ' ' + r.volatility; });
  if (vols.length) lines.push('Volatilidad: ' + vols.join(', '));
  var f = snap.fundamentals || {};
  if (f.bias_text) lines.push('Fundamental: ' + f.bias_text);
  lines.push('Por qué no opera / qué espera:');
  whyNotTrading(snap).forEach(function (x) { lines.push(' • ' + x); });
  ['account', 'account_fractional'].forEach(function (k) { if (snap[k]) lines.push(' ' + accountLine(snap[k])); });
  if (snap.credits) lines.push('Créditos Twelve Data hoy: ' + snap.credits.used + '/' + snap.credits.budget);
  return lines.filter(function (x) { return x; }).join('\n');
}
function decisionMessages(decs) {
  var msgs = [], opp = new Map();
  decs.forEach(function (d) {
    var k = d.kind, data = d.data || {}, acct = data.account || '';
    if (k === 'SEÑAL' || k === 'RECHAZO') {
      var key = d.ts + '|' + d.strategy + '|' + data.side;
      if (!opp.has(key)) opp.set(key, { strategy: d.strategy, ts: d.ts, side: data.side, reason: '', rejected: new Map() });
      var o = opp.get(key);
      if (k === 'SEÑAL') o.reason = d.message;
      else { var idx = d.message.indexOf(': '); o.rejected.set(acct || '-', idx >= 0 ? d.message.slice(idx + 2) : d.message); }
    } else if (k === 'ORDEN' || k === 'ENTRADA' || k === 'SALIDA') {
      msgs.push({ ORDEN: '📝', ENTRADA: '✅', SALIDA: '🏁' }[k] + ' ' + k + ' simulada · cuenta ' + (acct || '-') + ' · ' + d.strategy + ' · ' + baTime(d.ts) + '\n' + d.message);
    } else if (k === 'BLOQUEO' || k === 'ESTRATEGIA') msgs.push('⚠️ ' + k + ' · ' + baTime(d.ts) + '\n' + d.message);
    else if (k === 'INFO') msgs.push('ℹ️ ' + d.message);
  });
  if (opp.size) {
    var all = Array.from(opp.values()), acc = all.filter(function (o) { return !o.rejected.size; }), rej = all.filter(function (o) { return o.rejected.size; });
    var lines = ['🔍 Oportunidades: ' + opp.size + ' detectadas · ' + rej.length + ' descartadas'];
    all.slice(0, 6).forEach(function (o) {
      var side = (o.side === 1 || o.side === -1) ? sideName(o.side) : '', i = o.reason.indexOf(': ');
      lines.push('• ' + baTime(o.ts) + ' ' + o.strategy + ' ' + side + ': ' + pySlice(i >= 0 ? o.reason.slice(i + 2) : o.reason, 220));
      Array.from(o.rejected.entries()).slice(0, 2).forEach(function (x) { lines.push('   ✗ descartada (' + x[0] + '): ' + pySlice(x[1], 260)); });
    });
    if (opp.size > 6) lines.push('… y ' + (opp.size - 6) + ' más (ver panel)');
    if (acc.length) lines.push(acc.length + ' aprobadas por las protecciones (ver órdenes)');
    msgs.unshift(lines.join('\n'));
  }
  return msgs;
}
function weeklyReport(snap, week) {
  var lines = ['🧠 Informe semanal ' + week + ' · GOLD INTELLIGENCE (simulación)'];
  ['account', 'account_fractional'].forEach(function (k) { if (snap[k]) lines.push(accountLine(snap[k])); });
  var sm = snap.shadow_metrics || {};
  if (Object.keys(sm).length) lines.push('Cuentas sombra: ' + Object.keys(sm).map(function (k) { var m = sm[k]; return k + ' ' + (m.trades === undefined ? 0 : m.trades) + ' ops ' + pyFmt(m.expectancy_r || 0, '+.2f') + ' R'; }).join(' · '));
  var L = snap.learning || {}, ev = L.evaluation || {}, cnt = L.counts || {};
  lines.push('Rechazos en seguimiento experimental: ' + Object.keys(cnt).map(function (k) { return k + ' ' + cnt[k]; }).join(', '));
  (ev.rows || []).slice(0, 6).forEach(function (r) {
    var ci = r.ci95 || [0, 0];
    lines.push(' • ' + r.name + ': n=' + r.n + ', ' + pyFmt(r.mean_r === undefined ? 0 : r.mean_r, '+.2f') + ' R (IC95 ' + pyFmt(ci[0], '+.2f') + '/' + pyFmt(ci[1], '+.2f') + ') → ' + (r.verdict || ''));
  });
  var props = ev.proposals || [];
  if (props.length) { lines.push('Propuestas (requieren tu aprobación; no se aplican solas):'); props.forEach(function (p) { lines.push(' ▸ ' + p.text + ' [' + p.status + ']'); }); }
  else lines.push('Sin propuestas: todavía no hay evidencia suficiente para sugerir cambios.');
  return lines.join('\n');
}
var ARROW = { alcista: '⬆️ alcista', bajista: '⬇️ bajista', neutral: '➖ neutral', incierta: '↕️ incierta' };
function newsMessage(n) {
  if (n.direccion === undefined) return '📰 ' + n.title + '\n' + pyStr(n.source) + ' · ' + baTime(n.ts) + ' · ' + (n.tags || []).join(', ');
  var rel = n.relevancia || {}, fuentes = (n.sources && n.sources.length ? n.sources : [n.source || '']).join(', ');
  return '📰 Oro · ' + (n.tipo || 'noticia') + '\n🗞️ Qué pasó: ' + (n.que_paso || n.hecho.texto) + '\n✅ Hecho: ' + n.hecho.estado + ' · ' + fuentes + ' · ' + baTime(n.ts) +
    '\n🎯 Por qué importa para el oro (' + pyStr(rel.nivel) + ' relevancia: ' + (rel.canales || []).join(', ') + '): ' + n.interpretacion +
    '\n📊 Posible impacto: ' + (ARROW[n.direccion] || n.direccion) + ' · magnitud ' + n.magnitud + ' · horizonte ' + n.horizonte + ' · confianza ' + n.confianza +
    '\n🔤 Titular original: ' + n.title + '\nℹ️ ' + n.aviso;
}
function collectMessages(snap, newDecisions, shadows, state, now) {
  var st = Object.assign({}, state || {}), msgs = [], first = !st.started;
  if (!snap || !snap.status) return [msgs, st];
  var status = snap.status;
  if (first) {
    msgs.push('🚀 GOLD INTELLIGENCE en marcha · PAPER TRADING (sin dinero real, sin broker)\nFuente: ' + pyStr(snap.source) + '. Te aviso de análisis, oportunidades, decisiones, ' +
      'operaciones simuladas, noticias, tendencia, volatilidad, errores y pausas.');
    st.started = now;
  } else if (status.state !== st.status) msgs.push((STATE_ICON[status.state] || '') + ' Estado: ' + pyStr(st.status) + ' → ' + status.state + '\nMotivo: ' + status.reason);
  st.status = status.state;
  msgs = msgs.concat(decisionMessages(newDecisions));
  var shPrev = st.shadows || {}, shNew = {};
  Object.keys(shadows).forEach(function (key) {
    var sim = shadows[key], ntr = sim.trades.length, pos = sim.position ? sim.position.id : null;
    var prev = shPrev[key] || { trades: first ? ntr : 0, pos: first ? pos : null };
    if (pos && pos !== prev.pos) {
      var p = sim.position;
      msgs.push('🧪 Sombra ' + key + ': ' + sideName(p.side) + ' ' + pyFmt(p.units, '.3f') + ' oz a ' + pyFmt(p.entry_price, '.2f') + ' (stop ' + pyFmt(p.stop, '.2f') +
        ', objetivo ' + pyFmt(p.target, '.2f') + '). ' + pySlice(p.reason, 200));
    }
    sim.trades.slice(prev.trades || 0).forEach(function (t) {
      msgs.push('🧪 Sombra ' + key + ': cierre de ' + sideName(t.side) + ' por ' + t.exit_reason + ' · ' + pyFmt(t.net_pnl, '+.2f') + ' USD (' + pyFmt(t.r_multiple, '+.2f') + ' R) netos de costos');
    });
    shNew[key] = { trades: ntr, pos: pos };
  });
  st.shadows = shNew;
  var rows = {}; ((snap.analysis || {}).timeframes || []).forEach(function (r) { rows[r.tf] = r; });
  var trPrev = st.trends || {}, volPrev = st.vols || {};
  TREND_TFS.forEach(function (tf) {
    if (rows[tf] && !first && (tf in trPrev) && trPrev[tf] !== rows[tf].trend)
      msgs.push('📈 Cambio de tendencia ' + tf + ': ' + trPrev[tf] + ' → ' + rows[tf].trend + ' (precio ' + pyFmt(rows[tf].close, '.2f') + ', EMA50 ' + pyStr(rows[tf].ema50) + ')');
  });
  VOL_TFS.forEach(function (tf) {
    if (rows[tf] && !first && (tf in volPrev) && volPrev[tf] !== rows[tf].volatility)
      msgs.push('🌡️ Volatilidad ' + tf + ': ' + volPrev[tf] + ' → ' + rows[tf].volatility + ' (ATR ' + pyStr(rows[tf].atr) + ')');
  });
  st.trends = {}; TREND_TFS.forEach(function (tf) { if (rows[tf]) st.trends[tf] = rows[tf].trend; });
  st.vols = {}; VOL_TFS.forEach(function (tf) { if (rows[tf]) st.vols[tf] = rows[tf].volatility; });
  var f = snap.fundamentals || {}, sent = (st.news || []).slice();
  function important(n) {
    if (n.impact === 'alto') return true;
    return (n.relevancia || {}).nivel === 'alta' && n.magnitud === 'media' && (n.direccion === 'alcista' || n.direccion === 'bajista');
  }
  var fresh = (f.news || []).filter(function (n) { return important(n) && now - (n.ts || 0) <= 3 * 3600 && sent.indexOf(_h(n.title)) < 0; });
  fresh.slice(0, 3).forEach(function (n) { msgs.push(newsMessage(n)); if (sent.indexOf(_h(n.title)) < 0) sent.push(_h(n.title)); });
  st.news = sent.slice(-300);
  var evSent = (st.events || []).slice();
  (f.events || []).forEach(function (e) {
    var key = _h(e.title + pyInt(e.ts));
    if (e.impact === 'High' && 0 <= e.ts - now && e.ts - now <= 3600 && evSent.indexOf(key) < 0) {
      msgs.push('🗓️ En ' + floordiv(e.ts - now, 60) + ' min: ' + e.title + ' (' + pyStr(e.country) + ', alto impacto). No se abren operaciones de corto plazo 30 min antes y después.');
      evSent.push(key);
    }
  });
  st.events = evSent.slice(-200);
  var hour = floordiv(now, 3600);
  if (marketOpen(now) && (first || st.hour !== hour)) { msgs.push(hourlySummary(snap)); st.hour = hour; }
  var day = tradingDayKey(now);
  if (st.day && st.day !== day) {
    var dl = ['📅 Resumen del día ' + st.day];
    ['account', 'account_fractional'].forEach(function (k) { if (snap[k]) dl.push(accountLine(snap[k])); });
    if (snap.experiments) { var T = snap.experiments.totals;
      dl.push('🧪 Experimentos: sombras ' + T.sombra.closed + ' cerradas (' + pyFmt(T.sombra.net_usd, '+.2f') + ' USD) · rechazos seguidos ' + T.rechazos.closed + ' cerrados (' + pyFmt(T.rechazos.net_usd, '+.2f') + ' USD), netos de costos');
      snap.experiments.rows.filter(function (r) { return r.closed; }).sort(function (a, b) { return (b.net_usd || 0) - (a.net_usd || 0); }).slice(0, 4).forEach(function (r) { dl.push('   ' + r.source + ' · ' + pySlice(r.label, 60) + ': ' + r.closed + ' ops, ' + pyFmt(r.net_usd || 0, '+.2f') + ' USD'); }); }
    msgs.push(dl.join('\n'));
  }
  st.day = day;
  var week = tradingWeekKey(now);
  if (st.week && st.week !== week) msgs.push(weeklyReport(snap, st.week));
  st.week = week;
  var sentP = (st.proposals_sent || []).slice();
  (((snap.learning || {}).evaluation || {}).proposals || []).forEach(function (prop) {
    var key = prop.code + '|' + prop.status;
    if (sentP.indexOf(key) < 0) { msgs.push('🧪 Evidencia nueva sobre una regla\n' + prop.text + '\nEstado: ' + prop.status); sentP.push(key); }
  });
  st.proposals_sent = sentP.sort().slice(-50);
  return [msgs, st];
}

// ---------------------------------------------------------------- paper trading (paper.py)
var FUND_REFRESH = 15 * 60, ACCEPTED_VALIDATION = [REAL, EXTERNAL];
function PaperTrader(settings, store, provider, fundRefresh, clock, opts) {
  this.opts = opts || {};
  if (store.purpose !== 'real') throw ProvenanceError("El paper trading sólo puede usar una base de propósito 'real'");
  this.s = settings; this.store = store; this.provider = provider; this.fund_refresh = fundRefresh; this.clock = clock || nowSec;
  this.journal = new Journal(store.add_decision.bind(store));
  var val = store.get('validation') || {};
  if (Object.keys(val).length && ACCEPTED_VALIDATION.indexOf(val.data_kind) < 0) {
    this.journal.log(Math.trunc(this.clock()), 'BLOQUEO', 'sistema', "Validación ignorada: se hizo con datos '" + pyStr(val.data_kind) + "', no reales.");
    val = {};
  }
  var rel = this.opts.release;
  if (!Object.keys(val).length && rel && rel.active && catalogStrategy(rel.active)) {
    // Validación hecha por la investigación histórica con datos REALES (ver research/informe): mismo criterio riguroso
    val = { data_kind: REAL, active: rel.active, source: 'investigación histórica ' + rel.data.first + ' → ' + rel.data.last,
            reports: rel.evidence.map(function (e) { return { key: e.key, passed: true, label: _stLabel(e.key), out_of_sample: { expectancy_r: e.holdout.exp_r }, holdout: e.holdout, train: e.train }; }) };
  }
  this.validation_kind = val.data_kind === undefined ? null : val.data_kind;
  this.reports = val.reports || []; this.active = val.active === undefined ? null : val.active;
  var self = this, rep = this.reports.filter(function (r) { return r.key === self.active; })[0];
  this.baseline = rep ? rep.out_of_sample.expectancy_r : 0.0;
  var L = settings.limits, C = settings.costs;
  this.main = new Simulator('broker', L, settings.instrument, C, { journal: this.journal, exit_lead_sec: 1800 });
  this.frac = new Simulator('fraccional', L, FRACTIONAL_INSTRUMENT, C, { journal: this.journal, exit_lead_sec: 1800 });
  [['sim_broker', this.main], ['sim_fraccional', this.frac]].forEach(function (x) { var st = store.get(x[0]); if (st) x[1].load_dict(st); });
  this.tracker = new CounterfactualTracker(C, FRACTIONAL_INSTRUMENT, { exit_lead_sec: 1800 });
  if (store.get('experiments')) this.tracker.load_dict(store.get('experiments'));
  this.frac.on_reject = this.tracker.on_reject.bind(this.tracker);
  this.shadows = {};
  var shadowList = ALL_STRATEGIES.slice();
  ((rel && rel.shadows) || []).forEach(function (k) { var s = catalogStrategy(k); if (s && shadowList.indexOf(s) < 0) shadowList.push(s); });
  shadowList.forEach(function (s) {
    var sim = new Simulator('sombra:' + s.key, L, FRACTIONAL_INSTRUMENT, C, { journal: new Journal(null, 300), log_rejections: false, exit_lead_sec: 1800 });
    var saved = store.get('sim_shadow_' + s.key);
    if (saved) sim.load_dict(saved);
    self.shadows[s.key] = sim;
  });
  this.last_ts = store.get('last_processed_ts');
  this.fund = FundamentalSnapshot(); this.fund_next = 0; this.h1_next = 0; this.live = null; this.degraded = false; this.degraded_reason = '';
}
PaperTrader.prototype._update_data = function (now) {
  if (!marketOpen(now)) return;
  var bootM5 = !this.store.get('boot_m5'), m5 = this.provider.candles('M5', bootM5 ? 5000 : 150);
  assertReal(m5, 'el paper trading');
  if (m5.length) {
    this.store.upsert_candles('M5', m5.filter(function (c) { return c.ts + 300 <= now; }));
    var l = m5[m5.length - 1];
    this.live = { price: l.c, ts: l.fetched_at, data_ts: l.ts, src: l.src };
    if (bootM5) this.store.put('boot_m5', true);
  }
  if (now >= this.h1_next || !this.store.get('boot_h1')) {
    var h1 = this.provider.candles('H1', 2000);
    assertReal(h1, 'el paper trading');
    this.store.upsert_candles('H1', h1.filter(function (c) { return c.ts + 3600 <= now; }));
    this.store.put('boot_h1', true);
    this.h1_next = now - pymod(now, 3600) + 3600 + 60;
  }
};
PaperTrader.prototype._context = function (now, issues, opError, fs) {
  var fund = this.fund, s = this.s;
  return function (runner, i, t) {
    var bo = fundBlackout(fund, t, s.news_blackout_minutes, runner.strategy.style), exp = runner.experimental;
    var ctx = GuardContext({ data_ok: !issues.length, data_issues: issues.slice(), market_open: marketOpen(t), news_blackout: bo[0] && !exp,
      news_reason: exp ? '' : bo[1], calendar_ok: exp || fund.calendar_ok || !s.require_calendar, strategy_validated: runner.validated,
      strategy_degraded: runner.degraded, operational_error: opError, fundamental_bias: exp ? null : fund.bias, short_term: runner.strategy.short_term });
    var sh = marketShock(fs, i); ctx.abnormal = sh[0]; ctx.abnormal_reason = sh[1];
    return ctx;
  };
};
PaperTrader.prototype._stopped_snapshot = function (now, reason) {
  var prev = this.store.get('snapshot') || {};
  prev.generated_at = now; prev.status = { state: 'DETENIDO', reason: reason };
  this.store.put('snapshot', prev);
  return prev;
};
PaperTrader.prototype.cycle = function () {
  var now = Math.trunc(this.clock()), opError = null, self = this;
  try { this._update_data(now); } catch (e) {
    if (e.name === 'ProvenanceError') { opError = 'origen de datos rechazado: ' + e.message; this.journal.log(now, 'BLOQUEO', 'sistema', 'Datos rechazados y no guardados: ' + e.message); }
    else opError = 'fallo al obtener precios: ' + e.message;
  }
  if (now >= this.fund_next) {
    try { this.fund = this.fund_refresh(this.s.fred_api_key); } catch (e2) { this.fund.errors = ['fundamentales: ' + e2.message]; }
    this.fund_next = now + FUND_REFRESH;
  }
  var base = this.store.load_candles('M5', 8000).filter(function (c) { return c.ts + 300 <= now; });
  var h1 = this.store.load_candles('H1', 2500).filter(function (c) { return c.ts + 3600 <= now; });
  try { assertReal(base, 'el paper trading'); assertReal(h1, 'el paper trading'); } catch (e3) {
    this.journal.log(now, 'BLOQUEO', 'sistema', 'Base con datos no reales: ' + e3.message);
    return this._stopped_snapshot(now, e3.message);
  }
  if (base.length < 300 || h1.length < 200) {
    this.journal.log(now, 'BLOQUEO', 'sistema', 'Historial insuficiente para analizar: no se opera.');
    return this._stopped_snapshot(now, opError || 'Historial insuficiente');
  }
  var fs = new FrameSet(base, { H1: h1 });
  var issues = checkQuality(base, 'M5', now).concat(checkQuality(h1, 'H1', now));
  var kill = !!this.store.get('kill_switch', false);
  [this.main, this.frac].forEach(function (sim) { sim.guard.kill_switch = kill; });
  var mainRunners = this.active
    ? [this.main, this.frac].map(function (sim) { return Runner(catalogStrategy(self.active), sim, { validated: true, degraded: self.degraded }); })
    : [this.main, this.frac].reduce(function (acc, sim) { return acc.concat(ALL_STRATEGIES.map(function (s) { return Runner(s, sim, { validated: false }); })); }, []);
  var shadowRunners = Object.keys(this.shadows).map(function (k) { return Runner(catalogStrategy(k), self.shadows[k], { experimental: true }); });
  var ctxBuilder = this._context(now, issues, opError, fs);
  var engine = new Engine(mainRunners.concat(shadowRunners), ctxBuilder,
    function (ts) { return fundBlackout(self.fund, ts, self.s.news_blackout_minutes)[0]; }, [this.tracker]);
  if (this.last_ts === null || this.last_ts === undefined) {
    this.last_ts = base[base.length - 1].ts;
    this.journal.log(now, 'INFO', 'sistema', 'Paper trading iniciado. Se procesan sólo velas nuevas desde este momento.', { data_source: base[base.length - 1].src });
  }
  var newIdx = []; for (var i = 0; i < base.length; i++) if (base[i].ts > this.last_ts) newIdx.push(i);
  [this.main, this.frac].concat(Object.keys(this.shadows).map(function (k) { return self.shadows[k]; })).forEach(function (sim) { sim.ready_floor = now; sim.account.roll(now); });
  this.tracker.ready_floor = now;
  try {
    newIdx.forEach(function (ix) { engine.step(fs, ix); });
    if (newIdx.length) this.last_ts = base[newIdx[newIdx.length - 1]].ts;
  } catch (e4) {
    opError = 'error interno: ' + e4.message;
    this.journal.log(now, 'BLOQUEO', 'sistema', 'Error interno, nuevas entradas detenidas: ' + e4.message, { trace: String(e4.stack || '').slice(-800) });
  }
  var relP = this.opts.release;
  if (!this.active && relP && relP.eligible && relP.eligible.length) {
    var pc = promotionCheck(this.shadows, relP.eligible);
    this.promotion = pc;
    if (pc.best) {
      var pr = pc.rows[pc.best];
      this.active = pc.best; this.validation_kind = REAL; this.baseline = pr.exp_r;
      this.reports = [{ key: pc.best, passed: true, label: _stLabel(pc.best), out_of_sample: { expectancy_r: pr.exp_r }, forward: pr }];
      this.store.put('validation', { data_kind: REAL, active: pc.best, source: 'prueba en vivo en cuenta sombra (datos nuevos)', reports: this.reports, ts: now });
      this.journal.log(now, 'ESTRATEGIA', pc.best, 'Estrategia VALIDADA con datos nuevos en vivo (' + pr.n + ' operaciones, ' + pyFmt(pr.exp_r, '+.2f') +
        ' R, PF ' + pyFmt(pr.pf, '.2f') + ', p corregido ' + pyFmt(pr.p_holm, '.3f') + '). Pasa a la cuenta principal desde el próximo ciclo, con las mismas protecciones de riesgo.');
    }
  }
  if (this.active) {
    var was = this.degraded, dg = degradation(this.main.trades.length ? this.main.trades : this.frac.trades, this.baseline);
    this.degraded = dg[0]; this.degraded_reason = dg[1];
    if (this.degraded && !was) this.journal.log(now, 'ESTRATEGIA', this.active, 'Estrategia suspendida por deterioro: ' + this.degraded_reason + '. Requiere revalidación.');
  }
  this.store.put('sim_broker', this.main.to_dict()); this.store.put('sim_fraccional', this.frac.to_dict());
  Object.keys(this.shadows).forEach(function (k) { self.store.put('sim_shadow_' + k, self.shadows[k].to_dict()); });
  this.store.put('last_processed_ts', this.last_ts);
  this.store.put('experiments', this.tracker.to_dict());
  var le = evaluateRecords(this.tracker.records, this.store.get('learning_state'), now);
  this.store.put('learning_state', le[1]);
  var learning = learningBlock(le[0], this.tracker, 'en vivo');
  var ctxNow = ctxBuilder(mainRunners[0], base.length - 1, now);
  ctxNow.strategy_validated = !!this.active;
  var meter = this.provider.meter || null;
  var notes = ['Paper trading: precios REALES de Twelve Data, operaciones simuladas. Sin conexión a ningún broker.',
    'Los datos del plan gratuito llegan con ~5 min de demora: las órdenes simuladas se ejecutan con el primer precio posterior a la decisión, nunca a precios pasados.'];
  if (this.validation_kind === EXTERNAL) notes.push('La estrategia activa se validó con un CSV externo no verificado por el sistema.');
  var snap = buildSnapshot({ mode: 'paper', source: 'Twelve Data (XAU/USD)', fs: fs, main: this.main, frac: this.frac, active: this.active,
    reports: this.reports, shadows: this.shadows, ctx: ctxNow, journal_tail: this.store.decisions(300),
    fundamentals: fundToDict(this.fund, now, this.s.news_blackout_minutes), now: now, live: this.live, degraded_reason: this.degraded_reason,
    notes: notes, fetch_log: this.store.fetch_log(30), credits: meter ? meter.status() : null, learning: learning,
    experiments: this.opts.experiments ? experimentsBlock(this.shadows, this.tracker, this.frac.guard.per_trade_usd(this.frac.account)) : null,
    promotion: this.promotion || null,
    research: this.opts.release ? { data: this.opts.release.data, eligible: this.opts.release.eligible, rule: PROMOTION_RULE, active: this.opts.release.active, validated: this.opts.release.validated, shadows: this.opts.release.shadows, evidence: this.opts.release.evidence, report: this.opts.release.report } : null });
  this.store.put('snapshot', snap);
  return snap;
};

/** Un ciclo completo (equivale a run_cycle_once de Python). telegram: {enabled, send(text)->bool}. */
function runCycleOnce(settings, store, provider, telegram, clock, fundRefresh, opts) {
  var now = Math.trunc(clock());
  var trader = new PaperTrader(settings, store, provider, fundRefresh, clock, opts);
  trader.h1_next = store.get('h1_next', 0);
  var fc = store.get('fund_cache');
  if (fc && now - (fc.updated || 0) < FUND_REFRESH) { trader.fund = FundamentalSnapshot(fc); trader.fund_next = fc.updated + FUND_REFRESH; }
  var lastId = store.get('notify_last_id', store.last_decision_id());
  var snap = trader.cycle();
  store.put('h1_next', trader.h1_next);
  store.put('fund_cache', trader.fund);
  var neu = store.decisions_since(lastId);
  var res = collectMessages(snap, neu, trader.shadows, store.get('notify_state', {}), now), msgs = res[0], st = res[1];
  var sent = telegram.enabled ? msgs.filter(function (m) { return telegram.send(m); }).length : 0;
  st.last_send_ok = telegram.enabled ? sent === msgs.length : null;
  store.put('notify_state', st);
  store.put('notify_last_id', neu.length ? neu[neu.length - 1].id : lastId);
  store.prune();
  return { snapshot: snap, messages: msgs, sent: sent, new_decisions: neu.length };
}

// ===== 10_appsscript.js =====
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
