"""
Publicar panisse.es con seguridad (skill publicar).

Uso (desde cualquier carpeta):
  python tools/publicar.py antes
      Comprobaciones antes del push: rama, cambios sin commit, commits por subir y sus ficheros,
      node --check de main.js, catálogo (tools/producto.py comprobar), reglas de texto en las líneas
      nuevas, acentos rotos, saltos de línea de los HTML y node tools/build.mjs.
  python tools/publicar.py despliegue [--commit <sha>] [--max 600]
      Espera a que GitHub Actions termine de desplegar ese commit (por defecto, HEAD) y da el resultado.
      Si falla, saca el final del log.
  python tools/publicar.py en-vivo <ruta> [<texto> ...]
      Pide https://panisse.es/<ruta> sin caché y comprueba que responde 200 y que contiene cada texto.

Salida en JSON. Código de salida 1 si algo falla.
"""
import glob
import json
import os
import re
import shutil
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

WEB = Path(__file__).resolve().parent.parent
SITIO = "https://panisse.es"
MARKETING = Path(r"C:\Users\Panisse Óptica Lugo\Desktop\Marketing Panisse")
ROTOS = re.compile(r"Ã[¡©­³º±‘“\x81\x89\x8d\x93\x9a]|Â[¿¡ ]|â€")   # acentos rotos por una mala codificación


def salir(datos, codigo=0):
    print(json.dumps(datos, ensure_ascii=False, indent=1))
    sys.exit(codigo)


def git(*args):
    r = subprocess.run(["git", "-C", str(WEB), *args], capture_output=True, text=True, encoding="utf-8")
    return r.stdout.strip()


def gh():
    exe = shutil.which("gh")
    if exe:
        return exe
    patron = os.path.expandvars(r"%LOCALAPPDATA%\Microsoft\WinGet\Packages\GitHub.cli_*\bin\gh.exe")
    encontrados = glob.glob(patron)
    if not encontrados:
        salir({"error": "no encuentro gh (GitHub CLI)"}, 1)
    return encontrados[0]


def correr(cmd, **kw):
    r = subprocess.run(cmd, cwd=str(WEB), capture_output=True, text=True, encoding="utf-8", errors="replace", **kw)
    return r.returncode, (r.stdout + r.stderr).strip()


def cmd_antes(_args):
    errores, avisos, hecho = [], [], []
    rama = git("rev-parse", "--abbrev-ref", "HEAD")
    if rama != "main":
        errores.append(f"estás en la rama {rama}: se publica desde main")
    git("fetch", "-q", "origin", "main")
    sin_commit = [l for l in git("status", "--porcelain").splitlines() if l.strip()]
    commits = git("log", "--format=%h %s", "origin/main..HEAD").splitlines()
    ficheros = [f for f in git("diff", "--name-only", "origin/main...HEAD").splitlines() if f]
    detras = git("rev-list", "--count", "HEAD..origin/main")
    if detras not in ("", "0"):
        errores.append(f"GitHub tiene {detras} commits que aquí no están: haz git pull --rebase antes")
    if sin_commit:
        avisos.append("hay cambios sin commit (no se publican hasta que hagas commit)")
    if not commits:
        avisos.append("no hay commits por subir")
    todos = set(ficheros) | {l[3:].strip().strip('"') for l in sin_commit}

    if "assets/js/main.js" in todos:
        c, out = correr(["node", "--check", "assets/js/main.js"])
        (errores if c else hecho).append("node --check main.js: " + ("ERROR " + out[-400:] if c else "bien"))
    if any(f in todos for f in ("assets/js/main.js", "assets/css/style.css")):
        if not (WEB / ".git" / "hooks" / "pre-commit").exists():
            avisos.append("falta el hook pre-commit: ejecuta npm run build antes del commit (copia en tools/git-hooks/)")
    if "data/products.json" in todos:
        c, out = correr([sys.executable, "tools/producto.py", "comprobar", "--desde", "origin/main"])
        try:
            res = json.loads(out)
            errores += [f"catálogo: {e}" for e in res.get("errores", [])]
            avisos += [f"catálogo: {a}" for a in res.get("avisos", [])]
            hecho.append(f"catálogo revisado: {len(res.get('revisados_a_fondo', []))} productos a fondo")
        except ValueError:
            errores.append("catálogo: " + out[-400:])

    # líneas nuevas: reglas de texto y acentos rotos
    nuevas = []
    for linea in git("diff", "-U0", "origin/main...HEAD", "--", "*.html", "*.json", "*.txt", "*.xml").splitlines():
        if linea.startswith("+") and not linea.startswith("+++"):
            nuevas.append(linea[1:])
    texto = re.sub(r"<[^>]+>", " ", "\n".join(nuevas))
    if ROTOS.search(texto):
        errores.append("acentos rotos en las líneas nuevas (Ã¡, â€…): revisa la codificación")
    if texto.strip():
        try:
            sys.path.insert(0, str(MARKETING))
            from modulo_marketing import reglas_texto
            for r in reglas_texto.revisar(texto):
                errores.append(f"reglas de texto en lo nuevo → {r}")
            hecho.append("reglas de texto en las líneas nuevas")
        except Exception as e:
            avisos.append(f"no se pudieron pasar las reglas de texto: {e}")

    for f in sorted(x for x in todos if x.endswith(".html") and (WEB / x).is_file()):
        b = (WEB / f).read_bytes()
        if b.startswith(b"\xef\xbb\xbf"):
            errores.append(f"{f}: tiene BOM (tiene que ser UTF-8 sin BOM)")
        crlf, lf = b.count(b"\r\n"), b.count(b"\n")
        if crlf and crlf != lf:
            avisos.append(f"{f}: mezcla saltos de línea CRLF y LF")

    c, out = correr(["node", "tools/build.mjs"])
    if c:
        errores.append("build FALLA: " + out[-800:])
    else:
        hecho.append("build: " + (out.splitlines()[-1] if out else "sin salida"))
    salir({"rama": rama, "commits_por_subir": commits, "ficheros": sorted(todos), "sin_commit": sin_commit,
           "hecho": hecho, "errores": errores, "avisos": avisos,
           "siguiente": "si no hay errores: git push origin main y luego python tools/publicar.py despliegue"},
          1 if errores else 0)


