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
