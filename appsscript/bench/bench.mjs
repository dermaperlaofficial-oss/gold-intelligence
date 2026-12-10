// Prueba de rendimiento con datos ficticios (motor V8, el mismo de Apps Script).
import zlib from 'node:zlib';
const t = () => performance.now();
function rng(seed){ let s = seed>>>0; return () => (s = (s*1664525+1013904223)>>>0)/2**32; }
const r = rng(7);
// 5000 velas M5 ficticias
let p = 3800, ts = 1796904600 - 5000*300; const M5 = [];
for (let i=0;i<5000;i++){ const o=p; p += (r()-0.5)*3; const h=Math.max(o,p)+r(); const l=Math.min(o,p)-r(); M5.push({ts:ts+i*300,o,h,l,c:p}); }
function ema(v,n){const out=new Array(v.length).fill(null),k=2/(n+1);let acc=0,prev=null;for(let i=0;i<v.length;i++){if(i<n-1)acc+=v[i];else if(i===n-1){acc+=v[i];prev=acc/n;out[i]=prev}else{prev=prev+k*(v[i]-prev);out[i]=prev}}return out}
function atr(h,l,c,n){const tr=c.map((_,i)=>i?Math.max(h[i]-l[i],Math.abs(h[i]-c[i-1]),Math.abs(l[i]-c[i-1])):h[0]-l[0]);const o=new Array(tr.length).fill(null);let s=0;for(let i=0;i<n;i++)s+=tr[i];let pv=s/n;o[n-1]=pv;for(let i=n;i<tr.length;i++){pv=(pv*(n-1)+tr[i])/n;o[i]=pv}return o}
function rsi(c,n){const o=new Array(c.length).fill(null);let g=0,L=0;for(let i=1;i<=n;i++){const d=c[i]-c[i-1];g+=Math.max(d,0);L+=Math.max(-d,0)}let ag=g/n,al=L/n;for(let i=n+1;i<c.length;i++){const d=c[i]-c[i-1];ag=(ag*(n-1)+Math.max(d,0))/n;al=(al*(n-1)+Math.max(-d,0))/n;o[i]=al?100-100/(1+ag/al):50}return o}
function donch(h,l,n){const hi=[],lo=[];for(let i=n;i<h.length;i++){hi[i]=Math.max(...h.slice(i-n,i));lo[i]=Math.min(...l.slice(i-n,i))}return [hi,lo]}
function resample(cs,sec){const out=[];let cur=null;for(const c of cs){const b=Math.floor(c.ts/sec)*sec;if(!cur||cur.ts!==b){cur={...c,ts:b};out.push(cur)}else{cur.h=Math.max(cur.h,c.h);cur.l=Math.min(cur.l,c.l);cur.c=c.c}}return out}
function frame(cs){const c=cs.map(x=>x.c),h=cs.map(x=>x.h),l=cs.map(x=>x.l);const a=atr(h,l,c,14);return [ema(c,20),ema(c,50),ema(c,200),a,ema(a.map(x=>x??0),100),rsi(c,14),donch(h,l,20)]}
const res = {};
let a=t(); for (const sec of [300,900,3600,14400,86400]) frame(sec===300?M5:resample(M5,sec)); res.indicadores_ms = t()-a;
// estrategias: recorrer 5000 velas consultando ventanas
a=t(); let cnt=0; for(let i=200;i<5000;i++){ const w=M5.slice(i-50,i); if (w[w.length-1].c > w.reduce((s,x)=>s+x.c,0)/50) cnt++; } res.recorrido_estrategias_ms=t()-a;
// estadística: 4 reglas × 2000 remuestreos por bloques de días sobre 300 experimentos
const recs=Array.from({length:300},(_,i)=>({day:Math.floor(i/5),r:(r()-0.45)*2}));
a=t(); for(let rule=0;rule<4;rule++){const days=[...new Set(recs.map(x=>x.day))];const by=days.map(d=>recs.filter(x=>x.day===d).map(x=>x.r));const means=[];for(let b=0;b<2000;b++){let s=0,n=0;for(let k=0;k<days.length;k++){const blk=by[Math.floor(r()*days.length)];for(const v of blk){s+=v;n++}}means.push(s/n)}means.sort((x,y)=>x-y)} res.estadistica_ms=t()-a;
// estado: velas + cuentas + 5000 decisiones + 5000 experimentos → JSON comprimido
const state={M5, H1:resample(M5,3600), decisions:Array.from({length:5000},(_,i)=>({ts:i,kind:'RECHAZO',strategy:'intraday',message:'Relación beneficio/riesgo neta 1.05 < mínimo 1.2',data:{x:i}})), experiments:Array.from({length:5000},(_,i)=>({id:i,r:r(),status:'cerrada',codes:['NEWS']}))};
a=t(); const js=JSON.stringify(state); const gz=zlib.gzipSync(js); const back=JSON.parse(zlib.gunzipSync(gz).toString()); res.guardar_y_leer_estado_ms=t()-a;
res.estado_json_kb=Math.round(js.length/1024); res.estado_comprimido_kb=Math.round(gz.length/1024);
console.log(JSON.stringify(res,(k,v)=>typeof v==='number'?Math.round(v*10)/10:v,1));
