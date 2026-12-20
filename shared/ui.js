/*
 * sboard browser-side helpers shared by the input pad and the display (output end):
 * raster codec, source cache, state rendering, point-and-flip menu layout/drawing, overlays.
 */
(function (root) {
  'use strict';
  const core = root.SBCore;

  /* ---------------- sboard colour themes (pad, display) ----------------
     sboard's own theme system, separate from wspc-web's desktop themes and editor schemes. A theme preset is four choices:
       accent     the main theme colour: active menu tiles, hot buttons, the open menu button, focus rings
       alter      the accent alteration effect: how the accent changes on raised / pressed / active surfaces (ALTERS)
       secondary  the background colour and the supporting theme colour: page, menu screen, panels, then buttons, idle
                  tiles, lines, toasts, badges and the session text as steps of it
       point      the emphasis colour: uncommitted changes, "FLIP to fetch", toast stripes, badge markers, preview labels
     THEME_ROLES lists the palette colours each of the three decides.
     Both palettes, light and dark, come from the same four choices (derive()); text colours are pushed until they stay
     readable, so any custom choice gives a usable palette. Presets are grouped by mood (MOODS). The built-in ones are
     fixed; custom presets live on the server (GET/POST/DELETE /api/themes) and are put in with setCustomThemes(). */
  const MOODS = [
    { id: 'warm', label: 'warm', ko: '따뜻함' },
    { id: 'cool', label: 'cool', ko: '시원함' },
    { id: 'creative', label: 'creative', ko: '창작과 열정' },
    { id: 'calm', label: 'calm focus', ko: '차분한 집중' },
    { id: 'clean', label: 'clean', ko: '정갈함' },
  ];
  const ALTERS = {
    flat: 'flat — the accent as it is',
    lift: 'lift — lit from above, lighter edges',
    deep: 'deep — shaded below, darker edges',
    glow: 'glow — a soft halo around active parts',
    shift: 'shift — a gradient from the accent toward the point colour',
    soft: 'soft — a quieter, slightly greyed accent',
  };
  const MODES = ['dark', 'light', 'system'];
  const preset = (label, mood, accent, alter, secondary, point) => ({ label, mood, accent, alter, secondary, point });
  const BUILTIN = {
    // warm
    ember: preset('ember', 'warm', '#e0621c', 'lift', '#8f6248', '#fcd34d'),
    amber: preset('amber', 'warm', '#d98a06', 'glow', '#8c6f4a', '#e5484d'),
    terracotta: preset('terracotta', 'warm', '#c2553a', 'soft', '#86705a', '#2f9e8f'),
    // cool
    sboard: preset('sboard', 'cool', '#3d6df2', 'lift', '#5b6b8c', '#ffb84d'),
    ocean: preset('ocean', 'cool', '#1f9fd6', 'glow', '#2f6f8f', '#ff9e5e'),
    glacier: preset('glacier', 'cool', '#14b8a6', 'flat', '#4f8aa3', '#f472b6'),
    nord: preset('nord', 'cool', '#5e81ac', 'soft', '#5f6f8a', '#ebcb8b'),
    // creative and passionate
    dusk: preset('dusk', 'creative', '#7c5cf0', 'glow', '#6a5a9c', '#fbbf6a'),
    neon: preset('neon', 'creative', '#e0368a', 'shift', '#5a4a96', '#22d3ee'),
    studio: preset('studio', 'creative', '#f05a28', 'shift', '#3c6478', '#ffd23f'),
    // calm focus
    forest: preset('forest', 'calm', '#4f9a2e', 'soft', '#5d7552', '#f6c26b'),
    solarized: preset('solarized', 'calm', '#268bd2', 'flat', '#2a6f7a', '#b58900'),
    sage: preset('sage', 'calm', '#5f8f6e', 'soft', '#6c7a6a', '#d9a35b'),
    // clean
    paper: preset('paper', 'clean', '#2f55c9', 'flat', '#8a8a8a', '#d23c3c'),
    graphite: preset('graphite', 'clean', '#4b5563', 'deep', '#6b7280', '#2563eb'),
    mono: preset('mono', 'clean', '#808080', 'flat', '#808080', '#a0a0a0'),
  };
  /** presets of other hosts — kept out of THEMES, so the pad's mood menus never offer them: ccws-web's sketchboard
      (brass accent, oak secondary, crimson point; one preset, shown light or dark) */
  const HOST_THEMES = { ccws: preset('ccws', 'warm', '#b07a2c', 'deep', '#7a5a38', '#a8322a') };
  /** every preset by key: the built-in ones, then the custom ones (custom: true) */
  const THEMES = {};
  for (const k of Object.keys(BUILTIN)) THEMES[k] = Object.assign({ builtin: true }, BUILTIN[k]);

  const HEX = /^#[0-9a-f]{6}$/;
  const THEME_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
  const rgbOf = h => { const n = parseInt(h.slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; };
  const mix = (a, b, t) => '#' + rgbOf(a).map((c, k) => Math.round(c + (rgbOf(b)[k] - c) * t).toString(16).padStart(2, '0')).join('');
  const rgba = (h, a) => `rgba(${rgbOf(h).join(',')},${a})`;
  const lumOf = h => {
    const c = rgbOf(h).map(v => v / 255).map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  const ratio = (a, b) => { const x = lumOf(a), y = lumOf(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  /** c moved toward white (dark backgrounds) or black (light ones) until it has contrast r against every colour of bgs */
  function fit(c, bgs, r) {
    bgs = [].concat(bgs);
    const ok = x => bgs.every(b => ratio(x, b) >= r);
    if (ok(c)) return c;
    const toward = lumOf(bgs[0]) > 0.18 ? '#000000' : '#ffffff';
    for (let t = 0.05; t < 1; t += 0.05) { const x = mix(c, toward, t); if (ok(x)) return x; }
    return toward;
  }
  const hexOf = v => {
    const s = String(v == null ? '' : v).trim().toLowerCase().replace(/^#?/, '#');
    const x = /^#[0-9a-f]{3}$/.test(s) ? '#' + s.slice(1).split('').map(d => d + d).join('') : s;
    return HEX.test(x) ? x : null;
  };
  /** A theme definition checked and cleaned ({ label, mood, accent, alter, secondary, point }); throws on a bad one. */
  function normTheme(d) {
    if (!d || typeof d !== 'object') throw new Error('a theme preset is an object');
    const label = String(d.label == null ? '' : d.label).replace(/\s+/g, ' ').trim();
    if (!label || label.length > 24) throw new Error('theme label: 1 to 24 characters');
    if (!MOODS.some(m => m.id === d.mood)) throw new Error('theme mood: one of ' + MOODS.map(m => m.id).join(', '));
    const alter = d.alter == null ? 'flat' : d.alter;
    if (!ALTERS[alter]) throw new Error('theme alter: one of ' + Object.keys(ALTERS).join(', '));
    const out = { label, mood: d.mood, alter };
    for (const k of ['accent', 'secondary', 'point']) {
      out[k] = hexOf(d[k]);
      if (!out[k]) throw new Error(`theme ${k}: a colour like #3d6df2`);
    }
    return { label: out.label, mood: out.mood, accent: out.accent, alter: out.alter, secondary: out.secondary, point: out.point };
  }
  /** Replace the custom presets (the server's list: [{ id, label, mood, accent, alter, secondary, point }]); bad ones are skipped. */
  function setCustomThemes(list) {
    for (const k of Object.keys(THEMES)) if (!THEMES[k].builtin) delete THEMES[k];
    for (const d of list || []) {
      if (!d || !THEME_ID.test(d.id || '') || BUILTIN[d.id]) continue;
      try { THEMES[d.id] = Object.assign(normTheme(d), { custom: true, creator: d.creator || null }); } catch (e) { /* skip */ }
    }
    return THEMES;
  }
  /** The moods with the keys of their presets (built-in first, then custom, each in insertion order). */
  function themeGroups() { return MOODS.map(m => Object.assign({}, m, { themes: Object.keys(THEMES).filter(k => THEMES[k].mood === m.id) })); }

  /** Which palette colours each of the three colours of a preset decides (the alteration effect shapes the accent ones). */
  const THEME_ROLES = {
    // main theme colour: whatever is "on" or "go" — active menu tiles, hot buttons (commit, FLIP), the menu button when
    // open, the text field's ring
    accent: ['accent', 'accent2', 'accentFg', 'hiLine', 'hiMute', 'glow', 'on', 'onLine', 'ring'],
    // background and supporting colour: the page, menu screen, panels and drawer are this colour (darkened / lightened for
    // the mode); buttons, idle menu tiles, lines, toasts, badges and the session text are lighter / darker steps of it;
    // the text is a near-white / near-black tinted with it
    secondary: ['bg', 'surface', 'panel', 'menuBg', 'btn', 'btnLine', 'btnLine2', 'btnDown', 'line', 'tile', 'tileInfo', 'tileInfoLine',
      'margin', 'toast', 'badge', 'sess', 'fg', 'mute', 'infoText', 'paper', 'trail', 'shadow'],
    // emphasis: things that ask for attention — uncommitted changes, "FLIP to fetch", the toast's stripe, the pad's info
    // badge marker, the display's history-preview label
    point: ['point', 'warn', 'pointOnPaper', 'pointSoft'],
  };
  /** c darkened (dark mode) or lightened (light mode) to the luminance target, keeping its hue; a c already past it stays */
  function toLum(c, target, dark) {
    if (dark ? lumOf(c) <= target : lumOf(c) >= target) return c;
    const to = dark ? '#000000' : '#ffffff';
    let lo = 0, hi = 1;
    for (let i = 0; i < 18; i++) { const m = (lo + hi) / 2; if (dark ? lumOf(mix(c, to, m)) > target : lumOf(mix(c, to, m)) < target) lo = m; else hi = m; }
    return mix(c, to, hi);
  }
  /** The base and derived colours of a theme in one mode (THEME_ROLES says which input decides which). */
  function derive(t, dark) {
    const S = t.secondary, Q = t.point, W = '#ffffff', K = '#000000';
    // secondary: the background colour, in steps — menu screen < page < line < button (dark), the other way round (light)
    const step = dark ? { surface: 0.009, bg: 0.016, line: 0.032, btn: 0.05, btnLine: 0.085 } : { surface: 0.9, bg: 0.78, line: 0.6, btn: 0.66, btnLine: 0.5 };
    const at = k => toLum(S, step[k], dark);
    const bg = at('bg'), surface = at('surface'), btn = at('btn'), line = at('line');
    const fg = fit(mix(dark ? '#f1f3f7' : '#14171e', S, dark ? 0.06 : 0.2), [bg, surface, btn], 7);
    const mute = fit(mix(fg, S, 0.45), [surface, bg, btn], 3.2);
    const accent = fit(t.alter === 'soft' ? mix(t.accent, mix(btn, '#808080', 0.5), 0.22) : t.accent, [surface, bg], 3);
    // the accent alteration effect: second gradient stop (accent2), edges, the "on" fill, the halo
    let accent2 = accent, hiLine, on, onLine, glow = '';
    switch (t.alter) {
      case 'lift': accent2 = mix(accent, W, 0.2); hiLine = mix(accent, W, 0.4); on = mix(btn, accent2, 0.32); onLine = mix(btn, accent2, 0.65); break;
      case 'deep': accent2 = mix(accent, K, 0.25); hiLine = mix(accent, K, 0.35); on = mix(btn, accent, 0.36); onLine = mix(btn, accent2, 0.7); break;
      case 'glow': hiLine = mix(accent, W, 0.3); on = mix(btn, accent, 0.3); onLine = mix(btn, accent, 0.75); glow = rgba(accent, dark ? 0.6 : 0.45); break;
      case 'shift': accent2 = fit(mix(accent, Q, 0.7), surface, 2); hiLine = mix(accent, Q, 0.5); on = mix(btn, accent, 0.3); onLine = mix(btn, accent2, 0.65); break;
      case 'soft': hiLine = mix(accent, btn, 0.3); on = mix(btn, accent, 0.18); onLine = mix(btn, accent, 0.4); break;
      default: hiLine = accent; on = mix(btn, accent, 0.3); onLine = mix(btn, accent, 0.6);
    }
    const onAccent = c => Math.min(ratio(c, accent), ratio(c, accent2)), fgOn = onAccent(W) >= 3 || (ratio(W, accent) >= 3 && onAccent(W) >= onAccent('#111111')) ? W : '#111111'; // white text unless it is unreadable
    for (let k = 1; k <= 10 && ratio(fgOn, accent2) < 3; k++) accent2 = mix(accent2, accent, k / 10); // keep the label readable on both stops
    const paper = mix('#f5f3ee', S, 0.03), trail = fit(mix('#262a31', S, 0.2), paper, 7);
    const panel = dark ? mix(surface, bg, 0.5) : mix(surface, bg, 0.3), toast = dark ? toLum(S, 0.07, true) : toLum(S, 0.86, false);
    // point: emphasis, readable on the panels, on the toast and on the paper
    const point = fit(Q, [surface, bg, panel, toast], 3);
    return {
      bg, surface, btn, fg, mute, line, accent, accent2, accentFg: fgOn, glow, ring: hiLine,
      sess: fit(mix(S, fg, 0.15), [surface, bg], 4.5), warn: point, point, pointOnPaper: fit(Q, paper, 3), pointSoft: rgba(Q, 0.18), paper, trail,
      btnLine: at('btnLine'), btnLine2: mix(at('btnLine'), fg, 0.12), btnDown: t.alter === 'deep' ? mix(btn, K, 0.15) : mix(btn, fg, 0.08),
      on, onLine, hiLine, hiMute: mix(fgOn, accent, 0.15),
      panel: panel + 'ee', toast: toast + 'ee', menuBg: panel,
      margin: rgba(line, 0.6), tile: rgba(btn, 0.92), tileInfo: rgba(line, 0.35), tileInfoLine: rgba(mute, 0.6), infoText: mix(fg, mute, 0.4),
      badge: rgba(toast, 0.88), shadow: dark ? rgba(toLum(S, 0.002, true), 0.6) : rgba(toLum(S, 0.08, true), 0.22),
    };
  }
  /** 'system' follows the browser / OS colour scheme */
  function systemDark() { try { return !root.matchMedia || !root.matchMedia('(prefers-color-scheme: light)').matches; } catch (e) { return true; } }
  /** The full palette of a preset (its key, or a definition object for a preview) in a mode (dark | light | system). */
  function palette(name, mode) {
    let key, t;
    if (name && typeof name === 'object') { t = normTheme(name); key = name.key || 'preview'; } else { key = THEMES[name] || HOST_THEMES[name] ? name : 'sboard'; t = THEMES[key] || HOST_THEMES[key]; }
    const dark = mode === 'light' ? false : mode === 'system' ? systemDark() : true;
    return Object.assign({ name: key, label: t.label, mood: t.mood, alter: t.alter, mode: MODES.includes(mode) ? mode : 'dark', dark }, derive(t, dark));
  }
  /* ---------------- sboard themes in the wspc-web text editor (opt-in) ----------------
     The editor keeps its own schemes by default; an sboard preset can be picked there instead. Same roles as on the pad:
       secondary  the editor background (the menu-screen step), the gutter (the page step), quiet tokens (comment, meta,
                  punctuation, operator)
       accent     structure tokens (keyword, function, heading, tag, type, builtin, link) as hue steps of the accent,
                  the caret and the selection
       point      literal / emphasis tokens (number, constant, string, attr, emphasis, variable) as hue steps of the point
     Token colours are pushed until they read on the background (4.5:1; quiet ones 3:1). */
  const hslOf = h => {
    const [r, g, b] = rgbOf(h).map(v => v / 255), mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
    if (!d) return [0, 0, l];
    const s = d / (1 - Math.abs(2 * l - 1)), hh = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [(hh * 60 + 360) % 360, s, l];
  };
  const hexOfHsl = (h, s, l) => {
    const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = l - c / 2;
    const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
    return '#' + [r, g, b].map(v => Math.round((v + m) * 255).toString(16).padStart(2, '0')).join('');
  };
  /** c with its hue turned by deg (greys stay grey) */
  const turn = (c, deg) => { const [h, s, l] = hslOf(c); return hexOfHsl((h + deg + 360) % 360, s, l); };
  const ED_TOKENS = {
    accent: { keyword: 0, function: 35, heading: 0, tag: -25, type: -55, builtin: 70, link: 100 },
    point: { number: 0, constant: 25, string: -80, attr: 45, emphasis: -30, variable: 60 },
  };
  /** Editor colours of an sboard preset (key or definition) in a mode: { bg, fg, gutBg, gutFg, sel, caret, cur, <token>… } */
  function editorScheme(name, dark) {
    const p = palette(name, dark ? 'dark' : 'light'), t = name && typeof name === 'object' ? normTheme(name) : (THEMES[name] || THEMES.sboard);
    const bg = p.surface, read = (c, r) => fit(c, bg, r || 4.5);
    const o = { bg, fg: read(p.fg, 7), gutBg: p.bg, gutFg: fit(p.mute, [p.bg, bg], 3), sel: rgba(p.accent, dark ? 0.32 : 0.24), caret: read(p.accent, 3),
      cur: rgba(p.btn, dark ? 0.35 : 0.3) };
    for (const [role, map] of Object.entries(ED_TOKENS)) {
      const src = role === 'accent' ? p.accent : t.point;
      for (const k of Object.keys(map)) o[k] = read(turn(src, map[k]));
    }
    o.comment = fit(mix(p.mute, t.secondary, 0.25), bg, 3); o.meta = fit(mix(p.mute, t.secondary, 0.4), bg, 3);
    o.punctuation = fit(mix(p.fg, p.mute, 0.5), bg, 3); o.operator = read(mix(p.fg, p.accent, 0.3));
    return o;
  }
  let P = palette('sboard', 'dark');
  /** Switch the colour theme used by drawMenu / drawOverlay; returns the palette. */
  function setTheme(name, mode) { P = palette(name, mode); return P; }
  /** CSS custom properties of a palette (the pad / display stylesheets use these names). */
  function themeCss(p) {
    const grad = p.accent2 === p.accent ? p.accent
      : p.alter === 'shift' ? `linear-gradient(135deg, ${p.accent}, ${p.accent2})`
        : p.alter === 'lift' ? `linear-gradient(180deg, ${p.accent2}, ${p.accent})` : `linear-gradient(180deg, ${p.accent}, ${p.accent2})`;
    return { '--bg': p.bg, '--surface': p.surface, '--btn': p.btn, '--btn-hi': p.accent, '--btn-hi-bg': grad, '--btn-hi-fg': p.accentFg, '--fg': p.fg, '--mute': p.mute,
      '--line': p.line, '--btn-line': p.btnLine, '--btn-line2': p.btnLine2, '--btn-down': p.btnDown, '--on': p.on, '--on-line': p.onLine,
      '--hi-line': p.hiLine, '--hi-mute': p.hiMute, '--hi-glow': p.glow ? `0 0 14px ${p.glow}` : 'none', '--ring': p.ring, '--sess': p.sess, '--warn': p.warn,
      '--point': p.point, '--point-soft': p.pointSoft, '--panel': p.panel, '--toast': p.toast, '--shadow': p.shadow };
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
  /* ---------------- auto viewport ----------------
     Dynamic presets for the viewport: every length is a power-of-two fraction (1/K) of the canvas or of the viewport, so
     a viewport is made, moved and resized with a few taps. The anchor (top / bottom + left / right) is the corner a new
     viewport sits in on the canvas, and the corner of the viewport that stays put while it is resized. */
  const AUTO_VP = Object.freeze({ SCALES: Object.freeze([1, 2, 4, 8, 16, 32, 64]), OVERLAPS: Object.freeze([2, 4, 8]),
    ANCHORS: Object.freeze(['top-left', 'top-right', 'bottom-left', 'bottom-right']) });
  const vpSide = a => ({ right: /right$/.test(a || ''), bottom: /^bottom/.test(a || '') });
  /** a viewport { x, y, w, h } in whole canvas px, at least 1 px, inside the canvas */
  function vpFit(v, size) {
    const w = Math.max(1, Math.min(size.w, Math.round(v.w))), h = Math.max(1, Math.min(size.h, Math.round(v.h)));
    return { x: Math.max(0, Math.min(Math.round(v.x), size.w - w)), y: Math.max(0, Math.min(Math.round(v.y), size.h - h)), w, h };
  }
  /** create: 1/kx of the canvas width by 1/ky of its height, in the anchor's corner of the canvas */
  function vpCreate(size, kx, ky, anchor) {
    const a = vpSide(anchor), w = Math.max(1, Math.round(size.w / kx)), h = Math.max(1, Math.round(size.h / ky));
    return vpFit({ x: a.right ? size.w - w : 0, y: a.bottom ? size.h - h : 0, w, h }, size);
  }
  /** a new size for a viewport, its anchor corner kept where it is */
  function vpResizeTo(v, w, h, anchor, size) {
    const a = vpSide(anchor), cx = a.right ? v.x + v.w : v.x, cy = a.bottom ? v.y + v.h : v.y;
    w = Math.max(1, Math.min(size.w, Math.round(w))); h = Math.max(1, Math.min(size.h, Math.round(h)));
    return vpFit({ x: a.right ? cx - w : cx, y: a.bottom ? cy - h : cy, w, h }, size);
  }
  /** resize: 1/kx × 1/ky of the canvas size */
  const vpResize = (v, size, kx, ky, anchor) => vpResizeTo(v, size.w / kx, size.h / ky, anchor, size);
  /** modify geometry: 1/kx × 1/ky of the viewport's own size */
  const vpScale = (v, size, kx, ky, anchor) => vpResizeTo(v, v.w / kx, v.h / ky, anchor, size);
  /** scroll one step left, right, up or down: the new area overlaps the previous one by 1/k of its length (it stops at
   *  the canvas edge) */
  function vpScroll(v, size, dir, k) {
    const f = 1 - 1 / k, dx = dir === 'left' ? -v.w * f : dir === 'right' ? v.w * f : 0, dy = dir === 'up' ? -v.h * f : dir === 'down' ? v.h * f : 0;
    return vpFit({ x: v.x + dx, y: v.y + dy, w: v.w, h: v.h }, size);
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
  /* mosaic: a square menu is laid out as a geometric composition (the user's reference drawing, 2026-12-20): a square cut by
     straight lines into irregular cells — a band along the top and the bottom with a small square in the top-right and the
     bottom-left corner, a thin sliver down each side, a long diagonal from lower left to upper right with a small filled
     wedge at each of its ends, and two slanted lines that split the middle. It is point-symmetric (turned 180° it is the
     same). Coordinates are in the unit square; a tile is the composition scaled into a box (stretched to fill it). */
  const MOSAIC_CELLS = [ // the cells that hold menu items, in reading order
    [[0, 0], [0.43, 0], [0.35, 0.18], [0.0417, 0.18]],           // top band, left
    [[0.43, 0], [0.81, 0], [0.81, 0.18], [0.35, 0.18]],          // top band, middle
    [[0.81, 0], [1, 0], [1, 0.18], [0.81, 0.18]],                // top-right square
    [[0.0417, 0.18], [0.35, 0.18], [0.24, 0.63], [0.146, 0.63]], // left wedge
    [[0.35, 0.18], [0.81, 0.18], [0.374, 0.63], [0.24, 0.63]],   // upper diagonal cell
    [[0.65, 0.82], [0.19, 0.82], [0.626, 0.37], [0.76, 0.37]],   // lower diagonal cell
    [[0.9583, 0.82], [0.65, 0.82], [0.76, 0.37], [0.854, 0.37]], // right wedge
    [[0, 0.82], [0.19, 0.82], [0.19, 1], [0, 1]],                // bottom-left square
    [[0.57, 1], [0.19, 1], [0.19, 0.82], [0.65, 0.82]],          // bottom band, middle
    [[1, 1], [0.57, 1], [0.65, 0.82], [0.9583, 0.82]],           // bottom band, right
  ];
  const MOSAIC_SLIVERS = [[[0, 0], [0.19, 0.82], [0, 0.82]], [[0.81, 0.18], [1, 0.18], [1, 1]]]; // too thin for a label: always empty
  const MOSAIC_WEDGES = [[[0.146, 0.63], [0.374, 0.63], [0.19, 0.82]], [[0.81, 0.18], [0.626, 0.37], [0.854, 0.37]]]; // filled with the ink
  const MOSAIC_N = MOSAIC_CELLS.length;
  /** reading order of a mirrored tile: the bands right to left (as they now read left to right); in the middle the two
      upper cells (diagonal cell, then the wedge now on the right), then the two lower ones (the wedge now on the left, then
      the diagonal cell) */
  const MOSAIC_READ_MIRRORED = [2, 1, 0, 4, 3, 6, 5, 9, 8, 7];
  const area = poly => Math.abs(poly.reduce((a, p, i) => { const q = poly[(i + 1) % poly.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;
  /** the order a tile with fewer items fills its cells in: largest first (the two diagonal cells, the two side wedges,
      the bands, the corner squares last) — area ratios do not change when a tile is stretched */
  const MOSAIC_RANK = MOSAIC_CELLS.map((p, k) => k).sort((a, b) => area(MOSAIC_CELLS[b]) - area(MOSAIC_CELLS[a]) || a - b);
  /** [left, right] of a convex polygon's horizontal chord at height y */
  function chord(poly, y) {
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < poly.length; i++) {
      const [x1, y1] = poly[i], [x2, y2] = poly[(i + 1) % poly.length];
      if (y < Math.min(y1, y2) || y > Math.max(y1, y2)) continue;
      const x = y1 === y2 ? [x1, x2] : [x1 + (x2 - x1) * (y - y1) / (y2 - y1)];
      lo = Math.min(lo, ...x); hi = Math.max(hi, ...x);
    }
    return [lo, hi];
  }
  /** The label box of a convex cell: the roomiest upright rectangle inside it (tall narrow ones count less, labels run
      across), inset from the edges. For a convex polygon the chords between two heights all hold the overlap of theirs. */
  function labelBox(poly, inset) {
    const ys = poly.map(p => p[1]), y0 = Math.min(...ys), y1 = Math.max(...ys), N = 20;
    let best = null;
    for (let i = 0; i < N; i++) for (let j = i + 1; j <= N; j++) {
      const ya = y0 + (y1 - y0) * i / N, yb = y0 + (y1 - y0) * j / N, a = chord(poly, ya), b = chord(poly, yb);
      const l = Math.max(a[0], b[0]) + inset, w = Math.min(a[1], b[1]) - inset - l, h = yb - ya - 2 * inset;
      if (w <= 0 || h <= 0) continue;
      const score = w * h * Math.min(1, w / h / 0.7);
      if (!best || score > best.score) best = { x: l, y: ya + inset, w, h, score };
    }
    return best || { x: poly[0][0], y: poly[0][1], w: 0, h: 0, score: 0 };
  }
  function inPoly(poly, x, y) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i], [xj, yj] = poly[j];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  const bounds = poly => {
    const xs = poly.map(p => p[0]), ys = poly.map(p => p[1]), x = Math.min(...xs), y = Math.min(...ys);
    return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
  };
  const tileCache = new Map();
  /** One composition scaled into the box (x, y, w, h), mirrored left-right when asked (every other tile, for variety).
      Its cells come with their label boxes, the fill order (MOSAIC_RANK) and a reading rank (top to bottom, left to right). */
  function mosaicTile(x, y, w, h, mirror) {
    const key = [x, y, w, h].map(v => v.toFixed(2)).join() + (mirror ? 'm' : '');
    if (tileCache.has(key)) return tileCache.get(key);
    const map = ([u, v]) => [x + (mirror ? 1 - u : u) * w, y + v * h];
    const lw = Math.max(1.5, Math.min(w, h) * 0.009), inset = lw / 2 + Math.min(w, h) * 0.014;
    const cells = MOSAIC_CELLS.map((p, k) => {
      const poly = p.map(map), box = labelBox(poly, inset), b = bounds(poly);
      return { k, poly, box, b, read: mirror ? MOSAIC_READ_MIRRORED.indexOf(k) : k };
    });
    const bySize = MOSAIC_RANK.map(k => cells[k]);
    const t = { x, y, w, h, lw, mirror, cells, bySize, slivers: MOSAIC_SLIVERS.map(p => p.map(map)), wedges: MOSAIC_WEDGES.map(p => p.map(map)) };
    if (tileCache.size > 64) tileCache.clear();
    tileCache.set(key, t);
    return t;
  }
  const readOrder = (a, b) => a.read - b.read;
  /** Square menus as mosaic tiles: one tile, or two or three along the long side of a tall (or wide) area — one more than
      the area's shape asks for when the items would not fit otherwise, while a tile stays at least 0.55 times as long as it is
      wide. Up to MOSAIC_N items per tile; a tile with fewer uses its largest cells (the rest stay empty). Items that fit on
      one screen are spread evenly over the tiles; more than that pages a whole tile at a time (scroll counts tiles). */
  function layoutMosaic(menu, A) {
    const n = menu.items.length, vert = A.h >= A.w, along = vert ? A.h : A.w, across = vert ? A.w : A.h;
    let k = Math.max(1, Math.min(3, Math.round(along / Math.max(1, across))));
    while (k < 3 && n > k * MOSAIC_N && along / (k + 1) >= across * 0.55) k++;
    let groups = [], maxScroll = 0, scroll = 0;
    if (n <= k * MOSAIC_N) {
      const kv = Math.max(1, Math.min(k, n));
      for (let i = 0, from = 0; i < kv; i++) { const count = Math.floor(n / kv) + (i < n % kv ? 1 : 0); groups.push({ t: i, from, count }); from += count; }
    } else {
      const T = Math.ceil(n / MOSAIC_N);
      maxScroll = T - k;
      scroll = Math.max(0, Math.min(menu.scroll || 0, maxScroll));
      for (let i = 0; i < k; i++) { const t = scroll + i, from = t * MOSAIC_N; groups.push({ t, from, count: Math.min(MOSAIC_N, n - from) }); }
    }
    const kv = groups.length, size = Math.min(along / kv, across * 1.5); // a tile is at most 1.5 times as long as it is wide
    const off = vert ? 0 : (along - kv * size) / 2; // tall: from the top; wide: centred
    const cells = [], tiles = [];
    groups.forEach((g, i) => {
      const p = off + i * size;
      const tile = vert ? mosaicTile(A.x, A.y + p, A.w, size, g.t % 2 === 1) : mosaicTile(A.x + p, A.y, size, A.h, g.t % 2 === 1);
      const used = tile.bySize.slice(0, g.count).sort(readOrder);
      used.forEach((c, j) => cells.push(Object.assign({ index: g.from + j, poly: c.poly, box: c.box }, c.b)));
      tiles.push({ tile, empty: tile.cells.filter(c => !used.includes(c)).map(c => c.poly) });
    });
    return { cells, tiles, scroll, maxScroll };
  }
  /**
   * menu: { title, layout:'square'|'wide', items:[{label, info, active}], scroll, root?, grid? }
   *   square -> mosaic tiles (above); a cell is { index, poly, box, x, y, w, h } (box = label box, x..h = bounds of poly).
   *   square with grid: true (the 6-key keyboard, whose keys keep their places) -> grid of slits;
   *   wide -> one slit per row. root = the top-level menu (no "back").
   * A slit is a parallelogram whose top and bottom edges are horizontal and whose sides lean right.
   * A slit cell is { x, y, w, h, sl }: bottom-left (x, y+h), top-left (x+sl, y); its width along each horizontal is w.
   * Cells of one row tessellate (the next one starts at x+w), so a row of n cells spans n*w + sl.
   */
  function layoutMenu(menu, rect) {
    const mh = rect.h * MARGIN;
    const top = { x: rect.x, y: rect.y, w: rect.w, h: mh };
    const bottom = { x: rect.x, y: rect.y + rect.h - mh, w: rect.w, h: mh };
    const A = { x: rect.x + rect.w * 0.02, y: rect.y + mh, w: rect.w * 0.96, h: rect.h - 2 * mh };
    const n = menu.items.length;
    if (menu.layout !== 'wide' && !menu.grid) return Object.assign({ top, bottom, mosaic: true }, layoutMosaic(menu, A));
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
      if (c.poly) { if (inPoly(c.poly, x, y)) return { type: 'item', index: c.index }; continue; }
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
    // mosaic: the composition's empty cells and side slivers (dim), and its two wedges in the ink
    const ink = rgba(P.fg, 0.88), poly = pl => { ctx.beginPath(); ctx.moveTo(pl[0][0], pl[0][1]); for (const p of pl.slice(1)) ctx.lineTo(p[0], p[1]); ctx.closePath(); };
    for (const { tile, empty } of lay.tiles || []) {
      ctx.fillStyle = rgba(P.btn, 0.35);
      for (const pl of empty.concat(tile.slivers)) { poly(pl); ctx.fill(); }
      ctx.fillStyle = ink;
      for (const pl of tile.wedges) { poly(pl); ctx.fill(); }
    }
    for (const c of lay.cells) {
      const it = menu.items[c.index];
      let x, y, w, h; // label box
      if (c.poly) { poly(c.poly); ({ x, y, w, h } = c.box); } // mosaic cell: drawn whole, the ink lines go over its edges
      else {
        // the slit, inset for the gap between neighbours (same lean, so the gaps stay even)
        const pad = Math.min(c.w, c.h) * 0.05, t0 = pad / c.h, t1 = 1 - t0;
        const lx = t => c.x + c.sl * (1 - t) + pad;
        ctx.beginPath();
        ctx.moveTo(lx(t0), c.y + pad); ctx.lineTo(lx(t0) + c.w - 2 * pad, c.y + pad);
        ctx.lineTo(lx(t1) + c.w - 2 * pad, c.y + c.h - pad); ctx.lineTo(lx(t1), c.y + c.h - pad);
        ctx.closePath();
        x = c.x + c.sl / 2 + pad; y = c.y + pad; w = c.w - 2 * pad; h = c.h - 2 * pad; // label box (slit centre line)
      }
      if (it.active && !it.info) { // the accent with its alteration effect: gradient (lift / deep / shift), halo (glow)
        if (P.accent2 !== P.accent) {
          const gr = P.alter === 'shift' ? ctx.createLinearGradient(c.x, c.y, c.x + c.w, c.y + c.h) : ctx.createLinearGradient(0, c.y, 0, c.y + c.h);
          gr.addColorStop(0, P.alter === 'lift' ? P.accent2 : P.accent); gr.addColorStop(1, P.alter === 'lift' ? P.accent : P.accent2);
          ctx.fillStyle = gr;
        } else ctx.fillStyle = P.accent;
        if (P.glow) { ctx.shadowColor = P.glow; ctx.shadowBlur = Math.min(c.w, c.h) * 0.12; }
        ctx.fill(); ctx.shadowBlur = 0; ctx.shadowColor = 'transparent';
        if (P.hiLine !== P.accent) { ctx.strokeStyle = P.hiLine; ctx.lineWidth = Math.max(1, Math.min(c.w, c.h) * 0.015); ctx.stroke(); }
      } else { ctx.fillStyle = it.info ? P.tileInfo : P.tile; ctx.fill(); }
      if (it.swatch) { // a colour chip under the label (theme editor)
        const sw = Math.min(w, h) * 0.22;
        ctx.fillStyle = it.swatch; roundRect(ctx, x + w / 2 - sw, y + h - sw * 0.9, sw * 2, sw * 0.6, sw * 0.2); ctx.fill();
        ctx.strokeStyle = P.btnLine2; ctx.lineWidth = 1; ctx.stroke();
      }
      if (it.info) {
        if (c.poly) roundRect(ctx, x, y, w, h, Math.min(w, h) * 0.12); // the cell's own edges are under the ink lines
        ctx.setLineDash([6, 6]); ctx.strokeStyle = P.tileInfoLine; ctx.stroke(); ctx.setLineDash([]);
      }
      ctx.fillStyle = it.info ? P.infoText : it.active ? P.accentFg : P.fg;
      const lines = String(it.label).split('\n');
      const base = menu.layout === 'wide' ? h * 0.38 : Math.min(w, h) * (lines[0].length <= 2 ? 0.42 : 0.2);
      const lh = Math.min(base, h / (lines.length + 0.6));
      lines.forEach((ln, k) => {
        const sz = fitText(ctx, ln, w * 0.9, k ? lh * 0.75 : lh, k ? 500 : 650);
        ctx.fillText(ln, x + w / 2, y + h / 2 + (k - (lines.length - 1) / 2) * sz * 1.25);
      });
    }
    // mosaic: the lines of the composition over the cells, and its frame
    for (const { tile } of lay.tiles || []) {
      ctx.strokeStyle = ink; ctx.lineJoin = 'miter'; ctx.lineWidth = tile.lw;
      for (const pl of tile.cells.map(c => c.poly).concat(tile.slivers)) { poly(pl); ctx.stroke(); }
      ctx.lineWidth = tile.lw * 1.4; ctx.strokeRect(tile.x, tile.y, tile.w, tile.h);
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
    // virtual segments (the pad's, never committed): a thin violet dotted outline
    if (state && ui.virtual) for (const id of ui.virtual) {
      const g = state.segs[id]; if (!g) continue;
      ctx.strokeStyle = 'rgba(155,48,255,0.7)'; ctx.lineWidth = u; ctx.setLineDash([2 * u, 3 * u]);
      ctx.strokeRect(X(g.x) - u / 2, Y(g.y) - u / 2, g.w * rect.s + u, g.h * rect.s + u);
    }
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
      ctx.fillStyle = P.point; roundRect(ctx, bx + fs * 0.25, by + fs * 0.5, fs * 0.22, fs * 1.2, fs * 0.11); ctx.fill(); // emphasis marker (point colour)
      ctx.fillStyle = P.fg; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
      ctx.fillText(txt, bx + fs * 0.7, by + fs * 1.1);
    }
    ctx.restore();
  }

  root.SBUI = { COMPRESS_MIN, COMMIT_BATCH, jsonBody, encodeRaster, decodeBlob, rasterFromCanvas, canvasFromRaster, SourceCache, fitRect, viewRects, clipTo, renderState, drawCheck,
    AUTO_VP, vpFit, vpCreate, vpResize, vpScale, vpScroll,
    layoutMenu, hitMenu, drawMenu, drawOverlay, roundRect, fitText,
    THEMES, HOST_THEMES, MOODS, ALTERS, THEME_ROLES, THEME_MODES: MODES, editorScheme, normTheme, setCustomThemes, themeGroups, contrast: ratio,
    palette, setTheme, themeCss, applyThemeCss, onSystemTheme, get pal() { return P; } };
})(typeof self !== 'undefined' ? self : globalThis);
