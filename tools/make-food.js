#!/usr/bin/env node
/**
 * The flat dashboard's food themes (table, cafe, dining): food seen from above, painted as PNG images (no SVG, no
 * dependencies): node tools/make-food.js
 * A small painter: shapes are signed distance functions (pixels; < 0 inside), filled with an anti-aliased edge and a
 * colour function (shading, textures from seeded value noise), soft drop shadows. Output: wspc/web/food/<name>.png,
 * 256 x 256 with transparency, served by wspc/server.js (/wspc/web/food/<name>.png) and placed on the desk by wspc.css.
 * The noise is seeded, so the same code draws the same bytes; the PNGs are committed — run this again only after
 * changing a drawing below (test/modern.test.js checks one of them against it).
 */
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const OUT = path.join(__dirname, '..', 'wspc', 'web', 'food');
const N = 256;

/* ---------------- PNG ---------------- */
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(buf) { let c = 0xffffffff; for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
/** rgba (w * h * 4 bytes) -> PNG bytes; h defaults to w (a square) */
function png(w, rgba, h = w) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc(h * (w * 4 + 1));
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; Buffer.from(rgba.buffer, y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1); }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

/* ---------------- colour, noise ---------------- */
const hex = h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const shade = (c, k) => c.map(v => Math.max(0, Math.min(255, v * k)));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
function hash(x, y, s) { let h = (x * 374761393 + y * 668265263 + s * 2147483647) | 0; h = (h ^ (h >>> 13)) * 1274126177 | 0; return ((h ^ (h >>> 16)) >>> 0) / 4294967295; }
function vnoise(x, y, s) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi, u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash(xi, yi, s), b = hash(xi + 1, yi, s), c = hash(xi, yi + 1, s), d = hash(xi + 1, yi + 1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
/** fractal noise 0..1, scale = feature size in pixels */
const fbm = (x, y, scale, s) => (vnoise(x / scale, y / scale, s) * 0.55 + vnoise(x / scale * 2.1, y / scale * 2.1, s + 7) * 0.3 + vnoise(x / scale * 4.3, y / scale * 4.3, s + 13) * 0.15);
/** a seeded random number generator for placing things */
function rng(seed) { let t = seed >>> 0; return () => { t = (t + 0x6d2b79f5) | 0; let r = Math.imul(t ^ (t >>> 15), 1 | t); r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r; return ((r ^ (r >>> 14)) >>> 0) / 4294967296; }; }

/* ---------------- shapes: signed distance (pixels) ---------------- */
const rot = (x, y, cx, cy, a) => { const c = Math.cos(-a), s = Math.sin(-a), dx = x - cx, dy = y - cy; return [dx * c - dy * s, dx * s + dy * c]; };
const circle = (cx, cy, r) => (x, y) => Math.hypot(x - cx, y - cy) - r;
const ellipse = (cx, cy, rx, ry, a = 0) => (x, y) => { const [u, v] = rot(x, y, cx, cy, a); const k = Math.hypot(u / rx, v / ry); return (k - 1) * Math.min(rx, ry); };
const ring = (cx, cy, r, w) => (x, y) => Math.abs(Math.hypot(x - cx, y - cy) - r) - w / 2;
const box = (cx, cy, hw, hh, r = 0, a = 0) => (x, y) => { const [u, v] = rot(x, y, cx, cy, a); const qx = Math.abs(u) - hw + r, qy = Math.abs(v) - hh + r; return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r; };
/** a thick arc around (cx, cy) of radius r from angle a0 to a1 (radians), width w, round ends */
const arc = (cx, cy, r, a0, a1, w) => (x, y) => {
  let a = Math.atan2(y - cy, x - cx); while (a < a0) a += Math.PI * 2;
  if (a <= a1) return Math.abs(Math.hypot(x - cx, y - cy) - r) - w / 2;
  const e0 = [cx + r * Math.cos(a0), cy + r * Math.sin(a0)], e1 = [cx + r * Math.cos(a1), cy + r * Math.sin(a1)];
  return Math.min(Math.hypot(x - e0[0], y - e0[1]), Math.hypot(x - e1[0], y - e1[1])) - w / 2;
};
const seg = (x0, y0, x1, y1, w) => (x, y) => { const dx = x1 - x0, dy = y1 - y0, t = clamp(((x - x0) * dx + (y - y0) * dy) / (dx * dx + dy * dy), 0, 1); return Math.hypot(x - x0 - dx * t, y - y0 - dy * t) - w / 2; };
const union = (...f) => (x, y) => Math.min(...f.map(g => g(x, y)));
const inter = (a, b) => (x, y) => Math.max(a(x, y), b(x, y));
const minus = (a, b) => (x, y) => Math.max(a(x, y), -b(x, y));
/** a heart (latte art), pointing down, size s */
const heart = (cx, cy, s) => union(circle(cx - s * 0.5, cy - s * 0.2, s * 0.55), circle(cx + s * 0.5, cy - s * 0.2, s * 0.55),
  (x, y) => { const u = Math.abs(x - cx) / s, v = (y - cy) / s; return v < -0.2 ? 9 : (u + (v + 0.2) * 0.72 - 0.95) * s; });

/* ---------------- the canvas ---------------- */
class Canvas {
  constructor(w = N, h = w) { this.w = w; this.h = h; this.d = new Float32Array(w * h * 4); }
  /** fill sdf with colour fn (x, y, d) -> [r, g, b] or [r, g, b, a]; soft: edge width in pixels (1 = crisp) */
  fill(sdf, col, soft = 1, alpha = 1) {
    const d = this.d, W = this.w, H = this.h;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const px = x + 0.5, py = y + 0.5, s = sdf(px, py);
      if (s > soft) continue;
      const cov = soft === 1 ? clamp(0.5 - s, 0, 1) : smooth(soft, -soft, s);
      if (cov <= 0) continue;
      const c = typeof col === 'function' ? col(px, py, s) : col;
      const a = cov * alpha * (c.length > 3 ? c[3] : 1);
      if (a <= 0) continue;
      const i = (y * W + x) * 4, da = d[i + 3], oa = a + da * (1 - a);
      for (let k = 0; k < 3; k++) d[i + k] = oa > 0 ? (c[k] * a + d[i + k] * da * (1 - a)) / oa : 0;
      d[i + 3] = oa;
    }
    return this;
  }
  /** a soft drop shadow of sdf, moved by (dx, dy) */
  shadow(sdf, dx = 6, dy = 9, blur = 12, alpha = 0.42) { return this.fill((x, y) => sdf(x - dx, y - dy) + blur * 0.3, [10, 6, 2], blur, alpha); }
  bytes() { const o = new Uint8Array(this.w * this.h * 4); for (let i = 0; i < o.length; i++) o[i] = Math.round(clamp(i % 4 === 3 ? this.d[i] * 255 : this.d[i], 0, 255)); return o; }
}

