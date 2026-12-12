// Validación de estrategias para fondeo con velas M5 reales (requiere los datos; ver LEEME.md).
// Uso: node prop/run_real.mjs <m5.json> <salida>   (también corre con datos sintéticos para pruebas)
import fs from 'node:fs';
import { loadM5, frames, execute, iso } from '../lab/engine.mjs';
import { summary } from '../lab/stats.mjs';
import { adaptiveCatalog, adaptiveSignals } from './adaptive.mjs';
import { FIRMS } from './firms.mjs';
import { rollingStarts } from './m5sim.mjs';
import { rng } from './sim.mjs';

const PROGRAMS = process.env.PROP_PROGRAMS ? process.env.PROP_PROGRAMS.split(',') : ['FTMO-2S', 'FTMO-1S', '5ERS-HS', 'FN-2S'], RISKS = [0.25, 0.5, 1.0], SIZE = 100000;

/** Economía de evaluaciones reales iniciadas en distintas fechas (dentro del horizonte de los datos). */
function startsEconomics(starts, fee, refund) {
  const m = a => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null), med = a => { const s = a.slice().sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : null; };
  const passed = starts.filter(s => s.passed), paid = starts.filter(s => s.firstPayoutDays !== null);
  const net = starts.map(s => s.payouts + (refund && s.payouts > 0 ? fee : 0) - fee);
  return { starts: starts.length, pass_rate: starts.length ? passed.length / starts.length : null, days_to_pass_median: med(passed.map(s => s.days)),
    payout_rate: starts.length ? paid.length / starts.length : null, days_to_first_payout_median: med(paid.map(s => s.firstPayoutDays)),
    funded_lost_rate: passed.length ? passed.filter(s => s.fundedLost).length / passed.length : null, net_mean_per_start: m(net), fee };
}

export function runReal(D, { holdoutStart, topN = 20, perms = 300, stepDays = 7, log = () => {} } = {}) {
  const t0 = D.ts[0], tEnd = D.ts[D.n - 1] + 300, tH = holdoutStart ?? tEnd - 182 * 86400, F = frames(D), cache = {};
  const V = adaptiveCatalog();
  log(`${V.length} variantes adaptativas · desarrollo ${iso(t0)} → ${iso(tH)} · reserva hasta ${iso(tEnd)}`);
  for (const v of V) { v.trades = execute(D, adaptiveSignals(F, v, cache), { delay: 1 }); const dev = v.trades.filter(t => t.ts < tH); v.dev = summary(dev, t0, tH); }
  // preselección SÓLO con el desarrollo: cota inferior de la expectativa (≥ 30 operaciones)
  const pre = V.filter(v => v.dev.n >= 30).sort((a, b) => b.dev.lcb_r - a.dev.lcb_r).slice(0, topN);
  const r = rng(2026), out = []; perms = process.env.PROP_PERMS !== undefined ? +process.env.PROP_PERMS : perms;
  for (const pid of PROGRAMS) {
    const cfg = FIRMS.find(f => f.id === pid);
    for (const riskPct of RISKS) {
      const guard = { riskPct };
      let best = null;
      for (const v of pre) {
        const starts = rollingStarts(D, v.trades.filter(t => t.ts < tH), cfg, SIZE, guard, { from: t0 + 60 * 86400, to: tH - 30 * 86400, stepDays });
        const rate = starts.filter(s => s.passed).length / Math.max(1, starts.length);
        if (!best || rate > best.rate) best = { v, rate, starts };
      }
      if (!best) continue;
      // nulo por permutación que REPITE la selección: a cada variante preseleccionada se le asigna dirección al azar
      // (mismas entradas, salidas y costos) y se toma la MEJOR tasa de aprobación, como hicimos con las reales.
      const nullRates = [];
      for (let p = 0; p < perms; p++) {
        let mx = 0;
        for (const v of pre) {
          const flip = v.trades.filter(t => t.ts < tH).map(t => (r() < 0.5 ? t : { ...t, side: -t.side, pnlOz: -t.pnlOz - 2 * 0.07, r: (-t.pnlOz - 2 * 0.07) / t.riskOz }));
          const s = rollingStarts(D, flip, cfg, SIZE, guard, { from: t0 + 60 * 86400, to: tH - 30 * 86400, stepDays });
          mx = Math.max(mx, s.filter(x => x.passed).length / Math.max(1, s.length));
        }
        nullRates.push(mx);
      }
      const pNull = (nullRates.filter(x => x >= best.rate).length + 1) / (perms + 1);
      const hold = rollingStarts(D, best.v.trades, cfg, SIZE, guard, { from: tH, to: tEnd - 20 * 86400, stepDays });
      const econ = startsEconomics(hold, cfg.fees[SIZE], cfg.refund), econDev = startsEconomics(best.starts, cfg.fees[SIZE], cfg.refund);
      out.push({ econ_holdout: econ, econ_dev: econDev, program: pid, risk_pct: riskPct, variant: best.v.key, label: best.v.label, dev_pass_rate: best.rate, null_mean: nullRates.reduce((s, x) => s + x, 0) / perms, p_vs_null: pNull,
        holdout_pass_rate: hold.filter(s => s.passed).length / Math.max(1, hold.length), holdout_starts: hold.length, holdout: hold, dev_starts: best.starts.length });
      log(`${pid} ${riskPct}%: ${best.v.key} aprueba ${(best.rate * 100).toFixed(0)} % en desarrollo (azar ${(out[out.length - 1].null_mean * 100).toFixed(0)} %, p=${pNull.toFixed(3)}) · reserva ${(out[out.length - 1].holdout_pass_rate * 100).toFixed(0)} %`);
    }
  }
  // corrección de Holm sobre las comparaciones contra el azar (programas × riesgos)
  const idx = out.map((o, i) => [o.p_vs_null, i]).sort((a, b) => a[0] - b[0]); let run = 0;
  idx.forEach(([p, i], k) => { run = Math.max(run, Math.min(1, (out.length - k) * p)); out[i].p_holm = run; });
  return { variants: V.length, preselected: pre.map(v => ({ key: v.key, label: v.label, ...v.dev })), results: out, holdout_start: iso(tH),
    note: 'La reserva ya fue mirada en estudios anteriores: no es una prueba independiente.' };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [, , dataPath, outDir = 'out-prop'] = process.argv;
  const D = loadM5(dataPath), R = runReal(D, { holdoutStart: Date.parse('2026-06-12T00:00:00Z') / 1000, log: m => console.log(m) });
  fs.mkdirSync(outDir, { recursive: true }); fs.writeFileSync(`${outDir}/fondeo_real${process.env.PROP_PROGRAMS ? '_' + process.env.PROP_PROGRAMS : ''}.json`, JSON.stringify(R));
}
