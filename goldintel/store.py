"""Persistencia local en SQLite (un solo archivo, sin servidor).

Cada base tiene un PROPÓSITO fijo desde su creación:
  "real" — paper trading y backtests con datos reales/externos. Rechaza datos sintéticos.
  "demo" — demostraciones con datos sintéticos. Nunca la usa el paper trading.
"""
from __future__ import annotations

import json
import os
import sqlite3
import threading

from .models import Candle, Decision
from .provenance import SYNTHETIC, ProvenanceError, check_uniform, kind_of

PURPOSES = ("real", "demo")

SCHEMA = """
CREATE TABLE IF NOT EXISTS candles (tf TEXT, ts INTEGER, o REAL, h REAL, l REAL, c REAL, v REAL,
                                    src TEXT NOT NULL, fetched_at INTEGER NOT NULL, PRIMARY KEY (tf, ts));
CREATE TABLE IF NOT EXISTS decisions (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER, kind TEXT, strategy TEXT,
                                      message TEXT, data TEXT);
CREATE INDEX IF NOT EXISTS decisions_ts ON decisions (ts);
CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS fetch_log (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER, provider TEXT,
                                      endpoint TEXT, entry TEXT);
"""


class Store:
    def __init__(self, path: str, purpose: str = "real"):
        if purpose not in PURPOSES:
            raise ValueError(f"propósito de base desconocido: {purpose}")
        if path != ":memory:":
            os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
        self.path = path
        self.db = sqlite3.connect(path, check_same_thread=False)
        self.lock = threading.Lock()
        with self.lock:
            self.db.executescript(SCHEMA)
            self.db.commit()
        existing = self.get("db_purpose")
        if existing is None:
            self.put("db_purpose", purpose)
        elif existing != purpose:
            raise ProvenanceError(f"La base {path} es de propósito '{existing}', no '{purpose}'")
        self.purpose = purpose

    def upsert_candles(self, tf: str, candles: list[Candle]) -> None:
        if not candles:
            return
        kind = check_uniform(candles)
        if self.purpose == "real" and kind == SYNTHETIC:
            raise ProvenanceError("La base real no acepta datos sintéticos")
        with self.lock:
            prev = self.db.execute("SELECT src FROM candles WHERE tf=? LIMIT 1", (tf,)).fetchone()
            if prev and kind_of(prev[0]) != kind:
                raise ProvenanceError(f"{tf}: la base ya tiene datos {kind_of(prev[0])}; no se mezclan con {kind}")
            self.db.executemany("INSERT OR REPLACE INTO candles VALUES (?,?,?,?,?,?,?,?,?)",
                                [(tf, c.ts, c.o, c.h, c.l, c.c, c.v, c.src, c.fetched_at) for c in candles])
            self.db.commit()

    def load_candles(self, tf: str, limit: int = 20000) -> list[Candle]:
        with self.lock:
            rows = self.db.execute("SELECT ts,o,h,l,c,v,src,fetched_at FROM candles WHERE tf=? ORDER BY ts DESC LIMIT ?",
                                   (tf, limit)).fetchall()
        return [Candle(*r[:6], src=r[6], fetched_at=r[7]) for r in reversed(rows)]

    def count_candles(self, tf: str) -> int:
        with self.lock:
            return self.db.execute("SELECT COUNT(*) FROM candles WHERE tf=?", (tf,)).fetchone()[0]

    def add_fetch_log(self, entry: dict) -> None:
        with self.lock:
            self.db.execute("INSERT INTO fetch_log (ts,provider,endpoint,entry) VALUES (?,?,?,?)",
                            (entry.get("ts"), entry.get("provider"), entry.get("endpoint"),
                             json.dumps(entry, ensure_ascii=False)))
            self.db.commit()

    def fetch_log(self, limit: int = 50) -> list[dict]:
        with self.lock:
            rows = self.db.execute("SELECT entry FROM fetch_log ORDER BY id DESC LIMIT ?", (limit,)).fetchall()
        return [json.loads(r[0]) for r in rows]

    def add_decision(self, d: Decision) -> None:
        with self.lock:
            self.db.execute("INSERT INTO decisions (ts,kind,strategy,message,data) VALUES (?,?,?,?,?)",
                            (d.ts, d.kind, d.strategy, d.message, json.dumps(d.data, ensure_ascii=False)))
            self.db.commit()

    def decisions(self, limit: int = 200, kind: str | None = None) -> list[dict]:
        q = "SELECT ts,kind,strategy,message,data FROM decisions"
        args: tuple = ()
        if kind:
            q += " WHERE kind=?"
            args = (kind,)
        q += " ORDER BY id DESC LIMIT ?"
        with self.lock:
            rows = self.db.execute(q, args + (limit,)).fetchall()
        return [{"ts": r[0], "kind": r[1], "strategy": r[2], "message": r[3], "data": json.loads(r[4] or "{}")}
                for r in rows]

    def decisions_since(self, last_id: int, limit: int = 500) -> list[dict]:
        with self.lock:
            rows = self.db.execute("SELECT id,ts,kind,strategy,message,data FROM decisions WHERE id>? ORDER BY id LIMIT ?",
                                   (last_id, limit)).fetchall()
        return [{"id": r[0], "ts": r[1], "kind": r[2], "strategy": r[3], "message": r[4],
                 "data": json.loads(r[5] or "{}")} for r in rows]

    def last_decision_id(self) -> int:
        with self.lock:
            row = self.db.execute("SELECT MAX(id) FROM decisions").fetchone()
        return row[0] or 0

    def prune(self, keep_decisions: int = 3000, keep_fetch_log: int = 300, keep_candles: dict | None = None) -> None:
        """Mantiene la base chica (se guarda cifrada en GitHub en cada ciclo)."""
        keep_candles = keep_candles or {"M5": 9000, "H1": 3000}
        with self.lock:
            self.db.execute("DELETE FROM decisions WHERE id <= (SELECT MAX(id) FROM decisions) - ?", (keep_decisions,))
            self.db.execute("DELETE FROM fetch_log WHERE id <= (SELECT MAX(id) FROM fetch_log) - ?", (keep_fetch_log,))
            for tf, n in keep_candles.items():
                self.db.execute("DELETE FROM candles WHERE tf=? AND ts < (SELECT ts FROM candles WHERE tf=? "
                                "ORDER BY ts DESC LIMIT 1 OFFSET ?)", (tf, tf, n - 1))
            self.db.commit()
            self.db.execute("VACUUM")

    def put(self, key: str, value) -> None:
        with self.lock:
            self.db.execute("INSERT OR REPLACE INTO kv VALUES (?,?)", (key, json.dumps(value, ensure_ascii=False)))
            self.db.commit()

    def get(self, key: str, default=None):
        with self.lock:
            row = self.db.execute("SELECT value FROM kv WHERE key=?", (key,)).fetchone()
        return json.loads(row[0]) if row else default
