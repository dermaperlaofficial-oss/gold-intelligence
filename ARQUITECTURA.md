# Arquitectura — GOLD INTELLIGENCE v0.2

## Revisión de requisitos (hallazgos)
1. **Tamaño mínimo vs. riesgo**: 0,25% de USD 1.000 = USD 2,50. Con 1 oz mínimo, sólo caben stops de ~USD 2 (menos que el ruido de 5 minutos del oro). Resultado esperado con la configuración literal: el sistema casi nunca opera. Es una consecuencia correcta de las reglas, no un error.
2. **Costos frente a stops cortos**: spread ~0,30 + deslizamiento + comisión ≈ USD 0,70/oz por operación. En scalping eso es 10–30% del riesgo; por eso se rechazan operaciones con costos > 30% o beneficio/riesgo neto < 1,2.
3. **"IA" en v1**: la inteligencia es estadística y explicable (reglas fijas + validación fuera de muestra + detección de deterioro). Un modelo de lenguaje podría agregarse luego sólo para resumir noticias; nunca tendrá acceso a los límites de riesgo.
4. **Noticias y macro no tienen histórico gratuito**: en backtest no se aplican; en paper trading sí. Esto se informa en el panel.
5. **Horario**: se usa horario fijo de invierno (cierre 21:00 UTC). Con horario de verano de EE. UU. el mercado se desplaza 1 h (mejora pendiente).

## Componentes (Python estándar, un proceso, un archivo SQLite)
```
Twelve Data ─┐                         ┌─ RiskGuard (veto, límites inmutables)
FRED ────────┼─ data / fundamentals ─► engine ─► simulator (costos, stops, saldo) ─► SQLite
RSS/Calendar ┘        │                  │                                           │
                 calidad de datos    strategies (3)                          server ─► panel web (iPad)
                                     backtest / validación / deterioro
```
| Módulo | Función |
|---|---|
| `config.py` | Límites congelados con topes duros; costos; instrumento |
| `risk.py` | Única puerta de entrada a operaciones; tamaño por riesgo; límites diario/semanal; bloqueos por datos, noticias, anomalías, errores, estrategia no validada |
| `costs.py` | Spread (ampliado en rollover/noticias), comisión, deslizamiento, swap (triple miércoles) |
| `simulator.py` | Entrada a la apertura siguiente, stop prioritario, gaps, cierres por tiempo/fin de jornada/fin de semana |
| `timeframes.py` | M5→M15/H1/H4/D1 con índices de velas completas (sin mirar el futuro) |
| `strategies.py` | Scalping M5, Intradía M15, Swing H4 — reglas clásicas, parámetros fijos |
| `backtest.py` | Validación: 60/40 dentro/fuera de muestra + 4 tramos walk-forward; selección por límite inferior de expectativa; deterioro |
| `paper.py` | Bucle en vivo, cuenta principal + cuentas sombra (evidencia hacia adelante), tolerante a fallos |
| `fundamentals.py` | Sesgo macro (dólar, tasa real, 2 años, inflación implícita), titulares, calendario, ventana de noticias |
| `server.py` + `web/index.html` | API de sólo lectura + panel adaptable; única acción: detener entradas |

## Reglas de selección de estrategia
Una estrategia sólo se activa si, **fuera de muestra y neta de costos**: ≥30 operaciones, expectativa ≥ +0,05 R, factor de beneficio ≥ 1,15, drawdown ≤ 12 R, ≥60% de tramos walk-forward positivos y sin caída >50% respecto a dentro de muestra. Si ninguna cumple: **no se opera**. El bucle en vivo nunca cambia de estrategia por sí solo; sólo la suspende si detecta deterioro (requiere nueva validación con `backtest`).

## Servicios externos y costo
| Servicio | Uso | Costo |
|---|---|---|
| Twelve Data | Velas XAU/USD M5 y H1 | Gratis (8/min, 800/día; uso personal). Grow desde USD 29/mes |
| FRED | Macro | Gratis con clave |
| Google News / Fed RSS | Titulares | Gratis, sin clave |
| faireconomy.media | Calendario semanal | Gratis, **no oficial** (si falla, se bloquea corto plazo) |
| Alojamiento | PC encendida en casa o VPS pequeño | USD 0 – ~5/mes |

Alternativa para histórico más largo: exportar M5 desde la plataforma de un broker o de Dukascopy a CSV (`timestamp,open,high,low,close`).

