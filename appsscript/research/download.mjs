// Descarga velas M5 REALES de XAU/USD desde Twelve Data hacia atrás, con tope estricto de créditos.
// Uso (en GitHub Actions): TWELVEDATA_API_KEY=... node download.mjs <salida.json> <meses> <max_creditos>
// Nunca imprime la clave. 7 consultas por minuto como máximo (el plan gratuito permite 8).
import fs from 'node:fs';
import crypto from 'node:crypto';
const [, , out, monthsArg = '24', maxArg = '35'] = process.argv;
const KEY = process.env.TWELVEDATA_API_KEY || '';
const MAX = Math.min(Number(maxArg), 35), months = Math.min(Number(monthsArg), 36);
if (!KEY) { console.error('Falta TWELVEDATA_API_KEY'); process.exit(2); }
const target = Math.floor(Date.now() / 1000) - months * 30 * 86400;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const all = new Map(), srcs = [];
let end = null, prevFirst = null, used = 0, windowStart = Date.now(), inWindow = 0, stop = '';
const parseTs = s => Date.parse(s.replace(' ', 'T') + 'Z') / 1000;
while (true) {
  if (used >= MAX) { stop = `tope de ${MAX} créditos alcanzado`; break; }
  if (inWindow >= 7) { const wait = 61000 - (Date.now() - windowStart); if (wait > 0) await sleep(wait); windowStart = Date.now(); inWindow = 0; }
  const q = new URLSearchParams({ symbol: 'XAU/USD', interval: '5min', outputsize: '5000', timezone: 'UTC', order: 'ASC', apikey: KEY });
  if (end) q.set('end_date', end);
  let text;
  try { const r = await fetch('https://api.twelvedata.com/time_series?' + q); text = await r.text(); }
  catch (e) { stop = 'error de red: ' + String(e.message).replaceAll(KEY, '***'); break; }
  used++; inWindow++;
  let p; try { p = JSON.parse(text); } catch { stop = 'respuesta no válida'; break; }
  if (p.status === 'error') { stop = `Twelve Data ${p.code}: ${String(p.message).replaceAll(KEY, '***').slice(0, 120)}`; break; }
  if (p.meta?.symbol !== 'XAU/USD' || p.meta?.interval !== '5min') { stop = 'metadatos inesperados'; break; }
  const vals = p.values || [];
  if (!vals.length) { stop = 'sin más datos'; break; }
  const src = 'real|twelvedata|XAU/USD 5min sha256:' + crypto.createHash('sha256').update(text).digest('hex').slice(0, 16), fetched = Math.floor(Date.now() / 1000);
  let si = srcs.indexOf(src); if (si < 0) { srcs.push(src); si = srcs.length - 1; }
  for (const v of vals) {
    const ts = parseTs(v.datetime), row = [ts, +v.open, +v.high, +v.low, +v.close, 0, si, fetched];
    if (row.slice(1, 5).some(x => !isFinite(x))) { stop = 'precio no numérico'; break; }
    if (ts > fetched + 300) { stop = 'vela con fecha futura'; break; }
    all.set(ts, row);
  }
  const first = parseTs(vals[0].datetime);
  console.log(`consulta ${used}: ${vals.length} velas desde ${vals[0].datetime}`);
  if (prevFirst !== null && first >= prevFirst) { stop = 'la paginación no avanza'; break; }
  if (first <= target || vals.length < 100) { stop = 'completo'; break; }
  prevFirst = first;
  end = new Date((first - 300) * 1000).toISOString().slice(0, 19).replace('T', ' ');
}
const rows = [...all.values()].sort((a, b) => a[0] - b[0]);
fs.writeFileSync(out, JSON.stringify({ meta: { symbol: 'XAU/USD', interval: '5min', credits_used: used, stop, months, count: rows.length,
  first: rows.length ? new Date(rows[0][0] * 1000).toISOString() : null, last: rows.length ? new Date(rows[rows.length - 1][0] * 1000).toISOString() : null }, srcs, rows }));
console.log(`Descarga: ${rows.length} velas, ${used} créditos, fin: ${stop}`);
if (!rows.length) process.exit(1);
