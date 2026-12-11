// GOLD INTELLIGENCE — investigación histórica sin sobreajuste (Node, sin red).
// Uso: node research.mjs <datos.json> <carpeta_salida> [--holdout-dias 182]
// Protocolo (fijado ANTES de ver resultados):
//  1. Catálogo fijo de variantes (strategyCatalog) + las 3 estrategias originales.
//  2. Entrenamiento = todo menos los últimos N días; reserva = últimos N días, se usa UNA vez.
//  3. En entrenamiento: criterios mínimos, 4 tramos cronológicos, bootstrap por días y Holm sobre TODAS las variantes.
//  4. Hasta 5 candidatas (mejor límite inferior de expectativa) pasan a la reserva: criterios del bot + Holm sobre
//     las candidatas + estrés de costos (×1,5) + estrés de demora (×2). Sólo así una variante queda VALIDADA.
//  5. Ejecución realista: velas cerradas, demora de 10 min, costos estimados, las mismas protecciones del bot.
import fs from 'node:fs';
import vm from 'node:vm';
import crypto from 'node:crypto';

const [, , dataPath, outDir = 'out', ...rest] = process.argv;
const HOLDOUT_DAYS = Number((rest.join(' ').match(/--holdout-dias (\d+)/) || [])[1] || 182);
const code = fs.readFileSync(new URL('../dist/GoldIntelligence.gs', import.meta.url), 'utf8');
const g = vm.createContext({ console }); vm.runInContext(code, g);
const t0 = Date.now();
const raw = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
const candles = raw.rows ? g.Store.unpackCandles(raw) : (raw.candles.rows ? g.Store.unpackCandles(raw.candles) : raw.candles);
const dataHash = crypto.createHash('sha256').update(JSON.stringify(candles.map(c => [c.ts, c.o, c.h, c.l, c.c]))).digest('hex').slice(0, 16);
const fsAll = new g.FrameSet(candles), flags = g.gapFlags(candles), N = candles.length;
const lastTs = candles[N - 1].ts, cut = lastTs - HOLDOUT_DAYS * 86400;
const split = candles.findIndex(c => c.ts >= cut);
const L = g.RiskLimits(), CM = g.CostModel();
const CM_STRESS = g.CostModel({ spread: CM.spread * 1.5, slippage_entry: CM.slippage_entry * 1.5, slippage_stop: CM.slippage_stop * 1.5,
  slippage_market_exit: CM.slippage_market_exit * 1.5, commission_per_lot_rt: CM.commission_per_lot_rt * 1.5 });
const day = ts => g.tradingDayKey(ts);
const r4 = x => (x === null || x === undefined || !isFinite(x)) ? null : Math.round(x * 1e4) / 1e4;

function run(strategy, start, end, opts = {}) {
  const sim = g.runBacktest(fsAll, strategy, opts.limits || L, opts.inst || g.FRACTIONAL_INSTRUMENT, opts.costs || CM,
    { start, end, flags, log_rejections: false, latency_sec: opts.latency || 600 });
  return sim;
}
function stats(trades, initial = 1000) {
  const m = g.computeMetrics(trades, initial);
  const recs = trades.map(t => ({ decided_at: t.entry_ts, r: t.r_multiple }));
  const d = recs.length ? g.describeRecords(recs) : { p_pos: 1, ci95: [null, null] };
  const byDay = {}; trades.forEach(t => { const k = day(t.exit_ts); byDay[k] = (byDay[k] || 0) + t.net_pnl; });
  return { n: m.trades, win: r4(m.win_rate), exp_r: r4(m.expectancy_r), lcb_r: r4(m.lcb_r), pf: r4(m.profit_factor), dd_r: r4(m.max_dd_r),
    net_usd: r4(m.net_profit), ret_pct: r4(m.return_pct), dd_pct: r4(m.max_dd_pct), p_pos: d.p_pos, ci95: d.ci95,
    worst_day_usd: r4(Math.min(0, ...Object.values(byDay))), costs_usd: r4(m.costs.total), gross_usd: r4(m.gross_profit_before_costs) };
}
function folds(trades, start, end, k = 4) {
  const t0 = candles[start].ts, t1 = candles[end - 1].ts, span = (t1 - t0) / k, out = [];
  for (let f = 0; f < k; f++) {
    const a = t0 + f * span, b = f === k - 1 ? Infinity : a + span, tr = trades.filter(t => t.entry_ts >= a && t.entry_ts < b);
    out.push({ n: tr.length, exp_r: tr.length ? r4(tr.reduce((s, t) => s + t.r_multiple, 0) / tr.length) : null });
  }
  return out;
}
const TRAIN_RULE = { min_n: 60, min_exp: 0.05, min_pf: 1.15, max_dd_r: 15, min_pos_folds: 3 };
const HOLD_RULE = { min_n: 25, min_exp: 0.05, min_pf: 1.15, max_dd_r: 12, alpha: 0.05 };

