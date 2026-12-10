// Verificación final del paquete para Apps Script: sintaxis, construcciones prohibidas, hosts y servicios usados.
import fs from 'node:fs';
import { execSync } from 'node:child_process';
const code = fs.readFileSync(new URL('../dist/GoldIntelligence.gs', import.meta.url), 'utf8');
fs.writeFileSync('/tmp/gi_check.js', code);
execSync('node --check /tmp/gi_check.js');
const problems = [];
const bad = [[/\beval\s*\(/, 'eval'], [/new Function\s*\(/, 'new Function'], [/\bimport\s*\(/, 'import()'], [/\brequire\s*\(/, 'require'],
  [/\b\d+n\b/, 'literal BigInt'], [/MailApp|GmailApp|DriveApp\.|SpreadsheetApp|DocumentApp/, 'servicio con permisos amplios'],
  [/broker\.(?:order|buy|sell)|placeOrder|sendOrder|oanda|metatrader/i, 'código de órdenes reales']];
const scan = code.split('\n').filter(l => !l.includes('FORBIDDEN_ENV_HINTS')).join('\n');
for (const [re, name] of bad) if (re.test(scan)) problems.push(name);
const urls = [...code.matchAll(/https:\/\/([a-z0-9.-]+)/gi)].map(m => m[1].toLowerCase());
const allowed = new Set(['api.twelvedata.com', 'api.stlouisfed.org', 'www.federalreserve.gov', 'news.google.com', 'nfs.faireconomy.media',
  'api.telegram.org', 'www.fxstreet.com', 'www.investing.com', 'www.googleapis.com']);
const others = [...new Set(urls)].filter(h => !allowed.has(h));
const services = [...new Set([...code.matchAll(/\b(UrlFetchApp|ScriptApp|PropertiesService|LockService|Utilities|Session|HtmlService|CacheService|MailApp|DriveApp)\b/g)].map(m => m[1]))].sort();
const manifest = JSON.parse(fs.readFileSync(new URL('../dist/appsscript.json', import.meta.url), 'utf8'));
console.log('Sintaxis: OK');
console.log('Construcciones prohibidas:', problems.length ? problems.join(', ') : 'ninguna');
console.log('Hosts en el código fuera de la lista:', others.length ? others.join(', ') : 'ninguno');
console.log('Servicios de Google usados:', services.join(', '));
console.log('Permisos pedidos:', manifest.oauthScopes.map(s => s.split('/').pop()).join(', '), '· panel:', manifest.webapp.access);
if (problems.length || others.length) process.exit(1);