/* lighting: from the top left; a dome of radius r at (cx, cy) -> brightness factor */
const dome = (cx, cy, r, lo = 0.72, hi = 1.18) => (x, y) => {
  const u = (x - cx) / r, v = (y - cy) / r, z = Math.sqrt(Math.max(0, 1 - u * u - v * v));
  return lo + (hi - lo) * clamp(0.5 + (-u * 0.45 - v * 0.55 + z * 0.55) * 0.6, 0, 1);
};
const spec = (cx, cy, r, x, y) => smooth(r * 0.42, 0, Math.hypot(x - (cx - r * 0.38), y - (cy - r * 0.42)));

/* ---------------- shared pieces ---------------- */
/** a white plate (rim, well, glaze highlight); returns the well's sdf */
function plate(c, cx, cy, r, rim = 0.22, tint = '#fbfbf8') {
  const base = hex(tint), well = circle(cx, cy, r * (1 - rim));
  c.shadow(circle(cx, cy, r), 7, 10, 14, 0.5);
  c.fill(circle(cx, cy, r), (x, y) => {
    const t = Math.hypot(x - cx, y - cy) / r, k = 1.02 - 0.18 * smooth(0.6, 1, t) + 0.1 * smooth(0.95, 0.78, t) * (0.5 - (x - cx + y - cy) / (2.8 * r));
    return shade(base, k);
  });
  c.fill(ring(cx, cy, r * (1 - rim), 2.2), [190, 188, 182, 0.5]);
  c.fill(well, (x, y) => { const t = Math.hypot(x - cx, y - cy) / (r * (1 - rim)); return shade(base, 0.93 + 0.06 * (1 - t) + 0.03 * ((cx - x) + (cy - y)) / r); });
  c.fill(arc(cx, cy, r * (1 - rim * 0.45), Math.PI * 1.05, Math.PI * 1.45, r * 0.05), [255, 255, 255, 0.85], 2);
  return well;
}
/** a bowl seen from above: outer wall, rim, the inside darker toward the middle */
function bowl(c, cx, cy, r, outside = '#f4f1ea', inside = '#ebe6dc') {
  c.shadow(circle(cx, cy, r), 7, 10, 14, 0.5);
  c.fill(circle(cx, cy, r), (x, y) => shade(hex(outside), dome(cx, cy, r, 0.8, 1.1)(x, y)));
  c.fill(circle(cx, cy, r * 0.9), (x, y) => { const t = Math.hypot(x - cx, y - cy) / (r * 0.9); return shade(hex(inside), 0.78 + 0.2 * t + 0.08 * ((x - cx) + (y - cy)) / r); });
  c.fill(arc(cx, cy, r * 0.95, Math.PI * 1.1, Math.PI * 1.5, r * 0.04), [255, 255, 255, 0.8], 2);
}
const leaf = (c, cx, cy, l, w, a, col, vein = true) => {
  c.fill(ellipse(cx, cy, l, w, a), (x, y) => { const [u, v] = rot(x, y, cx, cy, a); return shade(hex(col), 0.85 + 0.25 * (v / w < 0 ? 1 : 0.6) - 0.15 * Math.abs(u) / l); });
  if (vein) c.fill(seg(cx - Math.cos(a) * l * 0.8, cy - Math.sin(a) * l * 0.8, cx + Math.cos(a) * l * 0.8, cy + Math.sin(a) * l * 0.8, 1), [255, 255, 255, 0.35]);
};
const crumbs = (c, r, n, cx, cy, rad, col, size = 1.4) => { for (let i = 0; i < n; i++) { const a = r() * 6.283, d = rad * Math.sqrt(r()); c.fill(circle(cx + Math.cos(a) * d, cy + Math.sin(a) * d, size * (0.6 + r() * 0.8)), hex(col)); } };

