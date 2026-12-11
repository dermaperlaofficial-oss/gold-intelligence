# Laboratorio GOLD INTELLIGENCE: protocolo registrado ANTES de ver resultados

Registrado el 11/12/2026, antes de correr el laboratorio sobre datos reales. Si algo de este documento cambia después
de ver resultados, el cambio se anota abajo con su fecha y su motivo.

## Qué es y qué no es
- Laboratorio **histórico** separado del bot activo (Google Apps Script). No modifica el bot ni sus protecciones.
- Simulación pura: sin brókers, sin dinero real, sin claves en el código ni en los informes.
- Los resultados se publican separados: **histórico** (este laboratorio), **experimental** (cuentas sombra en vivo)
  y **cuenta principal** (en vivo). Nunca se suman entre sí.

## Datos
- XAU/USD M5 real de Twelve Data ya descargado y guardado cifrado (rama `datos`): 2025-01-22 → 2026-12-11.
  Reutilizarlo cuesta 0 créditos.
- Fuentes de 5+ años evaluadas y **descartadas por sus condiciones**: Dukascopy (prohíbe acceso automático y bases de
  datos sin permiso escrito), HistData (sin API oficial: las herramientas simulan la página web), conjuntos de Kaggle o
  Hugging Face (sin licencia ni origen declarado). Twelve Data permitiría ~5 años de M5 (~75 créditos) o M1 desde
  feb-2020: queda como opción que requiere autorización explícita.
- Limpieza: se descartan velas con máximo < mínimo o saltos > 5 % entre cierres consecutivos (se informa cuántas).
- No hay datos de compra/venta ni de 1 minuto: las estrategias por debajo de M5 (microoperaciones de segundos) **no se
  pueden evaluar con honestidad** y no se evalúan. Las de M5 sí, con costos conservadores.

## Ejecución simulada (perfil "bot actual")
- Señal al cierre de vela; entrada a la apertura de la **segunda** vela M5 siguiente (≈5–10 min de demora, como el
  ciclo de 5 minutos). Estrés: una vela más de demora.
- Spread modelado según precio y hora (UTC): base max(0,20; 0,008 % del precio); ×4 de 21 a 23 h (cambio de día),
  ×2 a las 23 h, ×1,5 de 0 a 2 h, ×3 los viernes desde las 20 h.
- Deslizamiento: entrada 0,25×spread+0,05; salida por stop 0,5×spread+0,10 (o la apertura si el precio saltó el stop);
  salida por tiempo/señal 0,25×spread+0,05; objetivo sin deslizamiento.
- Comisión: USD 7 por lote estándar (100 oz) ida y vuelta = 0,07 por oz.
- Swap por cada cambio de día (22 h UTC) con la posición abierta: compra 6,5 % anual del precio; venta 1,5 % anual;
  triple el miércoles. Ambas direcciones PAGAN (supuesto conservador).
- Si en una misma vela se tocan el stop y el objetivo, se asume el stop (peor caso).
- Una posición por estrategia. Sin martingala, sin promediar pérdidas, sin aumentar tamaño tras perder.
- Estrés de costos: spread, deslizamiento, comisión y swap ×1,5.

## Tamaños ejecutables
- Riesgo de la cuenta principal: 0,25 % del capital por operación (no se cambia). Se informan 0,5 % y 1 % sólo como
  investigación, marcados "más riesgo".
- Tamaño = riesgo / distancia al stop, redondeado HACIA ABAJO al paso del lote. Si el mínimo arriesga más que el
  presupuesto, la operación se rechaza.
- Tipos de cuenta: estándar (mínimo y paso 1 oz = lote 0,01), micro (0,1 oz), cent/fraccional (0,01 oz).
- Apalancamiento máximo 1:20 y margen usado ≤ 50 % del capital; si no alcanza, se reduce el tamaño o se rechaza.
- Capitales: USD 100, 500, 1.000, 5.000 y 10.000.

## Estrategias (≈170 variantes en 15 familias, fijadas antes de correr)
Ruptura de N velas (RU), retroceso a EMA20 (RE), rango asiático (RA), reversión RSI2 (RM), ruptura del rango de
apertura de Londres/Nueva York (ORB), Bollinger contra extremos (BB), momentum intradía (MOM), estacionalidad por
sesión (SEAS), momentum de serie temporal diario (TS), cruce de medias diario (MA), canal de Donchian diario (DC),
ruptura por volatilidad tipo Williams (VB), compresión NR7 (NR), microimpulso M5 (SC) y hueco del domingo (GAP).
Las combinaciones (cartera) sólo se arman con familias que pasen el walk-forward, con el riesgo repartido.

