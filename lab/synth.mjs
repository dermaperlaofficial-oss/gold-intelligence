import { fromRows } from "./engine.mjs";
import { rng } from "./stats.mjs";
export function synth({ days = 700, seed = 1, drift = 0, start = Date.UTC(2025, 0, 22) / 1000, price = 2700, sess = null } = {}) {
  const r = rng(seed), rows = []; let p = price;
  const g = () => { let s = 0; for (let k = 0; k < 6; k++) s += r(); return (s - 3) * Math.SQRT2; };
  for (let t = start; t < start + days * 86400; t += 300) {
    const d = new Date(t * 1000), wd = d.getUTCDay(), h = d.getUTCHours();
    if (wd === 6 || (wd === 5 && h >= 21) || (wd === 0 && h < 22)) continue;
    const vol = 0.00055 * (h >= 12 && h < 17 ? 1.6 : h >= 7 && h < 12 ? 1.2 : 0.7);
    const o = p; let hi = o, lo = o;
    for (let k = 0; k < 5; k++) { p *= 1 + drift / 1440 + (sess && h >= sess[0] && h < sess[1] ? sess[2] : 0) + vol / Math.sqrt(5) * g(); hi = Math.max(hi, p); lo = Math.min(lo, p); }
    rows.push([t, o, hi, lo, p]);
  }
  return fromRows(rows);
}
