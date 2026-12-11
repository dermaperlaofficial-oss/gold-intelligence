// Estrategias adaptativas para fondeo: filtros de régimen (tendencia/lateral) y de volatilidad sobre las familias
// del laboratorio. Cada combinación cuenta como una prueba más (control de comparaciones múltiples).
import { atr } from '../lab/engine.mjs';
import { catalog, signalsFor } from '../lab/strategies.mjs';

/** Eficiencia de Kaufman a 20 días y percentil de la volatilidad diaria (ATR/precio) en los 250 días previos. */
function regimeArrays(F) {
  const Dd = F.D1, a = atr(Dd, 14), n = Dd.n, er = new Float64Array(n).fill(NaN), vp = new Float64Array(n).fill(NaN);
  for (let k = 20; k < n; k++) { let path = 0; for (let j = k - 19; j <= k; j++) path += Math.abs(Dd.c[j] - Dd.c[j - 1]); er[k] = path > 0 ? Math.abs(Dd.c[k] - Dd.c[k - 20]) / path : 0; }
  const v = Array.from({ length: n }, (_, k) => a[k] / Dd.c[k]);
  for (let k = 60; k < n; k++) { const w = v.slice(Math.max(14, k - 250), k).filter(Number.isFinite); if (w.length < 40) continue; vp[k] = w.filter(x => x < v[k]).length / w.length; }
  return { er, vp };
}
export const FILTERS = {
  ninguno: () => true,
  tendencia: (R, k) => R.er[k] > 0.30,                         // sólo con mercado en tendencia
  lateral: (R, k) => R.er[k] <= 0.30,                          // sólo con mercado lateral
  'vol media': (R, k) => R.vp[k] >= 0.15 && R.vp[k] <= 0.85,   // evita volatilidad extrema (alta o muy baja)
};
const SUITS = { RU: ['ninguno', 'tendencia', 'vol media'], VB: ['ninguno', 'tendencia', 'vol media'], ORB: ['ninguno', 'tendencia', 'vol media'],
  NR: ['ninguno', 'vol media'], TS: ['ninguno', 'vol media'], RM: ['ninguno', 'lateral', 'vol media'], BB: ['ninguno', 'lateral'], SEAS: ['ninguno', 'vol media'], MOM: ['ninguno', 'tendencia'] };

/** Catálogo adaptativo: familias con algún fundamento en el laboratorio × filtros de régimen pertinentes. */
export function adaptiveCatalog() {
  const out = [];
  for (const v of catalog()) for (const f of SUITS[v.fam] || []) out.push({ ...v, key: v.key + (f === 'ninguno' ? '' : '·' + f), filter: f, label: v.label + (f === 'ninguno' ? '' : ' · filtro ' + f) });
  return out;
}
export function adaptiveSignals(F, v, cache = {}) {
  const sig = signalsFor(F, v); if (v.filter === 'ninguno') return sig;
  const R = (cache.R ??= regimeArrays(F)), fn = FILTERS[v.filter];
  return sig.filter(s => { const k = F.D1.avail[s.i]; return k >= 0 && Number.isFinite(R.er[k]) && Number.isFinite(R.vp[k]) && fn(R, k); });
}
