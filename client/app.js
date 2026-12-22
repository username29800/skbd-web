/* sboard input end — point-and-flip pad. Runs from a single HTML file (see build.js). */
(function () {
  'use strict';
  const core = self.SBCore, PM = self.SBPreMerge, VS = self.SBVirtual, UI = self.SBUI, Calc = self.SBCalc, Shapes = self.SBShapes, X = self.SBExchange;
  const pad = document.getElementById('pad'), ctx = pad.getContext('2d');
  const infoEl = document.getElementById('info'), revEl = document.getElementById('rev'), toastEl = document.getElementById('toast');
  const drawerBtn = document.getElementById('b-drawer'); // opens / closes the commit · clear · FLIP drawer
  const menuBtn = document.getElementById('b-menu'); // folds the menu (popup modes; side panel on mobile layouts, see index.src.html)
  const POPUP_MODES = ['integrated', 'synced']; // these show the menu as a foldable popup over the stage
  const mscr = document.getElementById('mscr'), mctx = mscr.getContext('2d'); // side panel: the menu (square / wide entries, see UI.layoutMenu), always on

  /* ---------------- config ---------------- */
  // instance: the last part of the URL (/mango4821); none = the root instance, the only one whose flips reach the display
  const INST = (/^\/([a-z]+\d{4})\/?$/.exec(location.pathname) || [])[1] || null;
  const isRoot = !INST;
  const instKey = k => INST ? `${k}@${INST}` : k; // pad state and settings are kept per instance
  const QS = new URLSearchParams(location.search);
  const CFG_KEY = instKey('sboard.cfg'), STASH_KEY = instKey('sboard.stash'), WITMED_KEY = instKey('sboard.witmed'), VOBJ_KEY = instKey('sboard.vobjs');
  /* client data storage model (client/store.js): the settings (cfg), the temp buffer (stash), witmed's files and
     snippets (witmed) and the virtual segObjs' records (vobjs) live in the browser's data (cache-oriented) or in an
     .sbml file whose location the browser keeps (file-oriented); per instance */
  const STORE = self.SBStore.create({ prefix: INST || '', instance: INST || '', keys: { cfg: CFG_KEY, stash: STASH_KEY, witmed: WITMED_KEY, vobjs: VOBJ_KEY },
    onLoad: items => storeLoaded(items), onState: () => schedule() });
  const DEFAULT_CFG = {
    server: location.protocol.startsWith('http') ? location.origin : 'http://localhost:8080',
    mode: 'integrated', syncSec: 15, color: '#111111',
    brush: { outer: 3, inner: 0 }, erase: { outer: 14, inner: 0 }, modify: { erase: 8, draw: 3 },
    lineR: 2, textSize: 36, autoClearLines: true, inkTarget: 'auto', lastCanvas: null, drawer: true, menuOpen: true,
    dynamics: true, defaultSeg: true, smallSeg: 64, // segment dynamics: on; default segment auto-selected; "small" = longest side <= smallSeg px
    shape: { kind: 'circle', angle: 60, unit: 'deg' }, // shape tool: current shape; angle (and its unit) for the angle tool
    theme: 'sboard', themeMode: 'dark', // colour theme (shared/ui.js THEMES) and its mode: dark | light | system (follows the OS)
    autoVp: { kx: 2, ky: 2, k: 4, anchor: 'top-left' }, // auto viewport: 1/kx × 1/ky, scroll overlap 1/k, anchor corner
  };
  function lsGet(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }
  function lsSet(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } }
  const cfg = Object.assign({}, DEFAULT_CFG, STORE.get('cfg') || {});
  cfg.shape = Object.assign({}, DEFAULT_CFG.shape, cfg.shape);
  const LEGACY_MODES = { separated: 'local-cached', blind: 'dedicated', async: 'synced' }; // earlier names
  if (LEGACY_MODES[cfg.mode]) cfg.mode = LEGACY_MODES[cfg.mode];
  const saveCfg = () => STORE.set('cfg', cfg);
  document.body.classList.toggle('drawer-closed', !cfg.drawer); // before the first paint: no slide-out animation on load
  document.body.classList.toggle('menu-closed', !cfg.menuOpen);
  document.body.classList.toggle('menu-popup', POPUP_MODES.includes(cfg.mode));
  /** Colour theme: CSS variables for the page, the palette for the canvas-drawn menu, overlays and pad surround.
      cfg.theme is a preset key (shared/ui.js THEMES: built-in, or a custom preset of the server, cached in THEMES_KEY);
      while a new preset is being made (themeDraft) the draft is shown instead, as a live preview. */
  const THEMES_KEY = 'sboard.themes';
  let themeDraft = null;
  UI.setCustomThemes(lsGet(THEMES_KEY) || []);
  /** the data file was read (file-oriented): its settings take over, and its temp buffer comes back on this canvas */
  function storeLoaded(items) {
    if (items.cfg) {
      for (const k of Object.keys(cfg)) delete cfg[k];
      Object.assign(cfg, DEFAULT_CFG, items.cfg); cfg.shape = Object.assign({}, DEFAULT_CFG.shape, cfg.shape);
      if (LEGACY_MODES[cfg.mode]) cfg.mode = LEGACY_MODES[cfg.mode];
      document.body.classList.toggle('drawer-closed', !cfg.drawer); document.body.classList.toggle('menu-closed', !cfg.menuOpen);
      document.body.classList.toggle('menu-popup', POPUP_MODES.includes(cfg.mode));
      applyTheme(); applyModeLayout();
    }
    if (items.vobjs && S.canvasId) S.vobjs = Object.assign(vobjsFor(S.canvasId), S.vobjs);
    if (items.stash && S.model && S.canvasId && !hasWork()) enqueue(async () => restoreStash());
    toast(_t('client data read from {0}', STORE.info().file)); schedule();
  }
  function applyTheme() { UI.applyThemeCss(UI.setTheme(themeDraft ? Object.assign({ key: 'preview' }, themeDraft, { label: themeDraft.label || _t('new preset') }) : cfg.theme, cfg.themeMode)); } // menu taps redraw by themselves
  applyTheme(); // before the first paint
  /** the server's custom presets (GET /api/themes), kept for the next start */
  async function loadThemes() {
    try { const r = await api('GET', '/api/themes'); UI.setCustomThemes(r.presets); lsSet(THEMES_KEY, r.presets); } catch (e) { /* offline: the cached ones */ }
    applyTheme(); schedule();
  }
  UI.onSystemTheme(() => { if (cfg.themeMode === 'system') { applyTheme(); schedule(); } });

  /* ---------------- state ---------------- */
  const S = {
    model: null, canvasId: null, online: false, pendingBlobs: new Map(),
    revs: null, // local revisions (core.Revisions): the working state and a diff stack without branches over it; the model holds the committed timeline only
    tool: 'draw', menu: [], rootScroll: 0, sel: [], selHidden: new Set(), // selHidden: selected, mark not shown (a merge undone)
    points: { src: [], dst: [], cont: [], pick: [] },
    explorer: null, kb: null, stroke: null, trail: [], ended: false, rect: null, view: null,
    viewport: null, vpPick: null, // viewport { x, y, w, h } (canvas px); vpPick = { w, h, prev, tool } while placing its top-left
    calc: { expr: '', result: '', angle: 'rad', fx: 'sin(x)', xr: [-10, 10], yr: null, integ: false, ab: [0, 3] },
    instName: '', instGone: false, authNeeded: false, me: null, // me = /api/whoami: { caps, allCaps, protected, ... }
    behind: null, // server head ({ id, version, migratedTo }) when this pad's canvas is not the latest: commits wait for FLIP
    preMerge: {}, // pre-merge buffers (shared/premerge.js): { target: [new segment ids] }, merged into each target at commit
    vl: null, // the virtual layer (shared/virtual.js, Layer): segments never committed, over the canvas, with their own log
    vobjs: {}, vobjFiles: new Map(), vobjMax: 0, // virtual segObjs: { cardSourceId: record } of this canvas (vobjRecord), the files linked here this session, the server's size limit
    attachments: {}, attach: null, segObj: null, // attachments: { previewSourceId: {name, mime, size, obj?} } of this canvas (obj: a segObj's kind); attach = file waiting to be placed; segObj: { maxBytes } on a canvas with segObj support
    snippet: null, flipMarks: null, textPreset: null, toast: '', toastAt: 0, serverAutoFlip: true, lastSync: 0, busy: false,
  };
  let cache = null;
  function newCache(canvasId) {
    cache = new UI.SourceCache({
      fetchBytes: id => apiBin(`/api/canvases/${encodeURIComponent(canvasId)}/src/${id}`),
      recipe: id => S.model && S.model.recipes.get(id),
    });
    cache.onLoad = schedule;
  }

  /* ---------------- server api ---------------- */
  // every request names its instance; the server checks it against the session cookie and the instance's capabilities
  const instHeaders = h => INST ? Object.assign({ 'X-SB-Instance': INST }, h) : h;
  async function api(method, p, body, gzip) {
    // commits and other large JSON bodies go gzipped (UI.jsonBody; gzip: always); answers come back gzipped too (the browser unpacks them)
    const b = body ? await UI.jsonBody(body, null, gzip) : null;
    const r = await fetch(cfg.server.replace(/\/$/, '') + p, { method, headers: instHeaders(b ? b.headers : {}), body: b ? b.body : undefined });
    const d = await r.json().catch(() => ({}));
    if (r.status === 410 && INST) instanceGone();
    if (r.status === 401 && !/\/(term|password)$/.test(p)) { S.authNeeded = true; schedule(); }
    if (!r.ok) { const e = new Error(d.error || _t('HTTP {0}', r.status)); e.status = r.status; e.code = d.code; throw e; }
    return d;
  }
  async function apiBin(p) {
    const r = await fetch(cfg.server.replace(/\/$/, '') + p, { headers: instHeaders({}) });
    if (!r.ok) throw new Error(_t('HTTP {0}', r.status));
    return new Uint8Array(await r.arrayBuffer());
  }

  /* ---------------- serialized task queue (keeps entry order stable) ---------------- */
  let queue = Promise.resolve();
  function enqueue(fn) {
    queue = queue.then(() => { S.busy = true; schedule(); return fn(); })
      .catch(e => { console.error(e); toast(e.message || String(e)); })
      .finally(() => { S.busy = false; schedule(); });
    return queue;
  }
  function toast(t) { S.toast = t; S.toastAt = Date.now(); schedule(); }

  /* ---------------- model / sync ---------------- */
  /* Local revisions: the model is the server's committed timeline (base + backup + history + cursor); the pad's own
     work is S.revs — its working state (S.revs.work) and a diff stack of two stacks under one index: stRevPst, the
     revisions of the last commit (empty after a fetch), and stRevCur, the revisions since then. Every local change is a
     revision (the state diff both ways + the history log entries that made it, kept only to track and replay the
     work). Undo / redo go revision by revision through the current changes and the last commit only; before them undo
     goes back a commit at a time (each commit's changes summed, from the server's timeline and its commit spans,
     S.model.commits). A commit sends the history log entries of the revisions since the last commit, oldest first
     (commitLines); its revisions become stRevPst. */
  /** what a commit would send: the working state against the committed state (memoised; the virtual layer is apart) */
  let sumMemo = null;
  function commitSum() {
    const R = S.revs; if (!R) return null;
    const key = [R.index, R.length, R.since.length];
    if (sumMemo && sumMemo.R === R && sumMemo.work === R.work && sumMemo.base === R.base && sumMemo.key.join() === key.join()) return sumMemo.sum;
    const sum = core.stateDiff(R.base, R.work);
    sumMemo = { R, work: R.work, base: R.base, key, sum };
    return sum;
  }
  const hasPending = () => !!commitSum();
  const pendingCount = () => {
    const R = S.revs; if (!hasPending()) return 0;
    const ch = R.chain();
    return Math.max(1, ch ? ch.length : R.since.length);
  };
  /** anything for the temp buffer: changes since the last commit or a virtual layer */
  const hasWork = () => !!(S.revs && (S.revs.pending() || hasPending() || (S.vl && !S.vl.empty)));
  const isV = id => !!(S.vl && S.vl.has(id));
  /** a new virtual layer: its entries are checked like the canvas's (the derived rasters they make become known) */
  const newLayer = () => new VS.Layer((st, es) => core.validateEntries(st, es, {
    recipes: S.model.recipes, onBlob: (id, b) => { cache.putBytes(id, b); S.pendingBlobs.set(id, b); },
  }), null, core.LIMITS.HIST_SIZE);
  /** the rasters the virtual layer uses (its snapshot's, and its log's new ones), raw and derived by recipe, followed
   *  back to their inputs -> { recipes: {id: recipe}, bytes: Map id -> bytes } (what only this pad has) */
  function layerSources() {
    const L = S.vl, todo = [], recipes = {}, bytes = new Map(), seen = new Set();
    for (const id of L.snap.order) todo.push(L.snap.segs[id].src);
    for (const st of L.steps) for (const e of st.entries) if (e.op === 'NEW' && /^src:/.test(e.params[4])) todo.push(e.params[4].slice(4));
    while (todo.length) {
      const id = todo.pop(); if (seen.has(id)) continue; seen.add(id);
      const r = id[0] === 'd' && S.model && S.model.recipes.get(id);
      if (r) { recipes[id] = r; todo.push(...core.recipeInputs(r)); continue; }
      const b = S.pendingBlobs.get(id) || cache.bytes.get(id); if (b) bytes.set(id, b);
    }
    return { recipes, bytes };
  }
  /** the canvas's working state with the virtual layer on top (memoised) */
  let workMemo = null;
  function work() {
    const R = S.revs, L = S.vl; if (!L) return R.work;
    const key = [R.index, R.length, R.since.length, L.rev].join();
    if (!workMemo || workMemo.R !== R || workMemo.w !== R.work || workMemo.L !== L || workMemo.key !== key) workMemo = { R, w: R.work, L, key, st: VS.overlay(R.work, L.state) };
    return workMemo.st;
  }
  /** a virtual segment is selected: new segments are virtual, common ones cannot be selected */
  const virtualSel = () => explicitSel().some(isV);
  /** the canvas size of the working state */
  const wsize = () => S.revs ? S.revs.work.size : S.model.size;
  /** keepRevs: the payload is this pad's own commit — the working state is committed, the revisions stay (undoable) */
  /** The virtual layer stays with its canvas, also when the canvas continues on a new one (migrated). When the canvas's
   *  history was compacted (or it migrated), the layer's log is folded into its overlay snapshot (spec 6b). */
  function loadPayload(p, keepRevs) {
    const old = S.model, same = S.canvasId === p.id, moved = !same && !!S.canvasId && p.migratedFrom === S.canvasId;
    const compacted = old && (moved || (same && (p.compressCount | 0) > (old.compressCount | 0)));
    if (!same) {
      const carry = moved && S.vl && !S.vl.empty ? layerSources() : null; // the layer's rasters are only in this pad's cache
      newCache(p.id); S.sel = []; S.trail = []; S.viewport = null; S.vpPick = null; keepRevs = false;
      if (carry) for (const [id, b] of carry.bytes) cache.putBytes(id, b); else S.vl = null;
      // the virtual segObjs' records go with the layer (their server copies stay on the canvas that keeps them)
      S.vobjs = Object.assign(vobjsFor(p.id), carry ? S.vobjs : {}); if (!carry) S.vobjFiles = new Map();
    }
    S.model = new core.CanvasModel(p);
    S.model.allSources();
    if (old && old.recipes) for (const [k, v] of old.recipes) if (!S.model.recipes.has(k)) S.model.recipes.set(k, v); // ids are recipe hashes: local work's derived rasters stay known
    S.model.commits = Array.isArray(p.commits) ? p.commits : null; // [[from, to], ...] the commits' timeline spans (undo by commit)
    if (keepRevs && S.revs) S.revs.committed(S.model.cursor, core.commitBefore(S.model.commits, S.model.cursor));
    else S.revs = new core.Revisions(S.model.current(), null, S.model.cursor);
    if (!S.vl) S.vl = newLayer();
    else if (compacted) S.vl.fold();
    S.canvasId = p.id; S.canvasName = p.name || ''; S.behind = null; // a payload is the latest
    if (moved) saveVobjs();
    S.pendingBlobs = new Map(); S.lastSync = Date.now();
    S.attachments = Object.assign({}, p.attachments); S.segObj = p.segObj || null;
    if (typeof p.autoFlip === 'boolean') S.serverAutoFlip = p.autoFlip;
    cfg.lastCanvas = p.id; saveCfg();
    pruneSel(); schedule();
  }
  function localModel() {
    S.model = new core.CanvasModel({ id: 'local', width: 1600, height: 1000 });
    S.revs = new core.Revisions(S.model.current(), null, 0);
    S.canvasId = 'local'; S.canvasName = ''; newCache('local'); S.attachments = {}; S.segObj = null; S.vl = newLayer(); S.vobjs = vobjsFor('local');
  }
  /** The server ended this instance (via <instance URL>/term): drop its local state and stop taking input. */
  function instanceGone() {
    if (S.instGone) return;
    S.instGone = true; S.menu.length = 0; S.kb = null;
    STORE.set('cfg', null);
    STORE.set('stash', null);
    schedule();
  }
  const can = cap => !S.me || S.me.caps.indexOf(cap) >= 0;
  async function connect() {
    if (S.instGone) return;
    try {
      S.me = await api('GET', '/api/whoami'); S.authNeeded = false;
      if (INST) S.instName = S.me.name || '';
      loadThemes();
      if (!can('sync/read')) throw new Error(_t('this instance lacks sync/read'));
      const list = await api('GET', '/api/canvases');
      S.online = true;
      const live = list.filter(c => !c.migratedTo);
      if (!live.length && !can('sys/canvas')) throw new Error(S.me.sessionMode ? _t('no canvas in this instance\'s role scope') : _t('no canvas, and this instance lacks sys/canvas'));
      const asked = QS.get('canvas'); // ?canvas=<id>: open that canvas
      let id = asked && live.find(c => c.id === asked) ? asked : live.find(c => c.id === cfg.lastCanvas) ? cfg.lastCanvas : (live[0] || {}).id;
      let p = id ? await api('GET', `/api/canvases/${encodeURIComponent(id)}`) : await api('POST', '/api/canvases', { width: 1600, height: 1000 });
      // offline work: replay its revisions onto the server canvas as pending changes (rasters inlined before the cache switches)
      const local = S.canvasId === 'local' && S.revs ? (S.revs.chain() || []).map(r => r.entries.map(wireLine)) : [];
      loadPayload(p);
      let lost = 0; for (const ls of local) if (ls.length && !applyLocal(ls.map(core.parseEntry), true, { keepPre: true, replay: true })) lost++;
      if (lost) toast(_t('offline changes could not be applied to {0}', p.id));
      restoreStash();
      toast(_t('connected · {0}', S.canvasId));
    } catch (e) {
      if (S.instGone) return;
      S.online = false;
      if (!S.model) localModel();
      toast(_t('offline ({0}) — working locally', e.message));
    }
    schedule();
  }
  /** Entry as sent to the server: NEW rasters not yet on the server are inlined. */
  function wireLine(e) {
    if (e.op === 'NEW' && e.params[4].startsWith('src:')) {
      const id = e.params[4].slice(4), b = S.pendingBlobs.get(id) || (S.canvasId === 'local' && cache.bytes.get(id));
      if (b) { const p = e.params.slice(); p[4] = 'b64:' + core.b64encode(b); return core.formatEntry(Object.assign({}, e, { params: p })); }
    }
    return core.formatEntry(e);
  }
  /**
   * Validate entries on the working state and make them one local revision (the input-side temp buffer).
   * An operation on a segment that has new segments waiting in a pre-merge buffer (the default segment, or a selected
   * segment that ink was select-added to) first merges that buffer into it, so it acts on everything the segment
   * shows; not when the operation names one of the waiting segments itself. opts.keepPre: the caller deals with the
   * buffers (erasing, the commit-time merge, replays).
   */
  function applyLocal(entries, quiet, opts) {
    if (S.explorer) { toast(_t('history explorer is read-only')); return false; }
    if (!entries.length) return true;
    const m = S.model, R = S.revs, L = S.vl, own = entries; // own: the caller's entries (the pre-merge flushes go before them)
    const st = work(); // the canvas with the virtual layer on top
    let flushed = null;
    if (!(opts && opts.keepPre)) {
      const lv = PM.live(S.preMerge, st), ts = PM.touched(lv, entries).filter(t => st.segs[t]);
      if (ts.length) { flushed = VS.sameKind(PM.plan(lv, ts), L); entries = flushed.map(([t, ids]) => core.makeEntry(t, 'MRG', ids)).concat(entries); }
    }
    // virtual and common segments do not mix; what an entry makes joins the kind of what it uses (from nothing: virtual
    // while a virtual segment is selected, or when asked with opts.virtual)
    const vc = VS.check(st, entries, L, opts && opts.replay ? false : !!(opts && opts.virtual) || virtualSel());
    if (!vc.ok) { if (!quiet) toast(_t('virtual and common segments cannot be used together ({0})', vc.id)); return false; }
    // the entries on virtual segments (or making them) go to the virtual layer's log, the others to the canvas
    const made = new Set(vc.added), virt = e => made.has(e.seg) || [e.seg].concat(e.params).some(isV);
    const vEs = entries.filter(virt), cEs = entries.filter(e => !virt(e));
    const ctx = { recipes: m.recipes, onBlob: (id, b) => { cache.putBytes(id, b); S.pendingBlobs.set(id, b); }, sealed: isObjSrc };
    let nextC = null, nextV = null;
    try {
      if (cEs.length) nextC = core.validateEntries(R.work, cEs, ctx);
      if (vEs.length) nextV = core.validateEntries(L.state, vEs, ctx);
    } catch (e) { if (!quiet) toast(e.code === 'sealed' ? _t('a segObj segment cannot be merged, subtracted, captured or resized') : _t('rejected: {0}', e.message)); return false; }
    const rev = nextC && R.push(nextC, cEs); // one revision (nothing changed: none)
    const step = nextV && L.push(nextV, vEs); // one step of the virtual layer's log
    // a merge segments operation of the user's (not the pre-merge buffers' merges): its segments, for an undo to select
    if (!(opts && opts.auto)) for (const [r, es] of [[rev, cEs], [step, vEs]]) {
      const mg = r && own.filter(e => e.op === 'MRG' && es.indexOf(e) >= 0); if (mg && mg.length) r.merged = mg.map(e => [e.seg, e.params.slice()]);
    }
    if (flushed) PM.drop(S.preMerge, flushed);
    pruneSel(); schedule();
    return true;
  }
  /** Local revisions -> undo / redo (the working state moves; nothing is sent until COMMIT). */
  function undoLocal() {
    if (S.explorer) return toast(_t('history explorer is read-only'));
    const R = S.revs, m = S.model;
    // revision by revision through the current changes and the last commit (stRevCur, stRevPst)
    const r = R.undoStep();
    if (r) { mergedBack(r); pruneSel(); return toast(_t('undone · {0} more to undo', R.undoLeft)); }
    // before them, a commit at a time: that commit's changes summed, as one step (a commit that changed nothing here is passed)
    for (;;) {
      if (R.bottom == null) return toast(_t('no more revisions to undo'));
      const from = core.commitBefore(m.commits, R.bottom);
      if (from == null) return toast(_t('nothing to undo'));
      const step = R.undoCommit(from, R.bottom, m.stateAt(from));
      if (!step) return toast(_t('nothing to undo'));
      if (step.fwd) { pruneSel(); schedule(); return toast(_t('undone one commit · history {0}/{1}', from, m.length)); }
    }
  }
  function redoLocal() {
    if (S.explorer) return toast(_t('history explorer is read-only'));
    if (!S.revs.redoStep()) return toast(_t('nothing to redo'));
    pruneSel(); toast(_t('redone · {0} more to redo', S.revs.redoLeft));
  }
  /**
   * A merge segments operation undone: the segments it merged are all selected by select add — each target first, the
   * others waiting in its pre-merge buffer (auto-merge targets, merged again at commit) — and their selection marks
   * are not shown; unselect cancels both.
   */
  function mergedBack(r) {
    if (!r.merged) return;
    const st = work(), sel = [];
    for (const [t, ids] of r.merged) {
      if (!st.segs[t]) continue;
      if (sel.indexOf(t) < 0) sel.push(t);
      for (const id of ids) if (st.segs[id]) { PM.add(S.preMerge, t, id); if (sel.indexOf(id) < 0) sel.push(id); }
    }
    S.sel = sel; S.selHidden = new Set(sel);
  }
  /** The virtual layer's own undo / redo (its log; the canvas's revisions are not touched). */
  function undoVirtual() {
    if (S.explorer) return toast(_t('history explorer is read-only'));
    const r = S.vl.undo();
    if (!r) return toast(_t('nothing to undo on the virtual layer'));
    mergedBack(r); pruneSel(); schedule(); toast(_t('virtual layer: undone · {0} more to undo', S.vl.cursor));
  }
  function redoVirtual() {
    if (S.explorer) return toast(_t('history explorer is read-only'));
    if (!S.vl.redo()) return toast(_t('nothing to redo on the virtual layer'));
    pruneSel(); schedule(); toast(_t('virtual layer: redone · {0} more to redo', S.vl.steps.length - S.vl.cursor));
  }
  /** a whole state as one revision (the history explorer's "set here") */
  function setWork(state) { const r = S.revs.push(core.cloneState(state), []); pruneSel(); schedule(); return !!r; }
  /**
   * A patch for the wire: the recipes of the derived rasters it uses and the rasters the server does not have yet
   * (this pad's new ones), followed back from its segments to what the committed state already uses.
   */
  function wirePatch(pt) {
    const known = core.stateSources(S.revs.base), seen = new Set(), todo = Object.keys(pt.set).map(id => pt.set[id].src);
    const recipes = {}, blobs = {};
    while (todo.length) {
      const id = todo.pop(); if (seen.has(id) || known.has(id)) continue; seen.add(id);
      const r = id[0] === 'd' && S.model.recipes.get(id);
      if (r) { recipes[id] = r; todo.push(...core.recipeInputs(r)); }
      else if (S.pendingBlobs.has(id) || cache.bytes.has(id)) blobs[id] = S.pendingBlobs.get(id) || cache.bytes.get(id); // a virtual segment turned common: its raster is only here
    }
    return Object.assign({}, pt, Object.keys(recipes).length ? { recipes } : {}, Object.keys(blobs).length ? { blobs } : {});
  }
  /**
   * What a commit sends: history log entries from the committed state to the working state without the virtual
   * segments. Normally the entries of the revisions since the last commit, oldest first, without those on virtual
   * segments; they are replayed here first, and when they do not lead to that state (work undone past the last commit,
   * a whole state set at once, a virtual segment made common, a replayed diff) the state diff is written as entries
   * instead (core.stateLines). -> { lines, sources } (sources: what NEW lines name that the server may not have)
   */
  function commitLines() {
    const R = S.revs, ch = R.chain();
    const es = core.commitEntries(R.base, ch && [].concat(...ch.map(r => r.entries)), R.work, null).entries;
    // the sources NEW lines name: this pad's new rasters go inline (wireLine); the rest the committed state does not
    // use go along (derived ones by their recipe, followed back to their inputs)
    const known = core.stateSources(R.base), recipes = {}, blobs = {}, seen = new Set();
    const todo = es.filter(e => e.op === 'NEW' && e.params[4].startsWith('src:')).map(e => e.params[4].slice(4)).filter(id => !S.pendingBlobs.has(id));
    while (todo.length) {
      const id = todo.pop(); if (seen.has(id) || known.has(id)) continue; seen.add(id);
      const r = id[0] === 'd' && S.model.recipes.get(id);
      if (r) { recipes[id] = r; todo.push(...core.recipeInputs(r)); }
      else { const b = S.pendingBlobs.get(id) || cache.bytes.get(id); if (b) blobs[id] = core.b64encode(b); }
    }
    const sources = Object.keys(recipes).length || Object.keys(blobs).length ? Object.assign({}, Object.keys(recipes).length ? { recipes } : {}, Object.keys(blobs).length ? { blobs } : {}) : null;
    return { lines: es.map(wireLine), sources };
  }
  /**
   * Every commit attempt:
   *   1. verify with the server that this pad's canvas is the latest (POST .../approval: an approval id when it is);
   *   2. if it is not, refuse the commit until the changes are fetched with FLIP (pending work stays on the pad);
   *   3. if it is, send the history log entries since the last commit (commitLines) with the approval id, compressed,
   *      in one request;
   *   4-5 happen on the server (validSyncHead, the final apply after 2 s).
   */
  async function commit(quiet) {
    if (!S.online) { stash(); toast(_t('offline — changes kept in the temp buffer')); return false; }
    if (S.canvasId === 'local') { await connect(); if (S.canvasId === 'local') return false; }
    await flushPreMerge(); // the pre-merge buffers go into their segments now, one MRG per segment
    const m = S.model, sum = commitSum(); // virtual segments are not committed
    if (!sum) { if (S.revs.pending()) { S.revs.committed(); schedule(); } if (!quiet) toast(_t('nothing to commit')); return true; } // undone back to the committed state
    const revCount = pendingCount();
    const { lines, sources } = commitLines();
    for (let attempt = 0; ; attempt++) {
      try {
        const approval = await requestApproval(); // 1
        if (!approval) { refuseBehind(); return false; } // 2
        // 3: the new changes and the approval id, compressed, in one request (4 happens on the server)
        const p = await api('POST', `/api/canvases/${encodeURIComponent(S.canvasId)}/commit`, {
          version: m.version, keep: m.cursor, entries: lines, ui: Object.assign(uiSnapshot(), { hint: '' }), approval,
          ...(sources ? { sources } : {}),
        }, true);
        const moved = p.id !== S.canvasId;
        loadPayload(p, true); STORE.set('stash', null);
        toast(moved ? _t('max compaction reached → continued on {0}', p.id) : _t('committed {0} change(s) · v{1}', revCount, p.version));
        return true;
      } catch (e) {
        // another pad's approval is current (validSyncHead): ours was used up; ask again a few times, then give up
        if (e.status === 409 && e.code === 'approval' && attempt < 3) { await new Promise(r => setTimeout(r, 400 * (attempt + 1))); continue; }
        if (e.status === 409 && e.code === 'approval') { stash(); toast(_t('commit refused: another commit holds the turn — try again in a moment (changes kept)')); }
        else if (e.status === 409) { await checkHead().catch(() => {}); if (!S.behind) S.behind = { id: S.canvasId, version: null }; refuseBehind(); }
        else if (S.instGone) return false;
        else { stash(); toast(_t('commit failed: {0}', e.message)); }
        return false;
      }
    }
  }
  /**
   * Commit step 1: the freshness check that, for an up-to-date pad, also returns an approval id (the server queues it
   * in openSyncCurrent; unused for a minute, it times out). null = this pad is behind (S.behind is set).
   */
  async function requestApproval() {
    try {
      const r = await api('POST', `/api/canvases/${encodeURIComponent(S.canvasId)}/approval`, { version: S.model.version });
      S.behind = null; schedule();
      return r.approval;
    } catch (e) {
      if (e.status !== 409 || e.code !== 'behind') throw e;
      await checkHead().catch(() => {});
      if (!S.behind) S.behind = { id: S.canvasId, version: null };
      return null;
    }
  }
  /** Freshness status without an approval (FLIP decides between fetching and flipping): records the server head in S.behind when this pad is not the latest. */
  async function checkHead() {
    const h = await api('GET', `/api/canvases/${encodeURIComponent(S.canvasId)}/head`);
    const fresh = h.id === S.canvasId && !h.migratedTo && h.version === S.model.version;
    S.behind = fresh ? null : h; schedule();
    return fresh;
  }
  /** Commit step 2: refused — the pending changes stay here (and in the temp buffer) until FLIP fetches the server's. */
  function refuseBehind() {
    stash();
    const to = S.behind && S.behind.migratedTo ? ` (continued as ${S.behind.migratedTo})` : S.behind && S.behind.version != null ? ` (v${S.model.version} → v${S.behind.version})` : '';
    toast(_t('commit refused: the canvas changed on the server{0} — press FLIP to fetch the changes, then commit', to));
  }
  /** FLIP while behind: load the server's latest canvas and replay this pad's pending changes on top of it. */
  async function fetchLatest() {
    const pend = pendingCount();
    let p = await api('GET', `/api/canvases/${encodeURIComponent(S.canvasId)}`);
    for (let k = 0; p.migratedTo && k < 8; k++) p = await api('GET', `/api/canvases/${encodeURIComponent(p.migratedTo)}`);
    if (hasPending()) await rebasePending(p); else loadPayload(p);
    STORE.set('stash', null); if (hasWork()) stash(); // the temp buffer follows the new base
    toast(_t('fetched {0} v{1}{2}', S.canvasId, S.model.version, pend ? (' — ' + _t('{0} pending change(s) re-applied on top; commit to send them', pendingCount())) : ''));
  }
  /**
   * The local work onto another committed state: the revisions since the last commit replayed one by one from their
   * history log entries (so a merge into a segment merges into the server's version of it); a revision without entries,
   * or work that went back past the last commit, goes on as its state diff applied loosely. -> how many were dropped
   */
  function replayWork(work) {
    let dropped = 0;
    for (const w of work) {
      if (w.lines && w.lines.length) { if (!applyLocal(w.lines.map(l => typeof l === 'string' ? core.parseEntry(l) : core.parseEntry(core.formatEntry(l))), true, { keepPre: true, replay: true })) dropped++; continue; }
      try { if (w.patch) S.revs.push(core.applyPatch(core.cloneState(S.revs.work), w.patch, true), []); } catch (e) { dropped++; }
    }
    pruneSel(); schedule();
    return dropped;
  }
  /** the work since the last commit, for replayWork: revisions (entries, or a diff), or the summed diff */
  function pendingWork(wire) {
    const R = S.revs, ch = R.chain();
    if (ch) return ch.map(r => r.entries.length ? { lines: wire ? r.entries.map(wireLine) : r.entries } : { patch: wire ? wirePatch(r.fwd) : r.fwd });
    const sum = R.summed();
    return sum ? [{ patch: wire ? wirePatch(sum) : sum }] : [];
  }
  /** Replays local pending work on top of the server's current model. */
  async function rebasePending(payload) {
    const work = pendingWork(false), blobs = S.pendingBlobs;
    let p = payload || await api('GET', `/api/canvases/${encodeURIComponent(S.canvasId)}`);
    if (p.migratedTo) p = await api('GET', `/api/canvases/${encodeURIComponent(p.migratedTo)}`);
    loadPayload(p, false); S.pendingBlobs = blobs; // the work since replays on it (the virtual layer stays as it is)
    const dropped = replayWork(work);
    if (dropped) toast(_t('{0} pending change(s) no longer apply and were dropped', dropped));
  }
  async function sync(manual) {
    if (!S.online || S.canvasId === 'local') { await connect(); return; }
    S.me = await api('GET', '/api/whoami'); // 410 once the instance was ended elsewhere, 401 when its login lapsed; also picks up new capabilities
    let p = await api('GET', `/api/canvases/${encodeURIComponent(S.canvasId)}`);
    if (p.migratedTo) p = await api('GET', `/api/canvases/${encodeURIComponent(p.migratedTo)}`);
    S.lastSync = Date.now();
    if (typeof p.autoFlip === 'boolean') S.serverAutoFlip = p.autoFlip;
    if (p.id === S.canvasId && p.version === S.model.version) { S.behind = null; if (manual) toast(_t('up to date')); return; }
    // with pending work the pad only learns it is behind; the changes come in with FLIP (or "sync now")
    if (hasPending() && !manual) { S.behind = { id: p.id, version: p.version, migratedTo: null }; schedule(); return; }
    if (hasPending()) await rebasePending(p); else loadPayload(p);
    if (manual) toast(_t('synced · v{0}', S.model.version));
  }
  /** synced mode: committed state (what the output end shows), cached per commit. */
  let committedMemo = null;
  function committedState() {
    const key = `${S.canvasId}:${S.model.version}:${S.model.cursor}:${S.model.length}`;
    if (!committedMemo || committedMemo.key !== key) committedMemo = { key, st: S.model.current() };
    return committedMemo.st;
  }
  /** FLIP: when the pad is behind the server it fetches the changes (and flips nothing); otherwise it flips. */
  async function flip(extraUi) {
    if (S.online && S.canvasId !== 'local' && !S.explorer && (S.behind || !(await checkHead()))) return fetchLatest();
    return flipDisplay(extraUi);
  }
  async function flipDisplay(extraUi) {
    // synced mode: the line reference points and segment geometry markers are shown as of the last flip
    S.flipMarks = { canvasId: S.canvasId, sel: shownSel(), points: JSON.parse(JSON.stringify(S.points)) }; schedule();
    if (!isRoot) { toast(_t('flipped (this instance only — the display follows the root instance)')); return; }
    if (!S.online || S.canvasId === 'local') { toast(_t('flip needs the output server')); return; }
    const body = { canvasId: S.canvasId, ui: Object.assign(uiSnapshot(), extraUi || {}) };
    const preview = S.explorer && S.explorer.log !== 'local'; // the layer's log is never sent: its flip is the canvas as it is
    if (preview) body.previewCursor = S.explorer.cursor;
    await api('POST', '/api/flip', body);
    toast(preview ? _t('flipped preview {0}/{1}', S.explorer.cursor, S.model.length) : _t('flipped'));
  }
  /** the temp buffer (local storage): the work since the last commit — its revisions' entries, or its diffs — with
   *  rasters inline, and the virtual layer (its overlay snapshot, its log and the rasters they use) */
  function stash() {
    const m = S.model; if (!m || S.instGone || !hasWork()) return;
    const work = pendingWork(true).map(w => w.patch ? { patch: core.encodePatch(w.patch) } : w);
    const vlayer = S.vl && !S.vl.empty ? layerOut() : null;
    if (!work.length && !vlayer) return;
    if (!STORE.set('stash', { canvasId: S.canvasId, version: m.version, cursor: m.cursor, work, preMerge: pmLive(), vlayer })) toast(_t('temp buffer too large for local storage'));
  }
  /** the virtual layer for the temp buffer: { snap: {segs, order}, steps: [[line]], cursor, sources: {recipes, blobs} } */
  function layerOut() {
    const j = S.vl.toJSON(), src = layerSources(), blobs = {};
    for (const [id, b] of src.bytes) blobs[id] = core.b64encode(b);
    return { snap: j.snap, steps: j.steps.map(es => es.map(core.formatEntry)), cursor: j.cursor, sources: { recipes: src.recipes, blobs } };
  }
  /** the virtual layer back from the temp buffer (or, from an older pad, its virtual segments on the floor) */
  function layerIn(st) {
    const v = st.vlayer;
    if (v && typeof v === 'object') {
      const src = v.sources || {};
      for (const id in src.blobs || {}) { try { const b = core.b64decode(src.blobs[id]); if (core.sourceIdForBlob(b) === id) cache.putBytes(id, b); } catch (e) { /* dropped */ } }
      for (const id in src.recipes || {}) { try { const r = core.cleanRecipe(src.recipes[id]); if (core.recipeId(r) === id) S.model.recipes.set(id, r); } catch (e) { /* dropped */ } }
      const steps = (Array.isArray(v.steps) ? v.steps : []).map(es => { try { return es.map(core.parseEntry); } catch (e) { return null; } });
      const cut = steps.indexOf(null);
      S.vl.load({ snap: v.snap, steps: cut < 0 ? steps : steps.slice(0, cut), cursor: v.cursor });
    } else if (st.floor && Array.isArray(st.virtual)) {
      try {
        const f = core.decodePatch(st.floor), ids = VS.normalize(st.virtual), snap = { segs: {}, order: [] };
        core.patchSources(f, { recipes: S.model.recipes, onBlob: (id, b) => cache.putBytes(id, b) });
        for (const id of f.order || Object.keys(f.set)) if (ids.has(id) && f.set[id]) { snap.segs[id] = f.set[id]; snap.order.push(id); }
        S.vl.load({ snap, steps: [] });
      } catch (e) { /* dropped */ }
    }
  }
  function restoreStash() {
    const st = STORE.get('stash');
    if (!st || st.canvasId !== S.canvasId || !Array.isArray(st.work)) return;
    const work = st.work.map(w => w.patch ? { patch: core.decodePatch(w.patch) } : w);
    const reg = { recipes: S.model.recipes, onBlob: (id, b) => { cache.putBytes(id, b); S.pendingBlobs.set(id, b); } };
    for (const w of work) if (w.patch) core.patchSources(w.patch, reg);
    if (S.vl.empty) layerIn(st); // the virtual layer
    const same = st.version === S.model.version && st.cursor === S.model.cursor, dropped = replayWork(work);
    S.preMerge = PM.normalize(st.preMerge); S.preMerge = pmLive();
    STORE.set('stash', null);
    if (same) { if (hasWork()) stash(); if (!dropped && work.length) toast(_t('restored {0} uncommitted change(s)', work.length)); }
    else { if (hasWork()) stash(); toast(_t('restored {0} of {1} uncommitted change(s) on the latest v{2}', work.length - dropped, work.length, S.model.version)); } // the canvas moved on since (e.g. a commit was refused, then the page closed)
  }

  /* ---------------- helpers ---------------- */
  const curState = () => S.explorer ? explorerState() : work();
  function pruneSel() { if (!S.model) return; const s = curState(); S.sel = S.sel.filter(id => s.segs[id]); }
  /* segment dynamics: with nothing selected, the default segment (a blank, canvas-sized segment) counts as selected */
  const DEFAULT_SEG = 'default';
  const dynOn = () => cfg.dynamics !== false;
  const autoDefault = () => dynOn() && cfg.defaultSeg !== false;
  const explicitSel = () => { const s = curState(); return S.sel.filter(id => s.segs[id]); };
  const primary = () => { const s = curState(); return S.sel.find(id => s.segs[id]) || (autoDefault() && s.segs[DEFAULT_SEG] ? DEFAULT_SEG : null); };
  /** Entries that create the default segment when this canvas has none yet. */
  async function defaultEntries() {
    if (curState().segs[DEFAULT_SEG]) return [];
    return [await newEntry(DEFAULT_SEG, 0, 0, core.blankRaster(wsize().w, wsize().h))];
  }
  /**
   * Where new ink goes: the selected segment, the default segment, or nowhere (a free segment). In both first cases the
   * new segment is NOT merged at once: it stays a segment of its own, its id goes into a pre-merge buffer
   * (S.preMerge, shared/premerge.js), and the commit merges each buffer into its segment with ONE MRG and empties it.
   *   Nothing selected: the default segment is selected automatically; the pre-merge-default buffer (the default
   *     segment itself is created at commit if needed).
   *   Something selected: the new segment is select-added (it joins the selection, the first selected segment stays
   *     the target) and waits in the target's buffer.
   * So a commit carries one merge per segment instead of one per stroke, and the output end renders one merge instead
   * of a chain of them.
   */
  function inkInto() {
    if (cfg.inkTarget !== 'auto') return { id: null };
    const sel = explicitSel();
    if (sel.length) return isObjSeg(sel[0]) ? { id: null } : { id: sel[0], selAdd: true }; // a segObj takes no ink: a free segment
    if (autoDefault()) return { id: DEFAULT_SEG };
    return { id: null };
  }
  /** Adds a new segment's entries to the timeline and (with a target) records it in the target's pre-merge buffer. */
  function inkPlace(es, nid, into) {
    if (!applyLocal(es) || !into.id) return;
    PM.add(S.preMerge, into.id, nid);
    if (into.selAdd && S.sel.indexOf(nid) < 0) S.sel.push(nid); // select add
  }
  /** the buffers as they apply now: segments that still exist (an undo, a clear or a replay may have removed some) */
  function pmLive() { return S.revs ? PM.live(S.preMerge, work()) : Object.create(null); }
  /** the selection as drawn: auto select-added segments show their mark only with the select add tool chosen */
  /** unselect: no selection; the segments a merge undo selected (hidden) leave their auto-merge buffers too */
  function unselect() {
    if (S.selHidden.size) for (const t of Object.keys(S.preMerge)) { S.preMerge[t] = S.preMerge[t].filter(id => !S.selHidden.has(id)); if (!S.preMerge[t].length) delete S.preMerge[t]; }
    S.sel = []; S.selHidden.clear(); schedule();
  }
  function shownSel() { return PM.shownSel(S.sel.filter(id => !S.selHidden.has(id)), pmLive(), S.tool === 'selectAdd'); }
  /** the pre-merge-default buffer's live segments */
  function preMergeLive() { return pmLive()[DEFAULT_SEG] || []; }
  /** the commit-time merge: (create the default segment and) one MRG per buffer, then the buffers are emptied */
  async function flushPreMerge() {
    const steps = VS.sameKind(PM.plan(pmLive()), S.vl).filter(([t, ids]) => !isObjSeg(t) && !ids.some(isObjSeg)); // a buffer merges only segments of its target's kind; never a segObj
    if (!steps.length) { S.preMerge = Object.create(null); return; }
    // common and virtual targets apart: a revision of the canvas and a step of the virtual layer's log
    const common = steps.filter(([t]) => !isV(t)), virt = steps.filter(([t]) => isV(t));
    let ok = true;
    if (common.length) {
      const es = (common.some(([t]) => t === DEFAULT_SEG) ? await defaultEntries() : []).concat(common.map(([t, ids]) => core.makeEntry(t, 'MRG', ids)));
      ok = applyLocal(es, true, { keepPre: true, auto: true });
    }
    if (virt.length) ok = applyLocal(virt.map(([t, ids]) => core.makeEntry(t, 'MRG', ids)), true, { keepPre: true, auto: true }) && ok;
    if (ok) S.preMerge = Object.create(null);
  }
  const clampPt = p => [Math.round(p[0]), Math.round(p[1])];
  /** Topmost segment with ink near (x,y); falls back to the topmost bounding box. */
  function hitSegment(st, x, y) {
    const tol = 6;
    for (let k = st.order.length - 1; k >= 0; k--) {
      const g = st.segs[st.order[k]];
      if (x < g.x - tol || y < g.y - tol || x >= g.x + g.w + tol || y >= g.y + g.h + tol) continue;
      const r = cache.rasters.get(g.src);
      if (!r) continue;
      for (let dy = -tol; dy <= tol; dy += 2) for (let dx = -tol; dx <= tol; dx += 2) {
        const px = Math.round(x - g.x + dx), py = Math.round(y - g.y + dy);
        if (px >= 0 && py >= 0 && px < g.w && py < g.h && r.data[(py * g.w + px) * 4 + 3] > 16) return st.order[k];
      }
    }
    return core.segmentAt(st, x, y);
  }

  async function newEntry(id, x, y, r, bytes) {
    bytes = bytes || await UI.encodeRaster(r);
    const sid = core.sourceIdForBlob(bytes);
    cache.putBytes(sid, bytes); if (r) cache.putRaster(sid, r);
    const hd = core.blobHeader(bytes);
    return core.makeEntry(id, 'NEW', [x, y, hd.w, hd.h, 'b64:' + core.b64encode(bytes)]);
  }
  function bboxOf(polys, r) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const pl of polys) for (const p of pl) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
    const W = wsize().w, H = wsize().h;
    x0 = Math.max(0, Math.floor(x0 - r - 2)); y0 = Math.max(0, Math.floor(y0 - r - 2));
    x1 = Math.min(W, Math.ceil(x1 + r + 2)); y1 = Math.min(H, Math.ceil(y1 + r + 2));
    if (x1 <= x0 || y1 <= y0) return null;
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }
  function makeRaster(bb, draw) {
    const c = document.createElement('canvas'); c.width = bb.w; c.height = bb.h;
    const g = c.getContext('2d'); g.translate(-bb.x, -bb.y); draw(g);
    return UI.rasterFromCanvas(c);
  }
  function tracePoly(g, pl, r) {
    g.lineCap = 'round'; g.lineJoin = 'round'; g.lineWidth = 2 * r;
    const single = pl.every(p => p[0] === pl[0][0] && p[1] === pl[0][1]);
    g.beginPath();
    if (single) { g.arc(pl[0][0], pl[0][1], r, 0, Math.PI * 2); g.fill(); return; }
    pl.forEach((p, k) => k ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]));
    g.stroke();
  }
  /** di-radial: pixels whose distance to the path lies in [rIn, rOut]; mono-radial when rIn = 0. */
  function shape(g, polys, rOut, rIn, color) {
    g.fillStyle = g.strokeStyle = color;
    for (const pl of polys) tracePoly(g, pl, rOut);
    if (rIn > 0) { g.globalCompositeOperation = 'destination-out'; for (const pl of polys) tracePoly(g, pl, rIn); g.globalCompositeOperation = 'source-over'; }
  }

  /* drawing onto an existing segment = NEW + MRG ; erasing = NEW + SUB (all recorded in history) */
  async function inkAdd(polys, rOut, rIn, color) {
    const bb = bboxOf(polys, rOut); if (!bb) return;
    const r = makeRaster(bb, g => shape(g, polys, rOut, rIn, color));
    const nid = core.randomId('s'), into = inkInto();
    inkPlace([await newEntry(nid, bb.x, bb.y, r)], nid, into);
  }
  async function inkErase(polys, rOut, rIn) {
    const bb = bboxOf(polys, rOut); if (!bb) return;
    const st = curState(), p = primary(), lv = pmLive();
    const pend = PM.closure(lv, p || (autoDefault() ? DEFAULT_SEG : ''));
    const common = id => !isV(id); // nothing selected: common segments only (a virtual one is erased while selected)
    let targets = p ? [p] : core.segmentsIntersecting(st, bb).filter(common);
    if (pend.length) {
      // a segment includes the ink still waiting in its pre-merge buffer (before the first commit there is no default
      // segment yet: then only that ink is erased, as the default segment alone would be)
      const hit = new Set(core.segmentsIntersecting(st, bb).filter(id => p ? isV(id) === isV(p) : common(id)));
      targets = (p ? [p] : []).concat(pend.filter(id => hit.has(id)));
    }
    if (!targets.length) { toast(_t('nothing to erase here')); return; }
    const r = makeRaster(bb, g => shape(g, polys, rOut, rIn, '#000'));
    const bytes = await UI.encodeRaster(r);
    const es = [];
    for (const t of targets) { const nid = core.randomId('e'); es.push(await newEntry(nid, bb.x, bb.y, r, bytes), core.makeEntry(t, 'SUB', [nid])); }
    applyLocal(es, false, { keepPre: true });
  }
  async function addFreeSegment(x, y, r, select, virtual) {
    const nid = core.randomId(virtual ? 'v' : 's');
    if (applyLocal([await newEntry(nid, Math.round(x), Math.round(y), r)], false, virtual ? { virtual: true } : null) && select) { S.sel = [nid]; S.selHidden.clear(); }
  }
  /** The selected virtual segments become common (with the segments waiting to merge into them): the next commit has them. */
  function makeCommon() {
    const sel = explicitSel().filter(isV);
    if (!sel.length) return toast(_t('select a virtual segment first'));
    const ids = new Set(); for (const id of sel) for (const k of VS.closure(pmLive(), id)) if (isV(k)) ids.add(k);
    // the virtual layer lets them go (a step of its log) and the canvas takes them as they are, on top (a revision)
    const L = S.vl, order = L.state.order.filter(id => ids.has(id));
    const del = order.map(id => core.makeEntry(id, 'DEL', []));
    const add = order.map(id => { const g = L.state.segs[id]; return core.makeEntry(id, 'NEW', [g.x, g.y, g.w, g.h, 'src:' + g.src]); });
    let next;
    try { next = core.validateEntries(S.revs.work, add, { recipes: S.model.recipes }); } catch (e) { return toast(_t('rejected: {0}', e.message)); }
    L.push(L.validate(L.state, del), del); S.revs.push(next, add);
    pruneSel(); schedule();
    toast(_t('{0} virtual segment(s) made common: commit to send them', order.length));
  }

  /* ---------------- tools ---------------- */
  const TOOLS = {
    draw: 'draw', erase: 'erase', modify: 'modify', src: 'line src', dst: 'line dst', cont: 'continuous line',
    select: 'select', selectAdd: 'select +', create: 'create segment (2 corners)', resize: 'resize (new bottom-right)',
    position: 'position (new top-left)', duplicate: 'duplicate (tap target)', text: 'text (tap top-left)',
    graph: 'place graph (2 corners)', vcreate: 'virtual segment (2 corners)', vpos: 'viewport top-left (tap)', snippet: 'place snippet (tap top-left)', shape: 'shape', attach: 'place attachment (tap top-left)', extract: 'extract segment (2 corners)',
  };
  /** Status label of the current tool; the shape tool names its shape and the point it waits for. */
  const INKING = { draw: 1, erase: 1, modify: 1, src: 1, dst: 1, cont: 1, shape: 1, text: 1 };
  function toolLabel(short) {
    const into = INKING[S.tool] && !explicitSel().length && autoDefault() && (S.tool === 'erase' ? curState().segs[DEFAULT_SEG] || preMergeLive().length : cfg.inkTarget === 'auto') ? ' → ' + _t('default segment') : '';
    return baseToolLabel(short) + (into || (INKING[S.tool] && virtualSel() ? ' → ' + _t('virtual segment') : ''));
  }
  function baseToolLabel(short) {
    if (S.tool !== 'shape') return _t(TOOLS[S.tool]);
    const K = Shapes.KINDS[cfg.shape.kind], n = S.points.pick.length;
    if (short) return _t('shape: {0}', _t(K.label));
    return _t('shape: {0}', _t(K.label) + (cfg.shape.kind === 'angle' ? ' ' + fmtAngle() : '')) + ' · ' + _t('point {0}/{1}: {2}', n + 1, K.steps.length, _t(K.steps[n]));
  }
  const fmtAngle = () => { const v = +cfg.shape.angle.toFixed(4); return cfg.shape.unit === 'rad' ? `${v} rad` : `${v}°`; };
  const CONTINUOUS = { draw: 1, erase: 1, modify: 1 };
  function setTool(t) {
    if (S.tool === 'cont' && t !== 'cont') finishCont();
    if (S.tool === 'vpos' && t !== 'vpos' && S.vpPick) { S.viewport = S.vpPick.prev; S.vpPick = null; toast(_t('viewport placement cancelled')); }
    S.tool = t; S.points.pick = []; S.menu.length = 0; schedule();
  }
  function finishCont() {
    const pts = S.points.cont.slice(); S.points.cont = [];
    if (pts.length >= 2) enqueue(() => inkAdd([pts], cfg.lineR, 0, cfg.color));
  }
  function drawLines() {
    const { src, dst } = S.points;
    if (!src.length || !dst.length) { toast(_t('need at least one src and one dst point')); return; }
    const polys = []; for (const a of src) for (const b of dst) polys.push([a, b]);
    enqueue(async () => {
      await inkAdd(polys, cfg.lineR, 0, cfg.color);
      toast(_t('{0} line(s) drawn', polys.length));
      if (cfg.autoClearLines) { S.points.src = []; S.points.dst = []; }
    });
  }
  function tap(x, y) {
    const st = curState();
    const P = clampPt([x, y]);
    switch (S.tool) {
      case 'vpos': placeViewport(P); break;
      case 'src': S.points.src.push(P); break;
      case 'dst': S.points.dst.push(P); break;
      case 'cont': S.points.cont.push(P); break;
      case 'shape': {
        S.points.pick.push(P);
        const kind = cfg.shape.kind;
        if (S.points.pick.length < Shapes.KINDS[kind].steps.length) break;
        const pts = S.points.pick; S.points.pick = [];
        let polys;
        try { polys = Shapes.build(kind, pts, cfg.shape); } catch (e) { toast(e.message); break; }
        enqueue(() => inkAdd(polys, cfg.lineR, 0, cfg.color));
        break;
      }
      case 'select': {
        const id = hitSegment(st, x, y);
        if (id && !isV(id) && virtualSel()) { toast(_t('a virtual segment is selected: unselect it to select a common segment')); break; }
        S.sel = id ? [id] : []; S.selHidden.clear(); break;
      }
      case 'selectAdd': {
        const id = hitSegment(st, x, y); if (!id) break;
        const cur = explicitSel();
        if (cur.length && cur.indexOf(id) < 0 && isV(id) !== isV(cur[0])) { toast(isV(cur[0]) ? _t('a virtual segment is selected: unselect it to select a common segment') : _t('virtual and common segments cannot be selected together')); break; }
        const k = S.sel.indexOf(id); k >= 0 ? S.sel.splice(k, 1) : S.sel.push(id); S.selHidden.delete(id); break;
      }
      case 'create': case 'vcreate': case 'graph': case 'extract': {
        S.points.pick.push(P);
        if (S.points.pick.length < 2) break;
        const [a, b] = S.points.pick; S.points.pick = [];
        const x0 = Math.min(a[0], b[0]), y0 = Math.min(a[1], b[1]), w = Math.max(1, Math.abs(a[0] - b[0])), h = Math.max(1, Math.abs(a[1] - b[1]));
        if (S.tool === 'create') enqueue(() => addFreeSegment(x0, y0, core.blankRaster(w, h), true));
        else if (S.tool === 'vcreate') enqueue(() => addFreeSegment(x0, y0, core.blankRaster(w, h), true, true));
        else if (S.tool === 'extract') enqueue(() => extractArea(x0, y0, w, h));
        else enqueue(() => placeGraph(x0, y0, w, h));
        break;
      }
      case 'resize': case 'position': case 'duplicate': {
        const p = primary(); if (!p) { toast(_t('select a segment first')); break; }
        const g = st.segs[p];
        if (S.tool === 'resize') applyLocal([core.makeEntry(p, 'RSZ', [Math.max(1, P[0] - g.x), Math.max(1, P[1] - g.y)])]);
        else if (S.tool === 'position') applyLocal([core.makeEntry(p, 'POS', P)]);
        else { const nid = core.randomId('s'); if (applyLocal([core.makeEntry(nid, 'DUP', [p, P[0], P[1]])])) S.sel = [nid]; }
        break;
      }
      case 'text': {
        const preset = S.textPreset; S.textPreset = null;
        openKeyboard(_t('text'), preset || '', v => { if (v) enqueue(() => placeText(P[0], P[1], v)); });
        break;
      }
      case 'attach': enqueue(() => placeAttachment(P)); break;
      case 'snippet': {
        if (!S.snippet) { toast(_t('choose a snippet first')); break; }
        const sn = S.snippet;
        enqueue(async () => { applyLocal([await newEntry(core.randomId('s'), P[0], P[1], null, sn.bytes)]); });
        break;
      }
    }
    schedule();
  }
  async function placeText(x, y, text) {
    const size = cfg.textSize, font = `${size}px system-ui, -apple-system, "Segoe UI", sans-serif`;
    const m = document.createElement('canvas').getContext('2d'); m.font = font;
    const w = Math.ceil(m.measureText(text).width) + 6, h = Math.ceil(size * 1.35);
    const r = makeRaster({ x: 0, y: 0, w, h }, g => { g.font = font; g.fillStyle = cfg.color; g.textBaseline = 'top'; g.fillText(text, 3, size * 0.12); });
    const nid = core.randomId('t'), into = inkInto();
    inkPlace([await newEntry(nid, x, y, r)], nid, into);
  }
  async function placeGraph(x, y, w, h) {
    const c = S.calc;
    const r = makeRaster({ x: 0, y: 0, w, h }, g => Calc.renderGraph(g, w, h, { expr: c.fx, angle: c.angle, xr: c.xr, yr: c.yr, integ: c.integ, ab: c.ab, color: cfg.color === '#111111' ? '#d6336c' : cfg.color }));
    await addFreeSegment(x, y, r, false);
  }
  function segOp(op) {
    const st = curState();
    const sel = S.sel.filter(id => st.segs[id]);
    if (op === 'DEL') { if (!sel.length) return toast(_t('nothing selected')); applyLocal(sel.map(id => core.makeEntry(id, 'DEL', []))); S.sel = []; }
    else { if (sel.length < 2) return toast(_t('select a target and at least one more segment')); applyLocal([core.makeEntry(sel[0], op, sel.slice(1))]); S.sel = [sel[0]]; }
    S.menu.length = 0; schedule();
  }
  function clearCanvas() {
    const st = curState();
    if (!st.order.length) return toast(_t('canvas already empty'));
    applyLocal(st.order.slice().reverse().map(id => core.makeEntry(id, 'DEL', [])));
    toast(_t('canvas cleared (undoable in history)'));
  }
  function clearInput() {
    S.points = { src: [], dst: [], cont: [], pick: [] }; S.stroke = null; S.trail = []; S.flipMarks = null;
    if (hasPending()) {
      if (S.canvasId === 'local') { S.revs.discard(); pruneSel(); }
      else enqueue(async () => { const p = await api('GET', `/api/canvases/${encodeURIComponent(S.canvasId)}`); if (p.version === S.model.version && p.id === S.canvasId) { S.revs.discard(); pruneSel(); } else loadPayload(p); });
      toast(_t('discarded uncommitted changes'));
    } else toast(_t('point buffers cleared'));
    STORE.set('stash', null);
    schedule();
  }

  /* ---------------- exchange: export / import ----------------
   * Export (canvas, segment, snippet): .skbd / .sbml come from the server; png / jpeg / webp / pdf are rendered here
   * from the same committed data (canvas: the server's render.png; segment / snippet: its raster). Uncommitted
   * changes are not included, except the virtual segments (never committed) in a canvas .skbd / .sbml. Import takes .skbd / .sbml only (canvas file -> new canvas, segment or snippet file ->
   * snippet); png / jpeg / webp / pdf come in only as an attachment segment: a preview raster (the image, or a card for
   * a PDF) placed like a snippet, with the original kept on the server (see server.js "exchange").
   */
  const FORMATS = ['skbd', 'sbml', 'png', 'jpeg', 'webp', 'pdf'];
  const FMT_LABEL = { skbd: '.skbd   sboard file (JSON) — re-importable', sbml: '.sbml   sboard file (XML) — re-importable', png: '.png   image', jpeg: '.jpg   image', webp: '.webp   image', pdf: '.pdf   document' };
  const fileExt = f => f === 'jpeg' ? 'jpg' : f;
  const fmtSize = n => n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KiB' : (n / 1048576).toFixed(1) + ' MiB';
  function needServer() { if (!S.online || S.canvasId === 'local') throw new Error(_t('export / import need the server (this pad is offline)')); }
  function saveFile(name, blob) {
    const url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  async function fetchFile(p) {
    const r = await fetch(cfg.server.replace(/\/$/, '') + p, { headers: instHeaders({}) });
    if (!r.ok) { const d = await r.json().catch(() => ({})); throw new Error(d.error || _t('HTTP {0}', r.status)); }
    return r.blob();
  }
  /** Opens the file chooser (must run inside the tap); resolves only when a file was chosen. */
  function chooseFile(accept, then) {
    const inp = document.createElement('input'); inp.type = 'file'; inp.accept = accept;
    inp.onchange = () => { const f = inp.files[0]; if (f) enqueue(() => then(f)); };
    inp.click();
  }
  async function canvasFromImage(blob) {
    const bmp = await createImageBitmap(blob), cv = document.createElement('canvas');
    cv.width = bmp.width; cv.height = bmp.height; cv.getContext('2d').drawImage(bmp, 0, 0);
    return cv;
  }
  /** A canvas element as an image file; jpeg and pdf get white under transparent pixels. pdf = one page at 96 dpi. */
  async function encodeImage(cv, fmt) {
    if (fmt === 'jpeg' || fmt === 'pdf') {
      const w = document.createElement('canvas'); w.width = cv.width; w.height = cv.height;
      const g = w.getContext('2d'); g.fillStyle = '#ffffff'; g.fillRect(0, 0, w.width, w.height); g.drawImage(cv, 0, 0); cv = w;
    }
    if (fmt === 'pdf') {
      const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data, rgb = new Uint8Array(cv.width * cv.height * 3);
      for (let i = 0, j = 0; i < d.length; i += 4, j += 3) { rgb[j] = d[i]; rgb[j + 1] = d[i + 1]; rgb[j + 2] = d[i + 2]; }
      const deflated = new Uint8Array(await new Response(new Blob([rgb]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
      return new Blob([X.pdfFromRGB(cv.width, cv.height, deflated)], { type: X.MIME.pdf });
    }
    const blob = await new Promise(res => cv.toBlob(res, X.MIME[fmt], 0.92));
    if (!blob || blob.type !== X.MIME[fmt]) throw new Error(_t('this browser cannot write {0} images', fmt));
    return blob;
  }
  const rasterImage = async (b64, fmt) => encodeImage(UI.canvasFromRaster(await UI.decodeBlob(core.b64decode(b64))), fmt);
  const pendingNote = () => hasPending() ? ' (' + _t('uncommitted changes not included') + ')' : '';
  /**
   * .skbd / .sbml of the canvas: the server runs the source GC and puts the sources of the committed state's common and
   * default segments into the file's segmentSources metadata; this pad adds its virtual segments (never committed, so
   * only here) as they are now, with their sources. A virtual segment's derived raster goes in by its content (an n…
   * source id): the canvas it is imported into has no recipe for it.
   */
  async function addVirtual(doc) {
    const w = S.vl && S.vl.state, ids = w ? w.order.slice() : [];
    if (!ids.length) return 0;
    const ss = doc.segmentSources = Object.assign({ common: {}, default: {} }, doc.segmentSources, { virtual: {} });
    const virtual = { order: [], segs: {} }, as = new Map();
    for (const id of ids) {
      const g = w.segs[id];
      if (!as.has(g.src)) {
        const own = g.src[0] === 'n' && (S.pendingBlobs.get(g.src) || cache.bytes.get(g.src));
        const bytes = own || await UI.encodeRaster(await cache.raster(g.src)), sid = core.sourceIdForBlob(bytes);
        as.set(g.src, sid); doc.sources[sid] = core.b64encode(bytes);
      }
      const sid = as.get(g.src);
      virtual.order.push(id); virtual.segs[id] = { src: sid, x: g.x, y: g.y, w: g.w, h: g.h }; ss.virtual[id] = sid;
      if (S.vobjs[g.src]) virtual.segs[id].vobj = JSON.stringify(S.vobjs[g.src]); // a virtual segObj's record (its file is not in the file)
    }
    doc.virtual = virtual;
    return ids.length;
  }
  /** A canvas file's virtual segments, the virtual layer of the canvas it was just imported into. */
  async function restoreVirtual(doc) {
    const v = doc && doc.virtual, R = S.revs;
    if (!v || !Array.isArray(v.order) || !v.order.length || !S.vl.empty) return 0;
    const segs = {}, order = [], int = n => Number.isInteger(n) && Math.abs(n) <= 1e7;
    for (const id of v.order) {
      const g = v.segs[id];
      if (!/^[A-Za-z0-9_-]{1,32}$/.test(id) || id === DEFAULT_SEG || R.base.segs[id] || segs[id] || !g || !int(g.x) || !int(g.y) || !int(g.w) || !int(g.h) || g.w < 1 || g.h < 1) continue;
      let bytes;
      try { bytes = core.b64decode(doc.sources[g.src] || ''); if (core.sourceIdForBlob(bytes) !== g.src) continue; await UI.decodeBlob(bytes); } catch (e) { continue; }
      cache.putBytes(g.src, bytes);
      segs[id] = { src: g.src, x: g.x, y: g.y, w: g.w, h: g.h }; order.push(id);
      if (typeof g.vobj === 'string') { try { const r = cleanVobj(JSON.parse(g.vobj)); if (r) S.vobjs[g.src] = r; } catch (e) { /* a card only */ } }
    }
    if (!order.length) return 0;
    S.vl.reset({ segs, order }); saveVobjs();
    stash(); schedule();
    return order.length;
  }
  function exportCanvas(fmt) {
    enqueue(async () => {
      needServer();
      const id = S.canvasId, base = `/api/canvases/${encodeURIComponent(id)}`, doc = X.DOC_FORMATS.indexOf(fmt) >= 0;
      let blob, nv = 0;
      if (doc && S.vl && S.vl.ids.length) {
        const d = X.decode(await (await fetchFile(`${base}/export?format=skbd`)).text());
        nv = await addVirtual(d);
        blob = new Blob([X.encode(d, fmt)], { type: X.MIME[fmt] });
      } else blob = doc ? await fetchFile(`${base}/export?format=${fmt}`)
        : fmt === 'png' ? await fetchFile(`${base}/render.png?max=${core.LIMITS.RENDER_MAX}`)
          : await encodeImage(await canvasFromImage(await fetchFile(`${base}/render.png?max=${core.LIMITS.RENDER_MAX}`)), fmt);
      saveFile(`${id}.${fileExt(fmt)}`, blob);
      toast(_t('exported {0}.{1}{2}', id, fileExt(fmt), pendingNote()) + (nv ? ' · ' + _t('{0} virtual segment(s) included', nv) : ''));
    });
  }
  function exportSegment(seg, fmt) {
    enqueue(async () => {
      needServer();
      const base = `/api/canvases/${encodeURIComponent(S.canvasId)}`;
      if (fmt === 'original') {
        const a = attachmentOf(seg); if (!a) throw new Error(_t('{0} is not an attachment', seg));
        saveFile(a.name, await fetchFile(`${base}/attachments/${a.src}`)); return toast(_t('saved {0}', a.name));
      }
      const url = `${base}/segments/${encodeURIComponent(seg)}/export`;
      const blob = X.DOC_FORMATS.indexOf(fmt) >= 0 ? await fetchFile(`${url}?format=${fmt}`)
        : await rasterImage(JSON.parse(await (await fetchFile(`${url}?format=skbd`)).text()).raster, fmt);
      const name = `${S.canvasId}_${seg}.${fileExt(fmt)}`;
      saveFile(name, blob); toast(_t('exported {0}{1}', name, pendingNote()));
    });
  }
  function exportSnippet(sn, fmt) {
    enqueue(async () => {
      needServer();
      const q = sess() ? `store=${encodeURIComponent(sn.store)}` : '', enc = encodeURIComponent(sn.name);
      const blob = X.DOC_FORMATS.indexOf(fmt) >= 0 ? await fetchFile(`/api/snippets/${enc}/export?format=${fmt}${q ? '&' + q : ''}`)
        : await rasterImage(core.b64encode(await apiBin(`/api/snippets/${enc}${q ? '?' + q : ''}`)), fmt);
      saveFile(`${sn.name}.${fileExt(fmt)}`, blob); toast(_t('exported {0}.{1}', sn.name, fileExt(fmt)));
    });
  }
  /** The attachment a segment shows (committed or not): only while it still has the original's preview source. */
  function attachmentOf(seg) {
    const g = curState().segs[seg], a = g && S.attachments[g.src];
    return a ? Object.assign({ src: g.src }, a) : null;
  }
  /** One chooser for everything: sboard files are imported, images and PDF become attachments (decided by content). */
  function importFile(accept) {
    if (!S.online || S.canvasId === 'local') return toast(_t('import needs the server (this pad is offline)'));
    chooseFile(accept, async file => {
      const bytes = new Uint8Array(await file.arrayBuffer()), mime = X.sniff(bytes);
      if (mime && X.ATTACH_MIMES.indexOf(mime) >= 0) return prepareAttachment(file.name, mime, bytes);
      if (mime || X.media(bytes)) return toast(S.segObj ? _t('{0} comes in as a segObj (exchange → segObj → add segObj)', file.name) : _t('{0} can only be a segObj, on a canvas made with segObj support', file.name));
      const text = new TextDecoder().decode(bytes);
      const r = await api('POST', '/api/import', { data: text });
      if (r.kind !== 'canvas') return toast(_t('imported {0} as snippet "{1}" — segment → from snippet to place it', r.from, r.name));
      toast(_t('imported {0} as canvas {1}', r.from, r.id));
      if (hasPending() && !(await commit(true))) return; // refused: stay here; the new canvas is under canvas → load
      loadPayload(await api('GET', `/api/canvases/${encodeURIComponent(r.id)}`)); S.menu.length = 0;
      let doc = null; try { doc = X.decode(text); } catch (e) { /* the server read it; nothing more here */ }
      const nv = await restoreVirtual(doc); // the server keeps no virtual segments: the file's come back on this pad
      if (nv) toast(_t('imported {0} as canvas {1}', r.from, r.id) + ' · ' + _t('{0} virtual segment(s) included', nv));
    });
  }
  /* ---------------- segObj (segment objects) ----------------
   * On a canvas made with segObj support a file can take a segment's place: the segment shows a card (a square with the
   * kind's icon, the file name and its size), the server keeps the file with the card's source id (POST .../objects).
   * A segObj segment can be moved, duplicated, ordered and deleted, but never merged, subtracted, captured or resized
   * (core: ctx.sealed), and new ink never goes into it. Images and text so far. */
  const isObjSrc = src => !!(S.attachments[src] && S.attachments[src].obj) || !!S.vobjs[src];
  const isObjSeg = id => { const g = id && work().segs[id]; return !!(g && isObjSrc(g.src)); };
  function objectOf(seg) { const a = attachmentOf(seg); return a && a.obj ? a : null; }
  const objKind = mime => X.OBJ_TYPES[mime] || 'file';
  /**
   * Virtual segObjs: a file in no segObj format, or over the canvas's segObj limit, gets a card on this pad's virtual
   * layer (never committed). Its record { name, mime, size, hash, vid?, canvas?, rev?, path? } is kept by this pad (the
   * client data, item vobjs, per canvas: the data storage model decides where), keyed by the card's source id. The file
   * itself is either kept on the server (vid: unversioned, replaceable, downloaded by hand) or only on this device. A
   * card opens a file this pad has linked (downloaded or chosen here, checked by its hash); path is where the user says
   * it lives on this device (a browser cannot open a path by itself).
   */
  function vobjOf(seg) { const g = seg && work().segs[seg], v = g && S.vobjs[g.src]; return v ? Object.assign({ src: g.src }, v) : null; }
  function vobjsFor(id) { const all = STORE.get('vobjs'); return Object.assign({}, all && all[id]); }
  /** the records the virtual layer still uses (its overlay snapshot, its log, its state) into the client data */
  function saveVobjs() {
    if (!S.canvasId) return;
    const used = new Set(), L = S.vl;
    if (L) {
      for (const st of [L.snap, L.state]) for (const id of st.order) used.add(st.segs[id].src);
      for (const step of L.steps) for (const e of step.entries) if (e.op === 'NEW' && /^src:/.test(e.params[4])) used.add(e.params[4].slice(4));
    }
    const keep = {}; for (const src in S.vobjs) if (used.has(src)) keep[src] = S.vobjs[src];
    S.vobjs = keep;
    const all = Object.assign({}, STORE.get('vobjs'));
    if (Object.keys(keep).length) all[S.canvasId] = keep; else delete all[S.canvasId];
    STORE.set('vobjs', all);
  }
  /** a record as kept (also from a file or the server's list): null when it is not one */
  function cleanVobj(v) {
    if (!v || typeof v !== 'object' || !/^[0-9a-f]{16}$/.test(v.hash)) return null;
    const r = { name: String(v.name || 'file').replace(/[\\/\x00-\x1f]+/g, '_').slice(0, 200), mime: /^[a-z]+\/[a-z0-9.+-]{1,80}$/.test(v.mime) ? v.mime : 'application/octet-stream',
      size: Number.isSafeInteger(v.size) && v.size >= 0 ? v.size : 0, hash: v.hash };
    if (/^v[a-z0-9]{12}$/.test(v.vid) && typeof v.canvas === 'string' && /^[^/]{1,80}$/.test(v.canvas)) Object.assign(r, { vid: v.vid, canvas: v.canvas, rev: Number.isSafeInteger(v.rev) && v.rev > 0 ? v.rev : 1 });
    if (typeof v.path === 'string' && v.path) r.path = v.path.slice(0, 1000);
    return r;
  }
  /** core.hashBytes of a file, read in parts (a large file is never whole in memory) */
  async function hashFile(blob) {
    const h = core.hasher(), step = 8 << 20;
    for (let o = 0; o < blob.size; o += step) h.update(new Uint8Array(await blob.slice(o, o + step).arrayBuffer()));
    return h.digest();
  }
  /** a file's type: a segObj type when its first bytes or its name say so, else what the browser says */
  function fileMime(head, name, type) {
    const s = X.sniff(head) || (X.media(head) || [])[0];
    if (s) { const n = X.mimeByName(name); return n && X.OBJ_TYPES[n] === X.OBJ_TYPES[s] ? n : s; }
    return X.mimeByName(name) || (/^[a-z]+\/[a-z0-9.+-]{1,80}$/.test(type || '') && type !== 'application/octet-stream' ? type : 'application/octet-stream');
  }
  /** the type a file is shown or opened with here: media and PDF as they are, text as plain text, anything else only
   *  as a download (a page or a script in a file must never run as this site) */
  const safeType = mime => { const k = objKind(mime); return k === 'text' ? 'text/plain;charset=utf-8' : k === 'file' ? 'application/octet-stream' : mime; };
  function addObject() {
    if (!S.online || S.canvasId === 'local') return toast(_t('import needs the server (this pad is offline)'));
    if (!S.segObj) return toast(_t('this canvas has no segObj support (canvas → new canvas, segObj on)'));
    chooseFile('', async file => {
      const max = S.segObj.maxBytes;
      if (!file.size) return toast(_t('a segObj cannot be empty'));
      if (file.size <= max) {
        const bytes = new Uint8Array(await file.arrayBuffer()), mime = X.objectMime(bytes, file.name);
        if (mime) {
          S.attach = { name: file.name, mime, bytes, obj: X.OBJ_TYPES[mime], raster: objectCard({ name: file.name, mime, size: bytes.length, hash: core.hashBytes(bytes) }) };
          setTool('attach'); return toast(_t('tap the top-left corner for {0} ({1}×{2})', file.name, S.attach.raster.w, S.attach.raster.h));
        }
      }
      openMenu(virtualChoice(file, file.size > max ? _t('over this canvas\'s segObj limit ({0})', fmtSize(max)) : _t('not a segObj format')));
    });
  }
  /** a file that can only be a virtual segObj: keep it on the server too, or on this device only */
  const virtualChoice = (file, why) => () => ({
    title: _t('{0}: {1} · it can be a virtual segObj', file.name, why), layout: 'wide', items: [
      it(('◀  ' + _t('back')), back),
      it(_t('keep it on the server   other pads can download it'), () => { back(); enqueue(() => uploadVobj(file)); }),
      it(_t('this device only   the card opens the file here'), () => { back(); enqueue(() => localVobj(file)); }),
    ],
  });
  /** a file to the server's copies of this canvas (raw body, streamed by the browser) -> the record */
  async function sendVobj(file, vid) {
    const r = await fetch(cfg.server.replace(/\/$/, '') + `/api/canvases/${encodeURIComponent(vid ? vid.canvas : S.canvasId)}/vobjs${vid ? '/' + vid.vid : ''}`,
      { method: 'POST', headers: instHeaders({ 'X-SB-Name': encodeURIComponent(file.name || 'file'), 'Content-Type': 'application/octet-stream' }), body: file });
    const d = await r.json().catch(() => ({}));
    if (r.status === 401) { S.authNeeded = true; schedule(); }
    if (!r.ok) throw new Error(d.error || _t('HTTP {0}', r.status));
    return cleanVobj(d);
  }
  async function uploadVobj(file) {
    needServer();
    toast(_t('sending {0} ({1})…', file.name, fmtSize(file.size)));
    placeVobj(await sendVobj(file), file);
  }
  async function localVobj(file) {
    const head = new Uint8Array(await file.slice(0, 64).arrayBuffer());
    placeVobj({ name: String(file.name || 'file').slice(0, 200), mime: fileMime(head, file.name, file.type), size: file.size, hash: await hashFile(file) }, file);
  }
  /** a virtual segObj's card waits for the tap that places it (placeAttachment); file: what it opens here, if any */
  function placeVobj(rec, file) {
    S.attach = { vobj: rec, file: file || null, raster: objectCard(Object.assign({ virtual: rec.vid ? 'server' : 'local' }, rec)) };
    setTool('attach'); toast(_t('tap the top-left corner for {0} ({1}×{2})', rec.name, S.attach.raster.w, S.attach.raster.h));
  }
  /** a virtual segObj's card again for a changed record (a replaced or newly downloaded file): DEL + NEW with the same
   *  id where it is, on the virtual layer -> the card's source id */
  async function recard(seg, rec) {
    const g = work().segs[seg];
    const raster = objectCard(Object.assign({ virtual: rec.vid ? 'server' : 'local' }, rec)), rb = await UI.encodeRaster(raster), src = core.sourceIdForBlob(rb);
    S.vobjs[src] = rec;
    if (src !== g.src && !applyLocal([core.makeEntry(seg, 'DEL', []), await newEntry(seg, g.x, g.y, raster, rb)], true)) throw new Error(_t('the segObj could not be changed'));
    saveVobjs();
    return src;
  }
  /** the server copy into a file (saved by hand: the browser's download); the card then opens it here */
  async function downloadVobj(seg) {
    const v = vobjOf(seg); if (!v || !v.vid) return toast(_t('{0} is on this device only', seg));
    needServer();
    const r = await fetch(cfg.server.replace(/\/$/, '') + `/api/canvases/${encodeURIComponent(v.canvas)}/vobjs/${v.vid}`, { headers: instHeaders({}) });
    if (!r.ok) { const d = await r.json().catch(() => ({})); throw new Error(d.error || _t('HTTP {0}', r.status)); }
    const blob = await r.blob(), rev = Number(r.headers.get('X-SB-Rev')) || v.rev, hash = r.headers.get('X-SB-Hash') || await hashFile(blob);
    saveFile(v.name, blob);
    let src = v.src;
    if (hash !== v.hash || rev !== v.rev) { // replaced on the server since this card was made: the card follows
      const rec = Object.assign({}, S.vobjs[v.src], { hash, rev, size: blob.size });
      src = await recard(seg, rec); toast(_t('{0} was replaced on the server (rev {1}): the card shows it now', v.name, rev));
    } else toast(_t('downloaded {0} · open segObj opens it here now', v.name));
    S.vobjFiles.set(src, blob);
  }
  /** a file on this device for a card (after a download, or another session): only the same content */
  function linkVobj(seg) {
    const v = vobjOf(seg); if (!v) return;
    chooseFile('', async file => {
      if (file.size !== v.size || await hashFile(file) !== v.hash) return toast(_t('{0} is not the file this card shows (its content differs)', file.name));
      S.vobjFiles.set(v.src, file); toast(_t('linked {0} · open segObj opens it here now', file.name));
    });
  }
  /** a new file for a server copy (the same vid, rev + 1; the old file is gone): the card follows */
  function replaceVobj(seg) {
    const v = vobjOf(seg); if (!v || !v.vid) return;
    chooseFile('', async file => {
      if (!file.size) return toast(_t('a segObj cannot be empty'));
      const rec = await sendVobj(file, v); if (v.path) rec.path = v.path;
      S.vobjFiles.set(await recard(seg, rec), file);
      toast(_t('replaced {0} on the server (rev {1})', rec.name, rec.rev));
    });
  }
  function setVobjPath(seg) {
    const v = vobjOf(seg); if (!v) return;
    openKeyboard(_t('where {0} is on this device', v.name), v.path || '', val => {
      const r = S.vobjs[v.src]; if (!r) return;
      val = String(val || '').trim().slice(0, 1000); if (val) r.path = val; else delete r.path;
      saveVobjs(); toast(val ? _t('path of {0}: {1}', v.name, val) : _t('path of {0} cleared', v.name));
    });
  }
  /** the device's own app for a linked file (a new tab: the browser shows it or hands it to its app) */
  function openVobjApp(seg) {
    const v = vobjOf(seg); if (!v) return;
    const f = S.vobjFiles.get(v.src);
    if (!f) return toast(v.path ? _t('{0} is not linked here yet: link the file at {1}', v.name, v.path) : _t('{0} is not linked here yet: download it or link the file', v.name));
    const url = URL.createObjectURL(new Blob([f], { type: safeType(v.mime) }));
    if (objKind(v.mime) === 'file') saveFile(v.name, f); else window.open(url, '_blank', 'noopener');
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  /** the server's copies of this canvas: put a card on this pad, download, delete */
  function serverVobjs() {
    needServer();
    enqueue(async () => {
      const list = await api('GET', `/api/canvases/${encodeURIComponent(S.canvasId)}/vobjs`);
      S.vobjMax = list.max;
      openMenu(() => ({
        title: _t('virtual segObjs on the server · {0}', list.items.length), layout: 'wide', items: [it(('◀  ' + _t('back')), back)].concat(
          list.items.map(v => it(`${v.name}   ${fmtSize(v.size)} · rev ${v.rev}`, () => openMenu(() => ({
            title: v.name, layout: 'wide', items: [
              it(('◀  ' + _t('back')), back),
              it(_t('put a card here   a virtual segObj on this pad'), () => { S.menu.length = 0; const r = cleanVobj(v); if (r) placeVobj(r, null); }),
              it(_t('download   {0}', fmtSize(v.size)), () => enqueue(async () => saveFile(v.name, await fetchFile(`/api/canvases/${encodeURIComponent(v.canvas)}/vobjs/${v.vid}`)))),
              can('sys/segment') && it(_t('delete the server copy'), () => enqueue(async () => {
                await api('DELETE', `/api/canvases/${encodeURIComponent(v.canvas)}/vobjs/${v.vid}`);
                toast(_t('deleted the server copy of {0}', v.name)); S.menu.length = 0;
              })),
            ].filter(Boolean),
          })))),
          list.items.length ? [] : [it(_t('none yet'), null, { info: true })]),
      }));
    });
  }
  /** the card a segObj segment shows: a square with the kind's icon, the file name, its size and a mark of its content
   *  (the first hex digits of its hash), so two files of the same name and size never share a card (and a source id).
   *  A virtual segObj's card has a dashed edge and says where its file is (server / local). */
  function objectCard(o) {
    const n = 160, kind = objKind(o.mime), hash = o.hash, mark = hash.slice(0, 6);
    const r = makeRaster({ x: 0, y: 0, w: n, h: n }, g => {
      const dash = d => { if (g.setLineDash) g.setLineDash(d); };
      g.fillStyle = '#f8f9fa'; g.fillRect(1, 1, n - 2, n - 2);
      g.strokeStyle = '#868e96'; g.lineWidth = 2; if (o.virtual) dash([7, 5]); g.strokeRect(1, 1, n - 2, n - 2); dash([]);
      g.strokeStyle = '#495057'; g.fillStyle = '#495057'; g.lineWidth = 3;
      const page = () => { g.beginPath(); g.moveTo(54, 18); g.lineTo(96, 18); g.lineTo(108, 30); g.lineTo(108, 82); g.lineTo(54, 82); g.closePath(); g.stroke(); };
      if (kind === 'image') { // a picture frame with a sun and a hill
        g.strokeRect(44, 22, 72, 56);
        g.beginPath(); g.arc(98, 38, 7, 0, Math.PI * 2); g.fill();
        g.beginPath(); g.moveTo(47, 75); g.lineTo(70, 48); g.lineTo(86, 64); g.lineTo(96, 56); g.lineTo(113, 75); g.closePath(); g.fill();
      } else if (kind === 'audio') { // two notes on a beam
        g.beginPath(); g.ellipse(64, 70, 9, 7, -0.4, 0, Math.PI * 2); g.fill();
        g.beginPath(); g.ellipse(102, 62, 9, 7, -0.4, 0, Math.PI * 2); g.fill();
        g.fillRect(70, 30, 4, 40); g.fillRect(108, 22, 4, 40);
        g.beginPath(); g.moveTo(70, 30); g.lineTo(112, 22); g.lineTo(112, 32); g.lineTo(70, 40); g.closePath(); g.fill();
      } else if (kind === 'video') { // a frame with a play mark
        g.strokeRect(40, 24, 80, 54);
        g.beginPath(); g.moveTo(72, 36); g.lineTo(96, 51); g.lineTo(72, 66); g.closePath(); g.fill();
      } else if (kind === 'pdf') { // a page with a PDF band
        page(); g.fillStyle = '#e03131'; g.fillRect(58, 46, 46, 18);
        g.fillStyle = '#ffffff'; g.font = '700 12px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('PDF', 81, 56);
      } else if (kind === 'text') { // a page with a folded corner and lines of text
        page();
        g.lineWidth = 2; for (let y = 38; y <= 70; y += 10) { g.beginPath(); g.moveTo(62, y); g.lineTo(100, y); g.stroke(); }
      } else { // any other file: a blank page
        page(); g.beginPath(); g.moveTo(96, 18); g.lineTo(96, 30); g.lineTo(108, 30); g.stroke();
      }
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillStyle = '#111111'; g.font = '600 14px system-ui, sans-serif';
      let t = o.name; while (t.length > 2 && g.measureText(t).width > n - 16) t = t.slice(0, -2) + '…';
      g.fillText(t, n / 2, 106);
      g.fillStyle = '#495057'; g.font = '12px system-ui, sans-serif';
      const ext = X.OBJ_EXT[o.mime] || (/[.]([a-z0-9]{1,8})$/i.exec(o.name) || [])[1] || kind;
      g.fillText(`${String(ext).toUpperCase()} · ${fmtSize(o.size)}`, n / 2, 128);
      g.fillStyle = '#868e96'; g.font = '10px ui-monospace, monospace';
      g.fillText('#' + mark + (o.virtual ? ' · ' + (o.virtual === 'server' ? _t('virtual · server') : _t('virtual · local')) : ''), n / 2, 146);
    });
    // the hash's 64 bits as a strip of pixels along the bottom edge, written into the raster itself: the card differs
    // with the content however the text above was drawn; a virtual card's strip is a shade lighter (never the same
    // card as a segObj of the same file)
    for (let b = 0; b < 64; b++) {
      const on = (parseInt(hash[b >> 2], 16) >> (3 - (b & 3))) & 1, o2 = ((n - 4) * n + 16 + b * 2) * 4;
      for (const k of [0, 4]) r.data.set(on ? (o.virtual === 'server' ? [52, 58, 64, 255] : o.virtual ? [95, 61, 196, 255] : [73, 80, 87, 255]) : [222, 226, 230, 255], o2 + k);
    }
    return r;
  }
  /** an over-limit message for a segObj file bigger than the canvas's limit now */
  const overLimit = o => !!(S.segObj && o.size > S.segObj.maxBytes);
  /** a text segObj into witmed: Shift+S with the same name saves it back to the segObj (saveObject) */
  async function editObject(seg) {
    const o = objectOf(seg); if (!o || o.obj !== 'text') return toast(_t('{0} is not a text segObj', seg));
    needServer();
    if (overLimit(o)) return openMenu(overLimitMenu(seg, o));
    if (witmedEd && !witmedEd.closed) return toast(_t('witmed is open: close it first (Shift+Q)'));
    const text = await (await fetchFile(`/api/canvases/${encodeURIComponent(S.canvasId)}/attachments/${o.src}`)).text();
    const dot = o.name.lastIndexOf('.');
    openWitmed({ name: dot > 0 ? o.name.slice(0, dot) : o.name, ext: dot > 0 ? o.name.slice(dot + 1) : (X.OBJ_EXT[o.mime] || 'txt'), text, save: t => saveObject(seg, t) });
  }
  /**
   * A text segObj's new content: a new file with a new card for the same segment (DEL + NEW with the same id, where it
   * is), like any other change of the canvas (it waits for the commit; undo takes it back). The old file stays as long
   * as the history needs its card.
   */
  async function saveObject(seg, text) {
    const g = work().segs[seg], o = objectOf(seg);
    if (!g || !o) throw new Error(_t('{0} is not on the canvas any more', seg));
    const bytes = new TextEncoder().encode(text);
    if (!bytes.length) throw new Error(_t('a segObj cannot be empty'));
    if (S.segObj && bytes.length > S.segObj.maxBytes) throw new Error(_t('{0} is over this canvas\'s segObj limit ({1})', o.name, fmtSize(S.segObj.maxBytes)));
    const raster = objectCard({ name: o.name, mime: o.mime, size: bytes.length, hash: core.hashBytes(bytes) }), rb = await UI.encodeRaster(raster), src = core.sourceIdForBlob(rb);
    const meta = await api('POST', `/api/canvases/${encodeURIComponent(S.canvasId)}/objects`, { src, name: o.name, mime: o.mime, b64: core.b64encode(bytes) });
    S.attachments[src] = { name: meta.name, mime: meta.mime, size: meta.size, obj: meta.obj };
    if (!applyLocal([core.makeEntry(seg, 'DEL', []), await newEntry(seg, g.x, g.y, raster, rb)], true)) throw new Error(_t('the segObj could not be changed'));
    schedule();
    return { note: _t('segObj {0}, commit to keep it', seg) };
  }
  /** a segObj over the canvas's limit now (the limit went down): only a virtual segObj of a downloaded copy opens it */
  const overLimitMenu = (seg, o) => () => ({
    title: _t('{0} is over this canvas\'s segObj limit now ({1})', o.name, fmtSize(S.segObj.maxBytes)), layout: 'wide', items: [
      it(('◀  ' + _t('back')), back),
      it(_t('download it as a virtual segObj   a card on this pad that opens the file'), () => { S.menu.length = 0; enqueue(() => objectToVirtual(seg)); }),
    ],
  });
  async function objectToVirtual(seg) {
    const o = objectOf(seg), g = work().segs[seg]; if (!o || !g) return;
    const blob = await fetchFile(`/api/canvases/${encodeURIComponent(S.canvasId)}/attachments/${o.src}`);
    saveFile(o.name, blob);
    const rec = { name: o.name, mime: o.mime, size: blob.size, hash: await hashFile(blob) };
    const raster = objectCard(Object.assign({ virtual: 'local' }, rec)), rb = await UI.encodeRaster(raster), src = core.sourceIdForBlob(rb), nid = core.randomId('o');
    const had = S.vobjs[src]; S.vobjs[src] = rec;
    if (!applyLocal([await newEntry(nid, g.x + 24, g.y + 24, raster, rb)], false, { virtual: true })) { if (!had) delete S.vobjs[src]; return; }
    S.vobjFiles.set(src, blob); saveVobjs(); S.sel = [nid];
    toast(_t('downloaded {0} as virtual segObj {1} (kept on this pad, never committed)', o.name, nid));
  }
  /** open a segObj: the file in a full-screen view over the pad (read-only). A virtual segObj opens the file linked here. */
  async function openObject(seg) {
    const v = vobjOf(seg);
    if (v) {
      const f = S.vobjFiles.get(v.src);
      if (!f) return toast(v.vid ? _t('download {0} first (segObj → download), or link the downloaded file', v.name) : _t('{0} is not linked here yet: link the file', v.name));
      return showObject(v, f);
    }
    const o = objectOf(seg); if (!o) return toast(_t('{0} is not a segObj', seg));
    needServer();
    if (overLimit(o)) return openMenu(overLimitMenu(seg, o));
    showObject(o, await fetchFile(`/api/canvases/${encodeURIComponent(S.canvasId)}/attachments/${o.src}`));
  }
  /** the view: images, audio, video and PDF by the browser's own players, text as text; anything else only to the
   *  device's app. Esc, ✕ or a tap outside closes. */
  async function showObject(o, blob) {
    const kind = objKind(o.mime), url = URL.createObjectURL(new Blob([blob], { type: safeType(o.mime) }));
    const box = document.createElement('div'); box.id = 'segobj-view';
    box.style.cssText = 'position:fixed;inset:0;z-index:60;background:rgba(0,0,0,.82);display:flex;flex-direction:column;align-items:center;justify-content:center;padding:16px;box-sizing:border-box';
    const bar = document.createElement('div'); bar.style.cssText = 'display:flex;gap:12px;align-items:center;color:#f1f3f5;font:14px system-ui,sans-serif;margin-bottom:10px;max-width:100%';
    const title = document.createElement('span'); title.textContent = `${o.name} · ${fmtSize(o.size)}`; title.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap';
    const btn = (t, label) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = t; if (label) b.setAttribute('aria-label', label); b.style.cssText = 'font:14px system-ui;padding:4px 10px;border-radius:6px;border:0;cursor:pointer;white-space:nowrap'; return b; };
    const app = btn(_t('open with this device\'s app')), close = btn('✕', _t('close'));
    app.onclick = () => { if (kind === 'file') saveFile(o.name, blob); else window.open(url, '_blank', 'noopener'); };
    bar.append(title, app, close); box.appendChild(bar);
    const fit = 'max-width:100%;max-height:calc(100% - 48px)';
    let view;
    if (kind === 'image') { view = document.createElement('img'); view.src = url; view.alt = o.name; view.style.cssText = fit + ';object-fit:contain;background:#fff'; }
    else if (kind === 'audio') { view = document.createElement('audio'); view.controls = true; view.src = url; view.style.cssText = 'width:min(100%,640px)'; }
    else if (kind === 'video') { view = document.createElement('video'); view.controls = true; view.src = url; view.style.cssText = fit + ';background:#000'; }
    else if (kind === 'pdf') { view = document.createElement('iframe'); view.src = url; view.title = o.name; view.style.cssText = 'width:min(100%,960px);height:calc(100% - 48px);border:0;background:#fff'; }
    else if (kind === 'text') {
      const cap = 4 << 20, part = blob.size > cap ? blob.slice(0, cap) : blob;
      view = document.createElement('pre'); view.textContent = await part.text() + (part !== blob ? '\n…' + _t('(the first {0} only: open with this device\'s app for the rest)', fmtSize(cap)) : ''); // shown as text, never as markup
      view.style.cssText = 'margin:0;max-width:min(100%,960px);width:100%;max-height:calc(100% - 48px);overflow:auto;background:#fff;color:#111;padding:14px;font:13px/1.45 ui-monospace,monospace;white-space:pre-wrap;box-sizing:border-box';
    } else {
      view = document.createElement('p'); view.textContent = _t('no view here for this kind of file: open it with this device\'s app');
      view.style.cssText = 'color:#f1f3f5;font:15px system-ui,sans-serif';
    }
    box.appendChild(view);
    const done = () => { box.remove(); if (view.pause) view.pause(); setTimeout(() => URL.revokeObjectURL(url), 60000); document.removeEventListener('keydown', key, true); };
    const key = e => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); done(); } }; // the pad's keys wait while it is open
    close.onclick = done; box.addEventListener('click', e => { if (e.target === box) done(); });
    document.addEventListener('keydown', key, true);
    document.body.appendChild(box); close.focus();
  }
  /** segObj: add one, and what the selected one can do (a segObj, or a virtual segObj) */
  const objectMenu = () => {
    const p = primary(), o = p && objectOf(p), v = p && vobjOf(p);
    return {
      title: _t('segObj'), layout: 'wide', items: [
        it(('◀  ' + _t('back')), back),
        it(_t('add segObj…   image, audio, video, text, pdf (any other file: virtual)'), addObject),
        o && it(_t('open segObj   {0}', o.name), () => enqueue(() => openObject(p))),
        o && o.obj === 'text' && self.SBWitmedUI && it(_t('edit segObj in witmed   {0}', o.name), () => enqueue(() => editObject(p))),
        o && it(_t('download   {0}  ({1})', o.name, fmtSize(o.size)), () => exportSegment(p, 'original')),
        v && it(_t('open segObj   {0}', v.name) + (S.vobjFiles.has(v.src) ? '' : '   ' + _t('(not linked here)')), () => enqueue(() => openObject(p))),
        v && it(_t('open with this device\'s app'), () => openVobjApp(p)),
        v && v.vid && it(_t('download   {0}  ({1})', v.name, fmtSize(v.size)), () => enqueue(() => downloadVobj(p))),
        v && it(_t('link the file on this device…'), () => linkVobj(p)),
        v && it(_t('path on this device   {0}', v.path || _t('(none)')), () => setVobjPath(p)),
        v && v.vid && it(_t('replace the server copy…   rev {0}', v.rev), () => replaceVobj(p)),
        it(_t('virtual segObjs on the server ▸'), serverVobjs),
      ].filter(Boolean),
    };
  };
  /** the segObj size limit of this canvas: presets */
  const segObjMenu = () => ({
    title: _t('segObj limit · {0}', fmtSize(S.segObj.maxBytes)), layout: 'wide', items: [it(('◀  ' + _t('back')), back)].concat(
      [1, 4, 16, 32, 64].map(mb => it(`${mb} MiB`, () => enqueue(async () => {
        const r = await api('POST', `/api/canvases/${encodeURIComponent(S.canvasId)}/segobj`, { maxBytes: mb * 1048576 });
        S.segObj = r.segObj; toast(_t('segObj limit set to {0}', fmtSize(r.segObj.maxBytes))); back();
      }), { active: S.segObj.maxBytes === mb * 1048576 }))),
  });
  /** Preview raster for an attachment: the image fitted into 60% of the canvas, or a card for a PDF. */
  async function prepareAttachment(name, mime, bytes) {
    let r;
    if (mime === X.MIME.pdf) r = pdfCard(name, bytes.length);
    else {
      let bmp;
      try { bmp = await createImageBitmap(new Blob([bytes], { type: mime })); } catch (e) { throw new Error(_t('cannot read {0} as {1}', name, mime)); }
      const sz = wsize(), k = Math.min(1, sz.w * 0.6 / bmp.width, sz.h * 0.6 / bmp.height);
      const w = Math.max(1, Math.round(bmp.width * k)), h = Math.max(1, Math.round(bmp.height * k));
      r = makeRaster({ x: 0, y: 0, w, h }, g => { g.imageSmoothingQuality = 'high'; g.drawImage(bmp, 0, 0, w, h); });
    }
    S.attach = { name, mime, bytes, raster: r };
    setTool('attach'); toast(_t('tap the top-left corner for {0} ({1}×{2})', name, r.w, r.h));
  }
  function pdfCard(name, size) {
    const w = 320, h = 96;
    return makeRaster({ x: 0, y: 0, w, h }, g => {
      g.fillStyle = '#ffffff'; g.fillRect(1, 1, w - 2, h - 2);
      g.strokeStyle = '#868e96'; g.lineWidth = 2; g.strokeRect(1, 1, w - 2, h - 2);
      g.fillStyle = '#e03131'; g.fillRect(14, 14, 52, 68);
      g.fillStyle = '#ffffff'; g.font = '700 17px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(_t('PDF'), 40, 48);
      g.textAlign = 'left'; g.fillStyle = '#111111'; g.font = '600 16px system-ui, sans-serif';
      let t = name; while (t.length > 2 && g.measureText(t).width > w - 96) t = t.slice(0, -2) + '…';
      g.fillText(t, 80, 38);
      g.fillStyle = '#495057'; g.font = '14px system-ui, sans-serif'; g.fillText(_t('{0} · attachment', fmtSize(size)), 80, 62);
    });
  }
  /** Upload the original (linked to the preview's source id), then add the preview as a new, unmerged segment. */
  async function placeAttachment(P) {
    const at = S.attach; if (!at) return toast(_t('choose a file first (exchange → attach file)'));
    if (at.vobj) { // a virtual segObj: a card on the virtual layer (its record and file stay on this pad)
      const rb = await UI.encodeRaster(at.raster), src = core.sourceIdForBlob(rb), nid = core.randomId('o'), had = S.vobjs[src];
      S.vobjs[src] = at.vobj;
      if (applyLocal([await newEntry(nid, P[0], P[1], at.raster, rb)], false, { virtual: true })) {
        if (at.file) S.vobjFiles.set(src, at.file);
        saveVobjs(); S.sel = [nid]; toast(_t('added virtual segObj {0} as {1} (kept on this pad, never committed)', at.vobj.name, nid));
      } else if (!had) delete S.vobjs[src];
      S.attach = null; S.tool = 'select'; return;
    }
    needServer();
    const bytes = await UI.encodeRaster(at.raster), src = core.sourceIdForBlob(bytes);
    const meta = await api('POST', `/api/canvases/${encodeURIComponent(S.canvasId)}/${at.obj ? 'objects' : 'attachments'}`, { src, name: at.name, mime: at.mime, b64: core.b64encode(at.bytes) });
    S.attachments[src] = Object.assign({ name: meta.name, mime: meta.mime, size: meta.size }, meta.obj ? { obj: meta.obj } : {});
    const nid = core.randomId(at.obj ? 'o' : 'a');
    if (applyLocal([await newEntry(nid, P[0], P[1], at.raster, bytes)])) { S.sel = [nid]; toast(at.obj ? _t('added segObj {0} as {1} (commit to keep it)', meta.name, nid) : _t('attached {0} as {1} (commit to keep it)', meta.name, nid)); }
    S.attach = null; S.tool = 'select';
  }
  const formatMenu = (title, go, extra) => () => ({
    title, layout: 'wide', items: [it(('◀  ' + _t('back')), back)].concat(extra || [], FORMATS.map(f => it(FMT_LABEL[f], () => go(f)))),
  });
  const exchangeMenu = () => {
    const p = primary(), att = p && attachmentOf(p);
    return {
      title: _t('export / import'), layout: 'wide', items: [
        it(('◀  ' + _t('back')), back),
        it((_t('export canvas {0}', S.canvasId) + ' ▸'), () => openMenu(formatMenu(_t('export canvas {0}', S.canvasId), exportCanvas))),
        it(p ? (_t('export segment {0}{1}', p, att ? ('  (' + _t('attachment') + ')') : '') + ' ▸') : _t('export segment ▸   (select one first)'), () => {
          if (!p) return toast(_t('select a segment first (segment → select)'));
          openMenu(formatMenu(_t('export segment {0}', p), f => exportSegment(p, f), att ? [it(_t('original file   {0}', att.name), () => exportSegment(p, 'original'))] : []));
        }),
        it((_t('export snippet') + ' ▸'), () => enqueue(async () => {
          const list = await api('GET', '/api/snippets');
          openMenu(() => ({
            title: _t('export which snippet'), layout: 'wide', items: [it(('◀  ' + _t('back')), back)].concat(
              list.map(sn => it(`${sn.name}   (${sn.w}×${sn.h})${sess() ? '   ' + sn.store : ''}`, () => openMenu(formatMenu(_t('export snippet {0}', sn.name), f => exportSnippet(sn, f))))),
              list.length ? [] : [it(_t('no snippets yet'), null, { info: true })]),
          }));
        })),
        it(_t('import file…   .skbd / .sbml → canvas or snippet'), () => importFile('.skbd,.sbml,application/json,application/xml,text/xml')),
        it(_t('attach file…   png / jpeg / webp / pdf → attachment'), () => importFile('.png,.jpg,.jpeg,.webp,.pdf,image/png,image/jpeg,image/webp,application/pdf')),
        S.segObj && it(_t('segObj ▸   files on the canvas'), () => openMenu(objectMenu)),
        att && !att.obj && it(_t('open original   {0}  ({1})', att.name, fmtSize(att.size)), () => exportSegment(p, 'original')),
      ].filter(Boolean),
    };
  };

  /* ---------------- history explorer ---------------- */
  /** The explorer reads one of two logs (spec: the explorer chooses the buffer): 'main' the canvas's history (the
   *  commit buffer's stops), or 'local' the virtual layer's own log (its steps, from its overlay snapshot). It starts
   *  on the layer's log when a virtual segment is selected; the ⇄ item switches. "set here" on the layer's log moves the
   *  layer's cursor (nothing is committed: the layer is never sent). */
  function enterExplorer() {
    S.menu.length = 0;
    const local = hasLayerLog() && virtualSel();
    enqueue(async () => {
      if (hasPending() && S.online && S.canvasId !== 'local' && !(await commit(true))) return; // refused: stay put
      S.explorer = { log: 'main', cursor: S.model.cursor, orig: S.model.cursor };
      if (local) explorerLog('local');
    });
  }
  const hasLayerLog = () => !!(S.vl && !S.vl.empty);
  function explorerLog(log) {
    const E = S.explorer; if (!E) return;
    if (log === 'local' && hasLayerLog()) { E.log = 'local'; if (E.vcursor == null) E.vcursor = S.vl.cursor; } // back again: where it was
    else E.log = 'main';
    pruneSel(); schedule();
  }
  /** the state the explorer shows: the main log's state at its cursor, or the working canvas with the layer at its cursor */
  let exMemo = null;
  function explorerState() {
    const E = S.explorer, L = S.vl;
    if (E.log !== 'local' || !L) return S.model.stateAt(E.cursor);
    const R = S.revs;
    if (!exMemo || exMemo.L !== L || exMemo.rev !== L.rev || exMemo.c !== E.vcursor || exMemo.w !== R.work) exMemo = { L, rev: L.rev, c: E.vcursor, w: R.work, st: VS.overlay(R.work, L.stateAt(E.vcursor)) };
    return exMemo.st;
  }
  /** the history commit buffer: the timeline positions between commits (the explorer's stops), oldest first; a timeline
   *  from before commits were recorded stops at every history entry */
  function commitStops(m, also) {
    const n = m.length, set = new Set([0, n].concat(also == null ? [] : [also]));
    if (Array.isArray(m.commits)) for (const c of m.commits) { if (c[0] <= n) set.add(c[0]); if (c[1] <= n) set.add(c[1]); }
    else for (let t = 1; t < n; t++) set.add(t);
    return [...set].sort((x, y) => x - y);
  }
  /** the label of a stop: the first entry that made it (+ how many more), or what it starts from */
  const stopLabel = (es, base) => !es.length ? base : `${core.formatEntry(es[0]).split(' = ')[0]}  ${core.describeEntry(es[0])}${es.length > 1 ? '  ' + _t('+ {0} more', es.length - 1) : ''}`;
  /** the ⇄ item: the other log (only while there is a virtual layer) */
  const switchLogItem = () => hasLayerLog() && (S.explorer.log === 'local'
    ? { label: ('⇄  ' + _t('show the main canvas log')), fn: () => explorerLog('main') }
    : { label: ('⇄  ' + _t('show the virtual layer log')), fn: () => explorerLog('local') });
  function layerExplorerMenu() {
    const E = S.explorer, L = S.vl, n = L.steps.length, c = Math.max(0, Math.min(n, E.vcursor));
    const go = i => () => { E.vcursor = Math.max(0, Math.min(n, i)); pruneSel(); };
    return {
      title: _t('history explorer · virtual layer · {0} / {1}', c, n), layout: 'wide', items: [
        { label: stopLabel(c > 0 ? L.steps[c - 1].entries : [], _t('overlay snapshot')) + (c > L.cursor ? ('  ' + _t('[undone]')) : ''), info: true },
        { label: ('◀  ' + _t('undo (previous)')), fn: go(c - 1) },
        { label: ('▶  ' + _t('redo (next)')), fn: go(c + 1) },
        { label: ('⏮  ' + _t('oldest')), fn: go(0) },
        { label: ('⏭  ' + _t('latest')), fn: go(n) },
        { label: ('✔  ' + _t('set here')), fn: () => { S.explorer = null; L.moveTo(c); pruneSel(); schedule(); toast(_t('virtual layer: cursor set to {0}', c)); } }, // the layer's cursor only; nothing is committed
        { label: ('✕  ' + _t('leave unchanged')), fn: () => { S.explorer = null; pruneSel(); } },
        switchLogItem(),
      ].filter(Boolean),
    };
  }
  function explorerMenu() {
    if (S.explorer.log === 'local' && hasLayerLog()) return layerExplorerMenu();
    const E = S.explorer, m = S.model, n = m.length, stops = commitStops(m, E.orig), k = stops.indexOf(E.cursor);
    // the commit that ends here: its history entries
    const from = k > 0 ? stops[k - 1] : 0, es = []; for (let t = from; t < E.cursor; t++) es.push(m.entryAt(t));
    const go = i => () => { E.cursor = stops[Math.max(0, Math.min(stops.length - 1, i))]; pruneSel(); };
    const label = stopLabel(es, _t('base snapshot'));
    return {
      title: _t('history explorer · {0} / {1}', k, stops.length - 1), layout: 'wide', items: [
        { label: label + (E.cursor <= m.backup.length && E.cursor > 0 ? ('  ' + _t('[backup]')) : ''), info: true },
        { label: ('◀  ' + _t('undo (previous)')), fn: go(k - 1) },
        { label: ('▶  ' + _t('redo (next)')), fn: go(k + 1) },
        { label: ('⏮  ' + _t('oldest')), fn: go(0) },
        { label: ('⏭  ' + _t('latest')), fn: go(stops.length - 1) },
        { label: ('✔  ' + _t('set here')), fn: () => { const c = E.cursor; S.explorer = null; setWork(m.stateAt(c)); if (S.online && S.canvasId !== 'local') enqueue(() => commit(true)); toast(_t('cursor set to {0}', c)); } }, // that state, as one new revision
        { label: ('✕  ' + _t('leave unchanged')), fn: () => { S.explorer = null; pruneSel(); } },
        switchLogItem(),
      ].filter(Boolean),
    };
  }

  /* ---------------- keyboard (6-square two-tap) ---------------- */
  const KB_GROUPS = { a: 'abcdef', g: 'ghijkl', m: 'mnopqr', s: 'stuvwx' };
  const SYMS = '0123456789.,+-*/^()=!?:;\'"%|_@#&<>[]$~'.split('');
  function openKeyboard(title, value, done, secret) { S.kb = { title, value: value || '', level: 'root', shift: false, scroll: 0, done, secret: !!secret }; updateKbInput(); schedule(); }
  function kbType(ch) {
    const k = S.kb; if (!k) return;
    k.value += k.shift ? ch.toUpperCase() : ch; k.shift = false; k.level = 'root'; k.scroll = 0; kbSync(); schedule();
  }
  function kbBack() { const k = S.kb; if (k.level !== 'root') { k.level = 'root'; k.scroll = 0; } else S.kb = null; schedule(); }
  function kbBackspace() { S.kb.value = S.kb.value.slice(0, -1); S.kb.level = 'root'; S.kb.scroll = 0; kbSync(); }

  /*
   * Regular keyboard input: a text field opens together with the 6-key keyboard and mirrors its value both ways.
   * It takes a physical keyboard, the system (on-screen) keyboard, IME composition (Hangul) and paste.
   * On touch screens it starts with inputmode="none" so the system keyboard does not cover the pad; tapping the field
   * brings it up. Either keyboard can be used at any time; the field closes with the 6-key keyboard.
   */
  const kbBar = document.getElementById('kbbar'), kbIn = document.getElementById('kbin'), kbLabel = document.getElementById('kblabel');
  const coarsePointer = matchMedia('(pointer: coarse)').matches;
  let kbFor = null; // the S.kb object the field currently shows
  function kbSync() { if (S.kb && kbIn.value !== S.kb.value) kbIn.value = S.kb.value; }
  function updateKbInput() {
    const k = S.kb;
    if (k === kbFor) return;
    kbFor = k;
    if (!k) { kbBar.hidden = true; kbIn.value = ''; if (document.activeElement === kbIn) kbIn.blur(); return; }
    kbBar.hidden = false;
    kbIn.type = k.secret ? 'password' : 'text';
    kbLabel.textContent = k.title + '  ·  ' + (coarsePointer ? _t('tap the field for the system keyboard') : _t('type here or use the keys in the menu panel'));
    kbIn.setAttribute('inputmode', coarsePointer ? 'none' : 'text');
    kbIn.value = k.value;
    kbIn.focus({ preventScroll: true });
    kbIn.setSelectionRange(kbIn.value.length, kbIn.value.length);
  }
  kbIn.addEventListener('input', () => { if (S.kb) { S.kb.value = kbIn.value; S.kb.level = 'root'; schedule(); } });
  kbIn.addEventListener('keydown', e => {
    e.stopPropagation(); // the field handles its own keys
    if (!S.kb || e.isComposing || e.keyCode === 229) return; // Enter that only finishes an IME composition
    if (e.key === 'Enter') { e.preventDefault(); kbEnter(); }
    else if (e.key === 'Escape') { e.preventDefault(); S.kb = null; schedule(); }
  });
  kbIn.addEventListener('pointerdown', () => {
    // a tap on the field asks for the system keyboard (re-focus inside this tap so it opens)
    if (kbIn.getAttribute('inputmode') === 'none') { kbIn.setAttribute('inputmode', 'text'); kbIn.blur(); }
  });
  function kbEnter() { const k = S.kb; S.kb = null; k.done(k.value); schedule(); }
  function kbMenu() {
    const k = S.kb, it = (label, fn, x) => Object.assign({ label, fn }, x || {});
    const lv = l => () => { k.level = l; k.scroll = 0; };
    let items;
    if (k.level === 'root') items = [it('a\na–f', lv('a')), it('g\ng–l', lv('g')), it('m\nm–r', lv('m')), it('s\ns–x', lv('s')), it('y\ny z ␣ ⌫ ⏎ ⇧', lv('y')), it('0\n0–9 #+', lv('sym'))];
    else if (k.level === 'y') items = [it(k.shift ? 'Y' : 'y', () => kbType('y')), it(k.shift ? 'Z' : 'z', () => kbType('z')), it(('␣\n' + _t('space')), () => kbType(' ')),
      it(('⌫\n' + _t('backspace')), kbBackspace), it(('⏎\n' + _t('enter')), kbEnter), it(('⇧\n' + _t('shift')), () => { k.shift = !k.shift; k.level = 'root'; }, { active: k.shift })];
    else if (k.level === 'sym') items = [it(_t('abc'), lv('root')), it('⌫', kbBackspace), it('⏎', kbEnter), it(_t('esc'), () => { S.kb = null; })].concat(SYMS.map(c => it(c, () => kbType(c))));
    else items = KB_GROUPS[k.level].split('').map(c => it(k.shift ? c.toUpperCase() : c, () => kbType(c)));
    return { title: `${k.title}: ${k.secret ? '•'.repeat(k.value.length) : k.value}▏`, layout: 'square', items, scroll: k.scroll };
  }

  /* ---------------- menus ---------------- */
  const it = (label, fn, x) => Object.assign({ label, fn }, x || {});
  /** an item that changes a parameter value (a value, a toggle, a choice): it skips the pick step and acts at once */
  const pv = (label, fn, x) => it(label, fn, Object.assign({ param: true }, x || {}));
  function openMenu(build, x) { S.menu.push(Object.assign({ build, scroll: 0 }, x || {})); schedule(); }
  function back() {
    if (quiver.replaying) return;
    if (S.kb) return kbBack();
    if (S.explorer) return;
    S.menu.pop(); schedule();
  }
  /* Picking an item (spec: a picked item grows to half the menu area in the middle and shows its description; a tap on
     it chooses the item, a tap anywhere else cancels back to the menu as it was). It applies to the items that move to
     another menu or call a function; items that change a parameter value (pv: a value, a toggle, a choice) act at once,
     and so do the 6-key keyboard's keys (its two taps, range then letter, already pick a letter).
     S.pick = { at: the menu it belongs to, index, t0 }. */
  const PICK_MS = 180; // the grow-and-move
  const menuKey = () => S.kb ? S.kb : S.explorer ? 'explorer' : S.menu.length ? S.menu[S.menu.length - 1] : 'root';
  function currentMenu() {
    const m = buildMenu(), p = S.pick, it = p && m.items[p.index];
    if (p && (p.at !== menuKey() || !it || !it.fn)) S.pick = null; // the menu moved on (or the item is gone)
    else if (p) {
      m.pick = { index: p.index, desc: it.desc || '', hint: _t('tap here to choose · tap outside to cancel'), t: Math.min(1, (performance.now() - p.t0) / PICK_MS) };
      if (m.pick.t < 1) schedule();
    }
    return m;
  }
  function buildMenu() {
    if (S.kb) return kbMenu();
    if (S.explorer) return explorerMenu();
    if (themeDraft && !S.menu.some(m => m.draft)) { themeDraft = null; applyTheme(); } // left the preset editor: end the preview
    if (!S.menu.length) return Object.assign(rootMenu(), { scroll: S.rootScroll, root: true }); // the side panel always shows a menu
    const top = S.menu[S.menu.length - 1];
    return Object.assign(top.build(), { scroll: top.scroll });
  }
  function setScroll(v) {
    if (S.kb) S.kb.scroll = v; else if (S.menu.length) S.menu[S.menu.length - 1].scroll = v; else S.rootScroll = v;
  }
  const toolItem = (label, t) => it(label, () => setTool(t), { active: S.tool === t });
  const pick = (title, values, get, set, f) => () => ({
    title, layout: 'square',
    items: [it('◀', back)].concat(values.map(v => pv((f || String)(v), () => { set(v); saveCfg(); back(); }, { active: get() === v }))),
  });
  const COLORS = [['#111111', 'black'], ['#d6336c', 'red'], ['#1c7ed6', 'blue'], ['#2b8a3e', 'green'], ['#f08c00', 'orange'], ['#7048e8', 'violet'], ['#ffffff', 'white']];
  const RADII = [1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48];

  const rootMenu = () => ({
    title: _t('menu'), layout: 'square', items: [
      it(('✎\n' + _t('draw')), () => openMenu(drawMenu), { desc: _t('Drawing tools: draw, erase and modify, with the brush and eraser sizes and the colour.') }),
      it(('╱\n' + _t('line')), () => openMenu(lineMenu), { desc: _t('Straight lines between points: tap source and destination points on the canvas, then draw them.') }),
      it(('▣\n' + _t('segment')), () => openMenu(segMenu), { desc: _t('Segments of the canvas: select, create, move, resize and remove them.') }),
      it(('∑\n' + _t('calc')), () => openMenu(calcMenu), { desc: _t('Calculator: evaluate an expression, write the result onto the canvas, and draw graphs.') }),
      it(('△\n' + _t('shape')), () => openMenu(shapeMenu), { desc: _t('Shapes drawn from the points you tap on the canvas.'), active: S.tool === 'shape' }),
      it(('T\n' + _t('text')), () => setTool('text'), { desc: _t('Text tool: tap the canvas where the text goes, then type it.'), active: S.tool === 'text' }),
      self.SBWitmedUI && it(('⌨\n' + _t('witmed')), openWitmed, { desc: _t('witmed: the text mode editor, with its inline window, for the pad\'s text files.') }),
      it(('↶\n' + _t('undo')), undoLocal, { desc: _t('Undo the last change on this pad.') }),
      it(('↷\n' + _t('redo')), redoLocal, { desc: _t('Redo the last change you undid.') }),
      it(('⟲\n' + _t('history')), enterExplorer, { desc: _t('History explorer: step through earlier revisions of the canvas.') }),
      it(('▤\n' + _t('canvas')), () => openMenu(canvasMenu), { desc: _t('Canvases: save, sync, load, create, rename and resize them.') }),
      it(('⛶\n' + _t('viewport')), () => openMenu(viewportMenu), { desc: _t('Work on part of the canvas: set, move or turn off the viewport.'), active: !!S.viewport }),
      it(('⇄\n' + _t('exchange')), () => openMenu(exchangeMenu), { desc: _t('Export and import the canvas, segments and snippets.') }),
      dynOn() && it(('◫\n' + _t('dynamics')), () => openMenu(dynamicsMenu), { desc: _t('Segment dynamics: the default segment that new ink goes into.') }),
      it(('⚙\n' + _t('settings')), () => openMenu(settingsMenu), { desc: _t('Pad mode, sync, theme, language and the other settings.') }),
    ].filter(Boolean),
  });
  const drawMenu = () => ({
    title: _t('draw'), layout: 'square', items: [
      it('◀', back),
      toolItem(('✎\n' + _t('draw')), 'draw'), toolItem(('⌫\n' + _t('erase')), 'erase'), toolItem(('↻\n' + _t('modify')), 'modify'),
      it(_t('brush\nr {0}', cfg.brush.outer), () => openMenu(pick(_t('brush outer radius'), RADII, () => cfg.brush.outer, v => { cfg.brush.outer = v; cfg.brush.inner = Math.min(cfg.brush.inner, v - 1); }))),
      it(_t('hollow\nr {0}', cfg.brush.inner), () => openMenu(pick(_t('brush inner radius (0 = solid)'), [0].concat(RADII.filter(r => r < cfg.brush.outer)), () => cfg.brush.inner, v => { cfg.brush.inner = v; }))),
      it(_t('eraser\nr {0}', cfg.erase.outer), () => openMenu(pick(_t('eraser outer radius'), RADII, () => cfg.erase.outer, v => { cfg.erase.outer = v; cfg.erase.inner = Math.min(cfg.erase.inner, v - 1); }))),
      it(_t('eraser hollow\nr {0}', cfg.erase.inner), () => openMenu(pick(_t('eraser inner radius'), [0].concat(RADII.filter(r => r < cfg.erase.outer)), () => cfg.erase.inner, v => { cfg.erase.inner = v; }))),
      it(_t('modify ✕\nr {0}', cfg.modify.erase), () => openMenu(pick(_t('modify: erase radius'), RADII, () => cfg.modify.erase, v => { cfg.modify.erase = v; cfg.modify.draw = Math.min(cfg.modify.draw, v); }))),
      it(_t('modify ✎\nr {0}', cfg.modify.draw), () => openMenu(pick(_t('modify: draw radius (≤ erase radius)'), RADII.filter(r => r <= cfg.modify.erase), () => cfg.modify.draw, v => { cfg.modify.draw = v; }))),
      it(_t('color\n{0}', (COLORS.find(c => c[0] === cfg.color) || [0, cfg.color])[1]), () => openMenu(pick(_t('color'), COLORS.map(c => c[0]), () => cfg.color, v => { cfg.color = v; }, v => COLORS.find(c => c[0] === v)[1]))),
    ],
  });
  const lineMenu = () => ({
    title: _t('line · src {0} · dst {1} · cont {2}', S.points.src.length, S.points.dst.length, S.points.cont.length), layout: 'square', items: [
      it('◀', back),
      toolItem(('○\n' + _t('src point')), 'src'), toolItem(('×\n' + _t('dst point')), 'dst'),
      it(('╱\n' + _t('draw {0}×{1}', S.points.src.length, S.points.dst.length)), () => { drawLines(); S.menu.length = 0; }),
      it(('∅\n' + _t('clear buf')), () => { S.points.src = []; S.points.dst = []; toast(_t('line buffers cleared')); }),
      pv(_t('auto clear\n{0}', cfg.autoClearLines ? _t('on') : _t('off')), () => { cfg.autoClearLines = !cfg.autoClearLines; saveCfg(); }, { active: cfg.autoClearLines }),
      toolItem(('⌇\n' + _t('continuous')), 'cont'),
      it(('✔\n' + _t('finish cont.')), () => { finishCont(); S.menu.length = 0; }),
      it(_t('line\nr {0}', cfg.lineR), () => openMenu(pick(_t('line radius'), RADII, () => cfg.lineR, v => { cfg.lineR = v; }))),
    ],
  });
  /** Shape tool: pick a shape (selects the tool), then tap its points; the angle tool takes its angle from here. */
  const shapeMenu = () => {
    const sh = cfg.shape, n = S.points.pick.length;
    const kind = k => pv(`${Shapes.KINDS[k].icon}\n${_t(Shapes.KINDS[k].label)}`, () => { sh.kind = k; saveCfg(); setTool('shape'); },
      { active: S.tool === 'shape' && sh.kind === k });
    return {
      title: _t('shape · {0}{1}', Shapes.KINDS[sh.kind].label, S.tool === 'shape' && n ? (' · ' + (n === 1 ? _t('{0} point', n) : _t('{0} points', n))) : ''), layout: 'square', items: [
        it('◀', back),
      ].concat(Object.keys(Shapes.KINDS).map(kind), [
        it(_t('angle\n{0}', fmtAngle()), () => openKeyboard(_t('angle ({0})', sh.unit === 'rad' ? _t('radians') : _t('degrees')), Calc.fmt(sh.angle), v => {
          try {
            const a = Calc.evaluate(Calc.parse(v), { angle: 'rad', vars: {} }); // expressions allowed: pi/3, 180-35
            if (!(a > 0 && Shapes.toRadians(a, sh.unit) < 2 * Math.PI)) throw new Error(_t('angle must be between 0 and {0}', sh.unit === 'rad' ? '2π' : '360°'));
            sh.angle = a; saveCfg();
          } catch (e) { toast(e.message); }
        })),
        pv(_t('unit\n{0}', sh.unit === 'rad' ? _t('radian') : _t('degree')), () => { sh.unit = sh.unit === 'rad' ? 'deg' : 'rad'; saveCfg(); }),
        it(('∅\n' + _t('clear points')), () => { S.points.pick = []; toast(_t('shape points cleared')); }),
        it(_t('line\nr {0}', cfg.lineR), () => openMenu(pick(_t('line radius'), RADII, () => cfg.lineR, v => { cfg.lineR = v; }))),
      ]),
    };
  };
  const segMenu = () => ({
    title: _t('segment · {0}', shownSel().length ? shownSel().join(', ') : _t('none selected')) + (PM.count(pmLive()) ? (' · ' + _t('{0} waiting to merge at commit', PM.count(pmLive()))) : ''), layout: 'square', items: [
      it('◀', back),
      toolItem(('☝\n' + _t('select')), 'select'), toolItem(('☝+\n' + _t('select add')), 'selectAdd'),
      it(('∅\n' + _t('unselect')), unselect),
      toolItem(('▭\n' + _t('create')), 'create'),
      toolItem(('◌\n' + _t('virtual')), 'vcreate'),
      it(('◌→▭\n' + _t('make common')), makeCommon),
      it(('◌↶\n' + _t('undo virtual')), undoVirtual), it(('◌↷\n' + _t('redo virtual')), redoVirtual),
      it(('🗑\n' + _t('remove')), () => segOp('DEL')),
      toolItem(('⤡\n' + _t('resize')), 'resize'), toolItem(('✥\n' + _t('position')), 'position'), toolItem(('⧉\n' + _t('duplicate')), 'duplicate'),
      it(('⊕\n' + _t('merge')), () => segOp('MRG')), it(('⊖\n' + _t('subtract')), () => segOp('SUB')),
      it(('→✂\n' + _t('to snippet')), saveSnippet), it(('✂→\n' + _t('from snippet')), () => enqueue(snippetMenu)),
      pv(_t('ink\n{0}', cfg.inkTarget === 'auto' ? _t('into selected') : _t('always new')), () => { cfg.inkTarget = cfg.inkTarget === 'auto' ? 'free' : 'auto'; saveCfg(); }),
      dynOn() && it(('◫\n' + _t('dynamics') + ' ▸'), () => openMenu(dynamicsMenu)),
      pv(dynOn() ? ('◫✕\n' + _t('disable dynamics')) : ('◫\n' + _t('enable dynamics')), () => {
        cfg.dynamics = !dynOn(); saveCfg();
        toast(dynOn() ? _t('segment dynamics on') : _t('segment dynamics off: nothing is selected automatically'));
      }, { active: dynOn() }),
    ].filter(Boolean),
  });

  /* ---------------- segment dynamics ----------------
   * Default segment: a blank, canvas-sized segment with the fixed id "default". While dynamics and the default segment
   * are on and nothing is selected, it counts as the selection: ink and text go into it — through the pre-merge-default
   * buffer, merged at commit (see inkInto; with a segment selected, new ink is select-added and merged into it at commit) — the eraser erases it (and the buffered ink), and segment tools act on it. Extended operations: capture (core op CAP) and extract.
   */
  async function clearDefault() {
    const pend = PM.closure(pmLive(), DEFAULT_SEG); // ink still waiting to merge belongs to the default segment: cleared too
    const es = pend.map(id => core.makeEntry(id, 'DEL', []));
    if (curState().segs[DEFAULT_SEG]) es.push(core.makeEntry(DEFAULT_SEG, 'DEL', []));
    es.push(await newEntry(DEFAULT_SEG, 0, 0, core.blankRaster(wsize().w, wsize().h)));
    if (applyLocal(es, false, { keepPre: true })) { delete S.preMerge[DEFAULT_SEG]; S.preMerge = pmLive(); toast(_t('default segment cleared ({0}×{1})', wsize().w, wsize().h)); }
  }
  async function mergeIntoDefault(small) {
    const st = curState(), n = cfg.smallSeg;
    // small: ink waiting to merge into a selected segment belongs to that segment, so it stays out
    const lv = pmLive(), waiting = new Set(Object.keys(lv).filter(t => t !== DEFAULT_SEG).flatMap(t => PM.closure(lv, t)));
    const ids = st.order.filter(id => id !== DEFAULT_SEG && !isV(id) && (!small || (Math.max(st.segs[id].w, st.segs[id].h) <= n && !waiting.has(id))));
    if (!ids.length) return toast(small ? _t('no segment of {0}px or less', n) : _t('no other segment to merge'));
    const es = (await defaultEntries()).concat([core.makeEntry(DEFAULT_SEG, 'MRG', ids)]);
    if (applyLocal(es, false, { keepPre: true })) { S.preMerge = pmLive(); S.sel = S.sel.filter(id => ids.indexOf(id) < 0); toast(_t('merged {0} segment(s) into the default segment', ids.length)); }
  }
  /** Capture: the first selected segment is the region, the other selected segments give the content. */
  function captureSelected() {
    const sel = explicitSel();
    if (sel.length < 2) return toast(_t('select the region first, then (select +) the segments to capture from'));
    const nid = core.randomId('c');
    if (applyLocal([core.makeEntry(nid, 'CAP', sel)])) { S.sel = [nid]; toast(_t('captured {0} segment(s) inside {1} into {2}', sel.length - 1, sel[0], nid)); }
  }
  /**
   * Extract: a fully filled segment f over the area, CAP of the targets inside f into a new segment, then f cut out of
   * every target (a DUP of f per SUB, since SUB consumes its arguments) and f deleted. Targets: the selected segments,
   * or (nothing selected) every segment overlapping the area.
   */
  async function extractArea(x, y, w, h) {
    const st = curState(), sel = explicitSel();
    const hit = id => { const g = st.segs[id]; return g.x < x + w && g.y < y + h && x < g.x + g.w && y < g.y + g.h; };
    const targets = (sel.length ? sel : st.order.filter(id => !isV(id))).filter(hit);
    if (!targets.length) return toast(_t('no segment in that area'));
    const full = core.blankRaster(w, h); full.data.fill(255);
    const f = core.randomId('f'), nid = core.randomId('x');
    const es = [await newEntry(f, x, y, full), core.makeEntry(nid, 'CAP', [f].concat(targets))];
    for (const t of targets) { const k = core.randomId('f'); es.push(core.makeEntry(k, 'DUP', [f, x, y]), core.makeEntry(t, 'SUB', [k])); }
    es.push(core.makeEntry(f, 'DEL', []));
    if (applyLocal(es)) { S.sel = [nid]; toast(_t('extracted {0}×{1} from {2} segment(s) into {3}', w, h, targets.length, nid)); }
  }
  /** Detach: the default segment becomes a common segment in its place (DUP + ORD below + DEL), and a new blank default is made. */
  async function detachDefault() {
    const d = curState().segs[DEFAULT_SEG];
    if (!d) return toast(_t('there is no default segment yet'));
    const nid = core.randomId('g');
    const es = [core.makeEntry(nid, 'DUP', [DEFAULT_SEG, d.x, d.y]), core.makeEntry(nid, 'ORD', ['below', DEFAULT_SEG]), core.makeEntry(DEFAULT_SEG, 'DEL', []),
      await newEntry(DEFAULT_SEG, 0, 0, core.blankRaster(wsize().w, wsize().h))];
    if (applyLocal(es)) { S.sel = [nid]; toast(_t('default segment detached as {0}; a new blank default segment is in use', nid)); }
  }
  /** Z-order of the selected segments (or the default segment when nothing is selected), keeping their relative order. */
  function restack(where) {
    const st = curState(), sel = explicitSel(), ids = sel.length ? sel : primary() ? [primary()] : [];
    if (!ids.length) return toast(_t('select a segment first'));
    const z = ids.slice().sort((a, b) => st.order.indexOf(a) - st.order.indexOf(b));
    if (where === 'bottom') z.reverse();
    if (applyLocal(z.map(id => core.makeEntry(id, 'ORD', [where])))) toast(`${ids.join(', ')} → ${where}`);
  }
  const dynamicsMenu = () => {
    const st = curState(), d = st.segs[DEFAULT_SEG], sel = explicitSel();
    return {
      title: _t('segment dynamics'), layout: 'wide', items: [
        it(('◀  ' + _t('back')), back),
        it(_t('default segment: {0} · {1}{2}', d ? `${d.w}×${d.h}` : _t('not created yet'), autoDefault() ? (sel.length ? _t('not in use (something is selected)') : _t('selected automatically')) : _t('off'), preMergeLive().length ? (' · ' + _t('{0} waiting to merge at commit', preMergeLive().length)) : ''), null, { info: true }),
        pv(_t('default segment:  {0}', cfg.defaultSeg !== false ? _t('enabled') : _t('disabled')), () => { cfg.defaultSeg = cfg.defaultSeg === false; saveCfg(); }, { active: cfg.defaultSeg !== false }),
        it(_t('clear default segment  (delete + recreate)'), () => enqueue(clearDefault)),
        it(_t('detach default segment  (keep it as a common segment, start a new default)'), () => enqueue(detachDefault)),
        it(_t('merge all into default segment'), () => enqueue(() => mergeIntoDefault(false))),
        it(_t('merge small segments into default  (≤ {0}px)', cfg.smallSeg), () => enqueue(() => mergeIntoDefault(true))),
        it((_t('small segment size:  ≤ {0}px  (longest side)', cfg.smallSeg) + ' ▸'), () => openMenu(() => ({
          title: _t('small segment: longest side up to'), layout: 'square', items: [it('◀', back)].concat([8, 16, 32, 64, 96, 128, 192, 256, 512].map(v => pv(_t('{0}px', v), () => { cfg.smallSeg = v; saveCfg(); back(); }, { active: cfg.smallSeg === v })),
            [it(('✎\n' + _t('other') + '…'), () => openKeyboard(_t('small segment size (px)'), String(cfg.smallSeg), v => {
              const n = Math.round(Number(v));
              if (!(n >= 1)) return toast(_t('enter a whole number'));
              cfg.smallSeg = n; saveCfg(); back();
            }))]),
        }))),
        it(sel.length >= 2 ? _t('capture into a new segment  (inside {0}: {1})', sel[0], sel.slice(1).join(', ')) : _t('capture into a new segment  (select region, then select + content)'), captureSelected),
        it(_t('extract segment  (tap top-left, then bottom-right)'), () => setTool('extract'), { active: S.tool === 'extract' }),
        it(_t('put segment on top  ({0})', sel.length ? sel.join(', ') : d && autoDefault() ? DEFAULT_SEG : _t('select one')), () => restack('top')),
        it(_t('put segment on bottom  ({0})', sel.length ? sel.join(', ') : d && autoDefault() ? DEFAULT_SEG : _t('select one')), () => restack('bottom')),
      ],
    };
  };
  function saveSnippet() {
    const p = primary(); if (!p) return toast(_t('select a segment first'));
    if (!S.online) return toast(_t('snippets are stored on the output server'));
    openKeyboard(_t('snippet name'), p, name => {
      if (!name) return;
      enqueue(async () => {
        const r = await cache.raster(curState().segs[p].src);
        const bytes = await UI.encodeRaster(r);
        await api('POST', `/api/snippets/${encodeURIComponent(name)}`, { b64: core.b64encode(bytes) });
        toast(_t('snippet "{0}" saved', name));
      });
    });
  }
  async function snippetMenu() {
    const list = await api('GET', '/api/snippets');
    if (sess()) return openMenu(sessionSnippetMenu(list));
    openMenu(() => ({
      title: _t('load snippet'), layout: 'wide', items: [it(('◀  ' + _t('back')), back)].concat(list.map(s => it(`${s.name}   (${s.w}×${s.h})`, () => enqueue(async () => {
        S.snippet = { name: s.name, bytes: await apiBin(`/api/snippets/${encodeURIComponent(s.name)}`) };
        setTool('snippet');
      })))).concat(list.length ? [] : [it(_t('no snippets yet'), null, { info: true })]),
    }));
  }
  /** Session mode: own store, direct children's stores and the public one; publish / delete per snippet. */
  const sessionSnippetMenu = list => () => {
    const me = INST || 'root', where = s => s.store === me ? 'mine' : s.store === 'public' ? 'public' + (s.comment ? ' — ' + s.comment : '') : s.store;
    const use = s => enqueue(async () => {
      S.snippet = { name: s.name, bytes: await apiBin(`/api/snippets/${encodeURIComponent(s.name)}?store=${encodeURIComponent(s.store)}`) };
      setTool('snippet');
    });
    return {
      title: _t('snippets · mine, my children\'s, public'), layout: 'wide', items: [it(('◀  ' + _t('back')), back)].concat(list.map(s => it(`${s.name}   (${s.w}×${s.h})   ${where(s)}`, () => openMenu(() => ({
        title: _t('snippet {0} · {1}', s.name, where(s)), layout: 'wide', items: [
          it(('◀  ' + _t('back')), back),
          it(_t('use  (tap the top-left on the canvas)'), () => { S.menu.length = 0; use(s); }),
          s.store !== 'public' && it(_t('publish ▸  (with a comment)'), () => openKeyboard(_t('comment for the public snippet'), '', comment => enqueue(async () => {
            const r = await api('POST', `/api/snippets/${encodeURIComponent(s.name)}/publish`, { store: s.store, comment });
            list.push({ name: r.name, w: s.w, h: s.h, store: 'public', comment, by: me }); toast(_t('published {0}', r.name));
          }))),
          (s.store === me || (s.store === 'public' && (isRoot || s.by === me))) && it(_t('delete'), () => enqueue(async () => {
            await api('DELETE', `/api/snippets/${encodeURIComponent(s.name)}?store=${encodeURIComponent(s.store)}`);
            list.splice(list.indexOf(s), 1); toast(_t('deleted {0}', s.name)); back();
          })),
        ].filter(Boolean),
      }))))).concat(list.length ? [] : [it(_t('no snippets yet'), null, { info: true })]),
    };
  };
  function calcEval() {
    const c = S.calc;
    try { const v = Calc.evaluate(Calc.parse(c.expr || '0'), { angle: c.angle, vars: { ans: parseFloat(c.result) || 0 } }); c.result = Calc.fmt(v); }
    catch (e) { c.result = 'error: ' + e.message; }
  }
  const calcMenu = () => ({
    title: _t('calculator'), layout: 'wide', items: [
      it(('◀  ' + _t('back')), back),
      it(_t('expr:  {0}', S.calc.expr || '…'), () => openKeyboard(_t('expr'), S.calc.expr, v => { S.calc.expr = v; calcEval(); })),
      it(`=  ${S.calc.result || ('(' + _t('tap to evaluate') + ')')}`, calcEval),
      pv(_t('angle:  {0}', S.calc.angle.toUpperCase()), () => { S.calc.angle = S.calc.angle === 'rad' ? 'deg' : 'rad'; if (S.calc.expr) calcEval(); }),
      it(_t('result → text (tap position)'), () => { if (!S.calc.result) return toast(_t('no result yet')); S.textPreset = S.calc.result; setTool('text'); }),
      it(_t('expression → text (tap position)'), () => { S.textPreset = `${S.calc.expr} = ${S.calc.result}`; setTool('text'); }),
      it((_t('graph') + ' ▸'), () => openMenu(graphMenu)),
    ],
  });
  function parsePair(v, allowEmpty) {
    if (allowEmpty && !v.trim()) return null;
    const parts = v.split(/[,;]/).map(s => Calc.evaluate(Calc.parse(s), { angle: 'rad', vars: {} }));
    if (parts.length !== 2 || !parts.every(isFinite) || parts[0] >= parts[1]) throw new Error(_t('enter "a,b" with a < b'));
    return parts;
  }
  const pairInput = (title, cur, set, allowEmpty) => () => openKeyboard(title, cur ? cur.map(Calc.fmt).join(',') : '', v => {
    try { set(parsePair(v, allowEmpty)); } catch (e) { toast(e.message); }
  });
  const graphMenu = () => {
    const c = S.calc;
    let integ = '';
    if (c.integ) { try { integ = Calc.fmt(Calc.integrate(Calc.compile(c.fx, { angle: c.angle }), c.ab[0], c.ab[1])); } catch (e) { integ = e.message; } }
    return {
      title: _t('graphing'), layout: 'wide', items: [
        it(('◀  ' + _t('back')), back),
        it(`f(x) =  ${c.fx}`, () => openKeyboard('f(x)', c.fx, v => { try { Calc.parse(v); c.fx = v; } catch (e) { toast(e.message); } })),
        it((_t('presets') + ' ▸'), () => openMenu(() => ({
          title: _t('graph presets'), layout: 'square',
          items: [it('◀', back)].concat(Calc.PRESETS.map(([n, e]) => pv(`${n}\n${e}`, () => { c.fx = e; back(); }, { active: c.fx === e }))),
        }))),
        it(_t('x range:  [{0}]', c.xr.map(Calc.fmt).join(', ')), pairInput(_t('x range a,b'), c.xr, v => { c.xr = v; })),
        it(_t('y range:  {0}', c.yr ? '[' + c.yr.map(Calc.fmt).join(', ') + ']' : _t('auto')), pairInput(_t('y range a,b (empty = auto)'), c.yr, v => { c.yr = v; }, true)),
        pv(_t('integrate (shade area):  {0}', c.integ ? _t('on') : _t('off')), () => { c.integ = !c.integ; }, { active: c.integ }),
        it(('∫ ' + _t('from {0} to {1}{2}', Calc.fmt(c.ab[0]), Calc.fmt(c.ab[1]), c.integ ? `   =  ${integ}` : '')), pairInput(_t('integration bounds a,b'), c.ab, v => { c.ab = v; })),
        it(_t('place graph on canvas (tap 2 corners)'), () => setTool('graph')),
      ],
    };
  };
  /** a canvas as people see it: its name, with the id after it (a canvas from before names: the id) */
  const canvasLabel = (name, id) => name ? `${name} · ${id}` : id;
  /**
   * New canvas: choose one — set the name (typed) or a random name (a US / European place + a time of day + 3 digits,
   * core.randomCanvasName; each press draws another) — then the size (typed or − / +), and create.
   */
  function newCanvasMenu() {
    const d = { mode: 'random', name: core.randomCanvasName(), segObj: false };
    return () => ({
      title: _t('new canvas · {0}', d.name), layout: 'square', items: [
        it('◀', back),
        it(('✎\n' + _t('set name')), () => openKeyboard(_t('canvas name'), d.mode === 'set' ? d.name : '', v => {
          const n = core.cleanCanvasName(v); if (!n) return toast(_t('enter a canvas name'));
          d.mode = 'set'; d.name = n;
        }), { active: d.mode === 'set' }),
        pv(('🎲\n' + _t('random name')), () => { d.mode = 'random'; d.name = core.randomCanvasName(); }, { active: d.mode === 'random' }),
        pv(('▣\n' + _t('segObj') + '\n' + (d.segObj ? _t('on') : _t('off'))), () => { d.segObj = !d.segObj; }, { active: d.segObj, desc: _t('segObj support: segments that keep a file (image or text). Chosen now, when the canvas is made.') }),
        it(('▭\n' + _t('canvas size') + ' ▸'), () => openMenu(sizeEditor({
          title: _t('new canvas · {0}', d.name), w: 1600, h: 1000, apply: ('✚\n' + _t('create')), presets: true,
          done: (w, h) => enqueue(async () => {
            if (hasPending() && !(await commit(true))) return;
            loadPayload(await api('POST', '/api/canvases', Object.assign({ width: w, height: h, name: d.name }, d.segObj ? { segObj: true } : {}))); S.menu.length = 0;
            toast(_t('new canvas {0} ({1}×{2})', canvasLabel(S.canvasName, S.canvasId), w, h));
          }),
        }))),
      ],
    });
  }
  /** Rename this canvas: type a name, or draw a random one. The id stays. */
  function renameCanvas(body) {
    if (!S.online || S.canvasId === 'local') return toast(_t('renaming needs the output server'));
    enqueue(async () => {
      const r = await api('POST', `/api/canvases/${encodeURIComponent(S.canvasId)}/rename`, body);
      S.canvasName = r.name; S.menu.length = 0; schedule();
      toast(_t('canvas renamed to {0}', r.name));
    });
  }
  const renameMenu = () => ({
    title: _t('rename canvas · {0}', S.canvasName || S.canvasId), layout: 'square', items: [
      it('◀', back),
      it(('✎\n' + _t('set name')), () => openKeyboard(_t('canvas name'), S.canvasName, v => {
        const n = core.cleanCanvasName(v); if (!n) return toast(_t('enter a canvas name'));
        renameCanvas({ name: n });
      })),
      it(('🎲\n' + _t('random name')), () => renameCanvas({ random: true })),
    ],
  });
  function canvasInfo() {
    const m = S.model;
    return `${canvasLabel(S.canvasName, S.canvasId)}${S.online ? '' : ' (offline)'} · v${m.version} · compactions ${m.compressCount} · pos ${m.cursor}/${m.length} · pending ${pendingCount()}`;
  }
  /**
   * Canvas size editor: type a number or step it with the − / + buttons. o: { title, w, h, apply, presets, done(w, h) }
   * Returns a menu factory; the edited size lives in the closure while the menu is open.
   */
  const SIZE_STEPS = [10, 50, 100, 500];
  function sizeEditor(o) {
    const ed = { w: o.w, h: o.h, step: 100 };
    const MIN = o.min || core.LIMITS.MIN_CANVAS, MAX = { w: o.maxW || 1e7, h: o.maxH || 1e7 }; // canvases have no upper limit
    const clamp = (key, v) => Math.max(MIN, Math.min(MAX[key], Math.round(v)));
    const range = key => MAX[key] >= 1e7 ? `≥ ${MIN}` : `${MIN}-${MAX[key]}`;
    const typeIn = (key, label) => () => openKeyboard(`${label} (${range(key)})`, String(ed[key]), v => {
      const n = parseInt(v, 10);
      if (!isFinite(n)) return toast(_t('enter a whole number'));
      if (n < MIN || n > MAX[key]) toast(_t('{0} clamped to {1}-{2}', label, MIN, MAX[key]));
      ed[key] = clamp(key, n);
    });
    const bump = (key, d) => () => { ed[key] = clamp(key, ed[key] + d); };
    return () => ({
      title: `${o.title}  ·  ${ed.w} × ${ed.h}`, layout: 'square', items: [
        it('◀', back),
        it(`W\n${ed.w}`, typeIn('w', _t('width'))), pv(`W\n− ${ed.step}`, bump('w', -ed.step)), pv(`W\n+ ${ed.step}`, bump('w', ed.step)),
        pv(_t('step\n{0}', ed.step), () => { ed.step = SIZE_STEPS[(SIZE_STEPS.indexOf(ed.step) + 1) % SIZE_STEPS.length]; }),
        it(`H\n${ed.h}`, typeIn('h', _t('height'))), pv(`H\n− ${ed.step}`, bump('h', -ed.step)), pv(`H\n+ ${ed.step}`, bump('h', ed.step)),
      ].concat(o.presets ? [it((_t('presets') + ' ▸'), () => openMenu(() => ({
        title: _t('canvas size presets'), layout: 'square', items: [it('◀', back)].concat([[1600, 1000], [1920, 1080], [2400, 1600], [1000, 1400], [1200, 1200]].map(([w, h]) =>
          pv(`${w}\n× ${h}`, () => { ed.w = w; ed.h = h; back(); }, { active: ed.w === w && ed.h === h }))),
      })))] : []).concat([it(o.apply, () => o.done(ed.w, ed.h))]),
    });
  }
  /**
   * Canvas resize as history: a temporary empty 1x1 segment is created, used as the segment id that records the
   * canvas-size change, then deleted (NEW tmp / CSZ on tmp / DEL tmp). Pending like any edit until COMMIT; undoable.
   */
  async function resizeCanvas(w, h) {
    S.menu.length = 0;
    if (w === wsize().w && h === wsize().h) return toast(_t('canvas is already {0}×{1}', w, h));
    const tmp = core.randomId('z');
    const es = [await newEntry(tmp, 0, 0, core.blankRaster(1, 1)), core.makeEntry(tmp, 'CSZ', [w, h]), core.makeEntry(tmp, 'DEL', [])];
    if (applyLocal(es)) toast(_t('canvas resized to {0}×{1} (commit to send)', w, h));
  }
  /** Canvas → snippet: composite every segment (z-order) into one temporary raster, cropped to the ink, and save it. Nothing is committed. */
  function canvasToSnippet() {
    if (!S.online) return toast(_t('snippets are stored on the output server'));
    const st = curState();
    if (!st.order.length) return toast(_t('canvas is empty'));
    openKeyboard(_t('snippet name'), S.canvasId, name => {
      if (!name) return;
      enqueue(async () => {
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const id of st.order) { const g = st.segs[id]; x0 = Math.min(x0, g.x); y0 = Math.min(y0, g.y); x1 = Math.max(x1, g.x + g.w); y1 = Math.max(y1, g.y + g.h); }
        x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(st.size.w, x1); y1 = Math.min(st.size.h, y1);
        if (x1 <= x0 || y1 <= y0) return toast(_t('no segment lies inside the canvas'));
        const out = core.blankRaster(x1 - x0, y1 - y0);
        for (const id of st.order) { const g = st.segs[id]; core.blitOver(out, await cache.raster(g.src), g.x - x0, g.y - y0); }
        await api('POST', `/api/snippets/${encodeURIComponent(name)}`, { b64: core.b64encode(await UI.encodeRaster(out)) });
        toast(_t('snippet "{0}" saved ({1}×{2}, {3} segment(s) merged)', name, out.w, out.h, st.order.length));
      });
    });
  }
  /* ---------------- viewport (zoom into part of the canvas) ---------------- */
  /** The viewport in effect now: none while a new top-left is being placed (the whole canvas is shown for pointing). */
  function activeViewport() { return S.vpPick ? null : S.viewport; }
  function clampViewport(v) {
    const sz = wsize(), w = Math.min(v.w, sz.w), h = Math.min(v.h, sz.h);
    return { x: Math.max(0, Math.min(Math.round(v.x), sz.w - w)), y: Math.max(0, Math.min(Math.round(v.y), sz.h - h)), w, h };
  }
  /** Start placing a w x h viewport: the viewport is suspended until the top-left marker is pointed at. */
  function pickViewport(w, h) {
    S.menu.length = 0;
    const prev = S.vpPick ? S.vpPick.prev : S.viewport, tool = S.vpPick ? S.vpPick.tool : S.tool;
    S.tool = 'vpos'; S.vpPick = { w, h, prev, tool };
    toast(_t('tap the top-left corner of the {0}×{1} viewport', w, h)); schedule();
  }
  function placeViewport(P) {
    const pk = S.vpPick; if (!pk) return;
    S.viewport = clampViewport({ x: P[0], y: P[1], w: pk.w, h: pk.h });
    S.vpPick = null; S.tool = pk.tool;
    toast(_t('viewport {0}×{1} at {2},{3}', S.viewport.w, S.viewport.h, S.viewport.x, S.viewport.y));
  }
  function outlineViewport(v, rect) {
    ctx.save(); ctx.strokeStyle = 'rgba(61,109,242,0.8)'; ctx.lineWidth = 2; ctx.setLineDash([8, 6]);
    ctx.strokeRect(rect.x + v.x * rect.s, rect.y + v.y * rect.s, v.w * rect.s, v.h * rect.s); ctx.restore();
  }
  const viewportMenu = () => {
    const v = S.viewport, sz = wsize();
    const sizeOf = (w, h, apply, done) => sizeEditor({ title: _t('viewport size'), w, h, min: 16, maxW: sz.w, maxH: sz.h, apply, done });
    return {
      title: v ? _t('viewport  ·  {0}×{1} at {2},{3}', v.w, v.h, v.x, v.y) : _t('viewport  ·  off'), layout: 'wide', items: [it(('◀  ' + _t('back')), back)].concat(v ? [
        it((_t('resize viewport') + ' ▸'), () => openMenu(sizeOf(v.w, v.h, ('✔\n' + _t('resize')), (w, h) => {
          S.viewport = clampViewport({ x: v.x, y: v.y, w, h }); S.menu.length = 0; schedule(); // keeps the top-left
        }))),
        it(_t('set viewport position  (tap new top-left)'), () => pickViewport(v.w, v.h)),
        it(_t('disable viewport  (back to the whole canvas)'), () => { S.viewport = null; S.vpPick = null; S.menu.length = 0; toast(_t('viewport off')); }),
      ] : [
        it((_t('enable viewport') + ' ▸'), () => openMenu(sizeOf(Math.round(sz.w / 2), Math.round(sz.h / 2), ('⌖\n' + _t('place')), (w, h) => pickViewport(w, h)))),
      ]).concat([it(('⚡  ' + _t('auto viewport') + ' ▸'), () => openMenu(autoViewportMenu))]),
    };
  };
  /*
   * Auto viewport: dynamic presets for the viewport (shared/ui.js AUTO_VP). The W and H tiles cycle through the scales
   * 1/1 … 1/64 and the overlap tile through 1/2, 1/4, 1/8; the action tiles use them as they stand, so the next viewport
   * is a tap away and its conditions are changed in place. The settings are kept (cfg.autoVp).
   */
  const anchorLabel = a => _t(UI.AUTO_VP.ANCHORS.indexOf(a) >= 0 ? a : 'top-left');
  function autoVpCfg() {
    const A = UI.AUTO_VP, c = Object.assign({}, DEFAULT_CFG.autoVp, cfg.autoVp || {});
    if (A.SCALES.indexOf(c.kx) < 0) c.kx = 2; if (A.SCALES.indexOf(c.ky) < 0) c.ky = 2;
    if (A.OVERLAPS.indexOf(c.k) < 0) c.k = 4; if (A.ANCHORS.indexOf(c.anchor) < 0) c.anchor = 'top-left';
    return (cfg.autoVp = c);
  }
  function setAutoVp(v, prev) {
    if (prev && v.x === prev.x && v.y === prev.y && v.w === prev.w && v.h === prev.h) return toast(_t('viewport is already at the canvas edge'));
    S.viewport = v; S.vpPick = null; schedule();
    toast(_t('viewport {0}×{1} at {2},{3}', v.w, v.h, v.x, v.y));
  }
  const autoViewportMenu = () => {
    const c = autoVpCfg(), A = UI.AUTO_VP, v = S.viewport, sz = wsize(), frac = `1/${c.kx} × 1/${c.ky}`;
    const cycle = (list, key) => () => { c[key] = list[(list.indexOf(c[key]) + 1) % list.length]; saveCfg(); };
    const scroll = (arrow, dir) => it(`${arrow}\n${_t('scroll')}`, () => setAutoVp(UI.vpScroll(v, sz, dir, c.k), v));
    return {
      title: `${_t('auto viewport')}  ·  ${anchorLabel(c.anchor)}  ·  ${frac}`, layout: 'square', items: [
        it('◀', back),
        pv(`W\n1/${c.kx}`, cycle(A.SCALES, 'kx')), pv(`H\n1/${c.ky}`, cycle(A.SCALES, 'ky')),
        it(`⌖\n${_t('anchor')}\n${anchorLabel(c.anchor)}`, () => openMenu(() => ({
          title: _t('set anchor point'), layout: 'square', items: [it('◀', back)].concat(A.ANCHORS.map(a =>
            pv(`${{ 'top-left': '◤', 'top-right': '◥', 'bottom-left': '◣', 'bottom-right': '◢' }[a]}\n${_t(a)}`, () => { c.anchor = a; saveCfg(); back(); }, { active: c.anchor === a }))),
        }))),
        it(`⛶\n${_t('create viewport')}\n${_t('{0} of canvas', frac)}`, () => setAutoVp(UI.vpCreate(sz, c.kx, c.ky, c.anchor))),
      ].concat(v ? [
        it(`⤡\n${_t('resize viewport')}\n${_t('{0} of canvas', frac)}`, () => setAutoVp(UI.vpResize(v, sz, c.kx, c.ky, c.anchor))),
        it(`⤢\n${_t('modify viewport geometry')}\n${_t('{0} of viewport', frac)}`, () => setAutoVp(UI.vpScale(v, sz, c.kx, c.ky, c.anchor))),
        pv(`⇋\n${_t('overlap 1/{0}', c.k)}`, cycle(A.OVERLAPS, 'k')),
        scroll('←', 'left'), scroll('→', 'right'), scroll('↑', 'up'), scroll('↓', 'down'),
        it(`✕\n${_t('viewport off')}`, () => { S.viewport = null; S.vpPick = null; schedule(); toast(_t('viewport off')); }),
      ] : []),
    };
  };
  const canvasMenu = () => ({
    title: _t('canvas'), layout: 'wide', items: [
      it(('◀  ' + _t('back')), back),
      it(canvasInfo(), null, { info: true }),
      it(_t('save  (commit to output)'), () => enqueue(() => commit())),
      it(_t('sync now'), () => enqueue(() => sync(true))),
      it((_t('load') + ' ▸'), () => enqueue(async () => {
        const list = await api('GET', '/api/canvases');
        openMenu(() => ({ title: _t('load canvas'), layout: 'wide', items: [it(('◀  ' + _t('back')), back)].concat(list.map(c => it(
          `${canvasLabel(c.name, c.id)}   ${c.width}×${c.height}   v${c.version}${c.migratedTo ? '   → ' + c.migratedTo : ''}`,
          () => enqueue(async () => {
            if (hasPending() && !(await commit(true))) return; // refused: keep the pending work on this canvas
            loadPayload(await api('GET', `/api/canvases/${encodeURIComponent(c.migratedTo || c.id)}`)); S.menu.length = 0;
          }), { active: c.id === S.canvasId }))) }));
      })),
      it((_t('new canvas') + ' ▸'), () => openMenu(newCanvasMenu())),
      it(_t('rename canvas ▸   ({0})', S.canvasName || S.canvasId), () => openMenu(renameMenu)),
      it(_t('resize canvas ▸   ({0}×{1})', wsize().w, wsize().h), () => {
        if (S.explorer) return toast(_t('history explorer is read-only'));
        openMenu(sizeEditor({
          title: _t('resize canvas'), w: wsize().w, h: wsize().h, apply: ('✔\n' + _t('resize')),
          done: (w, h) => enqueue(() => resizeCanvas(w, h)),
        }));
      }),
      it((_t('delete') + ' ▸'), () => enqueue(async () => {
        const list = await api('GET', '/api/canvases');
        openMenu(() => ({ title: _t('delete canvas'), layout: 'wide', items: [it(('◀  ' + _t('back')), back)].concat(list.map(c => it(`${canvasLabel(c.name, c.id)}   v${c.version}`, () => openMenu(() => ({
          title: _t('delete {0}? this cannot be undone', canvasLabel(c.name, c.id)), layout: 'square', items: [
            it(('✕\n' + _t('keep')), back),
            it(('🗑\n' + _t('delete')), () => enqueue(async () => {
              await api('DELETE', `/api/canvases/${encodeURIComponent(c.id)}`);
              toast(_t('deleted {0}', canvasLabel(c.name, c.id))); S.menu.length = 0;
              if (c.id === S.canvasId) { S.canvasId = null; await connect(); }
            })),
          ],
        }))))) }));
      })),
      S.segObj && it(_t('segObj limit ▸   ({0} per file)', fmtSize(S.segObj.maxBytes)), () => openMenu(segObjMenu)),
      it(_t('canvas → snippet  (all segments merged)'), canvasToSnippet),
      it(_t('continue on a new canvas (snapshot)'), () => enqueue(async () => {
        if (hasPending() && !(await commit(true))) return;
        loadPayload(await api('POST', `/api/canvases/${encodeURIComponent(S.canvasId)}/migrate`)); toast(_t('continued on {0}', S.canvasId));
      })),
      it(_t('clean up unreferenced sources'), () => enqueue(async () => {
        const r = await api('POST', `/api/canvases/${encodeURIComponent(S.canvasId)}/gc`); toast(_t('removed {0} source(s)', r.removed));
      })),
    ].filter(Boolean),
  });
  const MODES = ['integrated', 'synced', 'local-cached', 'dedicated'], SYNCS = [0, 5, 15, 60];
  /* data storage model: cache-oriented (browser data) or file-oriented (an .sbml file; the browser keeps its location).
     The file pickers need the tap itself, so these items call the store directly (not through enqueue). */
  const storageLabel = () => {
    const i = STORE.info();
    if (i.model === 'cache') return _t('cache-oriented (browser data)');
    return _t('file-oriented: {0}', i.file || _t('no file chosen')) + (i.state === 'permission' ? ' · ' + _t('tap to reopen') : i.state === 'error' ? ' · ' + _t('cannot write the file') : '');
  };
  const storeFail = e => { if (e && e.name !== 'AbortError') toast(_t('data storage: {0}', e.message || String(e))); schedule(); };
  const storageMenu = () => {
    const i = STORE.info();
    return {
      title: _t('data storage'), layout: 'wide', items: [
        it(('◀  ' + _t('back')), back),
        it(storageLabel() + (i.error ? ' — ' + i.error : ''), null, { info: true }),
        it(_t('cache-oriented: keep it in this browser'), () => STORE.useCache().then(() => toast(_t('client data is kept in this browser')), storeFail), { active: i.model === 'cache' }),
        STORE.supported ? it(_t('file-oriented: new data file…'), () => { if (hasWork()) stash(); STORE.newFile().then(() => toast(_t('client data is kept in {0}', STORE.info().file)), storeFail); }, { active: i.model === 'file' })
          : it(_t('file-oriented needs a browser that can keep a file (Chrome, Edge)'), null, { info: true }),
        STORE.supported && it(_t('file-oriented: open a data file…'), () => STORE.openFile().catch(storeFail)),
        i.state === 'permission' && it(_t('reopen {0}', i.file), () => STORE.reopen().catch(storeFail)),
        it(('💾  ' + _t('save: download the client data (.sbml)')), () => { if (hasWork()) stash(); STORE.download(); }),
      ].filter(Boolean),
    };
  };
  const settingsMenu = () => ({
    title: _t('settings'), layout: 'wide', items: [
      it(('◀  ' + _t('back')), back),
      pv(_t('pad mode:  {0}', cfg.mode), () => { cfg.mode = MODES[(MODES.indexOf(cfg.mode) + 1) % MODES.length]; saveCfg(); applyModeLayout(); }),
      pv(_t('auto sync:  {0}', cfg.syncSec ? _t('every {0} s', cfg.syncSec) : _t('off (manual)')), () => { cfg.syncSec = SYNCS[(SYNCS.indexOf(cfg.syncSec) + 1) % SYNCS.length]; saveCfg(); }),
      pv(_t('output auto-flip after commit:  {0}', S.serverAutoFlip ? _t('on') : _t('off')), () => enqueue(async () => {
        const r = await api('POST', '/api/settings', { autoFlip: !S.serverAutoFlip }); S.serverAutoFlip = r.autoFlip;
      })),
      it((_t('theme:  {0} · {1}', UI.pal.label, themeModeLabel()) + '   ▸'), () => openMenu(themeMenu)),
      pv(_t('light / dark:  {0}', UI.pal.dark ? _t('dark → light') : _t('light → dark')), () => { cfg.themeMode = UI.pal.dark ? 'light' : 'dark'; saveCfg(); applyTheme(); }),
      it(_t('text size:  {0}px', cfg.textSize), () => openMenu(pick(_t('text size'), [16, 20, 24, 32, 36, 48, 64, 96], () => cfg.textSize, v => { cfg.textSize = v; }))),
      it((_t('display language:  {0}', langName(I18N.lang)) + '   ▸'), () => openMenu(languageMenu)),
      self.SBSyntax && it(_t('witmed syntax rules ▸   ({0})', witmedRules().length), () => openMenu(rulesMenu)),
      it(_t('server:  {0}', cfg.server), () => openKeyboard(_t('server url'), cfg.server, v => { if (v) { cfg.server = v; saveCfg(); enqueue(connect); } })),
      it(_t('reconnect'), () => enqueue(connect)),
      it((_t('data storage:  {0}', storageLabel()) + '   ▸'), () => openMenu(storageMenu)),
      it(_t('instance ▸   ({0})', instLabel()), () => openMenu(instanceMenu)),
    ],
  });
  /* Display language (shared/i18n.js): the choice is kept per browser and shared with the other pages of this server;
     the pad re-renders in place, so nothing in progress is lost. */
  const langName = id => { const l = I18N.LANGS.find(x => x.id === id); return l ? l.name : id; };
  const languageMenu = () => ({
    title: _t('display language'), layout: 'wide', items: [
      it(('◀  ' + _t('back')), back),
      it(_t('Full translation'), null, { info: true }),
    ].concat(I18N.LANGS.filter(l => l.primary).map(l => pv(l.name, () => { I18N.set(l.id); back(); }, { active: I18N.lang === l.id })),
      [it(_t('Partial: menus, buttons, messages'), null, { info: true })],
      I18N.LANGS.filter(l => !l.primary).map(l => pv(`${l.name} — ${I18N.PARTIAL[l.id]}`, () => { I18N.set(l.id); back(); }, { active: I18N.lang === l.id }))),
  });
  I18N.onChange(() => { I18N.apply(); schedule(); });
  const themeModeLabel = () => cfg.themeMode === 'system' ? `system (${UI.pal.dark ? 'dark' : 'light'})` : UI.pal.mode;
  /* Colour theme (shared/ui.js): the mode (dark / light / follow the system), the presets by mood, making and deleting
     custom presets. A preset = accent, accent effect, secondary, point colour; custom ones live on the server. */
  const moodOf = id => UI.MOODS.find(m => m.id === id) || UI.MOODS[0];
  const useTheme = k => { cfg.theme = k; saveCfg(); applyTheme(); };
  const mayDeleteTheme = k => UI.THEMES[k] && UI.THEMES[k].custom && (isRoot || UI.THEMES[k].creator === INST);
  const themeMenu = () => ({
    title: _t('theme · {0} · {1}', UI.pal.label, themeModeLabel()), layout: 'square', items: [
      it('◀', back),
      pv(('◐\n' + _t('dark')), () => { cfg.themeMode = 'dark'; saveCfg(); applyTheme(); }, { active: cfg.themeMode === 'dark' }),
      pv(('☀\n' + _t('light')), () => { cfg.themeMode = 'light'; saveCfg(); applyTheme(); }, { active: cfg.themeMode === 'light' }),
      pv(('⚙\n' + _t('system')), () => { cfg.themeMode = 'system'; saveCfg(); applyTheme(); }, { active: cfg.themeMode === 'system' }),
    ].concat(UI.themeGroups().map(g => it((_t('{0}\n{1} presets', _t(g.label), g.themes.length) + ' ▸'), () => openMenu(moodMenu(g.id)), { active: g.themes.includes(UI.pal.name) })),
      [it(('＋\n' + _t('new preset')), () => startThemeDraft(UI.pal.mood))]),
  });
  /** the presets of one mood: tap to use; new / delete custom presets of this mood */
  const moodMenu = id => () => {
    const g = UI.themeGroups().find(x => x.id === id), mine = g.themes.filter(mayDeleteTheme);
    return { title: _t('theme · {0}', _t(g.label)), layout: 'square', items: [it('◀', back)].concat(
      g.themes.map(k => { const t = UI.THEMES[k]; return pv(`${t.label}${t.custom ? ' ✎' : ''}\n${t.alter}`, () => useTheme(k), { active: UI.pal.name === k, swatch: t.accent }); }),
      [it(('＋\n' + _t('new preset')), () => startThemeDraft(id))],
      mine.length ? [it(('✕\n' + _t('delete') + ' ▸'), () => openMenu(deleteThemeMenu(id)))] : []) };
  };
  const deleteThemeMenu = id => () => ({
    title: _t('delete a custom preset · {0}', moodOf(id).label), layout: 'square', items: [it('◀', back)].concat(
      UI.themeGroups().find(x => x.id === id).themes.filter(mayDeleteTheme).map(k => it(`✕\n${UI.THEMES[k].label}`, () => openMenu(() => ({
        title: _t('delete the preset "{0}"?', UI.THEMES[k] ? UI.THEMES[k].label : k), layout: 'wide', items: [
          it(('◀  ' + _t('keep it')), back),
          it(('✕  ' + _t('delete "{0}"', UI.THEMES[k] ? UI.THEMES[k].label : k)), () => enqueue(async () => {
            await api('DELETE', `/api/themes/${encodeURIComponent(k)}`);
            if (cfg.theme === k) { cfg.theme = 'sboard'; saveCfg(); }
            await loadThemes(); toast(_t('preset deleted')); S.menu.pop(); S.menu.pop();
          })),
        ] })), { swatch: UI.THEMES[k].accent }))),
  });
  /** Preset editor: starts from the current palette's choices in the given mood; every change shows at once. */
  function startThemeDraft(mood) {
    const t = UI.THEMES[UI.pal.name] || UI.THEMES.sboard;
    themeDraft = { label: '', mood: mood || t.mood, accent: t.accent, alter: t.alter, secondary: t.secondary, point: t.point };
    applyTheme(); openMenu(themeDraftMenu, { draft: true });
  }
  const setDraft = (k, v) => { themeDraft[k] = v; applyTheme(); };
  const THEME_SWATCHES = ['#e5484d', '#e0621c', '#f05a28', '#d98a06', '#fcd34d', '#4f9a2e', '#5f8f6e', '#14b8a6', '#2a6f7a', '#1f9fd6', '#268bd2', '#3d6df2',
    '#2f55c9', '#5e81ac', '#7c5cf0', '#a855f7', '#e0368a', '#f472b6', '#8f6248', '#86705a', '#5b6b8c', '#6b7280', '#4b5563', '#808080'];
  /** colour picker for one draft colour: swatches, or a hex code typed in */
  const themeColorMenu = (k, what) => () => ({
    title: `${what} · ${themeDraft ? themeDraft[k] : ''}`, layout: 'square', items: [it('◀', back),
      it(('#\n' + _t('hex') + '…'), () => openKeyboard(_t('{0} (#rrggbb)', what), themeDraft[k], v => {
        try { setDraft(k, UI.normTheme(Object.assign({}, themeDraft, { label: 'x', [k]: v }))[k]); back(); } catch (e) { toast(_t('a colour like #3d6df2')); }
      }))].concat(THEME_SWATCHES.map(c => pv(c, () => { setDraft(k, c); back(); }, { active: themeDraft && themeDraft[k] === c, swatch: c }))),
  });
  function themeDraftMenu() {
    const d = themeDraft || {}, m = moodOf(d.mood);
    return { title: _t('new theme preset · {0}', d.label || _t('unnamed')), layout: 'wide', items: [
      it(('◀  ' + _t('cancel')), back),
      it(_t('the pad shows the preset as you change it'), null, { info: true }),
      it((_t('mood group:  {0}', _t(m.label)) + '   ▸'), () => openMenu(() => ({ title: _t('mood group'), layout: 'square', items: [it('◀', back)].concat(
        UI.MOODS.map(x => pv(_t(x.label), () => { setDraft('mood', x.id); back(); }, { active: themeDraft && themeDraft.mood === x.id }))) }))),
      it((_t('accent colour:  {0}', d.accent) + '   ▸'), () => openMenu(themeColorMenu('accent', _t('accent colour'))), { swatch: d.accent }),
      it((_t('accent effect:  {0}', d.alter) + '   ▸'), () => openMenu(() => ({ title: _t('accent effect'), layout: 'wide', items: [it(('◀  ' + _t('back')), back)].concat(
        Object.keys(UI.ALTERS).map(a => pv(_t(UI.ALTERS[a]), () => { setDraft('alter', a); back(); }, { active: themeDraft && themeDraft.alter === a }))) }))),
      it((_t('secondary colour:  {0}', d.secondary) + '   ▸'), () => openMenu(themeColorMenu('secondary', _t('secondary colour'))), { swatch: d.secondary }),
      it((_t('point colour:  {0}', d.point) + '   ▸'), () => openMenu(themeColorMenu('point', _t('point colour'))), { swatch: d.point }),
      it((_t('name:  {0}', d.label || ('(' + _t('tap to name it') + ')')) + '   ▸'), () => openKeyboard(_t('preset name'), d.label, v => { if (v != null) setDraft('label', v.trim().slice(0, 24)); })),
      it(('✓  ' + _t('save the preset')), () => {
        if (!themeDraft.label) return openKeyboard(_t('preset name'), '', v => { if (v && v.trim()) { setDraft('label', v.trim().slice(0, 24)); saveThemeDraft(); } });
        saveThemeDraft();
      }),
    ] };
  }
  const saveThemeDraft = () => enqueue(async () => {
    const p = await api('POST', '/api/themes', themeDraft);
    await loadThemes(); themeDraft = null;
    while (S.menu.length && !S.menu[S.menu.length - 1].draft) S.menu.pop();
    S.menu.pop(); useTheme(p.id); toast(_t('saved the preset {0} ({1})', p.label, moodOf(p.mood).label));
  });
  const instLabel = () => isRoot ? 'root' : INST + (S.instName ? ` · ${S.instName}` : '');
  const capsLabel = caps => caps.length ? caps.join(' · ') : _t('no capabilities');
  const instanceMenu = () => ({
    title: _t('instance'), layout: 'wide', items: [
      it(('◀  ' + _t('back')), back),
      it(isRoot ? _t('root instance — flips reach the display, holds every capability') : _t('instance {0} — flips stay on this pad', instLabel()), null, { info: true }),
      !isRoot && S.me && !sess() && it(_t('capabilities:  {0}', capsLabel(S.me.caps)), null, { info: true }),
      !isRoot && sess() && it(_t('role:  {0}', roleLabel(S.me.role)), null, { info: true }),
      !isRoot && sess() && it(_t('effective parent:  {0}', S.me.parent || _t('none (root only)')), null, { info: true }),
      isRoot && S.me && it(_t('session mode:  {0}', sess() ? _t('on — roles, hierarchy, per-instance snippets') : _t('off')), () => enqueue(async () => {
        await api('POST', '/api/settings', { sessionMode: !sess() });
        S.me = await api('GET', '/api/whoami'); toast(_t('session mode {0}', sess() ? _t('on') : _t('off')));
      }), { active: sess() }),
      sess() && it((_t('roles') + ' ▸'), () => enqueue(async () => openMenu(rolesMenu(await api('GET', '/api/roles'))))),
      !isRoot && it((_t('rename') + ' ▸'), () => openKeyboard(_t('instance name'), S.instName, v => enqueue(async () => {
        S.instName = (await api('POST', `/api/instances/${INST}`, { name: v || '' })).name;
      }))),
      it(_t('password ▸   ({0})', S.me && S.me.protected ? _t('set') : _t('none')), () => openMenu(passwordMenu(INST || 'root', isRoot ? _t('root instance') : _t('this instance'), () => S.me && S.me.protected, v => { if (S.me) S.me.protected = v; }))),
      (isRoot || !sess()) && it(_t('new instance  (opens it here)'), () => leavePad('/inst')),
      !isRoot && sess() && can('sys/destructive') && it((_t('new child instance of {0}', INST) + ' ▸'), newChild),
      it((_t('instances') + ' ▸'), () => enqueue(async () => openMenu(instanceList(await api('GET', '/api/instances'))))),
      isRoot && S.me && !sess() && it((_t('new-instance capabilities') + ' ▸'), () => openMenu(capsMenu(_t('new instances start with'), () => S.me.instanceCaps, async caps => {
        S.me.instanceCaps = (await api('POST', '/api/settings', { instanceCaps: caps })).instanceCaps;
      }))),
      !isRoot && !sess() && it((_t('end this instance') + ' ▸'), () => openMenu(() => ({
        title: _t('end {0}? its settings and uncommitted changes are dropped', INST), layout: 'square', items: [
          it(('✕\n' + _t('keep')), back),
          it(('⏻\n' + _t('end')), () => {
            const end = pw => enqueue(async () => {
              if (hasPending()) await commit(true);
              await api('POST', `/api/instances/${INST}/term`, { password: pw });
              instanceGone(); location.href = '/';
            });
            if (S.me && S.me.protected) openKeyboard(_t('password of {0}', INST), '', end, true); else end();
          }),
        ],
      }))),
    ].filter(Boolean),
  });
  /** Instance list: anyone can switch; the root instance also manages each one (capabilities, password, force end). */
  const instanceList = list => () => ({
    title: _t('instances'), layout: 'wide', items: [it(('◀  ' + _t('back')), back), it(_t('root'), () => leavePad('/'), { active: isRoot })].concat(list.map(i => {
      const label = `${i.code}${i.name ? '   ' + i.name : ''}${i.protected ? '   🔒' : ''}`;
      if (sess()) return isMyChild(i) ? it(label + ' ▸', () => openMenu(sessionChildMenu(i, list)))
        : it(label + (i.parent ? ('   (' + _t('under {0}', i.parent) + ')') : ''), () => leavePad('/' + i.code), { active: i.code === INST });
      if (!isRoot) return it(label, () => leavePad('/' + i.code), { active: i.code === INST });
      return it(label + ' ▸', () => openMenu(() => ({
        title: _t('instance {0}', i.code), layout: 'wide', items: [
          it(('◀  ' + _t('back')), back),
          it(_t('capabilities:  {0}', capsLabel(i.caps)), null, { info: true }),
          it(_t('open'), () => leavePad('/' + i.code)),
          it((_t('capabilities') + ' ▸'), () => openMenu(capsMenu(_t('capabilities of {0}', i.code), () => i.caps, async caps => {
            i.caps = (await api('POST', `/api/instances/${i.code}/caps`, { caps })).caps;
          }))),
          it(_t('password ▸   ({0})', i.protected ? _t('set') : _t('none')), () => openMenu(passwordMenu(i.code, i.code, () => i.protected, v => { i.protected = v; }))),
          it((_t('force end  (no password, sys/destructive)') + ' ▸'), () => openMenu(() => ({
            title: _t('end {0} now? its open pads stop', i.code), layout: 'square', items: [
              it(('✕\n' + _t('keep')), back),
              it(('⏻\n' + _t('end')), () => enqueue(async () => {
                await api('POST', `/api/instances/${i.code}/term`, { force: true });
                toast(_t('ended {0}', i.code)); list.splice(list.indexOf(i), 1); back(); back();
              })),
            ],
          }))),
        ],
      })));
    })),
  });
  /** Toggle list of the five capabilities; each tap saves at once. */
  const capsMenu = (title, get, save) => () => ({
    title, layout: 'wide', items: [it(('◀  ' + _t('back')), back)].concat(((S.me && S.me.allCaps) || []).map(c => it(c, () => enqueue(async () => {
      const cur = get(), next = cur.indexOf(c) >= 0 ? cur.filter(x => x !== c) : cur.concat([c]);
      await save(next);
    }), { active: get().indexOf(c) >= 0 }))),
  });
  /** Set / clear a password (who = instance code or "root"); typed on the masked pad keyboard. */
  const passwordMenu = (who, label, isSet, setFlag) => () => ({
    title: _t('password of {0}', label), layout: 'wide', items: [
      it(('◀  ' + _t('back')), back),
      it(isSet() ? _t('protected — entering and ending need the password') : _t('not protected'), null, { info: true }),
      it(isSet() ? (_t('change password') + ' ▸') : (_t('set password') + ' ▸'), () => openKeyboard(_t('new password for {0}', label), '', v => {
        if (!v) return toast(_t('empty password — nothing changed'));
        openKeyboard(_t('repeat the password'), '', v2 => {
          if (v2 !== v) return toast(_t('passwords differ — nothing changed'));
          enqueue(async () => { await api('POST', `/api/instances/${who}/password`, { password: v }); setFlag(true); toast(_t('password set for {0}', label)); });
        }, true);
      }, true)),
      // the root password can only be changed while the server requires one (gas2 root password setup)
      isSet() && !(who === 'root' && S.me && S.me.rootPasswordRequired) && it(_t('remove password'), () => enqueue(async () => {
        await api('POST', `/api/instances/${who}/password`, { password: null }); setFlag(false); toast(_t('password removed from {0}', label));
      })),
    ].filter(Boolean),
  });
  /* ---------------- session mode (skbd-session) ----------------
   * Roles (capabilities + canvas scope) replace capabilities; instances form a tree (the root + one effective parent);
   * snippets live in per-instance stores plus a public one. The server enforces all of it; these menus drive it. */
  const sess = () => !!(S.me && S.me.sessionMode);
  const scopeLabel = s => !s || !s.length ? _t('no canvases') : s.indexOf('*') >= 0 ? _t('all canvases') : s.join(', ');
  const roleLabel = r => r ? `${r.preset ? r.preset + ' · ' : ''}${capsLabel(r.caps)} · ${scopeLabel(r.scope)}` : _t('no role (nothing allowed)');
  const isMyChild = i => isRoot || i.parent === INST;
  /** Descendants of code within a listing (for delegation targets: never under itself or below). */
  function descendants(list, code) {
    const out = new Set([code]);
    for (let grew = true; grew;) { grew = false; for (const i of list) if (i.parent && out.has(i.parent) && !out.has(i.code)) { out.add(i.code); grew = true; } }
    return out;
  }
  const sessionChildMenu = (i, list) => () => ({
    title: _t('instance {0}{1}', i.code, i.name ? ' · ' + i.name : ''), layout: 'wide', items: [
      it(('◀  ' + _t('back')), back),
      it(_t('role:  {0}', roleLabel(i.role)), null, { info: true }),
      it(_t('effective parent:  {0}', i.parent || _t('none (root only)')), null, { info: true }),
      it(_t('open'), () => leavePad('/' + i.code)),
      it((_t('assign role') + ' ▸'), () => enqueue(async () => {
        const presets = (await api('GET', '/api/roles')).filter(t => t.kind === 'preset');
        openMenu(() => ({
          title: _t('role for {0} (masked by your own role)', i.code), layout: 'wide', items: [it(('◀  ' + _t('back')), back),
            it(_t('no role'), () => enqueue(async () => { Object.assign(i, await api('POST', `/api/instances/${i.code}/role`, { role: null })); back(); }), { active: !i.role })]
            .concat(presets.map(p => it(`${p.id}   ${capsLabel(p.caps)} · ${scopeLabel(p.scope)}`, () => enqueue(async () => {
              Object.assign(i, await api('POST', `/api/instances/${i.code}/role`, { role: p.id }));
              toast(`${i.code}: ${roleLabel(i.role)}`); back();
            }), { active: !!i.role && i.role.preset === p.id }))),
        }));
      })),
      it((_t('delegate to another parent') + ' ▸'), () => {
        const no = descendants(list, i.code);
        openMenu(() => ({
          title: _t('new effective parent of {0}', i.code), layout: 'wide', items: [it(('◀  ' + _t('back')), back),
            it(_t('none (root only)'), () => enqueue(async () => { Object.assign(i, await api('POST', `/api/instances/${i.code}/parent`, { parent: null })); back(); }), { active: !i.parent })]
            .concat(list.filter(x => !no.has(x.code)).map(x => it(`${x.code}${x.name ? '   ' + x.name : ''}`, () => enqueue(async () => {
              Object.assign(i, await api('POST', `/api/instances/${i.code}/parent`, { parent: x.code }));
              toast(_t('{0} now belongs to {1}', i.code, x.code)); back(); back();
            }), { active: i.parent === x.code }))),
        }));
      }),
      isRoot && it(_t('password ▸   ({0})', i.protected ? _t('set') : _t('none')), () => openMenu(passwordMenu(i.code, i.code, () => i.protected, v => { i.protected = v; }))),
      can('sys/destructive') && it((_t('end  (sys/destructive)') + ' ▸'), () => openMenu(() => ({
        title: _t('end {0} now? its open pads stop', i.code), layout: 'square', items: [
          it(('✕\n' + _t('keep')), back),
          it(('⏻\n' + _t('end')), () => enqueue(async () => {
            await api('POST', `/api/instances/${i.code}/term`, {});
            toast(_t('ended {0}', i.code)); list.splice(list.indexOf(i), 1); back(); back();
          })),
        ],
      }))),
    ].filter(Boolean),
  });
  function newChild() {
    enqueue(async () => {
      const i = await api('POST', '/api/instances', {});
      toast(_t('created {0} under {1}', i.code, INST || _t('root')));
      openMenu(sessionChildMenu(i, (await api('GET', '/api/instances'))));
    });
  }
  /** Saved role presets; each can be deleted by its creator (or the root). */
  const rolesMenu = tags => () => ({
    title: _t('roles'), layout: 'wide', items: [
      it(('◀  ' + _t('back')), back),
      it((_t('build a role') + ' ▸'), () => openRoleBuilder()),
    ].concat(tags.filter(t => t.kind === 'preset').map(p => it(`${p.id}   ${capsLabel(p.caps)} · ${scopeLabel(p.scope)}`, () => openMenu(() => ({
      title: _t('role {0}', p.id), layout: 'wide', items: [
        it(('◀  ' + _t('back')), back),
        it(_t('{0} · {1} · made by {2}', capsLabel(p.caps), scopeLabel(p.scope), p.creator), null, { info: true }),
        (isRoot || p.creator === INST) && it(_t('delete (assigned copies stay)'), () => enqueue(async () => {
          await api('DELETE', `/api/roles/${encodeURIComponent(p.id)}`);
          tags.splice(tags.indexOf(p), 1); toast(_t('deleted {0}', p.id)); back();
        })),
      ].filter(Boolean),
    }))))),
  });
  /**
   * Role builder: an empty temporary role space; pick one source tag at a time and commit it (merging only adds);
   * then the override adds or removes anything; build masks the result by this instance's role and saves it.
   */
  function openRoleBuilder() {
    enqueue(async () => {
      const rb = { tags: await api('GET', '/api/roles'), commits: [], sel: null, add: { caps: [], scope: [] }, rm: { caps: [], scope: [] }, view: null };
      const body = () => ({ commits: rb.commits, override: { add: rb.add, remove: rb.rm } });
      const refresh = () => enqueue(async () => { rb.view = await api('POST', '/api/roles/preview', body()); });
      const cycle = (kind, v) => { // none -> add -> remove -> none
        const a = rb.add[kind], r = rb.rm[kind];
        if (a.indexOf(v) >= 0) { a.splice(a.indexOf(v), 1); r.push(v); } else if (r.indexOf(v) >= 0) r.splice(r.indexOf(v), 1); else a.push(v);
        refresh();
      };
      const mark = (kind, v) => rb.add[kind].indexOf(v) >= 0 ? '+ ' : rb.rm[kind].indexOf(v) >= 0 ? '− ' : '   ';
      const overrideMenu = () => ({
        title: _t('override: tap = add (+) → remove (−) → none'), layout: 'wide', items: [it(('◀  ' + _t('back')), back)]
          .concat(S.me.allCaps.map(c => pv(mark('caps', c) + c, () => cycle('caps', c))))
          .concat(rb.tags.filter(t => t.kind === 'canvas').map(t => pv(_t('{0}canvas {1}', mark('scope', t.scope[0]), t.scope[0] === '*' ? ('* (' + _t('all') + ')') : t.scope[0]), () => cycle('scope', t.scope[0])))),
      });
      const tagMenu = () => ({
        title: _t('pick one source role tag'), layout: 'wide', items: [it(('◀  ' + _t('back')), back)].concat(rb.tags.map(t => it(
          `${t.id}${t.kind === 'preset' ? '   ' + capsLabel(t.caps) + ' · ' + scopeLabel(t.scope) : ''}`,
          () => { rb.sel = t.id; back(); }, { active: rb.sel === t.id }))),
      });
      const v = () => rb.view || { draft: { caps: [], scope: [] }, role: { caps: [], scope: [] }, dropped: { caps: [], scope: [] } };
      openMenu(() => ({
        title: _t('build a role'), layout: 'wide', items: [
          it(('◀  ' + _t('back')), back),
          it(_t('role space:  {0} · {1}', capsLabel(v().draft.caps), scopeLabel(v().draft.scope)), null, { info: true }),
          it(_t('after masking:  {0} · {1}', capsLabel(v().role.caps), scopeLabel(v().role.scope)), null, { info: true }),
          (v().dropped.caps.length || v().dropped.scope.length) && it(_t('masked out (you lack it):  {0}', v().dropped.caps.concat(v().dropped.scope).join(', ')), null, { info: true }),
          it((_t('source tag:  {0}', rb.sel || _t('none')) + ' ▸'), () => openMenu(tagMenu)),
          it(rb.sel ? _t('commit {0}', rb.sel) : _t('commit  (pick a tag first)'), () => { if (!rb.sel) return; rb.commits.push([rb.sel]); rb.sel = null; refresh(); }),
          it(_t('commits:  {0}', rb.commits.length ? rb.commits.map(c => c.join('+')).join(' → ') : _t('none')), null, { info: true }),
          it(_t('override ▸   (+{0} / −{1})', rb.add.caps.length + rb.add.scope.length, rb.rm.caps.length + rb.rm.scope.length), () => openMenu(overrideMenu)),
          it(_t('reset'), () => { rb.commits = []; rb.sel = null; rb.add = { caps: [], scope: [] }; rb.rm = { caps: [], scope: [] }; rb.view = null; }),
          it((_t('build + save') + ' ▸'), () => openKeyboard(_t('role name'), '', name => {
            if (!name) return;
            enqueue(async () => {
              const p = await api('POST', '/api/roles', Object.assign({ name }, body()));
              const lost = p.dropped.caps.concat(p.dropped.scope);
              toast(_t('saved role {0}{1}', p.id, lost.length ? (' (' + _t('masked out: {0}', lost.join(', ')) + ')') : ''));
              rb.tags = await api('GET', '/api/roles');
            });
          })),
        ].filter(Boolean),
      }));
    });
  }
  /** Navigates to another instance URL, committing first so nothing is left behind. */
  function leavePad(url) {
    enqueue(async () => {
      if (hasPending() && S.online && S.canvasId !== 'local') { if (!(await commit(true))) return; } // refused: stay (FLIP, commit, then leave)
      else if (hasWork()) stash();
      location.href = url;
    });
  }

  /* ---------------- ui snapshot (mirrored on the display after a flip) ----------------
   * Line points, selection, tool badge, explorer position and viewport only: menus stay on the pad (the menu panel is
   * always open, so mirroring it would cover the output screen). */
  function uiSnapshot() {
    return {
      tool: S.tool, toolLabel: toolLabel(), sel: shownSel(),
      points: { src: S.points.src, dst: S.points.dst, cont: S.points.cont, pick: S.points.pick },
      explorer: !S.explorer ? null : S.explorer.log === 'local' && S.vl ? { cursor: S.explorer.vcursor, length: S.vl.steps.length, label: 'virtual layer' }
        : { cursor: S.explorer.cursor, length: S.model.length },
      viewport: activeViewport(),
      hint: pendingCount() ? `${pendingCount()} uncommitted` : '',
    };
  }

  /* ---------------- rendering ---------------- */
  let raf = 0;
  function schedule() { if (!raf) raf = requestAnimationFrame(() => { raf = 0; render(); }); }
  function render() {
    updateKbInput(); // the text field follows the 6-key keyboard (opened / closed from many places)
    applyPanels();
    const dpr = window.devicePixelRatio || 1;
    const W = Math.round(pad.clientWidth * dpr), H = Math.round(pad.clientHeight * dpr);
    if (pad.width !== W || pad.height !== H) { pad.width = W; pad.height = H; }
    ctx.fillStyle = UI.pal.bg; ctx.fillRect(0, 0, W, H);
    const view = modeView();
    renderMenuScreen(dpr);
    renderStatus();
    if (!S.model) return;
    const st = curState();
    // the canvas size is part of the state: use the size of the state being shown (explorer / committed view included)
    const size = view.ink === 'live' ? st.size : view.ink === 'committed' ? (S.explorer ? st : committedState()).size : wsize();
    // viewport: frame = visible box on screen (menus), rect = canvas-to-screen mapping (content, overlays, input)
    const vr = UI.viewRects(W, H, size, activeViewport(), 6 * dpr);
    const frame = S.rect = vr.frame, rect = S.view = vr.view;
    UI.clipTo(ctx, frame);
    // canvas surface + content
    if (view.ink === 'live') { UI.drawCheck(ctx, frame); UI.renderState(ctx, st, cache, rect); }
    else if (view.ink === 'committed') { UI.drawCheck(ctx, frame); UI.renderState(ctx, S.explorer ? st : committedState(), cache, rect); }
    else paper(frame);
    // placing a viewport: the whole canvas is shown, with the previous viewport outlined
    if (S.vpPick && S.vpPick.prev && view.feedback !== 'none') outlineViewport(S.vpPick.prev, rect);
    // live input feedback (integrated): selection boxes, line points, tool badge, the stroke being drawn
    if (view.feedback === 'live') {
      UI.drawOverlay(ctx, Object.assign(uiSnapshot(), { badgeTop: true, badgeRight: POPUP_MODES.includes(cfg.mode), virtual: st.order.filter(isV) }), st, rect, frame);
      if (S.stroke && S.stroke.pts.length) {
        const t = S.stroke.tool;
        drawPolys([S.stroke.pts], strokeRadius(t), t === 'draw' ? cfg.color : t === 'erase' ? 'rgba(220,53,69,0.45)' : 'rgba(240,140,0,0.6)', rect);
      }
    }
    // synced: line reference points + segment geometry markers as of the last flip
    if (view.feedback === 'flip' && S.flipMarks && S.flipMarks.canvasId === S.canvasId) {
      UI.drawOverlay(ctx, { sel: S.flipMarks.sel, points: S.flipMarks.points }, S.explorer ? st : committedState(), rect, frame);
    }
    // local-cached: pen contact trail only — dots and lines at the pen radius, updated live
    if (view.feedback === 'trail') {
      const polys = S.trail.slice(); if (S.stroke && S.stroke.pts.length) polys.push({ pts: S.stroke.pts, r: strokeRadius(S.stroke.tool) });
      for (const t of polys) drawPolys([t.pts], t.r, UI.pal.trail, rect);
    }
    ctx.restore(); // frame clip
    if (S.ended || S.instGone || S.authNeeded) endedNotice(ctx, { x: 0, y: 0, w: W, h: H }, dpr);
  }
  /**
   * Pad modes (README "입력단 모드"):
   *   integrated    live preview + output functions — an ordinary whiteboard
   *   synced        no live preview; shows committed changes at once (as the output end does) plus the line reference
   *                 points and segment geometry markers captured at the last flip
   *   local-cached  minimal local preview: the pen's contact trail as dots/lines of the pen radius, cleared by CLEAR;
   *                 the output content is synced but never shown
   *   dedicated     no feedback on the pad at all (digitizer)
   * ink: live | committed | none   feedback: live | flip | trail | none
   * Every mode keeps the menus in the side panel, so the pad is always a pure input surface.
   */
  const MODE_VIEW = {
    integrated: { ink: 'live', feedback: 'live' },
    synced: { ink: 'committed', feedback: 'flip' },
    'local-cached': { ink: 'none', feedback: 'trail' },
    dedicated: { ink: 'none', feedback: 'none' },
  };
  function modeView() {
    const v = MODE_VIEW[cfg.mode] || MODE_VIEW.integrated;
    return S.explorer && v.ink === 'committed' ? Object.assign({}, v, { feedback: 'none' }) : v; // explorer previews stay output-only
  }
  /** Pen contact radius of a tool: the brush / eraser / modify-eraser radius for strokes, the line radius for taps. */
  function strokeRadius(t) { return t === 'draw' ? cfg.brush.outer : t === 'erase' ? cfg.erase.outer : t === 'modify' ? cfg.modify.erase : cfg.lineR; }
  function paper(rect) { ctx.fillStyle = UI.pal.paper; ctx.fillRect(rect.x, rect.y, rect.w, rect.h); }
  function endedNotice(g, r, dpr) {
    g.fillStyle = 'rgba(0,0,0,0.7)'; g.fillRect(r.x, r.y, r.w, r.h);
    g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `600 ${Math.min(20, r.w / 18) * dpr}px system-ui`;
    g.fillText(S.instGone ? _t('instance {0} has ended — tap to open the root pad', INST)
      : S.authNeeded ? _t('login required (password) — tap to sign in') : _t('session ended — committed. tap to resume'), r.x + r.w / 2, r.y + r.h / 2);
  }
  /* ---------------- side panel: menu ---------------- */
  function applyModeLayout() { schedule(); } // render() -> applyPanels() picks the popup or the side-panel menu for the mode
  function menuScreenRect() { return { x: 0, y: 0, w: mscr.width, h: mscr.height, s: 1 }; }
  function renderMenuScreen(dpr) {
    const W = Math.round(mscr.clientWidth * dpr), H = Math.round(mscr.clientHeight * dpr);
    if (!W || !H) return;
    if (mscr.width !== W || mscr.height !== H) { mscr.width = W; mscr.height = H; }
    const r = menuScreenRect(), menu = currentMenu();
    mctx.fillStyle = UI.pal.surface; mctx.fillRect(0, 0, W, H);
    UI.drawMenu(mctx, menu, r);
    if (S.ended || S.instGone || S.authNeeded) endedNotice(mctx, r, dpr);
  }
  /** A tap on the side-panel menu; p in its pixels. */
  function menuTap(menu, rect, p) {
    const lay = UI.layoutMenu(menu, rect), h = UI.hitMenu(lay, p[0], p[1]);
    if (!h) return;
    if (h.type === 'cancel') S.pick = null;
    else if (h.type === 'confirm') { S.pick = null; const item = menu.items[h.index]; if (item && item.fn) quiverRun(menu, item); }
    else if (h.type === 'top') lay.scroll > 0 ? setScroll(lay.scroll - 1) : back();
    else if (h.type === 'bottom') lay.scroll < lay.maxScroll ? setScroll(lay.scroll + 1) : back();
    else {
      const item = menu.items[h.index];
      if (item && item.fn) { if (S.kb || item.param) quiverRun(menu, item); else S.pick = { at: menuKey(), index: h.index, t0: performance.now() }; }
    }
    schedule();
  }

  /* ---------------- quiver (quick function history) ----------------
   * For working across several functions. The long button at the bottom of the canvas shows the function selected last
   * and switches back to it at once; the fold buttons at both of its ends open the last function used in each area
   * (drawing; drawing tools: line, shape, text; canvas / segment, dynamics included; viewport; exchange; calc), each a tap
   * away, with undo and redo always there. The drop-down folds on a pick or a second press of a fold button.
   * A function is a menu item that does its work rather than opening another menu (or going back); it is kept as the
   * menu it came from and the first line of its label, so running it again rebuilds that menu and takes the item's
   * current label and action. Its area is the first-screen item the menu path started from. */
  const QUIVER_AREAS = [['draw', _t('drawing')], ['tools', _t('drawing tools')], ['canvas', _t('canvas / segment')],
    ['viewport', _t('viewport')], ['exchange', _t('exchange')], ['calc', _t('calc')]];
  const AREA_OF_MENU = new Map([[drawMenu, 'draw'], [lineMenu, 'tools'], [shapeMenu, 'tools'], [segMenu, 'canvas'], [canvasMenu, 'canvas'],
    [dynamicsMenu, 'canvas'], [viewportMenu, 'viewport'], [exchangeMenu, 'exchange'], [calcMenu, 'calc']]);
  /** the area of a function: from the first menu opened off the first screen, or (a first-screen item itself) its head */
  const quiverAreaOf = (firstBuild, rootHead) => firstBuild ? AREA_OF_MENU.get(firstBuild) || null : rootHead === 'T' ? 'tools' : null;
  const QUIVER_N = 6; // areas
  const quiver = { last: {}, current: null, open: false, replaying: false, sig: '' };
  const qHead = label => String(label || '').split('\n')[0];
  function quiverRun(menu, item) {
    const src = S.kb || S.explorer ? null : S.menu.length ? S.menu[S.menu.length - 1] : null, depth = S.menu.length;
    const build = src ? src.build : menu.root ? rootMenu : null;
    const area = S.kb || S.explorer ? null : quiverAreaOf(S.menu.length ? S.menu[0].build : null, menu.root ? qHead(item.label) : null);
    item.fn();
    // a function: the menu did not open a submenu (nor did the item go back), it came from a real menu, and it has an area
    if (!build || !area || item.fn === back || S.menu.length > depth || (src && S.menu.length === depth && S.menu[depth - 1] !== src)) return;
    quiverAdd({ area, build, head: qHead(item.label), label: item.label, fn: item.fn });
  }
  function quiverAdd(e) {
    quiver.last[e.area] = e; quiver.current = e;
    schedule();
  }
  /** The entry's item as its menu builds it now (current label, active state and action), else the one recorded. */
  function quiverItem(e) {
    try { const f = e.build().items.find(i => i && qHead(i.label) === e.head); if (f) return f; } catch (err) { /* menu gone */ }
    return { label: e.label, fn: e.fn };
  }
  /** Run a recorded function again (the current one, or an area's) and fold the drop-down. */
  function quiverUse(e) {
    quiver.open = false;
    if (!e) return;
    const item = quiverItem(e);
    quiver.replaying = true; // the item's own "back" (a value picker closing itself) must not close the menu open now
    try { item.fn(); } finally { quiver.replaying = false; }
    quiverAdd(Object.assign({}, e, { label: item.label, fn: item.fn }));
  }
  const qSide = document.getElementById('side'), qEl = document.getElementById('quiver'), qMain = document.getElementById('q-main'), qDrop = document.getElementById('qdrop');
  const qText = label => String(label).replace(/\n/g, ' ');
  function renderQuiver() {
    const show = !S.explorer && !S.kb;
    qEl.hidden = !show;
    if (!show) return;
    // the popup menu can reach down over the bottom-left of the stage: the bar moves to its right while they would overlap
    const pw = qEl.parentElement.getBoundingClientRect(), sd = qSide.getBoundingClientRect(), qr = qEl.getBoundingClientRect();
    const avoid = document.body.classList.contains('menu-popup') && sd.width && sd.bottom > qr.top && sd.top < qr.bottom && sd.left < pw.left + pw.width / 2
      ? Math.max(0, Math.round(sd.right - pw.left + 8)) : 0;
    const pos = avoid ? [avoid + 'px', 'none', `min(560px, calc(100% - ${avoid + 12}px))`] : ['', '', ''];
    if (qEl.style.left !== pos[0]) Object.assign(qEl.style, { left: pos[0], transform: pos[1], width: pos[2] });
    const cur = quiver.current && quiverItem(quiver.current);
    const tiles = QUIVER_AREAS.map(([a, name]) => { const e = quiver.last[a]; return { key: a, name, item: e && quiverItem(e) }; })
      .concat([{ key: 'undo', name: _t('undo'), item: { label: '↶\n' + _t('undo') } }, { key: 'redo', name: _t('redo'), item: { label: '↷\n' + _t('redo') } }]);
    const sig = JSON.stringify([quiver.open, cur ? [cur.label, !!cur.active] : toolLabel(), tiles.map(t => t.item ? [t.item.label, !!t.item.active] : 0)]);
    if (sig === quiver.sig) return;
    quiver.sig = sig;
    qEl.classList.toggle('open', quiver.open);
    qMain.textContent = cur ? qText(cur.label) : toolLabel(); // nothing used yet: the tool in hand
    qMain.classList.toggle('on', !!(cur && cur.active));
    for (const b of qEl.querySelectorAll('.qx')) b.setAttribute('aria-expanded', String(quiver.open));
    qDrop.hidden = !quiver.open;
    qDrop.replaceChildren(...tiles.map(t => {
      const b = document.createElement('button'), [h, ...rest] = String(t.item ? t.item.label : '—').split('\n');
      b.className = 'qt' + (t.item && t.item.active ? ' on' : ''); b.dataset.k = t.key; b.disabled = !t.item;
      const area = document.createElement('i'); area.textContent = t.name;
      b.append(area, h); if (rest.length) { const sm = document.createElement('small'); sm.textContent = rest.join(' '); b.append(sm); }
      return b;
    }));
  }
  qMain.addEventListener('click', () => { if (quiver.current) quiverUse(quiver.current); else quiver.open = !quiver.open; schedule(); });
  for (const b of qEl.querySelectorAll('.qx')) b.addEventListener('click', () => { quiver.open = !quiver.open; schedule(); });
  qDrop.addEventListener('click', e => {
    const b = e.target.closest('.qt'); if (!b || b.disabled) return;
    const k = b.dataset.k;
    if (k === 'undo' || k === 'redo') { quiver.open = false; (k === 'undo' ? undoLocal : redoLocal)(); }
    else quiverUse(quiver.last[k]);
    schedule();
  });
  mscr.addEventListener('pointerdown', e => {
    e.preventDefault();
    if (S.instGone) { location.href = '/'; return; }
    if (S.authNeeded) { if (hasWork()) stash(); location.reload(); return; }
    if (S.ended) { S.ended = false; schedule(); return; }
    const menu = currentMenu(); if (!menu) return;
    const b = mscr.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    menuTap(menu, menuScreenRect(), [(e.clientX - b.left) * dpr, (e.clientY - b.top) * dpr]);
  });
  function drawPolys(polys, r, color, rect) {
    ctx.save(); ctx.strokeStyle = ctx.fillStyle = color;
    ctx.translate(rect.x, rect.y); ctx.scale(rect.s, rect.s);
    for (const pl of polys) tracePoly(ctx, pl, r);
    ctx.restore();
  }
  /** Session info above the side panel, revision / pending changes in the drawer, toasts over the canvas. */
  function renderStatus() {
    const m = S.model; if (!m) return;
    const me = S.me, sess = me && me.sessionMode;
    infoEl.innerHTML = [ // one span per line (landscape) or per " · " item (portrait)
      `<b>${S.online ? '●' : '○'} ${escapeHtml(S.canvasName || S.canvasId)}</b>${S.canvasName ? ' · ' + escapeHtml(S.canvasId) : ''}${S.busy ? ' …' : ''}`,
      `${isRoot ? _t('root instance') : _t('instance {0}', escapeHtml(instLabel()))}${sess ? ' · <span class="sess">' + _t('session') + '</span>' : ''}`,
      sess && !isRoot ? _t('role: {0}', escapeHtml(me.role ? me.role.preset || _t('custom') : _t('none'))) : '',
      _t('tool: {0}', escapeHtml(toolLabel(true))) + ' · ' + _t('mode: {0}', cfg.mode),
    ].filter(Boolean).map(t => `<span>${t}</span>`).join('');
    const pend = pendingCount(), R = S.revs;
    revEl.innerHTML = `<b>rev ${R.index}/${R.length}</b> · v${m.version} · c${m.compressCount}<br>` +
      (S.behind ? `<span class="pend">${S.behind.migratedTo ? _t('server has moved to {0} — FLIP to fetch', escapeHtml(S.behind.migratedTo)) : _t('server has v{0} — FLIP to fetch', S.behind.version != null ? S.behind.version : '?')}</span>` : pend ? `<span class="pend">${pend === 1 ? _t('{0} uncommitted change', pend) : _t('{0} uncommitted changes', pend)}</span>` : _t('no uncommitted changes'));
    const t = Date.now() - S.toastAt < 4000 ? S.toast : '';
    if (toastEl.textContent !== t) toastEl.textContent = t;
    renderQuiver();
    document.getElementById('b-commit').classList.toggle('hot', hasPending() && !S.behind);
    document.getElementById('b-flip').classList.toggle('hot', !!S.behind); // FLIP fetches while the pad is behind
  }
  /** Drawer, menu presentation and fold state; runs before anything is sized so both canvases measure the new layout.
   *  integrated / synced: the menu is a foldable popup over the canvas; local-cached / dedicated: the side panel is a
   *  separate small menu screen next to the input surface (foldable on mobile layouts only). */
  function applyPanels() {
    document.body.classList.toggle('drawer-closed', !cfg.drawer);
    document.body.classList.toggle('menu-popup', POPUP_MODES.includes(cfg.mode));
    drawerBtn.textContent = cfg.drawer ? '﹀' : '︿';
    // a folded menu still opens while the 6-key keyboard or the history explorer needs it
    const menuShown = cfg.menuOpen || !!S.kb || !!S.explorer;
    document.body.classList.toggle('menu-closed', !menuShown);
    menuBtn.classList.toggle('on', menuShown);
    menuBtn.textContent = '☰ ' + (menuShown ? (cfg.menuOpen ? _t('fold') : _t('keep open')) : _t('menu'));
  }
  const escapeHtml = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  /* ---------------- input ---------------- */
  function devPt(e) { const r = pad.getBoundingClientRect(), dpr = window.devicePixelRatio || 1; return [(e.clientX - r.left) * dpr, (e.clientY - r.top) * dpr]; }
  function toCanvas(p) { const R = S.view || S.rect; return [(p[0] - R.x) / R.s, (p[1] - R.y) / R.s]; }
  let activePointer = null;
  pad.addEventListener('pointerdown', e => {
    if (!S.model || !S.rect) return;
    e.preventDefault();
    if (S.instGone) { location.href = '/'; return; }
    if (S.authNeeded) { if (hasWork()) stash(); location.reload(); return; }
    if (S.ended) { S.ended = false; schedule(); return; }
    const p = devPt(e);
    if (activePointer != null) return;
    const c = toCanvas(p);
    if (CONTINUOUS[S.tool]) {
      if (S.explorer) return toast(_t('history explorer is read-only'));
      activePointer = e.pointerId; pad.setPointerCapture(e.pointerId);
      S.stroke = { tool: S.tool, pts: [c.map(v => Math.round(v * 2) / 2)] };
      schedule();
    } else {
      if (modeView().feedback === 'trail') { S.trail.push({ pts: [c], r: strokeRadius(S.tool) }); schedule(); }
      tap(c[0], c[1]);
    }
  });
  pad.addEventListener('pointermove', e => {
    if (e.pointerId !== activePointer || !S.stroke) return;
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    for (const ev of (evs.length ? evs : [e])) {
      const c = toCanvas(devPt(ev)).map(v => Math.round(v * 2) / 2), last = S.stroke.pts[S.stroke.pts.length - 1];
      if (Math.hypot(c[0] - last[0], c[1] - last[1]) >= 0.75) S.stroke.pts.push(c);
    }
    schedule();
  });
  function endStroke(e) {
    if (e.pointerId !== activePointer) return;
    activePointer = null;
    const s = S.stroke; if (!s) return;
    const pts = s.pts;
    if (modeView().feedback === 'trail') S.trail.push({ pts, r: strokeRadius(s.tool) });
    enqueue(async () => {
      if (s.tool === 'draw') await inkAdd([pts], cfg.brush.outer, cfg.brush.inner, cfg.color);
      else if (s.tool === 'erase') await inkErase([pts], cfg.erase.outer, cfg.erase.inner);
      else { await inkErase([pts], cfg.modify.erase, 0); await inkAdd([pts], cfg.modify.draw, 0, cfg.color); }
      if (S.stroke === s) S.stroke = null;
    });
  }
  pad.addEventListener('pointerup', endStroke);
  pad.addEventListener('pointercancel', endStroke);

  // Ctrl/⌘+Z undo, Ctrl/⌘+Shift+Z or Ctrl/⌘+Y redo (local revisions); with Alt, the virtual layer's; not while typing
  addEventListener('keydown', e => {
    if (S.kb || !(e.ctrlKey || e.metaKey)) return;
    const k = e.code === 'KeyZ' ? 'z' : e.code === 'KeyY' ? 'y' : e.key.toLowerCase(), [u, r] = e.altKey ? [undoVirtual, redoVirtual] : [undoLocal, redoLocal];
    if (k === 'z' && !e.shiftKey) u(); else if ((k === 'z' && e.shiftKey) || k === 'y') r(); else return;
    e.preventDefault(); schedule();
  });
  // Esc puts a picked menu item back
  addEventListener('keydown', e => { if (e.key === 'Escape' && S.pick && !S.kb) { S.pick = null; e.preventDefault(); schedule(); } });
  // physical keyboard while the text field is not focused (it normally is, see updateKbInput)
  addEventListener('keydown', e => {
    if (!S.kb || e.target === kbIn) return;
    if (e.key === 'Enter') kbEnter();
    else if (e.key === 'Escape') S.kb = null;
    else if (e.key === 'Backspace') kbBackspace();
    else if (e.key.length === 1) { S.kb.value += e.key; }
    else return;
    e.preventDefault(); kbSync(); kbIn.focus({ preventScroll: true }); schedule();
  });

  /* system buttons: tap / long-press */
  function bindButton(id, onTap, onLong) {
    const b = document.getElementById(id); let t0 = 0, timer = 0, fired = false;
    b.addEventListener('pointerdown', e => {
      e.preventDefault(); t0 = Date.now(); fired = false; b.classList.add('down');
      if (onLong) timer = setTimeout(() => { fired = true; b.classList.remove('down'); onLong(); }, 650);
    });
    const up = e => { if (!t0) return; clearTimeout(timer); b.classList.remove('down'); if (!fired && e.type === 'pointerup') onTap(); t0 = 0; };
    b.addEventListener('pointerup', up); b.addEventListener('pointerleave', up); b.addEventListener('pointercancel', up);
  }
  drawerBtn.addEventListener('click', () => { cfg.drawer = !cfg.drawer; saveCfg(); schedule(); });
  menuBtn.addEventListener('click', () => { cfg.menuOpen = !cfg.menuOpen; saveCfg(); schedule(); });
  bindButton('b-clear', clearInput, () => { S.trail = []; S.flipMarks = null; if (!S.explorer) clearCanvas(); schedule(); });
  bindButton('b-commit', () => enqueue(() => commit()));
  bindButton('b-flip', () => enqueue(() => flip()), () => enqueue(async () => {
    const ok = await commit(true);
    try { if (S.online && isRoot) await flipDisplay({ ended: true }); } catch (e) { /* display unreachable */ }
    if (!ok && hasPending()) stash();
    S.ended = true; S.menu.length = 0; S.kb = null;
    toast(ok ? _t('committed and ended') : _t('ended — uncommitted changes kept locally'));
  }));

  /* ---------------- witmed: the text mode editor on a screen over the pad (client/witmed.js) ----------------
     its files, snippets and settings are kept with the pad's own (STORE item witmed); F1 / ? opens its guide section */
  let witmedEd = null;
  /* witmed's syntax rule files of this instance (spec: rules defined in XML files): kept with witmed's data in the
     client data storage model; a file with the name of a built-in language replaces it */
  const witmedData = () => { const d = STORE.get('witmed'); return d && typeof d === 'object' ? d : {}; };
  const witmedRules = () => Array.isArray(witmedData().rules) ? witmedData().rules : [];
  function setWitmedRules(list) {
    if (witmedEd && !witmedEd.closed) throw new Error(_t('witmed is open: close it first (Shift+Q)'));
    STORE.set('witmed', Object.assign({}, witmedData(), { rules: list }));
    self.SBSyntax.load(list);
  }
  function addRuleFile() {
    chooseFile('.xml,.json,application/xml,text/xml,application/json', async file => {
      const SX = self.SBSyntax;
      let spec;
      try { spec = SX.parseRuleFile(await file.text()); SX.compile(spec); } catch (e) { return toast(_t('{0} is not a syntax rule file: {1}', file.name, e.message)); }
      if (!spec.name) return toast(_t('{0} is not a syntax rule file: {1}', file.name, 'name'));
      setWitmedRules(witmedRules().filter(r => r.name !== spec.name).concat([spec]));
      toast(_t('syntax rules {0} added ({1})', spec.name, (spec.extensions || []).join(', ')));
    });
  }
  const rulesMenu = () => ({
    title: _t('witmed syntax rules'), layout: 'wide', items: [it(('◀  ' + _t('back')), back), it(_t('add rule file…   .xml / .json'), addRuleFile)].concat(
      witmedRules().map(r => it(_t('remove {0}   ({1})', r.name, (r.extensions || []).join(', ')), () => enqueue(() => {
        setWitmedRules(witmedRules().filter(x => x.name !== r.name)); toast(_t('syntax rules {0} removed', r.name));
      }))),
      witmedRules().length ? [] : [it(_t('only the built-in languages so far'), null, { info: true })]),
  });
  /** doc: a text segObj to edit (editObject); without one, a selected text segObj opens, else the pad's files */
  function openWitmed(doc) {
    if (!(doc && typeof doc.text === 'string')) {
      doc = null;
      const p = primary(), o = p && objectOf(p);
      if (o && o.obj === 'text' && S.online && S.canvasId !== 'local') return enqueue(() => editObject(p));
    }
    S.menu.length = 0; schedule();
    if (witmedEd && !witmedEd.closed) return;
    witmedEd = self.SBWitmedUI.open({
      doc,
      el: document.getElementById('witmed'),
      load: () => STORE.get('witmed'), save: d => STORE.set('witmed', d),
      padTheme: () => ({ name: cfg.theme, dark: !!UI.pal.dark }),
      help: () => openDocs('witmed'),
      onClose: () => { witmedEd = null; schedule(); },
    });
  }

  /* ---------------- docs: the pad guide ----------------
     client/docs.md, put in the page by build.js as <script type="text/markdown" id="docs-md">; every "## id — title"
     section is a foldable <details>. `? docs` / F1 opens it with the section of the menu (or tool) in use unfolded. */
  const docsEl = document.getElementById('docs'), docBody = document.getElementById('docbody'), docFind = document.getElementById('docfind');
  const docsBtn = document.getElementById('b-docs');
  const docSecs = () => [...docBody.querySelectorAll('details')];
  function buildDocs() {
    if (docBody.childElementCount) return;
    const md = self.SBMarkdown, el = document.getElementById('docs-md');
    const d = md && el ? md.sections(el.textContent.replace(/<\\\/script/gi, '</script')) : { sections: [] };
    if (!d.sections.length) { docBody.innerHTML = '<p class="none">No guide in this page: it is bundled from client/docs.md by node build.js.</p>'; return; }
    docBody.innerHTML = (d.intro ? md.render(d.intro) : '') + d.sections.map(x =>
      `<details data-id="${md.esc(x.id)}"><summary>${md.inline(x.title)}</summary><div class="sec">${md.render(x.body)}</div></details>`).join('');
  }
  // menu title -> docs section; the menu stack is read from the top, so a submenu's own section wins
  const DOC_AREAS = [[/dynamics|^small segment/, 'dynamics'], [/^(export|import)/, 'exchange'], [/^(segment|snippets?|load snippet)\b/, 'segment'],
    [/^(calculator|graph)/, 'calc'], [/canvas/, 'canvas'], [/^viewport/, 'viewport'],
    [/^(instances?|roles?|role for|build a role|password|end|override|pick one source|new effective)\b/, 'instance'],
    [/^(settings|theme|mood|accent|new theme|delete (a custom|the) preset|text size)\b/, 'settings'],
    [/^draw$/, 'draw'], [/^line( ·|$)/, 'line'], [/^shape( ·|$)/, 'shape']];
  const TOOL_AREAS = { draw: 'draw', erase: 'draw', modify: 'draw', src: 'line', dst: 'line', cont: 'line', shape: 'shape', text: 'text',
    select: 'segment', selectAdd: 'segment', create: 'segment', resize: 'segment', position: 'segment', duplicate: 'segment' };
  function docsArea() {
    if (witmedEd && !witmedEd.closed) return 'witmed';
    if (S.kb) return 'keyboard';
    if (S.explorer) return 'history';
    for (let k = S.menu.length - 1; k >= 0; k--) {
      let t = ''; try { t = S.menu[k].build().title || ''; } catch (e) { /* a menu that needs state it lost */ }
      const hit = DOC_AREAS.find(a => a[0].test(t));
      if (hit) return hit[1];
    }
    return TOOL_AREAS[S.tool] || 'start';
  }
  function openDocs(id) {
    buildDocs();
    docsEl.hidden = false; docsBtn.classList.add('on');
    const sec = docSecs().find(x => x.dataset.id === id);
    if (sec) { sec.open = true; sec.scrollIntoView({ block: 'start' }); }
  }
  function closeDocs() { docsEl.hidden = true; docsBtn.classList.remove('on'); }
  function findDocs() {
    const q = docFind.value.trim().toLowerCase();
    for (const x of docSecs()) {
      const hit = !!q && x.textContent.toLowerCase().includes(q);
      x.style.display = !q || hit ? '' : 'none'; x.classList.toggle('hit', hit);
      if (hit) x.open = true;
    }
  }
  docsBtn.addEventListener('click', () => (docsEl.hidden ? openDocs(docsArea()) : closeDocs()));
  document.getElementById('doc-close').addEventListener('click', closeDocs);
  document.getElementById('doc-all').addEventListener('click', () => docSecs().forEach(x => { x.open = true; }));
  document.getElementById('doc-none').addEventListener('click', () => docSecs().forEach(x => { x.open = false; }));
  docFind.addEventListener('input', findDocs);
  addEventListener('keydown', e => {
    if (e.key === 'F1') { e.preventDefault(); docsEl.hidden ? openDocs(docsArea()) : closeDocs(); }
    else if (e.key === 'Escape' && !docsEl.hidden) { e.preventDefault(); e.stopImmediatePropagation(); closeDocs(); }
  }, true);

  addEventListener('resize', schedule);
  addEventListener('beforeunload', () => { if (hasWork()) stash(); STORE.flush(); });
  // file-oriented, when the browser asks before giving the data file back: the next tap opens it
  addEventListener('pointerdown', () => {
    if (STORE.info().state === 'permission') STORE.reopen().catch(storeFail);
  }, true);
  let workSig = '';
  if (INST) document.title = `sboard pad · ${INST}`;
  setInterval(() => {
    if (cfg.syncSec && !S.instGone && !S.authNeeded && !S.busy && !S.stroke && !S.kb && !S.explorer && Date.now() - S.lastSync >= cfg.syncSec * 1000) {
      S.lastSync = Date.now();
      enqueue(() => sync(false).catch(e => { S.online = false; toast(_t('sync failed: {0}', e.message)); }));
    }
    if (S.toast && Date.now() - S.toastAt < 4500) schedule();
    // file-oriented: the temp buffer follows the work into the file (the page may close before it can write)
    if (STORE.model === 'file' && STORE.info().state === 'ready' && S.revs && hasWork()) {
      const R = S.revs, sig = [S.canvasId, S.model.version, R.index, R.length, R.since.length, S.vl ? S.vl.rev : 0, PM.count(pmLive())].join();
      if (sig !== workSig) { workSig = sig; stash(); }
    }
  }, 1000);

  // test hook
  self.sboard = { S, cfg, core, commit, sync, flip, applyLocal, undoLocal, redoLocal, undoVirtual, redoVirtual, makeCommon, stash, restoreStash, tap, setTool, openMenu, rootMenu, currentMenu, enqueue, openDocs, docsArea, openWitmed, get witmed() { return witmedEd; }, get cache() { return cache; } };
  applyModeLayout();
  localModel();
  enqueue(async () => {
    await STORE.ready.catch(() => {}); // file-oriented: the data file first (its settings say which canvas to open)
    const i = STORE.info();
    if (i.state === 'permission') toast(_t('tap the pad to reopen the client data file {0}', i.file));
    else if (i.model === 'file' && i.state === 'none') toast(_t('file-oriented storage has no file yet: settings → data storage'));
    return connect();
  });
})();
