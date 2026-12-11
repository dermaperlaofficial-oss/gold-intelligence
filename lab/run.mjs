// Laboratorio GOLD INTELLIGENCE — orquestación: walk-forward, reserva, sobreajuste, capital, metas y Monte Carlo.
// Uso: node lab/run.mjs <m5.json> <carpeta_salida>
import fs from 'node:fs';
import { loadM5, frames, execute, sizeTrades, ACCOUNTS, iso, dayKey, hourUTC, atr } from './engine.mjs';
import { catalog, signalsFor, FAMILY_NAMES, FAMILY_TF } from './strategies.mjs';
import { summary, tradingDays, dailyR, holm, pbo, dsr, sharpe, monteCarlo, rng, mean, sd, r4 } from './stats.mjs';

export const ARS_PER_USD = 1621, GOALS_ARS = [100000, 333333];
export const CAPITALS = [100, 500, 1000, 5000, 10000], RISKS = [0.25, 0.5, 1];
const DAY = 86400;

export function runLab(D, { holdoutStart = null, log = () => {} } = {}) {
  const t0 = D.ts[0], tEnd = D.ts[D.n - 1] + 300;
  const tH = holdoutStart ?? (tEnd - 182 * DAY);
  const F = frames(D), V = catalog();
  log(`${V.length} variantes · datos ${iso(t0)} → ${iso(tEnd)} · reserva desde ${iso(tH)}`);
  // 1) señales y ejecución (una sola vez, causales) en 4 perfiles
  const T0 = Date.now();
  for (const v of V) {
    const sig = signalsFor(F, v);
    v.signals = sig.length;
    v.bot = execute(D, sig, { delay: 1 });
    v.stress = execute(D, sig, { delay: 2, costMult: 1.5 });
    v.ea = execute(D, sig, { delay: 0 });
    v.gross = execute(D, sig, { delay: 1, costMult: 0, protect: false });
    v.rej = { SPREAD: 0, COSTS: 0, RR: 0 }; execute(D, sig, { delay: 1, rej: v.rej });
  }
  log(`ejecución: ${((Date.now() - T0) / 1000).toFixed(1)} s`);
  const inR = (tr, a, b) => tr.filter(t => t.ts >= a && t.ts < b);
  const devDays = tradingDays(t0, tH), holdDays = tradingDays(tH, tEnd);
  // 2) sobreajuste del conjunto: PBO sobre resultados diarios del desarrollo; varianza de Sharpe entre variantes para el DSR
  const M = V.map(v => dailyR(inR(v.bot, t0, tH), devDays));
  const srs = M.map(sharpe), PBO = pbo(M, 10);
  // varianza ROBUSTA de los Sharpe entre variantes (1,4826 × MAD)²: las variantes desastrosas no deben inflar la vara
  const med = a => { const s = a.slice().sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; }, mSR = med(srs), varSR = (1.4826 * med(srs.map(x => Math.abs(x - mSR)))) ** 2;
  // 3) walk-forward por familia
  const folds = [];
  for (let a = t0; a + 240 * DAY < tH; a += 60 * DAY) folds.push({ trainA: a, trainB: a + 240 * DAY, testA: a + 240 * DAY, testB: Math.min(a + 300 * DAY, tH) });
  const fams = [...new Set(V.map(v => v.fam))];
  const minN = fam => (FAMILY_TF[fam] === 'D1' ? 12 : 30);
  const pick = (vs, a, b, fam) => {
    let best = null, bl = -Infinity;
    for (const v of vs) { const tr = v.bot.filter(t => t.ts >= a && t.xts <= b); if (tr.length < minN(fam)) continue; const s = summary(tr, a, b); if (s.lcb_r > bl) { bl = s.lcb_r; best = v; } }
    return best;
  };
  const WF = fams.map(fam => {
    const vs = V.filter(v => v.fam === fam), oos = [], foldRes = [];
    for (const f of folds) {
      const ch = pick(vs, f.trainA, f.trainB, fam);
      const tr = ch ? inR(ch.bot, f.testA, f.testB).map(t => ({ ...t, key: ch.key })) : [];
      oos.push(...tr); foldRes.push({ test: iso(f.testA).slice(0, 10), chosen: ch ? ch.key : null, n: tr.length, r: r4(tr.reduce((s, t) => s + t.r, 0)) });
    }
    const s = summary(oos, folds.length ? folds[0].testA : tH, tH), withTr = foldRes.filter(x => x.n > 0), posShare = withTr.length ? withTr.filter(x => x.r > 0).length / withTr.length : 0;
    const pass = s.n >= minN(fam) && s.exp_r >= 0.05 && s.pf >= 1.10 && posShare >= 0.6;
    return { fam, name: FAMILY_NAMES[fam], variants: vs.length, oos: s, folds: foldRes, pos_share: r4(posShare), pass, oosTrades: oos };
  }).sort((a, b) => b.oos.lcb_r - a.oos.lcb_r);
  // 4) reserva: hasta 5 familias que pasaron; variante congelada con todo el desarrollo
  const cands = WF.filter(w => w.pass).slice(0, 5).map(w => {
    const vs = V.filter(v => v.fam === w.fam), fz = pick(vs, t0, tH, w.fam);
    if (!fz) return null;
    const ht = inR(fz.bot, tH, tEnd), hs = summary(ht, tH, tEnd), st = summary(inR(fz.stress, tH, tEnd), tH, tEnd);
    return { fam: w.fam, key: fz.key, label: fz.label, holdout: hs, stress: st, dsr: r4(dsr(dailyR(ht, holdDays), V.length, varSR)), trades: ht, wf: w };
  }).filter(Boolean);
  const adj = holm(cands.map(c => c.holdout.p));
  cands.forEach((c, k) => {
    c.p_holm = r4(adj[k]); const h = c.holdout, why = [];
    if (h.n < 25) why.push(`pocas operaciones (${h.n} < 25)`);
    if (h.exp_r < 0.05) why.push(`expectativa ${h.exp_r} R < 0,05`);
    if (h.pf < 1.15) why.push(`PF ${h.pf} < 1,15`);
    if (c.p_holm >= 0.05) why.push(`no significativa tras Holm (p=${c.p_holm})`);
    if (c.stress.exp_r <= 0) why.push(`pierde con costos ×1,5 y más demora (${c.stress.exp_r} R)`);
    if (c.dsr < 0.95) why.push(`Sharpe deflactado ${c.dsr} < 0,95`);
    c.validated = !why.length; c.why = why.length ? why : ['cumple todos los criterios'];
  });
  // 5) cartera de las familias que pasaron el walk-forward (riesgo repartido)
  let portfolio = null;
  if (cands.length >= 2) {
    const w = 1 / cands.length, tr = cands.flatMap(c => c.trades.map(t => ({ ...t, w }))).sort((a, b) => a.ts - b.ts);
    portfolio = { members: cands.map(c => c.key), holdout: summary(tr.map(t => ({ ...t, r: t.r * w })), tH, tEnd), trades: tr };
  }
  // 6) objetos para capital y metas: validadas; si no hay, las 3 mejores familias del walk-forward (marcadas NO VALIDADAS)
  const validated = cands.filter(c => c.validated);
  const subjects = (validated.length ? validated.map(c => ({ name: `${c.key} (VALIDADA)`, ok: true, trades: oosEvidence(c) }))
    : WF.slice(0, 3).map(w => ({ name: `${FAMILY_NAMES[w.fam]} (NO VALIDADA)`, ok: false, trades: w.oosTrades.concat(cands.find(c => c.fam === w.fam)?.trades || []) })));
  function oosEvidence(c) { return c.wf.oosTrades.concat(c.trades); }
  const capital = subjects.map(sj => capitalStudy(sj, tEnd));
  // 7) régimen de mercado para las candidatas (dónde gana y dónde pierde)
  const Dd = F.D1, ad = atr(Dd, 14);
  const regime = t => {
    const i = t.i, kd = Dd.avail[i]; if (kd < 20) return null;
    const vol = ad[kd] / Dd.c[kd], er = Math.abs(Dd.c[kd] - Dd.c[kd - 20]) / Array.from({ length: 20 }, (_, j) => Math.abs(Dd.c[kd - j] - Dd.c[kd - j - 1])).reduce((s, x) => s + x, 0);
    const h = hourUTC(t.ts), ses = h >= 22 || h < 7 ? 'Asia' : h < 13 ? 'Londres' : 'Nueva York';
    return { vol, er, ses, half: new Date(t.ts * 1000).toISOString().slice(0, 4) + (new Date(t.ts * 1000).getUTCMonth() < 6 ? '-S1' : '-S2') };
  };
  const allVol = V.flatMap(v => v.bot).map(t => regime(t)?.vol).filter(Number.isFinite).sort((a, b) => a - b);
  const q1 = allVol[Math.floor(allVol.length / 3)], q2 = allVol[Math.floor(2 * allVol.length / 3)];
  const regimes = subjects.map(sj => {
    const g = {}; const add = (k, r) => { (g[k] ??= []).push(r); };
    for (const t of sj.trades) { const x = regime(t); if (!x) continue; add('Semestre ' + x.half, t.r); add('Volatilidad ' + (x.vol < q1 ? 'baja' : x.vol < q2 ? 'media' : 'alta'), t.r); add(x.er > 0.3 ? 'Mercado en tendencia' : 'Mercado lateral', t.r); add('Sesión ' + x.ses, t.r); }
    return { name: sj.name, rows: Object.entries(g).map(([k, a]) => ({ k, n: a.length, exp_r: r4(mean(a)) })).sort((a, b) => a.k.localeCompare(b.k)) };
  });
  // 8) frecuencia y costos: cuánto se comen los costos según la temporalidad
  const costRows = fams.map(fam => {
    const vs = V.filter(v => v.fam === fam), g = vs.flatMap(v => inR(v.gross, t0, tH)), b = vs.flatMap(v => inR(v.bot, t0, tH)), e = vs.flatMap(v => inR(v.ea, t0, tH));
    const rj = vs.reduce((o, v) => { for (const k in v.rej) o[k] += v.rej[k]; return o; }, { SPREAD: 0, COSTS: 0, RR: 0 }), sigs = vs.reduce((s, v) => s + v.signals, 0);
    return { fam, name: FAMILY_NAMES[fam], tf: FAMILY_TF[fam], signals: sigs, rejected: rj, per_day: r4(b.length / vs.length / devDays.length), gross_r: r4(mean(g.map(t => t.r))), net_r: r4(mean(b.map(t => t.r))), ea_r: r4(mean(e.map(t => t.r))) };
  }).sort((a, b) => b.per_day - a.per_day);
  // 9) resumen de todas las variantes en desarrollo (para transparencia)
  const devTable = V.map((v, k) => ({ key: v.key, fam: v.fam, label: v.label, ...pickS(summary(inR(v.bot, t0, tH), t0, tH)), sharpe_d: r4(srs[k]) })).sort((a, b) => b.lcb_r - a.lcb_r);
  return {
    version: '1.0', generated_at: new Date().toISOString(), data: { ...D.quality, holdout_start: iso(tH), dev_days: devDays.length, holdout_days: holdDays.length },
    variants: V.length, pbo: r4(PBO), var_sr: r4(varSR), folds: folds.map(f => ({ train: iso(f.trainA).slice(0, 10) + '→' + iso(f.trainB).slice(0, 10), test: iso(f.testA).slice(0, 10) + '→' + iso(f.testB).slice(0, 10) })),
    walkforward: WF.map(({ oosTrades, ...w }) => w), candidates: cands.map(({ trades, wf, ...c }) => c), portfolio: portfolio && { members: portfolio.members, holdout: portfolio.holdout },
    validated: validated.map(c => c.key), capital, regimes, costs: costRows, dev_table: devTable,
    fx: { ars_per_usd: ARS_PER_USD, source: 'dólar mayorista 4/12/2026', goals_usd: GOALS_ARS.map(g => r4(g / ARS_PER_USD)) } };
}
const pickS = s => ({ n: s.n, per_day: s.per_day, exp_r: s.exp_r, lcb_r: s.lcb_r, pf: s.pf, dd_r: s.dd_r, win: s.win });

