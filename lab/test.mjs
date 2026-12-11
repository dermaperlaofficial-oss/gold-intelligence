// Pruebas del laboratorio: causalidad (sin información futura), contabilidad de costos y control con paseo aleatorio.
import { fromRows, frames, execute, slice, sizeTrades, spreadAt, COMMISSION_OZ } from './engine.mjs';
import { catalog, signalsFor } from './strategies.mjs';
import { runLab } from './run.mjs';
import { rng } from './stats.mjs';

let fails = 0; const ok = (c, m) => { if (!c) { fails++; console.log('✗ ' + m); } };

/** Velas M5 sintéticas: mercado cerrado de viernes 21 h a domingo 22 h UTC; volatilidad según la hora. */
export function synth({ days = 700, seed = 1, drift = 0, start = Date.UTC(2025, 0, 22) / 1000, price = 2700 } = {}) {
  const r = rng(seed), rows = []; let p = price;
  const g = () => { let s = 0; for (let k = 0; k < 6; k++) s += r(); return (s - 3) * Math.SQRT2; };
  for (let t = start; t < start + days * 86400; t += 300) {
    const d = new Date(t * 1000), wd = d.getUTCDay(), h = d.getUTCHours();
    if (wd === 6 || (wd === 5 && h >= 21) || (wd === 0 && h < 22)) continue;
    const vol = 0.00055 * (h >= 12 && h < 17 ? 1.6 : h >= 7 && h < 12 ? 1.2 : 0.7);
    const o = p; let hi = o, lo = o;
    for (let k = 0; k < 5; k++) { p *= 1 + drift / 1440 + vol / Math.sqrt(5) * g(); hi = Math.max(hi, p); lo = Math.min(lo, p); }
    rows.push([t, o, hi, lo, p]);
  }
  return fromRows(rows);
}

// 1) Causalidad: las señales calculadas con datos recortados coinciden con las calculadas con todos los datos.
{
  const D = synth({ days: 420, seed: 3 }), F = frames(D), V = catalog();
  for (const cutFrac of [0.55, 0.8]) {
    const cut = D.ts[Math.floor(D.n * cutFrac)], Dc = slice(D, cut), Fc = frames(Dc);
    let bad = 0;
    for (const v of V) {
      const a = signalsFor(F, v).filter(s => s.i < Dc.n - 1), b = signalsFor(Fc, v).filter(s => s.i < Dc.n - 1);
      const key = s => [s.i, s.side, s.stop.toFixed(6), s.tp == null ? 'x' : s.tp.toFixed(6), s.hold].join('|');
      const A = a.map(key).join(';'), B = b.map(key).join(';');
      if (A !== B) { bad++; if (bad <= 3) console.log('  diferencia en', v.key, v.label, a.length, b.length); }
    }
    ok(bad === 0, `causalidad (${Math.round(cutFrac * 100)} %): ${bad} variantes usan información futura`);
  }
  console.log(`causalidad: ${V.length} variantes verificadas en 2 cortes`);
}
// 2) Contabilidad: precio plano, salida por tiempo → resultado = −(spread + deslizamientos + comisión + swaps).
{
  const t0 = Date.UTC(2025, 2, 3, 10) / 1000, rows = [];
  for (let k = 0; k < 400; k++) rows.push([t0 + k * 300, 3000, 3000, 3000, 3000]);
  const D = fromRows(rows), tr = execute(D, [{ i: 0, side: 1, stop: 2990, tp: 3010, hold: 24 }], { delay: 1, protect: false })[0];
  const sp = spreadAt(3000, D.ts[2]), want = -(sp / 2 + 0.25 * sp + 0.05) - (sp / 2 + 0.25 * sp + 0.05) - COMMISSION_OZ;
  ok(tr && Math.abs(tr.pnlOz - want) < 1e-9 && tr.why === 'tiempo', `costos por onza: ${tr && tr.pnlOz} vs ${want}`);
  const tr2 = execute(D, [{ i: 0, side: 1, stop: 2990, tp: 3010, hold: 400 * 12 }], { delay: 1, protect: false })[0];
  const rej = { SPREAD: 0, COSTS: 0, RR: 0 }; execute(D, [{ i: 0, side: 1, stop: 2999, tp: 3010, hold: 24 }, { i: 50, side: 1, stop: 2990, tp: 3005, hold: 24 }], { delay: 1, rej });
  ok(rej.COSTS === 1 && rej.RR === 1, `protecciones del bot: costos ${rej.COSTS}, beneficio/riesgo ${rej.RR}`);
  ok(tr2 && tr2.swaps > 0, 'swap cobrado al pasar el cambio de día');
  // tamaño: USD 100 al 0,25 % = USD 0,25 de riesgo; con stop de USD 10/oz entra 0,02 oz en cuenta fraccional y nada en estándar
  const fake = [{ ts: 1, xts: 2, entry: 3000, riskOz: 10, pnlOz: 5 }];
  const a = sizeTrades(fake, { capital: 100, riskPct: 0.25, step: 0.01 }), b = sizeTrades(fake, { capital: 100, riskPct: 0.25, step: 1 });
  ok(a.executed === 1 && Math.abs(a.final - 100.1) < 1e-9 && b.rejected === 1, `tamaños ejecutables (${a.final}, rechazos estándar ${b.rejected})`);
  const c = sizeTrades([{ ts: 1, xts: 2, entry: 3000, riskOz: 0.1, pnlOz: 0 }], { capital: 1000, riskPct: 1, step: 0.01 });
  ok(c.executed === 1, 'margen 1:20 limita el tamaño sin rechazar');
}
// 3) Control: en un paseo aleatorio (sin ventaja posible) casi nada debe validarse.
{
  const D = synth({ days: 690, seed: 11 }), t = Date.now(), R = runLab(D);
  const passWF = R.walkforward.filter(w => w.pass).length;
  console.log(`paseo aleatorio: ${R.variants} variantes en ${((Date.now() - t) / 1000).toFixed(0)} s · pasan walk-forward ${passWF} · validadas ${R.validated.length} · PBO ${R.pbo}`);
  const meanExp = R.dev_table.reduce((s, v) => s + (Number.isFinite(v.exp_r) ? v.exp_r : 0), 0) / R.dev_table.length;
  console.log(`  expectativa media de todas las variantes (con costos): ${meanExp.toFixed(3)} R`);
  ok(R.validated.length === 0, 'ninguna estrategia validada en un paseo aleatorio');
  ok(meanExp < 0, 'con costos, el promedio en paseo aleatorio debe ser negativo');
}
console.log(fails ? `✗ ${fails} pruebas fallaron` : '✔ pruebas del laboratorio OK');
process.exit(fails ? 1 : 0);
