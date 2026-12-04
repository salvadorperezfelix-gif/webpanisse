# Web Panisse (panisse.es)

Web estática de Panisse Óptica: catálogo de gafas, fichas de producto, blog, servicios y páginas de marca.
Repositorio en GitHub (`webpanisse`, rama `main`). Al hacer push a `main`, GitHub Actions la construye y la publica.

- **Datos y reglas del negocio** (dirección, horario, marcas, exclusivas, palabras prohibidas): `C:\Users\Panisse Óptica Lugo\Desktop\DIRECTOR OPTICA\negocio\datos-negocio.md`. Si la web no coincide, manda ese fichero.
- **No es de aquí:** anuncios, ficha de Google, SEO de fuera de la web (directorios, Search Console) → `Desktop\Marketing Panisse`. Desde allí llegan encargos para esta web.

## Publicar
- Publicar = commit + `git push` a `main`. Se hace con la skill `publicar` (`tools/publicar.py antes | despliegue | en-vivo`).
- Si lo pide Félix en esta sesión: haz push al terminar, sin volver a preguntar (quiere ver los cambios en producción).
- Si el cambio viene de la sesión de Marketing o lo propones tú: **pide antes el "sí" de Félix** (regla de `reglas_negocio.json`).
- Después del push, espera a que termine el despliegue de GitHub Actions y comprueba la página en vivo antes de decir "ya está".

## Antes de cada push
1. Si has tocado `assets/js/main.js`, ejecuta `node --check assets/js/main.js`. Un error de sintaxis rompe toda la web.
2. **La web carga `main.min.js` y `style.min.css`**, y GitHub Actions no los regenera.
   - Los regenera el hook de git `.git/hooks/pre-commit`: en cada commit ejecuta `npm run build:js` y `build:css` y los añade al commit. Si la minificación falla, el commit se aborta.
   - Hay una copia versionada en `tools/git-hooks/pre-commit`. Si se vuelve a clonar el repo, cópiala a `.git/hooks/`; hasta entonces, ejecuta `npm run build` a mano.
3. `node tools/build.mjs`. Si hay referencias rotas, falla.

## Build y despliegue
- GitHub Actions ejecuta `node tools/build.mjs` y publica solo `_site/`. Lo que no esté en su lista no se publica. La lista: HTML, `blog/`, `assets/`, `data/products.json`, robots, llms.txt y favicons.
- El build genera:
  - una ficha estática por producto (`gafas-<id>.html`, con la plantilla `producto.html`);
  - las tarjetas prerenderizadas del catálogo y de las páginas de marca;
  - `sitemap.xml` y `sitemap-images.xml` (a partir de los bloques curados de `sitemap-images.xml` y de products.json);
  - el `?v=<hash>` de CSS, JS y products.json.
- No pongas versiones `?v=` a mano ni edites un sitemap.xml (ya no existe en el repo).
- **Imagen reemplazada = nombre nuevo** (por ejemplo, `-f` → `-fr`). Cloudflare guarda los assets en caché durante 1 año. No hace falta purgar Cloudflare.
- Enlaces a productos: `gafas-<id>.html`. `producto.html?id=` solo redirige.
- Para probar en local: `node tools/build.mjs` y sirve `_site/` (`python -m http.server --directory _site`).

## Edición de ficheros
- Los HTML van en CRLF y UTF-8 sin BOM. Edítalos con la herramienta Edit o con Node.
- **Nunca uses `Set-Content`, `Out-File` ni `Get-Content`** de PowerShell sobre HTML: rompen los acentos.
- Si añades un artículo al blog, actualiza también las dos tarjetas del blog en `index.html`.

## Citas
- El calendario de reservas se incrusta desde `citas.panisse.es`, que es Cal.com en Docker en el miniPC, a través del túnel de Cloudflare.
- Si Docker no está arrancado, el widget cae.
- El enlace directo para pedir cita es `https://citas.panisse.es/panisse/estudio-visual`.

## Productos del catálogo
- Altas, bajas, precios y fotos de producto: skill `alta-producto`, con la herramienta `tools/producto.py` (`fotos`, `alta`, `baja`, `comprobar`).
- Las skills de `.claude/skills/` no van a git, porque el repositorio es público: viven solo en este PC.

## Skills útiles (plugin claude-seo)
- `seo-drift`: antes y después de un cambio grande.
- `seo-google`: indexación y Core Web Vitals reales.
- `seo-images`.
- `seo-schema`: fichas y LocalBusiness.