## Próximas etapas sugeridas
1. Validar con 1–2 años de datos reales y decidir el tamaño mínimo.
2. Horario de verano, spread variable por volatilidad, histórico de calendario para backtest.
3. Notificaciones (Telegram/email) y resumen de noticias con LLM (sólo lectura).
4. Varias semanas de paper trading antes de considerar cualquier uso real (fuera del alcance de v1).

## Cambios v0.2
- `provenance.py`: origen obligatorio por vela (`src`, `fetched_at`); no se mezclan tipos; bases con propósito fijo (`real` / `demo`).
- Riesgo: base = min(capital, inicial); máx. 3 pérdidas seguidas y 4 operaciones por día; pausa diaria si una pérdida supera 110% de lo planificado; cortacircuitos al 5% de drawdown (rearme manual `reset-breaker`); spread > 2× bloquea; swap incluido en el riesgo.
- Costos con origen ESTIMADO/BROKER, configurables por `.env` y validados; multiplicador de noticias aplicado.
- Cuentas broker y fraccional separadas en backtest, paper trading y panel.
- Twelve Data: presupuesto de créditos por minuto y día, reintentos con espera sólo ante 429/red, registro de cada respuesta (sin clave, con SHA-256), paginación verificada, cero consultas con el mercado cerrado.
- Red: sólo GET/HTTPS a una lista cerrada de hosts de datos.
- `tools/diagnostico_twelvedata.py`: diagnóstico de solo lectura con doble autorización.

## Cifrado del panel y del estado (v0.3.2)

El repositorio de GitHub es público; todo lo que se publica (rama `estado`) va cifrado.

**Algoritmo:** AES-256-GCM (cifrado autenticado). **Clave:** PBKDF2-HMAC-SHA256(PANEL_KEY, sal, 600 000 iteraciones) → 32 bytes.

**Formato GI2**

| Bytes | Campo | Generación |
|---|---|---|
| 0–2 | `GI2` (formato y versión) | fijo |
| 3–18 | sal PBKDF2 (16 bytes) | `os.urandom`, nueva en cada cifrado |
| 19–30 | nonce AES-GCM (12 bytes) | `os.urandom`, nuevo en cada cifrado |
| 31–fin | texto cifrado + etiqueta GCM (16 bytes) | AES-256-GCM sobre el contenido comprimido con zlib |

* **Datos autenticados adicionales (AAD):** bytes 0–30. Alterar versión, sal o nonce invalida la etiqueta.
* **Unicidad del nonce:** sal y nonce aleatorios en cada cifrado; como la sal cambia, también cambia la clave, de modo que un mismo par clave/nonce no se repite en la práctica.
* **Verificación:** la etiqueta se comprueba antes de entregar cualquier dato (Python: `cryptography` `AESGCM.decrypt`; navegador: WebCrypto `AES-GCM`). Clave incorrecta, archivo alterado o truncado → rechazo sin datos.
* **Dónde vive PANEL_KEY:** sólo en los Secrets de GitHub (servidor) y en el navegador del usuario (localStorage). Nunca en el código ni en lo publicado.
* **Dependencia:** `cryptography==50.0.1` (fijada en `requirements-servidor.txt`), instalada sólo en GitHub Actions.

**Migración futura (p. ej. a un formato GI3)**
1. El lector acepta GI2 y GI3; los formatos desconocidos se siguen rechazando.
2. El escritor pasa a GI3.
3. El siguiente ciclo del bot reescribe el estado y el panel en GI3 (no hace falta intervención).
4. Confirmado que no quedan archivos GI2, se elimina el lector GI2.
Para cambiar PANEL_KEY: actualizar el secreto, ejecutar un ciclo que abra con la clave anterior y selle con la nueva (o empezar con estado nuevo), e ingresar la nueva clave en el panel.
El formato anterior GI1 (construcción propia con HMAC) se eliminó antes de publicar cualquier dato: no requiere migración.

## Demora de datos y ejecución (v0.3.3)

Diagnóstico real (09/12/2026, plan Basic): XAU/USD disponible ("Precious Metal"), velas de 1 y 5 min desde 2020,
precio con ≈5 min de demora. El bot en GitHub agrega otros 5–15 min. Por eso:

