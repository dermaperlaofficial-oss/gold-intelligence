# Investigación histórica GOLD INTELLIGENCE

Datos: 175000 velas M5 reales 2025-01-22 → 2026-12-11 (huella 5cd38e7a41162508). Entrenamiento hasta 2026-06-12; reserva: últimos 182 días.
Variantes probadas: 65. Tiempo: 156 s.

## Mejores en entrenamiento (neto de costos, demora 10 min)

| clave | estrategia | ops | exp R | LCB | PF | DD R | tramos + | p Holm | pasa |
|---|---|--:|--:|--:|--:|--:|--:|--:|:-:|
| RU30 | Ruptura 40 velas H1 a favor de D1 · 2.5R · todo el día | 143 | 0.3451 | 0.2066 | 1.629 | 9.3794 | 4/4 | 0.585 | sí |
| RE18 | Retroceso H4 a EMA20 a favor de D1 · 3R · todo el día | 71 | 0.3327 | 0.1615 | 1.8057 | 8.2058 | 4/4 | 1 | sí |
| RU28 | Ruptura 20 velas H1 a favor de D1 · 2.5R · todo el día | 191 | 0.2046 | 0.0912 | 1.3568 | 9.1896 | 4/4 | 1 | sí |
| RU29 | Ruptura 40 velas H1 a favor de D1 · 1.5R · todo el día | 132 | 0.188 | 0.0721 | 1.3571 | 10.696 | 2/4 | 1 | no |
| RU34 | Ruptura 40 velas H1 sin filtro · 2.5R · todo el día | 294 | 0.1589 | 0.068 | 1.2805 | 13.4865 | 4/4 | 1 | sí |
| swing | Swing H4: retroceso a EMA20 a favor de D1 | 73 | 0.1844 | 0.0501 | 1.4602 | 9.1372 | 4/4 | 1 | sí |
| RU33 | Ruptura 40 velas H1 sin filtro · 1.5R · todo el día | 257 | 0.103 | 0.0192 | 1.1821 | 16.2332 | 4/4 | 1 | no |
| RU27 | Ruptura 20 velas H1 a favor de D1 · 1.5R · todo el día | 167 | 0.1194 | 0.0178 | 1.2184 | 12.1906 | 2/4 | 1 | no |
| RE17 | Retroceso H4 a EMA20 a favor de D1 · 2R · todo el día | 71 | 0.1365 | 0.0029 | 1.332 | 8.2058 | 4/4 | 1 | sí |
| RA37 | Ruptura del rango 0–7 UTC en M15 hasta las 12 UTC · 1.5R · stop rango | 151 | 0.0673 | -0.0046 | 1.2026 | 10.9118 | 2/4 | 1 | no |
| RA43 | Ruptura del rango 0–7 UTC en M15 hasta las 16 UTC · 1.5R · stop rango | 223 | 0.0464 | -0.0123 | 1.139 | 12.3618 | 2/4 | 1 | no |
| RU32 | Ruptura 20 velas H1 sin filtro · 2.5R · todo el día | 408 | 0.0619 | -0.014 | 1.1183 | 15.4981 | 4/4 | 1 | no |
| RU31 | Ruptura 20 velas H1 sin filtro · 1.5R · todo el día | 352 | 0.0437 | -0.0276 | 1.084 | 15.5075 | 3/4 | 1 | no |
| RA45 | Ruptura del rango 0–7 UTC en M15 hasta las 16 UTC · 2R · stop rango | 279 | 0.0128 | -0.0412 | 1.0348 | 14.4849 | 2/4 | 1 | no |
| RA39 | Ruptura del rango 0–7 UTC en M15 hasta las 12 UTC · 2R · stop rango | 184 | 0.0082 | -0.0595 | 1.0205 | 12.3494 | 2/4 | 1 | no |

## Reserva (una sola vez)

| clave | ops | exp R | PF | DD R | p Holm | costos ×1,5 | demora ×2 | VALIDADA |
|---|--:|--:|--:|--:|--:|--:|--:|:-:|
| RU30 | 67 | 0.1358 | 1.2075 | 10.7979 | 1 | 0.1382 | 0.2001 | no: no significativa tras Holm (p=1) |
| RE18 | 34 | -0.0731 | 0.8635 | 10.5782 | 1 | -0.0776 | -0.0694 | no: expectativa -0.0731; PF 0.8635; no significativa tras Holm (p=1); pierde con costos ×1,5; pierde con demora ×2 |
| RU28 | 80 | 0.0893 | 1.161 | 8.9217 | 1 | 0.0895 | 0.1646 | no: no significativa tras Holm (p=1) |
| RU34 | 79 | -0.1767 | 0.7222 | 19.4846 | 1 | -0.1961 | -0.1825 | no: expectativa -0.1767; PF 0.7222; DD 19.4846R; no significativa tras Holm (p=1); pierde con costos ×1,5; pierde con demora ×2 |
| swing | 38 | -0.0424 | 0.9171 | 10.8133 | 1 | -0.0707 | 0.0036 | no: expectativa -0.0424; PF 0.9171; no significativa tras Holm (p=1); pierde con costos ×1,5 |

## Estrategias originales (criterio del bot, 24 meses)
- scalping: no — Pocas operaciones fuera de muestra (26 < 30)
- intraday: no — Expectativa neta OOS -0.185 R < 0.05 R
- swing: VALIDADA — Cumple todos los criterios de evidencia fuera de muestra

## Individuales vs simultáneas (reserva)
{"strategies":["RU30","RE18","RU28"],"individual_1":{"n":75,"win":34.6667,"exp_r":0.0663,"lcb_r":-0.1062,"pf":1.109,"dd_r":7.8263,"net_usd":12.1546,"ret_pct":1.2155,"dd_pct":1.8897,"p_pos":0.3655,"ci95":[-0.2325,0.3628],"worst_day_usd":-3.0351,"costs_usd":5.7303,"gross_usd":17.8848,"max_simultaneous":1},"simultaneous_3_same_risk":{"n":147,"win":33.3333,"exp_r":0.0407,"lcb_r":-0.0812,"pf":1.1169,"dd_r":18.824,"net_usd":24.1989,"ret_pct":2.4199,"dd_pct":3.2317,"p_pos":0.4085,"ci95":[-0.2511,0.3425],"worst_day_usd":-4.9376,"costs_usd":10.2895,"gross_usd":34.4883,"max_simultaneous":3},"simultaneous_3_split_risk":{"n":192,"win":35.9375,"exp_r":0.0977,"lcb_r":-0.0109,"pf":1.1624,"dd_r":20.5814,"net_usd":14.9835,"ret_pct":1.4984,"dd_pct":1.6411,"p_pos":0.3005,"ci95":[-0.2275,0.4161],"worst_day_usd":-3.2171,"costs_usd":4.7206,"gross_usd":19.7041,"max_simultaneous":3}}

## Tamaños mínimos (RU30, 24 meses)
- 1 oz (lote 0,01): 0 ops, 0 R, USD 0, rechazos por tamaño 599
- 0,1 oz (lote 0,001): 139 ops, 0.3492 R, USD 90.068, rechazos por tamaño 198
- 0,01 oz (cuenta cent): 210 ops, 0.2783 R, USD 141.1536, rechazos por tamaño 0
- fraccional teórica: 210 ops, 0.2783 R, USD 145.4908, rechazos por tamaño 0

Validadas: ninguna. Sombras: RU30, RE18, RU28, RU29, RU34, swing.
