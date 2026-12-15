// Medidas reales de las imágenes (JPEG, PNG, WebP y GIF) leyendo solo la cabecera del fichero,
// sin dependencias. La usa tools/build.mjs para poner width/height a los <img> que no los llevan
// (evita saltos de diseño al cargar y es lo que piden las auditorías de Google).
//
// Reglas:
// - Solo imágenes locales (assets/...) que existan en _site/. Las externas o los data: no se tocan.
// - Solo si al <img> le faltan los dos atributos (si tiene uno, se deja como está).
// - Si la JPEG va girada por EXIF (orientación 5–8), se intercambian ancho y alto, como hace el navegador.
// - Si no se puede leer la cabecera, la imagen se queda sin medidas (nunca se inventan).
import fs from 'node:fs';
import path from 'node:path';

function jpegSize(b) {
  let i = 2, orientation = 1, size = null;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) { i++; continue; }
    const m = b[i + 1];
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
    if (m === 0xd9 || m === 0xda) break;
    const len = b.readUInt16BE(i + 2);
    if (m === 0xe1 && b.toString('latin1', i + 4, i + 10) === 'Exif\0\0') orientation = exifOrientation(b, i + 10, len - 8) || 1;
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      size = { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
      break;
    }
    i += 2 + len;
  }
  if (!size) return null;
  return orientation >= 5 && orientation <= 8 ? { width: size.height, height: size.width } : size;
}

function exifOrientation(b, start, len) {
  const end = Math.min(b.length, start + len);
  if (start + 8 > end) return null;
  const le = b.toString('latin1', start, start + 2) === 'II';
  const u16 = o => (le ? b.readUInt16LE(o) : b.readUInt16BE(o));
  const u32 = o => (le ? b.readUInt32LE(o) : b.readUInt32BE(o));
  const ifd = start + u32(start + 4);
  if (ifd + 2 > end) return null;
  const n = u16(ifd);
  for (let k = 0; k < n; k++) {
    const e = ifd + 2 + k * 12;
    if (e + 12 > end) return null;
    if (u16(e) === 0x0112) return u16(e + 8);
  }
  return null;
}

function webpSize(b) {
  const chunk = b.toString('latin1', 12, 16);
  if (chunk === 'VP8X') return { width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) };
  if (chunk === 'VP8L') {
    const bits = b.readUInt32LE(21);
    return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >> 14) & 0x3fff) };
  }
  if (chunk === 'VP8 ') return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
  return null;
}

export function imageSize(file) {
  let b;
  try { b = fs.readFileSync(file); } catch { return null; }
  if (b.length < 30) return null;
  let s = null;
  if (b[0] === 0xff && b[1] === 0xd8) s = jpegSize(b);
  else if (b.toString('latin1', 1, 4) === 'PNG') s = { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  else if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') s = webpSize(b);
  else if (b.toString('latin1', 0, 3) === 'GIF') s = { width: b.readUInt16LE(6), height: b.readUInt16LE(8) };
  return s && s.width > 0 && s.height > 0 ? s : null;
}

// Pone width/height a los <img> de un HTML. htmlFile: ruta del HTML dentro de outRoot.
// Devuelve { html, added, skipped }.
export function addImageDims(html, htmlFile, outRoot) {
  const cache = addImageDims.cache || (addImageDims.cache = new Map());
  let added = 0, skipped = 0;
  // Los <img> dentro de <script> (plantillas de JS) no se tocan.
  const parts = html.split(/(<script\b[\s\S]*?<\/script>)/);
  for (let k = 0; k < parts.length; k += 2) {
    parts[k] = parts[k].replace(/<img\b[^>]*>/g, tag => {
      if (/\swidth=/.test(tag) || /\sheight=/.test(tag)) return tag;
      const src = tag.match(/\ssrc="([^"]+)"/)?.[1];
      if (!src || /^(https?:|data:|\/\/)/.test(src)) { skipped++; return tag; }
      const clean = decodeURIComponent(src.split(/[?#]/)[0]);
      const file = clean.startsWith('/') ? path.join(outRoot, clean) : path.join(path.dirname(htmlFile), clean);
      if (!cache.has(file)) cache.set(file, imageSize(file));
      const s = cache.get(file);
      if (!s) { skipped++; return tag; }
      added++;
      return tag.replace(/^<img\b/, `<img width="${s.width}" height="${s.height}"`);
    });
  }
  return { html: parts.join(''), added, skipped };
}