// ---------------------------------------------------------------- 1. entrenamiento: todas las variantes
const variants = g.strategyCatalog().concat(g.ALL_STRATEGIES);
const train = [];
for (const st of variants) {
  const sim = run(st, 0, split), s = stats(sim.trades), fo = folds(sim.trades, 0, split);
  const active = fo.filter(f => f.n >= 5), pos = active.filter(f => f.exp_r > 0).length;
  const fails = [];
  if (s.n < TRAIN_RULE.min_n) fails.push(`pocas operaciones (${s.n})`);
  if (!(s.exp_r >= TRAIN_RULE.min_exp)) fails.push(`expectativa ${s.exp_r}`);
  if (!(s.pf === null ? true : s.pf >= TRAIN_RULE.min_pf)) fails.push(`PF ${s.pf}`);
  if (!(s.lcb_r > 0)) fails.push('límite inferior ≤ 0');
  if (s.dd_r > TRAIN_RULE.max_dd_r) fails.push(`DD ${s.dd_r}R`);
  if (pos < TRAIN_RULE.min_pos_folds) fails.push(`tramos positivos ${pos}/4`);
  train.push({ key: st.key, label: st.label, family: st.family || 'original', tf: st.decision_tf, stats: s, folds: fo, pass: !fails.length,
    fails, rejections: sim.rejection_reasons });
}
const holmTrain = g.holm(Object.fromEntries(train.map(t => [t.key, t.stats.p_pos])));
train.forEach(t => { t.p_holm = r4(holmTrain[t.key]); });
train.sort((a, b) => (b.stats.lcb_r ?? -9) - (a.stats.lcb_r ?? -9));

// ---------------------------------------------------------------- 2. reserva: sólo candidatas, una vez
const cands = train.filter(t => t.pass).slice(0, 5);
const hold = cands.map(c => {
  const st = variants.find(v => v.key === c.key);
  const s = stats(run(st, split, N).trades), sc = stats(run(st, split, N, { costs: CM_STRESS }).trades), sl = stats(run(st, split, N, { latency: 1200 }).trades);
  return { key: c.key, label: c.label, stats: s, stress_costs: sc, stress_latency: sl };
});
const holmHold = g.holm(Object.fromEntries(hold.map(h => [h.key, h.stats.p_pos])));
hold.forEach(h => {
  const s = h.stats, f = [];
  if (s.n < HOLD_RULE.min_n) f.push(`pocas operaciones (${s.n})`);
  if (!(s.exp_r >= HOLD_RULE.min_exp)) f.push(`expectativa ${s.exp_r}`);
  if (!(s.pf === null || s.pf >= HOLD_RULE.min_pf)) f.push(`PF ${s.pf}`);
  if (s.dd_r > HOLD_RULE.max_dd_r) f.push(`DD ${s.dd_r}R`);
  h.p_holm = r4(holmHold[h.key]);
  if (!(h.p_holm < HOLD_RULE.alpha)) f.push(`no significativa tras Holm (p=${h.p_holm})`);
  if (!(h.stress_costs.exp_r > 0)) f.push('pierde con costos ×1,5');
  if (!(h.stress_latency.exp_r > 0)) f.push('pierde con demora ×2');
  h.validated = !f.length; h.fails = f;
});
const validated = hold.filter(h => h.validated).sort((a, b) => b.stats.lcb_r - a.stats.lcb_r);

// ---------------------------------------------------------------- 3. estrategias originales con el criterio del bot (24 meses)
const originals = g.ALL_STRATEGIES.map(st => {
  const r = g.validateStrategy(fsAll, st, L, CM, null, flags, 600);
  return { key: st.key, passed: r.passed, reasons: r.reasons, oos: { n: r.out_of_sample.trades, exp_r: r.out_of_sample.expectancy_r, pf: r.out_of_sample.profit_factor } };
});

