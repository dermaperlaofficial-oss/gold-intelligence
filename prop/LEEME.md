# Laboratorio de fondeo de GOLD INTELLIGENCE

Simulación de cuentas de fondeo (prop firms) para XAU/USD. No compra cuentas ni opera. Separado del bot activo.

## Archivos
- `firms.mjs`: reglas de FTMO (2-Step, Swing, 1-Step), The5ers High Stakes y FundedNext Stellar (2-Step, 1-Step).
- `rules.mjs`: cuenta con pérdida diaria y máxima sobre la equity flotante, fases, retiros; guardián de cumplimiento.
- `m5sim.mjs`: simulación vela a vela con operaciones del laboratorio; evaluaciones iniciadas en distintas fechas.
- `sim.mjs`: ciclo completo de un año (compra, fases, fondeo, retiros, eliminación, recompra), por escenarios.
- `adaptive.mjs`: estrategias con filtros de régimen y volatilidad.
- `run_real.mjs`: validación con velas reales (protocolo en `PROTOCOLO_FONDEO.md`).
- `run_scen.mjs`: análisis económico por escenarios. `report.mjs`: informe HTML. `test.mjs`: pruebas.
- `workflow/fondeo.yml`: workflow para GitHub Actions, listo para instalar SOLO con autorización.

## Correr (en una computadora o en GitHub Actions)
    node prop/test.mjs
    node prop/run_scen.mjs out-prop && node prop/report.mjs out-prop
    node prop/run_real.mjs data/m5.json out-prop   # necesita las velas reales descifradas
