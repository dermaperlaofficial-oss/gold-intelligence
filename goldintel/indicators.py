"""Indicadores técnicos (sin dependencias). Devuelven listas alineadas; None durante el calentamiento.
Cada valor en el índice i usa sólo datos <= i (sin mirar el futuro)."""
from __future__ import annotations


def ema(values: list, n: int) -> list:
    out = [None] * len(values)
    k = 2.0 / (n + 1)
    start = next((i for i, v in enumerate(values) if v is not None), None)
    if start is None:
        return out
    acc, prev = 0.0, None
    for i in range(start, len(values)):
        v = values[i]
        if v is None:
            return out  # serie con huecos: se detiene (no inventa datos)
        j = i - start
        if j < n - 1:
            acc += v
        elif j == n - 1:
            acc += v
            prev = acc / n
            out[i] = prev
        else:
            prev = prev + k * (v - prev)
            out[i] = prev
    return out


def true_range(h: list, l: list, c: list) -> list:
    tr = []
    for i in range(len(c)):
        if i == 0:
            tr.append(h[0] - l[0])
        else:
            pc = c[i - 1]
            tr.append(max(h[i] - l[i], abs(h[i] - pc), abs(l[i] - pc)))
    return tr


def atr(h: list, l: list, c: list, n: int = 14) -> list:
    tr = true_range(h, l, c)
    out = [None] * len(tr)
    if len(tr) < n:
        return out
    prev = sum(tr[:n]) / n
    out[n - 1] = prev
    for i in range(n, len(tr)):
        prev = (prev * (n - 1) + tr[i]) / n
        out[i] = prev
    return out


def rsi(c: list, n: int = 14) -> list:
    out = [None] * len(c)
    if len(c) <= n:
        return out
    gains = losses = 0.0
    for i in range(1, n + 1):
        d = c[i] - c[i - 1]
        gains += max(d, 0)
        losses += max(-d, 0)
    ag, al = gains / n, losses / n

    def val(ag, al):
        if al == 0:
            return 100.0 if ag > 0 else 50.0
        return 100 - 100 / (1 + ag / al)

    out[n] = val(ag, al)
    for i in range(n + 1, len(c)):
        d = c[i] - c[i - 1]
        ag = (ag * (n - 1) + max(d, 0)) / n
        al = (al * (n - 1) + max(-d, 0)) / n
        out[i] = val(ag, al)
    return out


def donchian_prev(h: list, l: list, n: int = 20) -> tuple[list, list]:
    """Máximo/mínimo de las n velas ANTERIORES (excluye la actual)."""
    hi = [None] * len(h)
    lo = [None] * len(l)
    for i in range(n, len(h)):
        hi[i] = max(h[i - n:i])
        lo[i] = min(l[i - n:i])
    return hi, lo


def ratio(a: list, b: list) -> list:
    return [(x / y) if (x is not None and y) else None for x, y in zip(a, b)]
