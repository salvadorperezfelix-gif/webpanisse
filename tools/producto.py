"""
Catálogo de panisse.es: fotos, alta, baja y comprobación de productos (skill alta-producto).

Uso (desde cualquier carpeta):
  python tools/producto.py fotos <marca_slug> <id> <foto1> [<foto2> ...] [--modo recorte|oficial|estudio]
         [--relleno 0.62] [--varillas 0.85] [--ancho 0.82] [--sufijo r]
      Deja cada foto en assets/img/products/<marca_slug>/<id>-1.jpg, -2.jpg… (600x480, JPEG 93).
      La 1 es la principal (frontal). Crea una hoja de contacto para revisarlas y dice su ruta.
      --modo recorte (por defecto): fotos de estudio con fondo gris o degradado (las de Félix).
      --modo oficial: fotos de la marca con fondo blanco o transparente. Mismo tamaño para todas.
      --modo estudio: fotos de la marca sobre fondo gris claro con degradado (Tarian): iguala el fondo
          a blanco sin tocar el color de la montura y luego las coloca como en "oficial".
      Si el fichero ya existe, no lo pisa: Cloudflare guarda las imágenes un año. Usa --sufijo r → <id>-1r.jpg.
  python tools/producto.py alta <fichas.json>
      Añade los productos (uno o una lista) detrás del último de su marca. Si falta image/gallery,
      las toma de las fotos <id>-N.jpg de su carpeta. Enlaza los colores ("variants") en los dos sentidos.
  python tools/producto.py baja <id> [<id> ...]
      Quita productos vendidos y los enlaces de color que apuntaban a ellos. No borra las fotos.
  python tools/producto.py comprobar [<id> ...] [--desde <ref>]
      Revisa todo el catálogo. Revisa a fondo (fotos, precio, textos) los ids dados o, si no das
      ninguno, los que han cambiado respecto al último commit (o respecto a <ref>, p. ej. origin/main).

Salida en JSON. Código de salida 1 si hay errores (los avisos no paran).
"""
import json
import re
import subprocess
import sys
import tempfile
from datetime import date
from pathlib import Path

WEB = Path(__file__).resolve().parent.parent
JSON_PATH = WEB / "data" / "products.json"
IMG_DIR = WEB / "assets" / "img" / "products"
MARKETING = Path(r"C:\Users\Panisse Óptica Lugo\Desktop\Marketing Panisse")
TAM = (600, 480)
TIPOS = {"sol", "graduadas"}
SIN_PRECIO = {"ic-berlin", "glare"}          # "Consultar precio"
SIN_LENTES = {"antica-occhialeria"}          # descripciones sin hablar de lentes
OBLIGATORIOS = ["id", "name", "brand", "brand_slug", "type", "price", "variant", "image", "gallery", "description", "specs"]


def salir(datos, codigo=0):
    print(json.dumps(datos, ensure_ascii=False, indent=1))
    sys.exit(codigo)


# ---------- products.json (indent 2, CRLF, UTF-8 sin BOM, sin salto final) ----------
def leer(texto=None):
    return json.loads(texto if texto is not None else JSON_PATH.read_text(encoding="utf-8"))


def guardar(productos):
    s = json.dumps(productos, ensure_ascii=False, indent=2).replace("\n", "\r\n")
    JSON_PATH.write_bytes(s.encode("utf-8"))


def en_head(ref="HEAD"):
    r = subprocess.run(["git", "-C", str(WEB), "show", f"{ref}:data/products.json"], capture_output=True)
    return leer(r.stdout.decode("utf-8")) if r.returncode == 0 else []


# ---------- fotos ----------
def _blanco(img):
    from PIL import Image
    img = img.convert("RGBA")
    fondo = Image.new("RGBA", img.size, (255, 255, 255, 255))
    return Image.alpha_composite(fondo, img).convert("RGB")


def _caja(arr, oscuro, densidad):
    import numpy as np
    mask = arr.min(axis=2) < oscuro
    h, w = mask.shape
    filas = np.where(mask.sum(axis=1) / w >= densidad)[0]
    cols = np.where(mask.sum(axis=0) / h >= densidad)[0]
    if not filas.size or not cols.size:
        return None
    return int(cols[0]), int(filas[0]), int(cols[-1]), int(filas[-1])


