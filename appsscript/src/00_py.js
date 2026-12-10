/* GOLD INTELLIGENCE — versión JavaScript para Google Apps Script.
 * Traducción fiel del bot en Python (paquete goldintel). Cada archivo indica su módulo de origen.
 * Sólo simulación: no existe código para operar con dinero real ni para conectar brokers.
 *
 * 00_py.js — utilidades que reproducen EXACTAMENTE el comportamiento numérico de Python
 * (redondeo bancario sobre el valor binario exacto, formatos f/%/g, división entera, fechas UTC).
 */
var GI_VERSION = '0.4.2-js';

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
