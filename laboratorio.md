# Laboratorio GOLD INTELLIGENCE: resultados HISTÓRICOS

Generado: 2026-12-11T21:58:12.112Z. Simulación con datos pasados: no son resultados en vivo ni promesas.

Datos: 175000 velas M5 reales, 2025-01-22 01:40 → 2026-12-11 17:30 (descartadas: 0 inválidas, 0 saltos). Desarrollo 363 días hábiles; reserva desde 2026-06-12 00:00 (131 días).
Variantes probadas: 165. Probabilidad de sobreajuste del conjunto (PBO): 0,13.

## Walk-forward por familia (siempre fuera de muestra)

| familia | ops | por día | exp R | cota 90 % | PF | DD R | tramos + | pasa |
|---|--:|--:|--:|--:|--:|--:|--:|:-:|
| Ruptura de N velas | 80 | 0,42 | 0,561 | 0,217 | 2,00 | 6,1 | 100,0 % | sí |
| Momentum diario (serie temporal) | 19 | 0,10 | 0,139 | -0,075 | 2,59 | 0,9 | 80,0 % | sí |
| Estacionalidad por sesión | 195 | 1,02 | 0,026 | -0,081 | 1,08 | 13,1 | 60,0 % | no |
| Rango de apertura Londres/NY | 95 | 0,50 | 0,164 | -0,107 | 1,26 | 12,6 | 60,0 % | sí |
| Compresión NR7 | 123 | 0,64 | 0,093 | -0,110 | 1,16 | 12,8 | 100,0 % | sí |
| Momentum intradía | 125 | 0,65 | 0,015 | -0,111 | 1,04 | 11,7 | 80,0 % | no |
| Rango asiático | 146 | 0,76 | -0,005 | -0,123 | 0,98 | 15,3 | 60,0 % | no |
| Ruptura por volatilidad (Williams) | 88 | 0,46 | 0,275 | -0,158 | 1,78 | 7,3 | 60,0 % | sí |
| Bollinger contra extremos | 519 | 2,72 | -0,064 | -0,180 | 0,91 | 35,6 | 0,0 % | no |
| Reversión RSI2 | 58 | 0,30 | 0,084 | -0,191 | 1,15 | 13,9 | 40,0 % | no |
| Retroceso a EMA20 | 268 | 1,40 | -0,077 | -0,224 | 0,88 | 40,1 | 40,0 % | no |
| Microoperaciones M5 | 77 | 0,40 | -0,255 | -0,525 | 0,68 | 26,1 | 60,0 % | no |
| Cruce de medias diario | 0 | 0,00 | 0,000 | — | 0,00 | 0,0 | 0,0 % | no |
| Canal de Donchian diario | 0 | 0,00 | 0,000 | — | 0,00 | 0,0 | 0,0 % | no |
| Hueco del domingo | 0 | 0,00 | 0,000 | — | 0,00 | 0,0 | 0,0 % | no |

## Reserva (variante congelada)

| variante | ops | exp R | PF | DD R | p Holm | estrés exp R | Sharpe deflactado | resultado |
|---|--:|--:|--:|--:|--:|--:|--:|---|
| RU24 Ruptura 40 velas H4 a favor de D1 · 2.5R | 22 | 0,158 | 1,24 | 4,1 | 1,000 | 0,089 | 0,03 | no: pocas operaciones (22 < 25); no significativa tras Holm (p=1); Sharpe deflactado 0.0259 < 0,95 |
| TS02 Momentum 20 días · stop 5 ATR | 17 | 0,027 | 1,27 | 0,8 | 1,000 | 0,019 | 0,02 | no: pocas operaciones (17 < 25); expectativa 0.0274 R < 0,05; no significativa tras Holm (p=1); Sharpe deflactado 0.0167 < 0,95 |
| ORB03 Apertura Londres 15 min · 2R · stop opuesto | 103 | 0,016 | 1,02 | 14,5 | 1,000 | 0,084 | 0,01 | no: expectativa 0.0156 R < 0,05; PF 1.023 < 1,15; no significativa tras Holm (p=1); Sharpe deflactado 0.0132 < 0,95 |
| NR04 NR7 H4 · 2.5R | 53 | -0,142 | 0,78 | 13,1 | 1,000 | -0,124 | 0,00 | no: expectativa -0.1416 R < 0,05; PF 0.7756 < 1,15; no significativa tras Holm (p=1); pierde con costos ×1,5 y más demora (-0.1235 R); Sharpe deflactado 0.0048 < 0,95 |
| VB03 Williams k=0.5 | 82 | 0,119 | 1,30 | 5,9 | 0,909 | 0,105 | 0,13 | no: no significativa tras Holm (p=0.9085); Sharpe deflactado 0.1308 < 0,95 |