/* ---------------- the dining table ---------------- */
const DRAW = {
  'table-pizza'(c) {
    const r = rng(11), cx = 128, cy = 128, R = 112;
    c.shadow(circle(cx, cy, R), 7, 10, 14, 0.5);
    c.fill(circle(cx, cy, R), (x, y) => { const n = fbm(x, y, 6, 1); return shade(mix(hex('#c98a3c'), hex('#e7b468'), n), dome(cx, cy, R, 0.82, 1.08)(x, y)); });
    c.fill(circle(cx, cy, R * 0.86), (x, y) => shade(hex('#b8321c'), 0.85 + fbm(x, y, 5, 2) * 0.3));
    c.fill((x, y) => Math.hypot(x - cx, y - cy) - R * 0.84 + (fbm(x, y, 9, 3) - 0.5) * 30, (x, y) => mix(hex('#f6d77a'), hex('#fff0b8'), fbm(x, y, 4, 4)));
    for (let i = 0; i < 9; i++) {
      const a = i * 0.698 + r() * 0.3, d = 30 + (i % 3) * 26 + r() * 6, px = cx + Math.cos(a) * d, py = cy + Math.sin(a) * d;
      c.fill(circle(px, py, 13), (x, y) => shade(hex('#a42618'), (0.8 + fbm(x, y, 3, 5 + i) * 0.35) * dome(px, py, 13, 0.85, 1.12)(x, y)));
      c.fill(circle(px - 3, py - 3, 3), [255, 210, 180, 0.35]);
    }
    for (let i = 0; i < 6; i++) leaf(c, cx + Math.cos(i * 1.1 + 0.4) * (48 + r() * 30), cy + Math.sin(i * 1.1 + 0.4) * (48 + r() * 30), 8, 4.5, r() * 3, '#3f8f2f');
    for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3 + 0.2; c.fill(seg(cx, cy, cx + Math.cos(a) * R * 0.97, cy + Math.sin(a) * R * 0.97, 2.4), [120, 60, 20, 0.45]); }
  },
  'table-salad'(c) {
    const r = rng(12), cx = 128, cy = 128, R = 110;
    bowl(c, cx, cy, R, '#e9eef2', '#dfe6ea');
    for (let i = 0; i < 26; i++) { const a = r() * 6.283, d = r() * 70; leaf(c, cx + Math.cos(a) * d, cy + Math.sin(a) * d, 20 + r() * 10, 12 + r() * 6, r() * 3.14, i % 3 ? '#6aae3c' : '#3f8a2a'); }
    for (let i = 0; i < 6; i++) { const a = r() * 6.283, d = 20 + r() * 52, px = cx + Math.cos(a) * d, py = cy + Math.sin(a) * d; c.fill(circle(px, py, 13), (x, y) => shade(hex('#e9e2a8'), dome(px, py, 13, 0.9, 1.06)(x, y))); c.fill(ring(px, py, 11, 2.5), hex('#4d8a32')); c.fill(circle(px, py, 4), hex('#d9d28f')); }
    for (let i = 0; i < 7; i++) {
      const a = r() * 6.283, d = 10 + r() * 60, px = cx + Math.cos(a) * d, py = cy + Math.sin(a) * d;
      c.fill(circle(px, py, 11), (x, y) => shade(hex('#d8331f'), dome(px, py, 11, 0.8, 1.2)(x, y)));
      c.fill(circle(px - 3.5, py - 3.5, 2.8), [255, 255, 255, 0.55]);
    }
    for (let i = 0; i < 5; i++) { const a = r() * 6.283, d = r() * 55, px = cx + Math.cos(a) * d, py = cy + Math.sin(a) * d; c.fill(box(px, py, 6, 6, 2, r()), (x, y) => shade(hex('#d9a24e'), 0.8 + fbm(x, y, 2, 20 + i) * 0.4)); }
  },
  'table-steak'(c) {
    const r = rng(13), cx = 128, cy = 128;
    plate(c, cx, cy, 120);
    const st = (x, y) => ellipse(118, 116, 62, 44, -0.3)(x, y) + (fbm(x, y, 14, 30) - 0.5) * 10;
    c.shadow(st, 3, 4, 6, 0.4);
    c.fill(st, (x, y, s) => { const crust = smooth(-6, 0, s); return shade(mix(hex('#6e3519'), hex('#3d1a0b'), crust * 0.7 + fbm(x, y, 4, 31) * 0.3), 1); });
    for (let i = -2; i <= 2; i++) c.fill(inter(seg(80 + i * 22, 70, 130 + i * 22, 165, 5), st), [25, 10, 4, 0.75]);
    c.fill((x, y) => st(x, y) + 30, [255, 220, 190, 0.08]);
    for (let i = 0; i < 6; i++) { const px = 170 + r() * 30 - 10, py = 150 + r() * 50 - 10, rr = 11 + r() * 4; c.fill(ellipse(px, py, rr, rr * 0.8, r() * 3), (x, y) => shade(hex('#e6b04e'), (0.85 + fbm(x, y, 3, 40 + i) * 0.3) * dome(px, py, rr)(x, y))); }
    for (let i = 0; i < 4; i++) { const px = 86 + r() * 40, py = 180 + r() * 20; for (let k = 0; k < 7; k++) c.fill(circle(px + (r() - 0.5) * 16, py + (r() - 0.5) * 12, 5 + r() * 2), (x, y) => shade(hex('#2f7a2a'), 0.75 + fbm(x, y, 1.5, 50 + k) * 0.5)); c.fill(seg(px, py, px + 6, py + 14, 4), hex('#7fae5a')); }
  },
  'table-bread'(c) {
    const r = rng(14), cx = 128, cy = 128;
    c.shadow(ellipse(cx, cy, 118, 92), 7, 10, 14, 0.5);
    c.fill(ellipse(cx, cy, 118, 92), (x, y) => { const w = Math.sin(x * 0.45) * Math.sin(y * 0.45); return shade(hex('#b07a3e'), 0.8 + 0.25 * (w > 0 ? 1 : 0) + fbm(x, y, 2, 60) * 0.15); });
    c.fill(ellipse(cx, cy, 104, 78), [244, 238, 226]);
    c.fill((x, y) => ellipse(cx, cy, 104, 78)(x, y), (x, y) => ((Math.floor(x / 10) + Math.floor(y / 10)) % 2 ? [214, 76, 62, 0.35] : [255, 255, 255, 0]));
    const loaf = (px, py, l, w, a, seed) => {
      c.shadow(ellipse(px, py, l, w, a), 3, 5, 6, 0.45);
      c.fill(ellipse(px, py, l, w, a), (x, y) => shade(mix(hex('#c07a2c'), hex('#e3a85a'), fbm(x, y, 5, seed)), dome(px, py, Math.max(l, w))(x, y)));
      for (let k = -2; k <= 2; k++) { const [ox, oy] = [Math.cos(a) * k * l * 0.32, Math.sin(a) * k * l * 0.32]; c.fill(ellipse(px + ox, py + oy, w * 0.75, 3, a + 0.9), [245, 215, 160, 0.85]); }
    };
    loaf(110, 100, 70, 20, -0.35, 61); loaf(140, 150, 64, 19, -0.2, 62);
    for (let i = 0; i < 3; i++) { const px = 60 + i * 18 + r() * 6, py = 150 + r() * 20; c.fill(circle(px, py, 15), (x, y) => shade(hex('#d79a4a'), (0.85 + fbm(x, y, 3, 63 + i) * 0.25) * dome(px, py, 15)(x, y))); c.fill(arc(px, py, 7, 3.6, 5.2, 2), [250, 225, 180, 0.8]); }
  },
  'table-fruit'(c) {
    const r = rng(15), cx = 128, cy = 128, R = 112;
    bowl(c, cx, cy, R, '#d8c8a8', '#c9b48e');
    const orange = (px, py, rr) => { c.shadow(circle(px, py, rr), 3, 4, 5, 0.4); c.fill(circle(px, py, rr), (x, y) => shade(hex('#f08a1c'), (0.9 + (vnoise(x / 1.6, y / 1.6, 70) - 0.5) * 0.12) * dome(px, py, rr)(x, y))); c.fill(circle(px - rr * 0.35, py - rr * 0.4, rr * 0.22), [255, 230, 190, 0.35], 4); };
    const apple = (px, py, rr) => { c.shadow(circle(px, py, rr), 3, 4, 5, 0.4); c.fill(circle(px, py, rr), (x, y) => shade(mix(hex('#c41e24'), hex('#e8c04a'), clamp(fbm(x, y, 9, 71) - 0.35, 0, 1)), dome(px, py, rr)(x, y))); c.fill(circle(px + 2, py + 1, 3.5), [90, 40, 20, 0.8]); c.fill(seg(px + 2, py + 1, px + 7, py - 8, 2.5), hex('#5a3a1e')); c.fill(circle(px - rr * 0.38, py - rr * 0.42, rr * 0.2), [255, 255, 255, 0.5], 3); };
    const grapes = (px, py) => { for (let k = 0; k < 14; k++) { const gx = px + (r() - 0.5) * 40, gy = py + (r() - 0.5) * 34; c.fill(circle(gx, gy, 8), (x, y) => shade(hex('#5b2a6e'), dome(gx, gy, 8, 0.7, 1.25)(x, y))); c.fill(circle(gx - 2.5, gy - 2.5, 1.8), [255, 255, 255, 0.5]); } };
    grapes(92, 150);
    c.fill(arc(170, 210, 95, 3.75, 4.55, 22), (x, y) => shade(hex('#f2d03b'), 0.85 + 0.3 * smooth(-11, 11, Math.hypot(x - 170, y - 210) - 95) - fbm(x, y, 6, 72) * 0.1));
    c.fill(arc(170, 210, 95, 3.75, 4.55, 4), [140, 110, 30, 0.35]);
    orange(150, 108, 30); apple(98, 92, 28); orange(170, 160, 26); apple(132, 160, 25);
  },
  'table-soup'(c) {
    const r = rng(16), cx = 124, cy = 124, R = 92;
    c.shadow(circle(cx, cy, R + 18), 7, 10, 14, 0.4);
    c.fill(circle(cx, cy, R + 18), (x, y) => shade(hex('#f3efe6'), dome(cx, cy, R + 18, 0.88, 1.06)(x, y)));
    bowl(c, cx, cy, R, '#fbf8f2', '#f2ede2');
    c.fill(circle(cx, cy, R * 0.8), (x, y) => shade(mix(hex('#d0581f'), hex('#e8803a'), fbm(x, y, 12, 80)), 0.95 + 0.08 * ((cx - x) + (cy - y)) / R));
    c.fill((x, y) => { const a = Math.atan2(y - cy, x - cx), d = Math.hypot(x - cx, y - cy); return Math.abs(d - 12 - a * 6.5) - 3.2 + (d > 52 ? 9 : 0); }, [255, 246, 230, 0.9], 1.5);
    crumbs(c, r, 30, cx, cy, 60, '#2f6b22', 1.6);
    c.fill(arc(cx, cy, R * 0.72, 3.5, 4.3, 5), [255, 255, 255, 0.35], 3);
    c.fill(seg(214, 70, 236, 240, 9), (x, y) => shade(hex('#c9ced3'), 1.05 - (x - 225) * 0.03));
    c.fill(ellipse(212, 60, 12, 18, -0.13), (x, y) => shade(hex('#d5dade'), dome(212, 60, 18, 0.85, 1.15)(x, y)));
  },

  /* ---------------- the dessert cafe ---------------- */
  'cafe-latte'(c) {
    const cx = 120, cy = 132;
    c.shadow(circle(cx, cy, 104), 7, 10, 14, 0.45);
    c.fill(circle(cx, cy, 104), (x, y) => shade(hex('#f6f3ee'), dome(cx, cy, 104, 0.86, 1.06)(x, y)));
    c.fill(ring(cx, cy, 78, 3), [210, 205, 196, 0.6]);
    c.fill(box(cx + 82, cy + 18, 22, 10, 9, 0.4), (x, y) => shade(hex('#fbfaf7'), 0.92 + 0.08 * ((cx + 82 - x) / 22)));
    c.shadow(circle(cx, cy, 70), 4, 6, 8, 0.4);
    c.fill(circle(cx, cy, 70), (x, y) => shade(hex('#fdfcfa'), dome(cx, cy, 70, 0.88, 1.05)(x, y)));
    c.fill(circle(cx, cy, 60), (x, y) => { const t = Math.hypot(x - cx, y - cy) / 60; return mix(hex('#8a4f26'), hex('#5c2f12'), smooth(0.65, 1, t)); });
    c.fill((x, y) => heart(cx, cy + 4, 24)(x, y), [250, 238, 220]);
    c.fill((x, y) => heart(cx, cy + 4, 15)(x, y), (x, y) => mix(hex('#b2733f'), hex('#f5e2c8'), 0.45));
    c.fill((x, y) => heart(cx, cy + 4, 8)(x, y), [250, 238, 220]);
    c.fill(arc(cx, cy, 64, 3.6, 4.4, 3), [255, 255, 255, 0.8], 2);
    c.fill(seg(cx - 30, cy + 92, cx + 40, cy + 80, 6), (x, y) => shade(hex('#c9ced3'), 1));
  },
  'cafe-iced'(c) {
    const r = rng(21), cx = 128, cy = 128, R = 78;
    c.shadow(circle(cx, cy, R), 7, 10, 14, 0.4);
    c.fill(circle(cx, cy, R + 6), [210, 235, 245, 0.55]);
    c.fill(circle(cx, cy, R), (x, y) => [...mix(hex('#e88a5a'), hex('#f4c27a'), clamp((y - cy + R) / (2 * R), 0, 1)), 0.95]);
    for (let i = 0; i < 6; i++) { const a = i * 1.05 + r() * 0.4, d = 20 + r() * 34, px = cx + Math.cos(a) * d, py = cy + Math.sin(a) * d; c.fill(box(px, py, 15, 15, 5, r() * 1.5), (x, y, s) => [235, 248, 255, 0.45 + 0.35 * smooth(-4, 0, s)]); }
    c.fill(circle(cx - 18, cy + 22, 26), [250, 240, 160]); c.fill(circle(cx - 18, cy + 22, 22), [252, 248, 200]);
    for (let k = 0; k < 8; k++) { const a = k * 0.785; c.fill(seg(cx - 18, cy + 22, cx - 18 + Math.cos(a) * 20, cy + 22 + Math.sin(a) * 20, 1.6), [240, 220, 120]); }
    c.fill(ring(cx + 22, cy - 20, 8, 5), (x, y) => shade(hex('#e8508a'), 1)); c.fill(circle(cx + 22, cy - 20, 5.5), [120, 40, 60]);
    c.fill(ring(cx, cy, R + 3, 4), [255, 255, 255, 0.75]);
    c.fill(arc(cx, cy, R - 6, 3.5, 4.5, 5), [255, 255, 255, 0.6], 2);
    for (let i = 0; i < 12; i++) { const a = r() * 6.283; c.fill(circle(cx + Math.cos(a) * (R + 12 + r() * 10), cy + Math.sin(a) * (R + 12 + r() * 10), 1.5 + r() * 2), [220, 240, 250, 0.5]); }
  },
  'cafe-sundae'(c) {
    const r = rng(22), cx = 128, cy = 128;
    c.shadow(circle(cx, cy, 108), 7, 10, 14, 0.4);
    c.fill(circle(cx, cy, 108), [225, 240, 248, 0.5]);
    c.fill(ring(cx, cy, 104, 5), [255, 255, 255, 0.8]);
    const scoop = (px, py, rr, col, seed) => {
      const sd = (x, y) => Math.hypot(x - px, y - py) - rr + (fbm(x, y, 5, seed) - 0.5) * 9;
      c.shadow(sd, 3, 5, 6, 0.35);
      c.fill(sd, (x, y) => shade(hex(col), (0.86 + fbm(x, y, 2.5, seed + 1) * 0.22) * dome(px, py, rr, 0.75, 1.15)(x, y)));
    };
    scoop(96, 104, 46, '#f4b7c8', 90); scoop(160, 110, 44, '#f6ead0', 92); scoop(124, 164, 44, '#7a4a2a', 94);
    c.fill((x, y) => { const v = Math.sin(x * 0.09) * 10 + 128 - y * 0.2; return Math.abs(y - v) - 3.5 + Math.max(0, Math.hypot(x - 128, y - 128) - 80); }, [70, 30, 12, 0.85], 1.5);
    c.fill(circle(132, 112, 13), (x, y) => shade(hex('#c4101c'), dome(132, 112, 13, 0.7, 1.3)(x, y))); c.fill(circle(128, 108, 3), [255, 255, 255, 0.7]);
    c.fill(arc(150, 80, 30, 3.6, 4.6, 2.5), hex('#5a6a2a'));
    c.fill(box(190, 150, 30, 9, 2, -0.6), (x, y) => ((Math.floor(x / 5) + Math.floor(y / 5)) % 2 ? [232, 190, 120] : [214, 168, 98]));
    crumbs(c, r, 40, 124, 130, 70, '#f0c84a', 1.3); crumbs(c, r, 30, 124, 130, 70, '#5fb3e0', 1.3);
  },
  'cafe-cake'(c) {
    const r = rng(23), cx = 128, cy = 128;
    c.shadow(circle(cx, cy, 116), 7, 10, 14, 0.45);
    c.fill(circle(cx, cy, 116), (x, y) => shade(hex('#f4f1ec'), dome(cx, cy, 116, 0.88, 1.05)(x, y)));
    c.fill(circle(cx, cy, 96), (x, y) => shade(hex('#fff9f0'), (0.92 + fbm(x, y, 8, 100) * 0.1) * dome(cx, cy, 96, 0.9, 1.06)(x, y)));
    for (let i = 0; i < 16; i++) { const a = i * 0.3927, px = cx + Math.cos(a) * 86, py = cy + Math.sin(a) * 86; c.fill(circle(px, py, 8), (x, y) => shade(hex('#fffaf2'), dome(px, py, 8, 0.85, 1.1)(x, y))); }
    for (let i = 0; i < 8; i++) {
      const a = i * 0.785 + 0.2, px = cx + Math.cos(a) * 58, py = cy + Math.sin(a) * 58;
      c.fill(ellipse(px, py, 15, 12, a), (x, y) => shade(hex('#e0242c'), dome(px, py, 15, 0.75, 1.2)(x, y)));
      for (let k = 0; k < 7; k++) c.fill(circle(px + (r() - 0.5) * 18, py + (r() - 0.5) * 14, 0.9), [250, 230, 120]);
      leaf(c, px - Math.cos(a) * 12, py - Math.sin(a) * 12, 6, 3.5, a, '#3f8f2f', false);
    }
    c.fill(circle(cx, cy, 22), (x, y) => shade(hex('#f6e3c0'), 1)); c.fill(circle(cx, cy, 10), (x, y) => shade(hex('#7b3a1a'), dome(cx, cy, 10)(x, y)));
  },
  'cafe-macaron'(c) {
    const cx = 128, cy = 128;
    plate(c, cx, cy, 118, 0.18, '#fdfbf6');
    const mac = (px, py, col, seed) => {
      c.shadow(circle(px, py, 30), 3, 5, 6, 0.4);
      c.fill(circle(px, py, 30), (x, y) => shade(hex(col), 0.78 + fbm(x, y, 1.8, seed) * 0.25));
      c.fill(circle(px - 1, py - 1, 25), (x, y) => shade(hex(col), (0.95 + fbm(x, y, 7, seed + 1) * 0.08) * dome(px, py, 25, 0.88, 1.12)(x, y)));
      c.fill(circle(px - 8, py - 9, 6), [255, 255, 255, 0.35], 4);
    };
    mac(96, 92, '#f2a9c4', 110); mac(160, 94, '#a9d8b8', 112); mac(82, 152, '#f6d27a', 114); mac(146, 160, '#b9b2e8', 116); mac(118, 124, '#f6efe2', 118);
  },
  'cafe-donut'(c) {
    const r = rng(25);
    const donut = (cx, cy, R, glaze, seed) => {
      c.shadow(minus(circle(cx, cy, R), circle(cx, cy, R * 0.32)), 5, 8, 10, 0.45);
      c.fill(minus(circle(cx, cy, R), circle(cx, cy, R * 0.32)), (x, y) => { const d = Math.hypot(x - cx, y - cy), t = (d - R * 0.66) / (R * 0.34); return shade(hex('#d79a52'), 1.08 - Math.abs(t) * 0.25 + (fbm(x, y, 3, seed) - 0.5) * 0.15); });
      const gl = (x, y) => Math.abs(Math.hypot(x - cx, y - cy) - R * 0.66) - R * 0.27 + (fbm(x, y, 8, seed + 1) - 0.5) * 12;
      c.fill(gl, (x, y) => { const d = Math.hypot(x - cx, y - cy), t = (d - R * 0.66) / (R * 0.3); return shade(hex(glaze), 1.12 - Math.abs(t) * 0.22 - (x - cx + y - cy) / R * 0.06); });
      c.fill(arc(cx, cy, R * 0.72, 3.4, 4.4, R * 0.08), [255, 255, 255, 0.35], 3);
      return gl;
    };
    const g1 = donut(96, 104, 78, '#f39ac0', 120);
    const cols = ['#ffffff', '#5fc6e8', '#ffd54a', '#7dd87a', '#ff6b6b'];
    for (let i = 0; i < 46; i++) { const a = r() * 6.283, d = 78 * (0.42 + r() * 0.48), px = 96 + Math.cos(a) * d, py = 104 + Math.sin(a) * d; if (g1(px, py) < -3) c.fill(box(px, py, 4.5, 1.6, 1.5, r() * 3.14), hex(cols[i % 5])); }
    const g2 = donut(178, 178, 62, '#5a2e18', 124);
    for (let i = 0; i < 9; i++) { const a = i * 0.7; c.fill(inter(seg(178 + Math.cos(a) * 60, 178 + Math.sin(a) * 60, 178 - Math.cos(a) * 60, 178 - Math.sin(a) * 60, 2.2), (x, y) => g2(x, y) + 2), [245, 235, 220, 0.85]); }
  },

  /* ---------------- fine dining: white plates with depth, food in the middle ---------------- */
  'dine-scallop'(c) {
    const cx = 128, cy = 128;
    plate(c, cx, cy, 124, 0.3, '#ffffff');
    for (let i = 0; i < 9; i++) { const a = i * 0.7 + 0.3; c.fill(circle(cx + Math.cos(a) * 56, cy + Math.sin(a) * 50, 3.2 - (i % 3) * 0.6), i % 2 ? [62, 140, 60] : [232, 140, 40]); }
    c.fill((x, y) => { const t = (x - 70) / 120; return Math.abs(y - (150 - Math.sin(t * 3.14) * 34)) - 5 * (1 - Math.abs(t - 0.5) * 1.6) + (t < 0 || t > 1 ? 99 : 0); }, [242, 226, 196], 1.5);
    for (const [px, py] of [[92, 112], [128, 100], [164, 116]]) {
      c.shadow(circle(px, py, 18), 3, 5, 6, 0.4);
      c.fill(circle(px, py, 18), (x, y) => { const t = Math.hypot(x - px, y - py) / 18; return mix(hex('#f6ead6'), hex('#b8742c'), smooth(0.95, 0.35, t) * 0.9 + fbm(x, y, 3, 130) * 0.1); });
      c.fill(circle(px - 5, py - 5, 4), [255, 255, 255, 0.4], 3);
    }
    for (let i = 0; i < 9; i++) leaf(c, 118 + i * 4 - 16, 92 - (i % 3) * 6, 5, 2.2, i * 0.8, i % 2 ? '#4f9a3a' : '#7fbf4a', false);
  },
  'dine-steak'(c) {
    const r = rng(32), cx = 128, cy = 128;
    plate(c, cx, cy, 124, 0.3, '#ffffff');
    c.fill(arc(cx + 6, cy + 40, 58, 3.6, 5.9, 18), (x, y) => shade(hex('#f1dfb2'), 0.95 + 0.08 * Math.sin(x * 0.3)));
    c.fill((x, y) => Math.hypot(x - 122, y - 120) - 38 + (fbm(x, y, 8, 140) - 0.5) * 8, [92, 24, 18, 0.9]);
    const md = (px, py, rr) => {
      c.shadow(circle(px, py, rr), 3, 5, 6, 0.45);
      c.fill(circle(px, py, rr), (x, y, s) => mix(hex('#4a1e0e'), hex('#b24a3a'), smooth(-3, -rr * 0.6, s) * 0.85 + fbm(x, y, 3, 141) * 0.15));
      c.fill(ring(px, py, rr - 1.5, 3), [40, 16, 6, 0.6]);
    };
    md(110, 112, 24); md(140, 126, 22);
    for (let i = 0; i < 3; i++) { const px = 168 + i * 6, py = 150 - i * 18; c.fill(ellipse(px, py, 14, 5, -1.1 + i * 0.25), (x, y) => shade(hex('#ef8a2a'), dome(px, py, 14)(x, y))); leaf(c, px - 10, py - 10, 5, 2, -0.6, '#4f9a3a', false); }
    for (let i = 0; i < 14; i++) leaf(c, 118 + (r() - 0.5) * 30, 98 + (r() - 0.5) * 14, 4.5, 1.8, r() * 3.14, i % 2 ? '#4f9a3a' : '#8cc24e', false);
    crumbs(c, r, 20, cx, cy, 80, '#f2f2f0', 1.1);
  },
  'dine-dessert'(c) {
    const r = rng(33), cx = 128, cy = 128;
    plate(c, cx, cy, 124, 0.3, '#ffffff');
    for (let i = 0; i < 40; i++) { const a = r() * 6.283, d = 30 + r() * 52; c.fill(circle(cx + Math.cos(a) * d, cy + Math.sin(a) * d, 0.8 + r()), [120, 70, 40, 0.45]); }
    c.fill((x, y) => { const t = (x - 60) / 130; return Math.abs(y - (172 - t * 30)) - 4 * (1 - t * 0.8) + (t < 0 || t > 1 ? 99 : 0); }, [150, 20, 40, 0.9], 1.5);
    c.shadow(circle(124, 118, 34), 4, 7, 9, 0.5);
    c.fill(circle(124, 118, 34), (x, y) => shade(hex('#3a1b0e'), dome(124, 118, 34, 0.6, 1.4)(x, y)));
    c.fill(ellipse(112, 104, 12, 7, -0.7), [255, 255, 255, 0.45], 4);
    c.fill(box(132, 110, 7, 5, 1, 0.5), (x, y) => mix(hex('#e8c25a'), hex('#fff0a8'), fbm(x, y, 2, 150)));
    for (const [px, py, col] of [[168, 150, '#7a1a3a'], [178, 136, '#c4101c'], [160, 166, '#3a2a6a'], [86, 154, '#c4101c']]) { c.fill(circle(px, py, 7), (x, y) => shade(hex(col), dome(px, py, 7, 0.7, 1.3)(x, y))); c.fill(circle(px - 2, py - 2, 1.6), [255, 255, 255, 0.6]); }
    leaf(c, 150, 92, 7, 3.5, 0.6, '#3f8f2f');
  },
};

const FOOD = Object.keys(DRAW);
function draw(name) { const c = new Canvas(); DRAW[name](c); return png(N, c.bytes()); }

if (require.main === module) {
  fs.mkdirSync(OUT, { recursive: true });
  for (const name of FOOD) { fs.writeFileSync(path.join(OUT, name + '.png'), draw(name)); console.log('wrote wspc/web/food/' + name + '.png'); }
}
module.exports = { FOOD, draw, N,
  // the painter, for tools/make-scenes.js
  paint: { png, hex, mix, shade, clamp, smooth, hash, vnoise, fbm, rng, rot, circle, ellipse, ring, box, arc, seg, union, inter, minus, Canvas, dome, spec } };
