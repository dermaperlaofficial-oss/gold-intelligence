"""Simulador de ejecución: órdenes, stops, objetivos, costos y saldo.

Reglas conservadoras:
  * La señal se decide al CIERRE de una vela. La orden NO se ejecuta a un precio
    anterior al momento en que el bot pudo actuar: se llena en la apertura de la
    primera vela que empieza en o después de `listo` = max(cierre + latencia, reloj real).
    En paper trading `ready_floor` es la hora real del ciclo (los datos del plan gratuito
    llegan con ~5 min de demora y GitHub agrega otra); en backtest se modela con `latency_sec`.
  * Las salidas que decide el bot (tiempo máximo, fin de jornada, fin de semana) siguen la
    misma regla. Stop y objetivo se consideran órdenes que esperan en el broker y se
    ejecutan en su nivel aunque el bot se entere después.
  * El riesgo se recalcula con el precio real de llenado; si ya no cumple, se cancela.
  * Si en una misma vela se tocan stop y objetivo, se asume el STOP.
  * Si el precio abre más allá del stop (gap), se ejecuta a la apertura.
  * Cierre por tiempo máximo, fin de jornada (intradía) y antes del fin de semana.
"""
from __future__ import annotations

import re
import time
from dataclasses import asdict

from .config import CostModel, Instrument, RiskLimits
from .costs import Costs
from .journal import Journal
from .markethours import before_weekend, market_open, near_session_end
from .models import Position, Signal, Trade, side_name
from .provenance import ProvenanceError, kind_of
from .risk import Account, GuardContext, RiskGuard


def _hhmm(ts: int) -> str:
    return time.strftime("%H:%M", time.gmtime(ts))


