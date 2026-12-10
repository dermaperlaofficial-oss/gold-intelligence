"""HTTP mínimo (stdlib): sólo GET, sólo HTTPS, sólo hosts de datos y de notificaciones permitidos.

No existe ningún host de broker en la lista: el sistema no puede enviar órdenes.
"""
from __future__ import annotations

import json
import urllib.parse
import urllib.error
import urllib.request

UA = "GoldIntelligence/0.2 (simulation only)"
MAX_BYTES = 3_000_000
ALLOWED_HOSTS = frozenset({
    "api.twelvedata.com",        # precios
    "api.stlouisfed.org",        # FRED (macro)
    "www.federalreserve.gov",    # comunicados RSS
    "news.google.com",           # titulares RSS (sólo consultas específicas sobre oro y medios financieros)
    "www.fxstreet.com",          # noticias de forex y materias primas (RSS)
    "www.investing.com",         # noticias de materias primas (RSS)
    "nfs.faireconomy.media",     # calendario económico
    "api.telegram.org",          # notificaciones al celular (sólo mensajes salientes al chat del usuario)
})
SECRET_PARAMS = ("apikey", "api_key", "token", "key")


class FetchError(RuntimeError):
    pass


def redact(params: dict | None) -> dict:
    return {k: ("***" if k.lower() in SECRET_PARAMS else v) for k, v in (params or {}).items()}


def _check_url(url: str) -> None:
    parts = urllib.parse.urlsplit(url)
    if parts.scheme != "https":
        raise FetchError(f"sólo se permite HTTPS: {parts.scheme}")
    if parts.hostname not in ALLOWED_HOSTS:
        raise FetchError(f"host no permitido: {parts.hostname}")


def get(url: str, params: dict | None = None, timeout: int = 20) -> bytes:
    _check_url(url)
    if params:
        url = url + ("&" if "?" in url else "?") + urllib.parse.urlencode(params)
    req = urllib.request.Request(url, method="GET", headers={"User-Agent": UA, "Accept": "*/*"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            data = r.read(MAX_BYTES + 1)
    except urllib.error.HTTPError as e:
        # Twelve Data devuelve JSON también en errores: se conserva para diagnosticar
        body = e.read(20000) if hasattr(e, "read") else b""
        raise FetchError(f"HTTP {e.code} en {urllib.parse.urlsplit(url).hostname}: {body[:300]!r}") from None
    except Exception as e:  # red, DNS, TLS
        raise FetchError(f"{urllib.parse.urlsplit(url).hostname}: {type(e).__name__}") from None
    if len(data) > MAX_BYTES:
        raise FetchError("respuesta demasiado grande")
    return data


def get_json(url: str, params: dict | None = None, timeout: int = 20):
    raw = get(url, params, timeout)
    try:
        return json.loads(raw.decode("utf-8"))
    except Exception as e:
        raise FetchError(f"JSON inválido: {e}") from e