Cartera (RU24, TS02, ORB03, NR04, VB03, riesgo repartido) en reserva: 277 ops, 0,006 R por operación, PF 1,05.

**Validadas: ninguna.**

## Frecuencia y costos (desarrollo, promedio de todas las variantes)

| familia | temporalidad | ops/día por variante | R bruto | R neto (bot) | R neto (ejecución inmediata) | señales | rechazadas por protecciones (spread / costos / beneficio-riesgo) |
|---|---|--:|--:|--:|--:|--:|---|
| Bollinger contra extremos | M5 | 2,49 | 0,193 | -0,139 | -0,151 | 82360 | 4942 / 9000 / 22795 |
| Retroceso a EMA20 | H1 | 1,27 | 0,093 | -0,058 | -0,025 | 50925 | 161 / 22834 / 3415 |
| Ruptura de N velas | H1 | 1,19 | 0,114 | 0,033 | 0,023 | 37572 | 1322 / 690 / 4748 |
| Estacionalidad por sesión | M5 | 0,98 | 0,041 | 0,009 | 0,007 | 2703 | 168 / 16 / 0 |
| Compresión NR7 | H1 | 0,96 | 0,022 | -0,092 | -0,099 | 3922 | 340 / 124 / 461 |
| Momentum intradía | M5 | 0,87 | 0,029 | -0,008 | 0,002 | 3678 | 0 / 30 / 0 |
| Reversión RSI2 | M15 | 0,69 | 0,043 | -0,105 | -0,236 | 75660 | 5459 / 6545 / 41966 |
| Rango de apertura Londres/NY | M5 | 0,61 | 0,099 | -0,038 | -0,006 | 16620 | 0 / 512 / 4860 |
| Ruptura por volatilidad (Williams) | M5 | 0,48 | 0,810 | 0,071 | 0,183 | 2247 | 569 / 141 / 0 |
| Rango asiático | M15 | 0,43 | 0,027 | -0,030 | -0,083 | 4098 | 0 / 45 / 1570 |
| Microoperaciones M5 | M5 | 0,16 | -0,163 | -0,248 | -0,183 | 7883 | 0 / 1524 / 2186 |
| Momentum diario (serie temporal) | D1 | 0,05 | 0,331 | 0,274 | 0,268 | 4280 | 46 / 0 / 0 |
| Canal de Donchian diario | D1 | 0,02 | 1,908 | 1,697 | 1,661 | 256 | 7 / 0 / 0 |
| Cruce de medias diario | D1 | 0,02 | 2,079 | 1,700 | 1,699 | 1591 | 1 / 0 / 0 |
| Hueco del domingo | D1 | 0,00 | 0,241 | 1,395 | 0,000 | 9 | 3 / 0 / 3 |

## Capital y metas

Metas: ARS 100.000/día ≈ USD 61,69 y ARS 333.333/día ≈ USD 205,63 (ARS 1621 por USD, dólar mayorista 4/12/2026).

### Ruptura de N velas (NO VALIDADA)

Evidencia fuera de muestra: 102 operaciones desde 2025-09-22.

