// Genera _site/ para GitHub Pages: copia solo lo público, crea una página por producto,
// prerenderiza catálogos, versiona assets por hash y genera los sitemaps.
// Uso: node tools/build.mjs   (falla con código 1 si encuentra referencias rotas)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { addImageDims } from './medidas-imagenes.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, '_site');
const SITE = 'https://panisse.es';
const TODAY = new Date().toISOString().slice(0, 10);

const ROOT_FILE_RE = /^(.+\.html|favicon.*|apple-touch-icon\.png|robots\.txt|llms\.txt|panisse[0-9a-f]+\.txt|CNAME|site\.webmanifest)$/;
const COPY_DIRS = ['assets', 'blog'];
const SKIP_IN_DIRS = p => /(^|[\\/])_draft([\\/]|$)/.test(p) || p.endsWith('.md');
const NOT_INDEXABLE = new Set(['404.html', 'producto.html']);

const BRAND_GRIDS = {
  'ic-berlin-lugo.html': ['icberlin-catalog-grid', 'ic-berlin'],
  'einstoffen-lugo.html': ['einstoffen-catalog-grid', 'einstoffen'],
  'antica-occhialeria-lugo.html': ['antica-catalog-grid', 'antica-occhialeria'],
  'glare-lugo.html': ['glare-catalog-grid', 'glare'],
  'tarian-lugo.html': ['tarian-catalog-grid', 'tarian'],
  'ray-ban-meta-lugo.html': ['rbmeta-catalog-grid', 'ray-ban-meta'],
};
// Páginas de marca que llevan además una ItemList (JSON-LD) con sus fichas
const BRAND_ITEMLIST = new Set(['tarian-lugo.html', 'ray-ban-meta-lugo.html']);
// Colecciones con página propia dentro de una marca (campo "coleccion" de products.json):
// su rejilla, la miga de pan de sus fichas y el nombre de su ItemList.
const COLECCION = { 'ray-ban-meta': { name: 'Ray-Ban Meta', page: 'ray-ban-meta-lugo.html' } };
const inGrid = (p, slug) => p.brand_slug === slug || p.coleccion === slug;
// Marcas que se prueban en tienda sin cita (Félix, 20-12-2026): solo Tarian
const SIN_CITA = new Set(['tarian']);

const read = p => fs.readFileSync(p, 'utf8');
const write = (p, s) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, s, 'utf8'); };
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const productUrl = id => `gafas-${id}.html`;
const abs = p => /^https?:/.test(p) ? p : `${SITE}/${p.replace(/^\/+/, '')}`;
const typeLabel = p => (p.type === 'sol' ? 'Sol' : 'Graduadas');
const typeLong = p => (p.type === 'sol' ? 'Gafas de sol' : 'Gafas graduadas');
// Página que explica cada tipo de gafa, y la de las marcas de diseño: a ellas enlazan la miga y una línea de cada ficha
const typePage = p => (p.type === 'sol' ? 'gafas-de-sol-lugo.html' : 'gafas-graduadas-lugo.html');
const DISENO = new Set(['ic-berlin', 'einstoffen', 'glare', 'antica-occhialeria', 'tarian']);
const enlaceTexto = (href, t) => `<a href="${href}" style="color:var(--color-text);text-decoration:underline;text-underline-offset:3px;">${t}</a>`;
const masDeEsto = p => `Más ${enlaceTexto(typePage(p), `${typeLong(p).toLowerCase()} en Lugo`)}${DISENO.has(p.brand_slug) ? ` y ${enlaceTexto('gafas-de-diseno-lugo.html', 'gafas de diseño y de autor')}` : ''} para probarte en la tienda.`;
// Color de una gafa dentro de una frase (igual que en main.js)
const colorEnFrase = v => String(v || '').toLowerCase().replace(/\bg-?15\b/g, m => m.toUpperCase()).replace(/\b(transitions|chromance)\b/g, m => m[0].toUpperCase() + m.slice(1));
// Título de las tres parecidas: dice lo que son
const tituloParecidas = (p, r) => `Otras ${r.every(x => x.type === p.type) ? typeLong(p).toLowerCase() : 'gafas'}${r.every(x => x.brand_slug === p.brand_slug) ? ` ${esc(p.brand)}` : ''}`;
const priceText = p => (p.price ? `${p.price} €` : 'Consultar precio');

