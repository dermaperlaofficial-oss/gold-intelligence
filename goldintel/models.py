"""Estructuras de datos básicas."""
from __future__ import annotations

from dataclasses import dataclass, field, asdict

LONG = 1
SHORT = -1


def side_name(side: int) -> str:
    return "COMPRA" if side == LONG else "VENTA"


@dataclass
class Candle:
    ts: int          # inicio de la vela, epoch segundos UTC
    o: float
    h: float
    l: float
    c: float
    v: float = 0.0
    # Origen OBLIGATORIO (sin valor por defecto): ver provenance.py
    src: str = field(kw_only=True)
    fetched_at: int = field(kw_only=True)   # cuándo se obtuvo/generó (epoch UTC)


@dataclass
class Signal:
    strategy: str
    side: int
    ts: int               # momento de la decisión (cierre de vela)
    ref_price: float      # precio medio de referencia al decidir
    stop: float
    target: float
    reason: str
    max_hold_sec: int
    close_eod: bool = False


@dataclass
class Position:
    id: int
    strategy: str
    side: int
    units: float
    entry_ts: int
    entry_price: float
    stop: float
    target: float
    risk_usd: float
    reason: str
    max_hold_sec: int
    close_eod: bool
    spread_entry: float
    slip_entry: float
    data_source: str = ""

    def to_dict(self):
        return asdict(self)


@dataclass
class Trade:
    id: int
    strategy: str
    side: int
    units: float
    entry_ts: int
    entry_price: float
    exit_ts: int
    exit_price: float
    exit_reason: str
    stop: float
    target: float
    gross_pnl: float
    spread_cost: float
    slippage_cost: float
    commission: float
    swap: float
    net_pnl: float
    risk_usd: float
    r_multiple: float
    reason: str
    data_source: str = ""        # origen de la vela de entrada
    exit_data_source: str = ""   # origen de la vela de salida
    cost_origin: str = ""        # ESTIMADO o BROKER
    account_mode: str = ""       # broker o fraccional

    def to_dict(self):
        return asdict(self)


@dataclass
class Decision:
    ts: int
    kind: str          # SEÑAL, ORDEN, ENTRADA, SALIDA, RECHAZO, BLOQUEO, INFO, ESTRATEGIA
    strategy: str
    message: str
    data: dict = field(default_factory=dict)

    def to_dict(self):
        return asdict(self)