// ---------------------------------------------------------------- 4. operaciones individuales vs simultáneas (en la reserva)
const top3 = train.filter(t => t.stats.n >= 30 && t.stats.exp_r > 0).slice(0, 3).map(t => variants.find(v => v.key === t.key));
function portfolio(maxOpen, riskPct) {
  const lim = Object.assign({}, L, { max_open_positions: maxOpen, risk_per_trade_pct: riskPct, risk_per_trade: riskPct / 100 });   // SÓLO investigación
  const sim = new g.Simulator('cartera', lim, g.FRACTIONAL_INSTRUMENT, CM, { journal: new g.Journal(null, 10), log_rejections: false, latency_sec: 600, exit_lead_sec: 1800 });
  let maxConc = 0;
  const eng = new g.Engine(top3.map(st => g.Runner(st, sim)), g.backtestContext(fsAll, flags));
  for (let i = split; i < N; i++) { eng.step(fsAll, i); maxConc = Math.max(maxConc, sim.positions.length); }
  sim.force_close(candles[N - 1]);
  return Object.assign(stats(sim.trades), { max_simultaneous: maxConc });
}
const simult = top3.length ? {
  strategies: top3.map(s => s.key),
  individual_1: portfolio(1, 0.25),
  simultaneous_3_same_risk: portfolio(3, 0.25),
  simultaneous_3_split_risk: portfolio(3, 0.25 / 3)
} : null;

// ---------------------------------------------------------------- 5. tamaños mínimos de broker (cuenta compatible)
const sizeRef = validated[0] ? variants.find(v => v.key === validated[0].key) : (top3[0] || g.ALL_STRATEGIES[1]);
const sizes = [['1 oz (lote 0,01)', g.Instrument({ min_lot: 0.01, lot_step: 0.01 })], ['0,1 oz (lote 0,001)', g.Instrument({ min_lot: 0.001, lot_step: 0.001 })],
  ['0,01 oz (cuenta cent)', g.Instrument({ min_lot: 0.0001, lot_step: 0.0001, mode: 'fraccional' })], ['fraccional teórica', g.FRACTIONAL_INSTRUMENT]]
  .map(([name, inst]) => { const sim = run(sizeRef, 0, N, { inst }); const s = stats(sim.trades);
    return { size: name, trades: s.n, exp_r: s.exp_r, net_usd: s.net_usd, rejected_min_size: Object.entries(sim.rejection_reasons).filter(([k]) => /tamaño mínimo/i.test(k)).reduce((a, [, v]) => a + v, 0) }; });

// ---------------------------------------------------------------- 6. auditoría de filtros (rechazos seguidos sin ejecutarlos) en entrenamiento
const audRef = sizeRef, audSim = new g.Simulator('auditoría', L, g.FRACTIONAL_INSTRUMENT, CM, { journal: new g.Journal(null, 10), log_rejections: false, latency_sec: 600, exit_lead_sec: 1800 });
const tracker = new g.CounterfactualTracker(CM, g.FRACTIONAL_INSTRUMENT, { latency_sec: 600 });
audSim.on_reject = tracker.on_reject.bind(tracker);
const audEng = new g.Engine([g.Runner(audRef, audSim)], g.backtestContext(fsAll, flags), null, [tracker]);
for (let i = 0; i < split; i++) audEng.step(fsAll, i);
const audit = g.evaluateRecords(tracker.records, {}, candles[split - 1].ts, 30)[0];

