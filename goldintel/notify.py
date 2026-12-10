"""Notificaciones al celular por Telegram (sólo mensajes salientes, sólo al chat del usuario).

Qué avisa, comparando cada ciclo con el anterior (estado guardado en la base):
  * Inicio del bot y cambios de estado (OPERANDO / OBSERVANDO / EN PAUSA / DETENIDO) con su motivo.
  * Oportunidades detectadas y descartadas (agrupadas por ciclo, con el porqué).
  * Órdenes, entradas y salidas simuladas, con costos y resultado neto.
  * Operaciones de las cuentas sombra (evaluación teórica).
  * Bloqueos, errores, pausas de seguridad y cambios de estrategia.
  * Cambios de tendencia (H1, H4, D1) y de régimen de volatilidad (M15, H1).
  * Noticias de alto impacto y eventos del calendario próximos.
  * Resumen de análisis cada hora (con el porqué de no operar) y resumen del día.

Los mensajes son texto plano. Nunca incluyen claves ni tokens.
"""
from __future__ import annotations

import hashlib
import time

from .markethours import market_open, trading_day_key, trading_week_key
from .net import FetchError, get_json
from .models import side_name

TG_MAX = 3900
TREND_TFS = ("H1", "H4", "D1")
VOL_TFS = ("M15", "H1")
STRATEGY_NEEDS = {
    "scalping": ("H1", "retroceso a la EMA20 en M5 con vela de rechazo, entre 04:00 y 14:00 de Buenos Aires"),
    "intraday": ("H4", "ruptura del máximo/mínimo de 20 velas M15, entre 04:00 y 16:00 de Buenos Aires"),
    "swing": ("D1", "retroceso a la EMA20 en H4 con cierre a favor"),
}
STATE_ICON = {"OPERANDO": "🟢", "OBSERVANDO": "🟡", "EN PAUSA": "⏸️", "DETENIDO": "🛑"}


def ba_time(ts: int) -> str:
    """Hora de Buenos Aires (UTC-3, sin horario de verano)."""
    return time.strftime("%d/%m %H:%M", time.gmtime(ts - 3 * 3600))


