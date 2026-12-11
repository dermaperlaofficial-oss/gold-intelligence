// Análisis económico del fondeo con escenarios tomados de las estadísticas REALES del laboratorio (24 meses).
// Ninguno está validado: son escenarios condicionales, con la incertidumbre estadística de cada uno.
import fs from 'node:fs';
import { FIRMS } from './firms.mjs';
import { study, makeScenario } from './sim.mjs';

export const ARS = 1621, GOALS = [{ ars: 100000 }, { ars: 333333 }].map(g => ({ ...g, usdYear: g.ars / ARS * 365 }));
export const SCENARIOS = [
  makeScenario({ name: 'Sin ventaja (azar con costos)', perDay: 0.5, win: 0.40, exp: -0.03, se: 0, holdH: 12, note: 'referencia: lo que se obtiene por puro azar con estas reglas' }),
  makeScenario({ name: 'Williams k=0,5 · reserva (no validada)', perDay: 0.626, win: 0.427, exp: 0.119, se: 0.134, holdH: 6, note: '82 operaciones en los últimos 6 meses; p corregido 0,91' }),
  makeScenario({ name: 'Ruptura 40 velas H4 · reserva (no validada)', perDay: 0.168, win: 0.364, exp: 0.158, se: 0.349, holdH: 24, note: '22 operaciones en los últimos 6 meses; muy incierto' }),
  makeScenario({ name: 'Ruptura de N velas · walk-forward (optimista)', perDay: 0.419, win: 0.45, exp: 0.561, se: 0.209, holdH: 16, note: 'mejor familia de 15 elegida después de ver resultados: sesgo de selección' }),
];
export const RISKS = [0.25, 0.5, 1.0];

export function runScenarios({ paths = 2000, log = () => {} } = {}) {
  const rows = [];
  for (const cfg of FIRMS) for (const size of Object.keys(cfg.fees).map(Number)) for (const sc of SCENARIOS) for (const riskPct of RISKS) {
    const s = study(cfg, size, sc, { riskPct }, { paths, days: 365, seed: size + Math.round(riskPct * 10) });
    rows.push({ ...s, program: cfg.firm + ' ' + cfg.program, fee: cfg.fees[size] });
  }
  log(`${rows.length} combinaciones simuladas × ${paths} años cada una`);
  // cuántas cuentas de 100k (o la mayor disponible) harían falta para cada meta, por escenario (mejor riesgo de cada uno)
  const goals = [];
  for (const sc of SCENARIOS) for (const cfg of FIRMS) {
    const size = cfg.fees[100000] ? 100000 : Math.max(...Object.keys(cfg.fees).map(Number));
    const cand = rows.filter(r => r.firm === cfg.id && r.size === size && r.scenario === sc.name);
    const best = cand.sort((a, b) => b.net_mean - a.net_mean)[0];
    goals.push({ scenario: sc.name, firm: cfg.id, program: best.program, size, risk_pct: best.risk_pct, net_year: best.net_mean, p10: best.net_p10, p_loss: best.p_net_loss,
      accounts: GOALS.map(g => (best.net_mean > 0 ? Math.ceil(g.usdYear / best.net_mean) : null)),
      accounts_p10: GOALS.map(g => (best.net_p10 > 0 ? Math.ceil(g.usdYear / best.net_p10) : null)) });
  }
  return { generated_at: new Date().toISOString(), paths, ars_per_usd: ARS, goals_usd_year: GOALS.map(g => Math.round(g.usdYear)), scenarios: SCENARIOS, rows, goals };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const t = Date.now(), R = runScenarios({ log: m => console.log(m) });
  fs.mkdirSync(process.argv[2] || 'out-prop', { recursive: true });
  fs.writeFileSync(`${process.argv[2] || 'out-prop'}/fondeo_escenarios.json`, JSON.stringify(R));
  console.log('segundos', ((Date.now() - t) / 1000).toFixed(0));
}
