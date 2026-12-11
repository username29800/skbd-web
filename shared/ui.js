/*
 * sboard browser-side helpers shared by the input pad and the display (output end):
 * raster codec, source cache, state rendering, point-and-flip menu layout/drawing, overlays.
 */
(function (root) {
  'use strict';
  const core = root.SBCore;

  /* ---------------- colour themes (pad, display): every theme has a dark and a light palette ----------------
     base keys: bg (page / around the canvas), surface (menu screen), btn, fg, mute, line, accent (+ accentFg on it), sess (session text),
     warn (pending), paper (canvas stand-in when the pad shows no ink), trail (pen trail on the paper). The rest is derived in palette(). */
  const pal = (bg, surface, btn, fg, mute, line, accent, sess, warn, paper, trail, accentFg) =>
    ({ bg, surface, btn, fg, mute, line, accent, sess, warn, paper, trail, accentFg: accentFg || '#ffffff' });
  const THEMES = {
    sboard: { label: 'sboard',
      dark: pal('#16181d', '#0f1115', '#262a33', '#e8ecf4', '#8b95a8', '#2a2e37', '#3d6df2', '#9db4ff', '#ffb84d', '#f3f0e8', '#2b2f36'),
      light: pal('#eceef2', '#fbfbfd', '#dde1e8', '#1d2330', '#5d687b', '#c8ced8', '#3d6df2', '#2f55c9', '#b86a00', '#f3f0e8', '#2b2f36') },
    ocean: { label: 'ocean',
      dark: pal('#0e1c28', '#0a1520', '#17304a', '#d8ecfa', '#7f9db5', '#1d3650', '#1f9fd6', '#7cc8ff', '#ffc070', '#eef5f8', '#1d3a52'),
      light: pal('#e6f0f6', '#f7fbfd', '#d3e3ee', '#12304a', '#557590', '#bcd2e2', '#0b7fc0', '#0b6bcb', '#a35c00', '#f2f8fb', '#1d3a52') },
    forest: { label: 'forest',
      dark: pal('#141a12', '#0f140d', '#24301f', '#e0ead6', '#8a9a7d', '#273322', '#4f9a2e', '#a3d65c', '#f6c26b', '#f2f1e6', '#2a3424'),
      light: pal('#e9efe3', '#f8faf5', '#d7e2cc', '#22301b', '#5f6e52', '#c4d2b6', '#3f7f1f', '#3f6212', '#9a5a00', '#f6f4ea', '#2a3424') },
    ember: { label: 'ember',
      dark: pal('#1d1512', '#160f0c', '#33251e', '#f3e4d8', '#a68b78', '#36281f', '#e0621c', '#ffab73', '#fcd34d', '#f6efe6', '#3a2a21'),
      light: pal('#f6ece4', '#fffaf6', '#ecdccf', '#3a2418', '#85634f', '#dcc6b5', '#c2410c', '#b0400c', '#9a5a00', '#f8f1e8', '#3a2a21') },
    dusk: { label: 'dusk',
      dark: pal('#18152a', '#110f1f', '#2a2545', '#e7e3fb', '#958fb8', '#2c2748', '#7c5cf0', '#c4b5fd', '#fbbf6a', '#f3f1f8', '#2d2846'),
      light: pal('#eeebf8', '#fbfaff', '#ddd7f2', '#251f45', '#665f8d', '#cbc4e6', '#6a46e0', '#5b3fd0', '#9a5a00', '#f5f3fa', '#2d2846') },
    solarized: { label: 'solarized',
      dark: pal('#002b36', '#00212b', '#073642', '#eee8d5', '#839496', '#0b4251', '#268bd2', '#2aa198', '#b58900', '#fdf6e3', '#073642'),
      light: pal('#eee8d5', '#fdf6e3', '#e4ddc8', '#073642', '#657b83', '#d6cfb9', '#268bd2', '#2aa198', '#cb4b16', '#fdf6e3', '#073642') },
    nord: { label: 'nord',
      dark: pal('#2e3440', '#272c36', '#3b4252', '#eceff4', '#8d96a8', '#434c5e', '#5e81ac', '#88c0d0', '#ebcb8b', '#eceff4', '#3b4252'),
      light: pal('#e5e9f0', '#eceff4', '#d8dee9', '#2e3440', '#5c667a', '#c9d0dc', '#5e81ac', '#5e81ac', '#b07a1f', '#f4f6f9', '#3b4252') },
    mono: { label: 'mono',
      dark: pal('#141414', '#0c0c0c', '#262626', '#ececec', '#8f8f8f', '#2b2b2b', '#e0e0e0', '#cfcfcf', '#e0e0e0', '#f4f4f4', '#2b2b2b', '#111111'),
      light: pal('#ececec', '#fafafa', '#dcdcdc', '#1a1a1a', '#666666', '#cfcfcf', '#222222', '#333333', '#555555', '#f6f6f6', '#2b2b2b', '#ffffff') },
  };
  const MODES = ['dark', 'light', 'system'];
  const rgbOf = h => { const n = parseInt(h.slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; };
  const mix = (a, b, t) => '#' + rgbOf(a).map((c, k) => Math.round(c + (rgbOf(b)[k] - c) * t).toString(16).padStart(2, '0')).join('');
  const rgba = (h, a) => `rgba(${rgbOf(h).join(',')},${a})`;
  /** 'system' follows the browser / OS colour scheme */
  function systemDark() { try { return !root.matchMedia || !root.matchMedia('(prefers-color-scheme: light)').matches; } catch (e) { return true; } }
  /** The full palette of a theme in a mode (dark | light | system). */
  function palette(name, mode) {
    const t = THEMES[name] || THEMES.sboard, dark = mode === 'light' ? false : mode === 'system' ? systemDark() : true;
    const b = t[dark ? 'dark' : 'light'];
    return Object.assign({ name: THEMES[name] ? name : 'sboard', mode: MODES.includes(mode) ? mode : 'dark', dark }, b, {
      btnLine: mix(b.btn, b.fg, 0.12), btnLine2: mix(b.btn, b.fg, 0.2), btnDown: mix(b.btn, b.fg, 0.08),
      on: mix(b.btn, b.accent, 0.3), onLine: mix(b.btn, b.accent, 0.6), hiLine: mix(b.accent, '#ffffff', 0.35), hiMute: mix(b.accentFg, b.accent, 0.15),
      panel: b.surface + 'ee', toast: mix(b.surface, b.fg, 0.14) + 'ee', menuBg: mix(b.surface, b.bg, 0.5),
      margin: rgba(b.fg, 0.06), tile: rgba(b.fg, 0.13), tileInfo: rgba(b.fg, 0.04), tileInfoLine: rgba(b.fg, 0.25), infoText: mix(b.fg, b.mute, 0.4),
      badge: rgba(b.surface, 0.8), shadow: dark ? 'rgba(0,0,0,.55)' : 'rgba(30,40,60,.22)',
    });
  }
  let P = palette('sboard', 'dark');
  /** Switch the colour theme used by drawMenu / drawOverlay; returns the palette. */
  function setTheme(name, mode) { P = palette(name, mode); return P; }
  /** CSS custom properties of a palette (the pad / display stylesheets use these names). */
  function themeCss(p) {
    return { '--bg': p.bg, '--surface': p.surface, '--btn': p.btn, '--btn-hi': p.accent, '--btn-hi-fg': p.accentFg, '--fg': p.fg, '--mute': p.mute,
      '--line': p.line, '--btn-line': p.btnLine, '--btn-line2': p.btnLine2, '--btn-down': p.btnDown, '--on': p.on, '--on-line': p.onLine,
      '--hi-line': p.hiLine, '--hi-mute': p.hiMute, '--sess': p.sess, '--warn': p.warn, '--panel': p.panel, '--toast': p.toast, '--shadow': p.shadow };
  }
  /** Put a palette on the page: CSS variables, color-scheme (form controls, scrollbars) and the browser's theme colour. */
  function applyThemeCss(p, doc) {
    doc = doc || root.document; if (!doc) return;
    const st = doc.documentElement.style, v = themeCss(p);
    for (const k of Object.keys(v)) st.setProperty(k, v[k]);
    st.colorScheme = p.dark ? 'dark' : 'light';
    let m = doc.querySelector('meta[name="theme-color"]');
    if (!m) { m = doc.createElement('meta'); m.name = 'theme-color'; doc.head.append(m); }
    m.content = p.bg;
  }
  /** Calls fn when the OS colour scheme changes (for the 'system' mode). */
  function onSystemTheme(fn) { try { root.matchMedia('(prefers-color-scheme: light)').addEventListener('change', fn); } catch (e) { /* no matchMedia */ } }

  /* ---------------- compressed request bodies ----------------
     Commits and other JSON bodies of COMPRESS_MIN bytes or more travel gzipped (Content-Encoding: gzip); the server
     decodes them, and gzips its JSON / text answers for us (the browser unpacks those by itself). */
  const COMPRESS_MIN = 1024;
  const COMMIT_BATCH = 24; // a commit's entries travel this many at a time (server.js "batched transfer")
  /** fetch options for a JSON body: { headers, body }, gzipped when large (or always: force) and the browser can (CompressionStream) */
  async function jsonBody(obj, headers, force) {
    const text = JSON.stringify(obj), h = Object.assign({ 'Content-Type': 'application/json' }, headers || {});
    if ((!force && text.length < COMPRESS_MIN) || typeof CompressionStream === 'undefined') return { headers: h, body: text };
    try {
      const z = await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
      return { headers: Object.assign(h, { 'Content-Encoding': 'gzip' }), body: z };
    } catch (e) { return { headers: h, body: text }; }
  }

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
    ctx.fillStyle = rgba(P.menuBg, opts.alpha != null ? opts.alpha : 0.86);
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
    // margins
    ctx.fillStyle = P.margin;
    ctx.fillRect(lay.top.x, lay.top.y, lay.top.w, lay.top.h);
    ctx.fillRect(lay.bottom.x, lay.bottom.y, lay.bottom.w, lay.bottom.h);
    ctx.textBaseline = 'middle';
    const th = lay.top.h * 0.42, edge = Math.min(lay.top.w * 0.04, lay.top.h * 0.4), cy = lay.top.y + lay.top.h / 2;
    // corner hint (scroll up / back), shortened to its arrow when the menu is narrow (side panel)
    ctx.font = `500 ${th * 0.7}px system-ui, sans-serif`;
    let hint = lay.scroll > 0 ? '▲ scroll' : menu.root ? '' : '◀ back';
    if (hint && ctx.measureText(hint).width > lay.top.w * 0.2) hint = hint.slice(0, 1);
    const hintW = hint ? ctx.measureText(hint).width : 0;
    ctx.fillStyle = P.fg; ctx.textAlign = 'center';
    fitText(ctx, menu.title || '', hint ? lay.top.w - 2 * (hintW + 2 * edge) : lay.top.w * 0.8, th, 600);
    ctx.fillText(menu.title || '', lay.top.x + lay.top.w / 2, cy);
    ctx.fillStyle = P.mute; ctx.font = `500 ${th * 0.7}px system-ui, sans-serif`;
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
      ctx.fillStyle = it.info ? P.tileInfo : it.active ? P.accent : P.tile;
      ctx.fill();
      if (it.info) { ctx.setLineDash([6, 6]); ctx.strokeStyle = P.tileInfoLine; ctx.stroke(); ctx.setLineDash([]); }
      ctx.fillStyle = it.info ? P.infoText : it.active ? P.accentFg : P.fg;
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
      ctx.fillStyle = P.badge;
      const by = ui.badgeTop ? F.y + 8 * u : F.y + F.h - fs * 2.4 - 8 * u; // badgeTop: clear of the pad's button drawer
      const bx = ui.badgeRight ? Math.max(F.x + 8 * u, F.x + F.w - 8 * u - w) : F.x + 8 * u; // badgeRight: clear of the pad's popup menu
      roundRect(ctx, bx, by, w, fs * 2.2, fs * 0.5); ctx.fill();
      ctx.fillStyle = P.fg; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
      ctx.fillText(txt, bx + fs * 0.7, by + fs * 1.1);
    }
    ctx.restore();
  }

  root.SBUI = { COMPRESS_MIN, COMMIT_BATCH, jsonBody, encodeRaster, decodeBlob, rasterFromCanvas, canvasFromRaster, SourceCache, fitRect, viewRects, clipTo, renderState, drawCheck,
    layoutMenu, hitMenu, drawMenu, drawOverlay, roundRect, fitText,
    THEMES, THEME_MODES: MODES, palette, setTheme, themeCss, applyThemeCss, onSystemTheme, get pal() { return P; } };
})(typeof self !== 'undefined' ? self : globalThis);
