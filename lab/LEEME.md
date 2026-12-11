# Laboratorio histórico de GOLD INTELLIGENCE

Backtesting de investigación, **separado del bot activo** (Google Apps Script). Simulación pura.

- `PROTOCOLO.md`: reglas fijadas antes de ver resultados, y cada cambio posterior con su motivo.
- `engine.mjs`: datos, temporalidades, indicadores causales, ejecución con spread por hora, deslizamiento, comisión,
  swap, demora del bot, protecciones del bot y tamaños ejecutables (1 oz, 0,1 oz, 0,01 oz; apalancamiento 1:20).
- `strategies.mjs`: 165 variantes en 15 familias.
- `stats.mjs`: métricas, bootstrap, Holm, PBO (CSCV), Sharpe deflactado, Monte Carlo por bloques.
- `run.mjs`: walk-forward, reserva, cartera, capital, metas en pesos, regímenes de mercado.
- `test.mjs`: causalidad (las señales no cambian si se borran los datos futuros), contabilidad de costos,
  protecciones y control con paseo aleatorio (nada debe validarse).

Cómo correrlo: GitHub → Actions → "Laboratorio histórico (simulación)" → Run workflow. Usa los datos reales ya
guardados y cifrados (0 créditos). El informe aparece en la rama `laboratorio` (`laboratorio.md`) y por Telegram.
