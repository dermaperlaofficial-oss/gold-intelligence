// Laboratorio GOLD INTELLIGENCE — datos, indicadores y motor de ejecución con costos realistas.
// Todo es causal: una decisión en la vela i sólo usa información disponible al cierre de la vela i.
import fs from 'node:fs';

export const M5 = 300, DAY_START_H = 22;                // el día operativo empieza a las 22 h UTC (17 h Nueva York)

// ------------------------------------------------------------------ datos
export function loadM5(path) {
  const raw = JSON.parse(fs.readFileSync(path, 'utf8'));
  const rows = raw.rows || raw;
  return fromRows(rows.map(r => Array.isArray(r) ? r : [r.ts, r.o, r.h, r.l, r.c]), raw.meta || {});
}
export function fromRows(rows, meta = {}) {
  rows = rows.slice().sort((a, b) => a[0] - b[0]);
  const keep = []; let bad = 0, spikes = 0, dup = 0, prev = null;
  for (const r of rows) {
    const [ts, o, h, l, c] = r;
    if (prev && ts === prev[0]) { dup++; continue; }
    if (![o, h, l, c].every(Number.isFinite) || h < l || o > h + 1e-9 || o < l - 1e-9 || c > h + 1e-9 || c < l - 1e-9 || l <= 0) { bad++; continue; }
    if (prev && Math.abs(c / prev[4] - 1) > 0.05) { spikes++; continue; }
    keep.push([ts, o, h, l, c]); prev = r;
  }
  const n = keep.length, D = { n, ts: new Float64Array(n), o: new Float64Array(n), h: new Float64Array(n), l: new Float64Array(n), c: new Float64Array(n), meta };
  keep.forEach((r, i) => { D.ts[i] = r[0]; D.o[i] = r[1]; D.h[i] = r[2]; D.l[i] = r[3]; D.c[i] = r[4]; });
  let gaps = 0; for (let i = 1; i < n; i++) { const g = D.ts[i] - D.ts[i - 1]; if (g > M5 && g < 6 * 3600) gaps++; }
  D.quality = { kept: n, bad, spikes, dup, gaps_intradia: gaps, first: iso(D.ts[0]), last: iso(D.ts[n - 1]) };
  return D;
}
export const iso = t => new Date(t * 1000).toISOString().slice(0, 16).replace('T', ' ');
export const hourUTC = t => ((t % 86400) + 86400) % 86400 / 3600;
export const dowUTC = t => new Date(t * 1000).getUTCDay();
export const dayKey = t => Math.floor((t - DAY_START_H * 3600) / 86400);   // día operativo

/** Recorta los datos a [t0, t1) (para pruebas de causalidad). */
export function slice(D, t1) {
  let n = 0; while (n < D.n && D.ts[n] < t1) n++;
  return { n, ts: D.ts.slice(0, n), o: D.o.slice(0, n), h: D.h.slice(0, n), l: D.l.slice(0, n), c: D.c.slice(0, n), meta: D.meta, quality: D.quality };
}

// ------------------------------------------------------------------ temporalidades mayores
const TF = { M5: 300, M15: 900, H1: 3600, H4: 14400, D1: 86400 };
const OFF = { M5: 0, M15: 0, H1: 0, H4: DAY_START_H * 3600 % 14400, D1: DAY_START_H * 3600 };
export function frames(D) {
  const F = { M5: frameFromM5(D) };
  for (const tf of ['M15', 'H1', 'H4', 'D1']) F[tf] = resample(D, TF[tf], OFF[tf]);
  F.D = D; return F;
}
function frameFromM5(D) {
  const f = { tf: 'M5', sec: 300, n: D.n, ts: D.ts, o: D.o, h: D.h, l: D.l, c: D.c, firstIdx: new Int32Array(D.n), avail: new Int32Array(D.n), cache: {} };
  for (let i = 0; i < D.n; i++) { f.firstIdx[i] = i; f.avail[i] = i; }
  return f;
}
function resample(D, sec, off) {
  const ts = [], o = [], h = [], l = [], c = [], last = [];
  for (let i = 0; i < D.n; i++) {
    const b = Math.floor((D.ts[i] - off) / sec) * sec + off;
    const k = ts.length - 1;
    if (k < 0 || ts[k] !== b) { ts.push(b); o.push(D.o[i]); h.push(D.h[i]); l.push(D.l[i]); c.push(D.c[i]); last.push(i); }
    else { if (D.h[i] > h[k]) h[k] = D.h[i]; if (D.l[i] < l[k]) l[k] = D.l[i]; c[k] = D.c[i]; last[k] = i; }
  }
  const n = ts.length, f = { sec, n, ts: Float64Array.from(ts), o: Float64Array.from(o), h: Float64Array.from(h), l: Float64Array.from(l), c: Float64Array.from(c), cache: {} };
  // avail[i] = última vela mayor COMPLETA al cierre de la vela M5 i; firstIdx[k] = primera vela M5 en que la vela k está completa.
  f.avail = new Int32Array(D.n).fill(-1); f.firstIdx = new Int32Array(n).fill(-1);
  let k = -1;
  for (let i = 0; i < D.n; i++) {
    const now = D.ts[i] + M5;
    while (k + 1 < n && f.ts[k + 1] + sec <= now) { k++; if (f.firstIdx[k] < 0) f.firstIdx[k] = i; }
    f.avail[i] = k;
  }
  return f;
}

