#!/bin/sh
# Ejecuta TODA la verificación de la versión Apps Script (sin red, sin créditos).
set -e
cd "$(dirname "$0")/.."
python3 appsscript/tools/export_parity.py /tmp/p_found.json foundation >/dev/null
python3 appsscript/tools/export_parity.py /tmp/p_eng.json engine >/dev/null
python3 appsscript/tools/export_parity.py /tmp/p_stats.json stats >/dev/null
python3 appsscript/tools/export_parity.py /tmp/p_cycles.json cycles >/dev/null 2>&1
python3 appsscript/tools/export_parity.py /tmp/p_cycles_active.json cycles_active >/dev/null 2>&1
cd appsscript
node tools/build.mjs
node tools/check.mjs
node test/parity_foundation.mjs /tmp/p_found.json | tail -1
node test/parity_engine.mjs /tmp/p_eng.json | tail -1
node test/parity_stats.mjs /tmp/p_stats.json | tail -1
node test/parity_cycles.mjs /tmp/p_cycles.json | tail -3
node test/parity_cycles.mjs /tmp/p_cycles_active.json scalping | tail -3
node test/gas_adapter.test.mjs /tmp/p_cycles.json | tail -1
node test/promotion.test.mjs