def _h(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()[:16]


class Telegram:
    def __init__(self, token: str, chat_id: str, fetch=get_json):
        self.token, self.chat_id, self.fetch = token, chat_id, fetch

    @property
    def enabled(self) -> bool:
        return bool(self.token and self.chat_id)

    def send(self, text: str) -> bool:
        if not self.enabled:
            return False
        ok = True
        for part in split(text):
            try:
                r = self.fetch(f"https://api.telegram.org/bot{self.token}/sendMessage",
                               {"chat_id": self.chat_id, "text": part, "disable_web_page_preview": "true"})
                ok = ok and bool(isinstance(r, dict) and r.get("ok"))
            except FetchError:
                ok = False
        return ok


def split(text: str, n: int = TG_MAX) -> list[str]:
    parts, cur = [], ""
    for line in text.split("\n"):
        while len(line) > n:
            parts.append(line[:n])
            line = line[n:]
        if len(cur) + len(line) + 1 > n:
            parts.append(cur)
            cur = ""
        cur = f"{cur}\n{line}" if cur else line
    if cur:
        parts.append(cur)
    return parts


def why_not_trading(snap: dict) -> list[str]:
    """Explica, estrategia por estrategia, por qué no hay operación."""
    out = []
    st = snap.get("status", {})
    if st.get("state") != "OPERANDO":
        out.append(f"Estado {st.get('state')}: {st.get('reason')}")
    trends = {r["tf"]: r for r in (snap.get("analysis") or {}).get("timeframes", [])}
    active = snap.get("active_strategy")
    for key, (tf, cond) in STRATEGY_NEEDS.items():
        row = trends.get(tf)
        if not row or row.get("trend_dir", 0) == 0:
            msg = f"{key}: sin tendencia clara en {tf}, no busca entradas"
        else:
            msg = f"{key}: tendencia {tf} {row['trend']}; espera {cond}"
        if key != active:
            msg += " (si aparece señal, se registra pero no se ejecuta: estrategia no validada)"
        out.append(msg)
    bad = [p for p in snap.get("protections", []) if not p.get("ok")]
    for p in bad[:5]:
        out.append(f"Protección activa: {p['name']} — {p['detail']}")
    return out


def account_line(a: dict) -> str:
    m = a.get("metrics") or {}
    return (f"{a.get('label')}: USD {a.get('equity'):.2f} ({a.get('return_pct'):+.2f}% neto), "
            f"{m.get('trades', 0)} ops, DD máx {a.get('max_dd_pct'):.2f}%")


def hourly_summary(snap: dict) -> str:
    p, an = snap["price"], snap.get("analysis") or {}
    age = p.get("data_age_min")
    lines = [f"📊 Análisis XAU/USD · {ba_time(snap['generated_at'])}",
             f"Precio {p['last']:.2f}" + (f" ({p['change_pct']:+.2f}% día)" if p.get("change_pct") is not None else "")
             + (f" · datos con {age:.0f} min de demora" if age is not None else ""),
             f"{STATE_ICON.get(snap['status']['state'], '')} {snap['status']['state']}: {snap['status']['reason']}",
             an.get("summary", "")]
    vols = [f"{r['tf']} {r['volatility']}" for r in an.get("timeframes", []) if r["tf"] in VOL_TFS]
    if vols:
        lines.append("Volatilidad: " + ", ".join(vols))
    f = snap.get("fundamentals") or {}
    if f.get("bias_text"):
        lines.append("Fundamental: " + f["bias_text"])
    lines.append("Por qué no opera / qué espera:")
    lines += [" • " + x for x in why_not_trading(snap)]
    for k in ("account", "account_fractional"):
        if snap.get(k):
            lines.append(" " + account_line(snap[k]))
    if snap.get("credits"):
        c = snap["credits"]
        lines.append(f"Créditos Twelve Data hoy: {c['used']}/{c['budget']}")
    return "\n".join(x for x in lines if x)


def _decision_messages(decs: list[dict]) -> list[str]:
    msgs, opp = [], {}
    for d in decs:
        k = d["kind"]
        acct = (d.get("data") or {}).get("account", "")
        if k in ("SEÑAL", "RECHAZO"):
            key = (d["ts"], d["strategy"], (d.get("data") or {}).get("side"))
            o = opp.setdefault(key, {"strategy": d["strategy"], "ts": d["ts"], "side": (d.get("data") or {}).get("side"),
                                     "reason": "", "rejected": {}})
            if k == "SEÑAL":
                o["reason"] = d["message"]
            else:
                o["rejected"][acct or "-"] = d["message"].split(": ", 1)[-1]
        elif k in ("ORDEN", "ENTRADA", "SALIDA"):
            icon = {"ORDEN": "📝", "ENTRADA": "✅", "SALIDA": "🏁"}[k]
            msgs.append(f"{icon} {k} simulada · cuenta {acct or '-'} · {d['strategy']} · {ba_time(d['ts'])}\n{d['message']}")
        elif k in ("BLOQUEO", "ESTRATEGIA"):
            msgs.append(f"⚠️ {k} · {ba_time(d['ts'])}\n{d['message']}")
        elif k == "INFO":
            msgs.append(f"ℹ️ {d['message']}")
    if opp:
        acc = [o for o in opp.values() if not o["rejected"]]
        rej = [o for o in opp.values() if o["rejected"]]
        lines = [f"🔍 Oportunidades: {len(opp)} detectadas · {len(rej)} descartadas"]
        for o in list(opp.values())[:6]:
            side = side_name(o["side"]) if o["side"] in (1, -1) else ""
            lines.append(f"• {ba_time(o['ts'])} {o['strategy']} {side}: {o['reason'].split(': ', 1)[-1][:220]}")
            for acct, why in list(o["rejected"].items())[:2]:
                lines.append(f"   ✗ descartada ({acct}): {why[:260]}")
        if len(opp) > 6:
            lines.append(f"… y {len(opp) - 6} más (ver panel)")
        if acc:
            lines.append(f"{len(acc)} aprobadas por las protecciones (ver órdenes)")
        msgs.insert(0, "\n".join(lines))
    return msgs


def weekly_report(snap: dict, week: str) -> str:
    """Informe semanal: cuentas, seguimiento de rechazos y propuestas (nunca se aplican solas)."""
    lines = [f"🧠 Informe semanal {week} · GOLD INTELLIGENCE (simulación)"]
    for k in ("account", "account_fractional"):
        if snap.get(k):
            lines.append(account_line(snap[k]))
    sm = snap.get("shadow_metrics") or {}
    if sm:
        lines.append("Cuentas sombra: " + " · ".join(f"{k} {m.get('trades', 0)} ops {m.get('expectancy_r') or 0:+.2f} R"
                                                    for k, m in sm.items()))
    L = snap.get("learning") or {}
    ev, cnt = L.get("evaluation") or {}, L.get("counts") or {}
    lines.append("Rechazos en seguimiento experimental: " + ", ".join(f"{k} {v}" for k, v in cnt.items()))
    for r in (ev.get("rows") or [])[:6]:
        ci = r.get("ci95") or [0, 0]
        lines.append(f" • {r['name']}: n={r['n']}, {r.get('mean_r', 0):+.2f} R (IC95 {ci[0]:+.2f}/{ci[1]:+.2f}) → "
                     f"{r.get('verdict', '')}")
    props = ev.get("proposals") or []
    if props:
        lines.append("Propuestas (requieren tu aprobación; no se aplican solas):")
        lines += [f" ▸ {p['text']} [{p['status']}]" for p in props]
    else:
        lines.append("Sin propuestas: todavía no hay evidencia suficiente para sugerir cambios.")
    return "\n".join(lines)


ARROW = {"alcista": "⬆️ alcista", "bajista": "⬇️ bajista", "neutral": "➖ neutral", "incierta": "↕️ incierta"}


def news_message(n: dict) -> str:
    """Noticia con su análisis: el HECHO separado de la INTERPRETACIÓN (que nunca es una certeza)."""
    if "direccion" not in n:                                   # formato anterior
        return f"📰 {n['title']}\n{n.get('source')} · {ba_time(n['ts'])} · {', '.join(n.get('tags', []))}"
    rel = n.get("relevancia") or {}
    fuentes = ", ".join(n.get("sources") or [n.get("source", "")])
    return (f"📰 Oro · {n.get('tipo', 'noticia')}"
            f"\n🗞️ Qué pasó: {n.get('que_paso') or n['hecho']['texto']}"
            f"\n✅ Hecho: {n['hecho']['estado']} · {fuentes} · {ba_time(n['ts'])}"
            f"\n🎯 Por qué importa para el oro ({rel.get('nivel')} relevancia: {', '.join(rel.get('canales', []))}): {n['interpretacion']}"
            f"\n📊 Posible impacto: {ARROW.get(n['direccion'], n['direccion'])} · magnitud {n['magnitud']}"
            f" · horizonte {n['horizonte']} · confianza {n['confianza']}"
            f"\n🔤 Titular original: {n['title']}"
            f"\nℹ️ {n['aviso']}")

def collect(snap: dict, new_decisions: list[dict], shadows: dict, state: dict, now: int) -> tuple[list[str], dict]:
    """Devuelve (mensajes, nuevo_estado). `state` es lo notificado en el ciclo anterior."""
    st = dict(state or {})
    msgs: list[str] = []
    first = not st.get("started")
    if not snap or "status" not in snap:
        return msgs, st
    status = snap["status"]
    if first:
        msgs.append("🚀 GOLD INTELLIGENCE en marcha · PAPER TRADING (sin dinero real, sin broker)\n"
                    f"Fuente: {snap.get('source')}. Te aviso de análisis, oportunidades, decisiones, "
                    "operaciones simuladas, noticias, tendencia, volatilidad, errores y pausas.")
        st["started"] = now
    elif status.get("state") != st.get("status"):
        msgs.append(f"{STATE_ICON.get(status['state'], '')} Estado: {st.get('status')} → {status['state']}\n"
                    f"Motivo: {status['reason']}")
    st["status"] = status.get("state")

    msgs += _decision_messages(new_decisions)

    # Cuentas sombra (evaluación teórica por estrategia)
    sh_prev = st.get("shadows", {})
    sh_new = {}
    for key, sim in shadows.items():
        ntr, pos = len(sim.trades), (sim.position.id if sim.position else None)
        prev = sh_prev.get(key, {"trades": ntr if first else 0, "pos": pos if first else None})
        if pos and pos != prev.get("pos"):
            p = sim.position
            msgs.append(f"🧪 Sombra {key}: {side_name(p.side)} {p.units:.3f} oz a {p.entry_price:.2f} "
                        f"(stop {p.stop:.2f}, objetivo {p.target:.2f}). {p.reason[:200]}")
        for t in sim.trades[prev.get("trades", 0):]:
            msgs.append(f"🧪 Sombra {key}: cierre de {side_name(t.side)} por {t.exit_reason} · "
                        f"{t.net_pnl:+.2f} USD ({t.r_multiple:+.2f} R) netos de costos")
        sh_new[key] = {"trades": ntr, "pos": pos}
    st["shadows"] = sh_new

    # Tendencia y volatilidad
    rows = {r["tf"]: r for r in (snap.get("analysis") or {}).get("timeframes", [])}
    tr_prev, vol_prev = st.get("trends", {}), st.get("vols", {})
    for tf in TREND_TFS:
        if tf in rows and not first and tf in tr_prev and tr_prev[tf] != rows[tf]["trend"]:
            msgs.append(f"📈 Cambio de tendencia {tf}: {tr_prev[tf]} → {rows[tf]['trend']} "
                        f"(precio {rows[tf]['close']:.2f}, EMA50 {rows[tf].get('ema50')})")
    for tf in VOL_TFS:
        if tf in rows and not first and tf in vol_prev and vol_prev[tf] != rows[tf]["volatility"]:
            msgs.append(f"🌡️ Volatilidad {tf}: {vol_prev[tf]} → {rows[tf]['volatility']} (ATR {rows[tf].get('atr')})")
    st["trends"] = {tf: rows[tf]["trend"] for tf in TREND_TFS if tf in rows}
    st["vols"] = {tf: rows[tf]["volatility"] for tf in VOL_TFS if tf in rows}

    # Noticias y calendario
    f = snap.get("fundamentals") or {}
    # Lista ordenada (no un set): al recortar a 300 se conservan las MÁS RECIENTES (v0.4.2; antes un set
    # sin orden podía descartar huellas recientes y repetir una noticia ya enviada).
    sent = list(dict.fromkeys(st.get("news", [])))
    def important(n):
        if n.get("impact") == "alto":
            return True
        rel = (n.get("relevancia") or {}).get("nivel")
        return rel == "alta" and n.get("magnitud") == "media" and n.get("direccion") in ("alcista", "bajista")
    fresh = [n for n in f.get("news", []) if important(n) and now - n.get("ts", 0) <= 3 * 3600
             and _h(n["title"]) not in sent]
    for n in fresh[:3]:
        msgs.append(news_message(n))
        if _h(n["title"]) not in sent:
            sent.append(_h(n["title"]))
    st["news"] = sent[-300:]
    ev_sent = list(dict.fromkeys(st.get("events", [])))
    for e in f.get("events", []):
        if e.get("impact") == "High" and 0 <= e["ts"] - now <= 3600 and _h(e["title"] + str(e["ts"])) not in ev_sent:
            mins = (e["ts"] - now) // 60
            msgs.append(f"🗓️ En {mins} min: {e['title']} ({e.get('country')}, alto impacto). "
                        "No se abren operaciones de corto plazo 30 min antes y después.")
            ev_sent.append(_h(e["title"] + str(e["ts"])))
    st["events"] = ev_sent[-200:]

    # Resumen horario (con el mercado abierto) y diario
    hour = now // 3600
    if market_open(now) and (first or st.get("hour") != hour):
        msgs.append(hourly_summary(snap))
        st["hour"] = hour
    day = trading_day_key(now)
    if st.get("day") and st["day"] != day:
        lines = [f"📅 Resumen del día {st['day']}"]
        for k in ("account", "account_fractional"):
            if snap.get(k):
                lines.append(account_line(snap[k]))
        msgs.append("\n".join(lines))
    st["day"] = day
    # Informe semanal al cambiar la semana de trading, y aviso inmediato de propuestas nuevas
    week = trading_week_key(now)
    if st.get("week") and st["week"] != week:
        msgs.append(weekly_report(snap, st["week"]))
    st["week"] = week
    sent_p = set(st.get("proposals_sent", []))
    for prop in ((snap.get("learning") or {}).get("evaluation") or {}).get("proposals", []):
        key = f"{prop['code']}|{prop['status']}"
        if key not in sent_p:
            msgs.append(f"🧪 Evidencia nueva sobre una regla\n{prop['text']}\nEstado: {prop['status']}")
            sent_p.add(key)
    st["proposals_sent"] = sorted(sent_p)[-50:]
    return msgs, st
