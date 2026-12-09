"""Configuración del sistema.

Los límites de riesgo son INMUTABLES en tiempo de ejecución:
  * `RiskLimits` es un dataclass congelado: modificarlo lanza una excepción.
  * `HARD_CAPS` define topes duros. Sólo pueden cambiarse editando este archivo
    (revisión humana). Ningún módulo de análisis/estrategia puede elevarlos;
    la configuración sólo puede hacerlos MÁS estrictos.
"""
from __future__ import annotations

import math
import os
from dataclasses import dataclass, field
from types import MappingProxyType

HARD_CAPS = MappingProxyType({
    "risk_per_trade_pct": 0.25,       # % del capital por operación
    "daily_loss_pct": 0.5,            # % pérdida diaria máxima
    "weekly_loss_pct": 1.5,           # % pérdida semanal máxima
    "max_open_positions": 1,
    "max_consecutive_losses": 3,      # tras N pérdidas seguidas: pausa hasta el próximo día
    "max_trades_per_day": 4,
    "max_total_drawdown_pct": 5.0,    # cortacircuitos: detiene todo hasta revisión humana
    "max_spread_mult": 2.0,           # no entrar con spread > 2× el normal
    "loss_overrun_tolerance": 0.10,   # pérdida > 110% de lo planificado: pausa del día
    "max_cost_to_risk": 0.30,
    "fundamental_veto": 0.5,
})
MIN_NET_REWARD_RISK = 1.2             # piso (sólo puede subirse)


class ConfigError(ValueError):
    pass


@dataclass(frozen=True)
class RiskLimits:
    initial_capital: float = 1000.0
    risk_per_trade_pct: float = 0.25
    daily_loss_pct: float = 0.5
    weekly_loss_pct: float = 1.5
    max_open_positions: int = 1
    max_consecutive_losses: int = 3
    max_trades_per_day: int = 4
    max_total_drawdown_pct: float = 5.0
    max_spread_mult: float = 2.0
    loss_overrun_tolerance: float = 0.10
    max_cost_to_risk: float = 0.30
    fundamental_veto: float = 0.5
    min_net_reward_risk: float = 1.2

    def __post_init__(self):
        if not (isinstance(self.initial_capital, (int, float)) and math.isfinite(self.initial_capital)
                and self.initial_capital > 0):
            raise ConfigError("El capital inicial debe ser un número positivo")
        for key, cap in HARD_CAPS.items():
            value = getattr(self, key)
            if not isinstance(value, (int, float)) or not math.isfinite(value) or not (0 < value <= cap):
                raise ConfigError(f"{key}={value} fuera del rango permitido (0, {cap}]")
        if self.min_net_reward_risk < MIN_NET_REWARD_RISK:
            raise ConfigError(f"min_net_reward_risk no puede ser menor a {MIN_NET_REWARD_RISK}")

    @property
    def risk_per_trade(self) -> float:
        return self.risk_per_trade_pct / 100.0

    @property
    def daily_loss(self) -> float:
        return self.daily_loss_pct / 100.0

    @property
    def weekly_loss(self) -> float:
        return self.weekly_loss_pct / 100.0


BROKER = "broker"
FRACTIONAL = "fraccional"


@dataclass(frozen=True)
class Instrument:
    """Contrato XAU/USD. 1 lote = 100 oz.

    mode="broker": tamaños que un broker real admite (lote mínimo >= 0,001; por defecto 0,01 = 1 oz).
    mode="fraccional": simulación TEÓRICA con fracciones de onza; no es ejecutable en un broker.
    """
    symbol: str = "XAU/USD"
    oz_per_lot: float = 100.0
    min_lot: float = 0.01
    lot_step: float = 0.01
    mode: str = BROKER

    def __post_init__(self):
        for k in ("oz_per_lot", "min_lot", "lot_step"):
            v = getattr(self, k)
            if not isinstance(v, (int, float)) or not math.isfinite(v) or v <= 0:
                raise ConfigError(f"{k} debe ser un número positivo (recibido {v!r})")
        if self.mode not in (BROKER, FRACTIONAL):
            raise ConfigError(f"modo de instrumento desconocido: {self.mode!r}")
        if self.lot_step > self.min_lot * (1 + 1e-9):
            raise ConfigError("lot_step no puede ser mayor que min_lot")
        ratio = self.min_lot / self.lot_step
        if abs(ratio - round(ratio)) > 1e-6:
            raise ConfigError("min_lot debe ser múltiplo de lot_step")
        if self.mode == BROKER and not (0.001 - 1e-12 <= self.min_lot <= 1.0):
            raise ConfigError("En modo broker el lote mínimo debe estar entre 0,001 y 1")

    @property
    def min_units(self) -> float:
        return self.min_lot * self.oz_per_lot

    @property
    def unit_step(self) -> float:
        return self.lot_step * self.oz_per_lot


