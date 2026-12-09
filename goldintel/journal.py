"""Registro de decisiones (en memoria, con destino opcional p. ej. SQLite)."""
from __future__ import annotations

from typing import Callable

from .models import Decision


class Journal:
    def __init__(self, sink: Callable[[Decision], None] | None = None, keep: int = 5000):
        self.items: list[Decision] = []
        self.sink = sink
        self.keep = keep
        self.counts: dict[str, int] = {}

    def log(self, ts: int, kind: str, strategy: str, message: str, **data) -> Decision:
        d = Decision(int(ts), kind, strategy, message, data)
        self.items.append(d)
        self.counts[kind] = self.counts.get(kind, 0) + 1
        if len(self.items) > self.keep:
            del self.items[: len(self.items) - self.keep]
        if self.sink:
            self.sink(d)
        return d

    def tail(self, n: int = 200) -> list[dict]:
        return [d.to_dict() for d in self.items[-n:]][::-1]
