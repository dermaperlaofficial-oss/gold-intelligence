// Pruebas del adaptador de Google Apps Script (emulado): ciclo, Drive, créditos, duplicados, fallos, seguridad.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { makeGAS } from './gas_emulator.mjs';

const KEYS = { TWELVEDATA_API_KEY: 'tdKEYsecreta123456', TELEGRAM_BOT_TOKEN: '123456:AAsecretoTELEGRAM', TELEGRAM_CHAT_ID: '987654' };
const P = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));     // velas de prueba exportadas desde Python
const base = P.candles;
let n = 0; const ok = (name, fn) => { fn(); n++; console.log('✔', name); };

function tdRoute(now, opts = {}) {
  return (u) => {
    if (opts.fail) return [200, JSON.stringify({ status: 'error', code: 429, message: 'You have run out of API credits apikey=' + KEYS.TWELVEDATA_API_KEY })];
    const iv = u.searchParams.get('interval'), size = Number(u.searchParams.get('outputsize')), end = u.searchParams.get('end_date');
    let avail = base.filter(c => c.ts < now() && (!end || c.ts <= Date.parse(end.replace(' ', 'T') + 'Z') / 1000));
    if (iv === '1h') { const g = {}; avail.forEach(c => { const b = c.ts - (c.ts % 3600); if (!g[b]) g[b] = { ...c, ts: b }; else { g[b].h = Math.max(g[b].h, c.h); g[b].l = Math.min(g[b].l, c.l); g[b].c = c.c; } }); avail = Object.values(g); }
    const vals = avail.slice(-Math.min(size, opts.cap || size)).map(c => ({ datetime: new Date(c.ts * 1000).toISOString().slice(0, 19).replace('T', ' '), open: String(c.o), high: String(c.h), low: String(c.l), close: String(c.c), volume: '0' }));
    return [200, JSON.stringify({ meta: { symbol: 'XAU/USD', interval: iv }, values: vals, status: 'ok' })];
  };
}
const RSS = '<?xml version="1.0"?><rss version="2.0"><channel><title>t</title><item><title>Federal Reserve issues FOMC statement</title><link>https://www.federalreserve.gov/a</link><pubDate>Thu, 10 Dec 2026 14:00:00 GMT</pubDate></item></channel></rss>';
function routes(now, opts = {}) {
  return { 'api.twelvedata.com': tdRoute(now, opts), 'www.federalreserve.gov': () => [200, RSS], 'www.fxstreet.com': () => [200, RSS],
    'www.investing.com': () => [403, 'bloqueado'], 'news.google.com': () => [200, RSS], 'nfs.faireconomy.media': () => [200, '[]'], ...(opts.extra || {}) };
}
const startTs = base[base.length - 2600].ts - (base[base.length - 2600].ts % 300) + 60;
function env(opts = {}) {
  const t = [opts.start || startTs];
  const e = makeGAS({ props: { ...KEYS, ...(opts.props || {}) }, routes: routes(() => t[0], opts), clock: () => t[0], active: opts.active });
  e.t = t; return e;
}
const leaks = e => { const all = e.logs.join('\n') + e.telegram.join('\n'); return Object.values(KEYS).filter(k => k.length > 6 && all.includes(k)); };