## Separación temporal
- Desarrollo: 2025-01-22 → 2026-06-12. Dentro: walk-forward con 8 meses de entrenamiento y 2 de prueba, avanzando de
  a 2 meses. En cada tramo se elige la variante de cada familia con mejor cota inferior (90 %) de la expectativa en
  entrenamiento (mínimo 30 operaciones; 12 para familias diarias). El resultado de la familia es la concatenación de
  sus tramos de prueba (siempre fuera de muestra).
- Reserva: 2026-06-12 → 2026-12-11. **Advertencia**: ya se usó una vez en la investigación anterior para 5 variantes
  de las familias RU/RE/swing. Para las familias nuevas es la primera vez. La prueba definitiva de cualquier candidata
  es el funcionamiento en vivo (cuentas sombra), que nadie vio todavía.

## Criterios (fijos)
- Walk-forward de la familia: ≥ 30 operaciones fuera de muestra (≥ 12 diarias), expectativa ≥ 0,05 R, PF ≥ 1,10,
  ≥ 60 % de los tramos con operaciones positivos. Pasan a la reserva hasta 5 familias, ordenadas por cota inferior.
- Reserva (variante congelada elegida con todo el desarrollo): ≥ 25 operaciones, expectativa ≥ 0,05 R, PF ≥ 1,15,
  p corregido por Holm < 0,05 entre las candidatas, positiva con costos ×1,5 y con una vela más de demora, y Sharpe
  deflactado (por la cantidad total de variantes probadas) ≥ 0,95.
- Probabilidad de sobreajuste del conjunto (PBO, CSCV con 10 bloques) informada; si supera 0,5 se advierte.

## Capital y metas
- Metas: ARS 100.000 y ARS 333.333 por día calendario promedio, convertidas con el dólar mayorista de referencia
  (ARS 1.621 por USD, 4/12/2026).
- Capital necesario = meta diaria / rendimiento diario medio. Se informa con la estimación central y con la cota
  inferior al 90 %; si la cota inferior es ≤ 0, la meta se declara **no sustentada por la evidencia**.
- Monte Carlo: remuestreo por bloques (bloque medio 5 días) de los resultados diarios fuera de muestra, 5.000 años
  simulados de 252 días: probabilidad de año negativo, de caída > 20 %, de ruina (capital < 50 %) y de alcanzar la meta.
- Nada se fuerza para llegar a la meta. Si la evidencia no la alcanza, se informa así.

## Cambios posteriores al registro
- 11/12/2026, ANTES de correr sobre datos reales (sólo con datos sintéticos de prueba): la varianza de los Sharpe que usa el
  Sharpe deflactado se estima de forma robusta (1,4826 × desviación absoluta mediana) en lugar de la desviación estándar.
  Motivo: en la prueba de potencia, las variantes de microoperaciones con pérdidas enormes inflaban la varianza y el
  Sharpe deflactado rechazaba incluso ventajas verdaderas. No cambia ningún otro criterio.
- 11/12/2026, DESPUÉS de una primera corrida sobre datos reales: **corrección del modelo de ejecución**. El laboratorio no
  aplicaba los filtros de protección del bot activo (spread ≤ 2× el normal, costos ≤ 30 % de la pérdida máxima,
  beneficio/riesgo neto ≥ 1,2). Se detectó al ver resultados en R imposibles (entradas con el stop casi pegado por la
  demora). El bot real nunca tomaría esas operaciones, así que se agregan. Consecuencia honesta: el período de reserva
  ya fue visto una vez más; ningún resultado de este laboratorio basta por sí solo para operar: la prueba decisiva es
  el funcionamiento en vivo (cuentas sombra). La primera corrida queda publicada en el historial de la rama.
- 11/12/2026, misma revisión: las estrategias diarias decidían en el cambio de día (22 h UTC), justo cuando el spread es
  4 veces mayor, y la protección de spread del bot las rechazaba siempre. Ahora deciden a las 23:30 UTC con el día ya
  cerrado (sin información futura). Es una corrección de horario de ejecución, no de parámetros.
