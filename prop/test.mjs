// Pruebas del laboratorio de fondeo: reglas de la cuenta, guardián de cumplimiento y simulación vela a vela.
import { PropAccount, guardSize, propDay } from './rules.mjs';
import { FIRMS, firmById } from './firms.mjs';
import { runAccount } from './m5sim.mjs';
import { study, makeScenario } from './sim.mjs';
import { fromRows } from '../lab/engine.mjs';

let fails = 0; const ok = (c, m) => { if (!c) { fails++; console.log('✗ ' + m); } else console.log('✓ ' + m); };
const FT = firmById('FTMO-2S'), ONE = firmById('FTMO-1S'), T0 = Date.UTC(2026, 0, 6, 10) / 1000;

// 1) La pérdida FLOTANTE viola el límite diario aunque la operación termine ganando.
{ const a = new PropAccount(FT, 100000, 0, T0); a.open(T0); ok(!a.mark(T0 + 600, -5001) && a.reason === 'pérdida diaria', 'pérdida diaria por flotante (−5.001 en 100k)'); }
// 2) El límite diario se mide desde el balance del inicio del día del fondeo (00:00 CET).
{ const a = new PropAccount(FT, 100000, 0, T0); a.close(T0, 3000); const next = T0 + 86400;
  ok(a.mark(next, -4900) && a.dailyFloor() === 103000 - 5000, 'día nuevo: piso = balance de inicio (103.000) − 5.000');
  ok(!a.mark(next + 60, -5001), 'pérdida diaria desde el balance de inicio del día'); }
// 3) Pérdida máxima estática (90.000) acumulando varios días.
{ const a = new PropAccount(FT, 100000, 0, T0); let t = T0; for (let d = 0; d < 3; d++) { t += 86400; a.close(t, -3000); }
  t += 86400; ok(!a.mark(t, -1001) && a.reason === 'pérdida máxima', 'pérdida máxima estática tras 3 días de −3.000'); }
// 4) FTMO 1-Step: máximo que sube al fin de cada día con el mayor balance.
{ const a = new PropAccount(ONE, 100000, 0, T0); a.close(T0, 6000); a.mark(T0 + 86400, 0); ok(a.maxFloor() === 96000, 'pérdida máxima con arrastre de fin de día (106.000 − 10.000)'); }
// 5) Objetivo, días mínimos y consistencia.
{ const a = new PropAccount(FT, 100000, 0, T0); let t = T0; for (let d = 0; d < 3; d++) { t += 86400; a.open(t); a.close(t + 60, 3400); } ok(!a.phaseDone(), 'objetivo cumplido con 3 días: falta el cuarto día');
  t += 86400; a.open(t); a.close(t + 60, 10); ok(a.phaseDone(), 'aprueba con 4 días operados y +10 %'); }
{ const a = new PropAccount(ONE, 100000, 0, T0); a.open(T0); a.close(T0 + 60, 8000); a.open(T0 + 86400); a.close(T0 + 86500, 2500);
  ok(!a.phaseDone(), 'consistencia 1-Step: el mejor día (8.000) supera el 50 % de la ganancia'); }
// 6) Guardián: nunca arriesga más de lo que queda hasta los límites, y se detiene al tope diario propio.
{ const a = new PropAccount(FT, 100000, 0, T0); a.mark(T0, -4000); const g = guardSize(a, { riskPct: 1 });
  ok(g.usd > 0 && g.usd * 1.3 <= 1000 - 500 + 1e-6 || g.usd === 0, `guardián con 1.000 de margen diario: arriesga ${g.usd.toFixed(0)}`); }
{ const a = new PropAccount(FT, 100000, 0, T0); a.close(T0, -2600); ok(guardSize(a, { riskPct: 1, dailyStop: 0.5 }).usd === 0, 'tope diario propio (50 % del límite) detiene nuevas operaciones'); }
// 7) Retiro: cobra el reparto y vuelve el balance al inicial.
{ const a = new PropAccount(FT, 100000, 2, T0); a.close(T0 + 3600, 4000); const p = a.payout(T0 + 15 * 86400); ok(Math.abs(p - 3200) < 1e-9 && a.balance === 100000, 'retiro 80 % de 4.000 a los 14 días'); }
// 8) Vela a vela: una operación que termina ganando pero cuyo flotante viola la pérdida diaria elimina la cuenta.
{ const rows = []; let t = T0; const add = (o, h, l, c) => { rows.push([t, o, h, l, c]); t += 300; };
  add(3000, 3000, 3000, 3000); add(3000, 3001, 2940, 2950); add(2950, 3080, 2950, 3070); add(3070, 3070, 3070, 3070);
  const D = fromRows(rows), tr = { ts: D.ts[1], xts: D.ts[2] + 300, e: 1, x: 2, side: 1, entry: 3000, riskOz: 80, pnlOz: 70, r: 70 / 80, why: 'objetivo', exit: 3070 };
  const ev = runAccount(D, [tr], FT, 100000, { fixedOz: 90 }, { tStart: T0 });
  ok(ev.end.status === 'eliminada' && ev.end.reason === 'pérdida diaria', 'vela a vela: flotante de −60/oz con 90 oz elimina aunque cierre +70');
  const ev2 = runAccount(D, [tr], FT, 100000, { riskPct: 5, buffer: 0.005 }, { tStart: T0 });
  ok(ev2.end.status === 'activa' && ev2.trades === 1, 'con el guardián la misma operación no viola el límite'); }
// 9) Sin ventaja, el fondeo es poco probable y el resultado esperado es negativo (control del simulador).
{ const s = study(FT, 100000, makeScenario({ name: 'azar', perDay: 0.5, win: 0.4, exp: -0.03, se: 0 }), { riskPct: 0.5 }, { paths: 600 });
  ok(s.net_mean < 0 && s.p_funded_1y < 0.1, `sin ventaja: P(fondeo) ${(s.p_funded_1y * 100).toFixed(1)} %, resultado medio USD ${s.net_mean.toFixed(0)}`); }
ok(propDay(Date.UTC(2026, 0, 6, 22, 59) / 1000) === propDay(Date.UTC(2026, 0, 6, 0, 0) / 1000) && propDay(Date.UTC(2026, 0, 6, 23, 1) / 1000) !== propDay(Date.UTC(2026, 0, 6, 22, 0) / 1000), 'día del fondeo cambia a las 23:00 UTC en invierno');
ok(FIRMS.every(f => f.phases.length && f.daily.pct > 0 && f.maxLoss.pct > f.daily.pct), 'configuraciones coherentes');
console.log(fails ? `✗ ${fails} pruebas fallaron` : '✔ pruebas de fondeo OK');
process.exit(fails ? 1 : 0);
