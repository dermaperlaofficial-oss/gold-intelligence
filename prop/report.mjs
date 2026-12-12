// Genera el informe de fondeo (HTML autocontenido, legible en iPad) a partir de los resultados guardados.
import fs from 'node:fs';
const dir = process.argv[2] || 'out-prop';
const S = JSON.parse(fs.readFileSync(`${dir}/fondeo_escenarios.json`, 'utf8'));
const A = JSON.parse(fs.readFileSync(`${dir}/fondeo_azar.json`, 'utf8'));
const RR = fs.existsSync(`${dir}/fondeo_real.json`) ? JSON.parse(fs.readFileSync(`${dir}/fondeo_real.json`, 'utf8')) : null;
const RS = fs.existsSync(`${dir}/fondeo_reserva.json`) ? JSON.parse(fs.readFileSync(`${dir}/fondeo_reserva.json`, 'utf8')) : null;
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

let real = '<p>No disponible.</p>';
if (RR) {
  real = `<div class="tw"><table><tr><th>programa</th><th>riesgo</th><th>variante elegida (sólo desarrollo)</th><th>aprueba en desarrollo</th><th>mejor de 20 al azar</th><th>p corregido</th><th>días hasta aprobar (desarrollo)</th><th>1.er retiro (días)</th><th>aprueba en la reserva</th></tr>`;
  for (const r of RR.results) real += `<tr><td>${r.program}</td><td>${n(r.risk_pct, 2)} %</td><td>${esc(r.variant)} ${esc(r.label)}</td><td>${p(r.dev_pass_rate)}</td><td>${p(r.null_mean)}</td><td>${n(r.p_holm, 2)}</td><td>${n(r.econ_dev.days_to_pass_median)}</td><td>${n(r.econ_dev.days_to_first_payout_median)}</td><td>${p(r.holdout_pass_rate)} de ${r.holdout_starts}</td></tr>`;
  real += '</table></div>';
  if (RS) {
    real += `<h3>Reserva: cuánto avanzó cada evaluación hasta el final de los datos</h3><div class="tw"><table><tr><th>programa</th><th>riesgo</th><th>evaluaciones</th><th>días disponibles (mediana)</th><th>resultado medio al final</th><th>con ganancia</th><th>peor</th></tr>`;
    for (const r of RS.results) { const h = r.holdout; if (!h || !h.length) continue; const rets = h.map(x => x.ret).sort((a, b) => a - b), av = h.map(x => x.availDays).sort((a, b) => a - b);
      real += `<tr><td>${r.program}</td><td>${n(r.risk_pct, 2)} %</td><td>${h.length}</td><td>${n(av[Math.floor(av.length / 2)])}</td><td>${n(rets.reduce((a, b) => a + b, 0) / rets.length * 100, 1)} %</td><td>${p(rets.filter(x => x > 0).length / rets.length)}</td><td>${n(rets[0] * 100, 1)} %</td></tr>`; }
    real += '</table></div>';
  }
}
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
<p class="lead">Corrí la validación con las velas reales y <b>ninguna estrategia quedó respaldada para fondeo</b>. No habilité operaciones
ni preparé una prueba gratuita con una estrategia sin evidencia. El laboratorio queda funcionando para repetir la prueba con datos nuevos.</p>

<div class="box bad"><b>Validación con velas reales (24 meses, 340 estrategias, 4 programas, 3 niveles de riesgo): ninguna candidata.</b>
Las mejores aprueban 70–97 % de las evaluaciones en el período de desarrollo, pero la mejor de 20 estrategias con dirección
al azar aprueba 24–68 % en el mismo período: la diferencia no es significativa (p corregido 0,16–1). En los últimos 6 meses
ninguna evaluación llegó al objetivo, y la estrategia más elegida (ruptura de 20 velas H1 con filtro de tendencia) terminó
perdiendo en promedio entre 2 % y 3,6 % de la cuenta, con sólo un tercio de las evaluaciones en ganancia.</div>

