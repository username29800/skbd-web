/*
 * sboard minimal TrueType reader + rasteriser — enough to draw a character in an ordinary system font without a
 * browser canvas (the Hangul segmentation tool "prints and captures" syllables and jamo with it).
 * TrueType outlines (glyf) only, in a .ttf or the first font of a .ttc; CFF (.otf) fonts are refused.
 *
 *   const f = SBTtf.parse(bytes)                 -> { unitsPerEm, ascender, descender, glyphIndex(cp), outline(cp) }
 *   f.outline(cp)                                -> [[ [x, y], ... ], ...] contours in font units (y up), or null
 *   SBTtf.rasterize(contours, tf, W, H)          -> Float32Array W*H coverage 0..1 (nonzero winding, 4 sub-rows)
 *        tf = { s, ox, oy }: pixel = (ox + x * s, oy - y * s)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SBTtf = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function parse(bytes, index) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const u16 = o => dv.getUint16(o), i16 = o => dv.getInt16(o), u32 = o => dv.getUint32(o);
    const tag = o => String.fromCharCode(u8[o], u8[o + 1], u8[o + 2], u8[o + 3]);
    let base = 0;
    if (tag(0) === 'ttcf') { const n = u32(8); base = u32(12 + 4 * Math.min(Math.max(0, index | 0), n - 1)); }
    const sfnt = u32(base);
    if (tag(base) === 'OTTO') throw new Error('CFF (.otf) fonts are not supported — use a TrueType (.ttf / .ttc) font');
    if (sfnt !== 0x00010000 && tag(base) !== 'true') throw new Error('not a TrueType font');
    const tables = {};
    for (let i = 0, n = u16(base + 4); i < n; i++) { const r = base + 12 + 16 * i; tables[tag(r)] = { off: u32(r + 8), len: u32(r + 12) }; }
    for (const t of ['head', 'cmap', 'loca', 'glyf', 'maxp']) if (!tables[t]) throw new Error(`font has no ${t} table`);
    const head = tables.head.off, unitsPerEm = u16(head + 18), longLoca = i16(head + 50) === 1;
    const numGlyphs = u16(tables.maxp.off + 4);
    const hhea = tables.hhea ? tables.hhea.off : 0;
    const ascender = hhea ? i16(hhea + 4) : unitsPerEm * 0.88, descender = hhea ? i16(hhea + 6) : -unitsPerEm * 0.12;

    // cmap: prefer a full-repertoire table (format 12), else BMP (format 4)
    const cm = tables.cmap.off;
    let fmt12 = 0, fmt4 = 0;
    for (let i = 0, n = u16(cm + 2); i < n; i++) {
      const r = cm + 4 + 8 * i, pid = u16(r), eid = u16(r + 2), off = cm + u32(r + 4), fmt = u16(off);
      if (fmt === 12 && (pid === 3 && eid === 10 || pid === 0)) fmt12 = off;
      if (fmt === 4 && (pid === 3 && (eid === 1 || eid === 0) || pid === 0)) fmt4 = fmt4 || off;
    }
    if (!fmt12 && !fmt4) throw new Error('font has no Unicode cmap');
    function glyphIndex(cp) {
      if (fmt12) {
        for (let i = 0, n = u32(fmt12 + 12); i < n; i++) {
          const r = fmt12 + 16 + 12 * i, s = u32(r), e = u32(r + 4);
          if (cp >= s && cp <= e) return u32(r + 8) + cp - s;
          if (s > cp) break;
        }
        return 0;
      }
      if (cp > 0xffff) return 0;
      const segX2 = u16(fmt4 + 6), ends = fmt4 + 14, starts = ends + segX2 + 2, deltas = starts + segX2, ranges = deltas + segX2;
      for (let i = 0; i < segX2 / 2; i++) {
        const end = u16(ends + 2 * i);
        if (cp > end) continue;
        const start = u16(starts + 2 * i);
        if (cp < start) return 0;
        const delta = i16(deltas + 2 * i), ro = u16(ranges + 2 * i);
        if (!ro) return (cp + delta) & 0xffff;
        const g = u16(ranges + 2 * i + ro + 2 * (cp - start));
        return g ? (g + delta) & 0xffff : 0;
      }
      return 0;
    }
    const loca = g => longLoca ? u32(tables.loca.off + 4 * g) : u16(tables.loca.off + 2 * g) * 2;

    /** contours of glyph g in font units: arrays of on-curve points with quadratic curves flattened */
    function glyphContours(g, depth) {
      if (g < 0 || g >= numGlyphs || depth > 8) return [];
      const start = loca(g), end = loca(g + 1);
      if (end <= start) return [];
      const p = tables.glyf.off + start, nc = i16(p);
      if (nc < 0) return composite(p + 10, depth);
      const endPts = []; for (let i = 0; i < nc; i++) endPts.push(u16(p + 10 + 2 * i));
      const nPts = nc ? endPts[nc - 1] + 1 : 0;
      let o = p + 10 + 2 * nc; o += 2 + u16(o); // skip instructions
      const flags = [];
      while (flags.length < nPts) { const f = u8[o++]; flags.push(f); if (f & 8) { let r = u8[o++]; while (r--) flags.push(f); } }
      const xs = new Array(nPts), ys = new Array(nPts);
      let v = 0;
      for (let i = 0; i < nPts; i++) { const f = flags[i]; if (f & 2) { const d = u8[o++]; v += f & 16 ? d : -d; } else if (!(f & 16)) { v += i16(o); o += 2; } xs[i] = v; }
      v = 0;
      for (let i = 0; i < nPts; i++) { const f = flags[i]; if (f & 4) { const d = u8[o++]; v += f & 32 ? d : -d; } else if (!(f & 32)) { v += i16(o); o += 2; } ys[i] = v; }
      const out = [];
      let s = 0;
      for (const e of endPts) {
        const pts = []; for (let i = s; i <= e; i++) pts.push({ x: xs[i], y: ys[i], on: !!(flags[i] & 1) });
        s = e + 1;
        if (pts.length) out.push(flatten(pts));
      }
      return out;
    }
    function composite(o, depth) {
      const out = [];
      for (;;) {
        const flags = u16(o), gi = u16(o + 2); o += 4;
        let dx, dy;
        if (flags & 1) { dx = i16(o); dy = i16(o + 2); o += 4; } else { dx = (u8[o] << 24) >> 24; dy = (u8[o + 1] << 24) >> 24; o += 2; }
        if (!(flags & 2)) { dx = 0; dy = 0; } // point matching: not supported, place at the origin
        let a = 1, b = 0, c = 0, d = 1;
        const f2 = q => dv.getInt16(q) / 16384;
        if (flags & 8) { a = d = f2(o); o += 2; } else if (flags & 0x40) { a = f2(o); d = f2(o + 2); o += 4; } else if (flags & 0x80) { a = f2(o); b = f2(o + 2); c = f2(o + 4); d = f2(o + 6); o += 8; }
        for (const ct of glyphContours(gi, depth + 1)) out.push(ct.map(([x, y]) => [a * x + c * y + dx, b * x + d * y + dy]));
        if (!(flags & 0x20)) break;
      }
      return out;
    }
    const cache = new Map();
    return {
      unitsPerEm, ascender, descender, numGlyphs, glyphIndex,
      outline(cp) {
        const g = glyphIndex(cp);
        if (!g) return null;
        if (!cache.has(g)) cache.set(g, glyphContours(g, 0));
        return cache.get(g);
      },
    };
  }

  /** TrueType contour (on/off points) -> polyline, quadratic segments split into 6 steps */
  function flatten(pts) {
    const n = pts.length;
    let k = pts.findIndex(q => q.on);
    let first;
    if (k < 0) { first = { x: (pts[0].x + pts[1 % n].x) / 2, y: (pts[0].y + pts[1 % n].y) / 2 }; k = 0; } else { first = pts[k]; k++; }
    const out = [[first.x, first.y]];
    let cur = first, ctrl = null;
    for (let i = 0; i < n; i++) {
      const q = pts[(k + i) % n];
      if (q.on) { if (ctrl) quad(cur, ctrl, q); else out.push([q.x, q.y]); cur = q; ctrl = null; }
      else if (ctrl) { const m = { x: (ctrl.x + q.x) / 2, y: (ctrl.y + q.y) / 2 }; quad(cur, ctrl, m); cur = m; ctrl = q; }
      else ctrl = q;
    }
    if (ctrl) quad(cur, ctrl, first);
    return out;
    function quad(p0, c, p1) { for (let t = 1; t <= 6; t++) { const s = t / 6, u = 1 - s; out.push([u * u * p0.x + 2 * u * s * c.x + s * s * p1.x, u * u * p0.y + 2 * u * s * c.y + s * s * p1.y]); } }
  }

  /** nonzero-winding coverage: 4 sub-rows per pixel row, exact horizontal span coverage */
  function rasterize(contours, tf, W, H) {
    const cov = new Float32Array(W * H), SUB = 4;
    const edges = [];
    for (const ct of contours || []) for (let i = 0; i < ct.length; i++) {
      const a = ct[i], b = ct[(i + 1) % ct.length];
      const x0 = tf.ox + a[0] * tf.s, y0 = tf.oy - a[1] * tf.s, x1 = tf.ox + b[0] * tf.s, y1 = tf.oy - b[1] * tf.s;
      if (y0 !== y1) edges.push(y0 < y1 ? [x0, y0, x1, y1, 1] : [x1, y1, x0, y0, -1]);
    }
    const xs = [];
    for (let py = 0; py < H; py++) for (let sub = 0; sub < SUB; sub++) {
      const y = py + (sub + 0.5) / SUB;
      xs.length = 0;
      for (const e of edges) if (y >= e[1] && y < e[3]) xs.push([e[0] + (y - e[1]) * (e[2] - e[0]) / (e[3] - e[1]), e[4]]);
      if (xs.length < 2) continue;
      xs.sort((p, q) => p[0] - q[0]);
      let wind = 0;
      for (let i = 0; i < xs.length - 1; i++) {
        wind += xs[i][1];
        if (!wind) continue;
        span(cov, py * W, W, xs[i][0], xs[i + 1][0], 1 / SUB);
      }
    }
    for (let i = 0; i < cov.length; i++) if (cov[i] > 1) cov[i] = 1;
    return cov;
  }
  function span(cov, row, W, a, b, w) {
    a = Math.max(0, a); b = Math.min(W, b);
    if (b <= a) return;
    const ia = Math.floor(a), ib = Math.floor(b);
    if (ia === ib) { cov[row + ia] += (b - a) * w; return; }
    cov[row + ia] += (ia + 1 - a) * w;
    for (let i = ia + 1; i < ib; i++) cov[row + i] += w;
    if (ib < W) cov[row + ib] += (b - ib) * w;
  }

  return { parse, rasterize };
});
