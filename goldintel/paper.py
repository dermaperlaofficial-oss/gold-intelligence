"""Paper trading en vivo: datos REALES, operaciones 100% simuladas.

Nunca envía órdenes a ningún broker (no existe código para hacerlo y la capa de
red sólo permite hosts de datos). Rechaza cualquier dato que no sea REAL.
"""
from __future__ import annotations

import time
import traceback

from . import fundamentals as fundmod
from .backtest import degradation
from .config import FRACTIONAL_INSTRUMENT, Settings
from .data import check_quality
from .engine import Engine, Runner, market_shock
from .evaluation import evaluate
from .experiments import CounterfactualTracker
from .journal import Journal
from .markethours import market_open
from .provenance import EXTERNAL, REAL, ProvenanceError, assert_real
from .risk import GuardContext
from .simulator import Simulator
from .snapshot import build, learning_block
from .store import Store
from .strategies import ALL_STRATEGIES, BY_KEY
from .timeframes import FrameSet

FUND_REFRESH = 15 * 60
ACCEPTED_VALIDATION = (REAL, EXTERNAL)


class PaperTrader:
    def __init__(self, settings: Settings, store: Store, provider, fund_refresh=fundmod.refresh, clock=time.time):
        if store.purpose != "real":
            raise ProvenanceError("El paper trading sólo puede usar una base de propósito 'real'")
        self.s = settings
        self.store = store
        self.provider = provider
        self.fund_refresh = fund_refresh
        self.clock = clock
        self.journal = Journal(sink=store.add_decision)
        val = store.get("validation") or {}
        if val and val.get("data_kind") not in ACCEPTED_VALIDATION:
            self.journal.log(int(clock()), "BLOQUEO", "sistema",
                             f"Validación ignorada: se hizo con datos '{val.get('data_kind')}', no reales.")
            val = {}
        self.validation_kind = val.get("data_kind")
        self.reports = val.get("reports", [])
        self.active = val.get("active")
        self.baseline = next((r["out_of_sample"]["expectancy_r"] for r in self.reports if r["key"] == self.active), 0.0)
        L, C = settings.limits, settings.costs
        # En vivo la demora es la real: ninguna orden se ejecuta antes de la hora del ciclo (ready_floor).
        self.main = Simulator("broker", L, settings.instrument, C, self.journal, exit_lead_sec=1800)
        self.frac = Simulator("fraccional", L, FRACTIONAL_INSTRUMENT, C, self.journal, exit_lead_sec=1800)
        for key, sim in (("sim_broker", self.main), ("sim_fraccional", self.frac)):
            st = store.get(key)
            if st:
                sim.load_dict(st)
        # Seguimiento experimental de rechazos: contabilidad aparte, nunca toca las cuentas (v0.4)
        self.tracker = CounterfactualTracker(C, FRACTIONAL_INSTRUMENT, exit_lead_sec=1800)
        if store.get("experiments"):
            self.tracker.load_dict(store.get("experiments"))
        self.frac.on_reject = self.tracker.on_reject
        self.shadows = {}
        for s in ALL_STRATEGIES:
            sim = Simulator(f"sombra:{s.key}", L, FRACTIONAL_INSTRUMENT, C, Journal(keep=300), log_rejections=False,
                            exit_lead_sec=1800)
            saved = store.get(f"sim_shadow_{s.key}")
            if saved:
                sim.load_dict(saved)
            self.shadows[s.key] = sim
        self.last_ts = store.get("last_processed_ts")
        self.fund = fundmod.FundamentalSnapshot()
        self.fund_next = 0
        self.h1_next = 0
        self.live: dict | None = None
        self.degraded, self.degraded_reason = False, ""

    # ------------------------------------------------------------------
    def _update_data(self, now: int) -> None:
        if not market_open(now):
            return   # mercado cerrado: no se consumen créditos
        boot_m5 = not self.store.get("boot_m5")
        m5 = self.provider.candles("M5", 5000 if boot_m5 else 150)
        assert_real(m5, "el paper trading")
        if m5:
            done = [c for c in m5 if c.ts + 300 <= now]
            self.store.upsert_candles("M5", done)
            self.live = {"price": m5[-1].c, "ts": m5[-1].fetched_at, "data_ts": m5[-1].ts, "src": m5[-1].src}
            if boot_m5:
                self.store.put("boot_m5", True)
        if now >= self.h1_next or not self.store.get("boot_h1"):
            h1 = self.provider.candles("H1", 2000)
            assert_real(h1, "el paper trading")
            self.store.upsert_candles("H1", [c for c in h1 if c.ts + 3600 <= now])
            self.store.put("boot_h1", True)
            self.h1_next = now - now % 3600 + 3600 + 60

    def _context(self, now: int, issues: list[str], op_error: str | None, fs: FrameSet):
        fund = self.fund

        def build_ctx(runner: Runner, i: int, t: int) -> GuardContext:
            # Ventana de calendario evaluada a la hora de la decisión y según el estilo (v0.4)
            blackout, why = fund.blackout(t, self.s.news_blackout_minutes, runner.strategy.style)
            exp = runner.experimental
            ctx = GuardContext(
                data_ok=not issues, data_issues=list(issues), market_open=market_open(t),
                news_blackout=blackout and not exp, news_reason="" if exp else why,
                calendar_ok=exp or fund.calendar_ok or not self.s.require_calendar,
                strategy_validated=runner.validated, strategy_degraded=runner.degraded,
                operational_error=op_error, fundamental_bias=None if exp else fund.bias,
                short_term=runner.strategy.short_term)
            ctx.abnormal, ctx.abnormal_reason = market_shock(fs, i)
            return ctx
        return build_ctx

    def _stopped_snapshot(self, now: int, reason: str) -> dict:
        prev = self.store.get("snapshot") or {}
        prev.update(generated_at=now, status={"state": "DETENIDO", "reason": reason})
        self.store.put("snapshot", prev)
        return prev

    def cycle(self) -> dict:
        now = int(self.clock())
        op_error = None
        try:
            self._update_data(now)
        except ProvenanceError as e:
            op_error = f"origen de datos rechazado: {e}"
            self.journal.log(now, "BLOQUEO", "sistema", f"Datos rechazados y no guardados: {e}")
        except Exception as e:
            op_error = f"fallo al obtener precios: {e}"
        if now >= self.fund_next:
            try:
                self.fund = self.fund_refresh(self.s.fred_api_key)
            except Exception as e:
                self.fund.errors = [f"fundamentales: {e}"]
            self.fund_next = now + FUND_REFRESH
        base = [c for c in self.store.load_candles("M5", 8000) if c.ts + 300 <= now]
        h1 = [c for c in self.store.load_candles("H1", 2500) if c.ts + 3600 <= now]
        try:
            assert_real(base, "el paper trading")
            assert_real(h1, "el paper trading")
        except ProvenanceError as e:
            self.journal.log(now, "BLOQUEO", "sistema", f"Base con datos no reales: {e}")
            return self._stopped_snapshot(now, str(e))
        if len(base) < 300 or len(h1) < 200:
            self.journal.log(now, "BLOQUEO", "sistema", "Historial insuficiente para analizar: no se opera.")
            return self._stopped_snapshot(now, op_error or "Historial insuficiente")
        fs = FrameSet(base, {"H1": h1})
        issues = check_quality(base, "M5", now) + check_quality(h1, "H1", now)
        kill = bool(self.store.get("kill_switch", False))
        for sim in (self.main, self.frac):
            sim.guard.kill_switch = kill

        if self.active:
            main_runners = [Runner(BY_KEY[self.active], sim, validated=True, degraded=self.degraded)
                            for sim in (self.main, self.frac)]
        else:  # sin estrategia validada: se registran las oportunidades, pero todas se rechazan
            main_runners = [Runner(s, sim, validated=False) for sim in (self.main, self.frac) for s in ALL_STRATEGIES]
        shadow_runners = [Runner(BY_KEY[k], sim, experimental=True) for k, sim in self.shadows.items()]
        ctx_builder = self._context(now, issues, op_error, fs)
        engine = Engine(main_runners + shadow_runners, ctx_builder,
                        news_fn=lambda ts: self.fund.blackout(ts, self.s.news_blackout_minutes)[0],
                        observers=[self.tracker])

        if self.last_ts is None:
            self.last_ts = base[-1].ts
            self.journal.log(now, "INFO", "sistema",
                             "Paper trading iniciado. Se procesan sólo velas nuevas desde este momento.",
                             data_source=base[-1].src)
        new = [i for i in range(len(base)) if base[i].ts > self.last_ts]
        for sim in (self.main, self.frac, *self.shadows.values()):
            sim.ready_floor = now   # nunca ejecutar a precios anteriores a este ciclo
            sim.account.roll(now)   # abre el día/semana de trading aunque no haya velas nuevas
        self.tracker.ready_floor = now
        try:
            for i in new:
                engine.step(fs, i)
            if new:
                self.last_ts = base[new[-1]].ts
        except Exception as e:
            op_error = f"error interno: {e}"
            self.journal.log(now, "BLOQUEO", "sistema", f"Error interno, nuevas entradas detenidas: {e}",
                             trace=traceback.format_exc()[-800:])

        if self.active:
            was = self.degraded
            self.degraded, self.degraded_reason = degradation(self.main.trades or self.frac.trades, self.baseline)
            if self.degraded and not was:
                self.journal.log(now, "ESTRATEGIA", self.active,
                                 f"Estrategia suspendida por deterioro: {self.degraded_reason}. Requiere revalidación.")

        self.store.put("sim_broker", self.main.to_dict())
        self.store.put("sim_fraccional", self.frac.to_dict())
        for k, sim in self.shadows.items():
            self.store.put(f"sim_shadow_{k}", sim.to_dict())
        self.store.put("last_processed_ts", self.last_ts)
        self.store.put("experiments", self.tracker.to_dict())
        learning_eval, learning_state = evaluate(self.tracker.records, self.store.get("learning_state"), now)
        self.store.put("learning_state", learning_state)
        learning = learning_block(learning_eval, self.tracker, "en vivo")

        ctx_now = ctx_builder(main_runners[0], len(base) - 1, now)
        ctx_now.strategy_validated = bool(self.active)
        meter = getattr(self.provider, "meter", None)
        notes = ["Paper trading: precios REALES de Twelve Data, operaciones simuladas. Sin conexión a ningún broker.",
                 "Los datos del plan gratuito llegan con ~5 min de demora: las órdenes simuladas se ejecutan con el "
                 "primer precio posterior a la decisión, nunca a precios pasados."]
        if self.validation_kind == EXTERNAL:
            notes.append("La estrategia activa se validó con un CSV externo no verificado por el sistema.")
        snap = build(mode="paper", source="Twelve Data (XAU/USD)", fs=fs, main=self.main, frac=self.frac,
                     active=self.active, reports=self.reports, shadows=self.shadows, ctx=ctx_now,
                     journal_tail=self.store.decisions(300),
                     fundamentals=self.fund.to_dict(now, self.s.news_blackout_minutes), now=now, live=self.live,
                     degraded_reason=self.degraded_reason, notes=notes, fetch_log=self.store.fetch_log(30),
                     credits=meter.status() if meter else None, learning=learning)
        self.store.put("snapshot", snap)
        return snap

    def run_forever(self, stop_event=None) -> None:
        while not (stop_event and stop_event.is_set()):
            try:
                self.cycle()
            except Exception as e:  # nunca cae: registra y sigue sin abrir operaciones
                self.journal.log(int(self.clock()), "BLOQUEO", "sistema", f"Ciclo fallido: {e}")
            wait = self.s.poll_seconds if market_open(int(self.clock())) else 900
            if stop_event:
                stop_event.wait(wait)
            else:
                time.sleep(wait)