def _recorte(img, relleno, varillas):
    """Método de la carpeta panis: fondo a blanco, caja por densidad, recorte 5:4."""
    import numpy as np
    from PIL import Image
    arr = np.array(img)
    arr[arr.min(axis=2) > 225] = [255, 255, 255]
    img = Image.fromarray(arr)
    caja = _caja(arr, 180, 0.03)
    if not caja:
        raise ValueError("no se ven las gafas (foto vacía o demasiado clara)")
    c0, r0, c1, r1 = caja
    gw, gh = (c1 - c0) * varillas, (r1 - r0)
    cx, cy = (c0 + c1) / 2, (r0 + r1) / 2
    if gw / max(gh, 1) >= 1.25:
        cw = gw / relleno; ch = cw / 1.25
    else:
        ch = gh / relleno; cw = ch * 1.25
    cw, ch = int(round(cw)), int(round(ch))
    if cw > img.width or ch > img.height:
        # La foto no deja margen alrededor de las gafas (p. ej. Einstoffen, muy apaisadas): se amplía
        # el lienzo con blanco en vez de recortar las gafas.
        lienzo = Image.new("RGB", (max(cw, img.width), max(ch, img.height)), (255, 255, 255))
        ox, oy = (lienzo.width - img.width) // 2, (lienzo.height - img.height) // 2
        lienzo.paste(img, (ox, oy))
        img, cx, cy = lienzo, cx + ox, cy + oy
    x0 = max(0, min(int(cx - cw / 2), img.width - cw))
    y0 = max(0, min(int(cy - ch / 2), img.height - ch))
    return img.crop((x0, y0, x0 + cw, y0 + ch)).resize(TAM, Image.LANCZOS)


def _oficial(imgs, ancho):
    """Fotos de marca: recorta al contenido y centra en 600x480 blanco, misma escala para todas."""
    import numpy as np
    from PIL import Image
    recortes = []
    for img in imgs:
        arr = np.array(img)
        arr[arr.min(axis=2) > 225] = [255, 255, 255]          # fondo gris claro → blanco
        img = Image.fromarray(arr)
        caja = _caja(arr, 245, 0.002)
        recortes.append(img.crop((caja[0], caja[1], caja[2] + 1, caja[3] + 1)) if caja else img)
    f = recortes[0]
    escala = min(TAM[0] * ancho / f.width, TAM[1] * ancho / f.height)
    salida = []
    for r in recortes:
        e = min(escala, TAM[0] * 0.95 / r.width, TAM[1] * 0.95 / r.height)
        r = r.resize((max(1, round(r.width * e)), max(1, round(r.height * e))), Image.LANCZOS)
        lienzo = Image.new("RGB", TAM, (255, 255, 255))
        lienzo.paste(r, ((TAM[0] - r.width) // 2, (TAM[1] - r.height) // 2))
        salida.append(lienzo)
    return salida


def _plano(img):
    """Fondo de estudio gris con degradado → blanco: estima el fondo (máximo local amplio, suavizado)
    y divide por él. La montura, más oscura y fina, no entra en la estimación y conserva su color."""
    import numpy as np
    from PIL import Image, ImageFilter
    peq = img.resize((600, round(600 * img.height / img.width)), Image.BILINEAR)
    fondo = peq.convert("L").filter(ImageFilter.MaxFilter(41)).filter(ImageFilter.GaussianBlur(25))
    fondo = np.array(fondo.resize(img.size, Image.BILINEAR)).astype(np.float32)
    arr = np.array(img).astype(np.float32) / np.maximum(fondo[..., None], 1) * 255 * 1.02
    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8))


def _opcion(args, nombre, defecto, tipo=str):
    if nombre in args:
        i = args.index(nombre)
        v = args[i + 1]
        del args[i:i + 2]
        return tipo(v)
    return defecto


