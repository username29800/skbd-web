/*
 * sboard raster helpers that need no browser canvas — used by the server (render.png) and the MCP server
 * (turning vector strokes from an LLM into NEW rasters).
 *
 *   strokeRaster(polys, rOut, rIn, color, W, H)  -> { x, y, raster } | null
 *       di-radial stroke: pixels whose distance to the path lies in [rIn, rOut] (rIn = 0 -> solid), antialiased.
 *   composeState(core, state, W, H, getRaster, bg) -> raster     (segments in z-order over a background)
 *   scaleRaster(raster, s)                        -> raster       (area average, s <= 1)
 *   annotate(ink, opts)                            -> raster       (background + grid under the ink, labels + numbered boxes on top)
 *   fillPolygon(pts, color, W, H, alpha)           -> raster       (antialiased even-odd fill), fade(raster, k)
 *   encodePNG(raster, deflateSync)                 -> Uint8Array   (RGBA, 8-bit)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SBRaster = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const NAMED = {
    black: '#111111', white: '#ffffff', red: '#e03131', green: '#2f9e44', blue: '#1971c2', yellow: '#f5c400',
    orange: '#f08c00', purple: '#7048e8', pink: '#d6336c', gray: '#868e96', grey: '#868e96', brown: '#8d5524',
  };
  function parseColor(c) {
    let s = String(c == null ? '#111111' : c).trim().toLowerCase();
    if (NAMED[s]) s = NAMED[s];
    let m = /^#?([0-9a-f]{6})$/.exec(s);
    if (m) { const n = parseInt(m[1], 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; }
    m = /^#?([0-9a-f]{3})$/.exec(s);
    if (m) return [0, 1, 2].map(i => parseInt(m[1][i] + m[1][i], 16));
    throw new Error('bad color: ' + c + ' (use #rrggbb or one of ' + Object.keys(NAMED).join(', ') + ')');
  }

  function blank(w, h) { return { w, h, data: new Uint8ClampedArray(w * h * 4) }; }

  /** Rasterise polylines into the smallest box (clipped to the W x H canvas). */
  function strokeRaster(polys, rOut, rIn, color, W, H) {
    rOut = Math.max(0.5, +rOut || 0); rIn = Math.max(0, Math.min(+rIn || 0, rOut));
    const rgb = parseColor(color);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const pl of polys) for (const p of pl) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
    x0 = Math.max(0, Math.floor(x0 - rOut - 2)); y0 = Math.max(0, Math.floor(y0 - rOut - 2));
    x1 = Math.min(W, Math.ceil(x1 + rOut + 2)); y1 = Math.min(H, Math.ceil(y1 + rOut + 2));
    if (!(x1 > x0 && y1 > y0)) return null;
    const w = x1 - x0, h = y1 - y0;
    const dist = new Float32Array(w * h).fill(Infinity);
    const reach = rOut + 1;
    for (const pl of polys) {
      const pts = pl.length === 1 ? [pl[0], pl[0]] : pl;
      for (let k = 0; k + 1 < pts.length; k++) {
        const ax = pts[k][0] - x0, ay = pts[k][1] - y0, bx = pts[k + 1][0] - x0, by = pts[k + 1][1] - y0;
        const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
        const sx = Math.max(0, Math.floor(Math.min(ax, bx) - reach)), ex = Math.min(w, Math.ceil(Math.max(ax, bx) + reach));
        const sy = Math.max(0, Math.floor(Math.min(ay, by) - reach)), ey = Math.min(h, Math.ceil(Math.max(ay, by) + reach));
        for (let y = sy; y < ey; y++) {
          const py = y + 0.5;
          for (let x = sx; x < ex; x++) {
            const px = x + 0.5;
            let t = len2 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
            t = t < 0 ? 0 : t > 1 ? 1 : t;
            const qx = ax + t * dx - px, qy = ay + t * dy - py;
            const d = Math.sqrt(qx * qx + qy * qy), i = y * w + x;
            if (d < dist[i]) dist[i] = d;
          }
        }
      }
    }
    const r = blank(w, h), out = r.data;
    const cov = (rad, d) => { const v = rad + 0.5 - d; return v <= 0 ? 0 : v >= 1 ? 1 : v; };
    for (let i = 0; i < w * h; i++) {
      const d = dist[i];
      if (d === Infinity) continue;
      const a = rIn > 0 ? cov(rOut, d) - cov(rIn, d) : cov(rOut, d);
      if (a <= 0) continue;
      out[i * 4] = rgb[0]; out[i * 4 + 1] = rgb[1]; out[i * 4 + 2] = rgb[2]; out[i * 4 + 3] = Math.round(a * 255);
    }
    return { x: x0, y: y0, raster: r };
  }

  function composeState(core, state, W, H, getRaster, bg) {
    const out = blank(W, H);
    if (bg !== null) {
      const c = parseColor(bg || '#ffffff');
      for (let i = 0; i < out.data.length; i += 4) { out.data[i] = c[0]; out.data[i + 1] = c[1]; out.data[i + 2] = c[2]; out.data[i + 3] = 255; }
    }
    for (const id of state.order) { const g = state.segs[id]; core.blitOver(out, getRaster(g.src), g.x, g.y); }
    return out;
  }

  /** Area-average downscale by s (0 < s <= 1), premultiplied so transparent pixels don't darken edges. */
  function scaleRaster(src, s) {
    if (!(s > 0) || s >= 1) return src;
    const w = Math.max(1, Math.round(src.w * s)), h = Math.max(1, Math.round(src.h * s));
    const out = blank(w, h), sd = src.data, od = out.data;
    const fx = src.w / w, fy = src.h / h;
    if (fx < 2 && fy < 2) { // mild reduction: bilinear (area-averaging would drop whole columns and kink thin lines)
      for (let oy = 0; oy < h; oy++) {
        const sy = Math.max(0, (oy + 0.5) * fy - 0.5), y0 = Math.min(src.h - 1, Math.floor(sy)), y1 = Math.min(src.h - 1, y0 + 1), ty = sy - y0;
        for (let ox = 0; ox < w; ox++) {
          const sx = Math.max(0, (ox + 0.5) * fx - 0.5), x0 = Math.min(src.w - 1, Math.floor(sx)), x1 = Math.min(src.w - 1, x0 + 1), tx = sx - x0;
          let r = 0, g = 0, b = 0, a = 0;
          const taps = [[x0, y0, (1 - tx) * (1 - ty)], [x1, y0, tx * (1 - ty)], [x0, y1, (1 - tx) * ty], [x1, y1, tx * ty]];
          for (const [x, y, k] of taps) {
            const i = (y * src.w + x) * 4, al = sd[i + 3] * k;
            r += sd[i] * al; g += sd[i + 1] * al; b += sd[i + 2] * al; a += al;
          }
          const o = (oy * w + ox) * 4;
          if (a) { od[o] = r / a; od[o + 1] = g / a; od[o + 2] = b / a; od[o + 3] = a; }
        }
      }
      return out;
    }
    for (let oy = 0; oy < h; oy++) {
      const ya = Math.floor(oy * fy), yb = Math.max(ya + 1, Math.floor((oy + 1) * fy));
      for (let ox = 0; ox < w; ox++) {
        const xa = Math.floor(ox * fx), xb = Math.max(xa + 1, Math.floor((ox + 1) * fx));
        let r = 0, g = 0, b = 0, a = 0, n = 0;
        for (let y = ya; y < yb && y < src.h; y++) for (let x = xa; x < xb && x < src.w; x++) {
          const i = (y * src.w + x) * 4, al = sd[i + 3];
          r += sd[i] * al; g += sd[i + 1] * al; b += sd[i + 2] * al; a += al; n++;
        }
        const o = (oy * w + ox) * 4;
        if (a) { od[o] = r / a; od[o + 1] = g / a; od[o + 2] = b / a; od[o + 3] = a / n; }
      }
    }
    return out;
  }

  /* 3x5 digit font, one row per entry (bit 2 = left column). */
  const DIGITS = {
    0: [7, 5, 5, 5, 7], 1: [2, 6, 2, 2, 7], 2: [7, 1, 7, 4, 7], 3: [7, 1, 7, 1, 7], 4: [5, 5, 7, 1, 1],
    5: [7, 4, 7, 1, 7], 6: [7, 4, 7, 5, 7], 7: [7, 1, 2, 2, 2], 8: [7, 5, 7, 5, 7], 9: [7, 5, 7, 1, 7],
  };
  function put(r, x, y, c, a) {
    x |= 0; y |= 0;
    if (x < 0 || y < 0 || x >= r.w || y >= r.h) return;
    const i = (y * r.w + x) * 4, k = a / 255, d = r.data;
    d[i] = c[0] * k + d[i] * (1 - k); d[i + 1] = c[1] * k + d[i + 1] * (1 - k); d[i + 2] = c[2] * k + d[i + 2] * (1 - k);
    d[i + 3] = Math.max(d[i + 3], a);
  }
  function over(dst, src) {
    const d = dst.data, sd = src.data;
    for (let i = 0; i < d.length; i += 4) {
      const a = sd[i + 3] / 255; if (!a) continue;
      d[i] = sd[i] * a + d[i] * (1 - a); d[i + 1] = sd[i + 1] * a + d[i + 1] * (1 - a); d[i + 2] = sd[i + 2] * a + d[i + 2] * (1 - a);
      d[i + 3] = Math.max(d[i + 3], sd[i + 3]);
    }
  }
  function fillRect(r, x, y, w, h, c, a) { for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) put(r, x + i, y + j, c, a); }
  /** Draws digits (and '#') with a light backing box so labels stay readable over ink. */
  function label(r, text, x, y, c, px) {
    text = String(text); px = px || 2;
    const w = text.length * 4 * px + px, h = 7 * px;
    fillRect(r, x, y, w, h, [255, 255, 255], 220);
    for (let k = 0; k < text.length; k++) {
      const g = DIGITS[text[k]]; if (!g) continue;
      for (let row = 0; row < 5; row++) for (let col = 0; col < 3; col++)
        if (g[row] >> (2 - col) & 1) fillRect(r, x + px + (k * 4 + col) * px, y + px + row * px, px, px, c, 255);
    }
    return w;
  }

  /**
   * ink: transparent raster of the drawing (already scaled by opts.scale).
   * opts: { scale, grid (canvas px, 0 = none), boxes: [{n, x, y, w, h}] in canvas coordinates, bg }
   * Returns an opaque image: background + grid lines, then the ink, then labels and segment boxes on top.
   * Grid labels use canvas coordinates, so an LLM can read positions straight off the image.
   */
  function annotate(ink, opts) {
    const s = opts.scale || 1, grid = +opts.grid || 0;
    const r = blank(ink.w, ink.h), bgc = parseColor(opts.bg || '#ffffff');
    for (let i = 0; i < r.data.length; i += 4) { r.data[i] = bgc[0]; r.data[i + 1] = bgc[1]; r.data[i + 2] = bgc[2]; r.data[i + 3] = 255; }
    const px = r.w >= 900 ? 2 : 1;
    const W = r.w / s, H = r.h / s;
    if (grid > 0) {
      const gc = [120, 160, 230];
      for (let gx = grid; gx < W; gx += grid) { const x = Math.round(gx * s); for (let y = 0; y < r.h; y++) put(r, x, y, gc, 90); }
      for (let gy = grid; gy < H; gy += grid) { const y = Math.round(gy * s); for (let x = 0; x < r.w; x++) put(r, x, y, gc, 90); }
    }
    over(r, ink);
    if (grid > 0) {
      const lc = [40, 80, 170];
      for (let gx = grid; gx < W; gx += grid) label(r, gx, Math.round(gx * s) + 2, 2, lc, px);
      for (let gy = grid; gy < H; gy += grid) label(r, gy, 2, Math.round(gy * s) + 2, lc, px);
    }
    for (const b of opts.boxes || []) {
      const x0 = Math.round(b.x * s), y0 = Math.round(b.y * s), x1 = Math.round((b.x + b.w) * s) - 1, y1 = Math.round((b.y + b.h) * s) - 1;
      const bc = [230, 90, 20];
      for (let x = x0; x <= x1; x++) if ((x - x0) % 6 < 4) { put(r, x, y0, bc, 200); put(r, x, y1, bc, 200); }
      for (let y = y0; y <= y1; y++) if ((y - y0) % 6 < 4) { put(r, x0, y, bc, 200); put(r, x1, y, bc, 200); }
      label(r, b.n, Math.max(0, x0), Math.max(0, y0 - 7 * px - 1 < 0 ? y0 + 1 : y0 - 7 * px - 1), bc, px);
    }
    return r;
  }

  /** Filled polygon (even-odd) as a W x H raster: 4 sub-scanlines per row, exact horizontal span coverage. */
  function fillPolygon(pts, color, W, H, alpha) {
    const rgb = parseColor(color), A = alpha == null ? 1 : alpha, SUB = 4;
    const acc = new Float32Array(W * H), n = pts.length;
    let ymin = Infinity, ymax = -Infinity;
    for (const p of pts) { ymin = Math.min(ymin, p[1]); ymax = Math.max(ymax, p[1]); }
    const sy0 = Math.max(0, Math.floor(ymin * SUB)), sy1 = Math.min(H * SUB, Math.ceil(ymax * SUB));
    const xs = [];
    for (let sy = sy0; sy < sy1; sy++) {
      const y = (sy + 0.5) / SUB, row = Math.floor(sy / SUB) * W;
      xs.length = 0;
      for (let i = 0, j = n - 1; i < n; j = i++) {
        const [xi, yi] = pts[i], [xj, yj] = pts[j];
        if ((yi > y) !== (yj > y)) xs.push(xi + (y - yi) / (yj - yi) * (xj - xi));
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const a = Math.max(0, xs[k]), b = Math.min(W, xs[k + 1]);
        if (b <= a) continue;
        const ia = Math.floor(a), ib = Math.min(W - 1, Math.floor(b));
        if (ia === ib) { acc[row + ia] += (b - a) / SUB; continue; }
        acc[row + ia] += (ia + 1 - a) / SUB;
        for (let x = ia + 1; x < ib; x++) acc[row + x] += 1 / SUB;
        if (ib < W) acc[row + ib] += (b - ib) / SUB;
      }
    }
    const r = blank(W, H), d = r.data;
    for (let i = 0; i < acc.length; i++) {
      const c = Math.min(1, acc[i]); if (c <= 0) continue;
      d[i * 4] = rgb[0]; d[i * 4 + 1] = rgb[1]; d[i * 4 + 2] = rgb[2]; d[i * 4 + 3] = Math.round(c * A * 255);
    }
    return r;
  }
  /** Scales a raster's alpha in place (translucent ink). */
  function fade(r, k) { if (k < 1) for (let i = 3; i < r.data.length; i += 4) r.data[i] = Math.round(r.data[i] * k); return r; }

  /* ---------------- PNG ---------------- */
  let CRC;
  function crc32(u8, start, end) {
    if (!CRC) { CRC = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; CRC[n] = c >>> 0; } }
    let c = 0xffffffff;
    for (let i = start; i < end; i++) c = CRC[(c ^ u8[i]) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }
  function encodePNG(r, deflateSync) {
    const stride = r.w * 4 + 1, raw = new Uint8Array(stride * r.h);
    for (let y = 0; y < r.h; y++) raw.set(r.data.subarray(y * r.w * 4, (y + 1) * r.w * 4), y * stride + 1); // filter 0
    const idat = new Uint8Array(deflateSync(raw));
    const chunks = [['IHDR', (() => { const b = new Uint8Array(13), dv = new DataView(b.buffer); dv.setUint32(0, r.w); dv.setUint32(4, r.h); b[8] = 8; b[9] = 6; return b; })()],
      ['IDAT', idat], ['IEND', new Uint8Array(0)]];
    let size = 8; for (const [, d] of chunks) size += 12 + d.length;
    const out = new Uint8Array(size), dv = new DataView(out.buffer);
    out.set([137, 80, 78, 71, 13, 10, 26, 10]);
    let o = 8;
    for (const [type, d] of chunks) {
      dv.setUint32(o, d.length);
      for (let i = 0; i < 4; i++) out[o + 4 + i] = type.charCodeAt(i);
      out.set(d, o + 8);
      dv.setUint32(o + 8 + d.length, crc32(out, o + 4, o + 8 + d.length));
      o += 12 + d.length;
    }
    return out;
  }

  return { parseColor, blank, strokeRaster, fillPolygon, fade, composeState, scaleRaster, annotate, encodePNG, NAMED_COLORS: NAMED };
});
