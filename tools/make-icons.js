#!/usr/bin/env node
/**
 * wspc-web app icons (PWA): node tools/make-icons.js
 * Draws the icon with a tiny supersampling rasterizer and writes PNGs (no dependencies) into wspc/web/icons/:
 *   icon-192.png, icon-512.png          purpose "any": a rounded tile on a transparent background
 *   icon-maskable-512.png               purpose "maskable": full bleed, the window glyph inside the 80% safe circle
 *   apple-touch-icon.png (180)          full bleed and opaque (iOS rounds the corners itself)
 * The PNGs are committed; run this again only after changing the drawing below.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const OUT = path.join(__dirname, '..', 'wspc', 'web', 'icons');

/* ---------------- PNG ---------------- */
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(buf) { let c = 0xffffffff; for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
/** rgba: Uint8Array of size*size*4 -> PNG bytes */
function png(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0; // 8-bit RGBA
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) { raw[y * (size * 4 + 1)] = 0; Buffer.from(rgba.buffer, y * size * 4, size * 4).copy(raw, y * (size * 4 + 1) + 1); }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

/* ---------------- drawing (in 512-unit space) ---------------- */
const hex = h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const rrect = (x0, y0, x1, y1, r) => (x, y) => {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false;
  const cx = x < x0 + r ? x0 + r : x > x1 - r ? x1 - r : x, cy = y < y0 + r ? y0 + r : y > y1 - r ? y1 - r : y;
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
};
const circle = (cx, cy, r) => (x, y) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
const TOP = hex('#6b9be0'), BOTTOM = hex('#1d3a6b'); // the kde3 desktop's blues
const sky = (x, y) => mix(TOP, BOTTOM, Math.min(1, Math.max(0, y / 512)));

/** the shapes, painted in order: [inside(x, y), colour(x, y)] */
function shapes(fullBleed) {
  return [
    [fullBleed ? () => true : rrect(16, 16, 496, 496, 108), sky],
    [rrect(108, 136, 404, 380, 26), () => hex('#ffffff')],                 // the window
    [rrect(108, 136, 404, 186, 26), () => hex('#dfe8f6')],                 // its title bar (top half rounded)
    [(x, y) => y >= 170 && y <= 186 && x >= 108 && x <= 404, () => hex('#ffffff')], // square off the bar's bottom
    [circle(140, 161, 9), () => hex('#e06c5a')],
    [circle(168, 161, 9), () => hex('#e8b84a')],
    [circle(196, 161, 9), () => hex('#5cb874')],
    [rrect(130, 202, 248, 358, 12), () => hex('#9fbdea')],                 // two tiles
    [rrect(264, 202, 382, 274, 12), () => hex('#c9dbf5')],
    [rrect(264, 288, 382, 358, 12), () => hex('#3b67b5')],
  ];
}

function draw(size, fullBleed) {
  const S = 4, list = shapes(fullBleed), out = new Uint8Array(size * size * 4), k = 512 / size;
  for (let py = 0; py < size; py++) for (let px = 0; px < size; px++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let sy = 0; sy < S; sy++) for (let sx = 0; sx < S; sx++) {
      const x = (px + (sx + 0.5) / S) * k, y = (py + (sy + 0.5) / S) * k;
      let c = null;
      for (const [inside, col] of list) if (inside(x, y)) c = col(x, y);
      if (c) { r += c[0]; g += c[1]; b += c[2]; a++; }
    }
    const i = (py * size + px) * 4;
    if (a) { out[i] = Math.round(r / a); out[i + 1] = Math.round(g / a); out[i + 2] = Math.round(b / a); }
    out[i + 3] = Math.round(255 * a / (S * S));
  }
  return png(size, out);
}

const FILES = [
  ['icon-192.png', 192, false],
  ['icon-512.png', 512, false],
  ['icon-maskable-512.png', 512, true],
  ['apple-touch-icon.png', 180, true],
];
if (require.main === module) {
  fs.mkdirSync(OUT, { recursive: true });
  for (const [name, size, full] of FILES) { fs.writeFileSync(path.join(OUT, name), draw(size, full)); console.log('wrote wspc/web/icons/' + name); }
}
module.exports = { FILES, draw };
