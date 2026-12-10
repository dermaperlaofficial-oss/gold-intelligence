# Marcapasos de GOLD INTELLIGENCE (Google Apps Script)

**Problema:** GitHub ejecuta su horario propio cuando puede (medido: cada 100–125 min).
**Solución:** un script gratuito de Google (sin tarjeta, con tu Gmail) le pide a GitHub
"ejecutá un ciclo" cada 5 minutos. El bot, sus 189 pruebas, Telegram, el panel, las
estrategias, las protecciones y el aprendizaje **no cambian ni una línea**.

## Resultados de la prueba de concepto (10/12/2026)
| Prueba | Resultado |
|---|---|
| Cálculo por ciclo (bot actual, 576 ciclos simulados) | 0,07 s mediana · 0,14 s máx. |
| Ciclo real completo en GitHub (con instalación) | 16–24 s |
| Consultas a Twelve Data | 1,08 por ciclo → ~300 créditos/día de 800 gratis |
| Cifrado + descifrado del estado | 0,3 s |
| Horario del marcapasos vs. el bot | idéntico en 1.051.200 minutos (2026–2027) |
| Banco de pruebas del marcapasos | 16/16 OK |
| Uso de cuotas de Google | ~554 llamadas/día de 20.000 · segundos de ejecución de 90 min/día |
| Circuito real orden → ciclo → estado | OK (15:32 UTC, 20 s, éxito) |
| Pruebas del bot | 189/189 OK |

## Seguridad
* El script guarda un solo token de GitHub con permiso mínimo: **"Actions: lectura y escritura"**,
  sólo en `gold-intelligence`. No puede leer tus secretos ni cambiar el código.
* El token va en *Propiedades del script*, nunca en el código; los errores lo ocultan.
* Si GitHub deja de completar ciclos con el mercado abierto (>20 min), te llega un correo.
* El horario propio de GitHub sigue activo como respaldo.

## Límites reales
* Google puede cambiar sus cuotas sin aviso; el uso previsto es una fracción pequeña.
* Las condiciones de GitHub Actions siguen siendo zona gris para un bot permanente.
* El editor de Apps Script en iPad: a verificar en el paso 1.
