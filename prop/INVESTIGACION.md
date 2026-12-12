# Empresas de fondeo para XAU/USD automatizado (investigación del 11/12/2026)

Fuentes: páginas oficiales cuando pudieron leerse (FTMO), y en lo demás reseñas y comparadores con fecha. Todo lo
marcado "verificar" debe confirmarse en la página oficial antes de comprar. Ninguna cuenta se compró.

## Hallazgos que deciden todo

1. **Las cuentas de evaluación y fondeadas son simuladas.** La empresa paga recompensas; el dinero propio en riesgo
   es la tarifa. Por eso el riesgo del 0,25 % al 1 % por operación se vuelve ejecutable (con 100.000 nominales, el
   lote mínimo deja de ser un problema), cosa imposible con nuestro capital propio.
2. **Infraestructura**: el bot actual (Google Apps Script) no puede operar en estas plataformas y no debe conectarse
   a cuentas. La única vía sin computadora encendida es **cTrader Cloud**: cBots (C#) que corren gratis 24/7 en los
   servidores de cTrader y se inician desde cTrader Mobile. Por defecto permite 1 instancia en cuentas demo; una página
   de ayuda dice que sólo en cuentas reales: **verificar**. Escribir y compilar el cBot probablemente requiera cTrader
   Windows/Mac o cTrader Web una vez: **verificar**. MT4/MT5 exigen PC o VPS (pago): descartados.
3. **Prueba gratuita**: FTMO ofrece una cuenta de prueba gratuita de 14 días, repetible, con las mismas reglas (objetivo
   a la mitad), en MT4, MT5 y cTrader. Es la forma legítima y gratis de probar hacia adelante.
4. **Riesgo de contraparte alto en la industria**: entre 80 y 100 empresas cerraron en 2024; en 2026 cerraron o
   salieron del negocio FundingTicks (enero) y Seacrest (febrero), entre otras. True Forex Funds y The Funded Trader
   cerraron antes. Conviene empresas con muchos años y pagos verificables.

## Verificado en fuentes oficiales (11/12/2026)
- FTMO permite trading algorítmico y EAs si el trading es legítimo, replicable en cuentas reales y sin prácticas
  prohibidas; límites: 200 órdenes abiertas y 2.000 posiciones por día; tope de capital si la misma estrategia (EA de
  terceros) la usan otros. https://ftmo.com/en/faq/which-instruments-can-i-trade-and-what-strategies-am-i-allowed-to-use/
- cTrader Cloud: en cuentas demo, 1 instancia y máximo 7 días seguidos (se reinicia); en cuentas reales, hasta 10 y 24/7.
  https://help.ctrader.com/ctrader-algo/documentation/cloud-features/
- Crear y compilar cBots: sólo cTrader Windows o Mac; el iPad puede abrir un .algo ya compilado e iniciarlo en la nube.
  https://help.ctrader.com/ctrader-algo/faq/ · https://help.ctrader.com/ctrader-algo/web-algo/faq/
- FTMO en iPad: app "FTMO" (prueba gratuita y seguimiento) y "FTMO Platform cTrader" (diseñada para iPad).
  https://apps.apple.com/app/id1564950829 · https://apps.apple.com/cz/app/ftmo-platform-ctrader/id1530411160

## Comparativa (programas compatibles con cTrader)

| empresa / programa | objetivos | pérdida diaria | pérdida máxima | días mín. | tarifa 100k | reparto | EAs | notas |
|---|---|---|---|---|---|---|---|---|
| FTMO 2-Step | 10 % + 5 % | 5 % del inicial, desde el balance de las 00:00 CET, incluye flotante | 10 % estática | 4 por fase | €540 (reembolsable con el 1.er pago) | 80 % (hasta 90 %) | permitidos, sin HFT ni EAs compartidos | fondeada estándar: sin operar ±2 min de noticias fuertes ni fin de semana |
| FTMO 2-Step Swing | igual | igual | igual | igual | igual | igual | permitidos | permite fin de semana y noticias; apalancamiento 1:30 (verificar oferta para Argentina) |
| FTMO 1-Step | 10 % | 3 % | 10 % con arrastre al cierre del día | — | €499 (no reembolsable) | 90 % | permitidos | mejor día ≤ 50 % de la ganancia (no elimina, obliga a seguir) |
| The5ers High Stakes (Classic) | 8 % + 5 % | 5 % | 10 % estática | 3 días con ganancia por fase | USD 545 (verificar) | 80 % → 100 % | sólo propios, con stop en cada operación | prohíbe órdenes ±2 min de noticias en High Stakes; desde 2016 |
| FundedNext Stellar 2-Step | 8 % + 5 % | 5 % | 10 % estática | 5 | USD 549,99 | 80 % (+15 % de la evaluación) | complemento pago para EA en cuentas < USD 50.000 (MT4/MT5); verificar cTrader | desde 2022; fin de semana en fondeada: verificar |
| FundedNext Stellar 1-Step | 10 % | 3 % | 6 % | 2 | USD 798,99 (200k) | 80 % | ídem | muy poco margen |

Argentina: no figura entre los países restringidos de FTMO, FundedNext ni The5ers según las listas consultadas
(verificar al registrarse).

## Descartadas o en duda
- **Alpha Capital Group**: sólo EAs de gestión de riesgo, no automatización completa.
- **FXIFY**: aprobación previa de cada EA y MT4/MT5 (sin nube gratuita).
- **FundingPips**: exige probar la autoría del EA y reestructuró sus programas en 2026: verificar antes de considerar.
- **E8 Markets**, **Goat Funded Trader**, **FundingTraders**: reglas no verificadas en fuente oficial en esta sesión.
- Cualquier empresa sin historial de pagos de varios años o con cambios bruscos de reglas.

## Fuentes consultadas
- FTMO, objetivos: https://ftmo.com/en/trading-objectives
- FTMO, prueba gratuita: https://ftmo.com/en/ftmo-free-trial/
- FTMO, noticias (fondeada estándar ±2 min): https://ftmo.com/au/?p=267
- Precios FTMO (agosto 2026): https://proptradingvibes.com/blog/ftmo-account-sizes-pricing
- The5ers: https://newyorkcityservers.com/blog/the5ers-review · https://thepropfirmguide.com/the5ers/ · https://thetrustedprop.com/prop-firms/the-5ers
- FundedNext: https://newyorkcityservers.com/blog/fundednext-review · https://www.mql5.com/en/blogs/post/776725 · https://propfirmmatch.com/futures/prop-firms/fundednext
- cTrader Cloud: https://help.ctrader.com/ctrader-algo/documentation/cloud-features/ · https://ctrader.com/faq/platforms
- Cierres: https://www.financemagnates.com/forex/brokers/futures-prop-firm-fundedseat-closes-due-to-limitations-from-big-trading-platforms/ · https://propfirmmatch.com/blog/seacrest-markets-prop-trading-closed · https://www.financemagnates.com/forex/following-profit-cuts-and-trading-limits-prop-firm-fundingticks-begins-winding-down/amp
- Políticas de EAs: https://fundedtrading.com/prop-firms-for-expert-advisors-ea-trading/
