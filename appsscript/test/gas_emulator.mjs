// Emulación de los servicios de Google Apps Script usados por GOLD INTELLIGENCE (para probar sin Google).
import fs from 'node:fs';
import vm from 'node:vm';
import zlib from 'node:zlib';

export function makeGAS({ props = {}, owner = 'vos@gmail.com', active = owner, routes = {}, clock } = {}) {
  const P = new Map(Object.entries(props));
  const drive = new Map(); let nextId = 1;
  const triggers = []; const calls = []; const logs = []; const telegram = [];
  let locked = false;
  const nowMs = () => (clock ? clock() * 1000 : Date.now());
  class Blob {
    constructor(bytes, type, name) { this.bytes = Buffer.from(bytes); this.type = type; this.name = name; }
    getBytes() { return this.bytes; } getDataAsString() { return this.bytes.toString('utf8'); }
    setContentType(t) { this.type = t; return this; }
  }
  const resp = (code, body) => ({ getResponseCode: () => code, getContentText: () => (Buffer.isBuffer(body) ? body.toString('utf8') : String(body)),
    getBlob: () => new Blob(Buffer.isBuffer(body) ? body : Buffer.from(String(body))) });
  function route(url, o = {}) {
    calls.push({ url, method: (o.method || 'get').toLowerCase(), payload: o.payload, headers: o.headers });
    const u = new URL(url);
    if (u.hostname === 'www.googleapis.com') {
      if (routes.driveFail) return resp(500, 'error');
      const m = /\/files\/([^/?]+)/.exec(u.pathname), id = m && m[1];
      if (u.pathname === '/drive/v3/files' && o.method === 'post') { const nid = 'f' + nextId++; drive.set(nid, { meta: JSON.parse(o.payload), data: Buffer.alloc(0), trashed: false }); return resp(200, JSON.stringify({ id: nid })); }
      if (!drive.has(id)) return resp(404, 'no');
      const f = drive.get(id);
      if (u.pathname.startsWith('/upload/')) { f.data = Buffer.from(o.payload); return resp(200, '{}'); }
      if (o.method === 'delete') { drive.delete(id); return resp(204, ''); }
      if (u.searchParams.get('alt') === 'media') return resp(200, f.data);
      return resp(200, JSON.stringify({ id, trashed: f.trashed }));
    }
    if (u.hostname === 'api.telegram.org') { const b = JSON.parse(o.payload); telegram.push(b.text); return resp(200, JSON.stringify({ ok: true })); }
    const h = routes[u.hostname];
    if (!h) return resp(404, 'sin ruta de prueba');
    const r = h(u, o);
    return resp(r[0], r[1]);
  }
  const ctx = {
    console: { log: m => logs.push(String(m)) },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: k => (P.has(k) ? P.get(k) : null), setProperty: (k, v) => { P.set(k, String(v)); }, deleteProperty: k => P.delete(k),
      getProperties: () => Object.fromEntries(P) }) },
    UrlFetchApp: { fetch: (url, o) => route(url, o), fetchAll: reqs => reqs.map(r => route(r.url, r)) },
    Utilities: {
      newBlob: (s, type) => new Blob(Buffer.from(s, 'utf8'), type),
      gzip: (b, name) => new Blob(zlib.gzipSync(b.bytes), 'application/x-gzip', name),
      ungzip: b => new Blob(zlib.gunzipSync(b.bytes))
    },
    LockService: { getScriptLock: () => ({ tryLock: () => (locked ? false : (locked = true)), waitLock: () => { if (locked) throw new Error('lock'); locked = true; }, releaseLock: () => { locked = false; } }) },
    ScriptApp: {
      getOAuthToken: () => 'TOKEN-DRIVE-PRUEBA',
      getProjectTriggers: () => triggers.map(t => ({ getHandlerFunction: () => t.fn, _t: t })),
      deleteTrigger: tr => triggers.splice(triggers.indexOf(tr._t), 1),
      newTrigger: fn => ({ timeBased: () => ({ everyMinutes: n => ({ create: () => triggers.push({ fn, every: n + 'm' }) }),
        everyHours: n => ({ create: () => triggers.push({ fn, every: n + 'h' }) }), after: ms => ({ create: () => triggers.push({ fn, after: ms }) }) }) })
    },
    Session: { getEffectiveUser: () => ({ getEmail: () => owner }), getActiveUser: () => ({ getEmail: () => active }) },
    HtmlService: { createHtmlOutputFromFile: n => ({ setTitle() { return this; }, addMetaTag() { return this; }, file: n }) }
  };
  vm.createContext(ctx);
  const code = fs.readFileSync(new URL('../dist/GoldIntelligence.gs', import.meta.url), 'utf8');
  vm.runInContext(code, ctx, { filename: 'GoldIntelligence.gs' });
  if (clock) vm.runInContext('nowSec = function () { return __clock(); };', Object.assign(ctx, { __clock: clock }));
  return { g: ctx, P, drive, triggers, calls, logs, telegram, lock: { get: () => locked, set: v => { locked = v; } } };
}
