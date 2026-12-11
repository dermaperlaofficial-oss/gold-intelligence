// Laboratorio GOLD INTELLIGENCE — familias de estrategias (fijadas en PROTOCOLO.md antes de ver resultados).
// Cada variante devuelve señales {i, side, stop, tp, hold, exitFn?, flatFri?}: i es la vela M5 a cuyo cierre se decide.
import { ema, sma, stdev, atr, rsi, donch, trendDir, hourUTC, dowUTC, dayKey, DAY_START_H } from './engine.mjs';

const H = 12;                                    // velas M5 por hora
const HTF = { M5: 'H1', M15: 'H4', H1: 'D1', H4: 'D1' };
const fin = (...v) => v.every(Number.isFinite);
const atrRatio = f => { const a = atr(f, 14); const key = 'atrr'; return f.cache[key] ??= (() => { const s = new Float64Array(f.n).fill(NaN), al = 2 / 101; let m = NaN, cnt = 0, acc = 0; for (let i = 0; i < f.n; i++) { if (!Number.isFinite(a[i])) continue; if (cnt < 100) { acc += a[i]; cnt++; if (cnt === 100) m = acc / 100; continue; } m = m + al * (a[i] - m); s[i] = a[i] / m; } return s; })(); };
const each = (f, fn) => { const out = []; for (let k = 1; k < f.n; k++) { const i = f.firstIdx[k]; if (i < 0) continue; const s = fn(k, i); if (s) { s.i ??= i; out.push(s); } } return out; };
const inWin = (ts, w) => !w || (hourUTC(ts) >= w[0] && hourUTC(ts) < w[1]);
const closeT = (f, k) => f.ts[k] + f.sec;

