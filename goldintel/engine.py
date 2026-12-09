"""Motor de decisión común a backtesting y paper trading."""
from __future__ import annotations

from dataclasses import dataclass
from typing import Callable

from .markethours import is_expected_gap, market_open
from .risk import GuardContext
from .simulator import Simulator
from .strategies import Strategy
from .timeframes import FrameSet

GAP_LOOKBACK = 12       # velas M5 (1 hora)
MAX_TOLERATED_MISSING = 2


@dataclass
class Runner:
    strategy: Strategy
    sim: Simulator
    validated: bool = True
    degraded: bool = False


def gap_flags(base) -> list[bool]:
    """gap[i] = True si entre la vela i-1 y la i faltan velas con el mercado abierto."""
    flags = [False] * len(base)
    for i in range(1, len(base)):
        prev, cur = base[i - 1].ts, base[i].ts
        missing = (cur - prev) // 300 - 1
        if missing > MAX_TOLERATED_MISSING and not is_expected_gap(prev, cur):
            flags[i] = True
    return flags


def recent_gap(flags: list[bool], i: int) -> bool:
    return any(flags[max(0, i - GAP_LOOKBACK + 1): i + 1])


def backtest_context(fs: FrameSet, flags: list[bool]) -> Callable:
    def build(runner: Runner, i: int, now: int) -> GuardContext:
        ctx = GuardContext(short_term=runner.strategy.short_term,
                           strategy_validated=runner.validated, strategy_degraded=runner.degraded)
        ctx.market_open = market_open(now)
        if recent_gap(flags, i):
            ctx.data_ok = False
            ctx.data_issues = ["faltan velas en la última hora"]
        ar = fs.frames["M5"].atr_ratio[i]
        if ar is not None and ar > 3.0:
            ctx.abnormal, ctx.abnormal_reason = True, f"volatilidad M5 {ar:.1f}× su media"
        return ctx
    return build


class Engine:
    def __init__(self, runners: list[Runner], context_builder: Callable, news_fn: Callable | None = None):
        self.runners = runners
        self.context_builder = context_builder
        self.news_fn = news_fn

    def step(self, fs: FrameSet, i: int) -> None:
        bar = fs.base[i]
        now = bar.ts + 300
        news = bool(self.news_fn(bar.ts)) if self.news_fn else False
        seen = set()
        for r in self.runners:          # varias estrategias pueden compartir una cuenta
            if id(r.sim) not in seen:
                seen.add(id(r.sim))
                r.sim.on_bar(bar, news)
        for r in self.runners:
            st = r.strategy
            if r.sim.busy or not fs.event(st.decision_tf, i):
                continue
            mv = fs.view(st.tfs, i)
            if mv is None:
                continue
            sig = st.evaluate(mv, now)
            if sig is None:
                continue
            r.sim.submit(sig, now, self.context_builder(r, i, now))