| riesgo | rend. diario medio | cota inferior 90 % | capital para ARS 100.000/día | capital para ARS 333.333/día |
|--:|--:|--:|--:|--:|
| 0,25 % | 0,0269 % | 0,0154 % | USD 229.037 (conservador: USD 400.247) | USD 763.457 (conservador: USD 1.334.156) |
| 0,50 % (más riesgo) | 0,0538 % | 0,0307 % | USD 114.663 (conservador: USD 200.684) | USD 382.209 (conservador: USD 668.946) |
| 1,00 % (más riesgo) | 0,1073 % | 0,0612 % | USD 57.478 (conservador: USD 100.771) | USD 191.594 (conservador: USD 335.902) |

| cuenta | capital USD | riesgo | ejecutadas | rechazadas | resultado | caída máx. | USD/día | ARS/día | P(año negativo) | P(caída > 20 %) | P(ruina) |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| estándar (1 oz) | 100 | 0,25 % | 0 | 102 | 0,0 % | 0,0 % | 0,00 | 0 | 0,0 % | 0,0 % | 0,0 % |
| estándar (1 oz) | 500 | 0,25 % | 0 | 102 | 0,0 % | 0,0 % | 0,00 | 0 | 0,0 % | 0,0 % | 0,0 % |
| estándar (1 oz) | 1.000 | 0,25 % | 0 | 102 | 0,0 % | 0,0 % | 0,00 | 0 | 0,0 % | 0,0 % | 0,0 % |
| estándar (1 oz) | 1.000 | 0,50 % | 0 | 102 | 0,0 % | 0,0 % | 0,00 | 0 | 0,0 % | 0,0 % | 0,0 % |
| estándar (1 oz) | 1.000 | 1,00 % | 2 | 100 | 7,1 % | 0,0 % | 0,16 | 258 | 0,0 % | 0,0 % | 0,0 % |
| estándar (1 oz) | 5.000 | 0,25 % | 3 | 99 | 2,1 % | 0,0 % | 0,24 | 387 | 0,0 % | 0,0 % | 0,0 % |
| estándar (1 oz) | 10.000 | 0,25 % | 32 | 70 | 5,8 % | 1,0 % | 1,30 | 2.100 | 1,3 % | 0,0 % | 0,0 % |
| micro (0,1 oz) | 100 | 0,25 % | 0 | 102 | 0,0 % | 0,0 % | 0,00 | 0 | 0,0 % | 0,0 % | 0,0 % |
| micro (0,1 oz) | 500 | 0,25 % | 3 | 99 | 2,1 % | 0,0 % | 0,02 | 39 | 0,0 % | 0,0 % | 0,0 % |
| micro (0,1 oz) | 1.000 | 0,25 % | 32 | 70 | 5,8 % | 1,0 % | 0,13 | 210 | 1,1 % | 0,0 % | 0,0 % |
| micro (0,1 oz) | 1.000 | 0,50 % | 93 | 9 | 22,5 % | 2,2 % | 0,50 | 817 | 0,1 % | 0,0 % | 0,0 % |
| micro (0,1 oz) | 1.000 | 1,00 % | 101 | 1 | 60,0 % | 5,1 % | 1,35 | 2.181 | 0,2 % | 0,0 % | 0,0 % |
| micro (0,1 oz) | 5.000 | 0,25 % | 101 | 1 | 12,2 % | 1,3 % | 1,37 | 2.226 | 0,1 % | 0,0 % | 0,0 % |
| micro (0,1 oz) | 10.000 | 0,25 % | 102 | 0 | 12,2 % | 1,5 % | 2,74 | 4.444 | 0,2 % | 0,0 % | 0,0 % |
| cent/fraccional (0,01 oz) | 100 | 0,25 % | 32 | 70 | 5,8 % | 1,0 % | 0,01 | 21 | 1,2 % | 0,0 % | 0,0 % |
| cent/fraccional (0,01 oz) | 500 | 0,25 % | 101 | 1 | 12,2 % | 1,3 % | 0,14 | 223 | 0,2 % | 0,0 % | 0,0 % |
| cent/fraccional (0,01 oz) | 1.000 | 0,25 % | 102 | 0 | 12,2 % | 1,5 % | 0,27 | 444 | 0,2 % | 0,0 % | 0,0 % |
| cent/fraccional (0,01 oz) | 1.000 | 0,50 % | 102 | 0 | 25,9 % | 2,9 % | 0,58 | 943 | 0,2 % | 0,0 % | 0,0 % |
| cent/fraccional (0,01 oz) | 1.000 | 1,00 % | 102 | 0 | 58,3 % | 5,9 % | 1,31 | 2.122 | 0,4 % | 0,0 % | 0,0 % |
| cent/fraccional (0,01 oz) | 5.000 | 0,25 % | 102 | 0 | 12,6 % | 1,5 % | 1,41 | 2.283 | 0,4 % | 0,0 % | 0,0 % |
| cent/fraccional (0,01 oz) | 10.000 | 0,25 % | 102 | 0 | 12,7 % | 1,5 % | 2,84 | 4.610 | 0,3 % | 0,0 % | 0,0 % |

