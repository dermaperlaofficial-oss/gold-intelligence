// Simulación del ciclo completo de una cuenta de fondeo con operaciones generadas a partir de estadísticas reales
// del laboratorio (escenarios). Compra hipotética → fases → fondeo → retiros → eliminación → nueva compra.
import { PropAccount, guardSize, propDay } from './rules.mjs';

export function rng(seed = 1) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const gauss = r => { let s = 0; for (let k = 0; k < 6; k++) s += r(); return (s - 3) * Math.SQRT2; };

/**
 * Escenario de operaciones: tasa por día hábil, probabilidad de ganar, R medio y su error estándar.
 * Las pérdidas valen −1 R con deslizamiento ocasional (hasta −1,25 R); las ganancias se ajustan para que la media
 * coincida con la observada. Cada camino toma una expectativa distinta dentro de su incertidumbre estadística.
 */
export function makeScenario({ name, perDay, win, exp, se, holdH = 16, note = '' }) { return { name, perDay, win, exp, se, holdH, note }; }

function drawTrade(sc, expPath, r) {
  const u = r(), lossR = u < 0.01 ? -(1.5 + r()) : -(1 + (u < 0.11 ? 0.25 * r() : 0.03 * r()));   // 1 %: hueco o noticia (−1,5 a −2,5 R)
  const avgLoss = 1.0285, aw = (expPath + (1 - sc.win) * avgLoss) / sc.win;
  if (r() < sc.win) return { R: Math.max(0.05, aw * (0.7 + 0.6 * r())), mae: -0.7 * r() };
  return { R: lossR, mae: lossR };
}
const isWeekend = t => { const d = new Date(t * 1000), wd = d.getUTCDay(), h = d.getUTCHours(); return wd === 6 || (wd === 5 && h >= 21) || (wd === 0 && h < 22); };

/** Un camino de `days` días calendario: compra evaluaciones de a una hasta el horizonte. */
export function lifecycle(cfg, size, sc, guard, { days = 365, seed = 1, t0 = Date.UTC(2026, 0, 5) / 1000, maxBuys = 20 } = {}) {
  const r = rng(seed), fee = cfg.fees[size], tEnd = t0 + days * 86400;
  const expPath = sc.exp + sc.se * gauss(r);
  const res = { buys: 0, fees: 0, refunds: 0, payouts: 0, fundedAt: null, attempts: [], breaches: [], firstPassDays: null };
  let t = t0, acc = null;
  const buy = () => { acc = new PropAccount(cfg, size, 0, t); res.buys++; res.fees += fee; };
  buy();
  const ratePerSec = sc.perDay / 86400 * 7 / 5;
  while (t < tEnd && res.buys <= maxBuys) {
    t += -Math.log(1 - r()) / ratePerSec;                                      // próxima señal (proceso de Poisson)
    if (t >= tEnd) break;
    if (isWeekend(t)) continue;
    acc.mark(t, 0); if (acc.funded) { const p = acc.payout(t); if (p) { res.payouts += p; if (cfg.refund && !acc.feeRefunded && res.fundedAt !== null) { res.refunds += fee; acc.feeRefunded = true; } } }
    const g = guardSize(acc, guard);
    if (!g.usd) { if (g.why.startsWith('sin margen')) { acc.fail(t, 'sin margen para operar (abandono)'); endAttempt(); } continue; }
    const tr = drawTrade(sc, expPath, r);
    let dur = -Math.log(1 - r()) * sc.holdH * 3600;
    // cuentas fondeadas que no permiten fin de semana: se cierra el viernes 20:30 UTC con resultado parcial
    let frac = 1;
    if (acc.funded && cfg.funded.weekendFlat) { const d = new Date(t * 1000); const fri = t + (((5 - d.getUTCDay()) + 7) % 7) * 86400; const cut = Math.floor(fri / 86400) * 86400 + 20.5 * 3600; if (t < cut && t + dur > cut) { frac = (cut - t) / dur; dur = cut - t; } }
    acc.open(t);
    const tMae = t + dur * (0.2 + 0.6 * r()), maeUsd = Math.min(tr.mae, tr.R) * frac * g.usd;
    if (!acc.mark(tMae, maeUsd)) { endAttempt(); continue; }                      // el flotante tocó un límite
    t = t + dur;
    if (!acc.close(t, tr.R * frac * g.usd)) { endAttempt(); continue; }
    if (acc.phaseDone()) {
      if (acc.stage + 1 >= cfg.phases.length) { if (res.fundedAt === null) { res.fundedAt = t; res.firstPassDays = (t - t0) / 86400; res.buysAtFund = res.buys; } }
      const next = new PropAccount(cfg, size, acc.stage + 1, t); next.feeRefunded = acc.feeRefunded; acc = next;
    }
  }
  if (acc && acc.status === 'activa') res.attempts.push({ stage: acc.stage, result: 'en curso' });
  return res;
  function endAttempt() {
    res.attempts.push({ stage: acc.stage, result: acc.reason });
    if (acc.funded) res.breaches.push({ t, reason: acc.reason });
    if (res.buys < maxBuys) buy(); else t = tEnd;
  }
}

/** Resume muchos caminos: probabilidad de fondeo, tiempo, compras, retiros y resultado neto con su incertidumbre. */
export function study(cfg, size, sc, guard, { paths = 2000, days = 365, seed = 7 } = {}) {
  const out = [];
  for (let p = 0; p < paths; p++) out.push(lifecycle(cfg, size, sc, guard, { days, seed: seed * 100003 + p }));
  const q = (a, x) => { const s = a.slice().sort((u, v) => u - v); return s.length ? s[Math.min(s.length - 1, Math.floor(x * s.length))] : null; };
  const net = out.map(o => o.payouts + o.refunds - o.fees);
  const firstPass = out.filter(o => o.fundedAt !== null && o.buysAtFund === 1).length;
  const funded = out.filter(o => o.fundedAt !== null), m = a => a.reduce((s, x) => s + x, 0) / (a.length || 1);
  const fundedBreach = out.filter(o => o.breaches.length > 0).length;
  return {
    firm: cfg.id, size, scenario: sc.name, risk_pct: guard.riskPct,
    p_funded_1y: funded.length / paths, p_first_attempt: firstPass / paths,
    days_to_fund_median: q(funded.map(o => o.firstPassDays), 0.5), buys_mean: m(out.map(o => o.buys)),
    fees_mean: m(out.map(o => o.fees - o.refunds)), payouts_mean: m(out.map(o => o.payouts)),
    net_mean: m(net), net_p10: q(net, 0.1), net_p50: q(net, 0.5), net_p90: q(net, 0.9), p_net_loss: net.filter(x => x < 0).length / paths,
    p_funded_breach: funded.length ? fundedBreach / funded.length : null,
    first_outcome: out.reduce((o, x) => { const k = x.buysAtFund === 1 ? 'fondeada' : (x.attempts[0] ? (x.attempts[0].stage > 0 ? 'eliminada en fase ' + (x.attempts[0].stage + 1) + ': ' : 'eliminada en fase 1: ') + x.attempts[0].result : 'sin resolver al cabo del año'); o[k] = (o[k] || 0) + 1; return o; }, {}),
  };
}