function must(html, re, replacement, what) {
  if (!re.test(html)) throw new Error(`Plantilla: no se encontró ${what}`);
  return html.replace(re, replacement);
}
function setInner(html, id, inner) {
  const re = new RegExp(`(<([a-z0-9]+)\\b[^>]*\\bid="${id}"[^>]*>)[\\s\\S]*?(</\\2>)`);
  return must(html, re, (_, open, _t, close) => open + inner + close, `#${id}`);
}
function setAttr(html, id, attr, value) {
  const re = new RegExp(`<[a-z0-9]+\\b[^>]*\\bid="${id}"[^>]*>`);
  return must(html, re, tag => {
    const a = new RegExp(`\\s${attr}="[^"]*"`);
    return a.test(tag) ? tag.replace(a, ` ${attr}="${esc(value)}"`) : tag.replace(/\s*\/?>$/, m => ` ${attr}="${esc(value)}"${m}`);
  }, `#${id}[${attr}]`);
}
function gitDate(rel) {
  try {
    return execFileSync('git', ['log', '-1', '--format=%cs', '--', rel], { cwd: ROOT, encoding: 'utf8' }).trim() || TODAY;
  } catch { return TODAY; }
}
function copyDir(src, dst) {
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    if (SKIP_IN_DIRS(s)) continue;
    if (e.isDirectory()) copyDir(s, d);
    else { fs.mkdirSync(dst, { recursive: true }); fs.copyFileSync(s, d); }
  }
}
function walk(dir, acc = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    e.isDirectory() ? walk(p, acc) : acc.push(p);
  }
  return acc;
}

// ── Tarjeta de producto (debe coincidir con renderCard de main.js) ──
function renderCard(p, { listitem = false } = {}) {
  const waMsg = encodeURIComponent(`Hola, me gustaría reservar las gafas ${p.brand} ${p.name} para probarlas en vuestra tienda. ¿Cuándo puedo pasarme?`);
  return `
      <article class="product-card" data-type="${esc(p.type)}" data-brand="${esc(p.brand_slug)}" data-gender="${esc(p.specs?.genero || '')}" data-price="${p.price || 0}" data-name="${esc(p.brand + ' ' + p.name)}"${p.is_new ? ' data-new="true"' : ''}${listitem ? ' role="listitem"' : ''}>
        <a href="${productUrl(p.id)}" class="product-card__link" aria-label="Ver ${esc(p.brand + ' ' + p.name)}">
          <div class="product-card__image-wrap">
            <img src="${esc(p.image || p.placeholder)}" alt="${esc(`${p.brand} ${p.name} — ${p.variant}`)}" class="product-card__image is-loaded" loading="lazy" decoding="async" />
            ${p.is_new ? '<div class="product-card__badge">Nuevo</div>' : ''}
          </div>
          <div class="product-card__info">
            <span class="product-card__brand">${esc(p.brand)}</span>
            <h3 class="product-card__name">${esc(p.name)}</h3>
            <span class="product-card__variant">${p.type === 'sol' ? 'De sol' : 'Graduadas'} en ${esc(colorEnFrase(p.variant))}</span>
            <p class="product-card__price">${priceText(p)}</p>
          </div>
        </a>
        <a href="https://wa.me/34614296965?text=${waMsg}" class="product-card__reserve" target="_blank" rel="noopener noreferrer" aria-label="Reservar ${esc(p.brand + ' ' + p.name)} en tienda por WhatsApp">Reservar en tienda</a>
      </article>`;
}

// Orden del catálogo: primero los estudios y talleres de diseño; después, las casas de gran distribución. Dentro de cada
// grupo, las marcas van intercaladas; dentro de cada marca, lo nuevo y un color de cada modelo antes que los demás colores.
const ORDEN_MARCAS = [
  ['tarian', 'ic-berlin', 'einstoffen', 'glare', 'antica-occhialeria'],
  ['swarovski', 'ray-ban', 'emporio-armani', 'michael-kors', 'mr-boho', 'polaroid'],
];
// Unas vueltas con una gafa de cada marca y el resto repartido en proporción, sin dos seguidas de la misma marca si se puede
function intercala(listas, vueltas) {
  const cola = listas.filter(l => l.length).map(l => ({ l, i: 0 })), out = [];
  let previa;
  const pon = c => { out.push(c.l[c.i++]); previa = c; };
  for (let v = 0; v < vueltas; v++) for (const c of cola) if (c.i < c.l.length) pon(c);
  for (let quedan; (quedan = cola.filter(c => c.i < c.l.length)).length;) {
    const otras = quedan.filter(c => c !== previa), turno = c => (c.i + 0.5) / c.l.length;
    pon((otras.length ? otras : quedan).reduce((a, b) => (turno(b) < turno(a) ? b : a)));
  }
  return out;
}
function catalogOrder(products) {
  const deMarca = b => {
    const l = products.filter(p => p.brand_slug === b), vistos = new Set();
    const repe = new Map(l.map(p => [p, vistos.has(p.name) || !vistos.add(p.name)]));
    return l.map((p, i) => [p, i]).sort(([a, i], [b, j]) => repe.get(a) - repe.get(b) || !!b.is_new - !!a.is_new || i - j).map(([p]) => p);
  };
  const resto = [...new Set(products.map(p => p.brand_slug))].filter(b => !ORDEN_MARCAS.flat().includes(b));
  return [...intercala(ORDEN_MARCAS[0].map(deMarca), 2), ...intercala([...ORDEN_MARCAS[1], ...resto].map(deMarca), 1)];
}