def cmd_fotos(args):
    from PIL import Image, ImageDraw
    modo = _opcion(args, "--modo", "recorte")
    relleno = _opcion(args, "--relleno", 0.62, float)
    varillas = _opcion(args, "--varillas", 0.85, float)
    ancho = _opcion(args, "--ancho", 0.82, float)
    sufijo = _opcion(args, "--sufijo", "")
    if len(args) < 3 or modo not in ("recorte", "oficial", "estudio"):
        salir({"error": "uso: fotos <marca_slug> <id> <foto1> [<foto2> ...] [--modo recorte|oficial|estudio]"}, 1)
    marca, pid, fuentes = args[0], args[1], [Path(a) for a in args[2:]]
    if not re.fullmatch(r"[a-z0-9-]+", pid):
        salir({"error": f"id no válido para URL: {pid} (solo minúsculas, números y guiones)"}, 1)
    faltan = [str(f) for f in fuentes if not f.is_file()]
    if faltan:
        salir({"error": "no encuentro estas fotos", "fotos": faltan}, 1)
    carpeta = IMG_DIR / marca
    destinos = [carpeta / f"{pid}-{n}{sufijo}.jpg" for n in range(1, len(fuentes) + 1)]
    ya = [str(d.relative_to(WEB)) for d in destinos if d.exists()]
    if ya:
        salir({"error": "ya existen (no se pisan: Cloudflare guarda la vieja un año). Usa --sufijo r", "ficheros": ya}, 1)
    imgs = [_blanco(Image.open(f)) for f in fuentes]
    if modo == "estudio":
        imgs = [_plano(i) for i in imgs]
    finales = _oficial(imgs, ancho) if modo in ("oficial", "estudio") else [_recorte(i, relleno, varillas) for i in imgs]
    carpeta.mkdir(parents=True, exist_ok=True)
    for img, d in zip(finales, destinos):
        img.save(d, "JPEG", quality=93)
    hoja = Image.new("RGB", (TAM[0] * len(finales) + 10 * (len(finales) - 1), TAM[1] + 30), (200, 200, 200))
    dib = ImageDraw.Draw(hoja)
    for n, img in enumerate(finales):
        hoja.paste(img, (n * (TAM[0] + 10), 30))
        dib.text((n * (TAM[0] + 10) + 8, 8), f"{n + 1}" + (" (principal: tiene que ser la frontal)" if n == 0 else ""), fill=(0, 0, 0))
    vista = Path(tempfile.gettempdir()) / f"producto_vista_{pid}.jpg"
    hoja.save(vista, "JPEG", quality=85)
    salir({"fotos": [d.relative_to(WEB).as_posix() for d in destinos], "modo": modo,
           "hoja_de_contacto": str(vista),
           "siguiente": "mira la hoja; si la 1 no es la frontal, bórralas y repite con las fotos en otro orden"})


# ---------- alta / baja ----------
def _fotos_de(p):
    carpeta = IMG_DIR / p["brand_slug"]
    nums = []
    for f in carpeta.glob(f"{p['id']}-*.jpg"):
        m = re.fullmatch(re.escape(p["id"]) + r"-(\d+)([a-z]*)\.jpg", f.name)
        if m:
            nums.append((int(m.group(1)), f))
    return [f.relative_to(WEB).as_posix() for _, f in sorted(nums)]


def cmd_alta(args):
    if len(args) != 1:
        salir({"error": "uso: alta <fichas.json>"}, 1)
    nuevos = json.loads(Path(args[0]).read_text(encoding="utf-8"))
    nuevos = nuevos if isinstance(nuevos, list) else [nuevos]
    productos = leer()
    ids = {p["id"] for p in productos}
    avisos = []
    for p in nuevos:
        if p.get("id") in ids:
            salir({"error": f"ya existe en el catálogo: {p.get('id')}"}, 1)
        if not p.get("gallery"):
            p["gallery"] = _fotos_de(p)
        if not p.get("image") and p["gallery"]:
            p["image"] = p["gallery"][0]
        p.pop("is_new", None)                           # «Nuevo» lo calcula el build con la fecha de alta
        p.setdefault("alta", date.today().isoformat())
        orden = OBLIGATORIOS[:5] + ["alta"] + OBLIGATORIOS[5:]
        p = {k: p[k] for k in orden if k in p} | {k: v for k, v in p.items() if k not in orden}
        pos = max((i for i, q in enumerate(productos) if q["brand_slug"] == p["brand_slug"]), default=len(productos) - 1) + 1
        productos.insert(pos, p)
        ids.add(p["id"])
    por_id = {p["id"]: p for p in productos}
    for p in nuevos:                                    # colores enlazados en los dos sentidos
        for v in p.get("variants", []):
            otro = por_id.get(v["id"])
            if not otro:
                avisos.append(f"{p['id']}: el color enlazado {v['id']} no existe")
                continue
            if not p.get("color_swatch"):
                avisos.append(f"{p['id']}: tiene variants pero le falta color_swatch")
                continue
            lista = otro.setdefault("variants", [])
            if not any(x["id"] == p["id"] for x in lista):
                lista.append({"id": p["id"], "color": p["color_swatch"], "label": p["variant"]})
    guardar(productos)
    salir({"añadidos": [p["id"] for p in nuevos], "avisos": avisos,
           "siguiente": "python tools/producto.py comprobar"})


def cmd_baja(args):
    if not args:
        salir({"error": "uso: baja <id> [<id> ...]"}, 1)
    productos = leer()
    quitar = set(args)
    no = sorted(quitar - {p["id"] for p in productos})
    if no:
        salir({"error": "no están en el catálogo", "ids": no}, 1)
    fotos = [i for p in productos if p["id"] in quitar for i in (p.get("gallery") or [p.get("image")]) if i]
    productos = [p for p in productos if p["id"] not in quitar]
    for p in productos:
        if p.get("variants"):
            p["variants"] = [v for v in p["variants"] if v["id"] not in quitar]
            if not p["variants"]:
                del p["variants"]
    guardar(productos)
    salir({"quitados": sorted(quitar), "fotos_que_quedan_sin_usar": fotos,
           "siguiente": "python tools/producto.py comprobar"})