function RU(F, o) {
  const f = F[o.tf], a = atr(f, 14), ar = atrRatio(f), dc = donch(f, o.n), T = o.trend ? F[o.trend] : null;
  return each(f, (k, i) => {
    if (!inWin(closeT(f, k) - 1, o.win) || !fin(a[k], dc.hi[k])) return null;
    if (Number.isFinite(ar[k]) && ar[k] > 2) return null;
    const c = f.c[k], side = c > dc.hi[k] && c > f.o[k] ? 1 : c < dc.lo[k] && c < f.o[k] ? -1 : 0;
    if (!side) return null;
    if (T && trendDir(T, T.avail[i]) !== side) return null;
    return { side, stop: c - side * 1.5 * a[k], tp: c + side * o.rr * 1.5 * a[k], hold: o.holdH * H, flatFri: !!o.eod };
  });
}
function RE(F, o) {
  const f = F[o.tf], T = F[o.trend], a = atr(f, 14), r = rsi(f, 14), e = ema(f, 20);
  return each(f, (k, i) => {
    if (k < 3 || !inWin(closeT(f, k) - 1, o.win)) return null;
    const t = trendDir(T, T.avail[i]); if (!t) return null;
    const c = f.c[k]; if (!fin(a[k], r[k], e[k], e[k - 1])) return null;
    let stop;
    if (t > 0) { if (!((f.l[k - 1] <= e[k - 1] || f.l[k] <= e[k]) && c > e[k] && c > f.o[k] && r[k] >= 40 && r[k] <= 68)) return null; stop = Math.min(f.l[k], f.l[k - 1], f.l[k - 2]) - o.pad * a[k]; }
    else { if (!((f.h[k - 1] >= e[k - 1] || f.h[k] >= e[k]) && c < e[k] && c < f.o[k] && r[k] >= 32 && r[k] <= 60)) return null; stop = Math.max(f.h[k], f.h[k - 1], f.h[k - 2]) + o.pad * a[k]; }
    let dist = (c - stop) * t;
    if (dist < o.minStop * a[k]) { dist = o.minStop * a[k]; stop = c - t * dist; }
    if (dist > o.maxStop * a[k]) return null;
    return { side: t, stop, tp: c + t * o.rr * dist, hold: o.holdH * H, flatFri: o.tf === 'M5' || o.tf === 'M15' };
  });
}
function RA(F, o) {
  const f = F.M15, a = atr(f, 14), done = new Set();
  return each(f, (k, i) => {
    const t = closeT(f, k), h = hourUTC(t - 1), day = Math.floor(t / 86400);
    if (!(h >= o.r1 && h < o.until) || done.has(day) || !Number.isFinite(a[k])) return null;
    const r0 = day * 86400 + o.r0 * 3600, r1 = day * 86400 + o.r1 * 3600;
    let hi = -Infinity, lo = Infinity, nIn = 0;
    for (let j = k; j >= 0 && f.ts[j] >= r0; j--) if (f.ts[j] + 900 <= r1) { hi = Math.max(hi, f.h[j]); lo = Math.min(lo, f.l[j]); nIn++; }
    if (nIn < Math.floor((o.r1 - o.r0) * 4 * 0.8)) return null;
    const w = hi - lo; if (w < 1.0 * a[k] || w > 8 * a[k]) return null;
    const c = f.c[k], side = c > hi ? 1 : c < lo ? -1 : 0; if (!side) return null;
    done.add(day);
    const stop = o.stopMode === 'rango' ? (side > 0 ? lo : hi) : c - side * 1.5 * a[k], dist = (c - stop) * side;
    if (dist <= 0) return null;
    return { side, stop, tp: c + side * o.rr * dist, hold: 8 * H, flatFri: true };
  });
}
function RM(F, o) {
  const f = F[o.tf], r2 = rsi(f, 2), a = atr(f, 14), e200 = ema(f, 200), T = o.trend ? F[o.trend] : null;
  return each(f, (k, i) => {
    if (!fin(r2[k], a[k])) return null;
    const c = f.c[k]; let bias;
    if (T) bias = trendDir(T, T.avail[i]); else { if (!Number.isFinite(e200[k])) return null; bias = c > e200[k] ? 1 : -1; }
    const side = bias > 0 && r2[k] < o.th ? 1 : bias < 0 && r2[k] > 100 - o.th ? -1 : 0;
    if (!side) return null;
    return { side, stop: c - side * o.sl * a[k], tp: c + side * o.tp * a[k], hold: o.holdH * H, flatFri: o.tf !== 'H1' };
  });
}
// Ruptura del rango de apertura (Londres 07:00, Nueva York 13:30 UTC): primera ruptura dentro de las 3 horas siguientes.
function ORB(F, o) {
  const D = F.M5, out = [];
  let day = -1, hi = -Infinity, lo = Infinity, n = 0, fired = false;
  const need = o.m / 5;
  for (let i = 0; i < D.n; i++) {
    const t = D.ts[i], d = Math.floor(t / 86400), S = d * 86400 + o.start * 3600, E = S + o.m * 60;
    if (d !== day) { day = d; hi = -Infinity; lo = Infinity; n = 0; fired = false; }
    if (dowUTC(t) === 0 || dowUTC(t) === 6) continue;
    if (t >= S && t + 300 <= E) { hi = Math.max(hi, D.h[i]); lo = Math.min(lo, D.l[i]); n++; continue; }
    if (fired || n < need || t + 300 <= E || t >= E + 3 * 3600) continue;
    const c = D.c[i], side = c > hi ? 1 : c < lo ? -1 : 0; if (!side) continue;
    fired = true;
    const stop = o.stop === 'opuesto' ? (side > 0 ? lo : hi) : (hi + lo) / 2, dist = (c - stop) * side;
    if (dist <= 0) continue;
    const endT = d * 86400 + 20 * 3600, hold = Math.max(1, Math.floor((endT - (t + 300)) / 300));
    out.push({ i, side, stop, tp: o.rr ? c + side * o.rr * dist : null, hold, flatFri: true });
  }
  return out;
}
function BB(F, o) {
  const f = F[o.tf], m = sma(f, 20), sd = stdev(f, 20), a = atr(f, 14);
  return each(f, (k, i) => {
    if (!inWin(closeT(f, k) - 1, o.win) || !fin(m[k], sd[k], a[k])) return null;
    const c = f.c[k], side = c < m[k] - o.dev * sd[k] ? 1 : c > m[k] + o.dev * sd[k] ? -1 : 0;
    if (!side) return null;
    return { side, stop: c - side * o.sl * a[k], tp: m[k], hold: 12 * (f.sec / 300), flatFri: true };
  });
}
// Momentum intradía: el movimiento desde la apertura del día hasta T1 predice el tramo T1→T2.
function MOM(F, o) {
  const D = F.M5, Dd = F.D1, ad = atr(Dd, 14), ah = atr(F.H1, 14), out = [];
  let lastDay = -1, open = NaN;
  for (let i = 0; i < D.n; i++) {
    const dk = dayKey(D.ts[i]); if (dk !== lastDay) { lastDay = dk; open = D.o[i]; }
    const tc = D.ts[i] + 300; if (Math.abs(hourUTC(tc) - o.t1) > 1e-9) continue;
    const kd = Dd.avail[i], kh = F.H1.avail[i]; if (kd < 0 || kh < 0 || !fin(ad[kd], ah[kh])) continue;
    const ret = D.c[i] - open; if (Math.abs(ret) <= o.k * ad[kd] || ret === 0) continue;
    const side = Math.sign(ret), c = D.c[i];
    out.push({ i, side, stop: c - side * 2 * ah[kh], tp: null, hold: Math.round((o.t2 - o.t1) * H), flatFri: true });
  }
  return out;
}
// Estacionalidad por sesión: dirección fija en una franja horaria (hipótesis registradas, no buscadas).
function SEAS(F, o) {
  const D = F.M5, ah = atr(F.H1, 14), out = [];
  for (let i = 0; i < D.n; i++) {
    const tc = D.ts[i] + 300; if (Math.abs(hourUTC(tc) - o.a) > 1e-9 || dowUTC(tc) === 6) continue;
    const kh = F.H1.avail[i]; if (kh < 0 || !Number.isFinite(ah[kh])) continue;
    const len = ((o.b - o.a) + 24) % 24, c = D.c[i];
    out.push({ i, side: o.side, stop: c - o.side * 2.5 * ah[kh], tp: null, hold: Math.round(len * H), flatFri: true });
  }
  return out;
}
// Diarias: señales al cierre de cada día, con salida por cambio de señal (evaluada en cada vela M5 con el último día cerrado).
function dailyRule(F, sideAt, o) {
  const Dd = F.D1, ad = atr(Dd, 20), D = F.M5;
  return each(Dd, (k, i0) => {
    // se decide a las 23:30 UTC (pasado el cambio de día, cuando el spread vuelve a lo normal); sigue siendo causal
    let i = i0; while (i < D.n - 1 && hourUTC(D.ts[i] + 300) >= 21 && hourUTC(D.ts[i] + 300) < 23.5) i++;
    if (Dd.avail[i] !== k) return null;
    const side = sideAt(k); if (!side || !Number.isFinite(ad[k])) return null;
    const c = Dd.c[k];
    return { i, side, stop: c - side * o.stopAtr * ad[k], tp: null, hold: 400 * 24 * H, exitFn: j => { const kj = Dd.avail[j]; return kj > k && o.exitSide(kj, side); } };
  });
}
function TS(F, o) {
  const c = F.D1.c, sg = k => (k - o.L >= 0 ? Math.sign(c[k] - c[k - o.L]) : 0);
  return dailyRule(F, sg, { stopAtr: o.stopAtr, exitSide: (kj, side) => sg(kj) !== side });
}
function MA(F, o) {
  const f = F.D1, a = sma(f, o.fast), b = sma(f, o.slow), sg = k => (fin(a[k], b[k]) ? Math.sign(a[k] - b[k]) : 0);
  return dailyRule(F, sg, { stopAtr: 3, exitSide: (kj, side) => sg(kj) !== side });
}
function DC(F, o) {
  const f = F.D1, en = donch(f, o.n), ex = donch(f, o.x);
  const sg = k => (fin(en.hi[k]) ? (f.c[k] > en.hi[k] ? 1 : f.c[k] < en.lo[k] ? -1 : 0) : 0);
  return dailyRule(F, sg, { stopAtr: 2, exitSide: (kj, side) => (side > 0 ? f.c[kj] < ex.lo[kj] : f.c[kj] > ex.hi[kj]) });
}
// Ruptura por volatilidad (Williams): apertura del día ± k × rango del día anterior; salida al final del día.
function VB(F, o) {
  const D = F.M5, Dd = F.D1, s50 = sma(Dd, 50), out = [];
  let lastDay = -1, open = NaN, fired = false;
  for (let i = 0; i < D.n; i++) {
    const dk = dayKey(D.ts[i]); if (dk !== lastDay) { lastDay = dk; open = D.o[i]; fired = false; }
    if (fired) continue;
    const kd = Dd.avail[i]; if (kd < 0) continue;
    const R = Dd.h[kd] - Dd.l[kd], c = D.c[i], up = open + o.k * R, dn = open - o.k * R;
    let side = c > up ? 1 : c < dn ? -1 : 0; if (!side) continue;
    if (o.trend) { if (!Number.isFinite(s50[kd])) continue; if ((Dd.c[kd] > s50[kd] ? 1 : -1) !== side) continue; }
    fired = true;
    const endT = (dk + 1) * 86400 + DAY_START_H * 3600 - 1800, hold = Math.max(1, Math.floor((endT - (D.ts[i] + 300)) / 300));
    if ((c - open) * side <= 0) continue;
    out.push({ i, side, stop: open, tp: null, hold, flatFri: true });
  }
  return out;
}
function NR(F, o) {
  const f = F[o.tf], out = [];
  let armed = -1, hi = 0, lo = 0;
  for (let k = 7; k < f.n; k++) {
    const i = f.firstIdx[k]; if (i < 0) continue;
    if (armed >= 0 && k - armed <= 6) {
      const c = f.c[k], side = c > hi ? 1 : c < lo ? -1 : 0;
      if (side) { const stop = side > 0 ? lo : hi, dist = (c - stop) * side; if (dist > 0) out.push({ i, side, stop, tp: c + side * o.rr * dist, hold: 24 * (f.sec / 300), flatFri: true }); armed = -1; }
    } else armed = -1;
    let nr = true; const r = f.h[k] - f.l[k];
    for (let j = k - 6; j < k; j++) if (f.h[j] - f.l[j] <= r) { nr = false; break; }
    if (nr) { armed = k; hi = f.h[k]; lo = f.l[k]; }
  }
  return out;
}
// Microoperaciones M5: impulso con expansión de rango en la superposición Londres–Nueva York, o contra un pico extremo.
function SC(F, o) {
  const f = F.M5, a = atr(f, 14), dc = donch(f, 12);
  return each(f, k => {
    if (!inWin(f.ts[k], [12, 16]) || !fin(a[k - 1], dc.hi[k])) return null;
    const tr = f.h[k] - f.l[k], c = f.c[k];
    if (o.mode === 'impulso') {
      if (tr < 1.5 * a[k - 1]) return null;
      const side = c > dc.hi[k] ? 1 : c < dc.lo[k] ? -1 : 0; if (!side) return null;
      return { side, stop: c - side * o.sl * a[k - 1], tp: c + side * o.tp * a[k - 1], hold: 6, flatFri: true };
    }
    if (tr < 3 * a[k - 1]) return null;
    const side = -Math.sign(c - f.o[k]); if (!side) return null;
    return { side, stop: c - side * 1.5 * a[k - 1], tp: c + side * 1.0 * a[k - 1], hold: 12, flatFri: true };
  });
}
function GAP(F, o) {
  const D = F.M5, Dd = F.D1, ad = atr(Dd, 14), out = [];
  for (let i = 1; i < D.n; i++) {
    if (D.ts[i] - D.ts[i - 1] < 24 * 3600) continue;
    const kd = Dd.avail[i]; if (kd < 0 || !Number.isFinite(ad[kd])) continue;
    const gap = D.o[i] - D.c[i - 1]; if (Math.abs(gap) < o.th * ad[kd]) continue;
    const side = -Math.sign(gap), c = D.c[i];
    if ((D.c[i - 1] - c) * side <= 0) continue;
    out.push({ i, side, stop: c - side * Math.abs(gap), tp: D.c[i - 1], hold: 24 * H, flatFri: true });
  }
  return out;
}

