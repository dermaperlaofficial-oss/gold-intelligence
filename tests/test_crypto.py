"""Cifrado del panel: AES-256-GCM + PBKDF2-HMAC-SHA256 (600 000 iteraciones), formato GI2."""
import base64
import json
import os
import shutil
import subprocess
import unittest
import zlib

from goldintel import crypto
from goldintel.crypto import HEADER_LEN, ITERATIONS, MAGIC, CryptoError, seal, unseal

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
KEY = "clave-del-panel-de-prueba-123"
DATA = json.dumps({"precio": 3781.25, "txt": "ñandú 🟡", "n": list(range(500))}, ensure_ascii=False).encode()


def page_unseal_js() -> str:
    html = open(os.path.join(ROOT, "goldintel", "web", "index.html"), encoding="utf-8").read()
    return html[html.index("async function unseal"):html.index("window.__unseal")]


class TestFormat(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.blob = seal(DATA, KEY)

    def test_parameters(self):
        self.assertEqual(ITERATIONS, 600_000)
        self.assertEqual(MAGIC, b"GI2")
        self.assertEqual(HEADER_LEN, 31)

    def test_roundtrip_and_layout(self):
        self.assertEqual(unseal(self.blob, KEY), DATA)
        self.assertEqual(self.blob[:3], b"GI2")
        self.assertEqual(len(self.blob), 31 + len(zlib.compress(DATA, 9)) + 16)   # cabecera + datos + etiqueta
        self.assertNotIn(b"3781", self.blob)
        self.assertNotIn("ñandú".encode(), self.blob)

    def test_unique_random_salt_and_nonce(self):
        blobs = [seal(b"mismo contenido", KEY) for _ in range(8)]
        salts = {b[3:19] for b in blobs}
        nonces = {b[19:31] for b in blobs}
        self.assertEqual(len(salts), 8)
        self.assertEqual(len(nonces), 8)
        self.assertEqual(len({b[31:] for b in blobs}), 8)          # mismo texto, cifrados distintos

    def test_nonce_comes_from_os_urandom(self):
        calls = []
        real = os.urandom
        try:
            crypto.os.urandom = lambda n: calls.append(n) or real(n)
            seal(b"x", KEY)
        finally:
            crypto.os.urandom = real
        self.assertEqual(calls, [16, 12])                          # sal y nonce, en cada cifrado


class TestRejections(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.blob = seal(DATA, KEY)

    def assertRejected(self, blob, key=KEY, msg="clave incorrecta o archivo alterado"):
        with self.assertRaises(CryptoError) as cm:
            unseal(blob, key)
        self.assertIn(msg, str(cm.exception))

    def flip(self, pos):
        b = bytearray(self.blob)
        b[pos] ^= 0x01
        return bytes(b)

    def test_wrong_key(self):
        self.assertRejected(self.blob, KEY + "x")
        self.assertRejected(self.blob, "otra-clave-totalmente-distinta")

    def test_tampered_ciphertext_tag_salt_nonce(self):
        self.assertRejected(self.flip(31))                 # primer byte del texto cifrado
        self.assertRejected(self.flip(len(self.blob) - 1)) # etiqueta
        self.assertRejected(self.flip(5))                  # sal (cambia la clave derivada)
        self.assertRejected(self.flip(25))                 # nonce (AAD)

    def test_header_version_is_checked(self):
        self.assertRejected(b"GI1" + self.blob[3:], msg="formato de cifrado no admitido")
        self.assertRejected(b"XXX" + self.blob[3:], msg="formato de cifrado no admitido")

    def test_corrupted_or_truncated(self):
        self.assertRejected(b"", msg="inválido o incompleto")
        self.assertRejected(self.blob[:40], msg="inválido o incompleto")
        self.assertRejected(self.blob[:-1])                # etiqueta truncada
        self.assertRejected(self.blob + b"\x00")           # byte extra
        self.assertRejected(os.urandom(200), msg="formato")

    def test_valid_tag_but_not_zlib_is_corrupt(self):
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM
        salt, nonce = os.urandom(16), os.urandom(12)
        header = MAGIC + salt + nonce
        key = crypto._key(KEY, salt)
        blob = header + AESGCM(key).encrypt(nonce, b"esto no es zlib", header)
        self.assertRejected(blob, msg="contenido corrupto")

    def test_short_key_refused(self):
        with self.assertRaises(CryptoError):
            seal(DATA, "corta")


@unittest.skipUnless(shutil.which("node"), "node no disponible")
class TestBrowserCompatibility(unittest.TestCase):
    """Usa la MISMA función unseal() del panel, ejecutada con WebCrypto (node)."""

    def run_js(self, js, *args):
        r = subprocess.run(["node", "-e", js, *args], capture_output=True, text=True, timeout=120)
        return r.stdout.strip() + r.stderr.strip()

    def browser_open(self, blob, key):
        js = page_unseal_js() + (
            "\nconst b=Buffer.from(process.argv[1],'base64');"
            "unseal(b.buffer.slice(b.byteOffset,b.byteOffset+b.length), process.argv[2])"
            ".then(o=>console.log('OK '+JSON.stringify(o))).catch(e=>console.log('ERR '+e.message));")
        return self.run_js(js, base64.b64encode(blob).decode(), key)

    def test_python_to_browser(self):
        out = self.browser_open(seal(DATA, KEY), KEY)
        self.assertTrue(out.startswith("OK "), out)
        self.assertEqual(json.loads(out[3:]), json.loads(DATA))

    def test_browser_rejects_wrong_key_tamper_and_corruption(self):
        blob = seal(DATA, KEY)
        self.assertIn("ERR clave incorrecta o archivo alterado", self.browser_open(blob, KEY + "x"))
        bad = bytearray(blob); bad[40] ^= 1
        self.assertIn("ERR clave incorrecta o archivo alterado", self.browser_open(bytes(bad), KEY))
        bad = bytearray(blob); bad[22] ^= 1                      # nonce (AAD)
        self.assertIn("ERR clave incorrecta o archivo alterado", self.browser_open(bytes(bad), KEY))
        self.assertIn("ERR formato de cifrado no admitido", self.browser_open(b"GI1" + blob[3:], KEY))
        self.assertIn("ERR archivo cifrado inválido o incompleto", self.browser_open(blob[:30], KEY))

    def test_browser_to_python(self):
        """Un archivo GI2 creado con WebCrypto (como lo haría un navegador) se abre en Python."""
        js = """
const zlib=require('zlib'); const S=crypto.subtle;
(async()=>{ const salt=crypto.getRandomValues(new Uint8Array(16)), nonce=crypto.getRandomValues(new Uint8Array(12));
  const header=new Uint8Array(31); header.set(new TextEncoder().encode('GI2')); header.set(salt,3); header.set(nonce,19);
  const base=await S.importKey('raw', new TextEncoder().encode(process.argv[1]), 'PBKDF2', false, ['deriveKey']);
  const key=await S.deriveKey({name:'PBKDF2',salt,iterations:600000,hash:'SHA-256'}, base, {name:'AES-GCM',length:256}, false, ['encrypt']);
  const plain=zlib.deflateSync(Buffer.from(process.argv[2],'utf8'));
  const ct=new Uint8Array(await S.encrypt({name:'AES-GCM',iv:nonce,additionalData:header,tagLength:128}, key, plain));
  const out=new Uint8Array(31+ct.length); out.set(header); out.set(ct,31); console.log(Buffer.from(out).toString('base64')); })();"""
        out = self.run_js(js, KEY, DATA.decode())
        self.assertEqual(unseal(base64.b64decode(out), KEY), DATA)


if __name__ == "__main__":
    unittest.main()
