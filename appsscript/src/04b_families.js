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