/** Capital: tamaños ejecutables por cuenta, riesgo y capital; capital necesario para las metas; Monte Carlo. */
function capitalStudy(sj, tEnd) {
  const tr = sj.trades.slice().sort((a, b) => a.ts - b.ts);
  if (tr.length < 10) return { name: sj.name, ok: sj.ok, note: 'muy pocas operaciones para estudiar capital', rows: [], need: [] };
  const tA = tr[0].ts, days = tradingDays(tA, tEnd), cal = (tEnd - tA) / DAY, rows = [];
  for (const [acc, step] of Object.entries(ACCOUNTS)) for (const capital of CAPITALS) for (const riskPct of RISKS) {
    const s = sizeTrades(tr, { capital, riskPct, step });
    const ret = dailyReturns(s.daily, days, capital);
    const usdDay = (s.final - capital) / cal;
    const mc = monteCarlo(ret, { goalFrac: GOALS_ARS[0] / ARS_PER_USD / capital, seed: capital + Math.round(riskPct * 100) + step * 1000 });
    rows.push({ account: acc, capital, risk_pct: riskPct, executed: s.executed, rejected: s.rejected, ret: r4(s.ret), max_dd: r4(s.maxDD), usd_per_day: r4(usdDay), ars_per_day: Math.round(usdDay * ARS_PER_USD), mc });
  }
  // capital necesario (cuenta fraccional, sin rechazos por tamaño): rendimiento diario medio y su cota inferior 90 %
  const need = RISKS.map(riskPct => {
    const s = sizeTrades(tr, { capital: 1e6, riskPct, step: 0.01 }), ret = dailyReturns(s.daily, days, 1e6);
    const mu = mean(ret) * 5 / 7, lo = blockLow(ret) * 5 / 7;
    return { risk_pct: riskPct, mean_daily: r4(mu * 100), low90_daily: r4(lo * 100),
      goals: GOALS_ARS.map(g => { const usd = g / ARS_PER_USD; return { ars: g, usd: r4(usd), capital_central: mu > 0 ? Math.round(usd / mu) : null, capital_conservador: lo > 0 ? Math.round(usd / lo) : null }; }) };
  });
  return { name: sj.name, ok: sj.ok, n: tr.length, from: iso(tA).slice(0, 10), rows, need };
}
function dailyReturns(dailyMap, days, capital) {
  let eq = capital; return days.map(d => { const p = dailyMap.get(d) || 0, r = eq > 0 ? p / eq : 0; eq += p; return r; });
}
function blockLow(ret, B = 2000, block = 5) {
  const n = ret.length, rnd = rng(4242), ms = [];
  for (let b = 0; b < B; b++) { let s = 0, k = (rnd() * n) | 0; for (let t = 0; t < n; t++) { if (rnd() < 1 / block) k = (rnd() * n) | 0; else k = (k + 1) % n; s += ret[k]; } ms.push(s / n); }
  ms.sort((a, b) => a - b); return ms[Math.floor(0.10 * B)];
}

