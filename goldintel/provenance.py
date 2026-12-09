"""Origen de los datos (obligatorio en cada vela, operación y resultado).

Formato de `src`:  "<tipo>|<proveedor>|<detalle>"
  real       — descargado de un proveedor con registro verificable (p. ej. Twelve Data).
  external   — CSV de origen no verificado por el sistema (se registra su SHA-256).
  synthetic  — generado al azar para pruebas/demostración. NUNCA puede entrar al
               paper trading ni a la base de datos real.
"""
from __future__ import annotations

REAL = "real"
EXTERNAL = "external"
SYNTHETIC = "synthetic"
KINDS = (REAL, EXTERNAL, SYNTHETIC)

LABEL = {REAL: "REAL (proveedor verificado)", EXTERNAL: "EXTERNO (CSV no verificado)",
         SYNTHETIC: "SINTÉTICO (no son precios reales)"}


class ProvenanceError(ValueError):
    pass


def make(kind: str, provider: str, detail: str) -> str:
    if kind not in KINDS:
        raise ProvenanceError(f"tipo de origen desconocido: {kind!r}")
    for part in (provider, detail):
        if not part or "|" in part:
            raise ProvenanceError(f"parte de origen inválida: {part!r}")
    return f"{kind}|{provider}|{detail}"


def kind_of(src: str) -> str:
    if not isinstance(src, str) or src.count("|") < 2:
        raise ProvenanceError(f"origen ausente o mal formado: {src!r}")
    k = src.split("|", 1)[0]
    if k not in KINDS:
        raise ProvenanceError(f"tipo de origen desconocido: {k!r}")
    return k


def check_uniform(candles) -> str | None:
    """Devuelve el tipo común de las velas. Error si falta el origen o si se mezclan tipos."""
    kinds = set()
    for c in candles:
        kinds.add(kind_of(c.src))
        if not isinstance(c.fetched_at, int) or c.fetched_at <= 0:
            raise ProvenanceError(f"vela sin timestamp de obtención ({c.ts})")
    if len(kinds) > 1:
        raise ProvenanceError(f"no se pueden mezclar orígenes de datos: {sorted(kinds)}")
    return kinds.pop() if kinds else None


def assert_not_synthetic(candles, where: str) -> None:
    for c in candles:
        if kind_of(c.src) == SYNTHETIC:
            raise ProvenanceError(f"Datos sintéticos rechazados en {where}")


def assert_real(candles, where: str) -> None:
    for c in candles:
        if kind_of(c.src) != REAL:
            raise ProvenanceError(f"{where} sólo acepta datos REALES de un proveedor verificado (recibido {c.src!r})")
