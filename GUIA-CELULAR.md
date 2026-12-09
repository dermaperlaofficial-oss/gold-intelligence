# GOLD INTELLIGENCE en el celular — guía de puesta en marcha (v0.3)

**Qué obtenés:** un bot de PAPER TRADING (sin dinero real, sin broker) que analiza XAU/USD cada ~5 minutos
en GitHub Actions, te avisa por Telegram y muestra un panel cifrado en `https://TU-USUARIO.github.io/gold-intelligence/`.
**Costo:** USD 0 (repositorio público: Actions y Pages gratis).
**Privacidad:** todo lo publicado va cifrado con AES-256-GCM; sólo se abre con tu `PANEL_KEY` (detalle en ARQUITECTURA.md).
**Datos:** XAU/USD real del plan gratuito, con ≈5 min de demora (verificado). Las operaciones simuladas se ejecutan con el primer precio posterior a cada decisión, nunca a precios pasados.
**Créditos de Twelve Data:** ≈1 por ciclo + 1 por hora ≈ 300 por día como máximo (límite gratuito: 800).

## 1. Telegram (5 min)
1. Instalá Telegram y abrí el chat con **@BotFather**.
2. Enviá `/newbot`, elegí un nombre y un usuario terminado en `bot`.
3. BotFather te da un **token**. Copialo (es secreto; no lo compartas ni lo pegues en chats).
4. Abrí tu bot nuevo y enviale `/start`.

## 2. Repositorio en GitHub (2 min)
1. En github.com → **+** → **New repository**.
2. Nombre: `gold-intelligence` · **Public** · sin README ni archivos.
3. Avisale a Claude para que suba el código (con tu autorización).

## 3. Secretos (5 min) — Settings → Secrets and variables → Actions → New repository secret
| Nombre | Valor |
|---|---|
| `TWELVEDATA_API_KEY` | tu clave de Twelve Data |
| `TELEGRAM_BOT_TOKEN` | el token de BotFather |
| `PANEL_KEY` | una clave larga y aleatoria (20+ caracteres; por ejemplo, la contraseña que sugiere Safari). Guardala en tus contraseñas: abre el panel. Si la perdés, el estado guardado no se puede recuperar |
| `FRED_API_KEY` | opcional (datos de dólar y tasas) |

## 4. Tu chat de Telegram (1 min)
Actions → **Configurar Telegram** → **Run workflow**. Tu bot te responde con tu `TELEGRAM_CHAT_ID`.
Creá el secreto `TELEGRAM_CHAT_ID` con ese número.

## 5. Diagnóstico de Twelve Data — ✅ ya realizado el 09/12 desde a-Shell (no hace falta repetirlo)
Actions → **Diagnóstico Twelve Data** → Run workflow → escribí `AUTORIZO`. Las conclusiones aparecen en el registro
del flujo (público, sin la clave). Si el plan gratuito no entrega XAU/USD, **no sigas** al paso 7.

## 6. Panel
Settings → **Pages** → Source: *Deploy from a branch* → Branch `main`, carpeta `/docs` → Save.
Abrí `https://TU-USUARIO.github.io/gold-intelligence/`, escribí tu `PANEL_KEY` en el formulario (no la pongas en el enlace) y agregalo a la pantalla de inicio. Al abrir tarda ~1 s: es la derivación de la clave.

## 7. Encender el bot
Actions → **GOLD INTELLIGENCE** → Run workflow. Recibís "🚀 GOLD INTELLIGENCE en marcha".
Desde ahí corre solo cada ~5 minutos (domingo a viernes).

**Detenerlo:** Actions → GOLD INTELLIGENCE → ··· → *Disable workflow*.

## Después (opcional, con autorización): validar estrategias con datos reales
Actions → **Validar estrategias con datos reales** → `AUTORIZO` y meses (≈2 créditos por mes).
Hasta entonces la cuenta principal **no opera**: registra y explica las oportunidades, y las cuentas
"sombra" simulan cada estrategia por separado para acumular evidencia.