# Simulación fraccional (teórica, 0,001 oz). También se usa para medir estrategias en R.
FRACTIONAL_INSTRUMENT = Instrument(min_lot=0.00001, lot_step=0.00001, mode=FRACTIONAL)
RESEARCH_INSTRUMENT = FRACTIONAL_INSTRUMENT

ESTIMATED = "ESTIMADO"
BROKER_COSTS = "BROKER"
COST_FIELDS = {
    "spread": "COST_SPREAD",
    "commission_per_lot_rt": "COST_COMMISSION_PER_LOT",
    "slippage_entry": "COST_SLIPPAGE_ENTRY",
    "slippage_stop": "COST_SLIPPAGE_STOP",
    "slippage_market_exit": "COST_SLIPPAGE_EXIT",
    "swap_long_per_oz_night": "COST_SWAP_LONG",
    "swap_short_per_oz_night": "COST_SWAP_SHORT",
}


@dataclass(frozen=True)
class CostModel:
    """Costos por onza.

    origin="ESTIMADO": supuestos genéricos y conservadores elegidos para la simulación.
        NO provienen de ningún broker. Deben reemplazarse por los reales.
    origin="BROKER": valores tomados de la especificación de un broker; exige `reference`
        (p. ej. "Broker X, ficha de contrato XAUUSD consultada 2026-12-09").
    """
    spread: float = 0.30
    rollover_spread_mult: float = 3.0
    news_spread_mult: float = 2.0
    commission_per_lot_rt: float = 7.0
    slippage_entry: float = 0.10
    slippage_stop: float = 0.25
    slippage_market_exit: float = 0.10
    swap_long_per_oz_night: float = -0.40
    swap_short_per_oz_night: float = -0.10
    triple_swap_weekday: int = 2
    origin: str = ESTIMATED
    reference: str = "Supuestos genéricos de GOLD INTELLIGENCE (no son de ningún broker)"

    def __post_init__(self):
        for k in ("spread", "commission_per_lot_rt", "slippage_entry", "slippage_stop", "slippage_market_exit"):
            v = getattr(self, k)
            if not isinstance(v, (int, float)) or not math.isfinite(v) or v < 0:
                raise ConfigError(f"Costo {k} inválido: {v!r} (debe ser >= 0)")
        if self.spread <= 0:
            raise ConfigError("El spread debe ser positivo")
        for k in ("swap_long_per_oz_night", "swap_short_per_oz_night"):
            v = getattr(self, k)
            if not isinstance(v, (int, float)) or not math.isfinite(v):
                raise ConfigError(f"Costo {k} inválido: {v!r}")
        for k in ("rollover_spread_mult", "news_spread_mult"):
            if getattr(self, k) < 1:
                raise ConfigError(f"{k} no puede ser menor a 1")
        if self.origin not in (ESTIMATED, BROKER_COSTS):
            raise ConfigError("COST_ORIGIN debe ser ESTIMADO o BROKER")
        if self.origin == BROKER_COSTS and len(self.reference.strip()) < 10:
            raise ConfigError("Con COST_ORIGIN=BROKER hay que indicar COST_REFERENCE (broker, documento y fecha)")


def _num(e: dict, key: str, default):
    raw = e.get(key)
    if raw is None or str(raw).strip() == "":
        return default
    try:
        v = float(raw)
    except ValueError as ex:
        raise ConfigError(f"{key}={raw!r} no es un número") from ex
    if not math.isfinite(v):
        raise ConfigError(f"{key}={raw!r} no es finito")
    return v


