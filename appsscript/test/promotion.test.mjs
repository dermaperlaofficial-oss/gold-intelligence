import { load } from './load.mjs';
const G = load();
const mk = (rs) => ({ account: { initial: 1000 }, trades: rs.map((r, i) => ({ entry_ts: 1.7e9 + i * 86400, r_multiple: r, net_pnl: r * 2.5 })) });
const good = Array.from({ length: 60 }, (_, i) => (i % 3 === 0 ? -1 : 1.2));
const bad = Array.from({ length: 60 }, (_, i) => (i % 2 ? -1 : 0.9));
const few = good.slice(0, 20);
const r = G.promotionCheck({ A: mk(good), B: mk(bad), C: mk(few) }, ['A', 'B', 'C', 'Z']);
console.log(r.best, JSON.stringify(Object.fromEntries(Object.entries(r.rows).map(([k, v]) => [k, v.passed]))));
if (r.best !== 'A' || r.rows.B.passed || r.rows.C.passed) process.exit(1);