// Página de cada marca: landing propia o su sección en marcas.html
const BRAND_PAGE = {
  'ic-berlin': 'ic-berlin-lugo.html', einstoffen: 'einstoffen-lugo.html', 'antica-occhialeria': 'antica-occhialeria-lugo.html',
  glare: 'glare-lugo.html', tarian: 'tarian-lugo.html',
};
const brandPage = slug => BRAND_PAGE[slug] || `marcas.html#${slug}`;
// Miga de pan de una ficha: su colección, si tiene página propia; si no, la marca
const crumbOf = p => COLECCION[p.coleccion] || { name: p.brand, page: brandPage(p.brand_slug) };

// Mismo modelo en otros colores: misma marca y nombre, más los "variants" declarados
function siblingsOf(p, products) {
  const declared = new Set((p.variants || []).map(v => v.id));
  return products.filter(x => x.id !== p.id && (declared.has(x.id) || (x.brand_slug === p.brand_slug && x.name === p.name)));
}

// Relacionados rotativos: los 3 siguientes de la misma marca y tipo (en círculo), para que
// todas las fichas reciban enlaces y no solo las primeras de cada marca.
function relatedFor(p, products) {
  const sib = new Set(siblingsOf(p, products).map(x => x.id));
  const pick = [];
  const take = pool => {
    const i = pool.findIndex(x => x.id === p.id);
    for (let k = 1; k <= pool.length && pick.length < 3; k++) {
      const x = pool[(Math.max(i, 0) + k) % pool.length];
      if (x.id !== p.id && !sib.has(x.id) && !pick.includes(x)) pick.push(x);
    }
  };
  take(products.filter(x => x.brand_slug === p.brand_slug && x.type === p.type));
  take(products.filter(x => x.brand_slug === p.brand_slug));
  take(products.filter(x => x.type === p.type));
  return pick;
}

function productDescription(p) {
  const base = p.description?.trim()
    || `${typeLong(p)} ${p.brand} ${p.name} en ${p.variant}. Pruébalas en Panisse Óptica, Rúa do Teatro, Lugo, con asesoramiento de óptico-optometrista.`;
  return base.length > 158 ? base.slice(0, 155).replace(/\s+\S*$/, '') + '…' : base;
}

function productJsonLd(p) {
  const url = `${SITE}/${productUrl(p.id)}`;
  const images = (p.gallery?.length ? p.gallery : [p.image]).filter(Boolean).map(abs);
  const crumbs = {
    '@context': 'https://schema.org', '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Inicio', item: `${SITE}/` },
      { '@type': 'ListItem', position: 2, name: 'Catálogo', item: `${SITE}/catalogo.html` },
      { '@type': 'ListItem', position: 3, name: crumbOf(p).name, item: `${SITE}/${crumbOf(p).page}` },
      { '@type': 'ListItem', position: 4, name: `${p.name} ${p.variant}`, item: url },
    ],
  };
  // Sin precio no hay Offer válido: se omite Product para no generar errores en Search Console.
  const product = p.price ? {
    '@context': 'https://schema.org', '@type': 'Product',
    name: `${p.brand} ${p.name}`,
    ...(p.description ? { description: p.description } : {}),
    image: images, sku: p.id, color: p.variant,
    // EAN de la caja y referencia del fabricante, si constan en products.json
    ...(p.ean ? { gtin13: p.ean } : {}),
    ...(p.mpn ? { mpn: p.mpn } : {}),
    brand: { '@type': 'Brand', name: p.brand },
    url,
    offers: {
      '@type': 'Offer', priceCurrency: 'EUR', price: p.price,
      availability: 'https://schema.org/InStoreOnly', url,
      seller: { '@id': `${SITE}/#business` },
      // Las gafas del catálogo no se envían (envios.html): reserva y recogida en tienda
      shippingDetails: { '@type': 'OfferShippingDetails', doesNotShip: true, shippingDestination: { '@type': 'DefinedRegion', addressCountry: 'ES' } },
    },
  } : null;
  return { product, crumbs };
}


// Título de la ficha: como mucho 60 caracteres, para que Google no lo corte.
// De más a menos: color completo; solo el color de la montura (lo de antes de " / "),
// quitando palabras del final si no cabe. Si así chocaría con otro color del mismo
// modelo, se deja el título completo (largo) antes que repetir título.
const MAX_TITLE = 60;
function productTitle(p, products) {
  const model = p.name.toLowerCase().startsWith(p.brand.toLowerCase() + ' ') ? p.name : `${p.brand} ${p.name}`;
  const fit = color => [`${model} ${color} | Panisse Óptica Lugo`, `${model} ${color} | Panisse Lugo`].find(t => t.length <= MAX_TITLE);
  const full = fit(p.variant);
  if (full) return full;
  const sameModel = products.filter(x => x.id !== p.id && x.brand === p.brand && x.name === p.name);
  const words = p.variant.split(' / ')[0].trim().split(/\s+/);
  while (words.length) {
    while (words.length > 1 && /^(y|de|del|con|sobre)$/i.test(words.at(-1))) words.pop();
    const color = words.join(' ');
    if (sameModel.some(x => x.variant.toLowerCase().startsWith(color.toLowerCase()))) break;
    const t = fit(color);
    if (t) return t;
    words.pop();
  }
  return `${model} ${p.variant} | Panisse Lugo`;
}

