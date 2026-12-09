"""Servidor web mínimo (stdlib). Sirve el panel y una API de sólo lectura.

Única acción disponible: DETENER nuevas entradas (interruptor manual).
Reanudar requiere la línea de comandos (decisión humana deliberada).
"""
from __future__ import annotations

import hmac
import json
import os
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

from .store import Store

WEB_DIR = os.path.join(os.path.dirname(__file__), "web")


def make_handler(store: Store, token: str = ""):
    class Handler(BaseHTTPRequestHandler):
        server_version = "GoldIntelligence"

        def log_message(self, fmt, *args):  # silencioso
            pass

        def _authorized(self, qs) -> bool:
            if not token:
                return True
            given = self.headers.get("X-Token") or (qs.get("token") or [""])[0]
            return hmac.compare_digest(given, token)

        def _send(self, code: int, body: bytes, ctype: str):
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Content-Security-Policy",
                             "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; "
                             "img-src 'self' data:; connect-src 'self'")
            self.end_headers()
            self.wfile.write(body)

        def _json(self, obj, code: int = 200):
            self._send(code, json.dumps(obj, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")

        def do_GET(self):
            u = urlsplit(self.path)
            qs = parse_qs(u.query)
            if u.path in ("/", "/index.html"):
                with open(os.path.join(WEB_DIR, "index.html"), "rb") as fh:
                    return self._send(200, fh.read(), "text/html; charset=utf-8")
            if u.path == "/api/health":
                return self._json({"ok": True, "ts": int(time.time())})
            if not u.path.startswith("/api/"):
                return self._json({"error": "no encontrado"}, 404)
            if not self._authorized(qs):
                return self._json({"error": "token inválido"}, 401)
            if u.path == "/api/snapshot":
                snap = store.get("snapshot")
                if snap is None:
                    return self._json({"error": "Todavía no hay análisis. Ejecuta 'demo', 'backtest' o 'paper'."}, 503)
                snap["kill_switch"] = bool(store.get("kill_switch", False))
                return self._json(snap)
            if u.path == "/api/decisions":
                lim = min(int((qs.get("limit") or ["300"])[0]), 2000)
                kind = (qs.get("kind") or [None])[0]
                return self._json(store.decisions(lim, kind))
            return self._json({"error": "no encontrado"}, 404)

        def do_POST(self):
            u = urlsplit(self.path)
            qs = parse_qs(u.query)
            if not self._authorized(qs):
                return self._json({"error": "token inválido"}, 401)
            if u.path == "/api/kill":
                store.put("kill_switch", True)
                from .models import Decision
                store.add_decision(Decision(int(time.time()), "BLOQUEO", "usuario",
                                            "Interruptor manual activado desde el panel: nuevas entradas detenidas."))
                return self._json({"ok": True, "kill_switch": True})
            return self._json({"error": "no encontrado"}, 404)

    return Handler


def serve(store: Store, host: str = "0.0.0.0", port: int = 8000, token: str = "") -> ThreadingHTTPServer:
    httpd = ThreadingHTTPServer((host, port), make_handler(store, token))
    return httpd
