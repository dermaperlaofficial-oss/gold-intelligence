"""Línea de comandos.

  python -m goldintel demo                 # datos sintéticos, sin claves; abre el panel
  python -m goldintel download --months 12 # descarga M5 reales de Twelve Data a CSV
  python -m goldintel backtest --csv data/xauusd_m5.csv
  python -m goldintel paper                # paper trading en vivo + panel
  python -m goldintel serve                # sólo panel
  python -m goldintel kill | resume | status
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import threading
import time

from .backtest import select_strategy, validate_strategy
from .config import FRACTIONAL_INSTRUMENT, RESEARCH_INSTRUMENT, ConfigError, Settings, load_dotenv
from .data import CreditMeter, TwelveData, load_csv, save_csv
from .provenance import LABEL, SYNTHETIC, ProvenanceError, check_uniform
from .engine import Engine, Runner, backtest_context, gap_flags
from .journal import Journal
from .models import Decision
from .simulator import Simulator
from .snapshot import build
from .store import Store
from .strategies import ALL_STRATEGIES, BY_KEY
from .timeframes import FrameSet

WEB_INDEX = os.path.join(os.path.dirname(__file__), "web", "index.html")


def research(base, settings: Settings, store: Store, source: str, notes: list[str], mode: str = "backtest",
             echo=print) -> dict:
    L, C = settings.limits, settings.costs
    kind = check_uniform(base)
    if store.purpose == "real" and kind == SYNTHETIC:
        raise ProvenanceError("Datos sintéticos: usa el comando 'demo'; la base real no los acepta")
    mu = settings.instrument.min_units
    notes = list(notes) + [
        f"Datos: {LABEL[kind]}.",
        f"Cuenta compatible con broker: lote mínimo {settings.instrument.min_lot:g} ({mu:g} oz). "
        "Cuenta fraccional: teórica (0,001 oz), sirve para estudiar la estrategia, no es ejecutable en un broker.",
        ("Costos ESTIMADOS (supuestos genéricos, no son de ningún broker)." if C.origin != "BROKER"
         else f"Costos del broker según: {C.reference}.")]
    fs = FrameSet(base)
    flags = gap_flags(base)
    n = len(base)
    echo(f"Velas M5: {n:,} ({time.strftime('%Y-%m-%d', time.gmtime(base[0].ts))} → "
         f"{time.strftime('%Y-%m-%d', time.gmtime(base[-1].ts))})")
    reports = []
    for s in ALL_STRATEGIES:
        r = validate_strategy(fs, s, L, C, flags=flags, latency_sec=settings.execution_latency_sec)
        o = r["out_of_sample"]
        echo(f"  {s.key:9s} {'VALIDADA' if r['passed'] else 'NO PASA':9s} OOS: {o['trades']} ops, "
             f"expectativa {o['expectancy_r']:+.3f} R, PF {o['profit_factor']}, DD {o['max_dd_r']:.1f} R")
        if not r["passed"]:
            echo("             · " + "\n             · ".join(r["reasons"]))
        reports.append(r)
    best = select_strategy(reports)
    active = best["key"] if best else None
    split = int(n * 0.6)
    journal = Journal(keep=20000)
    t_split = base[split].ts
    journal.log(t_split, "ESTRATEGIA", active or "ninguna",
                (f"Estrategia seleccionada: {BY_KEY[active].label} (mejor límite inferior de expectativa "
                 f"fuera de muestra: {best['score']:+.3f} R)." if active else
                 "Ninguna estrategia superó la validación fuera de muestra: la cuenta principal NO opera. "
                 "Las señales se registran como oportunidades rechazadas."))
    lat = dict(latency_sec=settings.execution_latency_sec, exit_lead_sec=1800)
    main = Simulator("broker", L, settings.instrument, C, journal, **lat)
    frac = Simulator("fraccional", L, FRACTIONAL_INSTRUMENT, C, journal, **lat)
    runners = ([Runner(BY_KEY[active], sim) for sim in (main, frac)] if active else
               [Runner(s, sim, validated=False) for sim in (main, frac) for s in ALL_STRATEGIES])
    shadows = {s.key: Simulator(f"sombra:{s.key}", L, RESEARCH_INSTRUMENT, C, Journal(keep=200), log_rejections=False,
                                **lat) for s in ALL_STRATEGIES}
    from .evaluation import evaluate
    from .experiments import CounterfactualTracker
    from .snapshot import learning_block
    tracker = CounterfactualTracker(C, FRACTIONAL_INSTRUMENT, latency_sec=settings.execution_latency_sec)
    frac.on_reject = tracker.on_reject
    ctxb = backtest_context(fs, flags)
    eng = Engine(runners + [Runner(BY_KEY[k], sim, experimental=True) for k, sim in shadows.items()], ctxb,
                 observers=[tracker])
    for i in range(split, n):
        eng.step(fs, i)
    for sim in [main, frac, *shadows.values()]:
        sim.force_close(base[-1])
    ctx = ctxb(runners[0], n - 1, base[-1].ts + 300)
    ctx.strategy_validated = bool(active)
    for sim, label in ((main, f"compatible con broker, mín. {settings.instrument.min_units:g} oz"),
                       (frac, "fraccional teórica")):
        acc = sim.account
        echo(f"Cuenta {label} (tramo fuera de muestra): {len(sim.trades)} operaciones, saldo USD {acc.equity:.2f} "
             f"({(acc.equity/acc.initial-1)*100:+.2f}% neto), DD máx {acc.max_dd_pct:.2f}%, rechazos {sim.rejections}")
        if sim.rejection_reasons:
            top = sorted(sim.rejection_reasons.items(), key=lambda x: -x[1])[:3]
            echo("  Principales motivos de rechazo: " + "; ".join(f"{k} ({v})" for k, v in top))
    learning_eval, _ = evaluate(tracker.records, {}, int(time.time()))
    echo(f"Seguimiento de rechazos (histórico): {tracker.counts()} · reglas evaluadas: "
         + ", ".join(f"{r['code']} n={r['n']} {r.get('verdict', '')}" for r in learning_eval["rows"][:6]))
    snap = build(mode=mode, source=source, fs=fs, main=main, frac=frac, active=active, reports=reports, shadows=shadows,
                 ctx=ctx, journal_tail=journal.tail(400), fundamentals=None, now=int(time.time()), notes=notes,
                 period={"start": base[0].ts, "split": t_split, "end": base[-1].ts},
                 learning=learning_block(learning_eval, tracker, "histórico (backtest)"))
    store.put("snapshot", snap)
    store.put("validation", {"reports": reports, "active": active, "ts": int(time.time()), "source": source,
                             "data_kind": kind, "cost_origin": C.origin})
    store.put("learning_backtest", {"evaluation": learning_eval, "counts": tracker.counts(), "ts": int(time.time())})
    return snap


def export_static(snap: dict, out_path: str) -> str:
    with open(WEB_INDEX, encoding="utf-8") as fh:
        page = fh.read()
    data = json.dumps(snap, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")
    page = page.replace("/*__SNAPSHOT__*/null", data, 1)
    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    with open(out_path, "w", encoding="utf-8") as fh:
        fh.write(page)
    return out_path


def start_server(store: Store, s: Settings, block: bool = True):
    from .server import serve
    httpd = serve(store, s.host, s.port, s.dashboard_token)
    print(f"Panel: http://{'<IP-de-este-equipo>' if s.host == '0.0.0.0' else s.host}:{s.port}"
          + (f"/?token=…" if s.dashboard_token else ""))
    if block:
        httpd.serve_forever()
    else:
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd


def run_cycle_once(s: Settings, store: Store, provider, snapshot_path: str | None = None,
                   telegram=None, clock=time.time, fund_refresh=None) -> dict:
    """Un ciclo completo de paper trading (para ejecutar cada 5 min desde GitHub Actions)."""
    from . import fundamentals as fundmod
    from .notify import Telegram, collect
    from .paper import FUND_REFRESH, PaperTrader
    now = int(clock())
    kw = {"fund_refresh": fund_refresh} if fund_refresh else {}
    trader = PaperTrader(s, store, provider, clock=clock, **kw)
    trader.h1_next = store.get("h1_next", 0)
    fc = store.get("fund_cache")
    if fc and now - fc.get("updated", 0) < FUND_REFRESH:
        trader.fund = fundmod.FundamentalSnapshot(**fc)
        trader.fund_next = fc["updated"] + FUND_REFRESH
    last_id = store.get("notify_last_id", store.last_decision_id())
    snap = trader.cycle()
    store.put("h1_next", trader.h1_next)
    store.put("fund_cache", trader.fund.__dict__)
    new = store.decisions_since(last_id)
    tg = telegram or Telegram(s.telegram_bot_token, s.telegram_chat_id)
    msgs, st = collect(snap, new, trader.shadows, store.get("notify_state", {}), now)
    sent = sum(1 for m in msgs if tg.send(m)) if tg.enabled else 0
    st["last_send_ok"] = (sent == len(msgs)) if tg.enabled else None
    store.put("notify_state", st)
    store.put("notify_last_id", new[-1]["id"] if new else last_id)
    store.prune()
    if snapshot_path:
        os.makedirs(os.path.dirname(os.path.abspath(snapshot_path)), exist_ok=True)
        with open(snapshot_path, "w", encoding="utf-8") as fh:
            json.dump(snap, fh, ensure_ascii=False, separators=(",", ":"))
    print(f"Ciclo OK · estado {snap.get('status', {}).get('state')} · decisiones nuevas {len(new)} · "
          f"avisos {len(msgs)} ({'enviados ' + str(sent) if tg.enabled else 'Telegram no configurado'})")
    return snap


def _td(s: Settings, store: Store) -> TwelveData:
    meter = CreditMeter(s.td_daily_budget, s.td_per_minute, store=store)
    return TwelveData(s.twelvedata_api_key, meter=meter, log_sink=store.add_fetch_log)


def main(argv=None) -> int:
    try:
        load_dotenv()
        s = Settings.from_env()
    except ConfigError as e:
        print(f"Configuración inválida: {e}")
        return 2
    p = argparse.ArgumentParser(prog="goldintel", description="GOLD INTELLIGENCE — simulación XAU/USD (sin dinero real)")
    sub = p.add_subparsers(dest="cmd", required=True)
    d = sub.add_parser("demo", help="demostración con datos SINTÉTICOS (base separada demo.db)")
    d.add_argument("--days", type=int, default=300)
    d.add_argument("--seed", type=int, default=11)
    d.add_argument("--serve", action="store_true")
    d.add_argument("--export", default="out/panel-demo.html")
    dl = sub.add_parser("download", help="descarga velas M5 reales (Twelve Data; consume créditos)")
    dl.add_argument("--months", type=int, default=12)
    dl.add_argument("--out", default="data/xauusd_m5.csv")
    b = sub.add_parser("backtest", help="valida estrategias y simula las cuentas con datos históricos")
    b.add_argument("--csv", required=True)
    sub.add_parser("paper", help="paper trading en vivo + panel (consume créditos)")
    sub.add_parser("serve", help="sólo el panel")
    sub.add_parser("kill", help="detiene nuevas entradas")
    sub.add_parser("resume", help="reanuda nuevas entradas (decisión humana)")
    sub.add_parser("reset-breaker", help="rearma el cortacircuitos tras revisión humana")
    sub.add_parser("status", help="estado resumido")
    c = sub.add_parser("ciclo", help="un ciclo de paper trading + avisos (para GitHub Actions)")
    c.add_argument("--snapshot", default="pub/snapshot.json")
    sub.add_parser("telegram-id", help="responde por Telegram tu TELEGRAM_CHAT_ID (no lo imprime)")
    av = sub.add_parser("avisar", help="envía un aviso de texto por Telegram")
    av.add_argument("texto")
    af = sub.add_parser("avisar-falla", help="avisa por Telegram que un ciclo falló")
    af.add_argument("detalle", nargs="?", default="")
    se = sub.add_parser("sellar", help="cifra un archivo con PANEL_KEY")
    se.add_argument("origen"); se.add_argument("destino")
    ab = sub.add_parser("abrir", help="descifra un archivo con PANEL_KEY")
    ab.add_argument("origen"); ab.add_argument("destino")
    a = p.parse_args(argv)

    if a.cmd == "demo":
        from .synthetic import generate
        store = Store(os.path.join(os.path.dirname(s.db_path) or ".", "demo.db"), purpose="demo")
        base = generate(days=a.days, seed=a.seed)
        snap = research(base, s, store, "SINTÉTICO (no son precios reales; fechas en 2099)",
                        ["DEMOSTRACIÓN con datos sintéticos generados al azar y fechados en 2099: los resultados NO "
                         "dicen nada sobre el mercado real. Sirve para verificar el sistema y el panel.",
                         "Sin noticias ni datos macro en modo demo."], mode="demo")
        print("Panel estático:", export_static(snap, a.export))
        if a.serve:
            start_server(store, s)
        return 0
    if a.cmd in ("sellar", "abrir"):
        from .crypto import CryptoError, seal_file, unseal_file
        try:
            (seal_file if a.cmd == "sellar" else unseal_file)(a.origen, a.destino, s.panel_key)
        except (CryptoError, OSError) as e:
            print(f"Error: {e}")
            return 2
        return 0
    if a.cmd == "telegram-id":
        from .notify import Telegram
        from .net import FetchError, get_json
        if not s.telegram_bot_token:
            print("Falta TELEGRAM_BOT_TOKEN.")
            return 2
        try:
            upd = get_json(f"https://api.telegram.org/bot{s.telegram_bot_token}/getUpdates")
        except FetchError:
            print("No se pudo consultar Telegram (revisá el token).")
            return 2
        chats = {u["message"]["chat"]["id"] for u in upd.get("result", [])
                 if u.get("message", {}).get("chat", {}).get("type") == "private"}
        for cid in chats:
            Telegram(s.telegram_bot_token, str(cid)).send(
                f"Tu TELEGRAM_CHAT_ID es: {cid}\nCopialo en GitHub → Settings → Secrets → Actions.")
        print(f"Respondí a {len(chats)} chat(s) privado(s). Si es 0, mandale /start a tu bot y repetí.")
        return 0
    if a.cmd == "avisar":
        from .notify import Telegram
        Telegram(s.telegram_bot_token, s.telegram_chat_id).send(a.texto[:3000])
        return 0
    if a.cmd == "avisar-falla":
        from .notify import Telegram
        Telegram(s.telegram_bot_token, s.telegram_chat_id).send(
            "🛑 Falló un ciclo de GOLD INTELLIGENCE. No se abren nuevas operaciones simuladas hasta el próximo "
            f"ciclo correcto. Revisá GitHub → Actions. {a.detalle}".strip())
        return 0
    try:
        store = Store(s.db_path, purpose="real")
    except ProvenanceError as e:
        print(f"Error: {e}")
        return 2
    if a.cmd == "download":
        candles = _td(s, store).history("M5", a.months)
        os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
        save_csv(a.out, candles)
        print(f"Guardadas {len(candles):,} velas en {a.out} (con origen y timestamp de descarga por vela)")
        return 0
    if a.cmd == "backtest":
        try:
            base = load_csv(a.csv)
            kind = check_uniform(base)
            if kind == SYNTHETIC:
                raise ProvenanceError("el CSV contiene datos SINTÉTICOS; no se aceptan en la base real (usa 'demo')")
        except (ProvenanceError, ValueError) as e:
            print(f"CSV rechazado: {e}")
            return 2
        if len(base) < 20000:
            print("Aviso: menos de ~3 meses de velas M5; la validación será poco concluyente.")
        research(base, s, store, f"CSV {LABEL[kind]}: {os.path.basename(a.csv)}",
                 ["Backtest con datos históricos. Validación en múltiplos de R sobre el 40% final (fuera de muestra) "
                  "y 4 tramos walk-forward. Las cuentas simuladas usan el tramo fuera de muestra.",
                  "En backtest no se aplican filtros de noticias ni sesgo macro (no hay histórico de esas fuentes)."])
        return 0
    if a.cmd == "paper":
        from .paper import PaperTrader
        if not store.get("validation"):
            print("Aviso: no hay validación guardada. Ejecuta 'backtest' primero; mientras tanto las cuentas "
                  "no abrirán operaciones (sólo se registran señales y cuentas sombra).")
        trader = PaperTrader(s, store, _td(s, store))
        start_server(store, s, block=False)
        trader.run_forever()
        return 0
    if a.cmd == "ciclo":
        if not s.twelvedata_api_key:
            print("Falta TWELVEDATA_API_KEY.")
            return 2
        run_cycle_once(s, store, _td(s, store), a.snapshot)
        return 0
    if a.cmd == "serve":
        start_server(store, s)
        return 0
    if a.cmd == "kill":
        store.put("kill_switch", True)
        store.add_decision(Decision(int(time.time()), "BLOQUEO", "usuario", "Interruptor manual activado (CLI)."))
        print("Nuevas entradas DETENIDAS.")
        return 0
    if a.cmd == "resume":
        store.put("kill_switch", False)
        store.add_decision(Decision(int(time.time()), "INFO", "usuario", "Interruptor manual desactivado (CLI)."))
        print("Interruptor manual desactivado. El cortacircuitos, si está activo, sigue activo.")
        return 0
    if a.cmd == "reset-breaker":
        for key in ("sim_broker", "sim_fraccional"):
            st = store.get(key)
            if st and st["account"].get("breaker"):
                st["account"].update(breaker=False, breaker_reason="", peak=st["account"]["equity"])
                store.put(key, st)
        store.add_decision(Decision(int(time.time()), "INFO", "usuario", "Cortacircuitos rearmado manualmente (CLI)."))
        print("Cortacircuitos rearmado. El drawdown se mide desde el saldo actual.")
        return 0
    if a.cmd == "status":
        snap = store.get("snapshot") or {}
        print(json.dumps({k: snap.get(k) for k in ("mode", "status", "active_strategy", "price", "credits")},
                         ensure_ascii=False, indent=1))
        print("kill_switch:", store.get("kill_switch", False))
        return 0
    return 1


if __name__ == "__main__":
    sys.exit(main())
