// Banco de pruebas del marcapasos: emula los servicios de Google Apps Script en Node.
// Uso: node marcapasos/prueba_marcapasos.mjs /tmp/horario_py.txt
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const SRC = fs.readFileSync(new URL('./Marcapasos.gs', import.meta.url), 'utf8');
const TOKEN = 'github_pat_PRUEBA1234567890abcdef';

function entorno({ token = TOKEN, respuestas = [], ahora = Date.UTC(2026, 11, 10, 15, 0) } = {}) {
  const props = new Map(token ? [['GITHUB_TOKEN', token]] : []);
  const pedidos = [], logs = [], correos = [], triggers = [];
  const cola = [...respuestas];
  const NativeDate = Date;
  const reloj = { t: ahora };
  class FakeDate extends NativeDate {
    constructor(...a) { a.length ? super(...a) : super(reloj.t); }
    static now() { return reloj.t; }
  }
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' });
  const dias = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
  const ctx = {
    Date: FakeDate, JSON, Math, Number, String, Infinity, isFinite,
    Utilities: {
      formatDate(d, tz, pat) {
        assert.equal(tz, 'America/New_York'); assert.equal(pat, 'u H m');
        const p = Object.fromEntries(fmt.formatToParts(d).map(x => [x.type, x.value]));
        return `${dias[p.weekday]} ${Number(p.hour)} ${Number(p.minute)}`;
      }
    },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: k => (props.has(k) ? props.get(k) : null),
      setProperty: (k, v) => props.set(k, v), deleteProperty: k => props.delete(k) }) },
    UrlFetchApp: { fetch(url, o) {
      pedidos.push({ url, ...o });
      const r = cola.length ? cola.shift() : { code: 200, body: { workflow_runs: [] } };
      return { getResponseCode: () => r.code, getContentText: () => typeof r.body === 'string' ? r.body : JSON.stringify(r.body ?? '') };
    } },
    Logger: { log: m => logs.push(String(m)) },
    MailApp: { sendEmail: (to, s, b) => correos.push({ to, s, b }) },
    Session: { getEffectiveUser: () => ({ getEmail: () => 'vos@gmail.com' }) },
    ScriptApp: {
      getProjectTriggers: () => triggers.map(t => ({ getHandlerFunction: () => t.fn, _t: t })),
      deleteTrigger: tr => triggers.splice(triggers.indexOf(tr._t), 1),
      newTrigger: fn => ({ timeBased: () => ({ everyMinutes: n => ({ create: () => triggers.push({ fn, n }) }) }) })
    }
  };
  vm.createContext(ctx);
  vm.runInContext(SRC, ctx);
  return { ctx, props, pedidos, logs, correos, triggers, reloj, cola };
}
const run = (extra = {}) => ({ status: 'completed', conclusion: 'success', event: 'schedule', created_at: '', updated_at: new Date(Date.UTC(2026, 11, 10, 14, 58)).toISOString(), ...extra });
let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('✔', name); };

// 1) Paridad del horario con el bot (cada minuto de 2026 y 2027)
ok('horario idéntico a markethours.py en 1.051.200 minutos (2026–2027)', () => {
  const [s, bits] = fs.readFileSync(process.argv[2], 'utf8').split('\n');
  const { ctx } = entorno();
  let dif = 0;
  for (let i = 0; i < bits.length; i++) {
    const o = ctx.mercadoAbierto(new Date((Number(s) + i * 60) * 1000));
    if ((o ? '1' : '0') !== bits[i]) dif++;
  }
  assert.equal(dif, 0, `${dif} minutos distintos`);
});

// 2) Pedido correcto a GitHub
ok('dispara bot.yml en main con encabezados correctos', () => {
  const e = entorno({ respuestas: [{ code: 200, body: { workflow_runs: [run()] } }, { code: 204 }] });
  assert.equal(e.ctx.latido(), 'disparado');
  const [lista, disp] = e.pedidos;
  assert.match(lista.url, /\/repos\/dermaperlaofficial-oss\/gold-intelligence\/actions\/workflows\/bot\.yml\/runs\?per_page=10$/);
  assert.equal(disp.method, 'post');
  assert.match(disp.url, /\/actions\/workflows\/bot\.yml\/dispatches$/);
  assert.deepEqual(JSON.parse(disp.payload), { ref: 'main' });
  assert.equal(disp.headers.Authorization, 'Bearer ' + TOKEN);
  assert.equal(disp.headers['X-GitHub-Api-Version'], '2022-11-28');
  assert.equal(disp.muteHttpExceptions, true);
});

ok('acepta 200 (nueva respuesta de GitHub con datos de la ejecución)', () => {
  const e = entorno({ respuestas: [{ code: 200, body: { workflow_runs: [] } }, { code: 200, body: { workflow_run_id: 1 } }] });
  assert.equal(e.ctx.latido(), 'disparado');
});

// 3) No acumula ejecuciones
ok('no dispara si el ciclo anterior sigue en curso o en cola', () => {
  for (const status of ['queued', 'in_progress', 'pending', 'waiting']) {
    const e = entorno({ respuestas: [{ code: 200, body: { workflow_runs: [run({ status, conclusion: null })] } }] });
    assert.equal(e.ctx.latido(), 'en curso');
    assert.equal(e.pedidos.length, 1);
  }
});