// ------------------------------------------------------------------ informe legible
const fmt = (x, d = 2) => (x === null || x === undefined ? '—' : Number.isFinite(x) ? x.toLocaleString('es-AR', { minimumFractionDigits: d, maximumFractionDigits: d }) : String(x));
const pct = x => fmt(x * 100, 1) + ' %';
export function toMarkdown(R) {
  const L = [];
  L.push('# Laboratorio GOLD INTELLIGENCE: resultados HISTÓRICOS', '', `Generado: ${R.generated_at}. Simulación con datos pasados: no son resultados en vivo ni promesas.`, '');
  L.push(`Datos: ${R.data.kept} velas M5 reales, ${R.data.first} → ${R.data.last} (descartadas: ${R.data.bad} inválidas, ${R.data.spikes} saltos). Desarrollo ${R.data.dev_days} días hábiles; reserva desde ${R.data.holdout_start} (${R.data.holdout_days} días).`);
  L.push(`Variantes probadas: ${R.variants}. Probabilidad de sobreajuste del conjunto (PBO): ${fmt(R.pbo)}${R.pbo > 0.5 ? ' — ALTA: elegir "la mejor" del desarrollo es casi azar' : ''}.`, '');
  L.push('## Walk-forward por familia (siempre fuera de muestra)', '', '| familia | ops | por día | exp R | cota 90 % | PF | DD R | tramos + | pasa |', '|---|--:|--:|--:|--:|--:|--:|--:|:-:|');
  for (const w of R.walkforward) L.push(`| ${w.name} | ${w.oos.n} | ${fmt(w.oos.per_day)} | ${fmt(w.oos.exp_r, 3)} | ${fmt(w.oos.lcb_r, 3)} | ${fmt(w.oos.pf)} | ${fmt(w.oos.dd_r, 1)} | ${pct(w.pos_share)} | ${w.pass ? 'sí' : 'no'} |`);
  L.push('', '## Reserva (variante congelada)', '');
  if (!R.candidates.length) L.push('Ninguna familia pasó el walk-forward: no hay candidatas para la reserva.');
  else { L.push('| variante | ops | exp R | PF | DD R | p Holm | estrés exp R | Sharpe deflactado | resultado |', '|---|--:|--:|--:|--:|--:|--:|--:|---|'); for (const c of R.candidates) L.push(`| ${c.key} ${c.label} | ${c.holdout.n} | ${fmt(c.holdout.exp_r, 3)} | ${fmt(c.holdout.pf)} | ${fmt(c.holdout.dd_r, 1)} | ${fmt(c.p_holm, 3)} | ${fmt(c.stress.exp_r, 3)} | ${fmt(c.dsr)} | ${c.validated ? 'VALIDADA' : 'no: ' + c.why.join('; ')} |`); }
  if (R.portfolio) L.push('', `Cartera (${R.portfolio.members.join(', ')}, riesgo repartido) en reserva: ${R.portfolio.holdout.n} ops, ${fmt(R.portfolio.holdout.exp_r, 3)} R por operación, PF ${fmt(R.portfolio.holdout.pf)}.`);
  L.push('', `**Validadas: ${R.validated.length ? R.validated.join(', ') : 'ninguna'}.**`, '');
  L.push('## Frecuencia y costos (desarrollo, promedio de todas las variantes)', '', '| familia | temporalidad | ops/día por variante | R bruto | R neto (bot) | R neto (ejecución inmediata) | señales | rechazadas por protecciones (spread / costos / beneficio-riesgo) |', '|---|---|--:|--:|--:|--:|--:|---|');
  for (const c of R.costs) L.push(`| ${c.name} | ${c.tf} | ${fmt(c.per_day)} | ${fmt(c.gross_r, 3)} | ${fmt(c.net_r, 3)} | ${fmt(c.ea_r, 3)} | ${c.signals} | ${c.rejected.SPREAD} / ${c.rejected.COSTS} / ${c.rejected.RR} |`);
  L.push('', '## Capital y metas', '', `Metas: ARS 100.000/día ≈ USD ${fmt(R.fx.goals_usd[0])} y ARS 333.333/día ≈ USD ${fmt(R.fx.goals_usd[1])} (ARS ${R.fx.ars_per_usd} por USD, ${R.fx.source}).`, '');
  for (const c of R.capital) {
    L.push(`### ${c.name}`, ''); if (c.note) { L.push(c.note, ''); continue; }
    L.push(`Evidencia fuera de muestra: ${c.n} operaciones desde ${c.from}.`, '', '| riesgo | rend. diario medio | cota inferior 90 % | capital para ARS 100.000/día | capital para ARS 333.333/día |', '|--:|--:|--:|--:|--:|');
    for (const n of c.need) L.push(`| ${fmt(n.risk_pct)} %${n.risk_pct > 0.25 ? ' (más riesgo)' : ''} | ${fmt(n.mean_daily, 4)} % | ${fmt(n.low90_daily, 4)} % | ${n.goals[0].capital_central ? 'USD ' + fmt(n.goals[0].capital_central, 0) : 'no sustentado'} (conservador: ${n.goals[0].capital_conservador ? 'USD ' + fmt(n.goals[0].capital_conservador, 0) : 'no sustentado'}) | ${n.goals[1].capital_central ? 'USD ' + fmt(n.goals[1].capital_central, 0) : 'no sustentado'} (conservador: ${n.goals[1].capital_conservador ? 'USD ' + fmt(n.goals[1].capital_conservador, 0) : 'no sustentado'}) |`);
    L.push('', '| cuenta | capital USD | riesgo | ejecutadas | rechazadas | resultado | caída máx. | USD/día | ARS/día | P(año negativo) | P(caída > 20 %) | P(ruina) |', '|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|');
    for (const r of c.rows.filter(r => r.risk_pct === 0.25 || r.capital === 1000)) L.push(`| ${r.account} | ${fmt(r.capital, 0)} | ${fmt(r.risk_pct)} % | ${r.executed} | ${r.rejected} | ${pct(r.ret)} | ${pct(r.max_dd)} | ${fmt(r.usd_per_day)} | ${fmt(r.ars_per_day, 0)} | ${r.mc ? pct(r.mc.p_loss_year) : '—'} | ${r.mc ? pct(r.mc.p_dd20) : '—'} | ${r.mc ? pct(r.mc.p_ruin50) : '—'} |`);
    L.push('');
  }
  L.push('## Dónde gana y dónde pierde (fuera de muestra)', '');
  for (const g of R.regimes) { L.push(`**${g.name}**: ` + g.rows.map(r => `${r.k} ${fmt(r.exp_r, 2)} R (${r.n})`).join(' · '), ''); }
  L.push('## Las 15 mejores variantes del desarrollo (sólo como referencia: elegir así sobreajusta)', '', '| clave | variante | ops | exp R | cota 90 % | PF |', '|---|---|--:|--:|--:|--:|');
  for (const v of R.dev_table.slice(0, 15)) L.push(`| ${v.key} | ${v.label} | ${v.n} | ${fmt(v.exp_r, 3)} | ${fmt(v.lcb_r, 3)} | ${fmt(v.pf)} |`);
  return L.join('\n');
}
export function toSummary(R) {
  const best = R.walkforward[0];
  const lines = ['GOLD INTELLIGENCE · Laboratorio histórico (simulación)', `${R.variants} variantes · ${R.data.first.slice(0, 10)} → ${R.data.last.slice(0, 10)}`,
    `Validadas: ${R.validated.length ? R.validated.join(', ') : 'ninguna'}`, `Familias que pasan walk-forward: ${R.walkforward.filter(w => w.pass).map(w => w.fam).join(', ') || 'ninguna'}`,
    `Mejor familia fuera de muestra: ${best.name} (${best.oos.exp_r} R, ${best.oos.n} ops)`, `Sobreajuste del conjunto (PBO): ${R.pbo}`];
  for (const c of R.capital) for (const n of c.need.filter(x => x.risk_pct === 0.25)) lines.push(`${c.name}: capital para ARS 100.000/día ${n.goals[0].capital_central ? 'USD ' + n.goals[0].capital_central.toLocaleString('es-AR') : 'no sustentado'}`);
  return lines.join('\n');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [, , dataPath, outDir = 'out'] = process.argv;
  const D = loadM5(dataPath), t = Date.now();
  const hs = process.env.LAB_HOLDOUT ? Date.parse(process.env.LAB_HOLDOUT) / 1000 : null;
  const R = runLab(D, { holdoutStart: hs, log: m => console.log(m) });
  R.runtime_s = Math.round((Date.now() - t) / 1000);
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(`${outDir}/laboratorio.json`, JSON.stringify(R));
  fs.writeFileSync(`${outDir}/laboratorio.md`, toMarkdown(R));
  fs.writeFileSync(`${outDir}/resumen.txt`, toSummary(R));
  console.log(toSummary(R));
}
