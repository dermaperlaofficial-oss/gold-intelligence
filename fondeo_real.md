# Validación de fondeo con velas REALES

Variantes: 340. Reserva desde 2026-06-12 00:00. La reserva ya fue mirada en estudios anteriores: no es una prueba independiente.

| programa | riesgo | variante elegida en desarrollo | aprueba (desarrollo) | mejor de 20 al azar | p Holm | aprueba (reserva) | días hasta aprobar | retiro cobrado | días al 1.er retiro | fondeadas perdidas | neto medio por evaluación (USD) | candidata |
|---|--:|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|:-:|
| FTMO-2S | 0.25 % | RU24 Ruptura 40 velas H4 a favor de D1 · 2.5R | 0 % | — | 1.000 | 0 % (24) | — | 0 % | — | — | -626 | no |
| FTMO-2S | 0.5 % | RU24 Ruptura 40 velas H4 a favor de D1 · 2.5R | 50 % | — | 1.000 | 0 % (24) | — | 0 % | — | — | -626 | no |
| FTMO-2S | 1 % | RU09·tendencia Ruptura 20 velas H1 · 1.5R · filtro tendencia | 87 % | — | 1.000 | 0 % (24) | — | 0 % | — | — | -626 | no |
| FTMO-1S | 0.25 % | RU09·tendencia Ruptura 20 velas H1 · 1.5R · filtro tendencia | 45 % | — | 1.000 | 0 % (24) | — | 0 % | — | — | -579 | no |
| FTMO-1S | 0.5 % | RU09·tendencia Ruptura 20 velas H1 · 1.5R · filtro tendencia | 75 % | — | 1.000 | 0 % (24) | — | 0 % | — | — | -579 | no |
| FTMO-1S | 1 % | RU09·tendencia Ruptura 20 velas H1 · 1.5R · filtro tendencia | 97 % | — | 1.000 | 0 % (24) | — | 0 % | — | — | -579 | no |
| 5ERS-HS | 0.25 % | RU24 Ruptura 40 velas H4 a favor de D1 · 2.5R | 0 % | — | 1.000 | 0 % (24) | — | 0 % | — | — | -545 | no |
| 5ERS-HS | 0.5 % | RU09·tendencia Ruptura 20 velas H1 · 1.5R · filtro tendencia | 70 % | — | 1.000 | 0 % (24) | — | 0 % | — | — | -545 | no |
| 5ERS-HS | 1 % | RU09·tendencia Ruptura 20 velas H1 · 1.5R · filtro tendencia | 87 % | — | 1.000 | 0 % (24) | — | 0 % | — | — | -545 | no |
| FN-2S | 0.25 % | RU24 Ruptura 40 velas H4 a favor de D1 · 2.5R | 0 % | — | 1.000 | 0 % (24) | — | 0 % | — | — | -550 | no |
| FN-2S | 0.5 % | RU09·tendencia Ruptura 20 velas H1 · 1.5R · filtro tendencia | 70 % | — | 1.000 | 0 % (24) | — | 0 % | — | — | -550 | no |
| FN-2S | 1 % | RU09·tendencia Ruptura 20 velas H1 · 1.5R · filtro tendencia | 87 % | — | 1.000 | 0 % (24) | — | 0 % | — | — | -550 | no |

**Candidatas para prueba hacia adelante: ninguna.**

## Preselección (sólo desarrollo)