// ------------------------------------------------------------------ indicadores (memorizados por marco)
const memo = (f, key, fn) => (f.cache[key] ??= fn());
export function ema(f, n, src = 'c') {
  return memo(f, 'ema' + n + src, () => {
    const x = f[src], out = new Float64Array(f.n).fill(NaN), a = 2 / (n + 1); let s = 0;
    for (let i = 0; i < f.n; i++) {
      if (i < n - 1) { s += x[i]; continue; }
      if (i === n - 1) { s += x[i]; out[i] = s / n; continue; }
      out[i] = out[i - 1] + a * (x[i] - out[i - 1]);
    }
    return out;
  });
}
export function sma(f, n, src = 'c') {
  return memo(f, 'sma' + n + src, () => {
    const x = f[src], out = new Float64Array(f.n).fill(NaN); let s = 0;
    for (let i = 0; i < f.n; i++) { s += x[i]; if (i >= n) s -= x[i - n]; if (i >= n - 1) out[i] = s / n; }
    return out;
  });
}
export function stdev(f, n) {
  return memo(f, 'sd' + n, () => {
    const x = f.c, out = new Float64Array(f.n).fill(NaN);
    for (let i = n - 1; i < f.n; i++) { let m = 0; for (let j = i - n + 1; j <= i; j++) m += x[j]; m /= n; let v = 0; for (let j = i - n + 1; j <= i; j++) v += (x[j] - m) ** 2; out[i] = Math.sqrt(v / n); }
    return out;
  });
}
export function atr(f, n = 14) {
  return memo(f, 'atr' + n, () => {
    const out = new Float64Array(f.n).fill(NaN); let s = 0;
    for (let i = 0; i < f.n; i++) {
      const tr = i === 0 ? f.h[i] - f.l[i] : Math.max(f.h[i] - f.l[i], Math.abs(f.h[i] - f.c[i - 1]), Math.abs(f.l[i] - f.c[i - 1]));
      if (i < n) { s += tr; if (i === n - 1) out[i] = s / n; } else out[i] = (out[i - 1] * (n - 1) + tr) / n;
    }
    return out;
  });
}
export function rsi(f, n) {
  return memo(f, 'rsi' + n, () => {
    const out = new Float64Array(f.n).fill(NaN); let g = 0, l = 0;
    for (let i = 1; i < f.n; i++) {
      const d = f.c[i] - f.c[i - 1], up = Math.max(d, 0), dn = Math.max(-d, 0);
      if (i <= n) { g += up; l += dn; if (i === n) { g /= n; l /= n; out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l); } continue; }
      g = (g * (n - 1) + up) / n; l = (l * (n - 1) + dn) / n; out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
    }
    return out;
  });
}
/** Máximo/mínimo de las n velas ANTERIORES (sin incluir la actual). */
export function donch(f, n) {
  return memo(f, 'dc' + n, () => {
    const hi = new Float64Array(f.n).fill(NaN), lo = new Float64Array(f.n).fill(NaN);
    for (let i = n; i < f.n; i++) { let a = -Infinity, b = Infinity; for (let j = i - n; j < i; j++) { if (f.h[j] > a) a = f.h[j]; if (f.l[j] < b) b = f.l[j]; } hi[i] = a; lo[i] = b; }
    return { hi, lo };
  });
}
/** Tendencia como la del bot: cierre y EMA20 sobre EMA50, y EMA50 subiendo (3 velas). */
export function trendDir(f, k) {
  if (k < 0) return 0;
  const c = f.c[k], e20 = ema(f, 20)[k], e50 = ema(f, 50), b = k - 3 >= 0 ? e50[k - 3] : NaN;
  if (![c, e20, e50[k], b].every(Number.isFinite)) return 0;
  if (c > e50[k] && e20 > e50[k] && e50[k] > b) return 1;
  if (c < e50[k] && e20 < e50[k] && e50[k] < b) return -1;
  return 0;
}

