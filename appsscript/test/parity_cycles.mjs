// Paridad de ciclos completos: panel, avisos de Telegram, cuentas, experimentos y aprendizaje, ciclo por ciclo.
import fs from 'node:fs';
import { load, close } from './load.mjs';
const P = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const active = process.argv[3] || null;
const g = load();
const base = P.candles, now = [P.start];
const provider = { candles: (tf, n) => { const avail = base.filter(c => c.ts < now[0]); return (tf === 'M5' ? avail : g.resample(avail, tf)).slice(-n).map(c => ({ ...c })); } };
function fakeFund(t) {
  const heads = [['Gold rises as dollar weakens ahead of Fed decision', 'Reuters'], ['Fed signals rate cuts as inflation cools', 'CNBC'],
    ['Missile strikes on oil terminals rattle markets; gold seen as safe haven', 'Reuters'], ['Goldman Sachs just slashed its 2027 gold forecast', 'Investing.com'],
    ['US CPI rises more than expected in November', 'FXStreet']];
  const k = Math.floor(t / 900) % heads.length, news = [];
  for (let j = 0; j < 3; j++) {
    const [tt, src] = heads[(k + j) % heads.length];
    const n = { title: tt + ` (${Math.floor(t / 3600)})`, source: src, sources: [src], ts: t - 600 * j, tier: 'especializada', via: src, link: '', relevance: 5.0, count: 1 };
    const a = g.analyzeNews(n.title, src, 'especializada', 1); Object.assign(n, a);
    n.tags = a.relevancia.canales; n.impact = a.relevancia.nivel === 'alta' && a.magnitud === 'alta' ? 'alto' : (a.magnitud !== 'baja' ? 'medio' : 'bajo');
    n.tone = { alcista: 1, bajista: -1 }[a.direccion] || 0; news.push(n);
  }
  const evT = t - (t % 7200) + 5400, bias = [null, -0.9, 0.7, 0.1][Math.floor(t / 10800) % 4];
  return g.FundamentalSnapshot({ updated: t, bias, bias_text: 'Sesgo de prueba ' + g.pyStr(bias), news, news_tone: 0.2, news_ok: true,
    events: [{ ts: evT, title: ['CPI m/m', 'FOMC Statement', 'Crude Oil Inventories'][Math.floor(t / 7200) % 3], country: 'USD', impact: 'High', forecast: '0.3%', previous: '0.2%' }],
    calendar_ok: Math.floor(t / 18000) % 6 !== 5, news_sources: [{ name: 'prueba', tier: 'especializada', ok: true, read: 3, kept: 3, dropped: {} }] });
}
const store = new g.Store();
if (active) store.put('validation', { data_kind: 'real', active, reports: [{ key: active, passed: true, score: 0.1, out_of_sample: { expectancy_r: 0.25 } }] });
const s = g.settingsFromEnv({}), sent = [], tg = { enabled: true, send: m => { sent.push(m); return true; } };
let fails = 0, msgDiff = 0, snapChecks = 0, ms = 0;
const norm = snap => { const o = JSON.parse(JSON.stringify(snap)); delete o.version; for (const k of ['account', 'account_fractional']) if (o[k]) delete o[k].positions; return o; };
for (let k = 0; k < P.cycles.length; k++) {
  const want = P.cycles[k];
  if (want.now !== now[0]) { console.log('✗ reloj desincronizado'); process.exit(1); }
  const before = sent.length, t0 = performance.now();
  const r = g.runCycleOnce(s, store, provider, tg, () => now[0], () => fakeFund(now[0]));
  ms += performance.now() - t0;
  const got = sent.slice(before);
  const e = close(want.messages, got, `ciclo ${k} avisos`, 0);
  if (e.length) { msgDiff++; if (msgDiff <= 3) { console.log("✗ ciclo", k); want.messages.forEach((m, j) => { const a = m.split("\n"), b = (got[j] || "").split("\n"); a.forEach((l, q) => { if (l !== b[q]) console.log("  PY:", l, "\n  JS:", b[q]); }); }); } }
  if (want.snapshot) {
    snapChecks++;
    const e2 = close(norm(want.snapshot), norm(r.snapshot), `ciclo ${k} panel`, 1e-9);
    if (e2.length) { fails++; if (fails <= 3) console.log('✗', e2.slice(0, 6).join('\n  ')); }
    const ns = store.get('notify_state'); ns.news = (ns.news || []).slice().sort(); ns.events = (ns.events || []).slice().sort();
    const e3 = close(want.notify_state, ns, `ciclo ${k} estado de avisos`, 0);
    if (e3.length) { fails++; console.log('✗', e3.slice(0, 4).join('\n  ')); }
  }
  now[0] += 300 * (k % 47 === 46 ? 4 : 1);
}
const fin = {}; for (const k of Object.keys(P.final)) fin[k] = store.get(k);
for (const k of ['sim_broker', 'sim_fraccional', 'sim_shadow_scalping', 'sim_shadow_intraday', 'sim_shadow_swing']) if (fin[k]) { delete fin[k].positions; delete fin[k].pendings; }
const e4 = close(P.final, fin, 'estado final', 1e-9);
if (e4.length) { fails++; console.log('✗', e4.slice(0, 6).join('\n  ')); }
const e5 = close(P.decisions, store.decisions(3000), 'decisiones registradas', 1e-9);
if (e5.length) { fails++; console.log('✗', e5.slice(0, 6).join('\n  ')); }
const nMsgs = P.cycles.reduce((a, c) => a + c.messages.length, 0);
console.log(`${P.cycles.length} ciclos · ${nMsgs} avisos de Telegram · ${snapChecks} paneles completos · ${P.decisions.length} decisiones`);
console.log(msgDiff ? `✗ avisos distintos en ${msgDiff} ciclos` : '✔ avisos idénticos en todos los ciclos');
console.log(fails ? `✗ ${fails} diferencias de estado/panel` : '✔ panel, cuentas, experimentos, aprendizaje y decisiones idénticos');
console.log(`(JS: ${(ms / P.cycles.length).toFixed(1)} ms por ciclo en promedio)`);
process.exit(fails || msgDiff ? 1 : 0);