| variante | ops | exp R | cota 90 % | PF |
|---|--:|--:|--:|--:|
| RU24 Ruptura 40 velas H4 a favor de D1 · 2.5R | 53 | 0.8556 | 0.4472 | 2.825 |
| RU24·tendencia Ruptura 40 velas H4 a favor de D1 · 2.5R · filtro tendencia | 31 | 0.9509 | 0.4164 | 3.2058 |
| RU20·tendencia Ruptura 20 velas H4 a favor de D1 · 2.5R · filtro tendencia | 32 | 0.8868 | 0.3587 | 2.9621 |
| RU16·tendencia Ruptura 40 velas H1 a favor de D1 · 2.5R · filtro tendencia | 73 | 0.6345 | 0.2729 | 2.1836 |
| RU20 Ruptura 20 velas H4 a favor de D1 · 2.5R | 70 | 0.6135 | 0.2577 | 2.136 |
| RU23 Ruptura 40 velas H4 a favor de D1 · 1.5R | 70 | 0.4804 | 0.2172 | 2.0909 |
| RU13·tendencia Ruptura 40 velas H1 · 1.5R · filtro tendencia | 121 | 0.4096 | 0.2051 | 1.8754 |
| RM14 RSI2<5 H1 a favor de EMA200 · obj 1.5 / stop 1.5 ATR | 47 | 0.5078 | 0.197 | 2.2297 |
| RU15·tendencia Ruptura 40 velas H1 a favor de D1 · 1.5R · filtro tendencia | 88 | 0.4242 | 0.1836 | 1.9053 |
| RU18·tendencia Ruptura 20 velas H4 · 2.5R · filtro tendencia | 46 | 0.6138 | 0.1836 | 2.1795 |
| RU12·tendencia Ruptura 20 velas H1 a favor de D1 · 2.5R · filtro tendencia | 89 | 0.4976 | 0.1826 | 1.889 |
| RU22·tendencia Ruptura 40 velas H4 · 2.5R · filtro tendencia | 39 | 0.6525 | 0.181 | 2.2871 |
| RU19 Ruptura 20 velas H4 a favor de D1 · 1.5R | 85 | 0.4146 | 0.1786 | 1.905 |
| RU24·vol media Ruptura 40 velas H4 a favor de D1 · 2.5R · filtro vol media | 41 | 0.6257 | 0.1774 | 2.184 |
| RU23·tendencia Ruptura 40 velas H4 a favor de D1 · 1.5R · filtro tendencia | 39 | 0.5176 | 0.166 | 2.2317 |
| RU09·tendencia Ruptura 20 velas H1 · 1.5R · filtro tendencia | 152 | 0.344 | 0.1602 | 1.6901 |
| RU19·tendencia Ruptura 20 velas H4 a favor de D1 · 1.5R · filtro tendencia | 41 | 0.4982 | 0.1571 | 2.1744 |
| RU16 Ruptura 40 velas H1 a favor de D1 · 2.5R | 169 | 0.3061 | 0.0855 | 1.4943 |
| RU14·tendencia Ruptura 40 velas H1 · 2.5R · filtro tendencia | 109 | 0.3589 | 0.0805 | 1.6075 |
| ORB35·tendencia Apertura Nueva York 60 min · hasta 20 h · stop opuesto · filtro tendencia | 84 | 0.2819 | 0.0794 | 2.0551 |

## Reserva: avance de cada evaluación hasta el final de los datos

| programa | riesgo | evaluaciones | días disponibles (mediana) | resultado medio al final | con ganancia | peor resultado |
|---|--:|--:|--:|--:|--:|--:|
| FTMO-2S | 0.25 % | 24 | 106 | 0.7 % | 96 % | -0.5 % |
| FTMO-2S | 0.5 % | 24 | 106 | 1.3 % | 96 % | -0.9 % |
| FTMO-2S | 1 % | 24 | 106 | -3.4 % | 33 % | -7.6 % |
| FTMO-1S | 0.25 % | 24 | 106 | -1.1 % | 33 % | -2.6 % |
| FTMO-1S | 0.5 % | 24 | 106 | -2.0 % | 33 % | -4.8 % |
| FTMO-1S | 1 % | 24 | 106 | -3.1 % | 33 % | -7.3 % |
| 5ERS-HS | 0.25 % | 24 | 106 | 0.7 % | 96 % | -0.5 % |
| 5ERS-HS | 0.5 % | 24 | 106 | -2.3 % | 33 % | -5.4 % |
| 5ERS-HS | 1 % | 24 | 106 | -3.6 % | 33 % | -8.0 % |
| FN-2S | 0.25 % | 24 | 106 | 0.7 % | 96 % | -0.5 % |
| FN-2S | 0.5 % | 24 | 106 | -2.1 % | 33 % | -5.0 % |
| FN-2S | 1 % | 24 | 106 | -3.4 % | 33 % | -7.6 % |