function buildProductPage(template, p, products) {
  const url = `${SITE}/${productUrl(p.id)}`;
  const title = productTitle(p, products);
  const desc = productDescription(p);
  const img = abs(p.image || p.placeholder);
  const { product, crumbs } = productJsonLd(p);
  let h = template;

  h = must(h, /<title>[\s\S]*?<\/title>/, `<title>${esc(title)}</title>`, '<title>');
  h = must(h, /<meta name="description" content="[^"]*"\s*\/?>/, `<meta name="description" content="${esc(desc)}" />`, 'meta description');
  h = must(h, /<meta name="robots" content="[^"]*"\s*\/?>/, '<meta name="robots" content="index, follow" />', 'meta robots');
  h = must(h, /<link rel="canonical" href="[^"]*"\s*\/?>/, `<link rel="canonical" href="${url}" />`, 'canonical');
  for (const [k, v] of [['og:title', title], ['og:description', desc], ['og:url', url], ['og:image', img], ['og:type', 'product']])
    h = must(h, new RegExp(`<meta property="${k}" content="[^"]*"\\s*/?>`), `<meta property="${k}" content="${esc(v)}" />`, k);
  for (const [k, v] of [['twitter:title', title], ['twitter:description', desc], ['twitter:image', img]])
    h = must(h, new RegExp(`<meta name="${k}" content="[^"]*"\\s*/?>`), `<meta name="${k}" content="${esc(v)}" />`, k);
  h = h.replace(/\s*<meta property="og:image:(width|height)" content="[^"]*"\s*\/?>/g, '');

  h = must(h, /<script type="application\/ld\+json" id="product-schema"><\/script>/,
    product ? `<script type="application/ld+json" id="product-schema">${JSON.stringify(product)}</script>` : '', 'product-schema');
  // Sustituye la miga genérica del bloque estático por la del producto.
  // Se publica como objeto con @graph (no como lista suelta): el navegador interno de
  // Instagram/Facebook lee r["@context"] del nivel superior y falla si es una lista.
  h = must(h, /(<script type="application\/ld\+json">)([\s\S]*?)(<\/script>)/, (_, o, json, c) => {
    const parsed = JSON.parse(json);
    let data = (parsed['@graph'] || [].concat(parsed)).filter(x => x['@type'] !== 'BreadcrumbList');
    if (product && !data.some(x => x['@id'] === `${SITE}/#business`)) throw new Error('Plantilla: falta el nodo #business en el JSON-LD');
    return o + '\n' + JSON.stringify({ '@context': 'https://schema.org', '@graph': [...data, crumbs] }, null, 2) + '\n' + c;
  }, 'JSON-LD estático');

  h = must(h, /<body class="interior-page">/, `<body class="interior-page" data-product-id="${esc(p.id)}">`, '<body>');

  h = setInner(h, 'breadcrumb-tipo', typeLong(p));
  h = setAttr(h, 'breadcrumb-tipo', 'href', typePage(p));
  h = setInner(h, 'prod-mas', masDeEsto(p));
  h = setInner(h, 'breadcrumb-brand', esc(crumbOf(p).name));
  h = setAttr(h, 'breadcrumb-brand', 'href', crumbOf(p).page);
  h = setInner(h, 'breadcrumb-product', esc(p.name));
  h = setInner(h, 'prod-brand', esc(p.brand));
  h = setAttr(h, 'prod-brand', 'href', brandPage(p.brand_slug));
  // Si hay otro color del mismo modelo, el color va en el H1 (oculto: ya se ve en el subtítulo) para que no se repita el H1
  const hid = s => `<span class="visually-hidden" style="position:absolute;width:1px;height:1px;margin:-1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap">${s}</span>`;
  const sameName = products.some(x => x.id !== p.id && x.brand === p.brand && x.name === p.name);
  h = setInner(h, 'prod-title', `${hid(`${esc(p.brand)} `)}${esc(p.name)}${sameName ? hid(` ${esc(p.variant)}`) : ''}`);
  h = setInner(h, 'prod-subtitle', `${typeLong(p)} en ${esc(colorEnFrase(p.variant))}`);
  h = setInner(h, 'prod-price', priceText(p));
  h = setInner(h, 'color-label', esc(p.variant));
  h = setInner(h, 'prod-desc', p.description ? `<p>${esc(p.description)}</p>` : '');
  h = setAttr(h, 'product-main-img', 'src', p.image || p.placeholder);
  h = setAttr(h, 'product-main-img', 'alt', `${p.brand} ${p.name} ${p.variant} — ${typeLong(p).toLowerCase()}`);
  h = setAttr(h, 'product-main-img', 'width', '600');
  h = setAttr(h, 'product-main-img', 'height', '480');
  h = setAttr(h, 'product-main-img', 'fetchpriority', 'high');

  const sibs = siblingsOf(p, products);
  if (sibs.length) {
    const sw = x => x.color_swatch || '#cccccc';
    h = setInner(h, 'prod-colors', [p, ...sibs].map(x => x.id === p.id
      ? `<span class="product-color is-active" role="img" style="background:${esc(sw(x))}" title="${esc(x.variant)}" aria-label="${esc(x.variant)} (seleccionado)"></span>`
      : `<a href="${productUrl(x.id)}" class="product-color" style="background:${esc(sw(x))}" title="${esc(x.variant)}" aria-label="Ver ${esc(x.name)} en ${esc(x.variant)}"></a>`).join(''));
    h = h.replace(/(<div class="product-colors" id="prod-colors") hidden>/, '$1>');
  }

  const s = p.specs || {};
  const specs = [['Calibre', s.calibre], ['Puente', s.puente], ['Varillas', s.varilla], ['Material', s.material], ['Tipo', typeLabel(p)], ['Género', s.genero]]
    .filter(([, v]) => v).map(([k, v]) => `<li><span>${k}</span><span>${esc(v)}</span></li>`).join('');
  h = setInner(h, 'prod-specs', specs);
  // Marcas que se prueban sin cita (datos-negocio.md): el botón principal lo dice así
  if (SIN_CITA.has(p.brand_slug))
    h = must(h, /(class="product-cta-main">[\s\S]*?<\/svg>\s*)Pedir cita para probar en tienda/, '$1Ven a probártelas, sin cita', 'botón principal de la ficha')
      .replace('href="contacto.html#cita" class="product-cta-main"', 'href="contacto.html" class="product-cta-main"');

  const gallery = p.gallery?.length ? p.gallery : [p.image || p.placeholder];
  h = setInner(h, 'prod-thumbs', gallery.map((img, i) =>
    `<button class="product-gallery__thumb${i === 0 ? ' is-active' : ''}" data-img="${esc(img)}" aria-label="Ver imagen ${i + 1}"><img src="${esc(img)}" alt="${esc(`${p.brand} ${p.name} ${p.variant}, vista ${i + 1}`)}" class="is-loaded" /></button>`).join(''));

  h = setInner(h, 'related-title', tituloParecidas(p, relatedFor(p, products)));
  h = setInner(h, 'related-grid', relatedFor(p, products).map(r => renderCard(r)).join(''));
  const same = products.filter(x => x.brand_slug === p.brand_slug && x.id !== p.id);
  h = setInner(h, 'brand-more', same.length ? `
          <p class="brand-more__title">Más gafas ${esc(p.brand)} del catálogo</p>
          <ul class="brand-more__list">${same.map(x => `<li><a href="${productUrl(x.id)}">${esc(x.name)} en ${esc(colorEnFrase(x.variant))}</a></li>`).join('')}</ul>
          ${COLECCION[p.coleccion] ? `<a href="${COLECCION[p.coleccion].page}" class="brand-more__all">Ver ${esc(COLECCION[p.coleccion].name)} en Lugo</a>
          ` : ''}<a href="${brandPage(p.brand_slug)}" class="brand-more__all">Ver la marca ${esc(p.brand)}</a>
        ` : '');
  return h;
}