### Momentum diario (serie temporal) (NO VALIDADA)

Evidencia fuera de muestra: 36 operaciones desde 2025-10-27.

| riesgo | rend. diario medio | cota inferior 90 % | capital para ARS 100.000/día | capital para ARS 333.333/día |
|--:|--:|--:|--:|--:|
| 0,25 % | 0,0022 % | 0,0003 % | USD 2.862.062 (conservador: USD 21.455.841) | USD 9.540.198 (conservador: USD 71.519.398) |
| 0,50 % (más riesgo) | 0,0043 % | 0,0006 % | USD 1.431.816 (conservador: USD 10.751.091) | USD 4.772.715 (conservador: USD 35.836.933) |
| 1,00 % (más riesgo) | 0,0086 % | 0,0011 % | USD 717.440 (conservador: USD 5.397.327) | USD 2.391.463 (conservador: USD 17.991.073) |

| cuenta | capital USD | riesgo | ejecutadas | rechazadas | resultado | caída máx. | USD/día | ARS/día | P(año negativo) | P(caída > 20 %) | P(ruina) |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| estándar (1 oz) | 100 | 0,25 % | 0 | 36 | 0,0 % | 0,0 % | 0,00 | 0 | 0,0 % | 0,0 % | 0,0 % |
| estándar (1 oz) | 500 | 0,25 % | 0 | 36 | 0,0 % | 0,0 % | 0,00 | 0 | 0,0 % | 0,0 % | 0,0 % |
| estándar (1 oz) | 1.000 | 0,25 % | 0 | 36 | 0,0 % | 0,0 % | 0,00 | 0 | 0,0 % | 0,0 % | 0,0 % |
| estándar (1 oz) | 1.000 | 0,50 % | 0 | 36 | 0,0 % | 0,0 % | 0,00 | 0 | 0,0 % | 0,0 % | 0,0 % |
| estándar (1 oz) | 1.000 | 1,00 % | 0 | 36 | 0,0 % | 0,0 % | 0,00 | 0 | 0,0 % | 0,0 % | 0,0 % |
| estándar (1 oz) | 5.000 | 0,25 % | 0 | 36 | 0,0 % | 0,0 % | 0,00 | 0 | 0,0 % | 0,0 % | 0,0 % |
| estándar (1 oz) | 10.000 | 0,25 % | 0 | 36 | 0,0 % | 0,0 % | 0,00 | 0 | 0,0 % | 0,0 % | 0,0 % |
| micro (0,1 oz) | 100 | 0,25 % | 0 | 36 | 0,0 % | 0,0 % | 0,00 | 0 | 0,0 % | 0,0 % | 0,0 % |
| micro (0,1 oz) | 500 | 0,25 % | 0 | 36 | 0,0 % | 0,0 % | 0,00 | 0 | 0,0 % | 0,0 % | 0,0 % |
| micro (0,1 oz) | 1.000 | 0,25 % | 0 | 36 | 0,0 % | 0,0 % | 0,00 | 0 | 0,0 % | 0,0 % | 0,0 % |
| micro (0,1 oz) | 1.000 | 0,50 % | 0 | 36 | 0,0 % | 0,0 % | 0,00 | 0 | 0,0 % | 0,0 % | 0,0 % |
| micro (0,1 oz) | 1.000 | 1,00 % | 0 | 36 | 0,0 % | 0,0 % | 0,00 | 0 | 0,0 % | 0,0 % | 0,0 % |
| micro (0,1 oz) | 5.000 | 0,25 % | 0 | 36 | 0,0 % | 0,0 % | 0,00 | 0 | 0,0 % | 0,0 % | 0,0 % |
| micro (0,1 oz) | 10.000 | 0,25 % | 0 | 36 | 0,0 % | 0,0 % | 0,00 | 0 | 0,0 % | 0,0 % | 0,0 % |
| cent/fraccional (0,01 oz) | 100 | 0,25 % | 0 | 36 | 0,0 % | 0,0 % | 0,00 | 0 | 0,0 % | 0,0 % | 0,0 % |
| cent/fraccional (0,01 oz) | 500 | 0,25 % | 0 | 36 | 0,0 % | 0,0 % | 0,00 | 0 | 0,0 % | 0,0 % | 0,0 % |
| cent/fraccional (0,01 oz) | 1.000 | 0,25 % | 0 | 36 | 0,0 % | 0,0 % | 0,00 | 0 | 0,0 % | 0,0 % | 0,0 % |
| cent/fraccional (0,01 oz) | 1.000 | 0,50 % | 30 | 6 | 0,9 % | 0,4 % | 0,02 | 35 | 17,1 % | 0,0 % | 0,0 % |
| cent/fraccional (0,01 oz) | 1.000 | 1,00 % | 36 | 0 | 2,3 % | 0,8 % | 0,06 | 92 | 10,8 % | 0,0 % | 0,0 % |
| cent/fraccional (0,01 oz) | 5.000 | 0,25 % | 36 | 0 | 0,8 % | 0,2 % | 0,10 | 160 | 7,6 % | 0,0 % | 0,0 % |
| cent/fraccional (0,01 oz) | 10.000 | 0,25 % | 36 | 0 | 0,8 % | 0,2 % | 0,18 | 299 | 8,4 % | 0,0 % | 0,0 % |

