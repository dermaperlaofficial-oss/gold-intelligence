// Arma los 3 archivos para pegar en Google Apps Script: GoldIntelligence.gs, Panel.html y appsscript.json.
import fs from 'node:fs';
const dir = new URL('../src/', import.meta.url), dist = new URL('../dist/', import.meta.url);
fs.mkdirSync(dist, { recursive: true });
const files = fs.readdirSync(dir).filter(f => f.endsWith('.js')).sort();
const out = files.map(f => `// ===== ${f} =====\n` + fs.readFileSync(new URL(f, dir), 'utf8')).join('\n');
fs.writeFileSync(new URL('GoldIntelligence.gs', dist), out);
fs.copyFileSync(new URL('../../goldintel/web/index.html', import.meta.url), new URL('Panel.html', dist));
const manifest = {
  timeZone: 'America/Argentina/Buenos_Aires', runtimeVersion: 'V8', exceptionLogging: 'STACKDRIVER',
  oauthScopes: [
    'https://www.googleapis.com/auth/script.external_request',   // pedir precios, noticias y enviar Telegram
    'https://www.googleapis.com/auth/script.scriptapp',          // disparador cada 5 minutos
    'https://www.googleapis.com/auth/drive.file',                // SÓLO los archivos que crea el propio script
    'https://www.googleapis.com/auth/userinfo.email'             // verificar que el panel lo abre la cuenta dueña
  ],
  dependencies: { enabledAdvancedServices: [{ userSymbol: 'Drive', serviceId: 'drive', version: 'v3' }] },
  webapp: { executeAs: 'USER_DEPLOYING', access: 'MYSELF' }
};
fs.writeFileSync(new URL('appsscript.json', dist), JSON.stringify(manifest, null, 2) + '\n');
console.log(`dist/: GoldIntelligence.gs (${files.length} módulos, ${Math.round(out.length / 1024)} KB), Panel.html, appsscript.json`);
