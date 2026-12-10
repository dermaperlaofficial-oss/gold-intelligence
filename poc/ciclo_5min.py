"""Prueba de concepto: el bot actual ejecutado como 'un ciclo cada 5 minutos', igual que en GitHub Actions.

Sin red y sin créditos: usa velas de prueba (marcadas 'real' sólo para pruebas), Telegram simulado
y fundamentales simulados. Cada ciclo reabre la base desde el disco, como un proceso nuevo.
Mide: tiempo de cada ciclo, consultas a Twelve Data por ciclo y tiempo de cifrado del estado.
"""
import json
import os
import statistics
import sys
import tempfile
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from goldintel import fundamentals as F                      # noqa: E402
from goldintel.__main__ import run_cycle_once                 # noqa: E402
from goldintel.config import Settings                         # noqa: E402
from goldintel.crypto import seal_file, unseal_file           # noqa: E402
from goldintel.markethours import market_open                 # noqa: E402
from goldintel.store import Store                             # noqa: E402
from tests.test_io import real_like                           # noqa: E402
from goldintel.timeframes import resample                     # noqa: E402


class CountingProvider:
    def __init__(self, base, now):
        self.base, self.now, self.calls = base, now, {"M5": 0, "H1": 0}

    def candles(self, tf, n):
        self.calls[tf] = self.calls.get(tf, 0) + 1
        avail = [c for c in self.base if c.ts < self.now[0]]
        return (avail if tf == "M5" else resample(avail, tf))[-n:]


class FakeTelegram:
    enabled, sent = True, 0

    def send(self, m):
        FakeTelegram.sent += 1
        return True


def main(cycles=576):
    base = real_like(150)
    now = [base[-3000].ts - base[-3000].ts % 300 + 60]
    tmp = tempfile.mkdtemp()
    db, snap = os.path.join(tmp, "gold.db"), os.path.join(tmp, "snapshot.json")
    s = Settings.from_env({})
    prov = CountingProvider(base, now)
    times, open_cycles, calls_before = [], 0, 0
    for _ in range(cycles):
        store = Store(db, purpose="real")
        t0 = time.process_time()
        w0 = time.perf_counter()
        run_cycle_once(s, store, prov, snap, telegram=FakeTelegram(), clock=lambda: now[0],
                       fund_refresh=lambda k: F.FundamentalSnapshot(calendar_ok=True, updated=now[0]))
        times.append((time.process_time() - t0, time.perf_counter() - w0))
        store.close() if hasattr(store, "close") else None
        open_cycles += market_open(now[0])
        now[0] += 300
    key = "clave-de-prueba-solo-local-123456"
    t0 = time.perf_counter()
    seal_file(db, db + ".enc", key)
    seal_file(snap, snap + ".enc", key)
    unseal_file(db + ".enc", db + ".dec", key)
    crypto_s = time.perf_counter() - t0
    cpu = [c for c, _ in times]
    wall = [w for _, w in times]
    total_calls = sum(prov.calls.values())
    out = {
        "ciclos": cycles,
        "ciclos_con_mercado_abierto": open_cycles,
        "cpu_ciclo_mediana_s": round(statistics.median(cpu), 3),
        "cpu_ciclo_p95_s": round(sorted(cpu)[int(0.95 * len(cpu))], 3),
        "cpu_ciclo_max_s": round(max(cpu), 3),
        "pared_ciclo_mediana_s": round(statistics.median(wall), 3),
        "primer_ciclo_s": round(wall[0], 3),
        "consultas_twelvedata": prov.calls,
        "consultas_por_ciclo_abierto": round(total_calls / max(open_cycles, 1), 3),
        "creditos_estimados_dia_completo": round(total_calls / max(open_cycles, 1) * 23 * 12),
        "cifrado_y_descifrado_s": round(crypto_s, 2),
        "tamano_db_kb": os.path.getsize(db) // 1024,
        "tamano_snapshot_cifrado_kb": os.path.getsize(snap + ".enc") // 1024,
        "mensajes_telegram_simulados": FakeTelegram.sent,
    }
    print(json.dumps(out, indent=1, ensure_ascii=False))


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 576)