### Estacionalidad por sesión (NO VALIDADA)

Evidencia fuera de muestra: 195 operaciones desde 2025-09-19.

| riesgo | rend. diario medio | cota inferior 90 % | capital para ARS 100.000/día | capital para ARS 333.333/día |
|--:|--:|--:|--:|--:|
| 0,25 % | 0,0031 % | -0,0069 % | USD 1.970.150 (conservador: no sustentado) | USD 6.567.159 (conservador: no sustentado) |
| 0,50 % (más riesgo) | 0,0063 % | -0,0138 % | USD 985.960 (conservador: no sustentado) | USD 3.286.529 (conservador: no sustentado) |
| 1,00 % (más riesgo) | 0,0125 % | -0,0275 % | USD 493.710 (conservador: no sustentado) | USD 1.645.699 (conservador: no sustentado) |

| cuenta | capital USD | riesgo | ejecutadas | rechazadas | resultado | caída máx. | USD/día | ARS/día | P(año negativo) | P(caída > 20 %) | P(ruina) |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| estándar (1 oz) | 100 | 0,25 % | 0 | 195 | 0,0 % | 0,0 % | 0,00 | 0 | 0,0 % | 0,0 % | 0,0 % |
| estándar (1 oz) | 500 | 0,25 % | 0 | 195 | 0,0 % | 0,0 % | 0,00 | 0 | 0,0 % | 0,0 % | 0,0 % |
| estándar (1 oz) | 1.000 | 0,25 % | 0 | 195 | 0,0 % | 0,0 % | 0,00 | 0 | 0,0 % | 0,0 % | 0,0 % |
| estándar (1 oz) | 1.000 | 0,50 % | 1 | 194 | -0,1 % | 0,1 % | -0,00 | -3 | 0,0 % | 0,0 % | 0,0 % |
| estándar (1 oz) | 1.000 | 1,00 % | 6 | 189 | -3,3 % | 3,3 % | -0,07 | -121 | 95,2 % | 0,0 % | 0,0 % |
| estándar (1 oz) | 5.000 | 0,25 % | 11 | 184 | -1,3 % | 1,3 % | -0,14 | -234 | 99,4 % | 0,0 % | 0,0 % |
| estándar (1 oz) | 10.000 | 0,25 % | 44 | 151 | -0,2 % | 1,8 % | -0,05 | -81 | 52,5 % | 0,0 % | 0,0 % |
| micro (0,1 oz) | 100 | 0,25 % | 0 | 195 | 0,0 % | 0,0 % | 0,00 | 0 | 0,0 % | 0,0 % | 0,0 % |
| micro (0,1 oz) | 500 | 0,25 % | 11 | 184 | -1,3 % | 1,3 % | -0,01 | -23 | 99,4 % | 0,0 % | 0,0 % |
| micro (0,1 oz) | 1.000 | 0,25 % | 44 | 151 | -0,2 % | 1,8 % | -0,01 | -8 | 52,5 % | 0,0 % | 0,0 % |
| micro (0,1 oz) | 1.000 | 0,50 % | 147 | 48 | 1,9 % | 5,4 % | 0,04 | 69 | 36,7 % | 0,0 % | 0,0 % |
| micro (0,1 oz) | 1.000 | 1,00 % | 188 | 7 | 5,2 % | 10,9 % | 0,12 | 190 | 34,8 % | 1,8 % | 0,0 % |
| micro (0,1 oz) | 5.000 | 0,25 % | 189 | 6 | 0,9 % | 3,0 % | 0,10 | 156 | 37,9 % | 0,0 % | 0,0 % |
| micro (0,1 oz) | 10.000 | 0,25 % | 195 | 0 | 1,2 % | 3,0 % | 0,27 | 431 | 37,1 % | 0,0 % | 0,0 % |
| cent/fraccional (0,01 oz) | 100 | 0,25 % | 44 | 151 | -0,2 % | 1,8 % | -0,00 | -1 | 52,8 % | 0,0 % | 0,0 % |
| cent/fraccional (0,01 oz) | 500 | 0,25 % | 189 | 6 | 0,9 % | 3,0 % | 0,01 | 16 | 39,8 % | 0,0 % | 0,0 % |
| cent/fraccional (0,01 oz) | 1.000 | 0,25 % | 195 | 0 | 1,2 % | 3,0 % | 0,03 | 43 | 36,2 % | 0,0 % | 0,0 % |
| cent/fraccional (0,01 oz) | 1.000 | 0,50 % | 195 | 0 | 2,3 % | 6,2 % | 0,05 | 83 | 36,5 % | 0,0 % | 0,0 % |
| cent/fraccional (0,01 oz) | 1.000 | 1,00 % | 195 | 0 | 4,2 % | 12,3 % | 0,09 | 151 | 38,7 % | 5,1 % | 0,0 % |
| cent/fraccional (0,01 oz) | 5.000 | 0,25 % | 195 | 0 | 1,1 % | 3,2 % | 0,13 | 203 | 37,8 % | 0,0 % | 0,0 % |
| cent/fraccional (0,01 oz) | 10.000 | 0,25 % | 195 | 0 | 1,2 % | 3,2 % | 0,26 | 420 | 37,6 % | 0,0 % | 0,0 % |

