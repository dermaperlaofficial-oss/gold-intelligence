// Convierte el informe de la investigación en la configuración del bot (src/04c_release.js).
// Sólo pasa a la cuenta principal una estrategia VALIDADA en la reserva; las demás candidatas van a cuentas sombra.
import fs from 'node:fs';
const r = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const rel = {
  data: Object.assign({}, r.data, { variants: r.protocol.variants }),
  active: r.release.active, validated: r.release.validated, shadows: r.release.shadows,
  eligible: r.train.filter(t => t.pass && r.release.shadows.includes(t.key)).map(t => t.key),
  train: Object.fromEntries(r.train.filter(t => r.release.shadows.includes(t.key)).map(t => [t.key, { n: t.n, exp_r: t.exp_r, pf: t.pf, label: t.label }])),
  holdout: Object.fromEntries(r.holdout.map(h => [h.key, { n: h.stats.n, exp_r: h.stats.exp_r, pf: h.stats.pf, validated: h.validated }])),
  evidence: r.release.evidence.map(e => ({ key: e.key, holdout: e.holdout, train: e.train })),
  report: `Protocolo: entrenamiento hasta ${r.data.train_until}, reserva de ${r.data.holdout_days} días usada una vez; Holm, estrés de costos ×1,5 y demora ×2. Huella de datos ${r.data.sha256}.`
};
fs.writeFileSync(new URL('../src/04c_release.js', import.meta.url),
  '/* 04c_release.js — resultado de la investigación histórica con datos reales (generado por research/release.mjs). */\nvar GI_RELEASE = ' + JSON.stringify(rel, null, 1) + ';\n');
console.log('Activa:', rel.active || 'ninguna', '· validadas:', rel.validated.join(', ') || '—', '· sombras:', rel.shadows.join(', '));
