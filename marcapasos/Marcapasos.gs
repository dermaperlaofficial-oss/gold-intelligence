/**
 * GOLD INTELLIGENCE — Marcapasos (Google Apps Script, gratis, sin tarjeta).
 *
 * Qué hace: cada 5 minutos le pide a GitHub que ejecute UN ciclo del bot que ya existe
 * (flujo "bot.yml"). No analiza precios, no opera, no conecta brokers, no usa Twelve Data
 * y no ve ninguna otra clave: el análisis y los secretos siguen en GitHub, igual que hoy.
 *
 * Única clave que guarda: un token de GitHub de permisos mínimos ("Actions": lectura y
 * escritura, sólo en el repositorio gold-intelligence), en Configuración del proyecto →
 * Propiedades del script → GITHUB_TOKEN. Nunca se escribe en el código ni en los registros.
 *
 * Uso: 1) pegar este archivo; 2) guardar GITHUB_TOKEN; 3) ejecutar "probar";
 *      4) ejecutar "activar". Para pausar: ejecutar "desactivar".
 */
var MP = {
  owner: 'dermaperlaofficial-oss',
  repo: 'gold-intelligence',
  workflow: 'bot.yml',
  ref: 'main',
  alertaSinCicloMin: 20,     // aviso por correo si con mercado abierto pasan 20 min sin ciclo exitoso
  alertaRepetirMin: 120,     // no repetir el aviso más de una vez cada 2 horas
  version: '1.0.0'
};

// ---------------------------------------------------------------- horario del oro
/** Domingo 18:00 a viernes 17:00 (Nueva York), con pausa diaria 17:00–18:00. Igual que markethours.py. */
function mercadoAbierto(fecha) {
  var p = Utilities.formatDate(fecha, 'America/New_York', 'u H m').split(' ');
  var dia = Number(p[0]);                  // 1 = lunes … 7 = domingo
  var m = Number(p[1]) * 60 + Number(p[2]);
  if (dia === 6) return false;             // sábado
  if (dia === 7) return m >= 18 * 60;      // domingo: abre 18:00
  if (m >= 17 * 60 && m < 18 * 60) return false;   // pausa diaria
  if (dia === 5 && m >= 17 * 60) return false;     // viernes: cierra 17:00
  return true;
}

// ---------------------------------------------------------------- GitHub
function token_() {
  var t = PropertiesService.getScriptProperties().getProperty('GITHUB_TOKEN');
  if (!t) throw new Error('Falta GITHUB_TOKEN en Configuración del proyecto → Propiedades del script.');
  return t.trim();
}

function limpiar_(texto, t) {
  texto = String(texto || '');
  if (t) texto = texto.split(t).join('[oculto]');
  return texto.replace(/(gh[pousr]_|github_pat_)[A-Za-z0-9_]+/g, '[oculto]').slice(0, 300);
}

function pedir_(metodo, ruta, cuerpo, t) {
  var opciones = {
    method: metodo,
    muteHttpExceptions: true,
    headers: {
      Authorization: 'Bearer ' + t,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28'
    }
  };
  if (cuerpo) {
    opciones.contentType = 'application/json';
    opciones.payload = JSON.stringify(cuerpo);
  }
  var url = 'https://api.github.com/repos/' + MP.owner + '/' + MP.repo + ruta;
  var r = UrlFetchApp.fetch(url, opciones);
  return { code: r.getResponseCode(), text: r.getContentText() };
}

function explicar_(code, texto, t) {
  var motivo = {
    401: 'el token no es válido o venció',
    403: 'el token no tiene permiso "Actions: lectura y escritura" o GitHub limitó las llamadas',
    404: 'no se encontró el repositorio o el flujo (o el token no incluye gold-intelligence)',
    422: 'el flujo no acepta ejecuciones manuales (workflow_dispatch)'
  }[code] || 'GitHub respondió un error temporal';
  return 'GitHub ' + code + ': ' + motivo + '. ' + limpiar_(texto, t);
}