## Dónde gana y dónde pierde (fuera de muestra)

**Ruptura de N velas (NO VALIDADA)**: Mercado en tendencia 0,64 R (51) · Mercado lateral 0,31 R (51) · Semestre 2025-S2 0,46 R (52) · Semestre 2026-S1 0,70 R (31) · Semestre 2026-S2 0,16 R (19) · Sesión Asia 1,05 R (41) · Sesión Londres -0,07 R (21) · Sesión Nueva York 0,16 R (40) · Volatilidad alta 0,39 R (41) · Volatilidad baja 0,48 R (38) · Volatilidad media 0,61 R (23)

**Momentum diario (serie temporal) (NO VALIDADA)**: Mercado en tendencia 1,25 R (1) · Mercado lateral 0,05 R (35) · Semestre 2025-S2 0,18 R (6) · Semestre 2026-S1 0,12 R (13) · Semestre 2026-S2 0,03 R (17) · Sesión Asia 0,09 R (35) · Sesión Nueva York 0,03 R (1) · Volatilidad alta 0,08 R (15) · Volatilidad baja -0,09 R (2) · Volatilidad media 0,11 R (19)

**Estacionalidad por sesión (NO VALIDADA)**: Mercado en tendencia 0,25 R (85) · Mercado lateral -0,15 R (110) · Semestre 2025-S2 0,00 R (81) · Semestre 2026-S1 0,04 R (114) · Sesión Asia 0,03 R (100) · Sesión Nueva York 0,02 R (95) · Volatilidad alta 0,03 R (86) · Volatilidad baja 0,17 R (61) · Volatilidad media -0,16 R (48)

