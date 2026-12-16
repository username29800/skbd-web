#!/usr/bin/env node
/**
 * The flat dashboard's scene themes as PNG pictures (no SVG, no dependencies): node tools/make-scenes.js
 * Painted with tools/make-food.js's painter (signed distance shapes, shading, seeded noise) into wspc/web/scene/:
 *   garden.png           the manor garden: sky, tree line, clipped hedges and topiary, mown lawn, gravel walk, fountain,
 *                        blue flower beds (opaque; wspc.css draws it with cover)
 *   palace.png           the palace front under no sky (transparent above the roofs — the palace backdrop shows there):
 *                        towers with spires, a dome, the balustrade, the gilded cornice at half height, columns, windows
 *                        (drawn auto 100% wide and repeated sideways, so the cornice is always at 50 %)
 *   palace-banners.png   the velvet banners hanging from that cornice, alone (the live layer #desktop::before ripples
 *                        and sways them; the same size and placing as palace.png)
 *   palace-garland.png   one 72 x 30 piece of the crimson and gold garland along the cornice (#desktop::after)
 *   palace-sky.png       the palace's own clear sky with clouds (the default under palace.png and palacein.png)
 *   palacein.png         inside the palace: cream walls between gilded pilasters, crimson banners, a grand door, a
 *                        marble floor in perspective with a long red carpet; the window panes are transparent (the
 *                        backdrop — the sky by default — shows through them)
 * The noise is seeded, so the same code draws the same bytes; the PNGs are committed — run this again only after
 * changing a drawing below.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { paint: P } = require('./make-food.js');
const { png, hex, mix, shade, clamp, smooth, fbm, rng, circle, ellipse, box, seg, union, Canvas } = P;

const OUT = path.join(__dirname, '..', 'wspc', 'web', 'scene');
const WS = 1600, HS = 1000;

/** a canvas whose shapes are filled inside a box only (big pictures), and whole areas painted pixel by pixel */
class Scene extends Canvas {
  /** fill sdf inside bb = [x0, y0, x1, y1] (pixels) */
  shape(sdf, col, bb, soft = 1, alpha = 1) {
    const d = this.d, W = this.w, H = this.h;
    const x0 = Math.max(0, Math.floor(bb[0])), y0 = Math.max(0, Math.floor(bb[1])), x1 = Math.min(W, Math.ceil(bb[2])), y1 = Math.min(H, Math.ceil(bb[3]));
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const px = x + 0.5, py = y + 0.5, s = sdf(px, py);
      if (s > soft) continue;
      const cov = soft === 1 ? clamp(0.5 - s, 0, 1) : smooth(soft, -soft, s);
      if (cov <= 0) continue;
      const c = typeof col === 'function' ? col(px, py, s) : col;
      if (!c) continue;
      this.put((y * W + x) * 4, c, cov * alpha * (c.length > 3 ? c[3] : 1));
    }
    return this;
  }
  /** paint every pixel of bb with fn(x, y) -> [r, g, b, a?] | null */
  area(fn, bb = [0, 0, this.w, this.h]) {
    const W = this.w;
    for (let y = Math.max(0, bb[1] | 0); y < Math.min(this.h, bb[3]); y++) for (let x = Math.max(0, bb[0] | 0); x < Math.min(W, bb[2]); x++) {
      const c = fn(x + 0.5, y + 0.5); if (!c) continue;
      this.put((y * W + x) * 4, c, c.length > 3 ? c[3] : 1);
    }
    return this;
  }
  put(i, c, a) {
    if (a <= 0) return;
    const d = this.d, da = d[i + 3], oa = a + da * (1 - a);
    for (let k = 0; k < 3; k++) d[i + k] = oa > 0 ? (c[k] * a + d[i + k] * da * (1 - a)) / oa : 0;
    d[i + 3] = oa;
  }
  /** the bytes, colours rounded to steps of 4 (smaller files, no visible change) */
  bytes() { const o = super.bytes(); for (let i = 0; i < o.length; i++) if (i % 4 !== 3) o[i] = Math.min(255, Math.round(o[i] / 4) * 4); return o; }
  /** cut a hole (transparent) where sdf < 0, inside bb */
  cut(sdf, bb) {
    const d = this.d, W = this.w;
    for (let y = Math.max(0, bb[1] | 0); y < Math.min(this.h, bb[3]); y++) for (let x = Math.max(0, bb[0] | 0); x < Math.min(W, bb[2]); x++) {
      const s = sdf(x + 0.5, y + 0.5), k = clamp(s + 0.5, 0, 1); d[(y * W + x) * 4 + 3] *= k;
    }
    return this;
  }
}
const bbOf = (cx, cy, rx, ry, pad = 4) => [cx - rx - pad, cy - ry - pad, cx + rx + pad, cy + ry + pad];
/** an arched window / door: a box with a round top */
const archSd = (cx, top, w, h) => union(box(cx, top + w / 2 + (h - w / 2) / 2, w / 2, (h - w / 2) / 2), circle(cx, top + w / 2, w / 2));
const tri = (ax, ay, bx, by, cx2, cy2) => { // a filled triangle (inside < 0; distance to the nearest edge line)
  const o = Math.sign((bx - ax) * (cy2 - ay) - (by - ay) * (cx2 - ax)) || 1;
  const e = (x0, y0, x1, y1, x, y) => { const dx = x1 - x0, dy = y1 - y0; return o * ((x - x0) * dy - (y - y0) * dx) / Math.hypot(dx, dy); };
  return (x, y) => Math.max(e(ax, ay, bx, by, x, y), e(bx, by, cx2, cy2, x, y), e(cx2, cy2, ax, ay, x, y));
};