<h2>1. Conclusión</h2>
<ul>
<li><b>El fondeo sí resuelve el problema del capital</b>: con 100.000 nominales, arriesgar 0,5 % o 1 % por operación es ejecutable y el dinero propio en juego es sólo la tarifa (USD 500–650 por cuenta de 100k).</li>
<li><b>No resuelve la falta de ventaja comprobada.</b> Sin ventaja, casi siempre se pierde la tarifa (probabilidad de perder dinero entre 75 % y 100 %). En FundedNext 1-Step de 200k con 1 % de riesgo, el puro azar da un promedio positivo (+USD 529) con 75 % de probabilidad de perder: es una lotería, no una estrategia, y las empresas pueden considerarlo conducta prohibida.</li>
<li><b>Con las cifras reales más honestas</b> (últimos 6 meses, no validadas), una cuenta de 100k daría de −USD 600 a +USD 10.000 por año, con 45–99 % de probabilidad de perder dinero según el riesgo. Para ARS 333.333/día (≈ USD ${n(S.goals_usd_year[1])} por año) harían falta entre 8 y 36 cuentas de 100k en el escenario central, y ninguna cantidad alcanza en el escenario pesimista.</li>
<li><b>Con el escenario optimista</b> (la mejor familia elegida después de mirar: sesgo de selección) bastarían 3 cuentas de 100k, pero ese número no es evidencia.</li>
<li><b>Datos reales</b>: las estrategias de ruptura con filtro de tendencia aprueban 70–97 % de las evaluaciones en el desarrollo, pero elegir la mejor entre 20 estrategias con dirección al azar ya da 24–68 %. La diferencia no es significativa, y en los últimos 6 meses ninguna evaluación llegó al objetivo.</li>
<li><b>Advertencia clave del control al azar</b>: en un mercado sin ninguna ventaja, la mejor de 20 estrategias "aprueba" entre 33 % y 59 % de las evaluaciones en el backtest de desarrollo y 0 % en la reserva. Una tasa de aprobación así en un backtest no prueba nada.</li>
</ul>

<h2>2. Empresas (resumen; detalle en INVESTIGACION.md)</h2>
<div class="tw"><table><tr><th>programa</th><th>objetivos</th><th>pérdida diaria / máxima</th><th>tarifa 100k</th><th>reparto</th><th>bots</th></tr>
<tr><td>FTMO 2-Step</td><td>10 % + 5 %, 4 días por fase</td><td>5 % (flotante) / 10 % estática</td><td>€540, se devuelve con el 1.er pago</td><td>80–90 %</td><td>sí, sin HFT ni EAs compartidos</td></tr>
<tr><td>FTMO 1-Step</td><td>10 %, mejor día ≤ 50 %</td><td>3 % / 10 % con arrastre diario</td><td>€499, no se devuelve</td><td>90 %</td><td>sí</td></tr>
<tr><td>The5ers High Stakes</td><td>8 % + 5 %, 3 días con ganancia</td><td>5 % / 10 % estática</td><td>USD 545 (verificar)</td><td>80–100 %</td><td>sólo propios, con stop</td></tr>
<tr><td>FundedNext Stellar 2-Step</td><td>8 % + 5 %, 5 días</td><td>5 % / 10 % estática</td><td>USD 549,99</td><td>80 % (+15 %)</td><td>sí; complemento pago &lt; 50k</td></tr>
</table></div>
<p class="note"><b>Verificado en fuentes oficiales:</b> FTMO permite trading algorítmico y EAs si el trading es legítimo y replicable, con límites de actividad (2.000 posiciones por día, 200 órdenes abiertas) y un tope de capital si la misma estrategia la usan otros. Gold se opera como materia prima. cTrader Cloud corre cBots gratis 24/7 y se inician desde la app de iPad, pero en cuentas demo admite 1 instancia que se detiene a los 7 días (hay que reiniciarla). <b>Crear y compilar un cBot sólo se puede en cTrader para Windows o Mac</b>; desde el iPad se puede abrir un archivo .algo ya compilado. La prueba gratuita de FTMO dura 14 días, se repite sin límite, funciona en cTrader y se gestiona desde la app de FTMO y la app FTMO Platform cTrader para iPad. Riesgo de la industria: decenas de cierres por año.</p>

<h2>3. Laboratorio de fondeo</h2>
<ul>
<li>Reglas de 6 programas: pérdida diaria sobre la equity flotante desde las 00:00 CET, pérdida máxima estática o con arrastre de fin de día, días mínimos, días con ganancia, consistencia del 1-Step, noticias (empleo de EE. UU. y FOMC) y fin de semana en cuentas fondeadas, comisiones, apalancamiento, retiros cada 14 días y devolución de la tarifa.</li>
<li>Guardián de cumplimiento: dimensiona cada operación para que el stop (más costos y deslizamiento) no pueda violar los límites; tope diario propio; menos riesgo cuando la cuenta pierde; sin martingala.</li>
<li>Dos simuladores: vela a vela con las operaciones reales del laboratorio (evaluaciones iniciadas cada 7 días) y ciclo completo de un año (compra, fases, fondeo, retiros, eliminación y recompra) con 2.000 caminos por combinación.</li>
<li>340 estrategias adaptativas (familias del laboratorio × filtros de tendencia, lateralidad y volatilidad), nulo por permutación que repite la selección y corrección de Holm.</li>
<li>Pruebas automáticas: 16 de reglas y simulación (incluida una operación que termina ganando pero viola la pérdida diaria por el flotante), más las del laboratorio.</li>
</ul>

<h2>4. Validación con velas reales</h2>
<p class="note">Evaluaciones de 100.000 iniciadas cada 7 días, vela a vela. Nulo: la mejor de las 20 preseleccionadas con dirección al azar (300 permutaciones). Holm sobre 12 combinaciones. La reserva ya había sido mirada: no es independiente.</p>
${real}
<h2>4b. Control: el mismo procedimiento sobre un mercado al azar</h2>
<p class="note">Mismo procedimiento que se usará con datos reales, aplicado a un paseo aleatorio (no existe ninguna ventaja).</p>
${azar}

