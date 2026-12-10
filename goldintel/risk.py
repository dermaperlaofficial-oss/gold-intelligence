"""Protecciones de riesgo (capa independiente y con poder de veto).

Ninguna estrategia ni módulo de análisis puede abrir una operación sin pasar
por `RiskGuard.evaluate_entry`. Las estrategias sólo producen señales; no ven
la cuenta ni el guardián. Los límites vienen de `RiskLimits` (inmutable).
Ante cualquier condición dudosa la respuesta es NO operar.

Reglas (todas acumulativas):
  * Riesgo por operación: 0,25% de min(capital actual, capital inicial) — no crece con ganancias.
  * Pérdida diaria/semanal: presupuesto restante; una operación nunca puede superarlo.
  * Una sola operación abierta. Sin martingala ni promediado.
  * Máx. 3 pérdidas seguidas por día y máx. 4 operaciones por día.
  * Si una pérdida supera en >10% lo planificado (gap): pausa hasta el próximo día.
  * Cortacircuitos: drawdown >= 5% del capital inicial detiene todo hasta revisión humana.
  * Spread > 2× normal, costos > 30% del riesgo o beneficio/riesgo neto < 1,2: no se entra.
  * Datos dudosos, mercado cerrado, noticias, anomalías, errores, estrategia no validada: no se entra.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field

from .config import Instrument, RiskLimits
from .costs import Costs
from .markethours import trading_day_key, trading_week_key
from .models import Signal

EPS = 1e-9

# Catálogo de reglas. Categorías:
#   riesgo   — límites de riesgo: NUNCA se ajustan por evidencia (no se puede aumentar el riesgo).
#   datos    — sin datos/mercado válidos el resultado no es evaluable (no se simula lo que no podía ocurrir).
#   filtro   — filtros de calidad: se evalúan con el seguimiento de rechazos; cualquier cambio requiere
#              evidencia estadística, confirmación en otro período y aprobación humana.
#   validación — puertas de validación: sólo cambian con una nueva validación fuera de muestra.
RULES = {
    "KILL": ("riesgo", "Interruptor manual"), "BREAKER": ("riesgo", "Cortacircuitos"),
    "LOSS_OVERRUN": ("riesgo", "Pérdida mayor a la planificada"), "CONSECUTIVE_LOSSES": ("riesgo", "Pérdidas seguidas"),
    "TRADES_PER_DAY": ("riesgo", "Operaciones por día"), "MAX_POSITIONS": ("riesgo", "Posiciones abiertas"),
    "DAILY_LOSS": ("riesgo", "Pérdida diaria"), "WEEKLY_LOSS": ("riesgo", "Pérdida semanal"),
    "MIN_SIZE": ("riesgo", "Tamaño mínimo del broker"), "SIZE_ERROR": ("riesgo", "Error de tamaño"),
    "OPERATIONAL": ("datos", "Error operativo"), "DATA": ("datos", "Calidad de datos"),
    "MARKET_CLOSED": ("datos", "Mercado cerrado"), "STOP_INVALID": ("datos", "Stop inválido"),
    "TARGET_INVALID": ("datos", "Objetivo inválido"), "EXPIRED": ("datos", "Orden vencida"),
    "ABNORMAL": ("filtro", "Shock de precio / volatilidad"), "NEWS": ("filtro", "Ventana de noticias"),
    "CALENDAR": ("filtro", "Calendario no disponible"), "FUNDAMENTAL": ("filtro", "Veto fundamental"),
    "SPREAD": ("filtro", "Spread ampliado"), "COSTS": ("filtro", "Costos sobre riesgo"),
    "REWARD_RISK": ("filtro", "Beneficio/riesgo mínimo"),
    "NOT_VALIDATED": ("validación", "Estrategia no validada"), "DEGRADED": ("validación", "Estrategia deteriorada"),
}


@dataclass
class GuardContext:
    """Estado operativo en el momento de decidir. Por defecto todo 'OK'."""
    data_ok: bool = True
    data_issues: list = field(default_factory=list)
    market_open: bool = True
    abnormal: bool = False
    abnormal_reason: str = ""
    news_blackout: bool = False
    news_reason: str = ""
    calendar_ok: bool = True
    strategy_validated: bool = True
    strategy_degraded: bool = False
    operational_error: str | None = None
    fundamental_bias: float | None = None
    short_term: bool = False   # scalping/intradía: requiere calendario disponible


@dataclass
class Account:
    initial: float
    equity: float = 0.0
    peak: float = 0.0
    max_dd_usd: float = 0.0
    max_dd_pct: float = 0.0
    day_key: str = ""
    day_start_equity: float = 0.0
    day_pnl: float = 0.0
    day_trades: int = 0
    consec_losses: int = 0
    halted_day: str = ""
    halted_reason: str = ""
    week_key: str = ""
    week_start_equity: float = 0.0
    week_pnl: float = 0.0
    breaker: bool = False
    breaker_reason: str = ""

    def __post_init__(self):
        if self.equity == 0.0:
            self.equity = self.initial
        self.peak = max(self.peak, self.equity)
        # Presupuestos válidos desde el primer momento (antes de procesar la primera vela)
        self.day_start_equity = self.day_start_equity or self.equity
        self.week_start_equity = self.week_start_equity or self.equity

    def roll(self, ts: int) -> None:
        dk, wk = trading_day_key(ts), trading_week_key(ts)
        if dk != self.day_key:
            self.day_key, self.day_start_equity, self.day_pnl = dk, self.equity, 0.0
            self.day_trades, self.consec_losses = 0, 0
        if wk != self.week_key:
            self.week_key, self.week_start_equity, self.week_pnl = wk, self.equity, 0.0

    def on_entry(self, ts: int) -> None:
        self.roll(ts)
        self.day_trades += 1

    def apply(self, net: float, ts: int, max_total_dd_pct: float | None = None) -> None:
        self.roll(ts)
        self.equity += net
        self.day_pnl += net
        self.week_pnl += net
        self.consec_losses = self.consec_losses + 1 if net < 0 else 0
        self.peak = max(self.peak, self.equity)
        dd = self.peak - self.equity
        self.max_dd_usd = max(self.max_dd_usd, dd)
        self.max_dd_pct = max(self.max_dd_pct, dd / self.peak * 100 if self.peak > 0 else 0)
        if max_total_dd_pct is not None and not self.breaker:
            drop = (self.peak - self.equity) / self.initial * 100
            if drop >= max_total_dd_pct - EPS:
                self.breaker = True
                self.breaker_reason = (f"Drawdown de {drop:.2f}% del capital inicial (límite {max_total_dd_pct}%). "
                                       "Requiere revisión humana: python -m goldintel reset-breaker")

    def to_dict(self):
        return dict(self.__dict__)

    @staticmethod
    def from_dict(d: dict) -> "Account":
        a = Account(initial=d["initial"])
        a.__dict__.update(d)
        return a


@dataclass
class GuardResult:
    ok: bool
    reasons: list
    units: float = 0.0
    risk_usd: float = 0.0
    loss_per_unit: float = 0.0
    cost_per_unit: float = 0.0
    net_rr: float = 0.0
    codes: list = field(default_factory=list)   # un código por motivo (ver RULES)


class RiskGuard:
    def __init__(self, limits: RiskLimits, instrument: Instrument, costs: Costs):
        self.limits = limits
        self.inst = instrument
        self.costs = costs
        self.kill_switch = False

    # ---- presupuestos -------------------------------------------------
    def risk_base(self, acc: Account) -> float:
        """El riesgo nunca crece con las ganancias: base = min(capital actual, capital inicial)."""
        return min(acc.equity, acc.initial)

    def per_trade_usd(self, acc: Account) -> float:
        return self.risk_base(acc) * self.limits.risk_per_trade

    def daily_limit_usd(self, acc: Account) -> float:
        return min(acc.day_start_equity, acc.initial) * self.limits.daily_loss

    def weekly_limit_usd(self, acc: Account) -> float:
        return min(acc.week_start_equity, acc.initial) * self.limits.weekly_loss

    def remaining_budget(self, acc: Account) -> tuple[float, float]:
        day = self.daily_limit_usd(acc) + min(acc.day_pnl, 0.0)
        week = self.weekly_limit_usd(acc) + min(acc.week_pnl, 0.0)
        return day, week

    def round_units(self, units: float) -> float:
        step = self.inst.unit_step
        return math.floor(units / step + EPS) * step

    # ---- bloqueos de cuenta ---------------------------------------------
    def account_block_items(self, acc: Account) -> list[tuple[str, str]]:
        L = self.limits
        out = []
        if acc.breaker:
            out.append(("BREAKER", f"Cortacircuitos activado: {acc.breaker_reason}"))
        if acc.halted_day and acc.halted_day == acc.day_key:
            out.append(("LOSS_OVERRUN", f"Pausa hasta el próximo día: {acc.halted_reason}"))
        if acc.consec_losses >= L.max_consecutive_losses:
            out.append(("CONSECUTIVE_LOSSES", f"{acc.consec_losses} pérdidas seguidas hoy (máximo {L.max_consecutive_losses}): "
                        "pausa hasta el próximo día"))
        if acc.day_trades >= L.max_trades_per_day:
            out.append(("TRADES_PER_DAY", f"Máximo de {L.max_trades_per_day} operaciones por día alcanzado"))
        return out

    def account_blocks(self, acc: Account) -> list[str]:
        return [t for _, t in self.account_block_items(acc)]

    # ---- estado de protecciones (para el panel) ------------------------
    def status(self, acc: Account, ctx: GuardContext, open_positions: int, ts: int | None = None) -> list[dict]:
        L = self.limits
        day_rem, week_rem = self.remaining_budget(acc)
        per_trade = self.per_trade_usd(acc)
        spread_ok, spread_txt = True, "Normal"
        if ts is not None:
            s = self.costs.spread_at(ts, ctx.news_blackout)
            spread_ok = s <= self.costs.m.spread * L.max_spread_mult + EPS
            spread_txt = f"{s:.2f} USD/oz (máx. {self.costs.m.spread * L.max_spread_mult:.2f})"
        drop = (acc.peak - acc.equity) / acc.initial * 100
        items = [
            ("Interruptor manual", not self.kill_switch,
             "Nuevas entradas detenidas manualmente" if self.kill_switch else "Inactivo"),
            ("Cortacircuitos (drawdown total)", not acc.breaker,
             acc.breaker_reason or f"Drawdown actual {drop:.2f}% de {L.max_total_drawdown_pct}% permitido"),
            ("Errores operativos", ctx.operational_error is None, ctx.operational_error or "Sin errores"),
            ("Calidad y origen de datos", ctx.data_ok,
             "; ".join(ctx.data_issues) if ctx.data_issues else "Datos completos, actualizados y con origen verificado"),
            ("Mercado abierto", ctx.market_open, "Abierto" if ctx.market_open else "Cerrado"),
            ("Condiciones normales", not ctx.abnormal, ctx.abnormal_reason or "Volatilidad normal"),
            ("Spread", spread_ok, spread_txt),
            ("Ventana de noticias", not ctx.news_blackout, ctx.news_reason or "Sin eventos de alto impacto cercanos"),
            ("Calendario económico", ctx.calendar_ok, "Disponible" if ctx.calendar_ok else "No disponible"),
            ("Estrategia validada", ctx.strategy_validated and not ctx.strategy_degraded,
             "Deterioro detectado" if ctx.strategy_degraded else
             ("Validada fuera de muestra" if ctx.strategy_validated else "Ninguna estrategia superó la validación")),
            ("Posiciones abiertas", open_positions < L.max_open_positions, f"{open_positions}/{L.max_open_positions}"),
            ("Pérdidas seguidas", acc.consec_losses < L.max_consecutive_losses,
             f"{acc.consec_losses}/{L.max_consecutive_losses} hoy"),
            ("Operaciones del día", acc.day_trades < L.max_trades_per_day, f"{acc.day_trades}/{L.max_trades_per_day}"),
            ("Pérdida mayor a la planificada", not (acc.halted_day and acc.halted_day == acc.day_key),
             acc.halted_reason if acc.halted_day == acc.day_key and acc.halted_day else "Sin excesos"),
            ("Pérdida diaria", day_rem > per_trade * 0.05,
             f"Disponible USD {max(day_rem, 0):.2f} de {self.daily_limit_usd(acc):.2f} ({L.daily_loss_pct}%)"),
            ("Pérdida semanal", week_rem > per_trade * 0.05,
             f"Disponible USD {max(week_rem, 0):.2f} de {self.weekly_limit_usd(acc):.2f} ({L.weekly_loss_pct}%)"),
            ("Riesgo por operación", True,
             f"Máx. USD {per_trade:.2f} ({L.risk_per_trade_pct}% de min(capital, inicial)) — sin martingala"),
        ]
        return [{"name": n, "ok": bool(ok), "detail": d} for n, ok, d in items]

    # ---- decisión de entrada --------------------------------------------
    def evaluate_entry(self, acc: Account, sig: Signal, entry_price: float,
                       ctx: GuardContext, open_positions: int) -> GuardResult:
        reasons: list[str] = []
        codes: list[str] = []

        def add(code: str, text: str) -> None:   # el código sólo etiqueta el motivo; no cambia la regla
            codes.append(code)
            reasons.append(text)
        L = self.limits
        if self.kill_switch:
            add("KILL", "Interruptor manual activo: nuevas entradas detenidas")
        for code, text in self.account_block_items(acc):
            add(code, text)
        if ctx.operational_error:
            add("OPERATIONAL", f"Incertidumbre operativa: {ctx.operational_error}")
        if not ctx.data_ok:
            add("DATA", "Datos incompletos o dudosos: " + ("; ".join(ctx.data_issues) or "sin detalle"))
        if not ctx.market_open:
            add("MARKET_CLOSED", "Mercado cerrado")
        if ctx.abnormal:
            add("ABNORMAL", f"Condición anormal: {ctx.abnormal_reason}")
        if ctx.news_blackout:
            add("NEWS", f"Ventana de noticias de alto impacto: {ctx.news_reason}")
        if ctx.short_term and not ctx.calendar_ok:
            add("CALENDAR", "Calendario económico no disponible (requerido para scalping/intradía)")
        if not ctx.strategy_validated:
            add("NOT_VALIDATED", "La estrategia no superó la validación fuera de muestra")
        if ctx.strategy_degraded:
            add("DEGRADED", "Rendimiento reciente de la estrategia deteriorado: suspendida")
        if open_positions >= L.max_open_positions:
            add("MAX_POSITIONS", f"Ya hay {open_positions} operación(es) abierta(s); máximo {L.max_open_positions}")
        if ctx.fundamental_bias is not None and sig.side * ctx.fundamental_bias <= -L.fundamental_veto:
            add("FUNDAMENTAL", f"La señal contradice el sesgo fundamental ({ctx.fundamental_bias:+.2f})")
        spread_now = self.costs.spread_at(sig.ts, ctx.news_blackout)
        if spread_now > self.costs.m.spread * L.max_spread_mult + EPS:
            add("SPREAD", f"Spread ampliado {spread_now:.2f} > {L.max_spread_mult}× el normal")

        stop_dist = (entry_price - sig.stop) * sig.side
        reward_dist = (sig.target - entry_price) * sig.side
        if stop_dist <= 0:
            add("STOP_INVALID", "Stop inválido (del lado equivocado del precio de entrada)")
            return GuardResult(False, reasons, codes=codes)
        if reward_dist <= 0:
            add("TARGET_INVALID", "Objetivo inválido (ya alcanzado o del lado equivocado)")
            return GuardResult(False, reasons, codes=codes)

        comm = self.costs.commission_per_unit()
        swap_risk = self.costs.worst_swap_per_unit(sig.side, sig.ts, sig.max_hold_sec, sig.close_eod)
        loss_per_unit = stop_dist + self.costs.m.slippage_stop + comm + swap_risk
        cost_per_unit = self.costs.round_trip_cost_per_unit(sig.ts, ctx.news_blackout) + swap_risk
        net_rr = (reward_dist - comm - swap_risk) / loss_per_unit
        if cost_per_unit / loss_per_unit > L.max_cost_to_risk:
            add("COSTS", f"Costos demasiado altos: {cost_per_unit/loss_per_unit:.0%} de la pérdida máxima "
                           f"(límite {L.max_cost_to_risk:.0%})")
        if net_rr < L.min_net_reward_risk:
            add("REWARD_RISK", f"Relación beneficio/riesgo neta {net_rr:.2f} < mínimo {L.min_net_reward_risk}")

        per_trade = self.per_trade_usd(acc)
        day_rem, week_rem = self.remaining_budget(acc)
        if day_rem <= per_trade * 0.05:
            add("DAILY_LOSS", f"Límite de pérdida diaria alcanzado ({L.daily_loss_pct}%)")
        if week_rem <= per_trade * 0.05:
            add("WEEKLY_LOSS", f"Límite de pérdida semanal alcanzado ({L.weekly_loss_pct}%)")
        budget = max(0.0, min(per_trade, day_rem, week_rem))
        units = self.round_units(budget / loss_per_unit) if budget > 0 else 0.0
        if budget > 0 and units + EPS < self.inst.min_units:
            min_risk = self.inst.min_units * loss_per_unit
            add("MIN_SIZE", 
                f"El tamaño mínimo ({self.inst.min_units:g} oz) arriesgaría USD {min_risk:.2f} "
                f"({min_risk/acc.equity:.2%}) > presupuesto USD {budget:.2f}")
        risk_usd = units * loss_per_unit
        if risk_usd > budget + 1e-6:   # salvaguarda final
            add("SIZE_ERROR", "Error de cálculo de tamaño: el riesgo supera el presupuesto")
        ok = not reasons and units > 0
        return GuardResult(ok, reasons, units, risk_usd, loss_per_unit, cost_per_unit, net_rr, codes)