/* ================= the manor garden ================= */
function garden() {
  const c = new Scene(WS, HS), r = rng(301), HZ = 380, VX = 800;
  // sky with soft clouds
  c.area((x, y) => { const t = y / HZ, n = fbm(x, y * 2.2, 160, 1); const sky = mix(hex('#9fcbe6'), hex('#e6f2f2'), clamp(t, 0, 1)); return mix(sky, [255, 255, 255], smooth(0.52, 0.8, n) * 0.75 * (1 - t * 0.6)); }, [0, 0, WS, HZ + 2]);
  // the far tree line, blue-green
  c.area((x, y) => { const top = 300 + fbm(x, 0, 55, 2) * 70 - 20; if (y < top) return null; const k = 0.75 + fbm(x, y, 9, 3) * 0.35; return [...shade(mix(hex('#4d7f79'), hex('#2f5a55'), (y - top) / 90), k), smooth(top, top + 2, y)]; }, [0, 220, WS, HZ + 4]);
  // the lawn: mown stripes running to the vanishing point, lighter near
  c.area((x, y) => {
    const t = (y - HZ) / (HS - HZ), z = 1 / (t + 0.06), u = (x - VX) / (t + 0.06) / 260;
    const stripe = Math.floor(u + 1000) % 2, base = stripe ? hex('#76b29a') : hex('#64a089');
    return shade(base, (0.88 + t * 0.18) * (0.9 + fbm(x, y * 2, 7 + t * 9, 4) * 0.18) - (z > 6 ? 0.04 : 0));
  }, [0, HZ, WS, HS]);
  // the gravel walk to the vanishing point, with clipped box edging
  const half = y => 26 + (y - HZ) / (HS - HZ) * 300;
  c.area((x, y) => { const h = half(y), d = Math.abs(x - VX) - h; if (d > 12 + (y - HZ) * 0.03) return null; const t = (y - HZ) / (HS - HZ);
    if (d > 0) return shade(hex('#3f6f53'), 0.8 + fbm(x, y, 2 + t * 3, 5) * 0.4); // the box edging
    return shade(hex('#e7e0cd'), 0.86 + (fbm(x, y, 2.6 + t * 4, 6) - 0.5) * 0.3 + t * 0.06); }, [0, HZ, WS, HS]);
  // the clipped hedge across the garden, with round tops
  c.area((x, y) => { if (y < 392 || y > 432) return null; return shade(hex('#3c6c5d'), 0.82 + fbm(x, y, 3, 7) * 0.3 - (y - 392) * 0.004); }, [0, 390, WS, 434]);
  for (let x = 30; x < WS; x += 64) c.shape(circle(x, 392, 24), (px, py) => shade(hex('#3f7262'), (0.8 + fbm(px, py, 3, 8) * 0.3) * (1.1 - (py - 368) / 60 * 0.35)), [x - 26, 366, x + 26, 394]);
  // blue flower beds before the hedge
  for (let i = 0; i < 900; i++) { const x = r() * WS, y = 432 + r() * 26, col = ['#6f7fd8', '#9b86d8', '#c6d0f5', '#5d6fc8'][i % 4]; c.shape(circle(x, y, 2.2 + r() * 2), hex(col), [x - 5, y - 5, x + 5, y + 5]); }
  // topiary cones and balls along the walk, smaller far away
  for (const t of [0.12, 0.3, 0.55, 0.85]) {
    const y = HZ + t * (HS - HZ), s = 0.25 + t * 1.1;
    for (const side of [-1, 1]) {
      const x = VX + side * (half(y) + 70 * s + 40 * s);
      c.shape(ellipse(x + 18 * s, y + 4 * s, 46 * s, 10 * s), [20, 40, 30, 0.35], bbOf(x + 18 * s, y + 4 * s, 46 * s, 10 * s, 20 * s), 6 * s);
      c.shape(box(x, y - 12 * s, 22 * s, 14 * s, 4 * s), (px, py) => shade(hex('#b8a07a'), 0.85 + (px - x) / (22 * s) * -0.12), bbOf(x, y - 12 * s, 22 * s, 14 * s));
      if (t < 0.5) c.shape(tri(x - 40 * s, y - 24 * s, x + 40 * s, y - 24 * s, x, y - 190 * s), (px, py) => shade(hex('#3f7564'), (0.78 + fbm(px, py, 3 * s + 1, 9) * 0.35) * (1.12 - (px - x + 40 * s) / (80 * s) * 0.4)), [x - 42 * s, y - 192 * s, x + 42 * s, y - 22 * s]);
      else c.shape(circle(x, y - 70 * s, 50 * s), (px, py) => shade(hex('#3f7564'), (0.78 + fbm(px, py, 3 * s + 1, 10) * 0.35) * P.dome(x, y - 70 * s, 50 * s, 0.75, 1.15)(px, py)), bbOf(x, y - 70 * s, 50 * s, 50 * s));
    }
  }
  // the fountain in the walk
  const fy = HZ + 0.42 * (HS - HZ), fs = 0.62;
  c.shape(ellipse(VX, fy, 190 * fs, 52 * fs), (px, py) => shade(hex('#ddd6c6'), 0.9 + (py - fy) / (52 * fs) * 0.08), bbOf(VX, fy, 190 * fs, 52 * fs));
  c.shape(ellipse(VX, fy - 4, 170 * fs, 42 * fs), (px, py) => mix(hex('#6fa9cf'), hex('#cde6f3'), smooth(10, -40, py - fy) * 0.6 + fbm(px, py * 3, 6, 11) * 0.3), bbOf(VX, fy, 170 * fs, 42 * fs));
  c.shape(box(VX, fy - 60 * fs, 14 * fs, 60 * fs, 4), (px) => shade(hex('#ddd6c6'), 1.05 - (px - VX + 14) / 28 * 0.25), [VX - 20, fy - 130 * fs, VX + 20, fy]);
  c.shape(ellipse(VX, fy - 120 * fs, 60 * fs, 14 * fs), hex('#d4ccba'), bbOf(VX, fy - 120 * fs, 60 * fs, 14 * fs));
  for (let i = 0; i < 70; i++) { const a = r() * Math.PI, d = r() * 70 * fs, x = VX + Math.cos(a) * d * 1.6, y = fy - 120 * fs - Math.sin(a) * d * 1.3 + d * 0.9; c.shape(circle(x, y, 1.6 + r() * 1.6), [235, 248, 255, 0.75], [x - 5, y - 5, x + 5, y + 5]); }
  c.shape(seg(VX, fy - 125 * fs, VX, fy - 210 * fs, 5), [230, 246, 255, 0.7], [VX - 8, fy - 215 * fs, VX + 8, fy - 120 * fs], 2);
  // a soft light from the top left and a gentle vignette
  c.area((x, y) => { const v = Math.hypot((x - WS / 2) / WS, (y - HS * 0.45) / HS); return [20, 40, 40, smooth(0.45, 0.85, v) * 0.35]; });
  return c;
}