def costs_from_env(e: dict) -> CostModel:
    origin = (e.get("COST_ORIGIN") or ESTIMATED).strip().upper()
    if origin == BROKER_COSTS:
        missing = [env for env in COST_FIELDS.values() if not str(e.get(env, "")).strip()]
        if missing:
            raise ConfigError("Con COST_ORIGIN=BROKER todos los costos deben venir del broker. Faltan: "
                              + ", ".join(missing))
    base = CostModel()
    kw = {f: _num(e, env, getattr(base, f)) for f, env in COST_FIELDS.items()}
    ref = e.get("COST_REFERENCE") or (base.reference if origin == ESTIMATED else "")
    if origin == ESTIMATED and any(str(e.get(env, "")).strip() for env in COST_FIELDS.values()):
        ref = "Supuestos ajustados por el usuario (no verificados contra un broker)"
    return CostModel(**kw, origin=origin, reference=ref)


@dataclass(frozen=True)
class Settings:
    db_path: str = "data/gold.db"
    host: str = "0.0.0.0"
    port: int = 8000
    dashboard_token: str = ""
    twelvedata_api_key: str = ""
    fred_api_key: str = ""
    telegram_bot_token: str = ""
    telegram_chat_id: str = ""
    panel_key: str = ""
    poll_seconds: int = 150
    execution_latency_sec: int = 600   # demora modelada en backtest: ~5 min de datos + ~5 min de ejecución del bot
    td_daily_budget: int = 700
    td_per_minute: int = 7
    require_calendar: bool = True
    news_blackout_minutes: int = 30
    limits: RiskLimits = field(default_factory=RiskLimits)
    instrument: Instrument = field(default_factory=Instrument)   # modo broker
    costs: CostModel = field(default_factory=CostModel)

    @staticmethod
    def from_env(env: dict | None = None) -> "Settings":
        e = dict(os.environ if env is None else env)
        min_lot = _num(e, "MIN_LOT", 0.01)
        inst = Instrument(min_lot=min_lot, lot_step=_num(e, "LOT_STEP", min_lot), mode=BROKER)
        limits = RiskLimits(initial_capital=_num(e, "INITIAL_CAPITAL", 1000.0))
        budget = int(_num(e, "TD_DAILY_BUDGET", 700))
        per_min = int(_num(e, "TD_PER_MINUTE", 7))
        if not (1 <= budget <= 790):
            raise ConfigError("TD_DAILY_BUDGET debe estar entre 1 y 790 (el plan gratuito permite 800)")
        if not (1 <= per_min <= 7):
            raise ConfigError("TD_PER_MINUTE debe estar entre 1 y 7 (el plan gratuito permite 8)")
        return Settings(
            db_path=e.get("DB_PATH", "data/gold.db"),
            host=e.get("HOST", "0.0.0.0"),
            port=int(_num(e, "PORT", 8000)),
            dashboard_token=e.get("DASHBOARD_TOKEN", ""),
            twelvedata_api_key=e.get("TWELVEDATA_API_KEY", ""),
            fred_api_key=e.get("FRED_API_KEY", ""),
            telegram_bot_token=e.get("TELEGRAM_BOT_TOKEN", "").strip(),
            telegram_chat_id=e.get("TELEGRAM_CHAT_ID", "").strip(),
            panel_key=e.get("PANEL_KEY", ""),
            poll_seconds=max(150, int(_num(e, "POLL_SECONDS", 150))),
            td_daily_budget=budget,
            execution_latency_sec=max(300, int(_num(e, "EXECUTION_LATENCY_SEC", 600))),
            td_per_minute=per_min,
            require_calendar=str(e.get("REQUIRE_CALENDAR", "true")).lower() != "false",
            news_blackout_minutes=int(_num(e, "NEWS_BLACKOUT_MINUTES", 30)),
            limits=limits,
            instrument=inst,
            costs=costs_from_env(e),
        )


FORBIDDEN_ENV_HINTS = ("BROKER_", "MT5_", "MT4_", "PASSWORD", "OANDA", "ACCOUNT_ID", "SECRET")


def load_dotenv(path: str = ".env") -> None:
    """Carga un .env simple (KEY=VALUE). Rechaza credenciales de broker."""
    if not os.path.exists(path):
        return
    with open(path, encoding="utf-8") as fh:
        for raw in fh:
            line = raw.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            key = key.strip()
            value = value.split(" #", 1)[0].split("\t#", 1)[0]   # comentarios al final de la línea
            if any(h in key.upper() for h in FORBIDDEN_ENV_HINTS):
                raise ConfigError(
                    f"{key}: esta versión no admite credenciales de broker. Elimínala del .env.")
            os.environ.setdefault(key, value.strip().strip('"').strip("'"))