// 4) Mercado cerrado: sólo uno por hora, sin llamadas el resto
ok('mercado cerrado: 1 ciclo por hora y ninguna llamada en los otros 11 latidos', () => {
  const sab = Date.UTC(2026, 11, 12, 15, 0);   // sábado
  let disparos = 0, llamadas = 0;
  for (let k = 0; k < 12; k++) {
    const e = entorno({ ahora: sab + k * 300000, respuestas: [{ code: 200, body: { workflow_runs: [] } }, { code: 204 }] });
    if (e.ctx.latido() === 'disparado') disparos++;
    llamadas += e.pedidos.length;
  }
  assert.equal(disparos, 1); assert.equal(llamadas, 2);
});

// 5) Errores claros y sin filtrar el token
ok('sin token: error claro y ninguna llamada', () => {
  const e = entorno({ token: null });
  assert.throws(() => e.ctx.latido(), /Falta GITHUB_TOKEN/);
  assert.equal(e.pedidos.length, 0);
});
for (const [code, frase] of [[401, /no es válido/], [403, /permiso/], [404, /no se encontró/], [422, /workflow_dispatch/], [500, /temporal/]]) {
  ok(`error ${code} explicado y sin mostrar el token`, () => {
    const e = entorno({ respuestas: [{ code: 200, body: { workflow_runs: [] } }, { code, body: `{"message":"bad ${TOKEN}"}` }] });
    let msg = '';
    try { e.ctx.latido(); } catch (err) { msg = err.message; }
    assert.match(msg, frase);
    assert.ok(!msg.includes(TOKEN) && !msg.includes('PRUEBA1234'), 'el token apareció en el mensaje');
  });
}
ok('probar() no dispara ciclos y no registra el token', () => {
  const e = entorno({ respuestas: [{ code: 200, body: { workflow_runs: [run()] } }] });
  assert.equal(e.ctx.probar(), 'ok');
  assert.equal(e.pedidos.length, 1);
  assert.equal(e.pedidos[0].method, 'get');
  assert.ok(e.logs.join('\n').match(/Acceso OK/) && !e.logs.join('\n').includes(TOKEN));
});

// 6) Disparador
ok('activar() crea un único disparador de 5 minutos aunque se ejecute dos veces', () => {
  const e = entorno();
  e.ctx.activar(); e.ctx.activar();
  assert.deepEqual(e.triggers.map(t => [t.fn, t.n]), [['latido', 5]]);
  e.ctx.desactivar();
  assert.equal(e.triggers.length, 0);
});

// 7) Vigilancia por correo
ok('aviso por correo si pasan >20 min sin ciclo exitoso, una vez cada 2 h, y aviso de recuperación', () => {
  const viejo = run({ updated_at: new Date(Date.UTC(2026, 11, 10, 14, 30)).toISOString() });
  const e = entorno({ respuestas: [{ code: 200, body: { workflow_runs: [viejo] } }, { code: 204 }] });
  e.ctx.latido();
  assert.equal(e.correos.length, 1); assert.match(e.correos[0].s, /sin ciclos/);
  e.reloj.t += 300000; e.cola.push({ code: 200, body: { workflow_runs: [viejo] } }, { code: 204 });
  e.ctx.latido();
  assert.equal(e.correos.length, 1, 'repitió el aviso antes de 2 h');
  e.cola.push({ code: 200, body: { workflow_runs: [run({ updated_at: new Date(e.reloj.t).toISOString() })] } }, { code: 204 });
  e.ctx.latido();
  assert.equal(e.correos.length, 2); assert.match(e.correos[1].s, /recuperado/);
});
ok('sin avisos con el mercado cerrado', () => {
  const e = entorno({ ahora: Date.UTC(2026, 11, 12, 15, 0), respuestas: [{ code: 200, body: { workflow_runs: [] } }, { code: 204 }] });
  e.ctx.latido();
  assert.equal(e.correos.length, 0);
});

// 8) Semana completa: cuotas de Google
ok('semana simulada: disparos, llamadas y cuotas de Apps Script', () => {
  let t0 = Date.UTC(2026, 11, 13, 0, 0), disparos = 0, llamadas = 0, maxDia = 0, dia = {}, ms = 0;
  for (let k = 0; k < 7 * 288; k++) {
    const e = entorno({ ahora: t0 + k * 300000, respuestas: [{ code: 200, body: { workflow_runs: [run({ updated_at: new Date(t0 + k * 300000).toISOString() })] } }, { code: 204 }] });
    const a = performance.now();
    if (e.ctx.latido() === 'disparado') disparos++;
    ms += performance.now() - a;
    llamadas += e.pedidos.length;
    const d = new Date(t0 + k * 300000).toISOString().slice(0, 10);
    dia[d] = (dia[d] || 0) + e.pedidos.length;
  }
  maxDia = Math.max(...Object.values(dia));
  console.log(`   ciclos/semana ${disparos} · llamadas a GitHub/semana ${llamadas} · máx. por día ${maxDia} (cuota Google 20.000/día)`);
  assert.ok(maxDia < 1000);
});

console.log(`\n${n} pruebas OK`);