const FAM = { RU, RE, RA, RM, ORB, BB, MOM, SEAS, TS, MA, DC, VB, NR, SC, GAP };
export const FAMILY_NAMES = {
  RU: 'Ruptura de N velas', RE: 'Retroceso a EMA20', RA: 'Rango asiático', RM: 'Reversión RSI2', ORB: 'Rango de apertura Londres/NY',
  BB: 'Bollinger contra extremos', MOM: 'Momentum intradía', SEAS: 'Estacionalidad por sesión', TS: 'Momentum diario (serie temporal)',
  MA: 'Cruce de medias diario', DC: 'Canal de Donchian diario', VB: 'Ruptura por volatilidad (Williams)', NR: 'Compresión NR7', SC: 'Microoperaciones M5', GAP: 'Hueco del domingo' };
export const FAMILY_TF = { RU: 'H1', RE: 'H1', RA: 'M15', RM: 'M15', ORB: 'M5', BB: 'M5', MOM: 'M5', SEAS: 'M5', TS: 'D1', MA: 'D1', DC: 'D1', VB: 'M5', NR: 'H1', SC: 'M5', GAP: 'D1' };

/** Catálogo completo de variantes (orden y parámetros fijos). */
export function catalog() {
  const V = [], add = (fam, p, label) => V.push({ key: fam + String(V.filter(v => v.fam === fam).length + 1).padStart(2, '0'), fam, p, label });
  for (const tf of ['M15', 'H1', 'H4']) for (const n of [20, 40]) for (const tr of [false, true]) for (const rr of [1.5, 2.5])
    add('RU', { tf, n, trend: tr ? HTF[tf] : null, rr, holdH: { M15: 8, H1: 48, H4: 120 }[tf], eod: tf === 'M15', win: null }, `Ruptura ${n} velas ${tf}${tr ? ' a favor de ' + HTF[tf] : ''} · ${rr}R`);
  for (const [tf, trend, holdH, pad, minStop, maxStop, win] of [['M5', 'H1', 2, 0.2, 0.5, 2, [7, 17]], ['M15', 'H4', 8, 0.3, 0.7, 2.5, [7, 19]], ['H1', 'D1', 48, 0.5, 1, 3, null], ['H4', 'D1', 240, 0.5, 1, 3, null]])
    for (const rr of [1.5, 2, 3]) add('RE', { tf, trend, holdH, pad, minStop, maxStop, win, rr }, `Retroceso ${tf} a EMA20 a favor de ${trend} · ${rr}R`);
  for (const until of [12, 16]) for (const rr of [1, 1.5, 2]) for (const stopMode of ['rango', 'atr'])
    add('RA', { r0: 0, r1: 7, until, rr, stopMode }, `Rango asiático 0–7 UTC hasta ${until} h · ${rr}R · stop ${stopMode}`);
  for (const [tf, trend, holdH] of [['M5', null, 2], ['M15', null, 8], ['M15', 'H4', 8], ['H1', null, 24], ['H1', 'D1', 24]]) for (const th of [5, 10]) for (const [tp, sl] of [[1, 1.5], [1.5, 1.5]])
    add('RM', { tf, trend, holdH, th, tp, sl }, `RSI2<${th} ${tf} a favor de ${trend || 'EMA200'} · obj ${tp} / stop ${sl} ATR`);
  for (const start of [7, 13.5]) for (const m of [15, 30, 60]) for (const rr of [1, 2, null]) for (const stop of ['opuesto', 'medio'])
    add('ORB', { start, m, rr, stop }, `Apertura ${start === 7 ? 'Londres' : 'Nueva York'} ${m} min · ${rr ? rr + 'R' : 'hasta 20 h'} · stop ${stop}`);
  for (const tf of ['M5', 'M15']) for (const dev of [2, 2.5]) for (const sl of [1, 2]) for (const win of [[0, 6], null])
    add('BB', { tf, dev, sl, win }, `Bollinger ${dev}σ ${tf} · stop ${sl} ATR · ${win ? 'Asia' : 'todo el día'}`);
  for (const t1 of [12, 14]) for (const t2 of [17, 20]) for (const k of [0, 0.25])
    add('MOM', { t1, t2, k }, `Momentum del día a las ${t1} h → salida ${t2} h UTC · umbral ${k} ATR`);
  for (const [a, b, side, lab] of [[23, 6, 1, 'compra Asia'], [23, 6, -1, 'venta Asia'], [7, 12, 1, 'compra Londres'], [13.5, 20, 1, 'compra Nueva York'], [13.5, 20, -1, 'venta Nueva York']])
    add('SEAS', { a, b, side }, `Estacionalidad: ${lab}`);
  for (const L of [20, 60, 120, 250]) for (const stopAtr of [3, 5]) add('TS', { L, stopAtr }, `Momentum ${L} días · stop ${stopAtr} ATR`);
  for (const [fast, slow] of [[10, 50], [20, 100], [50, 200]]) add('MA', { fast, slow }, `Cruce de medias ${fast}/${slow} días`);
  for (const [n, x] of [[20, 10], [55, 20], [20, 20], [55, 10]]) add('DC', { n, x }, `Donchian ${n}/${x} días`);
  for (const k of [0.3, 0.5, 0.7]) for (const trend of [false, true]) add('VB', { k, trend }, `Williams k=${k}${trend ? ' a favor de SMA50' : ''}`);
  for (const tf of ['H1', 'H4']) for (const rr of [1.5, 2.5]) add('NR', { tf, rr }, `NR7 ${tf} · ${rr}R`);
  for (const [tp, sl] of [[0.5, 0.5], [1, 0.5], [0.5, 1], [1, 1]]) add('SC', { mode: 'impulso', tp, sl }, `Micro impulso M5 · obj ${tp} / stop ${sl} ATR`);
  add('SC', { mode: 'contra' }, 'Micro contra pico extremo M5');
  for (const th of [0.3, 0.6]) add('GAP', { th }, `Hueco del domingo > ${th} ATR`);
  return V;
}
export function signalsFor(F, v) { return FAM[v.fam](F, v.p); }