/* ================= the palace front (transparent sky) ================= */
const COLS = []; for (let x = 300; x <= 1300; x += 125) COLS.push(x); // the columns between the towers
const BAYS = COLS.slice(0, -1).map((x, i) => x + 62.5);                  // the bays between them
const CORNICE = HS / 2;
const stone = (x, y, k = 1) => { const course = y % 26 < 1.6 ? 0.82 : 1, joint = ((x + (Math.floor(y / 26) % 2) * 34) % 68) < 1.4 ? 0.85 : 1; return shade(hex('#e8dabb'), k * course * joint * (0.9 + fbm(x, y, 5, 21) * 0.16)); };
function palace() {
  const c = new Scene(WS, HS);
  // the wall from the cornice down, all across (repeated sideways)
  c.area((x, y) => stone(x, y), [0, CORNICE, WS, HS]);
  // the plaza and steps at the foot
  c.area((x, y) => shade(hex('#d6c9aa'), (0.86 + ((HS - y) % 18 < 2 ? -0.12 : 0) + fbm(x, y, 4, 22) * 0.12)), [0, HS - 70, WS, HS]);
  // the balustrade above the cornice, all across
  c.area((x, y) => { if (y < CORNICE - 52 || y > CORNICE) return null; if (y < CORNICE - 44 || y > CORNICE - 8) return shade(hex('#e2d3b0'), 0.95 + fbm(x, y, 4, 23) * 0.1);
    const u = (x % 30) - 15, v = (y - (CORNICE - 44)) / 36, w = 5 + Math.sin(v * Math.PI) * 5; return Math.abs(u) < w ? shade(hex('#ece0c3'), 1.05 - (u + w) / (2 * w) * 0.3) : null; }, [0, CORNICE - 52, WS, CORNICE]);
  // the dome behind, at the middle
  c.shape(box(800, CORNICE - 100, 180, 100), (x, y) => stone(x, y, 0.97), [600, CORNICE - 205, 1000, CORNICE]);
  for (let x = 640; x <= 960; x += 64) c.shape(archSd(x, CORNICE - 175, 26, 110), (px, py) => mix(hex('#1f3256'), hex('#5a7fb5'), smooth(CORNICE - 175, CORNICE - 60, py) * 0.4), [x - 16, CORNICE - 180, x + 16, CORNICE - 60]);
  c.shape(ellipse(800, CORNICE - 200, 190, 165), (x, y) => y > CORNICE - 200 ? null : shade(hex('#4f7cb7'), P.dome(800, CORNICE - 200, 190, 0.62, 1.3)(x, y) * (0.95 + fbm(x, y, 6, 24) * 0.08)), [606, CORNICE - 370, 994, CORNICE - 199]);
  for (let a = -2; a <= 2; a++) c.shape(seg(800 + a * 70, CORNICE - 205, 800 + a * 30, CORNICE - 355, 4), [210, 170, 70, 0.8], [600, CORNICE - 365, 1000, CORNICE - 200]);
  c.shape(box(800, CORNICE - 375, 10, 22), [214, 174, 70], [788, CORNICE - 400, 812, CORNICE - 350]);
  c.shape(circle(800, CORNICE - 404, 12), (x, y) => shade(hex('#e8c35a'), P.dome(800, CORNICE - 404, 12, 0.7, 1.3)(x, y)), [786, CORNICE - 420, 814, CORNICE - 390]);
  // the gilded cornice
  c.area((x, y) => { const v = y - (CORNICE - 8); if (v < 0 || v > 22) return null; if (v > 14) return (x % 14) < 8 ? shade(hex('#d9c08a'), 0.95) : shade(hex('#c3a66a'), 0.9); return shade(hex('#e3c46a'), 1.08 - v * 0.03); }, [0, CORNICE - 8, WS, CORNICE + 14]);
  // columns with capitals and bases, windows in the bays
  for (const [i, bx] of BAYS.entries()) {
    for (const row of [[560, 150], [760, 140]]) {
      c.shape(archSd(bx, row[0] - 6, 66, row[1] + 10), [196, 160, 80], [bx - 40, row[0] - 10, bx + 40, row[0] + row[1] + 8]);
      c.shape(archSd(bx, row[0], 56, row[1]), (x, y) => mix(hex('#20335a'), hex('#7da4d4'), clamp((x - bx + 28) / 56 * 0.5 + (y - row[0]) / row[1] * -0.3 + 0.2, 0, 1)), [bx - 32, row[0] - 4, bx + 32, row[0] + row[1] + 4]);
      c.shape(seg(bx, row[0] + 20, bx, row[0] + row[1], 3), [196, 160, 80], [bx - 4, row[0], bx + 4, row[0] + row[1] + 2]);
      c.shape(seg(bx - 28, row[0] + row[1] * 0.55, bx + 28, row[0] + row[1] * 0.55, 3), [196, 160, 80], [bx - 30, row[0] + row[1] * 0.55 - 3, bx + 30, row[0] + row[1] * 0.55 + 3]);
    }
  }
  for (const x of COLS) {
    c.shape(box(x, CORNICE + 220, 17, 205), (px, py) => shade(hex('#f1e6cc'), 1.12 - Math.abs(px - x + 6) / 17 * 0.42 + ((px - x) % 6 < 1.5 ? -0.06 : 0)), [x - 20, CORNICE + 14, x + 20, HS - 70]);
    c.shape(box(x, CORNICE + 22, 26, 9, 3), (px) => shade(hex('#e3c46a'), 1.05 - (px - x + 26) / 52 * 0.3), [x - 28, CORNICE + 12, x + 28, CORNICE + 32]);
    c.shape(box(x, HS - 78, 24, 10, 2), (px) => shade(hex('#ddcfae'), 1.02 - (px - x + 24) / 48 * 0.25), [x - 26, HS - 90, x + 26, HS - 66]);
  }
  // the towers at both ends, with spires
  for (const tx of [160, 1440]) {
    c.shape(box(tx, 566, 100, 366), (x, y) => stone(x, y, 1.02 - (x - tx + 100) / 200 * 0.12), [tx - 102, 198, tx + 102, HS - 68]);
    for (const wy of [260, 560, 760]) { c.shape(archSd(tx, wy - 5, 48, 120), [196, 160, 80], [tx - 30, wy - 8, tx + 30, wy + 120]); c.shape(archSd(tx, wy, 40, 110), (x, y) => mix(hex('#20335a'), hex('#7da4d4'), clamp((x - tx + 20) / 40 * 0.5 + 0.1, 0, 1)), [tx - 24, wy - 4, tx + 24, wy + 112]); }
    c.area((x, y) => { const v = y - 196; if (v < 0 || v > 20 || Math.abs(x - tx) > 104) return null; return shade(hex('#e3c46a'), 1.05 - v * 0.02); }, [tx - 106, 196, tx + 106, 216]);
    c.shape(tri(tx - 112, 198, tx + 112, 198, tx, 36), (x, y) => shade(hex('#3f5f99'), (1.15 - (x - tx + 112) / 224 * 0.55) * (0.92 + fbm(x, y * 2, 4, 25) * 0.12) * ((y % 16) < 1.5 ? 0.85 : 1)), [tx - 114, 34, tx + 114, 200]);
    c.shape(seg(tx, 36, tx, 14, 4), [214, 174, 70], [tx - 4, 10, tx + 4, 40]);
    c.shape(circle(tx, 12, 8), (x, y) => shade(hex('#e8c35a'), P.dome(tx, 12, 8, 0.7, 1.3)(x, y)), [tx - 10, 2, tx + 10, 22]);
  }
  return c;
}
/** the velvet banners alone, on the same canvas and placing as palace.png */
function banners() {
  const c = new Scene(WS, HS);
  for (const [i, bx] of BAYS.entries()) {
    if (i % 2 === 0) continue; // every other bay
    const top = CORNICE + 14, bot = CORNICE + 270, w = 40;
    const sd = (x, y) => { const tail = bot - 34 + Math.abs(x - bx) * 0.9; return Math.max(Math.abs(x - bx) - w, top - y, y - tail); }; // a swallowtail
    c.shape(sd, (x, y) => { const fold = Math.sin((x - bx) / w * Math.PI * 1.5) * 0.14; return shade(hex('#a8182f'), 0.88 + fold + fbm(x, y, 2.5, 30 + i) * 0.1 - (y - top) / 600); }, [bx - w - 2, top, bx + w + 2, bot + 4]);
    c.shape((x, y) => Math.max(Math.abs(Math.abs(x - bx) - w + 3) - 3, sd(x, y)), [217, 178, 76], [bx - w - 2, top, bx + w + 2, bot + 4]);
    c.shape(box(bx, top + 4, w + 6, 5, 2), [196, 156, 60], [bx - w - 10, top - 2, bx + w + 10, top + 10]);
    const ey = top + 100;
    c.shape(circle(bx, ey, 20), (x, y) => shade(hex('#e8c35a'), P.dome(bx, ey, 20, 0.75, 1.25)(x, y)), bbOf(bx, ey, 20, 20));
    c.shape(circle(bx, ey, 13), [168, 24, 47], bbOf(bx, ey, 13, 13));
    for (const dx of [-8, 0, 8]) c.shape(circle(bx + dx, ey - 4 + (dx ? 3 : 0), 3.5), [232, 195, 90], bbOf(bx + dx, ey - 4, 4, 4));
    c.shape(box(bx, ey + 6, 9, 3), [232, 195, 90], bbOf(bx, ey + 6, 10, 4));
  }
  return c;
}
/** one piece of the garland: a rope sagging between two tacks, a crimson and a gold pennant */
function garland() {
  const c = new Scene(72, 30);
  c.shape((x, y) => Math.abs(y - (3 + Math.sin(x / 72 * Math.PI) * 4)) - 1.2, [120, 90, 30], [0, 0, 72, 10]);
  c.shape(tri(4, 5, 32, 7, 18, 28), (x, y) => shade(hex('#b51d33'), 1.05 - (y - 5) / 60), [2, 3, 34, 30]);
  c.shape(tri(40, 7, 68, 5, 54, 28), (x, y) => shade(hex('#e3bf56'), 1.05 - (y - 5) / 60), [38, 3, 70, 30]);
  return c;
}
/** the palace's own clear sky */
function sky() {
  const c = new Scene(WS, HS);
  c.area((x, y) => { const t = y / HS, n = fbm(x, y * 2.6, 170, 40), base = mix(mix(hex('#3f97e0'), hex('#86c3f0'), clamp(t * 1.6, 0, 1)), hex('#d8eefb'), smooth(0.45, 0.8, t));
    return mix(base, [255, 255, 255], smooth(0.55, 0.8, n) * 0.85 * (1 - t * 0.5)); });
  return c;
}

