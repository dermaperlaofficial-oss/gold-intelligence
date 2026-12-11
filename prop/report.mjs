// Genera el informe de fondeo (HTML autocontenido, legible en iPad) a partir de los resultados guardados.
import fs from 'node:fs';
const dir = process.argv[2] || 'out-prop';
const S = JSON.parse(fs.readFileSync(`${dir}/fondeo_escenarios.json`, 'utf8'));
const A = JSON.parse(fs.readFileSync(`${dir}/fondeo_azar.json`, 'utf8'));
const n = (x, d = 0) => (x === null || x === undefined || !Number.isFinite(x) ? '—' : x.toLocaleString('es-AR', { minimumFractionDigits: d, maximumFractionDigits: d }));
const p = x => (x === null || x === undefined ? '—' : n(x * 100, 0) + ' %');
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const PROGS = [['FTMO-2S', 'FTMO 2-Step'], ['FTMO-1S', 'FTMO 1-Step'], ['5ERS-HS', 'The5ers High Stakes'], ['FN-2S', 'FundedNext Stellar 2-Step']];

let econ = '';
for (const sc of S.scenarios) {
  econ += `<h3>${esc(sc.name)}</h3><p class="note">${esc(sc.note)}. Expectativa ${n(sc.exp, 3)} R ± ${n(sc.se, 3)} (error estándar), ${n(sc.perDay, 2)} operaciones por día hábil.</p>
  <div class="tw"><table><tr><th>programa (100k)</th><th>riesgo</th><th>P(fondeo en 1 año)</th><th>días hasta fondeo (mediana)</th><th>tarifas netas</th><th>retiros</th><th>resultado neto medio</th><th>rango 10–90 %</th><th>P(perder dinero)</th></tr>`;
  for (const [id, name] of PROGS) for (const r of S.rows.filter(r => r.firm === id && r.size === 100000 && r.scenario === sc.name))
    econ += `<tr><td>${name}</td><td>${n(r.risk_pct, 2)} %</td><td>${p(r.p_funded_1y)}</td><td>${n(r.days_to_fund_median)}</td><td>USD ${n(r.fees_mean)}</td><td>USD ${n(r.payouts_mean)}</td><td><b>USD ${n(r.net_mean)}</b></td><td>${n(r.net_p10)} a ${n(r.net_p90)}</td><td>${p(r.p_net_loss)}</td></tr>`;
  econ += '</table></div>';
}
let goals = `<div class="tw"><table><tr><th>escenario</th><th>programa</th><th>riesgo</th><th>neto por cuenta y año</th><th>cuentas para ARS 100.000/día</th><th>cuentas para ARS 333.333/día</th><th>con el caso pesimista (10 %)</th></tr>`;
for (const g of S.goals.filter(g => ['FTMO-2S', 'FTMO-1S', '5ERS-HS'].includes(g.firm)))
  goals += `<tr><td>${esc(g.scenario)}</td><td>${esc(g.program)} ${n(g.size / 1000)}k</td><td>${n(g.risk_pct, 2)} %</td><td>USD ${n(g.net_year)}</td><td>${g.accounts[0] ?? 'no alcanza'}</td><td>${g.accounts[1] ?? 'no alcanza'}</td><td>${g.accounts_p10[1] ? g.accounts_p10[1] + ' cuentas' : 'no alcanza'}</td></tr>`;
goals += '</table></div>';
let azar = `<div class="tw"><table><tr><th>programa</th><th>riesgo</th><th>mejor variante (desarrollo)</th><th>aprueba en desarrollo</th><th>la mejor de 20 al AZAR aprueba</th><th>p corregido</th><th>aprueba en la reserva</th></tr>`;
for (const r of A.results) azar += `<tr><td>${r.program}</td><td>${n(r.risk_pct, 2)} %</td><td>${esc(r.variant)}</td><td>${p(r.dev_pass_rate)}</td><td>${p(r.null_mean)}</td><td>${n(r.p_holm, 2)}</td><td>${p(r.holdout_pass_rate)}</td></tr>`;
azar += '</table></div>';