// ------------------------------------------------------------------ costos (conservadores, fijados en el protocolo)
export function spreadAt(price, ts, mult = 1) {
  const h = Math.floor(hourUTC(ts)), d = dowUTC(ts);
  let s = Math.max(0.20, 0.00008 * price);
  if (h === 21 || h === 22) s *= 4; else if (h === 23) s *= 2; else if (h < 2) s *= 1.5;
  if (d === 5 && h >= 20) s = Math.max(s, Math.max(0.20, 0.00008 * price) * 3);
  return s * mult;
}
export const COMMISSION_OZ = 0.07, SWAP_LONG = 0.065, SWAP_SHORT = 0.015;

/**
 * Ejecuta una lista de señales con una posición a la vez.
 * señal: { i, side, stop, tp|null, hold (velas M5), exitFn?(j)→bool (al cierre de j), flatFri?:bool }
 * opts: { delay (velas extra antes de entrar; 1 = perfil bot), costMult }
 * Devuelve operaciones con resultado por onza YA neto de costos y en R.
 */
export function execute(D, signals, opts = {}) {
  const delay = opts.delay ?? 1, cm = opts.costMult ?? 1, out = [];
  let busyUntil = -1;
  for (const s of signals) {
    if (s.i <= busyUntil) continue;
    const e = s.i + 1 + delay;
    if (e >= D.n) break;
    if (D.ts[e] - (D.ts[s.i] + M5) > 1800 + delay * M5) continue;           // mercado cerrado entre señal y entrada: señal vieja
    const side = s.side, sp = spreadAt(D.o[e], D.ts[e], cm);
    const entry = D.o[e] + side * (sp / 2 + (0.25 * sp + 0.05) * cm);
    const riskOz = (entry - s.stop) * side;
    if (!(riskOz > 0)) continue;                                            // el precio ya pasó el stop
    if (s.tp != null && (s.tp - entry) * side <= 0) continue;               // ya pasó el objetivo
    if (opts.protect !== false) {                                           // mismas protecciones que el bot activo
      const base = Math.max(0.20, 0.00008 * D.o[e]) * cm, exitCost = sp / 2 + (0.5 * sp + 0.10) * cm, cost = (entry - D.o[e]) * side + exitCost + COMMISSION_OZ * cm;
      const loss = riskOz + exitCost + COMMISSION_OZ * cm;
      if (sp > 2 * base + 1e-12) { if (opts.rej) opts.rej.SPREAD++; continue; }                  // spread ampliado
      if (cost / loss > 0.30) { if (opts.rej) opts.rej.COSTS++; continue; }                      // costos > 30 % de la pérdida máxima
      if (s.tp != null && ((s.tp - entry) * side - sp / 2 - COMMISSION_OZ * cm) / loss < 1.2) { if (opts.rej) opts.rej.RR++; continue; }   // beneficio/riesgo neto < 1,2
    }
    let x = -1, px = 0, why = '', swaps = 0, pendingExit = -1;
    let lastDay = dayKey(D.ts[e]);
    const maxJ = Math.min(D.n - 1, e + s.hold - 1);
    for (let j = e; j < D.n; j++) {
      const dk = dayKey(D.ts[j]);
      if (dk !== lastDay) {                                                  // cambio de día con la posición abierta: swap
        for (let d = lastDay; d < dk; d++) { const wd = new Date(((d + 1) * 86400 + DAY_START_H * 3600) * 1000).getUTCDay(); if (wd === 0 || wd === 6) continue; swaps += (wd === 3 ? 3 : 1) * D.o[j] * (side > 0 ? SWAP_LONG : SWAP_SHORT) / 365 * cm; }
        lastDay = dk;
      }
      const spj = spreadAt(D.o[j], D.ts[j], cm), half = spj / 2;
      if (j === pendingExit) { x = j; px = D.o[j] - side * (half + (0.25 * spj + 0.05) * cm); why = 'señal'; break; }
      // precios de salida: una compra sale al bid (precio − medio spread), una venta al ask
      const lowX = D.l[j] - side * half, highX = D.h[j] - side * half, openX = D.o[j] - side * half;
      const hitStop = side > 0 ? lowX <= s.stop : D.h[j] + half >= s.stop;
      if (hitStop) { const base = side > 0 ? Math.min(s.stop, openX) : Math.max(s.stop, D.o[j] + half); x = j; px = base - side * (0.5 * spj + 0.10) * cm; why = 'stop'; break; }
      if (s.tp != null) {
        const hitTp = side > 0 ? highX >= s.tp : D.l[j] + half <= s.tp;
        if (hitTp) { x = j; px = side > 0 ? Math.max(s.tp, openX) : Math.min(s.tp, D.o[j] + half); why = 'objetivo'; break; }
      }
      const nextGap = j + 1 < D.n ? D.ts[j + 1] - D.ts[j] : 0;
      const friClose = s.flatFri && dowUTC(D.ts[j]) === 5 && hourUTC(D.ts[j]) >= 20.5;
      if (j >= maxJ || friClose || (s.flatGap && nextGap > 3 * 3600)) { x = j; px = D.c[j] - side * (half + (0.25 * spj + 0.05) * cm); why = j >= maxJ ? 'tiempo' : 'cierre'; break; }
      if (s.exitFn && pendingExit < 0 && s.exitFn(j)) pendingExit = j + 1 + delay;
    }
    if (x < 0) break;                                                        // datos terminados con la posición abierta
    const pnlOz = (px - entry) * side - COMMISSION_OZ * cm - swaps;
    out.push({ i: s.i, e, x, side, ts: D.ts[e], xts: D.ts[x] + M5, entry, exit: px, riskOz, pnlOz, r: pnlOz / riskOz, why, swaps });
    busyUntil = x + (pendingExit === x ? 0 : 0);
  }
  return out;
}