<h2>5. Análisis económico (escenarios, no validado)</h2>
<p class="note">1 año, 2.000 caminos por fila. Incluye tarifas, recompras al fallar (hasta 20), devoluciones, retiros con el reparto, pérdidas extra por huecos (1 % de las operaciones) y la incertidumbre estadística de cada expectativa. No incluye impuestos ni costos de transferencia.</p>
${econ}
<h3>Metas: ARS 100.000 y 333.333 por día (≈ USD ${n(S.goals_usd_year[0])} y ${n(S.goals_usd_year[1])} por año)</h3>
${goals}
<p class="note">Las cuentas se suponen independientes, pero con la misma estrategia ganarían y perderían juntas. Las empresas limitan el capital total por persona (verificar). El capital nominal no es capital propio: lo que se arriesga es la suma de tarifas.</p>

<h2>6. Viabilidad</h2>
<div class="box">Hoy <b>no es viable</b>: no hay una estrategia que supere las evaluaciones mejor que el azar con datos reales, y ARS 333.333/día no está sustentado. Es <b>técnicamente posible</b> automatizarlo (cTrader Cloud desde el iPad, una vez compilado el cBot en una Mac o PC) y la prueba gratuita de FTMO permite probar hacia adelante sin pagar. Sólo tendría sentido económico con una ventaja real de al menos ~0,1 R por operación, comprobada con datos nuevos.</div>

<h2>7. Archivos</h2>
<ul><li><code>prop/</code>: firms.mjs (reglas), rules.mjs (cuenta y guardián), m5sim.mjs (vela a vela), sim.mjs (ciclo completo), adaptive.mjs (estrategias adaptativas), run_real.mjs (validación con datos reales), run_scen.mjs (economía), test.mjs, report.mjs.</li>
<li>PROTOCOLO_FONDEO.md (criterios fijados antes de ver datos reales), INVESTIGACION.md (empresas y fuentes), workflow/fondeo.yml (listo para instalar).</li>
<li>Todo está en la rama local <code>fondeo</code>: nada se subió a GitHub y la rama main no se tocó.</li></ul>

<h2>8. Cómo seguir desde el iPad</h2>
<ol>
<li>No compres ninguna evaluación: hoy no hay evidencia que lo justifique.</li>
<li>Los resultados completos están en GitHub, rama <code>fondeo-resultados</code> (archivo <code>fondeo_real.md</code>), y el código en la rama <code>fondeo</code>.</li>
<li>Para repetir la validación con datos nuevos: GitHub → Actions → "Laboratorio de fondeo (simulación)" → Run workflow, eligiendo la rama <code>fondeo</code>.</li>
<li>Si querés conocer la plataforma igual, podés crear una prueba gratuita de FTMO desde la app FTMO del iPad y entrar con la app FTMO Platform cTrader. No hace falta ningún bot para eso.</li>
<li>Si algún día una estrategia queda respaldada, el cBot se compila una vez en una Mac o PC y después se maneja todo desde el iPad.</li>
</ol>

<h2>9. Decisiones, limitaciones y pendientes</h2>
<ul>
<li><b>Decisión</b>: usar escenarios con estadísticas reales y declararlos como tales, en vez de inventar resultados.</li>
<li><b>Decisión</b>: no habilitar ninguna versión operativa (nada superó los criterios).</li>
<li><b>Limitación</b>: no quedan datos independientes; la reserva ya fue mirada. La prueba independiente es hacia adelante.</li>
<li><b>Limitación</b>: operaciones simuladas independientes entre sí; en mercados reales las pérdidas se agrupan (más riesgo de eliminación).</li>
<li><b>Limitación</b>: reglas de The5ers y FundedNext tomadas de reseñas; FTMO, de la página oficial. Verificar antes de comprar.</li>
<li><b>Hecho</b>: rama <code>fondeo</code> subida y validación real ejecutada (0 créditos; main y el bot activo sin cambios).</li>
<li><b>Limitación</b>: en la reserva, cada evaluación tuvo entre 20 y 180 días; las estrategias lentas necesitan ~110–130 días para aprobar, aun así, la estrategia más elegida terminó perdiendo en promedio y sólo un tercio de las evaluaciones quedó en ganancia.</li>
<li><b>Bloqueo técnico para automatizar desde el iPad</b>: compilar el cBot requiere cTrader en Windows o Mac (una vez).</li>
<li><b>Pendiente</b>: repetir con más datos (sin créditos, sólo cuando se acumulen meses nuevos en el bot activo) o con autorización para comprar historia más larga de Twelve Data.</li>
</ul>
</main></body></html>`;
fs.writeFileSync(`${dir}/informe_fondeo.html`, html);
console.log('informe:', `${dir}/informe_fondeo.html`, Math.round(html.length / 1024) + ' KB');