def cmd_despliegue(args):
    sha = git("rev-parse", args[args.index("--commit") + 1] if "--commit" in args else "HEAD")
    maximo = int(args[args.index("--max") + 1]) if "--max" in args else 600
    exe, inicio, run = gh(), time.time(), None
    while time.time() - inicio < maximo:
        c, out = correr([exe, "run", "list", "--commit", sha, "--limit", "1",
                         "--json", "databaseId,status,conclusion,url,createdAt,updatedAt"])
        lista = json.loads(out) if c == 0 and out.startswith("[") else []
        if lista:
            run = lista[0]
            if run["status"] == "completed":
                break
        time.sleep(10)
    if not run:
        salir({"commit": sha[:7], "error": f"no aparece ningún despliegue en {maximo} s (¿se hizo el push?)"}, 1)
    if run["status"] != "completed":
        salir({"commit": sha[:7], "estado": run["status"], "url": run["url"],
               "error": f"sigue en marcha tras {maximo} s; vuelve a lanzar despliegue"}, 1)
    res = {"commit": sha[:7], "resultado": run["conclusion"], "url": run["url"],
           "terminado": run["updatedAt"], "espera_s": round(time.time() - inicio)}
    if run["conclusion"] != "success":
        _, log = correr([exe, "run", "view", str(run["databaseId"]), "--log-failed"])
        res["log"] = log[-2500:]
        salir(res, 1)
    salir(res)


def cmd_en_vivo(args):
    if not args:
        salir({"error": "uso: en-vivo <ruta> [<texto> ...]"}, 1)
    ruta, textos = args[0].lstrip("/"), args[1:]
    url = f"{SITIO}/{ruta}"
    sep = "&" if "?" in url else "?"
    pet = urllib.request.Request(f"{url}{sep}nc={int(time.time())}",
                                 headers={"User-Agent": "Mozilla/5.0 (comprobacion de despliegue)", "Cache-Control": "no-cache"})
    try:
        with urllib.request.urlopen(pet, timeout=30) as r:
            cuerpo, estado, cab = r.read(), r.status, dict(r.headers)
    except urllib.error.HTTPError as e:
        salir({"url": url, "estado": e.code, "error": "no responde 200"}, 1)
    except Exception as e:
        salir({"url": url, "error": str(e)}, 1)
    html = cuerpo.decode("utf-8", errors="replace")
    faltan = [t for t in textos if t not in html]
    res = {"url": url, "estado": estado, "last_modified": cab.get("Last-Modified"),
           "tipo": cab.get("Content-Type"), "bytes": len(cuerpo),
           "textos_encontrados": [t for t in textos if t in html], "textos_que_faltan": faltan}
    if ROTOS.search(html):
        res["aviso"] = "la página en vivo tiene acentos rotos"
    salir(res, 1 if faltan or estado != 200 else 0)


if __name__ == "__main__":
    ordenes = {"antes": cmd_antes, "despliegue": cmd_despliegue, "en-vivo": cmd_en_vivo}
    if len(sys.argv) < 2 or sys.argv[1] not in ordenes:
        salir({"error": "orden: antes | despliegue | en-vivo (mira el principio del script)"}, 1)
    ordenes[sys.argv[1]](sys.argv[2:])
