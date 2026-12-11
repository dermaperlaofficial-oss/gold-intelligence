# GOLD INTELLIGENCE en Google Apps Script

Infraestructura gratuita y sin tarjeta: el bot corre en Google con tu cuenta de Gmail.
**Sólo simulación**: no existe código para operar con dinero real ni para conectar brokers.

## Qué es
Una traducción fiel del bot en Python (v0.4.2) a JavaScript, verificada contra el original:

| Comparación con Python (mismos datos) | Resultado |
|---|---|
| Horario, costos, indicadores de 5 temporalidades, 241 señales, análisis técnico | idénticos |
| Motor: 7 cuentas, 112 operaciones, >3000 decisiones, 300 experimentos | idénticos |
| Estadística: generador aleatorio (2500 valores), bootstrap, Holm, propuestas, validación, métricas, deterioro | idénticos |
| 420 ciclos sin estrategia activa: 275 avisos de Telegram, 13 paneles, cuentas, aprendizaje | idénticos |
| 1500 ciclos con estrategia activa: 854 avisos, 44 paneles, operaciones, experimentos | idénticos |
| Adaptador de Google (emulado): 16 pruebas de ciclo, Drive, créditos, duplicados, fallos, seguridad | OK |

## Diseño
* `ciclo()` cada 5 min (1 por hora con el mercado cerrado). Bloqueo: nunca dos ciclos a la vez.
* Estado comprimido en **tu Google Drive** (≈115 KB). Permiso `drive.file`: el script sólo ve los archivos que él creó.
* Si un ciclo falla, el estado NO se guarda (se reintenta desde el último estado bueno) y te avisa por Telegram (1 vez por hora).
* `vigilar()` cada hora: recrea el disparador si desapareció y avisa si no hubo ciclos con el mercado abierto.
* Panel: aplicación web privada (sólo tu cuenta de Google la abre). Botón para detener nuevas entradas.
* Créditos de Twelve Data: ≈1 por ciclo (+1 por hora) ≈ 300/día de 800 gratis; tope configurable (790 máx.).
* Validación de estrategias: sólo con la propiedad `AUTORIZO_VALIDACION=AUTORIZO` (de un solo uso); descarga en tandas
  de 7 consultas por minuto y continúa sola.
* Operaciones simultáneas: el diseño guarda una lista de posiciones; el tope sigue en 1 (`HARD_CAPS`), y si algún día
  se sube, el riesgo abierto se descuenta del presupuesto diario y semanal.
* Red: sólo HTTPS y sólo hosts de datos (Twelve Data, FRED, Fed, Google News, FXStreet, Investing.com, calendario,
  Telegram y Google Drive).

## Archivos (carpeta `dist/`)
* `GoldIntelligence.gs` — todo el bot (un solo archivo para pegar).
* `Panel.html` — el panel.
* `appsscript.json` — permisos mínimos y panel privado.

## Diferencias con la versión de GitHub
* Telegram se envía por POST (Apps Script limita el largo de las direcciones).
* Twelve Data no se reintenta dentro del ciclo: si falla, el ciclo no abre operaciones y el siguiente reintenta.
* La huella del origen de las velas se calcula sobre la respuesta original de Twelve Data.
* El panel no necesita PANEL_KEY: lo protege tu cuenta de Google.

## Resultado de la investigación con datos reales (11/12/2026)

- 175.000 velas M5 reales (ene-2025 → dic-2026), 65 variantes, reserva de 182 días usada una sola vez.
- **Ninguna estrategia superó la validación rigurosa** → la cuenta principal no opera.
- Mejor candidata: RU30 (ruptura de 40 velas H1 a favor de D1, objetivo 2,5R): +0,35R en entrenamiento y +0,14R en reserva, pero sin significancia estadística.
- 6 candidatas corren como **cuentas sombra** (simulación, sin tocar la principal): RU30, RE18, RU28, RU29, RU34, swing.
- **Promoción en vivo**: una candidata pasa a la cuenta principal sólo si con datos NUEVOS logra ≥40 operaciones, ≥0,05R, PF ≥1,15, DD ≤12R y p corregido (Holm) <0,05. Mismas protecciones de riesgo (0,25 % por operación).
- Tamaño: con lote mínimo de 1 oz el 100 % de las señales se rechazan con riesgo 0,25 %; con 0,1 oz (por defecto, MIN_LOT=0.001) se ejecutan la mayoría.
- Simultáneas vs individual: repartir el riesgo entre 3 estrategias no mejoró de forma significativa; se mantiene 1 posición en la principal.
