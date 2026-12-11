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