* **Ninguna orden simulada usa precios anteriores al momento en que el bot pudo actuar.** Una orden aprobada se
  ejecuta en la apertura de la primera vela que empieza en o después de `listo`:
  * paper trading: `listo` = hora real del ciclo (`ready_floor`);
  * backtest/validación: `listo` = cierre de la vela + `EXECUTION_LATENCY_SEC` (600 s por defecto, mínimo 300).
* Si al ejecutarse el precio ya no cumple las protecciones (p. ej. beneficio/riesgo < 1,2), la orden se rechaza.
* Si no aparece un precio válido poco después de `listo`, la orden vence.
* Las salidas que decide el bot (tiempo máximo, fin de jornada, fin de semana) siguen la misma regla; el cierre de
  jornada se decide 30 min antes para que la orden llegue a tiempo. Stop y objetivo se tratan como órdenes que
  esperan en el broker (se ejecutan en su nivel).
* El panel y el resumen horario muestran la antigüedad de los datos.

## Aprendizaje basado en evidencia (v0.4.0)

**Filtro de noticias (auditado 10/12/2026).** Antes: coincidencias por fragmentos ("war" ⊂ warn/award/software),
duplicados contados varias veces y bloqueo de TODAS las estrategias (incluidas las sombra) con 3 titulares/hora.
Ahora (`news.py`): palabras completas, relevancia para el oro por categorías, agrupación de duplicados
(Jaccard ≥ 0,5 en 12 h), y **los titulares nunca bloquean**. Bloquean sólo:
* calendario USD de alto impacto: Fed −30/+60 min (también swing); IPC/empleo/PCE/PIB/PPI −15/+30;
  otros −10/+20 (sólo corto plazo);
* shocks de precio: volatilidad M5 > 3× su media, vela > 4× ATR o salto > 3× ATR.
Las cuentas experimentales (sombra) no se bloquean por noticias, pero sí por calidad de datos.

**Seguimiento de rechazos (`experiments.py`).** Contabilidad separada que simula cada oportunidad rechazada por la
cuenta fraccional: entrada con el primer precio posterior a la decisión, mismos costos y salidas, R neto,
máximos a favor/en contra. No se simulan rechazos por datos/mercado (no podían ocurrir); un hueco de datos
interrumpe el experimento. Nunca toca las cuentas.

**Evaluación (`evaluation.py`).** Por regla, sobre "bloqueos únicos": media de R, IC95 por bootstrap por días
(2000, semilla fija), corrección de Holm, n mínimo 150. Veredictos: protege / posible exceso / sin evidencia.
Propuestas sólo para filtros, con confirmación en un período posterior, y **nunca se aplican automáticamente**.
Las reglas de riesgo jamás se proponen para relajar. Informe semanal por Telegram y pestaña "Aprendizaje".
Cada motivo de rechazo tiene un código (`RULES` en risk.py) con su categoría: riesgo, datos, filtro, validación.

## Noticias del oro desde el origen (v0.4.1)
Antes se buscaban titulares generales ("war", "sanctions"…) en Google News desde cualquier medio.
Ahora (`goldnews.py`) sólo se consultan: Reserva Federal (oficial, sólo política monetaria),
FXStreet e Investing.com materias primas (especializadas) y Google News con consultas específicas
sobre oro, Fed, rendimientos, dólar, bancos centrales/ETF y refugio, aceptando únicamente medios
financieros de una lista (se verifica el dominio real del medio). Se descartan entretenimiento,
videojuegos, deportes y notas sin canal hacia el precio del oro.
Cada noticia trae: relevancia, posible impacto (alcista/bajista/neutral/incierta), magnitud,
horizonte, confianza, tipo (comunicado oficial / noticia / movimiento ya ocurrido / opinión),
el HECHO con su grado de confirmación y la INTERPRETACIÓN automática, rotulada como posibilidad.
Las noticias sólo informan: no abren, cierran ni bloquean operaciones.

## Infraestructura en Google Apps Script (v0.4.2)
Ver `appsscript/LEEME.md`. El bot de GitHub queda como respaldo (sin cambios de código); su horario se pausa desde la
web de GitHub cuando Google completa el primer ciclo, para no duplicar avisos ni créditos.
Corrección v0.4.2 (ambas versiones): las huellas de noticias enviadas se guardan en orden y se conservan las 300 más
recientes (antes un `set` sin orden podía descartar huellas recientes y repetir una noticia).
