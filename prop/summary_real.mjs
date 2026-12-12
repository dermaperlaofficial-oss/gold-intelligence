// Resume fondeo_real.json en Markdown y en un texto corto para Telegram (sólo estadísticas agregadas).
import fs from 'node:fs';
const dir = process.argv[2] || 'out-prop', R = JSON.parse(fs.readFileSync(`${dir}/fondeo_real.json`, 'utf8'));
const p = x => (x === null || x === undefined ? '—' : Math.round(x * 100) + ' %'), n = x => (x === null || x === undefined ? '—' : Math.round(x).toLocaleString('es-AR'));
const L = ['# Validación de fondeo con velas REALES', '', `Variantes: ${R.variants}. Reserva desde ${R.holdout_start}. ${R.note}`, '',
  '| programa | riesgo | variante elegida en desarrollo | aprueba (desarrollo) | mejor de 20 al azar | p Holm | aprueba (reserva) | días hasta aprobar | retiro cobrado | días al 1.er retiro | fondeadas perdidas | neto medio por evaluación (USD) | candidata |',
  '|---|--:|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|:-:|'];
for (const r of R.results) {
  const e = r.econ_holdout, cand = r.p_holm < 0.05 && r.holdout_pass_rate >= r.null_mean + 0.15;
  r.candidate = cand;
  L.push(`| ${r.program} | ${r.risk_pct} % | ${r.variant} ${r.label} | ${p(r.dev_pass_rate)} | ${p(r.null_mean)} | ${r.p_holm.toFixed(3)} | ${p(r.holdout_pass_rate)} (${r.holdout_starts}) | ${n(e.days_to_pass_median)} | ${p(e.payout_rate)} | ${n(e.days_to_first_payout_median)} | ${p(e.funded_lost_rate)} | ${n(e.net_mean_per_start)} | ${cand ? 'SÍ' : 'no'} |`);
}
const cands = R.results.filter(r => r.candidate);
L.push('', `**Candidatas para prueba hacia adelante: ${cands.length ? cands.map(c => c.program + ' ' + c.risk_pct + ' % ' + c.variant).join(', ') : 'ninguna'}.**`);
L.push('', '## Preselección (sólo desarrollo)', '', '| variante | ops | exp R | cota 90 % | PF |', '|---|--:|--:|--:|--:|');
for (const v of R.preselected) L.push(`| ${v.key} ${v.label} | ${v.n} | ${v.exp_r} | ${v.lcb_r} | ${v.pf} |`);
fs.writeFileSync(`${dir}/fondeo_real.md`, L.join('\n'));
fs.writeFileSync(`${dir}/fondeo_resumen.txt`, ['GOLD INTELLIGENCE · Fondeo con velas reales (simulación)', `Candidatas: ${cands.length ? cands.map(c => c.program + ' ' + c.risk_pct + '%').join(', ') : 'ninguna'}`,
  ...R.results.map(r => `${r.program} ${r.risk_pct}%: aprueba ${p(r.dev_pass_rate)} desarrollo / ${p(r.holdout_pass_rate)} reserva (azar ${p(r.null_mean)}, p=${r.p_holm.toFixed(2)})`)].join('\n'));
console.log(L.slice(0, 20).join('\n'));
