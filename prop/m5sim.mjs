// Simulación de cuentas de fondeo vela a vela (M5) con las operaciones del laboratorio: equity flotante en el peor
// precio de cada vela, cambio de día de la empresa, cierre obligado antes del fin de semana y bloqueo por noticias.
import { PropAccount, guardSize } from './rules.mjs';
import { spreadAt, dowUTC, hourUTC } from '../lab/engine.mjs';

// Noticias de alto impacto conocidas de antemano (aproximación): empleo de EE. UU. (primer viernes) y FOMC.
const FOMC = ['2025-01-29', '2025-03-19', '2025-05-07', '2025-06-18', '2025-07-30', '2025-09-17', '2025-10-29', '2025-12-10',
  '2026-01-28', '2026-03-18', '2026-04-29', '2026-06-17', '2026-07-29', '2026-09-16', '2026-10-28', '2026-12-09'];
const usDst = t => { const m = new Date(t * 1000).getUTCMonth(); return m >= 2 && m <= 9; };
export function newsWindow(t) {
  const d = new Date(t * 1000), day = d.toISOString().slice(0, 10), h = hourUTC(t);
  const nfp = d.getUTCDay() === 5 && d.getUTCDate() <= 7, nfpH = usDst(t) ? 12.5 : 13.5;
  if (nfp && Math.abs(h - nfpH) <= 5 / 60 + 1e-9) return 'empleo EE. UU.';
  if (FOMC.includes(day) && Math.abs(h - (usDst(t) ? 18 : 19)) <= 5 / 60 + 1e-9) return 'FOMC';
  return null;
}

/**
 * Recorre operaciones (de lab/engine.execute, con e/x índices de vela) sobre una cuenta de fondeo.
 * Devuelve la historia de la cuenta desde `tStart` hasta aprobar/eliminarse/terminar los datos.
 */
export function runAccount(D, trades, cfg, size, guard, { tStart, stage = 0, lotOz = 1, log = null } = {}) {
  let acc = new PropAccount(cfg, size, stage, tStart);
  const ev = { passes: [], payouts: 0, end: null, trades: 0, skipped: {}, fundedAt: null };
  const skip = k => { ev.skipped[k] = (ev.skipped[k] || 0) + 1; };
  for (const tr of trades) {
    if (tr.ts < tStart) continue;
    if (acc.status !== 'activa') break;
    acc.mark(tr.ts, 0);
    if (acc.funded) { const pay = acc.payout(tr.ts); if (pay) { ev.payouts += pay; ev.firstPayoutT ??= tr.ts; } }
    const blockNews = acc.funded ? cfg.funded.newsBlock : !!cfg.newsAllPhases;
    if (blockNews && (newsWindow(tr.ts) || newsWindow(tr.xts))) { skip('noticia'); continue; }
    const g = guard.fixedOz ? { usd: guard.fixedOz * tr.riskOz, why: '' } : guardSize(acc, guard);
    if (!g.usd) { skip(g.why); if (g.why.startsWith('sin margen')) { acc.fail(tr.ts, 'sin margen para operar (abandono)'); break; } continue; }
    const oz = Math.floor(g.usd / tr.riskOz / lotOz + 1e-9) * lotOz;
    if (oz < lotOz) { skip('tamaño menor al mínimo'); continue; }
    if (oz * tr.entry / cfg.leverage > acc.equity * 0.9) { skip('margen'); continue; }
    acc.open(tr.ts); ev.trades++;
    // recorrido vela a vela: flotante en el peor precio (compra: mínimo − medio spread; venta: máximo + medio spread)
    let x = tr.x, pnlOz = tr.pnlOz, alive = true;
    for (let j = tr.e; j <= tr.x; j++) {
      if (acc.funded && cfg.funded.weekendFlat && dowUTC(D.ts[j]) === 5 && hourUTC(D.ts[j]) >= 20.5) {
        const sp = spreadAt(D.c[j], D.ts[j]); x = j; pnlOz = (D.c[j] - tr.side * (sp / 2 + 0.25 * sp + 0.05) - tr.entry) * tr.side - 0.07; break;
      }
      const sp = spreadAt(D.o[j], D.ts[j]), stopFill = tr.entry - tr.side * (tr.riskOz + 0.5 * sp + 0.10);
      let worst = tr.side > 0 ? D.l[j] - sp / 2 : D.h[j] + sp / 2;
      if (j === tr.x && tr.why === 'stop') worst = tr.exit;                       // la orden stop ejecutó a este precio
      else worst = tr.side > 0 ? Math.max(worst, stopFill) : Math.min(worst, stopFill);   // el stop limita el flotante
      if (!acc.mark(D.ts[j], oz * (worst - tr.entry) * tr.side)) { alive = false; break; }
    }
    if (!alive) { if (log) log(acc); break; }
    if (!acc.close(D.ts[x] + 300, oz * pnlOz)) break;
    if (acc.phaseDone()) {
      ev.passes.push({ stage: acc.stage, t: D.ts[x] + 300 });
      if (acc.stage + 1 >= cfg.phases.length && ev.fundedAt === null) ev.fundedAt = D.ts[x] + 300;
      const n = new PropAccount(cfg, size, acc.stage + 1, D.ts[x] + 300); acc = n;
    }
  }
  ev.end = { status: acc.status, reason: acc.reason, stage: acc.stage, t: acc.tEnd, balance: acc.balance };
  return ev;
}

/** Evaluaciones iniciadas en distintas fechas (cada `stepDays`), para medir la probabilidad de aprobar según el momento. */
export function rollingStarts(D, trades, cfg, size, guard, { from, to, stepDays = 7 }) {
  const res = [];
  for (let t = from; t < to; t += stepDays * 86400) {
    const ev = runAccount(D, trades, cfg, size, guard, { tStart: t });
    const fundedLost = ev.fundedAt !== null && ev.end.status !== 'activa';
    res.push({ start: new Date(t * 1000).toISOString().slice(0, 10), passed: ev.fundedAt !== null, days: ev.fundedAt ? (ev.fundedAt - t) / 86400 : null,
      ret: (ev.end.balance - size) / size + ev.payouts / size, availDays: (D.ts[D.n - 1] - t) / 86400, minEq: ev.minEquity !== undefined ? ev.minEquity : null,
      firstPayoutDays: ev.firstPayoutT ? (ev.firstPayoutT - t) / 86400 : null, fundedLost, fundedDays: ev.fundedAt ? ((fundedLost ? ev.end.t : D.ts[D.n - 1]) - ev.fundedAt) / 86400 : null,
      end: ev.end.status === 'activa' ? (ev.fundedAt ? 'fondeada, sigue activa' : 'sin resolver') : ev.end.reason + (ev.end.stage >= cfg.phases.length ? ' (ya fondeada)' : ''), payouts: ev.payouts, trades: ev.trades });
  }
  return res;
}