ok('prueba de rendimiento: viable, sin créditos, sin claves y sin tocar el estado real', () => {
  const e = env();
  const out = e.g.medirRendimiento();
  assert.match(out, /BigInt: sí/); assert.match(out, /Regex Unicode: sí/); assert.match(out, /2\.675→2\.67/);
  assert.match(out, /contenido idéntico/); assert.match(out, /RESULTADO: VIABLE/);
  assert.equal(e.calls.filter(c => c.url.includes('twelvedata')).length, 0);
  assert.equal(e.telegram.length, 0);
  assert.equal(e.drive.size, 0, 'el archivo de prueba debe borrarse');
  console.log('   ' + out.split('\n').filter(l => /Ciclo|Estimado/.test(l)).join('\n   '));
});
ok('verificarConfiguración no muestra las claves', () => {
  const e = env(); const out = e.g.verificarConfiguracion();
  assert.match(out, /clave presente/); assert.deepEqual(leaks(e), []);
  assert.ok(!out.includes(KEYS.TWELVEDATA_API_KEY));
});
ok('activar crea un disparador de 5 min y uno de vigilancia, sin duplicar', () => {
  const e = env(); e.g.activar(); e.g.activar();
  assert.deepEqual(e.triggers.map(t => [t.fn, t.every]).sort(), [['ciclo', '5m'], ['vigilar', '1h']]);
  e.g.desactivar(); assert.equal(e.triggers.length, 0);
});
ok('ciclos: arranque con 2 créditos, luego ~1 por ciclo; estado en Drive; Telegram por POST; sólo hosts permitidos', () => {
  const e = env();
  assert.equal(e.g.ciclo(), 'ok');
  const td1 = e.calls.filter(c => c.url.includes('twelvedata')).length;
  assert.equal(td1, 2);
  for (let k = 0; k < 24; k++) { e.t[0] += 300; assert.equal(e.g.ciclo(), 'ok'); }
  const td = e.calls.filter(c => c.url.includes('twelvedata')).length;
  assert.ok(td <= 2 + 24 + 3, 'créditos: ' + td);
  const info = JSON.parse(e.P.get('ULTIMO_CICLO_INFO'));
  assert.equal(info.creditos, td);
  assert.equal(e.drive.size, 1);
  assert.ok(e.telegram.length > 0 && e.telegram[0].startsWith('🚀'));
  const hosts = new Set(e.calls.map(c => new URL(c.url).hostname));
  for (const h of hosts) assert.ok(e.g.GAS_ALLOWED_HOSTS.includes(h), h);
  assert.ok(e.calls.filter(c => c.url.includes('telegram')).every(c => c.method === 'post'));
  assert.deepEqual(leaks(e), []);
  const stJson = JSON.parse(e.g.panelData());
  assert.equal(stJson.mode, 'paper'); assert.equal(stJson.simulation_only, true);
  assert.ok(stJson.fundamentals.news_sources.some(s => s.ok === false), 'una fuente caída se informa');
  console.log(`   25 ciclos · ${td} créditos · estado ${info.kb} KB comprimido · ${e.telegram.length} avisos`);
});
ok('sin ejecuciones duplicadas: si otro ciclo tiene el bloqueo, se omite', () => {
  const e = env(); e.lock.set(true);
  assert.equal(e.g.ciclo(), 'omitido');
  assert.equal(e.calls.length, 0);
});
ok('presupuesto de créditos: nunca supera el tope diario configurado', () => {
  const e = env({ props: { TD_DAILY_BUDGET: '3' } });
  for (let k = 0; k < 6; k++) { e.g.ciclo(); e.t[0] += 300; }
  assert.equal(e.calls.filter(c => c.url.includes('twelvedata')).length, 3);
  const snap = JSON.parse(e.g.panelData());
  assert.equal(snap.status.state, 'DETENIDO');
  assert.match(snap.status.reason, /Presupuesto diario de créditos agotado/);
});
ok('error de Twelve Data (429): el ciclo termina, no abre operaciones y no filtra la clave', () => {
  const e = env(); e.g.ciclo(); e.t[0] += 300;
  const e2 = makeGAS({ props: Object.fromEntries(e.P), routes: routes(() => e.t[0], { fail: true }), clock: () => e.t[0] });
  for (const [k, v] of e.drive) e2.drive.set(k, v);
  assert.equal(e2.g.ciclo(), 'ok');
  const snap = JSON.parse(e2.g.panelData());
  assert.equal(snap.status.state, 'DETENIDO'); assert.match(snap.status.reason, /fallo al obtener precios/);
  assert.ok(!JSON.stringify(snap).includes(KEYS.TWELVEDATA_API_KEY));
  assert.deepEqual(leaks(e2), []);
});
ok('falla de Drive: no guarda estado parcial, avisa una vez por hora y anuncia la recuperación', () => {
  const e = env(); e.g.ciclo();
  const before = Buffer.from([...e.drive.values()][0].data);
  const t = e.t;
  const bad = makeGAS({ props: Object.fromEntries(e.P), routes: { ...routes(() => t[0]), driveFail: true }, clock: () => t[0] });
  for (const [k, v] of e.drive) bad.drive.set(k, v);
  t[0] += 300; assert.equal(bad.g.ciclo(), 'error');
  t[0] += 300; assert.equal(bad.g.ciclo(), 'error');
  assert.equal(bad.P.get('FALLOS_SEGUIDOS'), '2');
  assert.equal(bad.telegram.filter(m => m.includes('ciclo fallido')).length, 1, 'una sola alerta por hora');
  assert.deepEqual([...bad.drive.values()][0].data, before, 'el estado bueno no se tocó');
  const good = makeGAS({ props: Object.fromEntries(bad.P), routes: routes(() => t[0]), clock: () => t[0] });
  for (const [k, v] of bad.drive) good.drive.set(k, v);
  t[0] += 300; assert.equal(good.g.ciclo(), 'ok');
  assert.ok(good.telegram.some(m => m.includes('se recuperó')));
  assert.equal(good.P.get('FALLOS_SEGUIDOS'), undefined);
});
ok('vigilancia: recrea el disparador perdido y avisa si no hubo ciclos', () => {
  const e = env(); e.g.activar(); e.g.ciclo();
  e.triggers.splice(e.triggers.findIndex(t => t.fn === 'ciclo'), 1);
  e.t[0] += 3600; e.g.vigilar();
  assert.ok(e.triggers.some(t => t.fn === 'ciclo'));
  assert.ok(e.telegram.some(m => m.includes('se volvió a crear')));
  assert.ok(e.telegram.some(m => m.includes('sin un ciclo exitoso')));
});
ok('mercado cerrado: un ciclo por hora (sin créditos)', () => {
  const sat = Date.UTC(2026, 3, 18, 15, 0) / 1000;  // sábado
  const e = env({ start: sat });
  e.P.set('ULTIMO_CICLO_OK', String(sat - 600));
  assert.equal(e.g.ciclo(), 'mercado cerrado');
  assert.equal(e.calls.length, 0);
});
ok('panel privado: sólo la cuenta dueña', () => {
  const e = env({ active: 'otra@gmail.com' }); e.g.ciclo();
  assert.throws(() => e.g.panelData(), /Acceso denegado/);
  const e2 = env({ active: '' });
  assert.throws(() => e2.g.panelData(), /Acceso denegado/);
});
ok('interruptor manual y cortacircuitos', () => {
  const e = env(); e.g.ciclo(); e.g.detenerEntradas();
  e.t[0] += 300; e.g.ciclo();
  const snap = JSON.parse(e.g.panelData());
  assert.equal(snap.kill_switch, true); assert.equal(snap.status.state, 'DETENIDO');
  e.g.reanudarEntradas(); assert.equal(JSON.parse(e.g.panelData()).kill_switch, false);
  e.g.reiniciarCortacircuitos();
});
ok('red: cualquier host fuera de la lista se rechaza', () => {
  const e = env();
  assert.throws(() => e.g.http_('https://example.com/x'), /Host no permitido/);
  assert.throws(() => e.g.http_('http://api.twelvedata.com/x'), /Host no permitido/);
});
ok('validación: sin autorización no descarga nada', () => {
  const e = env();
  assert.throws(() => e.g.validarEstrategias(), /AUTORIZO_VALIDACION/);
  assert.equal(e.calls.length, 0);
});
ok('validación autorizada: descarga por tandas (≤7 por minuto), valida, guarda y retira la autorización', () => {
  const end = base[base.length - 1].ts + 600;
  const e = env({ start: end, props: { AUTORIZO_VALIDACION: 'AUTORIZO', VALIDACION_MESES: '3' } });
  let r = e.g.validarEstrategias(), rounds = 1;
  while (r === 'descargando') {
    assert.equal(e.triggers.filter(t => t.fn === 'continuarValidacion_').length, 1);
    e.t[0] += 65; r = e.g.continuarValidacion_(); rounds++;
    assert.ok(rounds < 10);
  }
  assert.equal(r, 'validada');
  const perRound = e.calls.filter(c => c.url.includes('twelvedata')).length / rounds;
  assert.ok(perRound <= 7);
  assert.equal(e.P.get('AUTORIZO_VALIDACION'), undefined, 'la autorización es de un solo uso');
  assert.ok(e.telegram.some(m => m.startsWith('🧪 Validación terminada')));
  e.g.ciclo();
  const snap = JSON.parse(e.g.panelData());
  assert.equal(snap.strategies.length, 3);
  console.log(`   ${e.calls.filter(c => c.url.includes('twelvedata')).length} créditos en ${rounds} tandas · activa: ${snap.active_strategy || 'ninguna'}`);
});
ok('validación larga: continúa sola en varias tandas sin pasar 7 consultas por minuto', () => {
  const end = base[base.length - 1].ts + 600;
  const e = env({ start: end, cap: 1500, props: { AUTORIZO_VALIDACION: 'AUTORIZO', VALIDACION_MESES: '4' } });
  let r = e.g.validarEstrategias(), rounds = 1, last = 0;
  while (r === 'descargando') {
    const now = e.calls.filter(c => c.url.includes('twelvedata')).length;
    assert.ok(now - last <= 7); last = now;
    e.t[0] += 65; r = e.g.continuarValidacion_(); rounds++;
  }
  assert.equal(r, 'validada'); assert.ok(rounds >= 3, 'tandas: ' + rounds);
  console.log(`   ${e.calls.filter(c => c.url.includes('twelvedata')).length} consultas en ${rounds} tandas`);
});
console.log(`\n${n} pruebas del adaptador OK`);
