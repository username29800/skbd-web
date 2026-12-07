/*
 * sboard browser-side helpers shared by the input pad and the display (output end):
 * raster codec, source cache, state rendering, point-and-flip menu layout/drawing, overlays.
 */
(function (root) {
  'use strict';
  const core = root.SBCore;

  /* ---------------- raster codec (CompressionStream 'deflate' == zlib) ---------------- */
  async function streamBytes(bytes, stream) {
    const out = await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer();
    return new Uint8Array(out);
  }
  async function encodeRaster(r) {
    const raw = new Uint8Array(r.data.buffer, r.data.byteOffset, r.data.byteLength);
    return core.blobPack(r.w, r.h, await streamBytes(raw, new CompressionStream('deflate')));
  }
  async function decodeBlob(bytes) {
    const { w, h } = core.blobHeader(bytes);
    const raw = await streamBytes(bytes.subarray(8), new DecompressionStream('deflate'));
    if (raw.length !== w * h * 4) throw new Error('corrupt raster');
    return { w, h, data: new Uint8ClampedArray(raw.buffer, raw.byteOffset, raw.length) };
  }
  function rasterFromCanvas(cv) {
    const id = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height);
    return { w: cv.width, h: cv.height, data: id.data };
  }
  function canvasFromRaster(r) {
    const cv = document.createElement('canvas'); cv.width = r.w; cv.height = r.h;
    cv.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(r.data), r.w, r.h), 0, 0);
    return cv;
  }

  /* ---------------- source cache ---------------- */
  /**
   * opts.fetchBytes(id) -> Promise<Uint8Array>   (server source buffer)
   * opts.recipe(id)     -> recipe | undefined     (derived rasters can be computed locally)
   */
  class SourceCache {
    constructor(opts) {
      this.opts = opts; this.rasters = new Map(); this.images = new Map(); this.bytes = new Map();
      this.loading = new Map(); this.failed = new Set(); this.onLoad = null;
    }
    clear() { this.rasters.clear(); this.images.clear(); this.loading.clear(); this.failed.clear(); }
    putBytes(id, b) { this.bytes.set(id, b); }
    putRaster(id, r) { this.rasters.set(id, r); this.images.delete(id); this.trim(); }
    trim() {
      while (this.rasters.size > 160) { const k = this.rasters.keys().next().value; this.rasters.delete(k); this.images.delete(k); }
      while (this.images.size > 160) this.images.delete(this.images.keys().next().value);
    }
    async raster(id) {
      if (this.rasters.has(id)) return this.rasters.get(id);
      if (this.loading.has(id)) return this.loading.get(id);
      const p = (async () => {
        let r;
        const recipe = this.opts.recipe && this.opts.recipe(id);
        if (this.bytes.has(id)) r = await decodeBlob(this.bytes.get(id));
        else if (recipe && core.recipeInputs(recipe).every(s => this.rasters.has(s))) r = core.computeRecipe(recipe, s => this.rasters.get(s));
        else {
          try { r = await decodeBlob(await this.opts.fetchBytes(id)); }
          catch (e) {
            if (!recipe) throw e;
            const ins = core.recipeInputs(recipe);
            const got = new Map();
            for (const s of ins) got.set(s, await this.raster(s));
            r = core.computeRecipe(recipe, s => got.get(s));
          }
        }
        this.putRaster(id, r);
        return r;
      })();
      this.loading.set(id, p);
      try { return await p; } finally { this.loading.delete(id); }
    }
    /** Synchronous image lookup for rendering; kicks off loading when missing. */
    image(id) {
      if (this.images.has(id)) return this.images.get(id);
      if (this.rasters.has(id)) { const cv = canvasFromRaster(this.rasters.get(id)); this.images.set(id, cv); return cv; }
      if (!this.loading.has(id) && !this.failed.has(id)) {
        this.raster(id).then(() => this.onLoad && this.onLoad(id), e => { this.failed.add(id); console.warn('source', id, e); });
      }
      return null;
    }
  }

  /* ---------------- geometry ---------------- */
  function fitRect(availW, availH, cw, ch, pad) {
    pad = pad || 0;
    const s = Math.min((availW - 2 * pad) / cw, (availH - 2 * pad) / ch);
    const w = cw * s, h = ch * s;
    return { x: (availW - w) / 2, y: (availH - h) / 2, w, h, s };
  }

  /**
   * Screen layout with an optional viewport (a zoomed part of the canvas, canvas coordinates { x, y, w, h }).
   * Returns frame = the on-screen box that is shown (menus and backgrounds use it) and view = the canvas-to-screen
   * mapping { x, y, w, h, s } (content, overlays and pointer input use it; with a viewport it extends past the frame).
   * The viewport is clamped to the canvas; vp is the clamped viewport or null.
   */
  function viewRects(availW, availH, size, viewport, pad) {
    if (!viewport) { const r = fitRect(availW, availH, size.w, size.h, pad); return { frame: r, view: r, vp: null }; }
    const w = Math.max(1, Math.min(viewport.w, size.w)), h = Math.max(1, Math.min(viewport.h, size.h));
    const x = Math.max(0, Math.min(viewport.x, size.w - w)), y = Math.max(0, Math.min(viewport.y, size.h - h));
    const f = fitRect(availW, availH, w, h, pad);
    return { frame: f, view: { x: f.x - x * f.s, y: f.y - y * f.s, w: size.w * f.s, h: size.h * f.s, s: f.s }, vp: { x, y, w, h } };
  }
  /** Clip the context to a frame (call ctx.restore() when done). */
  function clipTo(ctx, r) { ctx.save(); ctx.beginPath(); ctx.rect(r.x, r.y, r.w, r.h); ctx.clip(); }

  /* ---------------- state rendering ---------------- */
  function drawCheck(ctx, r) {
    ctx.fillStyle = '#ffffff'; ctx.fillRect(r.x, r.y, r.w, r.h);
  }
  /** Draw segments; returns number of segments still loading. */
  function renderState(ctx, state, cache, rect) {
    let missing = 0;
    ctx.save();
    ctx.beginPath(); ctx.rect(rect.x, rect.y, rect.w, rect.h); ctx.clip();
    ctx.imageSmoothingEnabled = rect.s < 1;
    for (const id of state.order) {
      const g = state.segs[id];
      const img = cache.image(g.src);
      if (!img) { missing++; continue; }
      ctx.drawImage(img, rect.x + g.x * rect.s, rect.y + g.y * rect.s, g.w * rect.s, g.h * rect.s);
    }
    ctx.restore();
    return missing;
  }

  /* ---------------- point-and-flip menus ---------------- */
  const MARGIN = 0.12;
  const SQ3 = Math.sqrt(3);
  /** Honeycomb rows alternate cols and cols-1 tiles (odd rows shifted by half a tile). */
  const hexRowLen = (r, cols) => r % 2 ? cols - 1 : cols;
  function hexRows(n, cols) { let rows = 0; for (let left = n; left > 0; rows++) left -= hexRowLen(rows, cols); return Math.max(rows, 1); }
  /**
   * menu: { title, layout:'square'|'wide', items:[{label, info, active}], scroll, root? }
   *   square -> honeycomb of pointy-top hexagon tiles; wide -> list rows. root = the top-level menu (no "back").
   */
  function layoutMenu(menu, rect) {
    const mh = rect.h * MARGIN;
    const top = { x: rect.x, y: rect.y, w: rect.w, h: mh };
    const bottom = { x: rect.x, y: rect.y + rect.h - mh, w: rect.w, h: mh };
    const A = { x: rect.x + rect.w * 0.02, y: rect.y + mh, w: rect.w * 0.96, h: rect.h - 2 * mh };
    const n = menu.items.length;
    const cells = [];
    let maxScroll = 0, scroll = 0;
    if (menu.layout === 'wide') {
      let rowH = Math.min(A.h / 3, Math.max(A.h / Math.max(n, 1), A.h / 8));
      let vis = Math.max(1, Math.floor(A.h / rowH + 1e-6));
      if (vis < n) rowH = A.h / vis; else vis = n;
      maxScroll = Math.max(0, n - vis);
      scroll = Math.max(0, Math.min(menu.scroll || 0, maxScroll));
      const oy = A.y + (A.h - vis * rowH) / 2;
      for (let k = 0; k < vis && scroll + k < n; k++) {
        cells.push({ index: scroll + k, x: A.x, y: oy + k * rowH, w: A.w, h: rowH });
      }
    } else {
      // honeycomb: pick the tile count per row (3+ across, as a 3-2-3 comb) that gives the largest tiles without scrolling;
      let best = null;
      for (let cols = Math.min(3, Math.max(2, n)); cols <= Math.max(2, n); cols++) {
        const rows = hexRows(n, cols), R = Math.min(A.w / (cols * SQ3), A.h / (2 + 1.5 * (rows - 1)));
        if (!best || R > best.R + 1e-9) best = { R, cols, rows };
      }
      let { R, cols, rows } = best;
      const minR = Math.min(A.w / (5 * SQ3), A.h / 6.5); // smaller than 5 across / 4 rows tall: scroll instead
      if (R < minR) { R = minR; cols = Math.max(2, Math.floor(A.w / (R * SQ3) + 1e-6)); rows = hexRows(n, cols); }
      const vis = Math.max(1, Math.min(rows, Math.floor((A.h - 2 * R) / (1.5 * R) + 1e-6) + 1));
      maxScroll = Math.max(0, rows - vis);
      scroll = Math.max(0, Math.min(menu.scroll || 0, maxScroll));
      let start = 0; for (let r = 0; r < scroll; r++) start += hexRowLen(r, cols);
      const ox = A.x + (A.w - cols * SQ3 * R) / 2, oy = A.y + Math.min(R * 0.25, (A.h - (2 * R + 1.5 * R * (vis - 1))) / 2); // top-aligned
      for (let v = 0; v < vis; v++) {
        const r = scroll + v, len = hexRowLen(r, cols);
        for (let c = 0; c < len && start + c < n; c++) {
          const cx = ox + (c + 0.5 + (r % 2 ? 0.5 : 0)) * SQ3 * R, cy = oy + R + v * 1.5 * R;
          cells.push({ index: start + c, hex: true, cx, cy, R, x: cx - SQ3 / 2 * R, y: cy - R, w: SQ3 * R, h: 2 * R });
        }
        start += len;
      }
    }
    return { cells, top, bottom, scroll, maxScroll };
  }
  function hitMenu(lay, x, y) {
    const inR = r => x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h;
    if (inR(lay.top)) return { type: 'top' };
    if (inR(lay.bottom)) return { type: 'bottom' };
    for (const c of lay.cells) {
      if (c.hex) {
        const dx = Math.abs(x - c.cx), dy = Math.abs(y - c.cy);
        if (dx <= SQ3 / 2 * c.R && dy <= c.R - dx / SQ3) return { type: 'item', index: c.index };
      } else if (inR(c)) return { type: 'item', index: c.index };
    }
    return null;
  }
  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
  function fitText(ctx, text, maxW, size, weight) {
    let s = size;
    ctx.font = `${weight || 600} ${s}px system-ui, sans-serif`;
    while (s > 8 && ctx.measureText(text).width > maxW) { s *= 0.9; ctx.font = `${weight || 600} ${s}px system-ui, sans-serif`; }
    return s;
  }
  function drawMenu(ctx, menu, rect, opts) {
    opts = opts || {};
    const lay = layoutMenu(menu, rect);
    ctx.save();
    ctx.fillStyle = opts.alpha != null ? `rgba(20,24,32,${opts.alpha})` : 'rgba(20,24,32,0.86)';
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
    // margins
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.fillRect(lay.top.x, lay.top.y, lay.top.w, lay.top.h);
    ctx.fillRect(lay.bottom.x, lay.bottom.y, lay.bottom.w, lay.bottom.h);
    ctx.textBaseline = 'middle';
    const th = lay.top.h * 0.42, edge = Math.min(lay.top.w * 0.04, lay.top.h * 0.4), cy = lay.top.y + lay.top.h / 2;
    // corner hint (scroll up / back), shortened to its arrow when the menu is narrow (side panel)
    ctx.font = `500 ${th * 0.7}px system-ui, sans-serif`;
    let hint = lay.scroll > 0 ? '▲ scroll' : menu.root ? '' : '◀ back';
    if (hint && ctx.measureText(hint).width > lay.top.w * 0.2) hint = hint.slice(0, 1);
    const hintW = hint ? ctx.measureText(hint).width : 0;
    ctx.fillStyle = '#e8ecf4'; ctx.textAlign = 'center';
    fitText(ctx, menu.title || '', hint ? lay.top.w - 2 * (hintW + 2 * edge) : lay.top.w * 0.8, th, 600);
    ctx.fillText(menu.title || '', lay.top.x + lay.top.w / 2, cy);
    ctx.fillStyle = '#8b95a8'; ctx.font = `500 ${th * 0.7}px system-ui, sans-serif`;
    if (hint) {
      const right = lay.scroll > 0;
      ctx.textAlign = right ? 'right' : 'left';
      ctx.fillText(hint, right ? lay.top.x + lay.top.w - edge : lay.top.x + edge, cy);
    }
    ctx.textAlign = 'center';
    if (lay.scroll < lay.maxScroll || !menu.root) ctx.fillText(lay.scroll < lay.maxScroll ? '▼ scroll' : '◀ back', lay.bottom.x + lay.bottom.w / 2, lay.bottom.y + lay.bottom.h / 2);
    for (const c of lay.cells) {
      const it = menu.items[c.index];
      let x, y, w, h;
      if (c.hex) {
        const r = c.R * 0.94; // gap between tiles
        ctx.beginPath();
        for (let k = 0; k < 6; k++) { const a = Math.PI / 3 * k - Math.PI / 2; ctx.lineTo(c.cx + r * Math.cos(a), c.cy + r * Math.sin(a)); }
        ctx.closePath();
        x = c.cx - 0.74 * c.R; w = 1.48 * c.R; y = c.cy - 0.72 * c.R; h = 1.44 * c.R; // label box inside the hexagon
      } else {
        const pad = Math.min(c.w, c.h) * 0.05;
        x = c.x + pad; y = c.y + pad; w = c.w - 2 * pad; h = c.h - 2 * pad;
        roundRect(ctx, x, y, w, h, Math.min(w, h) * 0.12);
      }
      ctx.fillStyle = it.info ? 'rgba(255,255,255,0.04)' : it.active ? '#3d6df2' : 'rgba(255,255,255,0.13)';
      ctx.fill();
      if (it.info) { ctx.setLineDash([6, 6]); ctx.strokeStyle = 'rgba(255,255,255,0.25)'; ctx.stroke(); ctx.setLineDash([]); }
      ctx.fillStyle = it.info ? '#b9c2d3' : '#ffffff';
      const lines = String(it.label).split('\n');
      const base = menu.layout === 'wide' ? h * 0.38 : Math.min(w, h) * (lines[0].length <= 2 ? 0.42 : 0.2);
      const lh = Math.min(base, h / (lines.length + 0.6));
      lines.forEach((ln, k) => {
        const sz = fitText(ctx, ln, w * 0.9, k ? lh * 0.75 : lh, k ? 500 : 650);
        ctx.fillText(ln, x + w / 2, y + h / 2 + (k - (lines.length - 1) / 2) * sz * 1.25);
      });
    }
    ctx.restore();
    return lay;
  }

  /* ---------------- overlays (selection, point buffers, tool info) ---------------- */
  /** rect = canvas-to-screen mapping; frame = visible box (defaults to rect) for marker sizes and the info badge. */
  function drawOverlay(ctx, ui, state, rect, frame) {
    if (!ui) return;
    const F = frame || rect;
    const X = x => rect.x + x * rect.s, Y = y => rect.y + y * rect.s;
    const u = Math.max(1, F.w / 800);
    ctx.save();
    if (state && ui.sel) ui.sel.forEach((id, k) => {
      const g = state.segs[id]; if (!g) return;
      ctx.strokeStyle = k === 0 ? '#2f6bff' : '#ff8a00'; ctx.lineWidth = 2 * u;
      ctx.setLineDash(k === 0 ? [] : [6 * u, 4 * u]);
      ctx.strokeRect(X(g.x) - u, Y(g.y) - u, g.w * rect.s + 2 * u, g.h * rect.s + 2 * u);
    });
    ctx.setLineDash([]);
    const pts = ui.points || {};
    const mark = (p, color, kind) => {
      const x = X(p[0]), y = Y(p[1]), r = 7 * u;
      ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = 2 * u;
      ctx.beginPath();
      if (kind === 'x') { ctx.moveTo(x - r, y - r); ctx.lineTo(x + r, y + r); ctx.moveTo(x + r, y - r); ctx.lineTo(x - r, y + r); ctx.stroke(); }
      else if (kind === 'sq') { ctx.strokeRect(x - r, y - r, 2 * r, 2 * r); }
      else { ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke(); }
    };
    (pts.src || []).forEach(p => mark(p, '#14a44d', 'o'));
    (pts.dst || []).forEach(p => mark(p, '#dc3545', 'x'));
    if (pts.cont && pts.cont.length) {
      ctx.strokeStyle = 'rgba(47,107,255,0.6)'; ctx.lineWidth = 2 * u; ctx.setLineDash([5 * u, 5 * u]);
      ctx.beginPath(); pts.cont.forEach((p, k) => k ? ctx.lineTo(X(p[0]), Y(p[1])) : ctx.moveTo(X(p[0]), Y(p[1]))); ctx.stroke();
      ctx.setLineDash([]); pts.cont.forEach(p => mark(p, '#2f6bff', 'o'));
    }
    (pts.pick || []).forEach(p => mark(p, '#9b30ff', 'sq'));
    // info badge
    const parts = [];
    if (ui.toolLabel) parts.push(ui.toolLabel);
    if (ui.explorer) parts.push(`history ${ui.explorer.cursor}/${ui.explorer.length}${ui.explorer.label ? ' — ' + ui.explorer.label : ''}`);
    if (ui.hint) parts.push(ui.hint);
    if (parts.length) {
      const txt = parts.join('   ·   ');
      const fs = 13 * u;
      ctx.font = `600 ${fs}px system-ui, sans-serif`;
      const w = ctx.measureText(txt).width + fs * 1.4;
      ctx.fillStyle = 'rgba(20,24,32,0.75)';
      const by = ui.badgeTop ? F.y + 8 * u : F.y + F.h - fs * 2.4 - 8 * u; // badgeTop: clear of the pad's button drawer
      roundRect(ctx, F.x + 8 * u, by, w, fs * 2.2, fs * 0.5); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
      ctx.fillText(txt, F.x + 8 * u + fs * 0.7, by + fs * 1.1);
    }
    ctx.restore();
  }

  root.SBUI = { encodeRaster, decodeBlob, rasterFromCanvas, canvasFromRaster, SourceCache, fitRect, viewRects, clipTo, renderState, drawCheck,
    layoutMenu, hitMenu, drawMenu, drawOverlay, roundRect, fitText };
})(typeof self !== 'undefined' ? self : globalThis);
