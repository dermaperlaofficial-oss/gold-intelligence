// Paridad del motor completo (riesgo, simulador, demora, cierres, rechazos, seguimiento experimental).
import fs from 'node:fs';
import { load, close } from './load.mjs';
const P = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const g = load();
const base = P.candles, fsj = new g.FrameSet(base), flags = g.gapFlags(base), L = g.RiskLimits(), CM = g.CostModel();
const mk = (name, inst, lat) => new g.Simulator(name, L, inst, CM, lat ? { latency_sec: 600, exit_lead_sec: 1800 } : {});
const frac = mk('fraccional', g.FRACTIONAL_INSTRUMENT, 1), broker = mk('broker', g.Instrument(), 1), nolat = mk('sin demora', g.FRACTIONAL_INSTRUMENT, 0);
const tracker = new g.CounterfactualTracker(CM, g.FRACTIONAL_INSTRUMENT, { latency_sec: 600 });
frac.on_reject = tracker.on_reject.bind(tracker);
const shadows = {}; for (const st of g.ALL_STRATEGIES) shadows[st.key] = mk('sombra-' + st.key, g.FRACTIONAL_INSTRUMENT, 1);
let runners = g.ALL_STRATEGIES.map(st => g.Runner(st, frac, { validated: st.key !== 'swing' }))
  .concat(g.ALL_STRATEGIES.map(st => g.Runner(st, broker))).concat(g.ALL_STRATEGIES.map(st => g.Runner(st, nolat)))
  .concat(g.ALL_STRATEGIES.map(st => g.Runner(st, shadows[st.key], { experimental: true })));
const bt = g.backtestContext(fsj, flags);
const ctxB = (r, i, now) => { const ctx = bt(r, i, now);
  if (!r.experimental) { if (i % 37 === 0) { ctx.news_blackout = true; ctx.news_reason = 'CPI m/m (Dato clave EE. UU., 13:30 UTC; ventana −15/+30 min)'; }
    ctx.fundamental_bias = Math.floor(i / 500) % 2 ? -0.9 : 0.6; ctx.calendar_ok = Math.floor(i / 900) % 5 !== 4; }
  return ctx; };
const eng = new g.Engine(runners, ctxB, ts => Math.floor(ts / 300) % 53 === 0, [tracker]);
const t0 = performance.now();
for (let i = 0; i < base.length; i++) eng.step(fsj, i);
const ms = performance.now() - t0;
let fails = 0;
const check = (name, a, b, tol = 1e-9) => { const e = close(a, b, name, tol); if (e.length) { fails++; console.log('✗', name, '\n  ' + e.slice(0, 6).join('\n  ')); } else console.log('✔', name); };
const sims = { fraccional: frac, broker, 'sin demora': nolat }; for (const k in shadows) sims['sombra-' + k] = shadows[k];
const strip = st => { const o = JSON.parse(JSON.stringify(st)); delete o.positions; delete o.pendings; return o; };
for (const [n, s] of Object.entries(sims)) {
  const want = P.sims[n];
  const st = strip(s.to_dict());
  check(`${n}: cuenta, posición, órdenes y ${want.state.trades.length} operaciones`, want.state, st);
  check(`${n}: ${want.journal.length} decisiones registradas`, want.journal, JSON.parse(JSON.stringify(s.journal.items)));
  check(`${n}: conteos`, want.counts, s.journal.counts, 0);
}
check(`seguimiento experimental (${P.tracker.records.length} experimentos)`, P.tracker, JSON.parse(JSON.stringify(tracker.to_dict())));
check('conteos del seguimiento', P.tracker_counts, tracker.counts(), 0);
console.log(`(motor JS: ${base.length} velas en ${ms.toFixed(0)} ms)`);
console.log(fails ? `\n${fails} diferencias` : '\nParidad total');
process.exit(fails ? 1 : 0);