/** Últimas ejecuciones del flujo del bot (cualquier origen: marcapasos, horario propio o manual). */
function ejecuciones_(t) {
  var r = pedir_('get', '/actions/workflows/' + MP.workflow + '/runs?per_page=10', null, t);
  if (r.code !== 200) throw new Error(explicar_(r.code, r.text, t));
  return JSON.parse(r.text).workflow_runs || [];
}

function disparar_(t) {
  var r = pedir_('post', '/actions/workflows/' + MP.workflow + '/dispatches', { ref: MP.ref }, t);
  if (r.code !== 204 && r.code !== 200) throw new Error(explicar_(r.code, r.text, t));
}

// ---------------------------------------------------------------- latido (cada 5 min)
function latido() {
  var ahora = new Date();
  var abierto = mercadoAbierto(ahora);
  // Con el mercado cerrado alcanza un ciclo por hora (mantiene vivo el panel y el informe semanal).
  if (!abierto && ahora.getUTCMinutes() >= 5) return 'cerrado';
  var t = token_();
  var runs = ejecuciones_(t);
  var enCurso = runs.some(function (x) { return ['queued', 'in_progress', 'pending', 'waiting', 'requested'].indexOf(x.status) >= 0; });
  vigilar_(runs, ahora, abierto);
  if (enCurso) return 'en curso';         // el anterior todavía corre: no se acumulan
  disparar_(t);
  return 'disparado';
}

// ---------------------------------------------------------------- vigilancia por correo
function vigilar_(runs, ahora, abierto) {
  var props = PropertiesService.getScriptProperties();
  var ok = runs.filter(function (x) { return x.status === 'completed' && x.conclusion === 'success'; })[0];
  var minutos = ok ? (ahora.getTime() - new Date(ok.updated_at).getTime()) / 60000 : Infinity;
  var avisado = Number(props.getProperty('ALERTA_TS') || 0);
  var caido = abierto && minutos > MP.alertaSinCicloMin;
  if (caido && ahora.getTime() - avisado > MP.alertaRepetirMin * 60000) {
    correo_('⚠️ GOLD INTELLIGENCE sin ciclos',
      'Con el mercado abierto pasaron ' + (isFinite(minutos) ? Math.round(minutos) + ' minutos' : 'demasiado tiempo') +
      ' sin un ciclo exitoso.\nRevisá GitHub → Actions → GOLD INTELLIGENCE.\nSólo simulación: no hay dinero real en juego.');
    props.setProperty('ALERTA_TS', String(ahora.getTime()));
  } else if (!caido && avisado) {
    correo_('✅ GOLD INTELLIGENCE recuperado', 'Los ciclos volvieron a completarse con normalidad.');
    props.deleteProperty('ALERTA_TS');
  }
}

function correo_(asunto, cuerpo) {
  MailApp.sendEmail(Session.getEffectiveUser().getEmail(), asunto, cuerpo);
}

// ---------------------------------------------------------------- funciones para ejecutar a mano
/** Comprueba el token y el acceso SIN disparar ningún ciclo. */
function probar() {
  var t = token_();
  var runs = ejecuciones_(t);
  var ult = runs[0];
  Logger.log('Acceso OK. Mercado ' + (mercadoAbierto(new Date()) ? 'ABIERTO' : 'CERRADO') + '. ' +
    (ult ? 'Última ejecución: ' + ult.event + ' · ' + ult.status + ' · ' + (ult.conclusion || '—') + ' · ' + ult.created_at
         : 'Todavía no hay ejecuciones.'));
  return 'ok';
}

/** Crea (una sola vez) el disparador cada 5 minutos. */
function activar() {
  desactivar();
  ScriptApp.newTrigger('latido').timeBased().everyMinutes(5).create();
  Logger.log('Marcapasos activo: un ciclo cada 5 minutos con el mercado abierto (1 por hora si está cerrado).');
  return 'activo';
}

function desactivar() {
  ScriptApp.getProjectTriggers().forEach(function (tr) {
    if (tr.getHandlerFunction() === 'latido') ScriptApp.deleteTrigger(tr);
  });
  Logger.log('Marcapasos detenido. El bot sigue con su horario propio de GitHub (más lento).');
  return 'detenido';
}
