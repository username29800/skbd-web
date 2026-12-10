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
      // at most 160 rasters and ~256 MB of pixels (canvas-sized segments are 6+ MB each); the newest always stays
      let bytes = 0; for (const r of this.rasters.values()) bytes += r.data.length;
      while (this.rasters.size > 160 || (this.rasters.size > 1 && bytes > 256e6)) {
        const k = this.rasters.keys().next().value; bytes -= this.rasters.get(k).data.length; this.rasters.delete(k); this.images.delete(k);
      }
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
  const SLANT = 0.25;  // slit tiles: horizontal-shift of the top edge, as a fraction of the tile height
  const ASPECT = 1.25; // grid tiles: width / height
  /**
   * menu: { title, layout:'square'|'wide', items:[{label, info, active}], scroll, root? }
   * Every entry is a slit: a parallelogram whose top and bottom edges are horizontal and whose sides lean right.
   * A cell is { x, y, w, h, sl }: bottom-left (x, y+h), top-left (x+sl, y); its width along each horizontal is w.
   * Cells of one row tessellate (the next one starts at x+w), so a row of n cells spans n*w + sl.
   *   square -> grid of slits; wide -> one slit per row. root = the top-level menu (no "back").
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
      const oy = A.y + (A.h - vis * rowH) / 2, sl = Math.min(rowH * SLANT * 1.4, A.w * 0.06);
      for (let k = 0; k < vis && scroll + k < n; k++) {
        cells.push({ index: scroll + k, x: A.x, y: oy + k * rowH, w: A.w - sl, h: rowH, sl });
      }
    } else {
      // grid of slits: the column count that gives the largest tiles without scrolling
      const fitH = (cols, rows) => Math.min(A.w / (cols * ASPECT + SLANT), A.h / rows);
      let best = null;
      for (let cols = 1; cols <= Math.max(1, n); cols++) {
        const rows = Math.ceil(n / cols), h = fitH(cols, rows);
        if (!best || h > best.h + 1e-9) best = { h, cols, rows };
      }
      let { h, cols, rows } = best;
      const minH = Math.min(A.w / (4 * ASPECT + SLANT), A.h / 6); // smaller than 4 across / 6 rows tall: scroll instead
      if (h < minH) { h = minH; cols = Math.max(1, Math.floor((A.w / h - SLANT) / ASPECT + 1e-6)); rows = Math.ceil(n / cols); }
      const vis = Math.max(1, Math.min(rows, Math.floor(A.h / h + 1e-6)));
      maxScroll = Math.max(0, rows - vis);
      scroll = Math.max(0, Math.min(menu.scroll || 0, maxScroll));
      const w = h * ASPECT, sl = h * SLANT;
      const ox = A.x + (A.w - (cols * w + sl)) / 2, oy = A.y + Math.min(h * 0.15, (A.h - vis * h) / 2); // top-aligned
      for (let r = 0; r < vis; r++) for (let c = 0; c < cols; c++) {
        const idx = (scroll + r) * cols + c;
        if (idx < n) cells.push({ index: idx, x: ox + c * w, y: oy + r * h, w, h, sl });
      }
    }
    return { cells, top, bottom, scroll, maxScroll };
  }
  function hitMenu(lay, x, y) {
    const inR = r => x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h;
    if (inR(lay.top)) return { type: 'top' };
    if (inR(lay.bottom)) return { type: 'bottom' };
    for (const c of lay.cells) {
      if (y < c.y || y >= c.y + c.h) continue;
      const left = c.x + c.sl * (1 - (y - c.y) / c.h); // the leaning left side at this height
      if (x >= left && x < left + c.w) return { type: 'item', index: c.index };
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
      // the slit, inset for the gap between neighbours (same lean, so the gaps stay even)
      const pad = Math.min(c.w, c.h) * 0.05, t0 = pad / c.h, t1 = 1 - t0;
      const lx = t => c.x + c.sl * (1 - t) + pad;
      ctx.beginPath();
      ctx.moveTo(lx(t0), c.y + pad); ctx.lineTo(lx(t0) + c.w - 2 * pad, c.y + pad);
      ctx.lineTo(lx(t1) + c.w - 2 * pad, c.y + c.h - pad); ctx.lineTo(lx(t1), c.y + c.h - pad);
      ctx.closePath();
      const x = c.x + c.sl / 2 + pad, y = c.y + pad, w = c.w - 2 * pad, h = c.h - 2 * pad; // label box (slit centre line)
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
      const bx = ui.badgeRight ? Math.max(F.x + 8 * u, F.x + F.w - 8 * u - w) : F.x + 8 * u; // badgeRight: clear of the pad's popup menu
      roundRect(ctx, bx, by, w, fs * 2.2, fs * 0.5); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
      ctx.fillText(txt, bx + fs * 0.7, by + fs * 1.1);
    }
    ctx.restore();
  }

  root.SBUI = { encodeRaster, decodeBlob, rasterFromCanvas, canvasFromRaster, SourceCache, fitRect, viewRects, clipTo, renderState, drawCheck,
    layoutMenu, hitMenu, drawMenu, drawOverlay, roundRect, fitText };
})(typeof self !== 'undefined' ? self : globalThis);
