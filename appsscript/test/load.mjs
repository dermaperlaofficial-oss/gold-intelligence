// Carga el paquete en un contexto aislado (como Apps Script: un único ámbito global).
import fs from 'node:fs';
import vm from 'node:vm';
export function load(extra = {}) {
  const code = fs.readFileSync(new URL('../dist/GoldIntelligence.gs', import.meta.url), 'utf8');
  const ctx = vm.createContext({ console, ...extra });
  vm.runInContext(code + '\n;globalThis.__GI = this;', ctx, { filename: 'GoldIntelligence.gs' });
  return ctx;
}
export function close(a, b, path, tol = 1e-9, errs = []) {
  if (typeof a === 'number' && typeof b === 'number') {
    if (!(Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b)))) errs.push(`${path}: ${a} != ${b}`);
  } else if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) errs.push(`${path}: longitud ${a.length} != ${b.length}`);
    for (let i = 0; i < Math.min(a.length, b.length) && errs.length < 20; i++) close(a[i], b[i], `${path}[${i}]`, tol, errs);
  } else if (a && b && typeof a === 'object' && typeof b === 'object') {
    const ka = Object.keys(a).sort(), kb = Object.keys(b).sort();
    const miss = ka.filter(k => !(k in b)).concat(kb.filter(k => !(k in a)));
    if (miss.length) errs.push(`${path}: claves distintas ${miss.join(',')}`);
    for (const k of ka) if (k in b && errs.length < 20) close(a[k], b[k], `${path}.${k}`, tol, errs);
  } else if (a !== b && !(a == null && b == null)) errs.push(`${path}: ${JSON.stringify(a)?.slice(0, 120)} != ${JSON.stringify(b)?.slice(0, 120)}`);
  return errs;
}
