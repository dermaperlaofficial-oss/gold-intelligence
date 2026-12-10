"""Evaluación estadística de los rechazos y propuestas basadas en evidencia (v0.4).

Pregunta: ¿cada regla está evitando pérdidas o bloqueando operaciones rentables?

Método (fijado de antemano, no se ajusta mirando los resultados):
  * Atribución: se analizan los experimentos bloqueados por UNA SOLA regla ("bloqueo único"),
    sin contar las puertas de validación. Así el efecto no se mezcla con otras reglas.
  * Medida: resultado neto en R (costos y demora incluidos).
  * Incertidumbre: bootstrap por bloques de DÍAS de trading (las operaciones de un mismo día no son
    independientes), 2000 remuestreos, semilla fija → resultados reproducibles.
  * Comparaciones múltiples: corrección de Holm sobre todas las reglas evaluadas.
  * Muestra mínima: 150 experimentos de bloqueo único (detecta ≈0,25 R con desvío típico ≈1,1 R).
  * Veredictos: "protege" (evita pérdidas), "posible exceso" (bloquea ganancias), o "sin evidencia".
  * Propuestas: sólo para FILTROS y sólo si el exceso se CONFIRMA en un período posterior e
    independiente. Las reglas de RIESGO nunca se proponen para relajar. NADA se aplica solo:
    toda propuesta requiere aprobación humana y una nueva validación.
"""
from __future__ import annotations

import random

from .markethours import trading_day_key
from .risk import RULES

MIN_N = 150
ALPHA = 0.05
BOOT = 2000
SEED = 20261210


def _mean(xs):
    return sum(xs) / len(xs) if xs else 0.0


def block_bootstrap(records: list[dict], b: int = BOOT, seed: int = SEED) -> list[float]:
    """Medias de R remuestreando días completos (con reposición)."""
    days: dict[str, list[float]] = {}
    for r in records:
        days.setdefault(trading_day_key(r["decided_at"]), []).append(r["r"])
    groups = list(days.values())
    if not groups:
        return []
    rng = random.Random(seed)
    out = []
    for _ in range(b):
        sample = [x for _ in groups for x in rng.choice(groups)]
        out.append(_mean(sample))
    return sorted(out)


def describe(records: list[dict]) -> dict:
    rs = [r["r"] for r in records]
    n = len(rs)
    if not n:
        return {"n": 0}
    boots = block_bootstrap(records)
    lo, hi = boots[int(0.025 * len(boots))], boots[int(0.975 * len(boots)) - 1]
    p_pos = sum(1 for m in boots if m <= 0) / len(boots)   # H1: media > 0
    p_neg = sum(1 for m in boots if m >= 0) / len(boots)   # H1: media < 0
    srt = sorted(rs)
    return {"n": n, "days": len({trading_day_key(r["decided_at"]) for r in records}),
            "mean_r": round(_mean(rs), 4), "median_r": round(srt[n // 2], 4),
            "win_rate": round(sum(1 for x in rs if x > 0) / n * 100, 1),
            "ci95": [round(lo, 4), round(hi, 4)], "p_pos": p_pos, "p_neg": p_neg}


def holm(pvals: dict[str, float]) -> dict[str, float]:
    items = sorted(pvals.items(), key=lambda kv: kv[1])
    m, out, running = len(items), {}, 0.0
    for i, (k, p) in enumerate(items):
        running = max(running, min(1.0, (m - i) * p))
        out[k] = running
    return out


def evaluate(records: list[dict], state: dict | None = None, now: int | None = None, min_n: int = MIN_N) -> dict:
    """Devuelve el informe por regla y las propuestas. `state` guarda el historial de propuestas."""
    state = dict(state or {})
    closed = [r for r in records if r.get("status") == "cerrada" and r.get("r") is not None]
    by_code: dict[str, list[dict]] = {}
    for r in closed:
        if r.get("unique_code"):
            by_code.setdefault(r["unique_code"], []).append(r)
    only_validation = [r for r in closed if not r.get("effective_codes")]

    rows = {}
    for code, recs in by_code.items():
        rows[code] = {"code": code, "category": RULES.get(code, ("otro", code))[0],
                      "name": RULES.get(code, ("", code))[1], **describe(recs)}
    tested = {c: v for c, v in rows.items() if v["n"] >= min_n}
    adj_pos = holm({c: v["p_pos"] for c, v in tested.items()})
    adj_neg = holm({c: v["p_neg"] for c, v in tested.items()})

    proposals_hist = state.get("proposals", {})
    proposals = []
    for code, v in rows.items():
        cat = v["category"]
        if v["n"] < min_n:
            v["verdict"] = f"evidencia insuficiente ({v['n']}/{min_n})"
            continue
        v["p_pos_holm"], v["p_neg_holm"] = round(adj_pos[code], 4), round(adj_neg[code], 4)
        if adj_neg[code] < ALPHA:
            v["verdict"] = "protege: las operaciones que bloqueó habrían perdido"
        elif adj_pos[code] < ALPHA:
            if cat == "riesgo":
                v["verdict"] = "habría ganado, pero es una regla de RIESGO: no se ajusta (sólo informativo)"
            elif cat == "validación":
                v["verdict"] = "habría ganado: revisar con una nueva validación fuera de muestra"
            else:
                v["verdict"] = "posible exceso de restricción"
                h = proposals_hist.get(code)
                if not h:
                    proposals_hist[code] = {"first_seen": now, "stats": {k: v[k] for k in ("n", "mean_r", "ci95")}}
                    status = "pendiente de confirmación en un período posterior"
                else:
                    later = [r for r in by_code[code] if now is None or r["decided_at"] > (h["first_seen"] or 0)]
                    dl = describe(later)
                    if dl.get("n", 0) >= min_n and dl["ci95"][0] > 0:
                        status = "CONFIRMADA: lista para revisión humana"
                    else:
                        status = f"pendiente de confirmación ({dl.get('n', 0)}/{min_n} experimentos nuevos)"
                proposals.append({
                    "code": code, "name": v["name"], "status": status,
                    "text": (f"Revisar «{v['name']}»: las oportunidades bloqueadas sólo por esta regla habrían dado "
                             f"{v['mean_r']:+.2f} R de media (IC95 {v['ci95'][0]:+.2f} a {v['ci95'][1]:+.2f}, n={v['n']}). "
                             "No se aplica automáticamente: requiere confirmación, aprobación humana y nueva validación."),
                })
        else:
            v["verdict"] = "sin diferencia significativa"
    state["proposals"] = proposals_hist
    return {
        "rows": sorted(rows.values(), key=lambda v: -v["n"]),
        "only_validation": describe(only_validation),
        "closed": len(closed),
        "min_n": min_n,
        "proposals": proposals,
        "method": "bloqueo único · R neto con costos y demora · bootstrap por días (2000) · Holm · n≥150",
        "auto_changes": False,   # el sistema NUNCA modifica sus reglas por sí mismo
    }, state