// ── 1. Limpia y copia lo público ──
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT);
for (const f of fs.readdirSync(ROOT)) if (ROOT_FILE_RE.test(f) && fs.statSync(path.join(ROOT, f)).isFile()) fs.copyFileSync(path.join(ROOT, f), path.join(OUT, f));
for (const d of COPY_DIRS) copyDir(path.join(ROOT, d), path.join(OUT, d));
fs.mkdirSync(path.join(OUT, 'data'));
fs.copyFileSync(path.join(ROOT, 'data/products.json'), path.join(OUT, 'data/products.json'));

const products = JSON.parse(read(path.join(ROOT, 'data/products.json')));
// «Nuevo» es lo que entró en el catálogo hace 30 días o menos (campo "alta"). Se recalcula en cada publicación.
const DIAS_NUEVO = 30;
for (const p of products) {
  if (p.alta && !/^\d{4}-\d{2}-\d{2}$/.test(p.alta)) throw new Error(`products.json: fecha de alta no válida en ${p.id}: ${p.alta}`);
  p.is_new = !!p.alta && Date.parse(TODAY) - Date.parse(p.alta) <= DIAS_NUEVO * 864e5;
}
// El catálogo del navegador usa el mismo orden que el HTML
{
  const orden = new Map(catalogOrder(products).map((p, i) => [p.id, i]));
  write(path.join(OUT, 'data/products.json'), JSON.stringify(products.map(p => ({ ...p, orden: orden.get(p.id) })), null, 2));
}
const ids = new Set();
for (const p of products) {
  if (!p.id || ids.has(p.id)) throw new Error(`products.json: id vacío o duplicado: ${p.id}`);
  if (!/^[a-z0-9-]+$/.test(p.id)) throw new Error(`products.json: id con caracteres no válidos para URL: ${p.id}`);
  if (fs.existsSync(path.join(ROOT, productUrl(p.id)))) throw new Error(`La ficha ${productUrl(p.id)} chocaría con una página existente`);
  ids.add(p.id);
}
const productFiles = new Set(products.map(p => productUrl(p.id)));
{ // llms.txt: número de monturas siempre al día
  const f = path.join(OUT, "llms.txt");
  write(f, read(f).replace(/\d+ monturas graduadas y de sol/, `${products.length} monturas graduadas y de sol`));
}

