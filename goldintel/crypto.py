"""Cifrado del estado y del panel: AES-256-GCM con clave derivada por PBKDF2-HMAC-SHA256.

El repositorio de GitHub es público (Actions y Pages gratis), así que todo lo que se
publica va cifrado con PANEL_KEY. El panel descifra en el navegador del celular con
WebCrypto (AES-GCM y PBKDF2 nativos). PANEL_KEY nunca se publica.

Formato "GI2" (todos los campos en binario, en este orden):

    offset  largo  campo
    0       3      marca de formato y versión: b"GI2"
    3       16     sal de PBKDF2 (aleatoria, os.urandom, nueva en cada cifrado)
    19      12     nonce de AES-GCM (aleatorio, os.urandom, nuevo en cada cifrado)
    31      n+16   texto cifrado de AES-256-GCM seguido de la etiqueta de 16 bytes

  * Clave: PBKDF2-HMAC-SHA256(PANEL_KEY, sal, 600 000 iteraciones) → 32 bytes (AES-256).
    Como la sal cambia en cada cifrado, cada archivo usa además una clave distinta.
  * Datos adicionales autenticados (AAD): los primeros 31 bytes (marca + sal + nonce).
    Alterar la versión, la sal o el nonce invalida la etiqueta.
  * El contenido se comprime con zlib antes de cifrar.
  * Al abrir: se verifica la etiqueta de AES-GCM ANTES de usar cualquier dato; si no
    coincide (clave incorrecta, archivo alterado o corrupto) se rechaza sin devolver nada.

Dependencia: `cryptography` (versión fijada en requirements-servidor.txt). Sólo la usa
el servidor que cifra/descifra el estado; el resto del sistema funciona sin ella.

Migración futura: los 3 primeros bytes indican la versión. Un formato nuevo ("GI3")
se agregaría así: (1) el lector acepta GI2 y GI3; (2) el escritor pasa a GI3; (3) el
próximo ciclo reescribe el estado en GI3; (4) tras confirmar que no quedan archivos
GI2, se elimina el lector GI2. Versiones desconocidas se rechazan siempre.
"""
from __future__ import annotations

import hashlib
import os
import zlib

MAGIC = b"GI2"
SALT_LEN = 16
NONCE_LEN = 12
TAG_LEN = 16
HEADER_LEN = len(MAGIC) + SALT_LEN + NONCE_LEN      # 31
ITERATIONS = 600_000
MIN_KEY_LEN = 16
SUPPORTED = (MAGIC,)


class CryptoError(ValueError):
    pass


def _aesgcm(key: bytes):
    try:
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    except ImportError as e:   # pragma: no cover - depende del entorno
        raise CryptoError("Falta el paquete 'cryptography' (pip install -r requirements-servidor.txt)") from e
    return AESGCM(key)


def _key(secret: str, salt: bytes) -> bytes:
    if not isinstance(secret, str) or len(secret) < MIN_KEY_LEN:
        raise CryptoError(f"PANEL_KEY debe tener al menos {MIN_KEY_LEN} caracteres")
    return hashlib.pbkdf2_hmac("sha256", secret.encode("utf-8"), salt, ITERATIONS, 32)


def seal(data: bytes, secret: str) -> bytes:
    salt, nonce = os.urandom(SALT_LEN), os.urandom(NONCE_LEN)
    header = MAGIC + salt + nonce
    ct = _aesgcm(_key(secret, salt)).encrypt(nonce, zlib.compress(data, 9), header)
    return header + ct


def unseal(blob: bytes, secret: str) -> bytes:
    if not isinstance(blob, (bytes, bytearray)) or len(blob) < HEADER_LEN + TAG_LEN:
        raise CryptoError("archivo cifrado inválido o incompleto")
    blob = bytes(blob)
    if blob[:3] not in SUPPORTED:
        raise CryptoError(f"formato de cifrado no admitido: {blob[:3]!r}")
    header = blob[:HEADER_LEN]
    salt, nonce = blob[3:3 + SALT_LEN], blob[3 + SALT_LEN:HEADER_LEN]
    try:
        from cryptography.exceptions import InvalidTag
    except ImportError as e:   # pragma: no cover
        raise CryptoError("Falta el paquete 'cryptography'") from e
    try:
        plain = _aesgcm(_key(secret, salt)).decrypt(nonce, blob[HEADER_LEN:], header)
    except InvalidTag:
        raise CryptoError("clave incorrecta o archivo alterado") from None
    try:
        return zlib.decompress(plain)
    except zlib.error:
        raise CryptoError("contenido corrupto") from None


def seal_file(src: str, dst: str, secret: str) -> None:
    with open(src, "rb") as fh:
        blob = seal(fh.read(), secret)
    with open(dst, "wb") as fh:
        fh.write(blob)


def unseal_file(src: str, dst: str, secret: str) -> None:
    with open(src, "rb") as fh:
        data = unseal(fh.read(), secret)
    with open(dst, "wb") as fh:
        fh.write(data)
