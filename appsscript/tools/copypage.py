"""Genera una página para copiar desde el iPad los 3 archivos de Apps Script (un botón por archivo)."""
import json, os, sys
D = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "dist")
files = [("GoldIntelligence.gs", "Código", "Reemplaza todo el contenido de Código.gs"),
         ("Panel.html", "Panel", "Archivo HTML nuevo llamado Panel"),
         ("appsscript.json", "Manifiesto", "Configuración del proyecto → mostrar appsscript.json")]
data = {f: open(os.path.join(D, f), encoding="utf-8").read() for f, _, _ in files}
blob = json.dumps(data, ensure_ascii=False).replace("</", "<\\/")
cards = "".join(f'''<article class="card"><div><h2>{label}</h2><p class="fn">{f}</p><p class="hint">{hint}</p>
<p class="size">{len(data[f].encode())//1024 or 1} KB · {data[f].count(chr(10))+1} líneas</p></div>
<button data-f="{f}">Copiar</button></article>''' for f, label, hint in files)
html = f'''<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>GOLD INTELLIGENCE · archivos para Apps Script</title>
<meta name="claude:search" content="Página con tres botones para copiar al portapapeles los archivos del bot GOLD INTELLIGENCE (código, panel y manifiesto) y pegarlos en el editor de Google Apps Script desde un iPad o celular. Tarjetas grandes con el nombre de cada archivo, su tamaño y un botón Copiar.">
<style>
/* VOICE: sobria, de trabajo. IDEA: etiquetas de un archivador. PICTURE: tres tarjetas con botón grande.
   COLOUR: tinta oscura sobre blanco, acento dorado. TYPE: Inter Tight. LAYOUT: una columna. */
:root{{color-scheme:light dark;--bg:light-dark(#fff,#14110b);--ink:light-dark(#17140d,#f5efe2);--mut:light-dark(#6b6355,#b3a993);--gold:light-dark(#a8740a,#e3b341);--card:light-dark(#faf6ec,#1f1a10)}}
:root[data-theme=light]{{color-scheme:light}}:root[data-theme=dark]{{color-scheme:dark}}
*{{box-sizing:border-box;min-width:0}}body{{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 "Inter Tight",system-ui,sans-serif}}
@media (prefers-reduced-motion:reduce){{*,*::before,*::after{{animation:none!important;transition:none!important}}}}
main{{max-width:640px;margin:0 auto;padding:28px 18px 48px}}h1{{font-size:clamp(28px,6vw,40px);line-height:1.05;margin:0 0 8px;text-wrap:balance}}
.lead{{color:var(--mut);margin:0 0 22px}}.card{{display:flex;gap:14px;align-items:center;justify-content:space-between;background:var(--card);border-radius:14px;padding:16px 16px 16px 18px;margin:12px 0}}
h2{{margin:0;font-size:20px}}.fn{{margin:2px 0;font-weight:600;color:var(--gold);overflow-wrap:anywhere}}.hint,.size{{margin:0;color:var(--mut);font-size:14px}}
button{{flex:none;min-height:48px;min-width:104px;border:0;border-radius:12px;background:var(--ink);color:var(--bg);font:600 17px/1 inherit;cursor:pointer}}
button.ok{{background:var(--gold);color:#17140d}}button:focus-visible{{outline:3px solid var(--gold);outline-offset:2px}}
#st{{min-height:1.5em;font-weight:600}}textarea{{width:100%;height:120px;margin-top:8px;font:13px ui-monospace,monospace;display:none}}.note{{color:var(--mut);font-size:14px;margin-top:24px}}
</style></head><body><main>
<h1>Archivos para Google Apps Script</h1>
<p class="lead">Tocá Copiar, pasá al editor de Apps Script y pegá. Versión {json.loads(json.dumps(data["GoldIntelligence.gs"].split("GI_VERSION = '")[1].split("'")[0]))} · sólo simulación, sin claves.</p>
{cards}
<p id="st" role="status"></p><textarea id="ta" aria-label="Texto para copiar a mano"></textarea>
<p class="note">Ningún archivo contiene claves: las claves se cargan aparte, en las Propiedades del script.</p>
</main>
<script id="data" type="application/json">{blob}</script>
<script>{{
const F = JSON.parse(document.getElementById('data').textContent), st = document.getElementById('st'), ta = document.getElementById('ta');
document.querySelectorAll('button[data-f]').forEach(b => b.addEventListener('click', async () => {{
  const t = F[b.dataset.f];
  try {{ await navigator.clipboard.writeText(t); document.querySelectorAll('button').forEach(x => {{ x.classList.remove('ok'); x.textContent = 'Copiar'; }});
    b.classList.add('ok'); b.textContent = 'Copiado'; st.textContent = b.dataset.f + ' copiado (' + t.length.toLocaleString('es-AR') + ' caracteres).'; ta.style.display = 'none'; }}
  catch (e) {{ ta.value = t; ta.style.display = 'block'; ta.focus(); ta.select(); st.textContent = 'El navegador no permitió copiar solo: el texto quedó seleccionado abajo, usá Copiar del menú.'; }}
}}));
}}</script></body></html>'''
open(sys.argv[1], "w", encoding="utf-8").write(html)
print(sys.argv[1], len(html)//1024, "KB")
