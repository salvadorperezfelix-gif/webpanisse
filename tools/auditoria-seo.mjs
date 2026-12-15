// Revisión SEO básica de lo construido en _site/ (ejecutar después de `node tools/build.mjs`).
// Uso: node tools/auditoria-seo.mjs [--json] [--base https://panisse.es]
//   Sin --base lee _site/. Con --base descarga las URL del sitemap.xml de esa web (comprobación en vivo).
// Mira: títulos (>60 o vacíos o repetidos), descripciones (vacías, repetidas o >160),
// canónica (debe ser la propia URL), JSON-LD que no se pueda leer, imágenes sin width/height
// y número de H1. Solo lee; no cambia nada.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, '_site');
const SITE = 'https://panisse.es';
const args = process.argv.slice(2);
const asJson = args.includes('--json');
const base = args.includes('--base') ? args[args.indexOf('--base') + 1].replace(/\/+$/, '') : null;

const decode = s => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ');

async function pages() {
  if (base) {
    const sm = await (await fetch(`${base}/sitemap.xml`)).text();
    const locs = [...sm.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1].trim());
    const out = [];
    for (const loc of locs) {
      const url = loc.replace(SITE, base);
      const r = await fetch(url, { redirect: 'manual' });
      out.push({ loc, status: r.status, html: r.status === 200 ? await r.text() : '' });
    }
    return out;
  }
  const sm = fs.readFileSync(path.join(OUT, 'sitemap.xml'), 'utf8');
  return [...sm.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1].trim()).map(loc => {
    const rel = loc === `${SITE}/` ? 'index.html' : loc.replace(`${SITE}/`, '');
    return { loc, status: 200, html: fs.readFileSync(path.join(OUT, rel), 'utf8') };
  });
}

const list = await pages();
const report = { paginas: list.length, estado: [], titulo: [], descripcion: [], canonica: [], jsonld: [], h1: [], imagenesSinMedidas: 0, imagenes: 0, paginasConImagenSinMedidas: {} };
const byTitle = new Map(), byDesc = new Map();
for (const { loc, status, html } of list) {
  if (status !== 200) { report.estado.push(`${loc} → ${status}`); continue; }
  const title = decode(html.match(/<title>([\s\S]*?)<\/title>/)?.[1]?.trim() ?? '');
  const desc = decode(html.match(/<meta name="description" content="([^"]*)"/)?.[1]?.trim() ?? '');
  const canon = html.match(/<link rel="canonical" href="([^"]+)"/)?.[1];
  if (!title) report.titulo.push(`${loc}: sin título`);
  else if ([...title].length > 60) report.titulo.push(`${loc}: ${[...title].length} «${title}»`);
  if (!desc) report.descripcion.push(`${loc}: sin descripción`);
  else if ([...desc].length > 160) report.descripcion.push(`${loc}: ${[...desc].length} car.`);
  byTitle.set(title, [...(byTitle.get(title) || []), loc]);
  byDesc.set(desc, [...(byDesc.get(desc) || []), loc]);
  if (canon !== loc) report.canonica.push(`${loc}: canónica ${canon ?? '(ninguna)'}`);
  for (const [, j] of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
    try { JSON.parse(j); } catch (e) { report.jsonld.push(`${loc}: ${e.message}`); }
  }
  const h1 = (html.match(/<h1[\s>]/g) || []).length;
  if (h1 !== 1) report.h1.push(`${loc}: ${h1} H1`);
  const body = html.replace(/<script\b[\s\S]*?<\/script>/g, '').replace(/<noscript\b[\s\S]*?<\/noscript>/g, '');
  for (const [tag] of body.matchAll(/<img\b[^>]*>/g)) {
    report.imagenes++;
    if (!/\swidth=/.test(tag) || !/\sheight=/.test(tag)) {
      report.imagenesSinMedidas++;
      report.paginasConImagenSinMedidas[loc] = (report.paginasConImagenSinMedidas[loc] || 0) + 1;
    }
  }
}
for (const [t, locs] of byTitle) if (t && locs.length > 1) report.titulo.push(`repetido en ${locs.length}: «${t}»`);
for (const [d, locs] of byDesc) if (d && locs.length > 1) report.descripcion.push(`repetida en ${locs.length}: ${locs.join(', ')}`);

if (asJson) console.log(JSON.stringify(report, null, 2));
else {
  console.log(`Páginas: ${report.paginas} · imágenes: ${report.imagenes} (sin width/height: ${report.imagenesSinMedidas})`);
  for (const k of ['estado', 'titulo', 'descripcion', 'canonica', 'jsonld', 'h1']) {
    console.log(`\n${k}: ${report[k].length}`);
    for (const l of report[k]) console.log('  ' + l);
  }
}