// ── 2. Páginas de producto ──
const template = read(path.join(ROOT, 'producto.html'));
for (const p of products) write(path.join(OUT, productUrl(p.id)), buildProductPage(template, p, products));
{
  const f = path.join(OUT, 'producto.html');
  write(f, read(f).replace(/\s*<script type="application\/ld\+json" id="product-schema"><\/script>/, ''));
}

// ── 2b. Fichas retiradas (data/redirecciones.json): su dirección sigue viva y lleva a la página de su tipo ──
{
  const { _nota, ...destinos } = JSON.parse(read(path.join(ROOT, 'data/redirecciones.json')));
  for (const [destino, retiradas] of Object.entries(destinos)) {
    const titulo = read(path.join(ROOT, destino)).match(/<title>([^<]*)<\/title>/)[1], url = `${SITE}/${destino}`;
    for (const id of retiradas) {
      if (ids.has(id)) throw new Error(`data/redirecciones.json: ${id} sigue en products.json`);
      write(path.join(OUT, productUrl(id)), `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <title>${titulo}</title>
  <link rel="canonical" href="${url}">
  <meta http-equiv="refresh" content="0; url=${url}">
  <script>location.replace("${url}");</script>
</head>
<body>
  <p>Esta gafa ya no está en el catálogo. <a href="${url}">${titulo}</a>.</p>
</body>
</html>
`);
    }
  }
}

// ── 3. Prerender de catálogo y páginas de marca ──
{
  const f = path.join(OUT, 'catalogo.html');
  write(f, setInner(read(f), 'catalog-grid', catalogOrder(products).map(p => renderCard(p)).join('') + '\n        '));
}
for (const [file, [gridId, slug]] of Object.entries(BRAND_GRIDS)) {
  const f = path.join(OUT, file);
  const list = products.filter(p => inGrid(p, slug));
  if (!list.length) throw new Error(`${file}: sin productos para ${slug}`);
  let h = setInner(read(f), gridId, list.map(p => renderCard(p, { listitem: true })).join('') + '\n        ');
  // ItemList con las fichas de la rejilla, en el mismo orden (sale de products.json: nunca se desfasa)
  if (BRAND_ITEMLIST.has(file)) h = must(h, /(<script type="application\/ld\+json">)([\s\S]*?)(<\/script>)/, (_, o, json, c) => {
    const parsed = JSON.parse(json);
    const graph = (parsed['@graph'] || [].concat(parsed)).filter(x => x['@type'] !== 'ItemList');
    graph.push({
      '@type': 'ItemList', '@id': `${SITE}/${file}#modelos`,
      name: `Gafas ${COLECCION[slug]?.name || list[0].brand} en Panisse Óptica`,
      numberOfItems: list.length,
      itemListElement: list.map((p, i) => ({ '@type': 'ListItem', position: i + 1, url: `${SITE}/${productUrl(p.id)}`, name: `${p.brand} ${p.name} ${p.variant}` })),
    });
    return o + '\n' + JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }, null, 2) + '\n' + c;
  }, `JSON-LD de ${file}`);
  write(f, h);
}

// Página de gafas graduadas: 6 monturas (cuadra en dos y en tres columnas) alternando marcas, primero las independientes (las que no llevan precio también salen)
{
  const f = path.join(OUT, 'gafas-graduadas-lugo.html');
  const orden = ['tarian', 'einstoffen', 'ic-berlin', 'glare', 'swarovski', 'ray-ban', 'michael-kors', 'emporio-armani'];
  const porMarca = orden.map(b => catalogOrder(products).filter(p => p.type !== 'sol' && p.brand_slug === b && !p.coleccion)).filter(l => l.length);
  const pick = [];
  for (let ronda = 0; pick.length < 6 && ronda < 20; ronda++)
    for (const l of porMarca) if (l[ronda] && pick.length < 6) pick.push(l[ronda]);
  if (pick.length < 6) throw new Error('gafas-graduadas-lugo: menos de 6 monturas graduadas');
  write(f, setInner(read(f), 'graduadas-grid', pick.map(p => renderCard(p, { listitem: true })).join('') + '\n        '));
}

// Página de gafas de sol: selección de 12 modelos de sol alternando marcas
{
  const f = path.join(OUT, "gafas-de-sol-lugo.html");
  const byBrand = new Map();
  for (const p of catalogOrder(products).filter(p => p.type === "sol" && p.price)) {
    if (!byBrand.has(p.brand_slug)) byBrand.set(p.brand_slug, []);
    byBrand.get(p.brand_slug).push(p);
  }
  const pick = [];
  for (let round = 0; pick.length < 12 && round < 20; round++)
    for (const list of byBrand.values()) if (list[round] && pick.length < 12) pick.push(list[round]);
  if (pick.length < 12) throw new Error("gafas-de-sol-lugo: menos de 12 gafas de sol con precio");
  write(f, setInner(read(f), "sol-grid", pick.map(p => renderCard(p, { listitem: true })).join("") + "\n        "));
}