## Las 15 mejores variantes del desarrollo (sólo como referencia: elegir así sobreajusta)

| clave | variante | ops | exp R | cota 90 % | PF |
|---|---|--:|--:|--:|--:|
| MA03 | Cruce de medias 50/200 días | 2 | 5,841 | 2,296 | 99,00 |
| GAP01 | Hueco del domingo > 0.3 ATR | 2 | 1,395 | 1,395 | 99,00 |
| RU24 | Ruptura 40 velas H4 a favor de D1 · 2.5R | 53 | 0,856 | 0,447 | 2,83 |
| RE12 | Retroceso H4 a EMA20 a favor de D1 · 3R | 50 | 0,749 | 0,304 | 2,44 |
| RU20 | Ruptura 20 velas H4 a favor de D1 · 2.5R | 70 | 0,614 | 0,258 | 2,14 |
| RU23 | Ruptura 40 velas H4 a favor de D1 · 1.5R | 70 | 0,480 | 0,217 | 2,09 |
| RM14 | RSI2<5 H1 a favor de EMA200 · obj 1.5 / stop 1.5 ATR | 47 | 0,508 | 0,197 | 2,23 |
| RU19 | Ruptura 20 velas H4 a favor de D1 · 1.5R | 85 | 0,415 | 0,179 | 1,91 |
| RU16 | Ruptura 40 velas H1 a favor de D1 · 2.5R | 169 | 0,306 | 0,086 | 1,49 |
| RU18 | Ruptura 20 velas H4 · 2.5R | 129 | 0,298 | 0,051 | 1,48 |
| RU22 | Ruptura 40 velas H4 · 2.5R | 91 | 0,344 | 0,049 | 1,57 |
| RU15 | Ruptura 40 velas H1 a favor de D1 · 1.5R | 181 | 0,215 | 0,047 | 1,39 |
| RM18 | RSI2<5 H1 a favor de D1 · obj 1.5 / stop 1.5 ATR | 71 | 0,308 | 0,034 | 1,60 |
| RU12 | Ruptura 20 velas H1 a favor de D1 · 2.5R | 219 | 0,217 | 0,030 | 1,34 |
| RU13 | Ruptura 40 velas H1 · 1.5R | 334 | 0,125 | 0,003 | 1,22 |