class Simulator:
    def __init__(self, name: str, limits: RiskLimits, instrument: Instrument, cost_model: CostModel,
                 journal: Journal | None = None, base_tf: int = 300, log_rejections: bool = True,
                 latency_sec: int = 0, exit_lead_sec: int = 0):
        self.name = name
        self.limits = limits
        self.costs = Costs(cost_model, instrument)
        self.guard = RiskGuard(limits, instrument, self.costs)
        self.account = Account(initial=limits.initial_capital)
        self.journal = journal or Journal()
        self.base_tf = base_tf
        self.log_rejections = log_rejections
        self.position: Position | None = None
        self.pending: tuple[Signal, int, GuardContext, int] | None = None   # (señal, creada, contexto, listo)
        self.pending_exit: tuple[str, int] | None = None                      # (motivo, listo)
        self.latency_sec = latency_sec        # demora modelada (backtest)
        self.ready_floor = 0                  # hora real del ciclo (paper trading)
        self.exit_lead_sec = exit_lead_sec    # anticipa el cierre de jornada para que la orden llegue a tiempo
        self.on_reject = None                 # observador opcional de rechazos (seguimiento experimental)
        self.trades: list[Trade] = []
        self.equity_curve: list[tuple[int, float]] = []
        self.rejections = 0
        self.rejection_reasons: dict[str, int] = {}
        self.next_id = 1
        self.last_ctx = GuardContext()
        self.mode = instrument.mode
        self.data_kind: str | None = None
        self.last_src = ""
        self.news = False

    @property
    def busy(self) -> bool:
        return self.position is not None or self.pending is not None

    # ------------------------------------------------------------------
    def _reject(self, sig: Signal, ts: int, reasons: list[str], stage: str, codes: list[str] | None = None,
                created: int | None = None) -> None:
        self.rejections += 1
        if self.on_reject is not None:   # sólo observa (seguimiento experimental); no altera esta cuenta
            self.on_reject(sig, created if created is not None else ts, list(codes or []), list(reasons), stage,
                           self.ready_time(created if created is not None else ts), self.last_src)
        for r in reasons:
            key = re.sub(r"\d+(?:[.,]\d+)?", "N", r.split(":")[0]).strip()[:70]
            self.rejection_reasons[key] = self.rejection_reasons.get(key, 0) + 1
        if self.log_rejections:
            self.journal.log(ts, "RECHAZO", sig.strategy,
                             f"{side_name(sig.side)} rechazada ({stage}): " + " | ".join(reasons),
                             side=sig.side, ref=round(sig.ref_price, 2), stop=round(sig.stop, 2),
                             target=round(sig.target, 2), signal_reason=sig.reason, account=self.name,
                             data_source=self.last_src)

    @property
    def delayed(self) -> bool:
        return bool(self.latency_sec or self.ready_floor)

    def ready_time(self, decided_at: int) -> int:
        return max(decided_at + self.latency_sec, self.ready_floor)

    def submit(self, sig: Signal, now: int, ctx: GuardContext) -> bool:
        """Evalúa una señal. Si pasa las protecciones, queda pendiente hasta que haya un precio posterior a la decisión."""
        self.account.roll(now)
        self.last_ctx = ctx
        self.journal.log(now, "SEÑAL", sig.strategy, f"{side_name(sig.side)}: {sig.reason}",
                         side=sig.side, ref=round(sig.ref_price, 2), stop=round(sig.stop, 2),
                         target=round(sig.target, 2), account=self.name, data_source=self.last_src)
        est_entry = self.costs.entry_price(sig.side, sig.ref_price, now, ctx.news_blackout)
        res = self.guard.evaluate_entry(self.account, sig, est_entry, ctx, int(self.busy))
        if not res.ok:
            self._reject(sig, now, res.reasons, "señal", res.codes)
            return False
        ready = self.ready_time(now)
        self.pending = (sig, now, ctx, ready)
        when = ("en la próxima apertura" if ready <= now else
                f"con el primer precio disponible desde las {_hhmm(ready)} UTC (se considera la demora de los datos)")
        self.journal.log(now, "ORDEN", sig.strategy,
                         f"Orden de {side_name(sig.side)} aprobada por las protecciones: ~{res.units:g} oz, "
                         f"riesgo ~USD {res.risk_usd:.2f}, B/R neto {res.net_rr:.2f}. Se ejecuta {when}.",
                         units=res.units, risk=round(res.risk_usd, 2), account=self.name, ready=ready)
        return True

    def on_bar(self, bar, news: bool = False) -> None:
        """Procesa una vela base cerrada: ejecuta pendientes y gestiona la posición."""
        k = kind_of(bar.src)
        if self.data_kind is None:
            self.data_kind = k
        elif k != self.data_kind:
            raise ProvenanceError(f"La cuenta {self.name} recibió datos {k} tras operar con datos {self.data_kind}")
        self.last_src = bar.src
        self.news = news
        self.account.roll(bar.ts)
        if self.pending is not None:
            self._fill(bar)
        if self.position is not None:
            self._manage(bar)

    # ------------------------------------------------------------------
    def _fill(self, bar) -> None:
        sig, created, ctx, ready = self.pending
        if bar.ts < ready:
            return   # todavía no hay un precio posterior a la decisión: se espera
        self.pending = None
        if bar.ts - max(ready, created) > 2 * self.base_tf or not market_open(bar.ts):
            self._reject(sig, bar.ts, ["Orden vencida: no hubo un precio válido poco después de la decisión"], "ejecución",
                         ["EXPIRED"], created)
            return
        entry = self.costs.entry_price(sig.side, bar.o, bar.ts, self.news)
        res = self.guard.evaluate_entry(self.account, sig, entry, ctx, 0)
        if not res.ok:
            self._reject(sig, bar.ts, res.reasons, "ejecución", res.codes, created)
            return
        spread = self.costs.spread_at(bar.ts, self.news)
        self.account.on_entry(bar.ts)
        self.position = Position(
            id=self.next_id, strategy=sig.strategy, side=sig.side, units=res.units, entry_ts=bar.ts,
            entry_price=entry, stop=sig.stop, target=sig.target, risk_usd=res.risk_usd, reason=sig.reason,
            max_hold_sec=sig.max_hold_sec, close_eod=sig.close_eod, spread_entry=spread,
            slip_entry=self.costs.m.slippage_entry, data_source=bar.src)
        self.next_id += 1
        self.journal.log(bar.ts, "ENTRADA", sig.strategy,
                         f"{side_name(sig.side)} {res.units:g} oz a {entry:.2f} (stop {sig.stop:.2f}, objetivo "
                         f"{sig.target:.2f}). Riesgo USD {res.risk_usd:.2f} = "
                         f"{res.risk_usd/self.account.equity:.2%} del capital.",
                         id=self.position.id, account=self.name)

    def _manage(self, bar) -> None:
        p = self.position
        side = p.side
        hs = self.costs.spread_at(bar.ts, self.news) / 2
        m = self.costs.m
        opened_now = p.entry_ts == bar.ts
        exit_side_open = bar.o - side * hs  # bid (largo) / ask (corto) en la apertura

        if self.pending_exit and bar.ts >= self.pending_exit[1] and not opened_now:
            reason = self.pending_exit[0]
            self._close(exit_side_open - side * m.slippage_market_exit, bar.ts, reason, 2 * hs, m.slippage_market_exit)
            return
        if not opened_now:
            if (exit_side_open - p.stop) * side <= 0:
                self._close(exit_side_open - side * m.slippage_stop, bar.ts, "stop (gap de apertura)", 2 * hs, m.slippage_stop)
                return
            if (exit_side_open - p.target) * side >= 0:
                self._close(exit_side_open, bar.ts, "objetivo (gap de apertura)", 2 * hs, 0.0)
                return

        worst = (bar.l if side > 0 else bar.h) - side * hs
        best = (bar.h if side > 0 else bar.l) - side * hs
        if (worst - p.stop) * side <= 0:
            self._close(self.costs.stop_fill(side, p.stop), bar.ts + self.base_tf, "stop", 2 * hs, m.slippage_stop)
            return
        if (best - p.target) * side >= 0:
            self._close(p.target, bar.ts + self.base_tf, "objetivo", 2 * hs, 0.0)
            return

        close_t = bar.ts + self.base_tf
        if self.pending_exit:
            return
        reason = None
        if close_t - p.entry_ts >= p.max_hold_sec:
            reason = "tiempo máximo"
        elif p.close_eod and near_session_end(close_t + self.exit_lead_sec):
            reason = "fin de jornada"
        elif before_weekend(close_t + self.exit_lead_sec):
            reason = "cierre antes del fin de semana"
        if reason and not self.delayed:
            px = bar.c - side * (hs + m.slippage_market_exit)
            self._close(px, close_t, reason, 2 * hs, m.slippage_market_exit)
        elif reason:
            ready = self.ready_time(close_t)
            self.pending_exit = (reason, ready)
            self.journal.log(close_t, "ORDEN", p.strategy,
                             f"Cierre de {side_name(side)} por {reason} decidido; se ejecuta con el primer precio "
                             f"disponible desde las {_hhmm(ready)} UTC (stop y objetivo siguen activos).",
                             id=p.id, account=self.name, ready=ready)

    def force_close(self, bar, reason: str = "fin de datos") -> None:
        if self.position is not None:
            hs = self.costs.spread_at(bar.ts) / 2
            px = self.costs.market_exit_price(self.position.side, bar.c, bar.ts)
            self._close(px, bar.ts + self.base_tf, reason, 2 * hs, self.costs.m.slippage_market_exit)
        self.pending = None
        self.pending_exit = None

    def _close(self, exit_price: float, exit_ts: int, reason: str, exit_spread: float, exit_slip: float) -> None:
        p = self.position
        self.position = None
        self.pending_exit = None
        commission = self.costs.commission(p.units)
        swap = self.costs.swap(p.side, p.units, p.entry_ts, exit_ts)
        net = (exit_price - p.entry_price) * p.side * p.units - commission + swap
        spread_cost = (p.spread_entry / 2 + exit_spread / 2) * p.units
        slip_cost = (p.slip_entry + exit_slip) * p.units
        gross = net + spread_cost + slip_cost + commission - swap
        r = net / p.risk_usd if p.risk_usd > 0 else 0.0
        t = Trade(p.id, p.strategy, p.side, p.units, p.entry_ts, p.entry_price, exit_ts, exit_price, reason,
                  p.stop, p.target, gross, spread_cost, slip_cost, commission, swap, net, p.risk_usd, r, p.reason,
                  data_source=p.data_source, exit_data_source=self.last_src or p.data_source,
                  cost_origin=self.costs.m.origin, account_mode=self.mode)
        self.trades.append(t)
        was_breaker = self.account.breaker
        self.account.apply(net, exit_ts, self.limits.max_total_drawdown_pct)
        if net < -p.risk_usd * (1 + self.limits.loss_overrun_tolerance):
            self.account.halted_day = self.account.day_key
            self.account.halted_reason = (f"la operación #{p.id} perdió USD {-net:.2f}, más que el riesgo planificado "
                                          f"USD {p.risk_usd:.2f} (+{self.limits.loss_overrun_tolerance:.0%})")
            self.journal.log(exit_ts, "BLOQUEO", p.strategy, "Pausa hasta el próximo día: " + self.account.halted_reason,
                             account=self.name)
        if self.account.breaker and not was_breaker:
            self.journal.log(exit_ts, "BLOQUEO", "riesgo", "CORTACIRCUITOS: " + self.account.breaker_reason,
                             account=self.name)
        self.equity_curve.append((exit_ts, self.account.equity))
        self.journal.log(exit_ts, "SALIDA", p.strategy,
                         f"Cierre de {side_name(p.side)} por {reason} a {exit_price:.2f}. Resultado neto USD {net:+.2f} "
                         f"({r:+.2f} R). Costos: spread {spread_cost:.2f}, deslizamiento {slip_cost:.2f}, "
                         f"comisión {commission:.2f}, swap {swap:+.2f}. Saldo USD {self.account.equity:.2f}.",
                         id=p.id, net=round(net, 2), r=round(r, 3), account=self.name)

    # ---- persistencia -------------------------------------------------
    def to_dict(self) -> dict:
        return {
            "account": self.account.to_dict(),
            "position": self.position.to_dict() if self.position else None,
            "pending": ({"signal": asdict(self.pending[0]), "created": self.pending[1], "ctx": asdict(self.pending[2]),
                         "ready": self.pending[3]} if self.pending else None),
            "pending_exit": list(self.pending_exit) if self.pending_exit else None,
            "trades": [t.to_dict() for t in self.trades],
            "equity_curve": self.equity_curve,
            "rejections": self.rejections,
            "rejection_reasons": self.rejection_reasons,
            "next_id": self.next_id,
            "kill_switch": self.guard.kill_switch,
            "mode": self.mode,
            "data_kind": self.data_kind,
        }

    def load_dict(self, d: dict) -> None:
        self.account = Account.from_dict(d["account"])
        self.position = Position(**d["position"]) if d.get("position") else None
        pd = d.get("pending")
        self.pending = ((Signal(**pd["signal"]), pd["created"], GuardContext(**pd["ctx"]), pd.get("ready", pd["created"]))
                        if pd else None)
        pe = d.get("pending_exit")
        self.pending_exit = (pe[0], int(pe[1])) if pe else None
        self.trades = [Trade(**t) for t in d.get("trades", [])]
        self.equity_curve = [tuple(x) for x in d.get("equity_curve", [])]
        self.rejections = d.get("rejections", 0)
        self.rejection_reasons = d.get("rejection_reasons", {})
        self.next_id = d.get("next_id", 1)
        self.guard.kill_switch = d.get("kill_switch", False)
        self.data_kind = d.get("data_kind")
        if d.get("mode") and d["mode"] != self.mode:
            raise ProvenanceError(f"Estado guardado de modo {d['mode']} no puede cargarse en una cuenta {self.mode}")