# ---------- comprobar ----------
def _reglas():
    try:
        sys.path.insert(0, str(MARKETING))
        from modulo_marketing import reglas_texto
        return reglas_texto.revisar
    except Exception as e:                                # sin el módulo, se avisa y se sigue
        return lambda _t, _e=e: [f"(no se pudieron pasar las reglas de texto: {_e})"]


def cmd_comprobar(args):
    from PIL import Image
    productos = leer()
    errores, avisos = [], []
    vistos = set()
    for p in productos:
        pid = p.get("id", "?")
        faltan = [k for k in OBLIGATORIOS if k not in p]
        if faltan:
            errores.append(f"{pid}: faltan campos {faltan}")
        if pid in vistos:
            errores.append(f"{pid}: id repetido")
        vistos.add(pid)
        if not re.fullmatch(r"[a-z0-9-]+", pid):
            errores.append(f"{pid}: id no válido para URL")
        if p.get("type") not in TIPOS:
            errores.append(f"{pid}: type debe ser sol o graduadas")
        for img in [p.get("image")] + list(p.get("gallery") or []):
            if img and not (WEB / img).is_file():
                errores.append(f"{pid}: no existe la foto {img}")
    por_id = {p["id"]: p for p in productos if "id" in p}
    for p in productos:
        for v in p.get("variants", []):
            if v.get("id") not in por_id:
                errores.append(f"{p['id']}: enlaza el color {v.get('id')}, que no existe")
            elif not any(x["id"] == p["id"] for x in por_id[v["id"]].get("variants", [])):
                avisos.append(f"{p['id']} enlaza a {v['id']}, pero no al revés")

    ref = "HEAD"
    if "--desde" in args:
        i = args.index("--desde"); ref = args[i + 1]; del args[i:i + 2]
    antes = {p["id"]: p for p in en_head(ref)}
    marcas = {p["brand_slug"] for p in antes.values()}
    a_fondo = args or [pid for pid, p in por_id.items() if antes.get(pid) != p]
    revisar = _reglas()
    for pid in a_fondo:
        p = por_id.get(pid)
        if not p:
            avisos.append(f"{pid}: no está en el catálogo")
            continue
        slug = p.get("brand_slug")
        if marcas and slug not in marcas:
            avisos.append(f"{pid}: marca nueva «{slug}» (mira references/marca-nueva.md de la skill)")
        precio = p.get("price")
        if slug in SIN_PRECIO and precio is not None:
            errores.append(f"{pid}: {p.get('brand')} va sin precio (price: null, «Consultar precio»)")
        elif slug not in SIN_PRECIO and not (isinstance(precio, int) and precio > 0):
            avisos.append(f"{pid}: sin precio en euros (price: {precio})")
        texto = " ".join(str(p.get(k, "")) for k in ("name", "variant", "description"))
        for r in revisar(texto):
            errores.append(f"{pid}: reglas de texto → {r}")
        if slug in SIN_LENTES and re.search(r"\blente|\bcristal", p.get("description", ""), re.I):
            errores.append(f"{pid}: en Antica no se habla de las lentes, solo de la montura")
        n = len(p.get("description", ""))
        if not 80 <= n <= 450:
            avisos.append(f"{pid}: descripción de {n} caracteres (lo normal: 120-300)")
        specs = p.get("specs", {})
        for k in ("material", "genero"):
            if not specs.get(k):
                errores.append(f"{pid}: falta specs.{k}")
        for k in ("calibre", "puente", "varilla"):
            if specs.get(k) and not re.fullmatch(r"\d{2,3} mm", specs[k]):
                avisos.append(f"{pid}: specs.{k} «{specs[k]}» (formato: «52 mm»)")
        for img in p.get("gallery") or []:
            f = WEB / img
            if f.is_file():
                tam = Image.open(f).size
                if tam != TAM:
                    avisos.append(f"{pid}: {img} mide {tam[0]}x{tam[1]} (el catálogo usa 600x480)")
        if len(p.get("gallery") or []) < 2:
            avisos.append(f"{pid}: solo tiene una foto (lo normal: frontal y 3/4)")
    salir({"productos": len(productos), "revisados_a_fondo": a_fondo, "errores": errores, "avisos": avisos},
          1 if errores else 0)


if __name__ == "__main__":
    if len(sys.argv) < 2 or sys.argv[1] not in ("fotos", "alta", "baja", "comprobar"):
        salir({"error": "orden: fotos | alta | baja | comprobar (mira el principio del script)"}, 1)
    {"fotos": cmd_fotos, "alta": cmd_alta, "baja": cmd_baja, "comprobar": cmd_comprobar}[sys.argv[1]](sys.argv[2:])
