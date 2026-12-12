// Resume fondeo_real.json en Markdown y en un texto corto para Telegram (sólo estadísticas agregadas).
import fs from 'node:fs';
const dir = process.argv[2] || 'out-prop';
const parts = fs.readdirSync(dir).filter(f => /^fondeo_real.*\.json$/.test(f) && f !== 'fondeo_real.json').map(f => JSON.parse(fs.readFileSync(`${dir}/${f}`, 'utf8')));
const R = parts.length ? { ...parts[0], results: parts.flatMap(x => x.results) } : JSON.parse(fs.readFileSync(`${dir}/fondeo_real.json`, 'utf8'));
if (parts.length) {   // Holm sobre TODAS las combinaciones juntas
  const idx = R.results.map((o, i) => [o.p_vs_null, i]).sort((a, b) => a[0] - b[0]); let run = 0;
  idx.forEach(([q, i], k) => { run = Math.max(run, Math.min(1, (R.results.length - k) * q)); R.results[i].p_holm = run; });
  fs.writeFileSync(`${dir}/fondeo_real.json`, JSON.stringify(R));
}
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
L.push('', '## Reserva: avance de cada evaluación hasta el final de los datos', '', '| programa | riesgo | evaluaciones | días disponibles (mediana) | resultado medio al final | con ganancia | peor resultado |', '|---|--:|--:|--:|--:|--:|--:|');
for (const r of R.results) { const h = r.holdout || []; if (!h.length || h[0].ret === undefined) continue; const rets = h.map(x => x.ret).sort((a, b) => a - b), av = h.map(x => x.availDays).sort((a, b) => a - b);
  L.push(`| ${r.program} | ${r.risk_pct} % | ${h.length} | ${Math.round(av[Math.floor(av.length / 2)])} | ${(rets.reduce((a, b) => a + b, 0) / rets.length * 100).toFixed(1)} % | ${p(rets.filter(x => x > 0).length / rets.length)} | ${(rets[0] * 100).toFixed(1)} % |`); }
fs.writeFileSync(`${dir}/fondeo_real.md`, L.join('\n'));
fs.writeFileSync(`${dir}/fondeo_resumen.txt`, ['GOLD INTELLIGENCE · Fondeo con velas reales (simulación)', `Candidatas: ${cands.length ? cands.map(c => c.program + ' ' + c.risk_pct + '%').join(', ') : 'ninguna'}`,
  ...R.results.map(r => `${r.program} ${r.risk_pct}%: aprueba ${p(r.dev_pass_rate)} desarrollo / ${p(r.holdout_pass_rate)} reserva (azar ${p(r.null_mean)}, p=${r.p_holm.toFixed(2)})`)].join('\n'));
console.log(L.slice(0, 20).join('\n'));