/* ================= inside the palace ================= */
function palaceIn() {
  const c = new Scene(WS, HS), FLOOR = 640, VX = 800;
  // the walls: cream, the crimson ceiling band with gold moulding, a darker wainscot
  c.area((x, y) => { if (y < 70) return shade(hex('#6b1622'), 0.9 + fbm(x, y, 6, 50) * 0.12 + (y > 58 ? 0.3 : 0));
    if (y < 82) return shade(hex('#d8b24c'), 1.08 - (y - 70) * 0.02);
    if (y > FLOOR - 70) return shade(hex('#e2d2ae'), 0.92 + fbm(x, y, 5, 51) * 0.08 - ((y - FLOOR + 70) % 22 < 1.5 ? 0.06 : 0));
    return shade(hex('#f3ead7'), 0.94 + fbm(x, y, 18, 52) * 0.08); }, [0, 0, WS, FLOOR]);
  // gilded pilasters, windows and banners in the bays, the grand door in the middle
  const PIL = []; for (let x = 0; x <= WS; x += 200) PIL.push(x);
  for (const [i, px] of PIL.entries()) {
    c.shape(box(px, (82 + FLOOR) / 2, 20, (FLOOR - 82) / 2), (x) => shade(hex('#ecdfc1'), 1.1 - Math.abs(x - px + 6) / 20 * 0.4), [px - 22, 82, px + 22, FLOOR]);
    c.shape((x, y) => Math.abs(Math.abs(x - px) - 18) - 2, [201, 161, 62], [px - 22, 82, px + 22, FLOOR]);
    if (i === PIL.length - 1) continue;
    const bx = px + 100;
    if (bx === VX + 100 || bx === VX - 100) { // beside the door: banners
      const top = 110, bot = 470, w = 34;
      const sd = (x, y) => Math.max(Math.abs(x - bx) - w, top - y, y - (bot - 30 + Math.abs(x - bx) * 0.9));
      c.shape(sd, (x, y) => shade(hex('#a8182f'), 0.88 + Math.sin((x - bx) / w * Math.PI * 1.5) * 0.12 + fbm(x, y, 2.5, 60 + i) * 0.1), [bx - w - 2, top, bx + w + 2, bot + 4]);
      c.shape((x, y) => Math.max(Math.abs(Math.abs(x - bx) - w + 3) - 3, sd(x, y)), [217, 178, 76], [bx - w - 2, top, bx + w + 2, bot + 4]);
      c.shape(circle(bx, 220, 16), (x, y) => shade(hex('#e8c35a'), P.dome(bx, 220, 16, 0.75, 1.25)(x, y)), bbOf(bx, 220, 16, 16));
      continue;
    }
    // a tall arched window: gold frame, mullions, the pane cut out (the backdrop shows there)
    const wt = 130, wh = 380, ww = 110;
    c.shape(archSd(bx, wt - 10, ww + 20, wh + 20), (x, y) => shade(hex('#d8b24c'), 1.05 - (y - wt) / 1200), [bx - ww / 2 - 14, wt - 14, bx + ww / 2 + 14, wt + wh + 14]);
    c.cut(archSd(bx, wt, ww, wh), [bx - ww / 2 - 2, wt - 2, bx + ww / 2 + 2, wt + wh + 2]);
    c.shape(seg(bx, wt + 30, bx, wt + wh, 5), [216, 178, 76], [bx - 4, wt, bx + 4, wt + wh + 2]);
    for (const k of [0.45, 0.75]) c.shape(seg(bx - ww / 2, wt + wh * k, bx + ww / 2, wt + wh * k, 5), [216, 178, 76], [bx - ww / 2, wt + wh * k - 4, bx + ww / 2, wt + wh * k + 4]);
    c.shape(archSd(bx, wt, ww, wh), [255, 255, 255, 0.08], [bx - ww / 2 - 2, wt - 2, bx + ww / 2 + 2, wt + wh + 2]); // a faint glaze
    c.shape(box(bx, wt + wh + 16, ww / 2 + 16, 8, 2), [214, 196, 160], [bx - ww / 2 - 20, wt + wh + 6, bx + ww / 2 + 20, wt + wh + 26]);
  }
  // the grand door at the end of the carpet
  c.shape(archSd(VX, 230, 220, FLOOR - 230), (x, y) => shade(hex('#d8b24c'), 1.05 - (y - 230) / 1500), [VX - 122, 226, VX + 122, FLOOR]);
  c.shape(archSd(VX, 250, 180, FLOOR - 250), (x, y) => shade(hex('#5a2a14'), 0.85 + fbm(x, y * 0.2, 6, 61) * 0.25 + (Math.abs(x - VX) < 2 ? -0.3 : 0)), [VX - 92, 246, VX + 92, FLOOR]);
  for (const dx of [-14, 14]) c.shape(circle(VX + dx, 470, 6), (x, y) => shade(hex('#e8c35a'), P.dome(VX + dx, 470, 6)(x, y)), bbOf(VX + dx, 470, 6, 6));
  // the marble floor in perspective, the long red carpet with gold edges to the door
  c.area((x, y) => {
    const t = (y - FLOOR) / (HS - FLOOR), z = 1.2 / (t * 1.6 + 0.02), u = (x - VX) * z / 700; // depth z and across u in tiles
    const cu = Math.abs((x - VX) / (90 + t * 520));
    if (cu < 1) return shade(cu > 0.86 ? hex('#d8b24c') : hex('#9c1028'), (cu > 0.86 ? 1.05 : 0.85 + fbm(x, y * 2, 3 + t * 3, 62) * 0.12) * (0.82 + t * 0.25));
    const check = (Math.floor(u * 1.5 + 1000) + Math.floor(z * 2)) % 2;
    const vein = smooth(0.48, 0.5, fbm(x * 0.6, y * 1.8, 30 + t * 40, 63)) * smooth(0.52, 0.5, fbm(x * 0.6, y * 1.8, 30 + t * 40, 63));
    return shade(check ? hex('#efe7d8') : hex('#cfc3ab'), (0.86 + t * 0.2) * (1 - vein * 0.12));
  }, [0, FLOOR, WS, HS]);
  c.area((x, y) => [40, 20, 10, smooth(14, 0, y - FLOOR) * 0.35], [0, FLOOR, WS, FLOOR + 16]); // the wall's shadow on the floor
  return c;
}

const SCENES = { garden, palace, 'palace-banners': banners, 'palace-garland': garland, 'palace-sky': sky, palacein: palaceIn };
function draw(name) { const c = SCENES[name](); return png(c.w, c.bytes(), c.h); }

if (require.main === module) {
  fs.mkdirSync(OUT, { recursive: true });
  for (const name of Object.keys(SCENES)) { fs.writeFileSync(path.join(OUT, name + '.png'), draw(name)); console.log('wrote wspc/web/scene/' + name + '.png'); }
}
module.exports = { SCENES: Object.keys(SCENES), draw };