// Portada: «Nuevo» en las gafas destacadas, con el mismo criterio que el catálogo
{
  const f = path.join(OUT, 'index.html'), porId = new Map(products.map(p => [p.id, p]));
  write(f, must(read(f), /(var featured = )(\[[\s\S]*?\n\s*\])(;)/, (_, a, json, c) => a + JSON.stringify(JSON.parse(json).map(d => {
    if (!porId.has(d.id)) throw new Error(`Portada: ${d.id} ya no está en products.json`);
    return porId.get(d.id).is_new ? { ...d, is_new: true } : d;
  })) + c, 'las gafas destacadas'));
}

// ── 3b. Días de cierre (data/cierres.json): «Abierto ahora» de la portada y de contacto, y datos estructurados ──
let cierresSchema = 0;
{
  const { cierres, aviso } = JSON.parse(read(path.join(ROOT, 'data/cierres.json')));
  for (const d of cierres) if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || isNaN(Date.parse(d))) throw new Error(`data/cierres.json: fecha no válida: ${d}`);
  // TODAY va en UTC, que nunca va por delante de Madrid: no se pierde el cierre de hoy.
  const futuros = [...new Set(cierres)].filter(d => d >= TODAY).sort();
  for (const f of ['index.html', 'contacto.html'].map(x => path.join(OUT, x)))
    write(f, must(read(f), /var CIERRES = \[\];/, `var CIERRES = ${JSON.stringify(futuros)};`, `var CIERRES en ${path.basename(f)}`));
  // Aviso visible en la portada y en contacto (tools/aviso-cierres.html), en el hueco <!-- AVISO-CIERRES -->
  let bloque = '';
  if (aviso) {
    if (!aviso.titulo || !(Date.parse(aviso.desde) <= Date.parse(aviso.hasta))) throw new Error('data/cierres.json: "aviso" necesita titulo, desde y hasta');
    const dias = futuros.filter(d => d >= aviso.desde && d <= aviso.hasta);
    if (dias.length) bloque = read(path.join(ROOT, 'tools/aviso-cierres.html')).trim()
      .replace('__TITULO__', () => esc(aviso.titulo)).replace('__DATOS__', () => JSON.stringify({ desde: aviso.desde, dias }));
  }
  for (const f of ['index.html', 'contacto.html'].map(x => path.join(OUT, x)))
    write(f, must(read(f), /<!-- AVISO-CIERRES -->/, () => bloque, `el hueco AVISO-CIERRES en ${path.basename(f)}`));
  const special = futuros.map(d => ({ '@type': 'OpeningHoursSpecification', opens: '00:00', closes: '00:00', validFrom: d, validThrough: d }));
  const addSpecial = o => {
    if (Array.isArray(o)) return o.reduce((n, x) => n + addSpecial(x), 0);
    if (!o || typeof o !== 'object') return 0;
    let n = 0;
    if (o.openingHoursSpecification && special.length) { o.specialOpeningHoursSpecification = special; n++; }
    for (const v of Object.values(o)) n += addSpecial(v);
    return n;
  };
  for (const f of walk(OUT).filter(f => f.endsWith('.html'))) {
    const html = read(f);
    if (!html.includes('"openingHoursSpecification"')) continue;
    write(f, html.replace(/(<script type="application\/ld\+json"[^>]*>)([\s\S]*?)(<\/script>)/g, (m, open, body, close) => {
      if (!body.includes('"openingHoursSpecification"')) return m;
      let data;
      try { data = JSON.parse(body); } catch (e) { throw new Error(`${path.relative(OUT, f)}: JSON-LD no válido (${e.message})`); }
      const n = addSpecial(data);
      cierresSchema += n;
      return n ? `${open}\n${JSON.stringify(data, null, 2)}\n  ${close}` : m;
    }));
  }
}

// ── 3c. width/height reales en los <img> que no los llevan (evita saltos al cargar) ──
// SIN_MEDIDAS=1 lo desactiva (para comparar el antes y el después).
let imgDims = 0;
if (!process.env.SIN_MEDIDAS) {
  for (const f of walk(OUT).filter(f => f.endsWith('.html'))) {
    const r = addImageDims(read(f), f, OUT);
    if (r.added) { write(f, r.html); imgDims += r.added; }
  }
}

