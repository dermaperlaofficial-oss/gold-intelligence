# Protocolo de validación para fondeo (registrado el 11/12/2026, antes de correr con datos reales)

## Datos y separación
- Velas M5 reales de XAU/USD (Twelve Data, 2025-01-22 → 2026-12-11), ya guardadas y cifradas. 0 créditos.
- Desarrollo: hasta 2026-06-12. Reserva: 2026-06-12 → 2026-12-11.
- **Limitación declarada**: la reserva ya fue mirada en estudios anteriores (investigación y laboratorio). No es una
  prueba independiente. No hay más datos independientes disponibles sin gastar créditos. La única prueba independiente
  posible es hacia adelante: la cuenta de prueba gratuita de FTMO (Free Trial, 14 días, repetible) o cuentas sombra.

## Qué se prueba
- 340 variantes: las familias del laboratorio con filtros de régimen (tendencia, lateral, volatilidad media).
- Preselección SÓLO con el desarrollo: las 20 con mejor cota inferior de la expectativa (≥ 30 operaciones).
- Programas: FTMO 2-Step, FTMO 1-Step, The5ers High Stakes, FundedNext Stellar 2-Step, cuenta de 100.000.
- Riesgo por operación: 0,25 %, 0,5 % y 1 % del capital nominal, siempre a través del guardián de cumplimiento
  (nunca arriesga más que el margen hasta los límites; tope diario propio al 50 % del límite; reduce el riesgo cuando
  la cuenta pierde; abandona si no queda margen). Sin martingala ni promediar pérdidas.
- Evaluaciones iniciadas cada 7 días, vela a vela, con pérdida flotante, día de la empresa (00:00 CET), noticias y fin
  de semana según cada programa, costos, spread y demora del laboratorio.

## Control de azar y de selección
- Nulo por permutación que repite la selección: a cada variante preseleccionada se le asigna dirección al azar
  (mismas entradas, salidas y costos) y se toma la mejor tasa de aprobación. 300 permutaciones.
- Corrección de Holm sobre las 12 combinaciones programa × riesgo.

## Criterio (fijo)
- Una combinación es **candidata para prueba hacia adelante** si: p corregido por Holm < 0,05 contra el nulo, y tasa de
  aprobación en la reserva ≥ media del nulo + 15 puntos.
- Nada se habilita para operar sólo por el backtest. Una candidata pasa a "validada" únicamente después de superar
  pruebas hacia adelante con datos nuevos (por ejemplo, Free Trial de FTMO), registradas sin elegir resultados.

## Cambios posteriores
(ninguno)
