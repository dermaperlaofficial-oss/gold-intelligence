// Laboratorio GOLD INTELLIGENCE — estadística: métricas, corrección por pruebas múltiples, sobreajuste y Monte Carlo.
import { dayKey } from './engine.mjs';

export function rng(seed = 12345) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const mean = a => a.reduce((s, x) => s + x, 0) / (a.length || 1);
const sd = a => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
export const r4 = x => (Number.isFinite(x) ? Math.round(x * 1e4) / 1e4 : x);

/** Días hábiles (lun–vie) del período, como claves de día operativo. */
export function tradingDays(t0, t1) {
  const out = []; for (let d = dayKey(t0); d <= dayKey(t1 - 1); d++) { const wd = new Date((d * 86400 + 22 * 3600 + 3 * 3600) * 1000).getUTCDay(); if (wd >= 1 && wd <= 5) out.push(d); }
  return out;
}
export function dailyR(trades, days) {
  const m = new Map(days.map(d => [d, 0]));
  for (const t of trades) { const d = dayKey(t.xts - 1); if (m.has(d)) m.set(d, m.get(d) + t.r); }
  return days.map(d => m.get(d));
}
export function summary(trades, t0, t1) {
  const R = trades.map(t => t.r), n = R.length, days = tradingDays(t0, t1);
  const wins = R.filter(x => x > 0), loss = R.filter(x => x <= 0), gp = wins.reduce((s, x) => s + x, 0), gl = -loss.reduce((s, x) => s + x, 0);
  let cum = 0, peak = 0, dd = 0, streak = 0, maxStreak = 0;
  for (const r of R) { cum += r; peak = Math.max(peak, cum); dd = Math.max(dd, peak - cum); streak = r <= 0 ? streak + 1 : 0; maxStreak = Math.max(maxStreak, streak); }
  const m = mean(R), s = sd(R), dr = dailyR(trades, days), dm = mean(dr), ds = sd(dr);
  const negDays = dr.filter(x => x < 0).length, actDays = dr.filter(x => x !== 0).length;
  return { n, per_day: r4(n / Math.max(1, days.length)), win: r4(n ? wins.length / n : 0), exp_r: r4(m), sd_r: r4(s), lcb_r: r4(n > 1 ? m - 1.645 * s / Math.sqrt(n) : -Infinity),
    pf: r4(gl > 0 ? gp / gl : (gp > 0 ? 99 : 0)), total_r: r4(cum), dd_r: r4(dd), max_loss_streak: maxStreak, days: days.length,
    neg_day_share: r4(actDays ? negDays / actDays : 0), sharpe_d: r4(ds > 0 ? dm / ds : 0), p: r4(pBoot(R)) };
}
/** p unilateral de que la expectativa sea ≤ 0 (bootstrap del promedio, 4000 remuestreos, semilla fija). */
export function pBoot(R, B = 4000) {
  const n = R.length; if (n < 5) return 1;
  const m = mean(R), c = R.map(x => x - m), rnd = rng(n * 7919 + 17); let cnt = 0;
  for (let b = 0; b < B; b++) { let s = 0; for (let i = 0; i < n; i++) s += c[(rnd() * n) | 0]; if (s / n >= m) cnt++; }
  return (cnt + 1) / (B + 1);
}
export function holm(ps) {
  const idx = ps.map((p, i) => [p, i]).sort((a, b) => a[0] - b[0]), out = new Array(ps.length); let run = 0;
  idx.forEach(([p, i], k) => { run = Math.max(run, Math.min(1, (ps.length - k) * p)); out[i] = run; });
  return out;
}
// ------------------------------------------------------------------ sobreajuste
/** Probabilidad de sobreajuste del backtest (Bailey, Borwein, López de Prado y Zhu 2017), CSCV con S bloques. */
export function pbo(M, S = 10) {
  // M: matriz [variante][día] de resultados diarios
  const N = M.length, T = M[0].length, bl = Math.floor(T / S); if (N < 2 || bl < 2) return null;
  const blocks = [...Array(S).keys()], combos = [];
  const rec = (start, pick) => { if (pick.length === S / 2) { combos.push(pick.slice()); return; } for (let i = start; i < S; i++) { pick.push(i); rec(i + 1, pick); pick.pop(); } };
  rec(0, []);
  const stat = (row, bs) => { const v = []; for (const b of bs) for (let t = b * bl; t < (b + 1) * bl; t++) v.push(row[t]); const s = sd(v); return s > 0 ? mean(v) / s : (mean(v) > 0 ? 1e9 : mean(v) < 0 ? -1e9 : 0); };
  let below = 0;
  for (const is of combos) {
    const os = blocks.filter(b => !is.includes(b));
    let best = 0, bv = -Infinity; for (let v = 0; v < N; v++) { const s = stat(M[v], is); if (s > bv) { bv = s; best = v; } }
    const oss = M.map(row => stat(row, os)), mine = oss[best];
    const rank = oss.filter(x => x < mine).length + 0.5 * (oss.filter(x => x === mine).length - 1) + 1;
    const w = rank / (N + 1); if (Math.log(w / (1 - w)) <= 0) below++;
  }
  return below / combos.length;
}
function ninv(p) {   // inversa de la normal (Acklam)
  const a = [-39.6968302866538, 220.946098424521, -275.928510446969, 138.357751867269, -30.6647980661472, 2.50662827745924], b = [-54.4760987982241, 161.585836858041, -155.698979859887, 66.8013118877197, -13.2806815528857], c = [-0.00778489400243029, -0.322396458041136, -2.40075827716184, -2.54973253934373, 4.37466414146497, 2.93816398269878], d = [0.00778469570904146, 0.32246712907004, 2.445134137143, 3.75440866190742];
  const pl = 0.02425; let q, r;
  if (p < pl) { q = Math.sqrt(-2 * Math.log(p)); return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
  if (p > 1 - pl) { q = Math.sqrt(-2 * Math.log(1 - p)); return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
  q = p - 0.5; r = q * q; return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}
function ncdf(x) { const t = 1 / (1 + 0.2316419 * Math.abs(x)), dd = 0.3989423 * Math.exp(-x * x / 2), p = dd * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return x > 0 ? 1 - p : p; }
/** Sharpe deflactado (Bailey y López de Prado 2014): probabilidad de que el Sharpe supere al máximo esperado por azar. */
export function dsr(daily, nTrials, varSR) {
  const T = daily.length; if (T < 10) return 0;
  const m = mean(daily), s = sd(daily); if (!(s > 0)) return 0;
  const sr = m / s, sk = daily.reduce((a, x) => a + ((x - m) / s) ** 3, 0) / T, ku = daily.reduce((a, x) => a + ((x - m) / s) ** 4, 0) / T;
  const g = 0.5772156649, N = Math.max(2, nTrials);
  const sr0 = Math.sqrt(Math.max(varSR, 1e-12)) * ((1 - g) * ninv(1 - 1 / N) + g * ninv(1 - 1 / (N * Math.E)));
  return ncdf((sr - sr0) * Math.sqrt(T - 1) / Math.sqrt(Math.max(1e-9, 1 - sk * sr + (ku - 1) / 4 * sr * sr)));
}
export const sharpe = d => { const s = sd(d); return s > 0 ? mean(d) / s : 0; };
// ------------------------------------------------------------------ Monte Carlo
/** Remuestreo estacionario por bloques de rendimientos diarios (fracción del capital). */
export function monteCarlo(dailyRet, { years = 1, paths = 5000, block = 5, seed = 99, goalFrac = null } = {}) {
  const n = dailyRet.length; if (n < 20) return null;
  const rnd = rng(seed), H = 252 * years, finals = [], dds = [], avgs = [];
  let ruin = 0, neg = 0, dd20 = 0, goalHit = 0;
  for (let p = 0; p < paths; p++) {
    let eq = 1, peak = 1, md = 0, k = (rnd() * n) | 0, sum = 0;
    for (let t = 0; t < H; t++) {
      if (rnd() < 1 / block) k = (rnd() * n) | 0; else k = (k + 1) % n;
      const r = dailyRet[k]; sum += r * eq; eq *= 1 + r; if (eq <= 0) { eq = 0; break; }
      if (eq > peak) peak = eq; md = Math.max(md, 1 - eq / peak);
    }
    finals.push(eq); dds.push(md); avgs.push(sum / H);
    if (eq < 0.5) ruin++; if (eq < 1) neg++; if (md > 0.2) dd20++; if (goalFrac !== null && sum / (H * 7 / 5) >= goalFrac) goalHit++;
  }
  const q = (a, x) => { const s = a.slice().sort((u, v) => u - v); return s[Math.min(s.length - 1, Math.floor(x * s.length))]; };
  return { median_ret: r4(q(finals, 0.5) - 1), p05_ret: r4(q(finals, 0.05) - 1), p95_ret: r4(q(finals, 0.95) - 1), p_loss_year: r4(neg / paths),
    p_dd20: r4(dd20 / paths), p_ruin50: r4(ruin / paths), median_dd: r4(q(dds, 0.5)), p_goal: goalFrac === null ? null : r4(goalHit / paths) };
}
export { mean, sd };