// ── 4. Versionado de assets por hash de contenido ──
const hashOf = f => crypto.createHash('md5').update(fs.readFileSync(f)).digest('hex').slice(0, 10);
const jsonHash = hashOf(path.join(OUT, 'data/products.json'));
const files = walk(OUT);
const bumpJson = s => s.replace(/(data\/products\.json)(\?v=[\w.-]*)?/g, `$1?v=${jsonHash}`);
for (const f of files.filter(f => f.endsWith('.js'))) write(f, bumpJson(read(f)));
const assetHash = {};
for (const f of files.filter(f => /\.(css|js)$/.test(f))) assetHash[path.relative(OUT, f).split(path.sep).join('/')] = hashOf(f);
for (const f of files.filter(f => f.endsWith('.html'))) {
  const html = read(f).replace(/((?:src|href)=")((?:\.\.\/)?(assets\/[^"?#]+\.(?:css|js)))(\?[^"]*)?"/g,
    (m, pre, ref, rel) => (assetHash[rel] ? `${pre}${ref}?v=${assetHash[rel]}"` : m));
  write(f, bumpJson(html));
}

// ── 5. Verifica que toda referencia local existe ──
const htmlFiles = walk(OUT).filter(f => f.endsWith('.html'));
const missing = [];
for (const f of htmlFiles) {
  const html = read(f).replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '');
  for (const [, ref] of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
    if (/^(https?:|mailto:|tel:|#|javascript:|data:|\/\/|whatsapp:)/.test(ref)) continue;
    const clean = decodeURIComponent(ref.split(/[?#]/)[0]);
    if (!clean) continue;
    let target = clean.startsWith('/') ? path.join(OUT, clean) : path.join(path.dirname(f), clean);
    if (clean.endsWith('/')) target = path.join(target, 'index.html');
    if (!fs.existsSync(target)) missing.push(`${path.relative(OUT, f)} → ${ref}`);
  }
}
if (missing.length) {
  console.error(`Referencias rotas (${missing.length}):\n  ` + [...new Set(missing)].join('\n  '));
  process.exit(1);
}

// ── 6. Sitemaps ──
const productsDate = [gitDate('data/products.json'), gitDate('producto.html')].sort().pop();
const pages = [];
for (const f of htmlFiles) {
  const rel = path.relative(OUT, f).split(path.sep).join('/');
  const html = read(f);
  if (NOT_INDEXABLE.has(rel)) continue;
  if (/<meta name="robots" content="[^"]*noindex/i.test(html) || /http-equiv="refresh"/i.test(html)) continue;
  const loc = rel === 'index.html' ? `${SITE}/` : `${SITE}/${rel}`;
  const canon = html.match(/<link rel="canonical" href="([^"]+)"/)?.[1];
  if (canon && canon !== loc) continue;
  const isProduct = productFiles.has(rel);
  pages.push({ rel, loc, isProduct, lastmod: isProduct ? productsDate : gitDate(rel) });
}
pages.sort((a, b) => (a.rel === 'index.html' ? -1 : b.rel === 'index.html' ? 1 : a.isProduct - b.isProduct || a.rel.localeCompare(b.rel)));
write(path.join(OUT, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${pages.map(p => `  <url>\n    <loc>${p.loc}</loc>\n    <lastmod>${p.lastmod}</lastmod>\n  </url>`).join('\n')}
</urlset>
`);

// Imágenes: bloques curados de sitemap-images.xml (sin fotos de producto, que van en su ficha) + fichas
const pageLocs = new Set(pages.map(p => p.loc));
const curated = read(path.join(ROOT, 'sitemap-images.xml'));
const pageBlocks = [...curated.matchAll(/<url>([\s\S]*?)<\/url>/g)].map(([, b]) => {
  const loc = b.match(/<loc>([^<]+)<\/loc>/)[1].trim();
  if (!pageLocs.has(loc)) return null;
  const imgs = [...b.matchAll(/<image:image>([\s\S]*?)<\/image:image>/g)].map(([, i]) => i).filter(i => {
    const src = i.match(/<image:loc>([^<]+)<\/image:loc>/)[1].trim();
    return !src.includes('/assets/img/products/') && fs.existsSync(path.join(OUT, src.replace(SITE + '/', '')));
  });
  return imgs.length ? `  <url>\n    <loc>${loc}</loc>\n${imgs.map(i => `    <image:image>${i.replace(/\s+/g, ' ').trim().replace(/> </g, '><')}</image:image>`).join('\n')}\n  </url>` : null;
}).filter(Boolean);
const productBlocks = products.map(p => {
  const imgs = (p.gallery?.length ? p.gallery : [p.image]).filter(i => i && fs.existsSync(path.join(OUT, i)));
  return `  <url>\n    <loc>${SITE}/${productUrl(p.id)}</loc>\n${imgs.map((i, n) => `    <image:image><image:loc>${abs(i)}</image:loc><image:title>${esc(`${p.brand} ${p.name} ${p.variant}${n ? `, vista ${n + 1}` : ''}`)}</image:title></image:image>`).join('\n')}\n  </url>`;
});
write(path.join(OUT, 'sitemap-images.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
${[...pageBlocks, ...productBlocks].join('\n')}
</urlset>
`);

console.log(`OK: ${htmlFiles.length} HTML (${products.length} fichas) · sitemap ${pages.length} URLs · imágenes ${pageBlocks.length + productBlocks.length} bloques · assets versionados ${Object.keys(assetHash).length} · cierres en ${cierresSchema} bloques de horario · medidas en ${imgDims} imágenes`);
