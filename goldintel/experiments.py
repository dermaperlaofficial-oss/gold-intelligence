"""Seguimiento experimental de oportunidades rechazadas (v0.4).

Para cada señal que las protecciones rechazaron, simula qué habría pasado si se hubiera
ejecutado, en una CONTABILIDAD APARTE (no toca ninguna cuenta ni el capital):

  * Sin información futura: la entrada se hace en la apertura de la primera vela que empieza
    en o después de `listo` (misma demora que la cuenta real) y el resultado se calcula sólo
    con velas posteriores, a medida que llegan.
  * Mismos costos (spread, comisión, deslizamiento, swap) y mismas salidas (stop prioritario,
    objetivo, tiempo máximo, fin de jornada/fin de semana con la misma anticipación y demora).
  * Resultado en múltiplos de R por onza (independiente del tamaño), neto de costos.
  * Calidad de datos: si el rechazo se debió a datos/mercado (no podía ocurrir), NO se simula.
    Si durante la simulación faltan velas, el experimento se marca "interrumpido" y se excluye.
"""
from __future__ import annotations

from .config import CostModel, Instrument
from .costs import Costs
from .markethours import before_weekend, is_expected_gap, market_open, near_session_end
from .risk import RULES

MAX_RECORDS = 5000
EVALUABLE_EXCLUDE = {"datos"}


def category(code: str) -> str:
    return RULES.get(code, ("otro", code))[0]


