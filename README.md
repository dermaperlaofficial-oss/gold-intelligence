# GOLD INTELLIGENCE — v0.2 (sólo simulación)

Sistema de análisis y simulación automática de XAU/USD. **No se conecta a ningún broker ni ejecuta operaciones reales.** No guarda credenciales de broker (el cargador de `.env` las rechaza).

## Requisitos
- Python 3.10+ (sólo biblioteca estándar: **cero dependencias**). `pytest` es opcional.
- Para datos reales: clave gratuita de [Twelve Data](https://twelvedata.com) (precios) y, opcional, de [FRED](https://fred.stlouisfed.org/docs/api/api_key.html) (dólar y tasas).

## Puesta en marcha
```bash
cp .env.example .env              # completa TWELVEDATA_API_KEY (y FRED_API_KEY si quieres)
python -m goldintel demo --serve  # 1) prueba con datos sintéticos, sin claves
python -m goldintel download --months 12          # 2) descarga M5 reales a data/xauusd_m5.csv
python -m goldintel backtest --csv data/xauusd_m5.csv   # 3) valida estrategias y guarda la elegida
python -m goldintel paper         # 4) paper trading en vivo + panel web
```
Desde el iPad: abre `http://IP-DEL-EQUIPO:8000/?token=TU_TOKEN` (misma red Wi-Fi, o un servidor pequeño). En Safari, "Compartir → Agregar a pantalla de inicio" lo deja como una app.

Otros comandos: `serve` (sólo panel), `kill` (detiene nuevas entradas), `resume` (las reanuda; sólo por línea de comandos), `status`.

## Diagnóstico de Twelve Data (solo lectura)
```bash
python tools/diagnostico_twelvedata.py        # muestra el plan; no consulta nada (0 créditos)
python tools/diagnostico_twelvedata.py --ejecutar --autorizo-consumo-de-creditos   # ≈11 créditos, pide escribir AUTORIZO
```
Verifica si el plan gratuito entrega XAU/USD en 1 y 5 minutos (recientes y de hace 30 días / 1 año), el precio actual y su demora, la clasificación del producto y los créditos realmente consumidos. No guarda velas ni la clave.

## Origen de los datos
Cada vela lleva `src` (`real|twelvedata|…sha256`, `external|csv|sha256…`, `synthetic|generador|seed=N`) y `fetched_at`. Cada operación registra el origen de sus velas de entrada y salida, el origen de los costos y la cuenta. Los datos sintéticos están fechados en 2099, sólo viven en `data/demo.db` y el paper trading y la base real los rechazan.

## Dos cuentas separadas
- **Compatible con broker**: lote mínimo `MIN_LOT` (0,001–1; por defecto 0,01 = 1 oz).
- **Fraccional (teórica)**: 0,001 oz; mismas reglas, no ejecutable en un broker.

## Costos
Por defecto son **ESTIMADOS** y así se muestran en todo el panel. Para usar los de un broker: `COST_ORIGIN=BROKER`, todos los `COST_*` y `COST_REFERENCE`.

## Pruebas
```bash
python -m unittest discover -s tests -t .     # o: python -m pytest -q
```
102 pruebas: límites inmutables y endurecidos, tamaño de posición, límites diario/semanal, rachas, cortacircuitos, spread, swap en el riesgo, costos configurables, modos broker/fraccional, origen obligatorio de datos, aislamiento de sintéticos, créditos y reintentos de Twelve Data, red sólo a hosts de datos, ausencia de código de órdenes, diagnóstico sin red ni fugas de la clave.

## Decisión importante que debes tomar: tamaño mínimo
Con USD 1.000 y 0,25% de riesgo se arriesgan **USD 2,50** por operación. El lote mínimo habitual de XAU/USD es 0,01 = **1 oz**; un stop de apenas USD 3 de distancia ya excede ese riesgo. Con `MIN_LOT=0.01` el sistema rechazará casi todo (correctamente). Opciones: broker/cuenta que permita 0,001 lotes (`MIN_LOT=0.001`), simular más capital (`INITIAL_CAPITAL`), o aceptar que el sistema casi no opere. **No** se recomienda subir el riesgo.

Ver `ARQUITECTURA.md` para el diseño completo y limitaciones.