// ---------------------------------------------------------------- informe (sólo estadísticas agregadas: sin precios ni claves)
const shadows = train.filter(t => t.stats.n >= 30).slice(0, 6).map(t => t.key);
const report = {
  version: g.GI_VERSION, generated_at: Math.floor(Date.now() / 1000), runtime_s: Math.round((Date.now() - t0) / 1000),
  data: { candles: N, first: g.strftimeUTC('%Y-%m-%d', candles[0].ts), last: g.strftimeUTC('%Y-%m-%d', lastTs), kind: fsAll.kind, sha256: dataHash,
    train_until: g.strftimeUTC('%Y-%m-%d', candles[split - 1].ts), holdout_days: HOLDOUT_DAYS },
  protocol: { variants: variants.length, train_rule: TRAIN_RULE, holdout_rule: HOLD_RULE, latency_s: 600, costs: 'estimados (spread 0,30; comisión 7/lote; deslizamientos 0,10/0,25/0,10; swap)', stress: 'costos ×1,5 y demora ×2 en la reserva' },
  train: train.map(t => ({ key: t.key, label: t.label, family: t.family, tf: t.tf, pass: t.pass, fails: t.fails, p_holm: t.p_holm, folds: t.folds, ...t.stats })),
  holdout: hold, validated: validated.map(v => v.key), originals, simultaneous: simult, sizes: { strategy: sizeRef.key, rows: sizes },
  filter_audit: { strategy: audRef.key, rows: audit.rows.map(r => ({ code: r.code, name: r.name, n: r.n, mean_r: r.mean_r, ci95: r.ci95, verdict: r.verdict })) },
  release: { active: validated[0] ? validated[0].key : null, validated: validated.map(v => v.key), shadows,
    evidence: validated.map(v => ({ key: v.key, holdout: v.stats, train: train.find(t => t.key === v.key).stats })) }
};
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(`${outDir}/informe.json`, JSON.stringify(report, null, 1));
const L1 = x => x === null || x === undefined ? '—' : x;
const md = [`# Investigación histórica GOLD INTELLIGENCE`, ``, `Datos: ${N} velas M5 reales ${report.data.first} → ${report.data.last} (huella ${dataHash}). Entrenamiento hasta ${report.data.train_until}; reserva: últimos ${HOLDOUT_DAYS} días.`,
  `Variantes probadas: ${variants.length}. Tiempo: ${report.runtime_s} s.`, ``, `## Mejores en entrenamiento (neto de costos, demora 10 min)`, ``,
  `| clave | estrategia | ops | exp R | LCB | PF | DD R | tramos + | p Holm | pasa |`, `|---|---|--:|--:|--:|--:|--:|--:|--:|:-:|`,
  ...train.slice(0, 15).map(t => `| ${t.key} | ${t.label} | ${t.stats.n} | ${L1(t.stats.exp_r)} | ${L1(t.stats.lcb_r)} | ${L1(t.stats.pf)} | ${L1(t.stats.dd_r)} | ${t.folds.filter(f => f.n >= 5 && f.exp_r > 0).length}/4 | ${L1(t.p_holm)} | ${t.pass ? 'sí' : 'no'} |`),
  ``, `## Reserva (una sola vez)`, ``, `| clave | ops | exp R | PF | DD R | p Holm | costos ×1,5 | demora ×2 | VALIDADA |`, `|---|--:|--:|--:|--:|--:|--:|--:|:-:|`,
  ...hold.map(h => `| ${h.key} | ${h.stats.n} | ${L1(h.stats.exp_r)} | ${L1(h.stats.pf)} | ${L1(h.stats.dd_r)} | ${L1(h.p_holm)} | ${L1(h.stress_costs.exp_r)} | ${L1(h.stress_latency.exp_r)} | ${h.validated ? 'SÍ' : 'no: ' + h.fails.join('; ')} |`),
  ``, `## Estrategias originales (criterio del bot, 24 meses)`, ...originals.map(o => `- ${o.key}: ${o.passed ? 'VALIDADA' : 'no'} — ${o.reasons[0]}`),
  ``, `## Individuales vs simultáneas (reserva)`, simult ? JSON.stringify(simult) : 'sin candidatas', ``, `## Tamaños mínimos (${sizeRef.key}, 24 meses)`, ...sizes.map(s => `- ${s.size}: ${s.trades} ops, ${L1(s.exp_r)} R, USD ${L1(s.net_usd)}, rechazos por tamaño ${s.rejected_min_size}`),
  ``, `Validadas: ${validated.map(v => v.key).join(', ') || 'ninguna'}. Sombras: ${shadows.join(', ')}.`].join('\n');
fs.writeFileSync(`${outDir}/informe.md`, md + '\n');
const tg = [`🔬 Investigación histórica (${report.data.first} → ${report.data.last}, ${N} velas M5, ${variants.length} variantes)`,
  `Mejor en entrenamiento: ${train[0].label} · ${train[0].stats.n} ops · ${L1(train[0].stats.exp_r)} R`,
  `Validadas en la reserva de ${HOLDOUT_DAYS} días: ${validated.length ? validated.map(v => v.label).join(' | ') : 'ninguna (la cuenta principal sigue observando)'}`,
  `Cuentas sombra en vivo: ${shadows.length} candidatas.`].join('\n');
fs.writeFileSync(`${outDir}/resumen.txt`, tg + '\n');
console.log(md.split('\n').slice(0, 4).join('\n'));
console.log(`Validadas: ${validated.map(v => v.key).join(', ') || 'ninguna'} · tiempo ${report.runtime_s}s`);