class CounterfactualTracker:
    def __init__(self, cost_model: CostModel, instrument: Instrument, latency_sec: int = 0,
                 exit_lead_sec: int = 1800, base_tf: int = 300):
        self.costs = Costs(cost_model, instrument)
        self.latency_sec, self.exit_lead_sec, self.base_tf = latency_sec, exit_lead_sec, base_tf
        self.ready_floor = 0
        self.records: list[dict] = []
        self.not_evaluable: dict[str, int] = {}
        self.last_bar_ts: int | None = None
        self.next_id = 1
        self._keys: set = set()

    # ---- alta de experimentos (llamado por Simulator.on_reject) -----------------
    def on_reject(self, sig, decided_at: int, codes: list[str], reasons: list[str], stage: str,
                  ready: int, data_source: str) -> None:
        data_codes = [c for c in codes if category(c) in EVALUABLE_EXCLUDE]
        if not codes or data_codes:   # no podía ocurrir con datos/mercado inválidos: se cuenta una vez y no se simula
            key = data_codes[0] if data_codes else "SIN_CODIGO"
            self.not_evaluable[key] = self.not_evaluable.get(key, 0) + 1
            return
        key = (sig.strategy, sig.side, int(sig.ts), stage)
        if key in self._keys:
            return
        self._keys.add(key)
        effective = sorted({c for c in codes if category(c) != "validación"})
        self.records.append({
            "id": self.next_id, "strategy": sig.strategy, "side": sig.side, "decided_at": int(decided_at),
            "ready": int(max(ready, decided_at + self.latency_sec, self.ready_floor)), "stage": stage,
            "ref": sig.ref_price, "stop": sig.stop, "target": sig.target, "max_hold_sec": sig.max_hold_sec,
            "close_eod": sig.close_eod, "codes": sorted(set(codes)), "effective_codes": effective,
            "unique_code": effective[0] if len(effective) == 1 else None,
            "reasons": [r[:160] for r in reasons][:6], "data_source": data_source,
            "status": "pendiente", "entry_ts": None, "entry_price": None, "loss_per_unit": None,
            "exit_ts": None, "exit_price": None, "exit_reason": None, "r": None, "mfe_r": 0.0, "mae_r": 0.0,
            "pending_exit": None,
        })
        self.next_id += 1
        if len(self.records) > MAX_RECORDS:
            drop = len(self.records) - MAX_RECORDS
            self.records = self.records[drop:]

    # ---- avance con cada vela base ----------------------------------------------
    def ready_time(self, decided_at: int) -> int:
        return max(decided_at + self.latency_sec, self.ready_floor)

    def on_bar(self, bar) -> None:
        if self.last_bar_ts is not None and bar.ts - self.last_bar_ts > 3 * self.base_tf \
                and not is_expected_gap(self.last_bar_ts, bar.ts, self.base_tf):
            for r in self.records:
                if r["status"] in ("pendiente", "abierta"):
                    r["status"], r["exit_reason"] = "interrumpida", "faltan velas (calidad de datos)"
        self.last_bar_ts = bar.ts
        for r in self.records:
            if r["status"] == "pendiente":
                self._try_open(r, bar)
            if r["status"] == "abierta":
                self._manage(r, bar)

    def _try_open(self, r: dict, bar) -> None:
        if bar.ts < r["ready"]:
            return
        if bar.ts - r["ready"] > 2 * self.base_tf or not market_open(bar.ts):
            r["status"], r["exit_reason"] = "vencida", "sin precio válido poco después de la decisión"
            return
        side, c, m = r["side"], self.costs, self.costs.m
        entry = c.entry_price(side, bar.o, bar.ts)
        stop_dist = (entry - r["stop"]) * side
        if stop_dist <= 0 or (r["target"] - entry) * side <= 0:
            r["status"], r["exit_reason"] = "vencida", "el precio ya había superado el stop u objetivo"
            return
        loss = stop_dist + m.slippage_stop + c.commission_per_unit() + \
            c.worst_swap_per_unit(side, r["decided_at"], r["max_hold_sec"], r["close_eod"])
        r.update(status="abierta", entry_ts=bar.ts, entry_price=entry, loss_per_unit=loss,
                 spread_entry=c.spread_at(bar.ts))

    def _manage(self, r: dict, bar) -> None:
        side, c, m = r["side"], self.costs, self.costs.m
        hs = c.spread_at(bar.ts) / 2
        entry, loss = r["entry_price"], r["loss_per_unit"]
        opened_now = r["entry_ts"] == bar.ts
        exit_side_open = bar.o - side * hs
        best = (bar.h if side > 0 else bar.l) - side * hs
        worst = (bar.l if side > 0 else bar.h) - side * hs
        r["mfe_r"] = max(r["mfe_r"], (best - entry) * side / loss)
        r["mae_r"] = min(r["mae_r"], (worst - entry) * side / loss)
        if r["pending_exit"] and bar.ts >= r["pending_exit"][1] and not opened_now:
            return self._close(r, exit_side_open - side * m.slippage_market_exit, bar.ts, r["pending_exit"][0])
        if not opened_now:
            if (exit_side_open - r["stop"]) * side <= 0:
                return self._close(r, exit_side_open - side * m.slippage_stop, bar.ts, "stop (gap de apertura)")
            if (exit_side_open - r["target"]) * side >= 0:
                return self._close(r, exit_side_open, bar.ts, "objetivo (gap de apertura)")
        if (worst - r["stop"]) * side <= 0:
            return self._close(r, c.stop_fill(side, r["stop"]), bar.ts + self.base_tf, "stop")
        if (best - r["target"]) * side >= 0:
            return self._close(r, r["target"], bar.ts + self.base_tf, "objetivo")
        if r["pending_exit"]:
            return
        close_t = bar.ts + self.base_tf
        reason = None
        if close_t - r["entry_ts"] >= r["max_hold_sec"]:
            reason = "tiempo máximo"
        elif r["close_eod"] and near_session_end(close_t + self.exit_lead_sec):
            reason = "fin de jornada"
        elif before_weekend(close_t + self.exit_lead_sec):
            reason = "cierre antes del fin de semana"
        if reason:
            r["pending_exit"] = [reason, self.ready_time(close_t)]

    def _close(self, r: dict, exit_price: float, exit_ts: int, reason: str) -> None:
        side, c = r["side"], self.costs
        swap = c.swap(side, 1.0, r["entry_ts"], exit_ts)
        net = (exit_price - r["entry_price"]) * side - c.commission_per_unit() + swap
        r.update(status="cerrada", exit_ts=exit_ts, exit_price=exit_price, exit_reason=reason,
                 r=net / r["loss_per_unit"], net_per_oz=net, pending_exit=None)

    # ---- consultas y persistencia -------------------------------------------------
    def closed(self) -> list[dict]:
        return [r for r in self.records if r["status"] == "cerrada"]

    def counts(self) -> dict:
        out: dict[str, int] = {}
        for r in self.records:
            out[r["status"]] = out.get(r["status"], 0) + 1
        out["no_evaluables"] = sum(self.not_evaluable.values())
        return out

    def to_dict(self) -> dict:
        return {"records": self.records, "not_evaluable": self.not_evaluable, "last_bar_ts": self.last_bar_ts,
                "next_id": self.next_id}

    def load_dict(self, d: dict) -> None:
        self.records = d.get("records", [])
        self.not_evaluable = d.get("not_evaluable", {})
        self.last_bar_ts = d.get("last_bar_ts")
        self.next_id = d.get("next_id", len(self.records) + 1)
        self._keys = {(r["strategy"], r["side"], r["decided_at"], r["stage"]) for r in self.records}