const html = `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>GOLD INTELLIGENCE · Investigación de fondeo</title>
<style>
:root{--bg:#fbfaf7;--ink:#1d1b16;--mut:#6b665b;--line:#e4dfd3;--gold:#9a7412;--bad:#a23b2a;--ok:#2f6b3a}
@media (prefers-color-scheme:dark){:root{--bg:#15140f;--ink:#efe9dc;--mut:#a39b89;--line:#2e2b23;--gold:#d8ac3e;--bad:#e07a66;--ok:#7cc08a}}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 -apple-system,system-ui,sans-serif}
main{max-width:860px;margin:0 auto;padding:20px 16px 60px}
h1{font-size:26px;margin:.2em 0}h2{font-size:20px;margin:1.8em 0 .4em;border-top:1px solid var(--line);padding-top:1em}h3{font-size:16px;margin:1.4em 0 .2em}
.lead{font-size:17px}.note{color:var(--mut);font-size:14px}.box{border:1px solid var(--line);border-left:4px solid var(--gold);padding:10px 14px;margin:12px 0;border-radius:6px}
.bad{border-left-color:var(--bad)}.okb{border-left-color:var(--ok)}
.tw{overflow-x:auto;-webkit-overflow-scrolling:touch}table{border-collapse:collapse;font-size:13.5px;min-width:600px;margin:6px 0}
th,td{border-bottom:1px solid var(--line);padding:6px 8px;text-align:left;vertical-align:top}th{color:var(--mut);font-weight:600}
code{background:rgba(127,127,127,.15);padding:1px 4px;border-radius:4px;font-size:13px}li{margin:.25em 0}
</style></head><body><main>
<p class="note">GOLD INTELLIGENCE · Simulación · ${new Date(S.generated_at).toLocaleDateString('es-AR')}</p>
<h1>Cuentas de fondeo para XAU/USD: qué es realmente posible</h1>
<p class="lead">Ninguna estrategia está validada para fondeo, así que <b>no habilité operaciones</b>. El laboratorio de fondeo está
construido y probado, y deja listo el último paso: correrlo con las velas reales cuando lo autorices.</p>

<div class="box bad"><b>Bloqueo principal.</b> Las velas reales están cifradas en GitHub y sólo se pueden abrir allí. Con tus límites
(no subir cambios, no tocar main) no pude correr la validación con datos reales: hoy los resultados económicos son
<b>escenarios</b> construidos con estadísticas reales del laboratorio anterior, no una validación nueva.</div>

<h2>1. Conclusión</h2>
<ul>
<li><b>El fondeo sí resuelve el problema del capital</b>: con 100.000 nominales, arriesgar 0,5 % o 1 % por operación es ejecutable y el dinero propio en juego es sólo la tarifa (USD 500–650 por cuenta de 100k).</li>
<li><b>No resuelve la falta de ventaja comprobada.</b> Sin ventaja, casi siempre se pierde la tarifa (probabilidad de perder dinero entre 75 % y 100 %). En FundedNext 1-Step de 200k con 1 % de riesgo, el puro azar da un promedio positivo (+USD 529) con 75 % de probabilidad de perder: es una lotería, no una estrategia, y las empresas pueden considerarlo conducta prohibida.</li>
<li><b>Con las cifras reales más honestas</b> (últimos 6 meses, no validadas), una cuenta de 100k daría de −USD 600 a +USD 10.000 por año, con 45–99 % de probabilidad de perder dinero según el riesgo. Para ARS 333.333/día (≈ USD ${n(S.goals_usd_year[1])} por año) harían falta entre 8 y 36 cuentas de 100k en el escenario central, y ninguna cantidad alcanza en el escenario pesimista.</li>
<li><b>Con el escenario optimista</b> (la mejor familia elegida después de mirar: sesgo de selección) bastarían 3 cuentas de 100k, pero ese número no es evidencia.</li>
<li><b>Advertencia clave del control al azar</b>: en un mercado sin ninguna ventaja, la mejor de 20 estrategias "aprueba" entre 33 % y 59 % de las evaluaciones en el backtest de desarrollo y 0 % en la reserva. Una tasa de aprobación así en un backtest no prueba nada.</li>
</ul>

<h2>2. Empresas (resumen; detalle en INVESTIGACION.md)</h2>
<div class="tw"><table><tr><th>programa</th><th>objetivos</th><th>pérdida diaria / máxima</th><th>tarifa 100k</th><th>reparto</th><th>bots</th></tr>
<tr><td>FTMO 2-Step</td><td>10 % + 5 %, 4 días por fase</td><td>5 % (flotante) / 10 % estática</td><td>€540, se devuelve con el 1.er pago</td><td>80–90 %</td><td>sí, sin HFT ni EAs compartidos</td></tr>
<tr><td>FTMO 1-Step</td><td>10 %, mejor día ≤ 50 %</td><td>3 % / 10 % con arrastre diario</td><td>€499, no se devuelve</td><td>90 %</td><td>sí</td></tr>
<tr><td>The5ers High Stakes</td><td>8 % + 5 %, 3 días con ganancia</td><td>5 % / 10 % estática</td><td>USD 545 (verificar)</td><td>80–100 %</td><td>sólo propios, con stop</td></tr>
<tr><td>FundedNext Stellar 2-Step</td><td>8 % + 5 %, 5 días</td><td>5 % / 10 % estática</td><td>USD 549,99</td><td>80 % (+15 %)</td><td>sí; complemento pago &lt; 50k</td></tr>
</table></div>
<p class="note">Infraestructura sin computadora: sólo cTrader Cloud (gratis, 24/7, se inicia desde el celular). Requiere reescribir la estrategia como cBot en C#. FTMO tiene una cuenta de prueba gratuita de 14 días en cTrader para probar hacia adelante sin pagar. Riesgo de la industria: decenas de cierres por año.</p>

<h2>3. Laboratorio de fondeo</h2>
<ul>
<li>Reglas de 6 programas: pérdida diaria sobre la equity flotante desde las 00:00 CET, pérdida máxima estática o con arrastre de fin de día, días mínimos, días con ganancia, consistencia del 1-Step, noticias (empleo de EE. UU. y FOMC) y fin de semana en cuentas fondeadas, comisiones, apalancamiento, retiros cada 14 días y devolución de la tarifa.</li>
<li>Guardián de cumplimiento: dimensiona cada operación para que el stop (más costos y deslizamiento) no pueda violar los límites; tope diario propio; menos riesgo cuando la cuenta pierde; sin martingala.</li>
<li>Dos simuladores: vela a vela con las operaciones reales del laboratorio (evaluaciones iniciadas cada 7 días) y ciclo completo de un año (compra, fases, fondeo, retiros, eliminación y recompra) con 2.000 caminos por combinación.</li>
<li>340 estrategias adaptativas (familias del laboratorio × filtros de tendencia, lateralidad y volatilidad), nulo por permutación que repite la selección y corrección de Holm.</li>
<li>Pruebas automáticas: 16 de reglas y simulación (incluida una operación que termina ganando pero viola la pérdida diaria por el flotante), más las del laboratorio.</li>
</ul>

<h2>4. Control: estrategias sobre un mercado al azar</h2>
<p class="note">Mismo procedimiento que se usará con datos reales, aplicado a un paseo aleatorio (no existe ninguna ventaja).</p>
${azar}

<h2>5. Análisis económico (escenarios, no validado)</h2>
<p class="note">1 año, 2.000 caminos por fila. Incluye tarifas, recompras al fallar (hasta 20), devoluciones, retiros con el reparto, pérdidas extra por huecos (1 % de las operaciones) y la incertidumbre estadística de cada expectativa. No incluye impuestos ni costos de transferencia.</p>
${econ}
<h3>Metas: ARS 100.000 y 333.333 por día (≈ USD ${n(S.goals_usd_year[0])} y ${n(S.goals_usd_year[1])} por año)</h3>
${goals}
<p class="note">Las cuentas se suponen independientes, pero con la misma estrategia ganarían y perderían juntas. Las empresas limitan el capital total por persona (verificar). El capital nominal no es capital propio: lo que se arriesga es la suma de tarifas.</p>

<h2>6. Viabilidad</h2>
<div class="box">Hoy <b>no es viable</b> sostener ARS 333.333/día con evidencia. Es <b>técnicamente posible</b> (cTrader Cloud, sin computadora) y <b>económicamente prometedor sólo si</b> aparece una ventaja real de al menos ~0,1 R por operación con frecuencia suficiente. Lo correcto es probar hacia adelante gratis antes de pagar cualquier evaluación.</div>

<h2>7. Archivos</h2>
<ul><li><code>prop/</code>: firms.mjs (reglas), rules.mjs (cuenta y guardián), m5sim.mjs (vela a vela), sim.mjs (ciclo completo), adaptive.mjs (estrategias adaptativas), run_real.mjs (validación con datos reales), run_scen.mjs (economía), test.mjs, report.mjs.</li>
<li>PROTOCOLO_FONDEO.md (criterios fijados antes de ver datos reales), INVESTIGACION.md (empresas y fuentes), workflow/fondeo.yml (listo para instalar).</li>
<li>Todo está en la rama local <code>fondeo</code>: nada se subió a GitHub y la rama main no se tocó.</li></ul>

<h2>8. Cómo seguir desde el iPad</h2>
<ol>
<li>Respondeme en este chat si autorizás subir la rama <code>fondeo</code> a GitHub (sin tocar main ni el bot) y correr una vez la validación con los datos reales ya guardados (0 créditos, unos 60 minutos).</li>
<li>Si aparece una candidata, el paso siguiente es una cuenta de prueba gratuita de FTMO en cTrader. Eso requiere que vos te registres e inicies sesión.</li>
<li>Recién con resultados hacia adelante se evaluaría comprar una evaluación. No compres nada antes.</li>
</ol>

<h2>9. Decisiones, limitaciones y pendientes</h2>
<ul>
<li><b>Decisión</b>: usar escenarios con estadísticas reales y declararlos como tales, en vez de inventar resultados.</li>
<li><b>Decisión</b>: no habilitar ninguna versión operativa (nada superó los criterios).</li>
<li><b>Limitación</b>: no quedan datos independientes; la reserva ya fue mirada. La prueba independiente es hacia adelante.</li>
<li><b>Limitación</b>: operaciones simuladas independientes entre sí; en mercados reales las pérdidas se agrupan (más riesgo de eliminación).</li>
<li><b>Limitación</b>: reglas de The5ers y FundedNext tomadas de reseñas; FTMO, de la página oficial. Verificar antes de comprar.</li>
<li><b>Pendiente (tu autorización)</b>: subir la rama y correr la validación real.</li>
<li><b>Pendiente (tu intervención)</b>: crear la prueba gratuita de FTMO si hay candidata; confirmar si cTrader Cloud corre en cuentas demo.</li>
<li><b>Pendiente (desarrollo)</b>: cBot en C# con el guardián de cumplimiento, sólo si hay candidata.</li>
</ul>
</main></body></html>`;
fs.writeFileSync(`${dir}/informe_fondeo.html`, html);
console.log('informe:', `${dir}/informe_fondeo.html`, Math.round(html.length / 1024) + ' KB');