// ------------------------------------------------------------------ capital: tamaños ejecutables
export const ACCOUNTS = { 'estándar (1 oz)': 1, 'micro (0,1 oz)': 0.1, 'cent/fraccional (0,01 oz)': 0.01 };
/**
 * Aplica tamaños reales a operaciones de una o varias estrategias (eventos en orden temporal, capital realizado).
 * trades: [{ts, xts, entry, riskOz, pnlOz, w?}] con w = fracción del riesgo asignada (cartera).
 */
export function sizeTrades(trades, { capital, riskPct, step, lev = 20, marginMax = 0.5 }) {
  const ev = [];
  trades.forEach((t, k) => { ev.push([t.ts, 1, k]); ev.push([t.xts, 0, k]); });
  ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let eq = capital, peak = capital, maxDD = 0, rej = 0, done = 0, marginUsed = 0;
  const oz = new Float64Array(trades.length), daily = new Map();
  for (const [t, kind, k] of ev) {
    const tr = trades[k];
    if (kind === 1) {
      const budget = eq * riskPct / 100 * (tr.w ?? 1);
      let q = Math.floor(budget / tr.riskOz / step + 1e-9) * step;
      const freeMargin = eq * marginMax - marginUsed;
      if (q * tr.entry / lev > freeMargin) q = Math.floor(freeMargin * lev / tr.entry / step + 1e-9) * step;
      if (q < step - 1e-12) { rej++; oz[k] = 0; continue; }
      oz[k] = q; marginUsed += q * tr.entry / lev;
    } else {
      if (!oz[k]) continue;
      const pnl = oz[k] * tr.pnlOz; eq += pnl; marginUsed -= oz[k] * tr.entry / lev; done++;
      const d = dayKey(t); daily.set(d, (daily.get(d) || 0) + pnl);
      if (eq > peak) peak = eq; maxDD = Math.max(maxDD, (peak - eq) / peak);
      if (eq <= 0) { eq = 0; break; }
    }
  }
  return { final: eq, ret: eq / capital - 1, maxDD, rejected: rej, executed: done, daily };
}
