// Paridad Python ↔ JavaScript: horario, costos, indicadores, temporalidades, estrategias, análisis técnico.
import fs from 'node:fs';
import { load, close } from './load.mjs';
const P = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const g = load();
let fails = 0;
const check = (name, a, b, tol) => {
  const e = close(a, b, name, tol);
  if (e.length) { fails++; console.log('✗', name, '\n  ' + e.slice(0, 5).join('\n  ')); } else console.log('✔', name);
};
check('horario, día y semana de trading', P.hours, P.hours.map(([t]) => [t, g.marketOpen(t), g.tradingDayKey(t), g.tradingWeekKey(t),
  g.nearSessionEnd(t), g.beforeWeekend(t), g.minutesOfDay(t)]));
check('huecos esperados', P.gaps, P.gaps.map(([a, b]) => [a, b, g.isExpectedGap(a, b)]));
const insts = { broker: g.Instrument(), fraccional: g.FRACTIONAL_INSTRUMENT };
check('costos', P.costs, P.costs.map(([mode, t, side]) => { const c = new g.Costs(g.CostModel(), insts[mode]);
  return [mode, t, side, c.spread_at(t), c.spread_at(t, true), c.entry_price(side, 3800.5, t), c.market_exit_price(side, 3800.5, t),
    c.stop_fill(side, 3790.0), c.rollovers(t, t + 400000), c.swap(side, 0.37, t, t + 300000), c.round_trip_cost_per_unit(t),
    c.worst_swap_per_unit(side, t, 7200, true), c.worst_swap_per_unit(side, t, 864000, false)]; }), 0);
const fsj = new g.FrameSet(P.candles);
for (const tf of Object.keys(P.frames)) {
  const fr = fsj.frames[tf], want = P.frames[tf];
  const got = {}; for (const k of Object.keys(want)) got[k] = fr[k];
  check(`indicadores ${tf}`, want, got, 1e-12);
}
check('velas completas por temporalidad', P.comp, fsj.comp, 0);
const fs2 = new g.FrameSet(P.candles, { H1: g.resample(P.candles, 'H1') });
check('temporalidades con H1 provista', P.comp2, fs2.comp, 0);
const ev = {}; for (const tf of Object.keys(P.events)) ev[tf] = P.candles.map((_, i) => fsj.event(tf, i));
check('eventos de cierre de vela', P.events, ev, 0);
const sigs = [];
P.candles.forEach((bar, i) => { const now = bar.ts + 300;
  for (const st of g.ALL_STRATEGIES) { if (!fsj.event(st.decision_tf, i)) continue; const mv = fsj.view(st.tfs, i);
    if (!mv) continue; const s = st.evaluate(mv, now); if (s) sigs.push({ i, ...s }); } });
check(`señales de las 3 estrategias (${P.signals.length})`, P.signals, sigs, 1e-12);
check(`análisis técnico (${P.summaries.length} momentos)`, P.summaries, P.summaries.map(s => ({ i: s.i, ...g.technicalSummary(fsj, s.i) })), 1e-12);
console.log(fails ? `\n${fails} diferencias` : '\nParidad total');
process.exit(fails ? 1 : 0);
