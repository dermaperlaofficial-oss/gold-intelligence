"""Diagnóstico de SOLO LECTURA de Twelve Data para XAU/USD.

Por defecto NO se conecta a nada: muestra el plan de consultas y los créditos estimados.
Para ejecutarlo de verdad hacen falta DOS banderas explícitas y escribir AUTORIZO:

    python tools/diagnostico_twelvedata.py                       # sólo muestra el plan (0 créditos)
    python tools/diagnostico_twelvedata.py --ejecutar --autorizo-consumo-de-creditos

Qué hace al ejecutarse (≈11 créditos del plan gratuito, sin descargas masivas):
  * Sólo consultas GET a api.twelvedata.com (lista de hosts permitidos de goldintel.net).
  * Pide como máximo 5 velas por consulta. No guarda velas ni toca la base de datos.
  * Lee la clave SOLO de la variable TWELVEDATA_API_KEY (o .env); nunca la imprime ni la guarda.
  * No contrata, activa ni modifica ningún plan.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time
from datetime import datetime, timezone

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from goldintel.config import load_dotenv            # noqa: E402
from goldintel.net import FetchError, get_json, redact  # noqa: E402

DIAG_VERSION = "0.2.1"
BASE = "https://api.twelvedata.com"
SYMBOL = "XAU/USD"
PAUSE = 9.0   # ≤ 7 consultas por minuto
PLAN_HINT = re.compile(r"plan|upgrade|grow|pro\b|ultra|enterprise|available (starting|on)|subscription|premium",
                       re.IGNORECASE)


def _iso(ts: float) -> str:
    return datetime.fromtimestamp(ts, timezone.utc).strftime("%Y-%m-%d %H:%M:%S")


REALTIME_MAX_MIN = 2.0      # demora <= 2 min se considera "tiempo real" a efectos del sistema
DISCREPANCY_MIN = 5.0       # diferencia máxima tolerada entre las dos mediciones


def _parse_utc(s) -> float | None:
    """Fecha 'YYYY-MM-DD HH:MM:SS' (pedida con timezone=UTC) → epoch. None si no se puede leer."""
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M"):
        try:
            return datetime.strptime(str(s).strip(), fmt).replace(tzinfo=timezone.utc).timestamp()
        except (ValueError, TypeError):
            continue
    return None


def _minutes(now: float, t) -> float | None:
    try:
        return round((now - float(t)) / 60, 1)
    except (TypeError, ValueError):
        return None


def plan(now: float) -> list[dict]:
    y1, y1e = _iso(now - 365 * 86400), _iso(now - 364 * 86400)
    d30, d30e = _iso(now - 30 * 86400), _iso(now - 29 * 86400)
    ts = lambda iv, **kw: {"symbol": SYMBOL, "interval": iv, "outputsize": 5, "timezone": "UTC", **kw}
    return [
        {"id": "uso_inicial", "endpoint": "/api_usage", "params": {}, "q": "Plan y créditos usados antes de empezar"},
        {"id": "cotizacion", "endpoint": "/quote", "params": {"symbol": SYMBOL, "timezone": "UTC"},
         "q": "¿Precio actual de XAU/USD? ¿Con qué demora?"},
        {"id": "precio", "endpoint": "/price", "params": {"symbol": SYMBOL}, "q": "¿Endpoint /price permitido?"},
        {"id": "m5_reciente", "endpoint": "/time_series", "params": ts("5min"), "q": "¿Velas de 5 min recientes? ¿Tipo de producto?"},
        {"id": "m1_reciente", "endpoint": "/time_series", "params": ts("1min"), "q": "¿Velas de 1 min recientes?"},
        {"id": "m5_primera", "endpoint": "/earliest_timestamp", "params": {"symbol": SYMBOL, "interval": "5min", "timezone": "UTC"},
         "q": "¿Desde cuándo hay 5 min?"},
        {"id": "m1_primera", "endpoint": "/earliest_timestamp", "params": {"symbol": SYMBOL, "interval": "1min", "timezone": "UTC"},
         "q": "¿Desde cuándo hay 1 min?"},
        {"id": "m5_hace_1_anio", "endpoint": "/time_series", "params": ts("5min", start_date=y1, end_date=y1e),
         "q": "¿Histórico de 5 min de hace un año?"},
        {"id": "m1_hace_1_anio", "endpoint": "/time_series", "params": ts("1min", start_date=y1, end_date=y1e),
         "q": "¿Histórico de 1 min de hace un año?"},
        {"id": "m1_hace_30_dias", "endpoint": "/time_series", "params": ts("1min", start_date=d30, end_date=d30e),
         "q": "¿Histórico de 1 min de hace 30 días?"},
        {"id": "uso_final", "endpoint": "/api_usage", "params": {}, "q": "Créditos realmente consumidos"},
    ]


def analyze(step: dict, payload, err: str | None, now: float) -> dict:
    r = {"id": step["id"], "pregunta": step["q"], "endpoint": step["endpoint"], "params": redact(step["params"])}
    if err:
        r.update(ok=False, error=err[:400], posible_restriccion_de_plan=bool(PLAN_HINT.search(err)))
        return r
    if isinstance(payload, dict) and payload.get("status") == "error":
        msg = str(payload.get("message", ""))
        r.update(ok=False, codigo=payload.get("code"), error=msg[:400],
                 posible_restriccion_de_plan=bool(PLAN_HINT.search(msg)) or payload.get("code") in (401, 403))
        return r
    r["ok"] = True
    if step["endpoint"] == "/api_usage":
        r["uso"] = {k: payload.get(k) for k in ("current_usage", "plan_limit", "plan_category", "daily_usage",
                                                "plan_daily_limit", "timestamp")}
    elif step["endpoint"] == "/quote":
        # `timestamp`/`datetime` de /quote son la APERTURA de la vela del intervalo (por defecto 1day):
        # no sirven para medir demora. La fuente correcta es `last_quote_at` (última vela de 1 minuto).
        lqa = payload.get("last_quote_at")
        r.update(precio=payload.get("close"), datetime=payload.get("datetime"), is_market_open=payload.get("is_market_open"),
                 exchange=payload.get("exchange"), tipo=payload.get("type"),
                 inicio_vela_quote=payload.get("timestamp"), last_quote_at=lqa,
                 demora_min=_minutes(now, lqa) if lqa is not None else None,
                 fuente_demora="last_quote_at" if lqa is not None else None)
    elif step["endpoint"] == "/price":
        r["precio"] = payload.get("price")
    elif step["endpoint"] == "/earliest_timestamp":
        r.update(primera_fecha=payload.get("datetime"), unix=payload.get("unix_time"))
    else:
        vals = payload.get("values") or []
        meta = payload.get("meta") or {}
        r.update(velas=len(vals), tipo_producto=meta.get("type"), exchange=meta.get("exchange"),
                 intervalo=meta.get("interval"),
                 primera=vals[-1].get("datetime") if vals else None, ultima=vals[0].get("datetime") if vals else None)
        if step["id"] == "m1_reciente" and vals:
            # /time_series ordena por defecto de la más reciente a la más antigua: vals[0] es la última vela.
            opened = _parse_utc(vals[0].get("datetime"))
            r["demora_ultima_vela_1min"] = _minutes(now, opened + 60) if opened is not None else None
    return r


def delay_conclusions(q: dict, m1: dict) -> list[str]:
    """Precio actual y demora: 1ª fuente last_quote_at; 2ª verificación, última vela de 1 minuto."""
    out = []
    if not q.get("ok"):
        out.append(f"Precio actual: NO — {q.get('error', 'sin respuesta')}")
    else:
        out.append(f"Precio actual: SÍ ({q.get('precio')})")
    d1 = q.get("demora_min") if q.get("ok") else None
    d2 = m1.get("demora_ultima_vela_1min") if m1.get("ok") else None
    out.append("Demora según last_quote_at: " + (f"{d1} min" if d1 is not None else "no medible (campo ausente o consulta fallida)"))
    out.append("Demora según última vela de 1 min (verificación): "
               + (f"{d2} min desde su cierre" if d2 is not None else "no medible (sin velas de 1 min)"))
    if q.get("ok") and q.get("is_market_open") is False:
        out.append("Mercado cerrado al consultar: la demora medida no indica si los datos son en tiempo real; "
                   "repetir con el mercado abierto")
        return out
    ref = d1 if d1 is not None else d2
    if ref is None:
        out.append("Tiempo real o demorado: NO DETERMINADO")
    elif d1 is not None and d2 is not None and abs(d1 - d2) > DISCREPANCY_MIN:
        out.append(f"Tiempo real o demorado: NO CONCLUYENTE (las dos mediciones difieren {abs(d1 - d2):.1f} min)")
    elif ref <= REALTIME_MAX_MIN:
        out.append(f"Tiempo real o demorado: TIEMPO REAL a efectos del sistema (≤ {REALTIME_MAX_MIN:g} min)")
    else:
        out.append(f"Tiempo real o demorado: DEMORADO ≈ {ref} min")
    return out


def conclusions(res: dict) -> list[str]:
    g = lambda k: res.get(k, {})
    out = []
    tipo = g("m5_reciente").get("tipo_producto") or g("cotizacion").get("tipo")
    out.append(f"Clasificación de XAU/USD según la API: {tipo or 'no informada'}")
    out += delay_conclusions(g("cotizacion"), g("m1_reciente"))
    for k, label in (("m5_reciente", "5 min recientes"), ("m1_reciente", "1 min recientes"),
                     ("m5_hace_1_anio", "5 min de hace 1 año"), ("m1_hace_1_anio", "1 min de hace 1 año"),
                     ("m1_hace_30_dias", "1 min de hace 30 días")):
        r = g(k)
        if r.get("ok"):
            out.append(f"{label}: SÍ ({r.get('velas')} velas, {r.get('primera')} → {r.get('ultima')})" if r.get("velas")
                       else f"{label}: respuesta vacía (sin datos para ese período)")
        else:
            out.append(f"{label}: NO — {r.get('error', 'sin respuesta')}"
                       + (" [posible restricción de plan]" if r.get("posible_restriccion_de_plan") else ""))
    for k, label in (("m5_primera", "5 min"), ("m1_primera", "1 min")):
        r = g(k)
        out.append(f"Primer dato disponible {label}: " + (str(r.get("primera_fecha")) if r.get("ok") else f"NO — {r.get('error')}"))
    u0, u1 = g("uso_inicial").get("uso") or {}, g("uso_final").get("uso") or {}
    if u0 and u1:
        k = "daily_usage" if u0.get("daily_usage") is not None else "current_usage"
        try:
            out.append(f"Créditos consumidos por el diagnóstico: {int(u1[k]) - int(u0[k])} "
                       f"(plan: {u1.get('plan_category')}, límite diario {u1.get('plan_daily_limit')})")
        except (TypeError, ValueError, KeyError):
            out.append("No se pudo medir el consumo de créditos")
    return out


def run(api_key: str, fetch=get_json, clock=time.time, sleep=time.sleep, pause: float = PAUSE, log=print) -> dict:
    now = clock()
    results = {}
    steps = plan(now)
    for i, st in enumerate(steps):
        if i:
            sleep(pause)
        params = {**st["params"], "apikey": api_key}
        payload, err = None, None
        try:
            payload = fetch(BASE + st["endpoint"], params)
        except FetchError as e:
            err = str(e).replace(api_key, "***")
        r = analyze(st, payload, err, clock())
        r = json.loads(json.dumps(r, ensure_ascii=False).replace(api_key, "***"))   # la API puede repetir la clave
        results[st["id"]] = r
        log(f"[{i + 1}/{len(steps)}] {st['q']} → {'OK' if r['ok'] else 'ERROR'}")
    report = {"generado": _iso(clock()), "simbolo": SYMBOL, "resultados": results, "conclusiones": conclusions(results),
              "nota": "Diagnóstico de solo lectura. No se guardaron velas ni la clave."}
    text = json.dumps(report, ensure_ascii=False)
    assert api_key not in text, "la clave no debe aparecer en el informe"
    return report


def main(argv=None, input_fn=input) -> int:
    ap = argparse.ArgumentParser(description="Diagnóstico de solo lectura de Twelve Data (XAU/USD)")
    ap.add_argument("--ejecutar", action="store_true", help="realiza las consultas (consume ≈11 créditos)")
    ap.add_argument("--autorizo-consumo-de-creditos", action="store_true", dest="autorizo")
    ap.add_argument("--salida", default="out/diagnostico_twelvedata.json")
    a = ap.parse_args(argv)
    steps = plan(time.time())
    print(f"Diagnóstico Twelve Data v{DIAG_VERSION}")
    print("Plan del diagnóstico (solo lectura, máx. 5 velas por consulta):")
    for i, st in enumerate(steps, 1):
        print(f"  {i:2d}. GET {st['endpoint']:20s} {json.dumps(st['params'], ensure_ascii=False)}  — {st['q']}")
    print(f"Créditos estimados: ≈{len(steps)} de 800 diarios. Duración ≈{int(PAUSE * (len(steps) - 1))} s.")
    if not (a.ejecutar and a.autorizo):
        print("\nMODO SIMULACIÓN: no se realizó ninguna consulta. Para ejecutar se requieren "
              "--ejecutar y --autorizo-consumo-de-creditos.")
        return 0
    load_dotenv()
    key = os.environ.get("TWELVEDATA_API_KEY", "").strip()
    if not key:
        print("Falta TWELVEDATA_API_KEY (en el entorno o en .env). No se realizó ninguna consulta.")
        return 2
    if input_fn("Escribí AUTORIZO para consumir ≈11 créditos de Twelve Data: ").strip() != "AUTORIZO":
        print("Cancelado. No se realizó ninguna consulta.")
        return 1
    rep = run(key)
    os.makedirs(os.path.dirname(os.path.abspath(a.salida)), exist_ok=True)
    with open(a.salida, "w", encoding="utf-8") as fh:
        json.dump(rep, fh, ensure_ascii=False, indent=1)
    print("\nCONCLUSIONES")
    for c in rep["conclusiones"]:
        print(" - " + c)
    print(f"\nInforme completo (sin la clave): {a.salida}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
