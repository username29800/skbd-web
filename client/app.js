/* sboard input end — point-and-flip pad. Runs from a single HTML file (see build.js). */
(function () {
  'use strict';
  const core = self.SBCore, UI = self.SBUI, Calc = self.SBCalc, Shapes = self.SBShapes, X = self.SBExchange;
  const pad = document.getElementById('pad'), ctx = pad.getContext('2d');
  const infoEl = document.getElementById('info'), revEl = document.getElementById('rev'), toastEl = document.getElementById('toast');
  const drawerBtn = document.getElementById('b-drawer'); // opens / closes the commit · clear · FLIP drawer
  const menuBtn = document.getElementById('b-menu'); // folds the menu (popup modes; side panel on mobile layouts, see index.src.html)
  const POPUP_MODES = ['integrated', 'synced']; // these show the menu as a foldable popup over the stage
  const mscr = document.getElementById('mscr'), mctx = mscr.getContext('2d'); // side panel: the menu (slit tiles), always on

  /* ---------------- config ---------------- */
  // instance: the last part of the URL (/mango4821); none = the root instance, the only one whose flips reach the display
  const INST = (/^\/([a-z]+\d{4})\/?$/.exec(location.pathname) || [])[1] || null;
  const isRoot = !INST;
  const instKey = k => INST ? `${k}@${INST}` : k; // pad state and settings are kept per instance
  /* ccws-web sketchboard (?ccws=light|dark&only=<prefix>&canvas=<id>) — ccws mode: the original pad with session mode
     fixed (its switch is not offered), the ccws theme (shared/ui.js HOST_THEMES.ccws; light / dark are the two choices),
     only the canvases bound to the sketchboard object (ids starting with <prefix>; new canvases come from the
     sketchboard), and its settings kept in the object instead of the browser: they come from the sketchboard window
     (parent.CCWSPadSeed[<prefix>]) and every change goes back to it ({ ccws: 'cfg', cfg }) */
  const QS = new URLSearchParams(location.search);
  const CCWS = /^(light|dark)$/.test(QS.get('ccws') || '') ? QS.get('ccws') : null;
  const ONLY = CCWS ? (QS.get('only') || '') : '';
  const mine = c => !ONLY || c.id.startsWith(ONLY);
  // the sketchboard keeps its own pad settings and temp buffer: the ordinary pad must not reopen an object's canvas
  const CFG_KEY = instKey('sboard.cfg'), STASH_KEY = instKey(CCWS ? 'sboard.stash.ccws' : 'sboard.stash');
  const ccwsSeed = () => { try { const s = parent !== window && parent.CCWSPadSeed && parent.CCWSPadSeed[ONLY]; return s && typeof s === 'object' ? JSON.parse(JSON.stringify(s)) : {}; } catch (e) { return {}; } };
  let ccwsMode = CCWS;
  // the sketchboard saves what the server holds: it first asks the pad to commit what is still pending here
  if (CCWS) addEventListener('message', e => {
    if (e.origin !== location.origin || !e.data || e.data.ccws !== 'flush') return;
    enqueue(async () => { let ok = false; try { ok = await commit(true); } finally { e.source.postMessage({ ccws: 'flushed', ok, canvas: S.canvasId }, location.origin); } });
  });
  const DEFAULT_CFG = {
    server: location.protocol.startsWith('http') ? location.origin : 'http://localhost:8080',
    mode: 'integrated', syncSec: 15, color: '#111111',
    brush: { outer: 3, inner: 0 }, erase: { outer: 14, inner: 0 }, modify: { erase: 8, draw: 3 },
    lineR: 2, textSize: 36, autoClearLines: true, inkTarget: 'auto', lastCanvas: null, drawer: true, menuOpen: true,
    dynamics: true, defaultSeg: true, smallSeg: 64, // segment dynamics: on; default segment auto-selected; "small" = longest side <= smallSeg px
    shape: { kind: 'circle', angle: 60, unit: 'deg' }, // shape tool: current shape; angle (and its unit) for the angle tool
    theme: 'sboard', themeMode: 'dark', // colour theme (shared/ui.js THEMES) and its mode: dark | light | system (follows the OS)
  };
  function lsGet(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }
  function lsSet(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } }
  const cfg = Object.assign({}, DEFAULT_CFG, CCWS ? ccwsSeed() : lsGet(CFG_KEY) || {});
  if (CCWS) cfg.themeMode = CCWS;
  cfg.shape = Object.assign({}, DEFAULT_CFG.shape, cfg.shape);
  const LEGACY_MODES = { separated: 'local-cached', blind: 'dedicated', async: 'synced' }; // earlier names
  if (LEGACY_MODES[cfg.mode]) cfg.mode = LEGACY_MODES[cfg.mode];
  const saveCfg = () => {
    if (!CCWS) return lsSet(CFG_KEY, cfg);
    try { parent.postMessage({ ccws: 'cfg', cfg: JSON.parse(JSON.stringify(cfg)) }, location.origin); } catch (e) { /* opened on its own: kept for this visit only */ }
    return true;
  };
  document.body.classList.toggle('drawer-closed', !cfg.drawer); // before the first paint: no slide-out animation on load
  document.body.classList.toggle('menu-closed', !cfg.menuOpen);
  document.body.classList.toggle('menu-popup', POPUP_MODES.includes(cfg.mode));
  /** Colour theme: CSS variables for the page, the palette for the canvas-drawn menu, overlays and pad surround.
      cfg.theme is a preset key (shared/ui.js THEMES: built-in, or a custom preset of the server, cached in THEMES_KEY);
      while a new preset is being made (themeDraft) the draft is shown instead, as a live preview. */
  const THEMES_KEY = 'sboard.themes';
  let themeDraft = null;
  UI.setCustomThemes(lsGet(THEMES_KEY) || []);
  function applyTheme() { UI.applyThemeCss(CCWS ? UI.setTheme('ccws', ccwsMode) : UI.setTheme(themeDraft ? Object.assign({ key: 'preview' }, themeDraft, { label: themeDraft.label || 'new preset' }) : cfg.theme, cfg.themeMode)); } // menu taps redraw by themselves
  applyTheme(); // before the first paint
  /** the server's custom presets (GET /api/themes), kept for the next start */
  async function loadThemes() {
    try { const r = await api('GET', '/api/themes'); UI.setCustomThemes(r.presets); lsSet(THEMES_KEY, r.presets); } catch (e) { /* offline: the cached ones */ }
    applyTheme(); schedule();
  }
  UI.onSystemTheme(() => { if (cfg.themeMode === 'system') { applyTheme(); schedule(); } });

  /* ---------------- state ---------------- */
  const S = {
    model: null, canvasId: null, syncedLen: 0, syncedCursor: 0, online: false, pendingBlobs: new Map(),
    tool: 'draw', menu: [], rootScroll: 0, sel: [], points: { src: [], dst: [], cont: [], pick: [] },
    explorer: null, kb: null, stroke: null, trail: [], ended: false, rect: null, view: null,
    viewport: null, vpPick: null, // viewport { x, y, w, h } (canvas px); vpPick = { w, h, prev, tool } while placing its top-left
    calc: { expr: '', result: '', angle: 'rad', fx: 'sin(x)', xr: [-10, 10], yr: null, integ: false, ab: [0, 3] },
    instName: '', instGone: false, authNeeded: false, me: null, // me = /api/whoami: { caps, allCaps, protected, ... }
    behind: null, // server head ({ id, version, migratedTo }) when this pad's canvas is not the latest: commits wait for FLIP
    preMerge: [], // pre-merge-default buffer: ids of segments made into the default segment, merged into it at commit
    attachments: {}, attach: null, // attachments: { previewSourceId: {name, mime, size} } of this canvas; attach = file waiting to be placed
    snippet: null, flipMarks: null, textPreset: null, toast: '', toastAt: 0, serverAutoFlip: true, lastSync: 0, busy: false,
  };
  // in a wspc-web window (the sboard pad app): the window's dock icon hides or shows the app's ribbon, which here is the
  // menu panel; the state comes from the window ({ wspc: 'ribbon', show }) and is not kept in the pad's settings
  if (parent !== window) {
    addEventListener('message', e => {
      if (e.origin !== location.origin || e.source !== parent || !e.data || e.data.wspc !== 'ribbon') return;
      S.ribbonOff = !e.data.show; schedule();
    });
    try { parent.postMessage({ wspc: 'ribbon?' }, location.origin); } catch (e) { /* not a page of this server */ }
  }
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
    if (!r.ok) { const e = new Error(d.error || 'HTTP ' + r.status); e.status = r.status; e.code = d.code; throw e; }
    return d;
  }
  async function apiBin(p) {
    const r = await fetch(cfg.server.replace(/\/$/, '') + p, { headers: instHeaders({}) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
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
  const hasPending = () => S.model && (S.model.length !== S.syncedLen || S.model.cursor !== S.syncedCursor);
  const pendingCount = () => S.model ? S.model.length - S.syncedLen : 0;
  function loadPayload(p) {
    if (S.canvasId !== p.id) { newCache(p.id); S.sel = []; S.trail = []; S.viewport = null; S.vpPick = null; }
    S.model = new core.CanvasModel(p);
    S.model.allSources();
    S.canvasId = p.id; S.syncedLen = S.model.length; S.syncedCursor = S.model.cursor; S.behind = null; // a payload is the latest
    S.pendingBlobs = new Map(); S.lastSync = Date.now();
    S.attachments = Object.assign({}, p.attachments);
    if (typeof p.autoFlip === 'boolean') S.serverAutoFlip = p.autoFlip;
    cfg.lastCanvas = p.id; saveCfg();
    pruneSel(); schedule();
  }
  function localModel() {
    S.model = new core.CanvasModel({ id: 'local', width: 1600, height: 1000 });
    S.canvasId = 'local'; S.syncedLen = 0; S.syncedCursor = 0; newCache('local'); S.attachments = {};
  }
  /** The server ended this instance (via <instance URL>/term): drop its local state and stop taking input. */
  function instanceGone() {
    if (S.instGone) return;
    S.instGone = true; S.menu.length = 0; S.kb = null;
    if (!CCWS) lsSet(CFG_KEY, null); // the sketchboard's settings are its object's
    lsSet(STASH_KEY, null);
    schedule();
  }
  const can = cap => !S.me || S.me.caps.indexOf(cap) >= 0;
  async function connect() {
    if (S.instGone) return;
    try {
      S.me = await api('GET', '/api/whoami'); S.authNeeded = false;
      if (INST) S.instName = S.me.name || '';
      loadThemes();
      if (!can('sync/read')) throw new Error('this instance lacks sync/read');
      const list = await api('GET', '/api/canvases');
      S.online = true;
      const live = list.filter(c => !c.migratedTo && mine(c));
      if (!live.length && !can('sys/canvas')) throw new Error(S.me.sessionMode ? 'no canvas in this instance\'s role scope' : 'no canvas, and this instance lacks sys/canvas');
      const asked = new URLSearchParams(location.search).get('canvas'); // e.g. a wspc canvas entry opened in the pad
      let id = asked && live.find(c => c.id === asked) ? asked : live.find(c => c.id === cfg.lastCanvas) ? cfg.lastCanvas : (live[0] || {}).id;
      if (CCWS && !id) throw new Error('the sketchboard canvas is not on the server');
      let p = id ? await api('GET', `/api/canvases/${encodeURIComponent(id)}`) : await api('POST', '/api/canvases', { width: 1600, height: 1000 });
      // offline work: replay it onto the server canvas as pending changes (rasters inlined before the cache switches)
      const localLines = [];
      if (S.canvasId === 'local' && S.model) for (let t = 0; t < S.model.cursor; t++) localLines.push(wireLine(S.model.entryAt(t)));
      loadPayload(p);
      if (localLines.length && !applyLocal(localLines.map(core.parseEntry), true, { keepPre: true })) toast('offline changes could not be applied to ' + p.id);
      restoreStash();
      toast(`connected · ${S.canvasId}`);
    } catch (e) {
      if (S.instGone) return;
      S.online = false;
      if (!S.model) localModel();
      toast('offline (' + e.message + ') — working locally');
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
  function localTruncate(t) {
    const m = S.model;
    if (t >= m.backup.length) m.truncate(t);
    else { m.backup.length = t; m.history.length = 0; m.invalidateFrom(t); m.cursor = Math.min(m.cursor, t); }
    S.syncedLen = Math.min(S.syncedLen, t);
  }
  /**
   * Validate + append entries to the local timeline (the input-side temp buffer).
   * An operation on the default segment itself (move, resize, duplicate, z-order, detach, ...) first merges the
   * pre-merge-default buffer into it, so it acts on everything the default segment shows. opts.keepPre: the caller
   * deals with the buffer (erasing, the commit-time merge, replays).
   */
  function applyLocal(entries, quiet, opts) {
    if (S.explorer) { toast('history explorer is read-only'); return false; }
    if (!entries.length) return true;
    const m = S.model;
    let flushed = false;
    if (!(opts && opts.keepPre) && S.preMerge.length && entries.some(touchesDefault) && m.current().segs[DEFAULT_SEG]) {
      const live = preMergeLive();
      if (live.length) { entries = [core.makeEntry(DEFAULT_SEG, 'MRG', live)].concat(entries); flushed = true; }
    }
    try {
      core.validateEntries(m.current(), entries, {
        recipes: m.recipes, onBlob: (id, b) => { cache.putBytes(id, b); S.pendingBlobs.set(id, b); },
      });
    } catch (e) { if (!quiet) toast('rejected: ' + e.message); return false; }
    if (m.cursor < m.length) localTruncate(m.cursor);
    for (const e of entries) m.append(e, true);
    m.cursor = m.length;
    if (flushed) S.preMerge = [];
    pruneSel(); schedule();
    return true;
  }
  /**
   * Every commit attempt:
   *   1. verify with the server that this pad's canvas is the latest (GET .../head: same canvas, same version);
   *   2. if it is not, refuse the commit until the changes are fetched with FLIP (pending work stays on the pad);
   *   3. if it is, send the new changes as history log entries (the server still refuses with 409 if someone
   *      committed in between, which counts as step 2).
   */
  async function commit(quiet) {
    if (!S.online) { stash(); toast('offline — changes kept in the temp buffer'); return false; }
    if (S.canvasId === 'local') { await connect(); if (S.canvasId === 'local') return false; }
    await flushPreMerge(); // the pre-merge-default buffer goes into the default segment now, as one MRG
    const m = S.model;
    const lines = [];
    for (let t = S.syncedLen; t < m.length; t++) lines.push(wireLine(m.entryAt(t)));
    if (!lines.length && m.cursor === S.syncedCursor) { if (!quiet) toast('nothing to commit'); return true; }
    for (let attempt = 0; ; attempt++) {
      try {
        const approval = await requestApproval(); // 1
        if (!approval) { refuseBehind(); return false; } // 2
        // 3: the entries go UI.COMMIT_BATCH (24) at a time — wait for the previous batch's answer, compress, send — and the
        // last batch commits them all at once (4 happens on the server)
        const B = UI.COMMIT_BATCH, url = `/api/canvases/${encodeURIComponent(S.canvasId)}/commit`, parts = Math.max(0, Math.ceil(lines.length / B) - 1);
        for (let k = 0; k < parts; k++) {
          await api('POST', url + '/part', { approval, part: k, entries: lines.slice(k * B, (k + 1) * B) }, true);
          if (lines.length > 4 * B) toast(`sending ${(k + 1) * B}/${lines.length} changes…`);
        }
        const p = await api('POST', url, {
          version: m.version, keep: S.syncedLen, entries: lines.slice(parts * B), cursor: m.cursor, ui: Object.assign(uiSnapshot(), { hint: '' }), approval,
          staged: parts,
        }, true);
        const moved = p.id !== S.canvasId;
        loadPayload(p); lsSet(STASH_KEY, null);
        toast(moved ? `max compaction reached → continued on ${p.id}` : `committed ${lines.length} change(s) · v${p.version}`);
        return true;
      } catch (e) {
        // another pad's approval is current (validSyncHead): ours was used up; ask again a few times, then give up
        if (e.status === 409 && e.code === 'approval' && attempt < 3) { await new Promise(r => setTimeout(r, 400 * (attempt + 1))); continue; }
        if (e.status === 409 && e.code === 'approval') { stash(); toast('commit refused: another commit holds the turn — try again in a moment (changes kept)'); }
        else if (e.status === 409) { await checkHead().catch(() => {}); if (!S.behind) S.behind = { id: S.canvasId, version: null }; refuseBehind(); }
        else if (S.instGone) return false;
        else { stash(); toast('commit failed: ' + e.message); }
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
    toast(`commit refused: the canvas changed on the server${to} — press FLIP to fetch the changes, then commit`);
  }
  /** FLIP while behind: load the server's latest canvas and replay this pad's pending changes on top of it. */
  async function fetchLatest() {
    const pend = pendingCount();
    let p = await api('GET', `/api/canvases/${encodeURIComponent(S.canvasId)}`);
    for (let k = 0; p.migratedTo && k < 8; k++) p = await api('GET', `/api/canvases/${encodeURIComponent(p.migratedTo)}`);
    if (hasPending()) await rebasePending(p); else loadPayload(p);
    lsSet(STASH_KEY, null); if (hasPending()) stash(); // the temp buffer follows the new base
    toast(`fetched ${S.canvasId} v${S.model.version}` + (pend ? ` — ${pendingCount()} pending change(s) re-applied on top; commit to send them` : ''));
  }
  /** Replays local pending entries on top of the server's current model. */
  async function rebasePending(payload) {
    const m = S.model, pend = [];
    for (let t = S.syncedLen; t < m.length; t++) pend.push(core.parseEntry(core.formatEntry(m.entryAt(t))));
    const blobs = S.pendingBlobs;
    let p = payload || await api('GET', `/api/canvases/${encodeURIComponent(S.canvasId)}`);
    if (p.migratedTo) p = await api('GET', `/api/canvases/${encodeURIComponent(p.migratedTo)}`);
    loadPayload(p); S.pendingBlobs = blobs;
    let dropped = 0;
    for (const e of pend) if (!applyLocal([e], true, { keepPre: true })) dropped++;
    if (dropped) toast(`${dropped} pending change(s) no longer apply and were dropped`);
  }
  async function sync(manual) {
    if (!S.online || S.canvasId === 'local') { await connect(); return; }
    S.me = await api('GET', '/api/whoami'); // 410 once the instance was ended elsewhere, 401 when its login lapsed; also picks up new capabilities
    let p = await api('GET', `/api/canvases/${encodeURIComponent(S.canvasId)}`);
    if (p.migratedTo) p = await api('GET', `/api/canvases/${encodeURIComponent(p.migratedTo)}`);
    S.lastSync = Date.now();
    if (typeof p.autoFlip === 'boolean') S.serverAutoFlip = p.autoFlip;
    if (p.id === S.canvasId && p.version === S.model.version) { S.behind = null; if (manual) toast('up to date'); return; }
    // with pending work the pad only learns it is behind; the changes come in with FLIP (or "sync now")
    if (hasPending() && !manual) { S.behind = { id: p.id, version: p.version, migratedTo: null }; schedule(); return; }
    if (hasPending()) await rebasePending(p); else loadPayload(p);
    if (manual) toast(`synced · v${S.model.version}`);
  }
  /** synced mode: committed state (what the output end shows), cached per commit. */
  let committedMemo = null;
  function committedState() {
    const t = Math.min(S.syncedCursor, S.syncedLen), key = `${S.canvasId}:${S.model.version}:${t}:${S.model.length}`;
    if (!committedMemo || committedMemo.key !== key) committedMemo = { key, st: S.model.stateAt(t) };
    return committedMemo.st;
  }
  /** FLIP: when the pad is behind the server it fetches the changes (and flips nothing); otherwise it flips. */
  async function flip(extraUi) {
    if (S.online && S.canvasId !== 'local' && !S.explorer && (S.behind || !(await checkHead()))) return fetchLatest();
    return flipDisplay(extraUi);
  }
  async function flipDisplay(extraUi) {
    // synced mode: the line reference points and segment geometry markers are shown as of the last flip
    S.flipMarks = { canvasId: S.canvasId, sel: S.sel.slice(), points: JSON.parse(JSON.stringify(S.points)) }; schedule();
    if (!isRoot) { toast('flipped (this instance only — the display follows the root instance)'); return; }
    if (!S.online || S.canvasId === 'local') { toast('flip needs the output server'); return; }
    const body = { canvasId: S.canvasId, ui: Object.assign(uiSnapshot(), extraUi || {}) };
    if (S.explorer) body.previewCursor = S.explorer.cursor;
    await api('POST', '/api/flip', body);
    toast(S.explorer ? `flipped preview ${S.explorer.cursor}/${S.model.length}` : 'flipped');
  }
  function stash() {
    const m = S.model; if (!m || S.instGone) return;
    const lines = []; for (let t = S.syncedLen; t < m.length; t++) lines.push(wireLine(m.entryAt(t)));
    if (!lines.length) return;
    if (!lsSet(STASH_KEY, { canvasId: S.canvasId, version: m.version, keep: S.syncedLen, lines, preMerge: preMergeLive() })) toast('temp buffer too large for local storage');
  }
  function restoreStash() {
    const st = lsGet(STASH_KEY);
    if (!st || st.canvasId !== S.canvasId) return;
    if (st.version === S.model.version && st.keep === S.syncedLen) {
      if (applyLocal(st.lines.map(core.parseEntry), true, { keepPre: true })) toast(`restored ${st.lines.length} uncommitted change(s)`);
      S.preMerge = st.preMerge || []; S.preMerge = preMergeLive();
      lsSet(STASH_KEY, null);
      return;
    }
    // the canvas moved on since (e.g. a commit was refused, then the page closed): replay the work on the latest state
    let kept = 0;
    for (const l of st.lines) if (applyLocal([core.parseEntry(l)], true, { keepPre: true })) kept++;
    S.preMerge = st.preMerge || []; S.preMerge = preMergeLive();
    lsSet(STASH_KEY, null); if (hasPending()) stash();
    if (st.lines.length) toast(`restored ${kept} of ${st.lines.length} uncommitted change(s) on the latest v${S.model.version}`);
  }

  /* ---------------- helpers ---------------- */
  const curState = () => S.explorer ? S.model.stateAt(S.explorer.cursor) : S.model.current();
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
    return [await newEntry(DEFAULT_SEG, 0, 0, core.blankRaster(S.model.width, S.model.height))];
  }
  /**
   * Where new ink goes: the selected segment (NEW + MRG), the default segment, or nowhere (a free segment).
   * Default segment (nothing selected): the new segment's id goes into the pre-merge-default buffer (S.preMerge) and
   * it stays a segment of its own until the commit, which merges the whole buffer into the default segment with ONE
   * MRG (the default segment itself is created then if needed) and empties the buffer. So a commit carries one merge
   * instead of one per stroke, and the output end renders one merge instead of a chain of canvas-sized ones.
   */
  function inkInto() {
    if (cfg.inkTarget !== 'auto') return { id: null };
    const sel = explicitSel();
    if (sel.length) return { id: sel[0] };
    if (autoDefault()) return { id: DEFAULT_SEG, defer: true };
    return { id: null };
  }
  /** Adds a new segment's entries to the timeline: merged into its target now, or (default segment) kept in the buffer. */
  function inkPlace(es, nid, into) {
    if (into.defer) { if (applyLocal(es)) S.preMerge.push(nid); return; }
    if (into.id) es.push(core.makeEntry(into.id, 'MRG', [nid]));
    applyLocal(es);
  }
  const touchesDefault = e => e.seg === DEFAULT_SEG || e.params.some(p => p === DEFAULT_SEG);
  /** the buffer's segments that still exist (an undo, a clear or a replay may have removed some) */
  function preMergeLive() {
    if (!S.model) return [];
    const st = S.model.current(), seen = new Set();
    return S.preMerge.filter(id => id !== DEFAULT_SEG && st.segs[id] && !seen.has(id) && seen.add(id));
  }
  /** the commit-time merge: (create the default segment and) MRG default <buffer>, then the buffer is emptied */
  async function flushPreMerge() {
    const live = preMergeLive();
    if (!live.length) { S.preMerge = []; return; }
    const es = (await defaultEntries()).concat([core.makeEntry(DEFAULT_SEG, 'MRG', live)]);
    if (applyLocal(es, true, { keepPre: true })) S.preMerge = [];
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
    const W = S.model.width, H = S.model.height;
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
    const st = curState(), p = primary(), pend = preMergeLive();
    let targets = p ? [p] : core.segmentsIntersecting(st, bb);
    if (p === DEFAULT_SEG || (!p && autoDefault() && pend.length)) {
      // the default segment includes the ink still waiting in the pre-merge-default buffer (before the first commit
      // there is no default segment yet: then only that ink is erased, as the default segment alone would be)
      const hit = new Set(core.segmentsIntersecting(st, bb));
      targets = (p ? [p] : []).concat(pend.filter(id => hit.has(id)));
    }
    if (!targets.length) { toast('nothing to erase here'); return; }
    const r = makeRaster(bb, g => shape(g, polys, rOut, rIn, '#000'));
    const bytes = await UI.encodeRaster(r);
    const es = [];
    for (const t of targets) { const nid = core.randomId('e'); es.push(await newEntry(nid, bb.x, bb.y, r, bytes), core.makeEntry(t, 'SUB', [nid])); }
    applyLocal(es, false, { keepPre: true });
  }
  async function addFreeSegment(x, y, r, select) {
    const nid = core.randomId('s');
    if (applyLocal([await newEntry(nid, Math.round(x), Math.round(y), r)]) && select) S.sel = [nid];
  }

  /* ---------------- tools ---------------- */
  const TOOLS = {
    draw: 'draw', erase: 'erase', modify: 'modify', src: 'line src', dst: 'line dst', cont: 'continuous line',
    select: 'select', selectAdd: 'select +', create: 'create segment (2 corners)', resize: 'resize (new bottom-right)',
    position: 'position (new top-left)', duplicate: 'duplicate (tap target)', text: 'text (tap top-left)',
    graph: 'place graph (2 corners)', vpos: 'viewport top-left (tap)', snippet: 'place snippet (tap top-left)', shape: 'shape', attach: 'place attachment (tap top-left)', extract: 'extract segment (2 corners)',
  };
  /** Status label of the current tool; the shape tool names its shape and the point it waits for. */
  const INKING = { draw: 1, erase: 1, modify: 1, src: 1, dst: 1, cont: 1, shape: 1, text: 1 };
  function toolLabel(short) {
    const into = INKING[S.tool] && !explicitSel().length && autoDefault() && (S.tool === 'erase' ? curState().segs[DEFAULT_SEG] || preMergeLive().length : cfg.inkTarget === 'auto') ? ' → default segment' : '';
    return baseToolLabel(short) + into;
  }
  function baseToolLabel(short) {
    if (S.tool !== 'shape') return TOOLS[S.tool];
    const K = Shapes.KINDS[cfg.shape.kind], n = S.points.pick.length;
    if (short) return `shape: ${K.label}`;
    return `shape: ${K.label}${cfg.shape.kind === 'angle' ? ' ' + fmtAngle() : ''} · point ${n + 1}/${K.steps.length}: ${K.steps[n]}`;
  }
  const fmtAngle = () => { const v = +cfg.shape.angle.toFixed(4); return cfg.shape.unit === 'rad' ? `${v} rad` : `${v}°`; };
  const CONTINUOUS = { draw: 1, erase: 1, modify: 1 };
  function setTool(t) {
    if (S.tool === 'cont' && t !== 'cont') finishCont();
    if (S.tool === 'vpos' && t !== 'vpos' && S.vpPick) { S.viewport = S.vpPick.prev; S.vpPick = null; toast('viewport placement cancelled'); }
    S.tool = t; S.points.pick = []; S.menu.length = 0; schedule();
  }
  function finishCont() {
    const pts = S.points.cont.slice(); S.points.cont = [];
    if (pts.length >= 2) enqueue(() => inkAdd([pts], cfg.lineR, 0, cfg.color));
  }
  function drawLines() {
    const { src, dst } = S.points;
    if (!src.length || !dst.length) { toast('need at least one src and one dst point'); return; }
    const polys = []; for (const a of src) for (const b of dst) polys.push([a, b]);
    enqueue(async () => {
      await inkAdd(polys, cfg.lineR, 0, cfg.color);
      toast(`${polys.length} line(s) drawn`);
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
      case 'select': { const id = hitSegment(st, x, y); S.sel = id ? [id] : []; break; }
      case 'selectAdd': {
        const id = hitSegment(st, x, y); if (!id) break;
        const k = S.sel.indexOf(id); k >= 0 ? S.sel.splice(k, 1) : S.sel.push(id); break;
      }
      case 'create': case 'graph': case 'extract': {
        S.points.pick.push(P);
        if (S.points.pick.length < 2) break;
        const [a, b] = S.points.pick; S.points.pick = [];
        const x0 = Math.min(a[0], b[0]), y0 = Math.min(a[1], b[1]), w = Math.max(1, Math.abs(a[0] - b[0])), h = Math.max(1, Math.abs(a[1] - b[1]));
        if (S.tool === 'create') enqueue(() => addFreeSegment(x0, y0, core.blankRaster(w, h), true));
        else if (S.tool === 'extract') enqueue(() => extractArea(x0, y0, w, h));
        else enqueue(() => placeGraph(x0, y0, w, h));
        break;
      }
      case 'resize': case 'position': case 'duplicate': {
        const p = primary(); if (!p) { toast('select a segment first'); break; }
        const g = st.segs[p];
        if (S.tool === 'resize') applyLocal([core.makeEntry(p, 'RSZ', [Math.max(1, P[0] - g.x), Math.max(1, P[1] - g.y)])]);
        else if (S.tool === 'position') applyLocal([core.makeEntry(p, 'POS', P)]);
        else { const nid = core.randomId('s'); if (applyLocal([core.makeEntry(nid, 'DUP', [p, P[0], P[1]])])) S.sel = [nid]; }
        break;
      }
      case 'text': {
        const preset = S.textPreset; S.textPreset = null;
        openKeyboard('text', preset || '', v => { if (v) enqueue(() => placeText(P[0], P[1], v)); });
        break;
      }
      case 'attach': enqueue(() => placeAttachment(P)); break;
      case 'snippet': {
        if (!S.snippet) { toast('choose a snippet first'); break; }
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
    if (op === 'DEL') { if (!sel.length) return toast('nothing selected'); applyLocal(sel.map(id => core.makeEntry(id, 'DEL', []))); S.sel = []; }
    else { if (sel.length < 2) return toast('select a target and at least one more segment'); applyLocal([core.makeEntry(sel[0], op, sel.slice(1))]); S.sel = [sel[0]]; }
    S.menu.length = 0; schedule();
  }
  function clearCanvas() {
    const st = curState();
    if (!st.order.length) return toast('canvas already empty');
    applyLocal(st.order.slice().reverse().map(id => core.makeEntry(id, 'DEL', [])));
    toast('canvas cleared (undoable in history)');
  }
  function clearInput() {
    S.points = { src: [], dst: [], cont: [], pick: [] }; S.stroke = null; S.trail = []; S.flipMarks = null;
    if (pendingCount() || hasPending()) {
      const m = S.model;
      if (S.canvasId === 'local') { localTruncate(0); m.cursor = 0; }
      else enqueue(async () => { const p = await api('GET', `/api/canvases/${encodeURIComponent(S.canvasId)}`); loadPayload(p); });
      toast('discarded uncommitted changes');
    } else toast('point buffers cleared');
    lsSet(STASH_KEY, null);
    schedule();
  }

  /* ---------------- exchange: export / import ----------------
   * Export (canvas, segment, snippet): .skbd / .sbml come from the server; png / jpeg / webp / pdf are rendered here
   * from the same committed data (canvas: the server's render.png; segment / snippet: its raster). Uncommitted
   * changes are not included. Import takes .skbd / .sbml only (canvas file -> new canvas, segment or snippet file ->
   * snippet); png / jpeg / webp / pdf come in only as an attachment segment: a preview raster (the image, or a card for
   * a PDF) placed like a snippet, with the original kept on the server (see server.js "exchange").
   */
  const FORMATS = ['skbd', 'sbml', 'png', 'jpeg', 'webp', 'pdf'];
  const FMT_LABEL = { skbd: '.skbd   sboard file (JSON) — re-importable', sbml: '.sbml   sboard file (XML) — re-importable', png: '.png   image', jpeg: '.jpg   image', webp: '.webp   image', pdf: '.pdf   document' };
  const fileExt = f => f === 'jpeg' ? 'jpg' : f;
  const fmtSize = n => n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KiB' : (n / 1048576).toFixed(1) + ' MiB';
  function needServer() { if (!S.online || S.canvasId === 'local') throw new Error('export / import need the server (this pad is offline)'); }
  function saveFile(name, blob) {
    const url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  async function fetchFile(p) {
    const r = await fetch(cfg.server.replace(/\/$/, '') + p, { headers: instHeaders({}) });
    if (!r.ok) { const d = await r.json().catch(() => ({})); throw new Error(d.error || 'HTTP ' + r.status); }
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
    if (!blob || blob.type !== X.MIME[fmt]) throw new Error(`this browser cannot write ${fmt} images`);
    return blob;
  }
  const rasterImage = async (b64, fmt) => encodeImage(UI.canvasFromRaster(await UI.decodeBlob(core.b64decode(b64))), fmt);
  const pendingNote = () => hasPending() ? ' (uncommitted changes not included)' : '';
  function exportCanvas(fmt) {
    enqueue(async () => {
      needServer();
      const id = S.canvasId, base = `/api/canvases/${encodeURIComponent(id)}`;
      const blob = X.DOC_FORMATS.indexOf(fmt) >= 0 ? await fetchFile(`${base}/export?format=${fmt}`)
        : fmt === 'png' ? await fetchFile(`${base}/render.png?max=${core.LIMITS.MAX_DIM}`)
          : await encodeImage(await canvasFromImage(await fetchFile(`${base}/render.png?max=${core.LIMITS.MAX_DIM}`)), fmt);
      saveFile(`${id}.${fileExt(fmt)}`, blob); toast(`exported ${id}.${fileExt(fmt)}${pendingNote()}`);
    });
  }
  function exportSegment(seg, fmt) {
    enqueue(async () => {
      needServer();
      const base = `/api/canvases/${encodeURIComponent(S.canvasId)}`;
      if (fmt === 'original') {
        const a = attachmentOf(seg); if (!a) throw new Error(`${seg} is not an attachment`);
        saveFile(a.name, await fetchFile(`${base}/attachments/${a.src}`)); return toast(`saved ${a.name}`);
      }
      const url = `${base}/segments/${encodeURIComponent(seg)}/export`;
      const blob = X.DOC_FORMATS.indexOf(fmt) >= 0 ? await fetchFile(`${url}?format=${fmt}`)
        : await rasterImage(JSON.parse(await (await fetchFile(`${url}?format=skbd`)).text()).raster, fmt);
      const name = `${S.canvasId}_${seg}.${fileExt(fmt)}`;
      saveFile(name, blob); toast(`exported ${name}${pendingNote()}`);
    });
  }
  function exportSnippet(sn, fmt) {
    enqueue(async () => {
      needServer();
      const q = sess() ? `store=${encodeURIComponent(sn.store)}` : '', enc = encodeURIComponent(sn.name);
      const blob = X.DOC_FORMATS.indexOf(fmt) >= 0 ? await fetchFile(`/api/snippets/${enc}/export?format=${fmt}${q ? '&' + q : ''}`)
        : await rasterImage(core.b64encode(await apiBin(`/api/snippets/${enc}${q ? '?' + q : ''}`)), fmt);
      saveFile(`${sn.name}.${fileExt(fmt)}`, blob); toast(`exported ${sn.name}.${fileExt(fmt)}`);
    });
  }
  /** The attachment a segment shows (committed or not): only while it still has the original's preview source. */
  function attachmentOf(seg) {
    const g = curState().segs[seg], a = g && S.attachments[g.src];
    return a ? Object.assign({ src: g.src }, a) : null;
  }
  /** One chooser for everything: sboard files are imported, images and PDF become attachments (decided by content). */
  function importFile(accept) {
    if (!S.online || S.canvasId === 'local') return toast('import needs the server (this pad is offline)');
    chooseFile(accept, async file => {
      const bytes = new Uint8Array(await file.arrayBuffer()), mime = X.sniff(bytes);
      if (mime) return prepareAttachment(file.name, mime, bytes);
      const r = await api('POST', '/api/import', { data: new TextDecoder().decode(bytes) });
      if (r.kind !== 'canvas') return toast(`imported ${r.from} as snippet "${r.name}" — segment → from snippet to place it`);
      toast(`imported ${r.from} as canvas ${r.id}`);
      if (hasPending() && !(await commit(true))) return; // refused: stay here; the new canvas is under canvas → load
      loadPayload(await api('GET', `/api/canvases/${encodeURIComponent(r.id)}`)); S.menu.length = 0;
    });
  }
  /** Preview raster for an attachment: the image fitted into 60% of the canvas, or a card for a PDF. */
  async function prepareAttachment(name, mime, bytes) {
    let r;
    if (mime === X.MIME.pdf) r = pdfCard(name, bytes.length);
    else {
      let bmp;
      try { bmp = await createImageBitmap(new Blob([bytes], { type: mime })); } catch (e) { throw new Error(`cannot read ${name} as ${mime}`); }
      const sz = S.model.size, k = Math.min(1, sz.w * 0.6 / bmp.width, sz.h * 0.6 / bmp.height);
      const w = Math.max(1, Math.round(bmp.width * k)), h = Math.max(1, Math.round(bmp.height * k));
      r = makeRaster({ x: 0, y: 0, w, h }, g => { g.imageSmoothingQuality = 'high'; g.drawImage(bmp, 0, 0, w, h); });
    }
    S.attach = { name, mime, bytes, raster: r };
    setTool('attach'); toast(`tap the top-left corner for ${name} (${r.w}×${r.h})`);
  }
  function pdfCard(name, size) {
    const w = 320, h = 96;
    return makeRaster({ x: 0, y: 0, w, h }, g => {
      g.fillStyle = '#ffffff'; g.fillRect(1, 1, w - 2, h - 2);
      g.strokeStyle = '#868e96'; g.lineWidth = 2; g.strokeRect(1, 1, w - 2, h - 2);
      g.fillStyle = '#e03131'; g.fillRect(14, 14, 52, 68);
      g.fillStyle = '#ffffff'; g.font = '700 17px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('PDF', 40, 48);
      g.textAlign = 'left'; g.fillStyle = '#111111'; g.font = '600 16px system-ui, sans-serif';
      let t = name; while (t.length > 2 && g.measureText(t).width > w - 96) t = t.slice(0, -2) + '…';
      g.fillText(t, 80, 38);
      g.fillStyle = '#495057'; g.font = '14px system-ui, sans-serif'; g.fillText(`${fmtSize(size)} · attachment`, 80, 62);
    });
  }
  /** Upload the original (linked to the preview's source id), then add the preview as a new, unmerged segment. */
  async function placeAttachment(P) {
    const at = S.attach; if (!at) return toast('choose a file first (exchange → attach file)');
    needServer();
    const bytes = await UI.encodeRaster(at.raster), src = core.sourceIdForBlob(bytes);
    const meta = await api('POST', `/api/canvases/${encodeURIComponent(S.canvasId)}/attachments`, { src, name: at.name, mime: at.mime, b64: core.b64encode(at.bytes) });
    S.attachments[src] = { name: meta.name, mime: meta.mime, size: meta.size };
    const nid = core.randomId('a');
    if (applyLocal([await newEntry(nid, P[0], P[1], at.raster, bytes)])) { S.sel = [nid]; toast(`attached ${meta.name} as ${nid} (commit to keep it)`); }
    S.attach = null; S.tool = 'select';
  }
  const formatMenu = (title, go, extra) => () => ({
    title, layout: 'wide', items: [it('◀  back', back)].concat(extra || [], FORMATS.map(f => it(FMT_LABEL[f], () => go(f)))),
  });
  const exchangeMenu = () => {
    const p = primary(), att = p && attachmentOf(p);
    return {
      title: 'export / import', layout: 'wide', items: [
        it('◀  back', back),
        it(`export canvas ${S.canvasId} ▸`, () => openMenu(formatMenu(`export canvas ${S.canvasId}`, exportCanvas))),
        it(p ? `export segment ${p}${att ? '  (attachment)' : ''} ▸` : 'export segment ▸   (select one first)', () => {
          if (!p) return toast('select a segment first (segment → select)');
          openMenu(formatMenu(`export segment ${p}`, f => exportSegment(p, f), att ? [it(`original file   ${att.name}`, () => exportSegment(p, 'original'))] : []));
        }),
        it('export snippet ▸', () => enqueue(async () => {
          const list = await api('GET', '/api/snippets');
          openMenu(() => ({
            title: 'export which snippet', layout: 'wide', items: [it('◀  back', back)].concat(
              list.map(sn => it(`${sn.name}   (${sn.w}×${sn.h})${sess() ? '   ' + sn.store : ''}`, () => openMenu(formatMenu(`export snippet ${sn.name}`, f => exportSnippet(sn, f))))),
              list.length ? [] : [it('no snippets yet', null, { info: true })]),
          }));
        })),
        it('import file…   .skbd / .sbml → canvas or snippet', () => importFile('.skbd,.sbml,application/json,application/xml,text/xml')),
        it('attach file…   png / jpeg / webp / pdf → attachment', () => importFile('.png,.jpg,.jpeg,.webp,.pdf,image/png,image/jpeg,image/webp,application/pdf')),
        att && it(`open original   ${att.name}  (${fmtSize(att.size)})`, () => exportSegment(p, 'original')),
      ].filter(Boolean),
    };
  };

  /* ---------------- history explorer ---------------- */
  function enterExplorer() {
    S.menu.length = 0;
    enqueue(async () => {
      if (hasPending() && S.online && S.canvasId !== 'local' && !(await commit(true))) return; // refused: stay put
      S.explorer = { cursor: S.model.cursor, orig: S.model.cursor };
    });
  }
  function explorerMenu() {
    const E = S.explorer, m = S.model, n = m.length;
    const e = E.cursor > 0 ? m.entryAt(E.cursor - 1) : null;
    const go = c => () => { E.cursor = Math.max(0, Math.min(n, c)); pruneSel(); };
    const label = e ? `${core.formatEntry(e).split(' = ')[0]}  ${core.describeEntry(e)}` : 'base snapshot';
    return {
      title: `history explorer · ${E.cursor} / ${n}`, layout: 'wide', items: [
        { label: label + (E.cursor < m.backup.length ? '  [backup]' : ''), info: true },
        { label: '◀  undo (previous)', fn: go(E.cursor - 1) },
        { label: '▶  redo (next)', fn: go(E.cursor + 1) },
        { label: '⏮  oldest', fn: go(0) },
        { label: '⏭  latest', fn: go(n) },
        { label: '✔  set here', fn: () => { const c = E.cursor; S.explorer = null; m.cursor = c; if (S.online && S.canvasId !== 'local') enqueue(() => commit(true)); toast(`cursor set to ${c}`); } },
        { label: '✕  leave unchanged', fn: () => { S.explorer = null; pruneSel(); } },
      ],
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
    kbLabel.textContent = k.title + (coarsePointer ? '  ·  tap the field for the system keyboard' : '  ·  type here or use the keys in the menu panel');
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
    else if (k.level === 'y') items = [it(k.shift ? 'Y' : 'y', () => kbType('y')), it(k.shift ? 'Z' : 'z', () => kbType('z')), it('␣\nspace', () => kbType(' ')),
      it('⌫\nbackspace', kbBackspace), it('⏎\nenter', kbEnter), it('⇧\nshift', () => { k.shift = !k.shift; k.level = 'root'; }, { active: k.shift })];
    else if (k.level === 'sym') items = [it('abc', lv('root')), it('⌫', kbBackspace), it('⏎', kbEnter), it('esc', () => { S.kb = null; })].concat(SYMS.map(c => it(c, () => kbType(c))));
    else items = KB_GROUPS[k.level].split('').map(c => it(k.shift ? c.toUpperCase() : c, () => kbType(c)));
    return { title: `${k.title}: ${k.secret ? '•'.repeat(k.value.length) : k.value}▏`, layout: 'square', items, scroll: k.scroll };
  }

  /* ---------------- menus ---------------- */
  const it = (label, fn, x) => Object.assign({ label, fn }, x || {});
  function openMenu(build, x) { S.menu.push(Object.assign({ build, scroll: 0 }, x || {})); schedule(); }
  function back() {
    if (S.kb) return kbBack();
    if (S.explorer) return;
    S.menu.pop(); schedule();
  }
  function currentMenu() {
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
    items: [it('◀', back)].concat(values.map(v => it((f || String)(v), () => { set(v); saveCfg(); back(); }, { active: get() === v }))),
  });
  const COLORS = [['#111111', 'black'], ['#d6336c', 'red'], ['#1c7ed6', 'blue'], ['#2b8a3e', 'green'], ['#f08c00', 'orange'], ['#7048e8', 'violet'], ['#ffffff', 'white']];
  const RADII = [1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48];

  const rootMenu = () => ({
    title: 'menu', layout: 'square', items: [
      it('✎\ndraw', () => openMenu(drawMenu)),
      it('╱\nline', () => openMenu(lineMenu)),
      it('▣\nsegment', () => openMenu(segMenu)),
      it('∑\ncalc', () => openMenu(calcMenu)),
      it('△\nshape', () => openMenu(shapeMenu), { active: S.tool === 'shape' }),
      it('T\ntext', () => setTool('text'), { active: S.tool === 'text' }),
      it('⟲\nhistory', enterExplorer),
      it('▤\ncanvas', () => openMenu(canvasMenu)),
      it('⛶\nviewport', () => openMenu(viewportMenu), { active: !!S.viewport }),
      it('⇄\nexchange', () => openMenu(exchangeMenu)),
      dynOn() && it('◫\ndynamics', () => openMenu(dynamicsMenu)),
      it('⚙\nsettings', () => openMenu(settingsMenu)),
    ].filter(Boolean),
  });
  const drawMenu = () => ({
    title: 'draw', layout: 'square', items: [
      it('◀', back),
      toolItem('✎\ndraw', 'draw'), toolItem('⌫\nerase', 'erase'), toolItem('↻\nmodify', 'modify'),
      it(`brush\nr ${cfg.brush.outer}`, () => openMenu(pick('brush outer radius', RADII, () => cfg.brush.outer, v => { cfg.brush.outer = v; cfg.brush.inner = Math.min(cfg.brush.inner, v - 1); }))),
      it(`hollow\nr ${cfg.brush.inner}`, () => openMenu(pick('brush inner radius (0 = solid)', [0].concat(RADII.filter(r => r < cfg.brush.outer)), () => cfg.brush.inner, v => { cfg.brush.inner = v; }))),
      it(`eraser\nr ${cfg.erase.outer}`, () => openMenu(pick('eraser outer radius', RADII, () => cfg.erase.outer, v => { cfg.erase.outer = v; cfg.erase.inner = Math.min(cfg.erase.inner, v - 1); }))),
      it(`eraser hollow\nr ${cfg.erase.inner}`, () => openMenu(pick('eraser inner radius', [0].concat(RADII.filter(r => r < cfg.erase.outer)), () => cfg.erase.inner, v => { cfg.erase.inner = v; }))),
      it(`modify ✕\nr ${cfg.modify.erase}`, () => openMenu(pick('modify: erase radius', RADII, () => cfg.modify.erase, v => { cfg.modify.erase = v; cfg.modify.draw = Math.min(cfg.modify.draw, v); }))),
      it(`modify ✎\nr ${cfg.modify.draw}`, () => openMenu(pick('modify: draw radius (≤ erase radius)', RADII.filter(r => r <= cfg.modify.erase), () => cfg.modify.draw, v => { cfg.modify.draw = v; }))),
      it(`color\n${(COLORS.find(c => c[0] === cfg.color) || [0, cfg.color])[1]}`, () => openMenu(pick('color', COLORS.map(c => c[0]), () => cfg.color, v => { cfg.color = v; }, v => COLORS.find(c => c[0] === v)[1]))),
    ],
  });
  const lineMenu = () => ({
    title: `line · src ${S.points.src.length} · dst ${S.points.dst.length} · cont ${S.points.cont.length}`, layout: 'square', items: [
      it('◀', back),
      toolItem('○\nsrc point', 'src'), toolItem('×\ndst point', 'dst'),
      it(`╱\ndraw ${S.points.src.length}×${S.points.dst.length}`, () => { drawLines(); S.menu.length = 0; }),
      it('∅\nclear buf', () => { S.points.src = []; S.points.dst = []; toast('line buffers cleared'); }),
      it(`auto clear\n${cfg.autoClearLines ? 'on' : 'off'}`, () => { cfg.autoClearLines = !cfg.autoClearLines; saveCfg(); }, { active: cfg.autoClearLines }),
      toolItem('⌇\ncontinuous', 'cont'),
      it('✔\nfinish cont.', () => { finishCont(); S.menu.length = 0; }),
      it(`line\nr ${cfg.lineR}`, () => openMenu(pick('line radius', RADII, () => cfg.lineR, v => { cfg.lineR = v; }))),
    ],
  });
  /** Shape tool: pick a shape (selects the tool), then tap its points; the angle tool takes its angle from here. */
  const shapeMenu = () => {
    const sh = cfg.shape, n = S.points.pick.length;
    const kind = k => it(`${Shapes.KINDS[k].icon}\n${Shapes.KINDS[k].label}`, () => { sh.kind = k; saveCfg(); setTool('shape'); },
      { active: S.tool === 'shape' && sh.kind === k });
    return {
      title: `shape · ${Shapes.KINDS[sh.kind].label}${S.tool === 'shape' && n ? ` · ${n} point${n === 1 ? '' : 's'}` : ''}`, layout: 'square', items: [
        it('◀', back),
      ].concat(Object.keys(Shapes.KINDS).map(kind), [
        it(`angle\n${fmtAngle()}`, () => openKeyboard(`angle (${sh.unit === 'rad' ? 'radians' : 'degrees'})`, Calc.fmt(sh.angle), v => {
          try {
            const a = Calc.evaluate(Calc.parse(v), { angle: 'rad', vars: {} }); // expressions allowed: pi/3, 180-35
            if (!(a > 0 && Shapes.toRadians(a, sh.unit) < 2 * Math.PI)) throw new Error(`angle must be between 0 and ${sh.unit === 'rad' ? '2π' : '360°'}`);
            sh.angle = a; saveCfg();
          } catch (e) { toast(e.message); }
        })),
        it(`unit\n${sh.unit === 'rad' ? 'radian' : 'degree'}`, () => { sh.unit = sh.unit === 'rad' ? 'deg' : 'rad'; saveCfg(); }),
        it('∅\nclear points', () => { S.points.pick = []; toast('shape points cleared'); }),
        it(`line\nr ${cfg.lineR}`, () => openMenu(pick('line radius', RADII, () => cfg.lineR, v => { cfg.lineR = v; }))),
      ]),
    };
  };
  const segMenu = () => ({
    title: `segment · ${S.sel.length ? S.sel.join(', ') : 'none selected'}`, layout: 'square', items: [
      it('◀', back),
      toolItem('☝\nselect', 'select'), toolItem('☝+\nselect add', 'selectAdd'),
      it('∅\nunselect', () => { S.sel = []; }),
      toolItem('▭\ncreate', 'create'),
      it('🗑\nremove', () => segOp('DEL')),
      toolItem('⤡\nresize', 'resize'), toolItem('✥\nposition', 'position'), toolItem('⧉\nduplicate', 'duplicate'),
      it('⊕\nmerge', () => segOp('MRG')), it('⊖\nsubtract', () => segOp('SUB')),
      it('→✂\nto snippet', saveSnippet), it('✂→\nfrom snippet', () => enqueue(snippetMenu)),
      it(`ink\n${cfg.inkTarget === 'auto' ? 'into selected' : 'always new'}`, () => { cfg.inkTarget = cfg.inkTarget === 'auto' ? 'free' : 'auto'; saveCfg(); }),
      dynOn() && it('◫\ndynamics ▸', () => openMenu(dynamicsMenu)),
      it(dynOn() ? '◫✕\ndisable dynamics' : '◫\nenable dynamics', () => {
        cfg.dynamics = !dynOn(); saveCfg();
        toast(dynOn() ? 'segment dynamics on' : 'segment dynamics off: nothing is selected automatically');
      }, { active: dynOn() }),
    ].filter(Boolean),
  });

  /* ---------------- segment dynamics ----------------
   * Default segment: a blank, canvas-sized segment with the fixed id "default". While dynamics and the default segment
   * are on and nothing is selected, it counts as the selection: ink and text go into it — through the pre-merge-default
   * buffer, merged at commit (see inkInto) — the eraser erases it (and the buffered ink), and segment tools act on it. Extended operations: capture (core op CAP) and extract.
   */
  async function clearDefault() {
    const pend = preMergeLive(); // ink still waiting to merge belongs to the default segment: cleared too
    const es = pend.map(id => core.makeEntry(id, 'DEL', []));
    if (curState().segs[DEFAULT_SEG]) es.push(core.makeEntry(DEFAULT_SEG, 'DEL', []));
    es.push(await newEntry(DEFAULT_SEG, 0, 0, core.blankRaster(S.model.width, S.model.height)));
    if (applyLocal(es, false, { keepPre: true })) { S.preMerge = []; toast(`default segment cleared (${S.model.width}×${S.model.height})`); }
  }
  async function mergeIntoDefault(small) {
    const st = curState(), n = cfg.smallSeg;
    const ids = st.order.filter(id => id !== DEFAULT_SEG && (!small || Math.max(st.segs[id].w, st.segs[id].h) <= n));
    if (!ids.length) return toast(small ? `no segment of ${n}px or less` : 'no other segment to merge');
    const es = (await defaultEntries()).concat([core.makeEntry(DEFAULT_SEG, 'MRG', ids)]);
    if (applyLocal(es, false, { keepPre: true })) { S.preMerge = preMergeLive(); S.sel = S.sel.filter(id => ids.indexOf(id) < 0); toast(`merged ${ids.length} segment(s) into the default segment`); }
  }
  /** Capture: the first selected segment is the region, the other selected segments give the content. */
  function captureSelected() {
    const sel = explicitSel();
    if (sel.length < 2) return toast('select the region first, then (select +) the segments to capture from');
    const nid = core.randomId('c');
    if (applyLocal([core.makeEntry(nid, 'CAP', sel)])) { S.sel = [nid]; toast(`captured ${sel.length - 1} segment(s) inside ${sel[0]} into ${nid}`); }
  }
  /**
   * Extract: a fully filled segment f over the area, CAP of the targets inside f into a new segment, then f cut out of
   * every target (a DUP of f per SUB, since SUB consumes its arguments) and f deleted. Targets: the selected segments,
   * or (nothing selected) every segment overlapping the area.
   */
  async function extractArea(x, y, w, h) {
    const st = curState(), sel = explicitSel();
    const hit = id => { const g = st.segs[id]; return g.x < x + w && g.y < y + h && x < g.x + g.w && y < g.y + g.h; };
    const targets = (sel.length ? sel : st.order).filter(hit);
    if (!targets.length) return toast('no segment in that area');
    const full = core.blankRaster(w, h); full.data.fill(255);
    const f = core.randomId('f'), nid = core.randomId('x');
    const es = [await newEntry(f, x, y, full), core.makeEntry(nid, 'CAP', [f].concat(targets))];
    for (const t of targets) { const k = core.randomId('f'); es.push(core.makeEntry(k, 'DUP', [f, x, y]), core.makeEntry(t, 'SUB', [k])); }
    es.push(core.makeEntry(f, 'DEL', []));
    if (applyLocal(es)) { S.sel = [nid]; toast(`extracted ${w}×${h} from ${targets.length} segment(s) into ${nid}`); }
  }
  /** Detach: the default segment becomes a common segment in its place (DUP + ORD below + DEL), and a new blank default is made. */
  async function detachDefault() {
    const d = curState().segs[DEFAULT_SEG];
    if (!d) return toast('there is no default segment yet');
    const nid = core.randomId('g');
    const es = [core.makeEntry(nid, 'DUP', [DEFAULT_SEG, d.x, d.y]), core.makeEntry(nid, 'ORD', ['below', DEFAULT_SEG]), core.makeEntry(DEFAULT_SEG, 'DEL', []),
      await newEntry(DEFAULT_SEG, 0, 0, core.blankRaster(S.model.width, S.model.height))];
    if (applyLocal(es)) { S.sel = [nid]; toast(`default segment detached as ${nid}; a new blank default segment is in use`); }
  }
  /** Z-order of the selected segments (or the default segment when nothing is selected), keeping their relative order. */
  function restack(where) {
    const st = curState(), sel = explicitSel(), ids = sel.length ? sel : primary() ? [primary()] : [];
    if (!ids.length) return toast('select a segment first');
    const z = ids.slice().sort((a, b) => st.order.indexOf(a) - st.order.indexOf(b));
    if (where === 'bottom') z.reverse();
    if (applyLocal(z.map(id => core.makeEntry(id, 'ORD', [where])))) toast(`${ids.join(', ')} → ${where}`);
  }
  const dynamicsMenu = () => {
    const st = curState(), d = st.segs[DEFAULT_SEG], sel = explicitSel();
    return {
      title: 'segment dynamics', layout: 'wide', items: [
        it('◀  back', back),
        it(`default segment: ${d ? `${d.w}×${d.h}` : 'not created yet'} · ${autoDefault() ? (sel.length ? 'not in use (something is selected)' : 'selected automatically') : 'off'}${preMergeLive().length ? ` · ${preMergeLive().length} waiting to merge at commit` : ''}`, null, { info: true }),
        it(`default segment:  ${cfg.defaultSeg !== false ? 'enabled' : 'disabled'}`, () => { cfg.defaultSeg = cfg.defaultSeg === false; saveCfg(); }, { active: cfg.defaultSeg !== false }),
        it('clear default segment  (delete + recreate)', () => enqueue(clearDefault)),
        it('detach default segment  (keep it as a common segment, start a new default)', () => enqueue(detachDefault)),
        it('merge all into default segment', () => enqueue(() => mergeIntoDefault(false))),
        it(`merge small segments into default  (≤ ${cfg.smallSeg}px)`, () => enqueue(() => mergeIntoDefault(true))),
        it(`small segment size:  ≤ ${cfg.smallSeg}px  (longest side) ▸`, () => openMenu(() => ({
          title: 'small segment: longest side up to', layout: 'square', items: [it('◀', back)].concat([8, 16, 32, 64, 96, 128, 192, 256, 512].map(v => it(`${v}px`, () => { cfg.smallSeg = v; saveCfg(); back(); }, { active: cfg.smallSeg === v })),
            [it('✎\nother…', () => openKeyboard('small segment size (px)', String(cfg.smallSeg), v => {
              const n = Math.round(Number(v));
              if (!(n >= 1 && n <= core.LIMITS.MAX_DIM)) return toast(`enter 1–${core.LIMITS.MAX_DIM}`);
              cfg.smallSeg = n; saveCfg(); back();
            }))]),
        }))),
        it(sel.length >= 2 ? `capture into a new segment  (inside ${sel[0]}: ${sel.slice(1).join(', ')})` : 'capture into a new segment  (select region, then select + content)', captureSelected),
        it('extract segment  (tap top-left, then bottom-right)', () => setTool('extract'), { active: S.tool === 'extract' }),
        it(`put segment on top  (${sel.length ? sel.join(', ') : d && autoDefault() ? DEFAULT_SEG : 'select one'})`, () => restack('top')),
        it(`put segment on bottom  (${sel.length ? sel.join(', ') : d && autoDefault() ? DEFAULT_SEG : 'select one'})`, () => restack('bottom')),
      ],
    };
  };
  function saveSnippet() {
    const p = primary(); if (!p) return toast('select a segment first');
    if (!S.online) return toast('snippets are stored on the output server');
    openKeyboard('snippet name', p, name => {
      if (!name) return;
      enqueue(async () => {
        const r = await cache.raster(curState().segs[p].src);
        const bytes = await UI.encodeRaster(r);
        await api('POST', `/api/snippets/${encodeURIComponent(name)}`, { b64: core.b64encode(bytes) });
        toast(`snippet "${name}" saved`);
      });
    });
  }
  async function snippetMenu() {
    const list = await api('GET', '/api/snippets');
    if (sess()) return openMenu(sessionSnippetMenu(list));
    openMenu(() => ({
      title: 'load snippet', layout: 'wide', items: [it('◀  back', back)].concat(list.map(s => it(`${s.name}   (${s.w}×${s.h})`, () => enqueue(async () => {
        S.snippet = { name: s.name, bytes: await apiBin(`/api/snippets/${encodeURIComponent(s.name)}`) };
        setTool('snippet');
      })))).concat(list.length ? [] : [it('no snippets yet', null, { info: true })]),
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
      title: 'snippets · mine, my children\'s, public', layout: 'wide', items: [it('◀  back', back)].concat(list.map(s => it(`${s.name}   (${s.w}×${s.h})   ${where(s)}`, () => openMenu(() => ({
        title: `snippet ${s.name} · ${where(s)}`, layout: 'wide', items: [
          it('◀  back', back),
          it('use  (tap the top-left on the canvas)', () => { S.menu.length = 0; use(s); }),
          s.store !== 'public' && it('publish ▸  (with a comment)', () => openKeyboard('comment for the public snippet', '', comment => enqueue(async () => {
            const r = await api('POST', `/api/snippets/${encodeURIComponent(s.name)}/publish`, { store: s.store, comment });
            list.push({ name: r.name, w: s.w, h: s.h, store: 'public', comment, by: me }); toast(`published ${r.name}`);
          }))),
          (s.store === me || (s.store === 'public' && (isRoot || s.by === me))) && it('delete', () => enqueue(async () => {
            await api('DELETE', `/api/snippets/${encodeURIComponent(s.name)}?store=${encodeURIComponent(s.store)}`);
            list.splice(list.indexOf(s), 1); toast(`deleted ${s.name}`); back();
          })),
        ].filter(Boolean),
      }))))).concat(list.length ? [] : [it('no snippets yet', null, { info: true })]),
    };
  };
  function calcEval() {
    const c = S.calc;
    try { const v = Calc.evaluate(Calc.parse(c.expr || '0'), { angle: c.angle, vars: { ans: parseFloat(c.result) || 0 } }); c.result = Calc.fmt(v); }
    catch (e) { c.result = 'error: ' + e.message; }
  }
  const calcMenu = () => ({
    title: 'calculator', layout: 'wide', items: [
      it('◀  back', back),
      it(`expr:  ${S.calc.expr || '…'}`, () => openKeyboard('expr', S.calc.expr, v => { S.calc.expr = v; calcEval(); })),
      it(`=  ${S.calc.result || '(tap to evaluate)'}`, calcEval),
      it(`angle:  ${S.calc.angle.toUpperCase()}`, () => { S.calc.angle = S.calc.angle === 'rad' ? 'deg' : 'rad'; if (S.calc.expr) calcEval(); }),
      it('result → text (tap position)', () => { if (!S.calc.result) return toast('no result yet'); S.textPreset = S.calc.result; setTool('text'); }),
      it('expression → text (tap position)', () => { S.textPreset = `${S.calc.expr} = ${S.calc.result}`; setTool('text'); }),
      it('graph ▸', () => openMenu(graphMenu)),
    ],
  });
  function parsePair(v, allowEmpty) {
    if (allowEmpty && !v.trim()) return null;
    const parts = v.split(/[,;]/).map(s => Calc.evaluate(Calc.parse(s), { angle: 'rad', vars: {} }));
    if (parts.length !== 2 || !parts.every(isFinite) || parts[0] >= parts[1]) throw new Error('enter "a,b" with a < b');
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
      title: 'graphing', layout: 'wide', items: [
        it('◀  back', back),
        it(`f(x) =  ${c.fx}`, () => openKeyboard('f(x)', c.fx, v => { try { Calc.parse(v); c.fx = v; } catch (e) { toast(e.message); } })),
        it('presets ▸', () => openMenu(() => ({
          title: 'graph presets', layout: 'square',
          items: [it('◀', back)].concat(Calc.PRESETS.map(([n, e]) => it(`${n}\n${e}`, () => { c.fx = e; back(); }, { active: c.fx === e }))),
        }))),
        it(`x range:  [${c.xr.map(Calc.fmt).join(', ')}]`, pairInput('x range a,b', c.xr, v => { c.xr = v; })),
        it(`y range:  ${c.yr ? '[' + c.yr.map(Calc.fmt).join(', ') + ']' : 'auto'}`, pairInput('y range a,b (empty = auto)', c.yr, v => { c.yr = v; }, true)),
        it(`integrate (shade area):  ${c.integ ? 'on' : 'off'}`, () => { c.integ = !c.integ; }, { active: c.integ }),
        it(`∫ from ${Calc.fmt(c.ab[0])} to ${Calc.fmt(c.ab[1])}` + (c.integ ? `   =  ${integ}` : ''), pairInput('integration bounds a,b', c.ab, v => { c.ab = v; })),
        it('place graph on canvas (tap 2 corners)', () => setTool('graph')),
      ],
    };
  };
  function canvasInfo() {
    const m = S.model;
    return `${S.canvasId}${S.online ? '' : ' (offline)'} · v${m.version} · compactions ${m.compressCount} · pos ${m.cursor}/${m.length} · pending ${pendingCount()}`;
  }
  /**
   * Canvas size editor: type a number or step it with the − / + buttons. o: { title, w, h, apply, presets, done(w, h) }
   * Returns a menu factory; the edited size lives in the closure while the menu is open.
   */
  const SIZE_STEPS = [10, 50, 100, 500];
  function sizeEditor(o) {
    const ed = { w: o.w, h: o.h, step: 100 };
    const MIN = o.min || core.LIMITS.MIN_CANVAS, MAX = { w: o.maxW || core.LIMITS.MAX_DIM, h: o.maxH || core.LIMITS.MAX_DIM };
    const clamp = (key, v) => Math.max(MIN, Math.min(MAX[key], Math.round(v)));
    const typeIn = (key, label) => () => openKeyboard(`${label} (${MIN}-${MAX[key]})`, String(ed[key]), v => {
      const n = parseInt(v, 10);
      if (!isFinite(n)) return toast('enter a whole number');
      if (n < MIN || n > MAX[key]) toast(`${label} clamped to ${MIN}-${MAX[key]}`);
      ed[key] = clamp(key, n);
    });
    const bump = (key, d) => () => { ed[key] = clamp(key, ed[key] + d); };
    return () => ({
      title: `${o.title}  ·  ${ed.w} × ${ed.h}`, layout: 'square', items: [
        it('◀', back),
        it(`W\n${ed.w}`, typeIn('w', 'width')), it(`W\n− ${ed.step}`, bump('w', -ed.step)), it(`W\n+ ${ed.step}`, bump('w', ed.step)),
        it(`step\n${ed.step}`, () => { ed.step = SIZE_STEPS[(SIZE_STEPS.indexOf(ed.step) + 1) % SIZE_STEPS.length]; }),
        it(`H\n${ed.h}`, typeIn('h', 'height')), it(`H\n− ${ed.step}`, bump('h', -ed.step)), it(`H\n+ ${ed.step}`, bump('h', ed.step)),
      ].concat(o.presets ? [it('presets ▸', () => openMenu(() => ({
        title: 'canvas size presets', layout: 'square', items: [it('◀', back)].concat([[1600, 1000], [1920, 1080], [2400, 1600], [1000, 1400], [1200, 1200]].map(([w, h]) =>
          it(`${w}\n× ${h}`, () => { ed.w = w; ed.h = h; back(); }, { active: ed.w === w && ed.h === h }))),
      })))] : []).concat([it(o.apply, () => o.done(ed.w, ed.h))]),
    });
  }
  /**
   * Canvas resize as history: a temporary empty 1x1 segment is created, used as the segment id that records the
   * canvas-size change, then deleted (NEW tmp / CSZ on tmp / DEL tmp). Pending like any edit until COMMIT; undoable.
   */
  async function resizeCanvas(w, h) {
    S.menu.length = 0;
    if (w === S.model.width && h === S.model.height) return toast(`canvas is already ${w}×${h}`);
    const tmp = core.randomId('z');
    const es = [await newEntry(tmp, 0, 0, core.blankRaster(1, 1)), core.makeEntry(tmp, 'CSZ', [w, h]), core.makeEntry(tmp, 'DEL', [])];
    if (applyLocal(es)) toast(`canvas resized to ${w}×${h} (commit to send)`);
  }
  /** Canvas → snippet: composite every segment (z-order) into one temporary raster, cropped to the ink, and save it. Nothing is committed. */
  function canvasToSnippet() {
    if (!S.online) return toast('snippets are stored on the output server');
    const st = curState();
    if (!st.order.length) return toast('canvas is empty');
    openKeyboard('snippet name', S.canvasId, name => {
      if (!name) return;
      enqueue(async () => {
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const id of st.order) { const g = st.segs[id]; x0 = Math.min(x0, g.x); y0 = Math.min(y0, g.y); x1 = Math.max(x1, g.x + g.w); y1 = Math.max(y1, g.y + g.h); }
        x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(st.size.w, x1); y1 = Math.min(st.size.h, y1);
        if (x1 <= x0 || y1 <= y0) return toast('no segment lies inside the canvas');
        const out = core.blankRaster(x1 - x0, y1 - y0);
        for (const id of st.order) { const g = st.segs[id]; core.blitOver(out, await cache.raster(g.src), g.x - x0, g.y - y0); }
        await api('POST', `/api/snippets/${encodeURIComponent(name)}`, { b64: core.b64encode(await UI.encodeRaster(out)) });
        toast(`snippet "${name}" saved (${out.w}×${out.h}, ${st.order.length} segment(s) merged)`);
      });
    });
  }
  /* ---------------- viewport (zoom into part of the canvas) ---------------- */
  /** The viewport in effect now: none while a new top-left is being placed (the whole canvas is shown for pointing). */
  function activeViewport() { return S.vpPick ? null : S.viewport; }
  function clampViewport(v) {
    const sz = S.model.size, w = Math.min(v.w, sz.w), h = Math.min(v.h, sz.h);
    return { x: Math.max(0, Math.min(Math.round(v.x), sz.w - w)), y: Math.max(0, Math.min(Math.round(v.y), sz.h - h)), w, h };
  }
  /** Start placing a w x h viewport: the viewport is suspended until the top-left marker is pointed at. */
  function pickViewport(w, h) {
    S.menu.length = 0;
    const prev = S.vpPick ? S.vpPick.prev : S.viewport, tool = S.vpPick ? S.vpPick.tool : S.tool;
    S.tool = 'vpos'; S.vpPick = { w, h, prev, tool };
    toast(`tap the top-left corner of the ${w}×${h} viewport`); schedule();
  }
  function placeViewport(P) {
    const pk = S.vpPick; if (!pk) return;
    S.viewport = clampViewport({ x: P[0], y: P[1], w: pk.w, h: pk.h });
    S.vpPick = null; S.tool = pk.tool;
    toast(`viewport ${S.viewport.w}×${S.viewport.h} at ${S.viewport.x},${S.viewport.y}`);
  }
  function outlineViewport(v, rect) {
    ctx.save(); ctx.strokeStyle = 'rgba(61,109,242,0.8)'; ctx.lineWidth = 2; ctx.setLineDash([8, 6]);
    ctx.strokeRect(rect.x + v.x * rect.s, rect.y + v.y * rect.s, v.w * rect.s, v.h * rect.s); ctx.restore();
  }
  const viewportMenu = () => {
    const v = S.viewport, sz = S.model.size;
    const sizeOf = (w, h, apply, done) => sizeEditor({ title: 'viewport size', w, h, min: 16, maxW: sz.w, maxH: sz.h, apply, done });
    return {
      title: v ? `viewport  ·  ${v.w}×${v.h} at ${v.x},${v.y}` : 'viewport  ·  off', layout: 'wide', items: [it('◀  back', back)].concat(v ? [
        it('resize viewport ▸', () => openMenu(sizeOf(v.w, v.h, '✔\nresize', (w, h) => {
          S.viewport = clampViewport({ x: v.x, y: v.y, w, h }); S.menu.length = 0; schedule(); // keeps the top-left
        }))),
        it('set viewport position  (tap new top-left)', () => pickViewport(v.w, v.h)),
        it('disable viewport  (back to the whole canvas)', () => { S.viewport = null; S.vpPick = null; S.menu.length = 0; toast('viewport off'); }),
      ] : [
        it('enable viewport ▸', () => openMenu(sizeOf(Math.round(sz.w / 2), Math.round(sz.h / 2), '⌖\nplace', (w, h) => pickViewport(w, h)))),
      ]),
    };
  };
  const canvasMenu = () => ({
    title: 'canvas', layout: 'wide', items: [
      it('◀  back', back),
      it(canvasInfo(), null, { info: true }),
      it('save  (commit to output)', () => enqueue(() => commit())),
      it('sync now', () => enqueue(() => sync(true))),
      it('load ▸', () => enqueue(async () => {
        const list = (await api('GET', '/api/canvases')).filter(mine);
        openMenu(() => ({ title: 'load canvas', layout: 'wide', items: [it('◀  back', back)].concat(list.map(c => it(
          `${c.id}   ${c.width}×${c.height}   v${c.version}${c.migratedTo ? '   → ' + c.migratedTo : ''}`,
          () => enqueue(async () => {
            if (hasPending() && !(await commit(true))) return; // refused: keep the pending work on this canvas
            loadPayload(await api('GET', `/api/canvases/${encodeURIComponent(c.migratedTo || c.id)}`)); S.menu.length = 0;
          }), { active: c.id === S.canvasId }))) }));
      })),
      !CCWS && it('new canvas ▸', () => openMenu(sizeEditor({
        title: 'new canvas', w: 1600, h: 1000, apply: '✚\ncreate', presets: true,
        done: (w, h) => enqueue(async () => {
          if (hasPending() && !(await commit(true))) return;
          loadPayload(await api('POST', '/api/canvases', { width: w, height: h })); S.menu.length = 0; toast(`new canvas ${S.canvasId} (${w}×${h})`);
        }),
      }))),
      it(`resize canvas ▸   (${S.model.width}×${S.model.height})`, () => {
        if (S.explorer) return toast('history explorer is read-only');
        openMenu(sizeEditor({
          title: 'resize canvas', w: S.model.width, h: S.model.height, apply: '✔\nresize',
          done: (w, h) => enqueue(() => resizeCanvas(w, h)),
        }));
      }),
      it('delete ▸', () => enqueue(async () => {
        const list = (await api('GET', '/api/canvases')).filter(mine);
        openMenu(() => ({ title: 'delete canvas', layout: 'wide', items: [it('◀  back', back)].concat(list.map(c => it(`${c.id}   v${c.version}`, () => openMenu(() => ({
          title: `delete ${c.id}? this cannot be undone`, layout: 'square', items: [
            it('✕\nkeep', back),
            it('🗑\ndelete', () => enqueue(async () => {
              await api('DELETE', `/api/canvases/${encodeURIComponent(c.id)}`);
              toast(`deleted ${c.id}`); S.menu.length = 0;
              if (c.id === S.canvasId) { S.canvasId = null; await connect(); }
            })),
          ],
        }))))) }));
      })),
      it('canvas → snippet  (all segments merged)', canvasToSnippet),
      !CCWS && it('continue on a new canvas (snapshot)', () => enqueue(async () => {
        if (hasPending() && !(await commit(true))) return;
        loadPayload(await api('POST', `/api/canvases/${encodeURIComponent(S.canvasId)}/migrate`)); toast('continued on ' + S.canvasId);
      })),
      it('clean up unreferenced sources', () => enqueue(async () => {
        const r = await api('POST', `/api/canvases/${encodeURIComponent(S.canvasId)}/gc`); toast(`removed ${r.removed} source(s)`);
      })),
    ].filter(Boolean),
  });
  const MODES = ['integrated', 'synced', 'local-cached', 'dedicated'], SYNCS = [0, 5, 15, 60];
  const settingsMenu = () => ({
    title: 'settings', layout: 'wide', items: [
      it('◀  back', back),
      it(`pad mode:  ${cfg.mode}`, () => { cfg.mode = MODES[(MODES.indexOf(cfg.mode) + 1) % MODES.length]; saveCfg(); applyModeLayout(); }),
      it(`auto sync:  ${cfg.syncSec ? 'every ' + cfg.syncSec + ' s' : 'off (manual)'}`, () => { cfg.syncSec = SYNCS[(SYNCS.indexOf(cfg.syncSec) + 1) % SYNCS.length]; saveCfg(); }),
      it(`output auto-flip after commit:  ${S.serverAutoFlip ? 'on' : 'off'}`, () => enqueue(async () => {
        const r = await api('POST', '/api/settings', { autoFlip: !S.serverAutoFlip }); S.serverAutoFlip = r.autoFlip;
      })),
      CCWS ? it(`theme:  ccws sketchboard · ${UI.pal.mode}`, null, { info: true }) : it(`theme:  ${UI.pal.label} · ${themeModeLabel()}   ▸`, () => openMenu(themeMenu)),
      it(`light / dark:  ${UI.pal.dark ? 'dark → light' : 'light → dark'}`, () => { cfg.themeMode = UI.pal.dark ? 'light' : 'dark'; if (CCWS) ccwsMode = cfg.themeMode; saveCfg(); applyTheme(); }),
      it(`text size:  ${cfg.textSize}px`, () => openMenu(pick('text size', [16, 20, 24, 32, 36, 48, 64, 96], () => cfg.textSize, v => { cfg.textSize = v; }))),
      it(`server:  ${cfg.server}`, () => openKeyboard('server url', cfg.server, v => { if (v) { cfg.server = v; saveCfg(); enqueue(connect); } })),
      it('reconnect', () => enqueue(connect)),
      it(`instance ▸   (${instLabel()})`, () => openMenu(instanceMenu)),
    ],
  });
  const themeModeLabel = () => cfg.themeMode === 'system' ? `system (${UI.pal.dark ? 'dark' : 'light'})` : UI.pal.mode;
  /* Colour theme (shared/ui.js): the mode (dark / light / follow the system), the presets by mood, making and deleting
     custom presets. A preset = accent, accent effect, secondary, point colour; custom ones live on the server. */
  const moodOf = id => UI.MOODS.find(m => m.id === id) || UI.MOODS[0];
  const useTheme = k => { cfg.theme = k; saveCfg(); applyTheme(); };
  const mayDeleteTheme = k => UI.THEMES[k] && UI.THEMES[k].custom && (isRoot || UI.THEMES[k].creator === INST);
  const themeMenu = () => ({
    title: `theme · ${UI.pal.label} · ${themeModeLabel()}`, layout: 'square', items: [
      it('◀', back),
      it('◐\ndark', () => { cfg.themeMode = 'dark'; saveCfg(); applyTheme(); }, { active: cfg.themeMode === 'dark' }),
      it('☀\nlight', () => { cfg.themeMode = 'light'; saveCfg(); applyTheme(); }, { active: cfg.themeMode === 'light' }),
      it('⚙\nsystem', () => { cfg.themeMode = 'system'; saveCfg(); applyTheme(); }, { active: cfg.themeMode === 'system' }),
    ].concat(UI.themeGroups().map(g => it(`${g.label}\n${g.ko}\n${g.themes.length} presets ▸`, () => openMenu(moodMenu(g.id)), { active: g.themes.includes(UI.pal.name) })),
      [it('＋\nnew preset', () => startThemeDraft(UI.pal.mood))]),
  });
  /** the presets of one mood: tap to use; new / delete custom presets of this mood */
  const moodMenu = id => () => {
    const g = UI.themeGroups().find(x => x.id === id), mine = g.themes.filter(mayDeleteTheme);
    return { title: `theme · ${g.label} · ${g.ko}`, layout: 'square', items: [it('◀', back)].concat(
      g.themes.map(k => { const t = UI.THEMES[k]; return it(`${t.label}${t.custom ? ' ✎' : ''}\n${t.alter}`, () => useTheme(k), { active: UI.pal.name === k, swatch: t.accent }); }),
      [it('＋\nnew preset', () => startThemeDraft(id))],
      mine.length ? [it('✕\ndelete ▸', () => openMenu(deleteThemeMenu(id)))] : []) };
  };
  const deleteThemeMenu = id => () => ({
    title: `delete a custom preset · ${moodOf(id).label}`, layout: 'square', items: [it('◀', back)].concat(
      UI.themeGroups().find(x => x.id === id).themes.filter(mayDeleteTheme).map(k => it(`✕\n${UI.THEMES[k].label}`, () => openMenu(() => ({
        title: `delete the preset "${UI.THEMES[k] ? UI.THEMES[k].label : k}"?`, layout: 'wide', items: [
          it('◀  keep it', back),
          it(`✕  delete "${UI.THEMES[k] ? UI.THEMES[k].label : k}"`, () => enqueue(async () => {
            await api('DELETE', `/api/themes/${encodeURIComponent(k)}`);
            if (cfg.theme === k) { cfg.theme = 'sboard'; saveCfg(); }
            await loadThemes(); toast('preset deleted'); S.menu.pop(); S.menu.pop();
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
      it('#\nhex…', () => openKeyboard(`${what} (#rrggbb)`, themeDraft[k], v => {
        try { setDraft(k, UI.normTheme(Object.assign({}, themeDraft, { label: 'x', [k]: v }))[k]); back(); } catch (e) { toast('a colour like #3d6df2'); }
      }))].concat(THEME_SWATCHES.map(c => it(c, () => { setDraft(k, c); back(); }, { active: themeDraft && themeDraft[k] === c, swatch: c }))),
  });
  function themeDraftMenu() {
    const d = themeDraft || {}, m = moodOf(d.mood);
    return { title: `new theme preset · ${d.label || 'unnamed'}`, layout: 'wide', items: [
      it('◀  cancel', back),
      it('the pad shows the preset as you change it', null, { info: true }),
      it(`mood group:  ${m.label} · ${m.ko}   ▸`, () => openMenu(() => ({ title: 'mood group', layout: 'square', items: [it('◀', back)].concat(
        UI.MOODS.map(x => it(`${x.label}\n${x.ko}`, () => { setDraft('mood', x.id); back(); }, { active: themeDraft && themeDraft.mood === x.id }))) }))),
      it(`accent colour:  ${d.accent}   ▸`, () => openMenu(themeColorMenu('accent', 'accent colour')), { swatch: d.accent }),
      it(`accent effect:  ${d.alter}   ▸`, () => openMenu(() => ({ title: 'accent effect', layout: 'wide', items: [it('◀  back', back)].concat(
        Object.keys(UI.ALTERS).map(a => it(UI.ALTERS[a], () => { setDraft('alter', a); back(); }, { active: themeDraft && themeDraft.alter === a }))) }))),
      it(`secondary colour:  ${d.secondary}   ▸`, () => openMenu(themeColorMenu('secondary', 'secondary colour')), { swatch: d.secondary }),
      it(`point colour:  ${d.point}   ▸`, () => openMenu(themeColorMenu('point', 'point colour')), { swatch: d.point }),
      it(`name:  ${d.label || '(tap to name it)'}   ▸`, () => openKeyboard('preset name', d.label, v => { if (v != null) setDraft('label', v.trim().slice(0, 24)); })),
      it('✓  save the preset', () => {
        if (!themeDraft.label) return openKeyboard('preset name', '', v => { if (v && v.trim()) { setDraft('label', v.trim().slice(0, 24)); saveThemeDraft(); } });
        saveThemeDraft();
      }),
    ] };
  }
  const saveThemeDraft = () => enqueue(async () => {
    const p = await api('POST', '/api/themes', themeDraft);
    await loadThemes(); themeDraft = null;
    while (S.menu.length && !S.menu[S.menu.length - 1].draft) S.menu.pop();
    S.menu.pop(); useTheme(p.id); toast(`saved the preset ${p.label} (${moodOf(p.mood).label})`);
  });
  const instLabel = () => isRoot ? 'root' : INST + (S.instName ? ` · ${S.instName}` : '');
  const capsLabel = caps => caps.length ? caps.join(' · ') : 'no capabilities';
  const instanceMenu = () => ({
    title: 'instance', layout: 'wide', items: [
      it('◀  back', back),
      it(isRoot ? 'root instance — flips reach the display, holds every capability' : `instance ${instLabel()} — flips stay on this pad`, null, { info: true }),
      !isRoot && S.me && !sess() && it(`capabilities:  ${capsLabel(S.me.caps)}`, null, { info: true }),
      !isRoot && sess() && it(`role:  ${roleLabel(S.me.role)}`, null, { info: true }),
      !isRoot && sess() && it(`effective parent:  ${S.me.parent || 'none (root only)'}`, null, { info: true }),
      CCWS && it(`session mode:  ${sess() ? 'on' : 'off'} — fixed in the ccws sketchboard`, null, { info: true }),
      isRoot && !CCWS && S.me && it(`session mode:  ${sess() ? 'on — roles, hierarchy, per-instance snippets' : 'off'}`, () => enqueue(async () => {
        await api('POST', '/api/settings', { sessionMode: !sess() });
        S.me = await api('GET', '/api/whoami'); toast(`session mode ${sess() ? 'on' : 'off'}`);
      }), { active: sess() }),
      sess() && it('roles ▸', () => enqueue(async () => openMenu(rolesMenu(await api('GET', '/api/roles'))))),
      !isRoot && it('rename ▸', () => openKeyboard('instance name', S.instName, v => enqueue(async () => {
        S.instName = (await api('POST', `/api/instances/${INST}`, { name: v || '' })).name;
      }))),
      it(`password ▸   (${S.me && S.me.protected ? 'set' : 'none'})`, () => openMenu(passwordMenu(INST || 'root', isRoot ? 'root instance' : 'this instance', () => S.me && S.me.protected, v => { if (S.me) S.me.protected = v; }))),
      (isRoot || !sess()) && it('new instance  (opens it here)', () => leavePad('/inst')),
      !isRoot && sess() && can('sys/destructive') && it(`new child instance of ${INST} ▸`, newChild),
      it('instances ▸', () => enqueue(async () => openMenu(instanceList(await api('GET', '/api/instances'))))),
      isRoot && S.me && !sess() && it('new-instance capabilities ▸', () => openMenu(capsMenu('new instances start with', () => S.me.instanceCaps, async caps => {
        S.me.instanceCaps = (await api('POST', '/api/settings', { instanceCaps: caps })).instanceCaps;
      }))),
      !isRoot && !sess() && it('end this instance ▸', () => openMenu(() => ({
        title: `end ${INST}? its settings and uncommitted changes are dropped`, layout: 'square', items: [
          it('✕\nkeep', back),
          it('⏻\nend', () => {
            const end = pw => enqueue(async () => {
              if (hasPending()) await commit(true);
              await api('POST', `/api/instances/${INST}/term`, { password: pw });
              instanceGone(); location.href = '/';
            });
            if (S.me && S.me.protected) openKeyboard(`password of ${INST}`, '', end, true); else end();
          }),
        ],
      }))),
    ].filter(Boolean),
  });
  /** Instance list: anyone can switch; the root instance also manages each one (capabilities, password, force end). */
  const instanceList = list => () => ({
    title: 'instances', layout: 'wide', items: [it('◀  back', back), it('root', () => leavePad('/'), { active: isRoot })].concat(list.map(i => {
      const label = `${i.code}${i.name ? '   ' + i.name : ''}${i.protected ? '   🔒' : ''}`;
      if (sess()) return isMyChild(i) ? it(label + ' ▸', () => openMenu(sessionChildMenu(i, list)))
        : it(label + (i.parent ? `   (under ${i.parent})` : ''), () => leavePad('/' + i.code), { active: i.code === INST });
      if (!isRoot) return it(label, () => leavePad('/' + i.code), { active: i.code === INST });
      return it(label + ' ▸', () => openMenu(() => ({
        title: `instance ${i.code}`, layout: 'wide', items: [
          it('◀  back', back),
          it(`capabilities:  ${capsLabel(i.caps)}`, null, { info: true }),
          it('open', () => leavePad('/' + i.code)),
          it('capabilities ▸', () => openMenu(capsMenu(`capabilities of ${i.code}`, () => i.caps, async caps => {
            i.caps = (await api('POST', `/api/instances/${i.code}/caps`, { caps })).caps;
          }))),
          it(`password ▸   (${i.protected ? 'set' : 'none'})`, () => openMenu(passwordMenu(i.code, i.code, () => i.protected, v => { i.protected = v; }))),
          it('force end  (no password, sys/destructive) ▸', () => openMenu(() => ({
            title: `end ${i.code} now? its open pads stop`, layout: 'square', items: [
              it('✕\nkeep', back),
              it('⏻\nend', () => enqueue(async () => {
                await api('POST', `/api/instances/${i.code}/term`, { force: true });
                toast(`ended ${i.code}`); list.splice(list.indexOf(i), 1); back(); back();
              })),
            ],
          }))),
        ],
      })));
    })),
  });
  /** Toggle list of the five capabilities; each tap saves at once. */
  const capsMenu = (title, get, save) => () => ({
    title, layout: 'wide', items: [it('◀  back', back)].concat(((S.me && S.me.allCaps) || []).map(c => it(c, () => enqueue(async () => {
      const cur = get(), next = cur.indexOf(c) >= 0 ? cur.filter(x => x !== c) : cur.concat([c]);
      await save(next);
    }), { active: get().indexOf(c) >= 0 }))),
  });
  /** Set / clear a password (who = instance code or "root"); typed on the masked pad keyboard. */
  const passwordMenu = (who, label, isSet, setFlag) => () => ({
    title: `password of ${label}`, layout: 'wide', items: [
      it('◀  back', back),
      it(isSet() ? 'protected — entering and ending need the password' : 'not protected', null, { info: true }),
      it(isSet() ? 'change password ▸' : 'set password ▸', () => openKeyboard(`new password for ${label}`, '', v => {
        if (!v) return toast('empty password — nothing changed');
        openKeyboard('repeat the password', '', v2 => {
          if (v2 !== v) return toast('passwords differ — nothing changed');
          enqueue(async () => { await api('POST', `/api/instances/${who}/password`, { password: v }); setFlag(true); toast(`password set for ${label}`); });
        }, true);
      }, true)),
      isSet() && it('remove password', () => enqueue(async () => {
        await api('POST', `/api/instances/${who}/password`, { password: null }); setFlag(false); toast(`password removed from ${label}`);
      })),
    ].filter(Boolean),
  });
  /* ---------------- session mode (skbd-session) ----------------
   * Roles (capabilities + canvas scope) replace capabilities; instances form a tree (the root + one effective parent);
   * snippets live in per-instance stores plus a public one. The server enforces all of it; these menus drive it. */
  const sess = () => !!(S.me && S.me.sessionMode);
  const scopeLabel = s => !s || !s.length ? 'no canvases' : s.indexOf('*') >= 0 ? 'all canvases' : s.join(', ');
  const roleLabel = r => r ? `${r.preset ? r.preset + ' · ' : ''}${capsLabel(r.caps)} · ${scopeLabel(r.scope)}` : 'no role (nothing allowed)';
  const isMyChild = i => isRoot || i.parent === INST;
  /** Descendants of code within a listing (for delegation targets: never under itself or below). */
  function descendants(list, code) {
    const out = new Set([code]);
    for (let grew = true; grew;) { grew = false; for (const i of list) if (i.parent && out.has(i.parent) && !out.has(i.code)) { out.add(i.code); grew = true; } }
    return out;
  }
  const sessionChildMenu = (i, list) => () => ({
    title: `instance ${i.code}${i.name ? ' · ' + i.name : ''}`, layout: 'wide', items: [
      it('◀  back', back),
      it(`role:  ${roleLabel(i.role)}`, null, { info: true }),
      it(`effective parent:  ${i.parent || 'none (root only)'}`, null, { info: true }),
      it('open', () => leavePad('/' + i.code)),
      it('assign role ▸', () => enqueue(async () => {
        const presets = (await api('GET', '/api/roles')).filter(t => t.kind === 'preset');
        openMenu(() => ({
          title: `role for ${i.code} (masked by your own role)`, layout: 'wide', items: [it('◀  back', back),
            it('no role', () => enqueue(async () => { Object.assign(i, await api('POST', `/api/instances/${i.code}/role`, { role: null })); back(); }), { active: !i.role })]
            .concat(presets.map(p => it(`${p.id}   ${capsLabel(p.caps)} · ${scopeLabel(p.scope)}`, () => enqueue(async () => {
              Object.assign(i, await api('POST', `/api/instances/${i.code}/role`, { role: p.id }));
              toast(`${i.code}: ${roleLabel(i.role)}`); back();
            }), { active: !!i.role && i.role.preset === p.id }))),
        }));
      })),
      it('delegate to another parent ▸', () => {
        const no = descendants(list, i.code);
        openMenu(() => ({
          title: `new effective parent of ${i.code}`, layout: 'wide', items: [it('◀  back', back),
            it('none (root only)', () => enqueue(async () => { Object.assign(i, await api('POST', `/api/instances/${i.code}/parent`, { parent: null })); back(); }), { active: !i.parent })]
            .concat(list.filter(x => !no.has(x.code)).map(x => it(`${x.code}${x.name ? '   ' + x.name : ''}`, () => enqueue(async () => {
              Object.assign(i, await api('POST', `/api/instances/${i.code}/parent`, { parent: x.code }));
              toast(`${i.code} now belongs to ${x.code}`); back(); back();
            }), { active: i.parent === x.code }))),
        }));
      }),
      isRoot && it(`password ▸   (${i.protected ? 'set' : 'none'})`, () => openMenu(passwordMenu(i.code, i.code, () => i.protected, v => { i.protected = v; }))),
      can('sys/destructive') && it('end  (sys/destructive) ▸', () => openMenu(() => ({
        title: `end ${i.code} now? its open pads stop`, layout: 'square', items: [
          it('✕\nkeep', back),
          it('⏻\nend', () => enqueue(async () => {
            await api('POST', `/api/instances/${i.code}/term`, {});
            toast(`ended ${i.code}`); list.splice(list.indexOf(i), 1); back(); back();
          })),
        ],
      }))),
    ].filter(Boolean),
  });
  function newChild() {
    enqueue(async () => {
      const i = await api('POST', '/api/instances', {});
      toast(`created ${i.code} under ${INST || 'root'}`);
      openMenu(sessionChildMenu(i, (await api('GET', '/api/instances'))));
    });
  }
  /** Saved role presets; each can be deleted by its creator (or the root). */
  const rolesMenu = tags => () => ({
    title: 'roles', layout: 'wide', items: [
      it('◀  back', back),
      it('build a role ▸', () => openRoleBuilder()),
    ].concat(tags.filter(t => t.kind === 'preset').map(p => it(`${p.id}   ${capsLabel(p.caps)} · ${scopeLabel(p.scope)}`, () => openMenu(() => ({
      title: `role ${p.id}`, layout: 'wide', items: [
        it('◀  back', back),
        it(`${capsLabel(p.caps)} · ${scopeLabel(p.scope)} · made by ${p.creator}`, null, { info: true }),
        (isRoot || p.creator === INST) && it('delete (assigned copies stay)', () => enqueue(async () => {
          await api('DELETE', `/api/roles/${encodeURIComponent(p.id)}`);
          tags.splice(tags.indexOf(p), 1); toast(`deleted ${p.id}`); back();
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
        title: 'override: tap = add (+) → remove (−) → none', layout: 'wide', items: [it('◀  back', back)]
          .concat(S.me.allCaps.map(c => it(mark('caps', c) + c, () => cycle('caps', c))))
          .concat(rb.tags.filter(t => t.kind === 'canvas').map(t => it(mark('scope', t.scope[0]) + 'canvas ' + (t.scope[0] === '*' ? '* (all)' : t.scope[0]), () => cycle('scope', t.scope[0])))),
      });
      const tagMenu = () => ({
        title: 'pick one source role tag', layout: 'wide', items: [it('◀  back', back)].concat(rb.tags.map(t => it(
          `${t.id}${t.kind === 'preset' ? '   ' + capsLabel(t.caps) + ' · ' + scopeLabel(t.scope) : ''}`,
          () => { rb.sel = t.id; back(); }, { active: rb.sel === t.id }))),
      });
      const v = () => rb.view || { draft: { caps: [], scope: [] }, role: { caps: [], scope: [] }, dropped: { caps: [], scope: [] } };
      openMenu(() => ({
        title: 'build a role', layout: 'wide', items: [
          it('◀  back', back),
          it(`role space:  ${capsLabel(v().draft.caps)} · ${scopeLabel(v().draft.scope)}`, null, { info: true }),
          it(`after masking:  ${capsLabel(v().role.caps)} · ${scopeLabel(v().role.scope)}`, null, { info: true }),
          (v().dropped.caps.length || v().dropped.scope.length) && it(`masked out (you lack it):  ${v().dropped.caps.concat(v().dropped.scope).join(', ')}`, null, { info: true }),
          it(`source tag:  ${rb.sel || 'none'} ▸`, () => openMenu(tagMenu)),
          it(rb.sel ? `commit ${rb.sel}` : 'commit  (pick a tag first)', () => { if (!rb.sel) return; rb.commits.push([rb.sel]); rb.sel = null; refresh(); }),
          it(`commits:  ${rb.commits.length ? rb.commits.map(c => c.join('+')).join(' → ') : 'none'}`, null, { info: true }),
          it(`override ▸   (+${rb.add.caps.length + rb.add.scope.length} / −${rb.rm.caps.length + rb.rm.scope.length})`, () => openMenu(overrideMenu)),
          it('reset', () => { rb.commits = []; rb.sel = null; rb.add = { caps: [], scope: [] }; rb.rm = { caps: [], scope: [] }; rb.view = null; }),
          it('build + save ▸', () => openKeyboard('role name', '', name => {
            if (!name) return;
            enqueue(async () => {
              const p = await api('POST', '/api/roles', Object.assign({ name }, body()));
              const lost = p.dropped.caps.concat(p.dropped.scope);
              toast(`saved role ${p.id}${lost.length ? ' (masked out: ' + lost.join(', ') + ')' : ''}`);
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
      else if (hasPending()) stash();
      location.href = url;
    });
  }

  /* ---------------- ui snapshot (mirrored on the display after a flip) ----------------
   * Line points, selection, tool badge, explorer position and viewport only: menus stay on the pad (the menu panel is
   * always open, so mirroring it would cover the output screen). */
  function uiSnapshot() {
    return {
      tool: S.tool, toolLabel: toolLabel(), sel: S.sel.slice(),
      points: { src: S.points.src, dst: S.points.dst, cont: S.points.cont, pick: S.points.pick },
      explorer: S.explorer ? { cursor: S.explorer.cursor, length: S.model.length } : null,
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
    const size = view.ink === 'live' ? st.size : view.ink === 'committed' ? (S.explorer ? st : committedState()).size : S.model.size;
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
      UI.drawOverlay(ctx, Object.assign(uiSnapshot(), { badgeTop: true, badgeRight: POPUP_MODES.includes(cfg.mode) }), st, rect, frame);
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
    g.fillText(S.instGone ? `instance ${INST} has ended — tap to open the root pad`
      : S.authNeeded ? 'login required (password) — tap to sign in' : 'session ended — committed. tap to resume', r.x + r.w / 2, r.y + r.h / 2);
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
    if (h.type === 'top') lay.scroll > 0 ? setScroll(lay.scroll - 1) : back();
    else if (h.type === 'bottom') lay.scroll < lay.maxScroll ? setScroll(lay.scroll + 1) : back();
    else { const item = menu.items[h.index]; if (item && item.fn) item.fn(); }
    schedule();
  }
  mscr.addEventListener('pointerdown', e => {
    e.preventDefault();
    if (S.instGone) { location.href = '/'; return; }
    if (S.authNeeded) { if (hasPending()) stash(); location.reload(); return; }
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
      `<b>${S.online ? '●' : '○'} ${escapeHtml(S.canvasId)}</b>${S.busy ? ' …' : ''}`,
      `${isRoot ? 'root instance' : 'instance ' + escapeHtml(instLabel())}${sess ? ' · <span class="sess">session</span>' : ''}`,
      sess && !isRoot ? `role: ${escapeHtml(me.role ? me.role.preset || 'custom' : 'none')}` : '',
      `tool: ${escapeHtml(toolLabel(true))} · mode: ${cfg.mode}`,
    ].filter(Boolean).map(t => `<span>${t}</span>`).join('');
    const pend = pendingCount(), moved = m.cursor !== S.syncedCursor;
    revEl.innerHTML = `<b>rev ${m.cursor}/${m.length}</b> · v${m.version} · c${m.compressCount}<br>` +
      (S.behind ? `<span class="pend">server has ${S.behind.migratedTo ? 'moved to ' + escapeHtml(S.behind.migratedTo) : 'v' + (S.behind.version != null ? S.behind.version : '?')} — FLIP to fetch</span>` : pend || moved ? `<span class="pend">${pend} uncommitted change${pend === 1 ? '' : 's'}${moved && !pend ? ' (cursor moved)' : ''}</span>` : 'no uncommitted changes');
    const t = Date.now() - S.toastAt < 4000 ? S.toast : '';
    if (toastEl.textContent !== t) toastEl.textContent = t;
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
    document.body.classList.toggle('ribbon-off', !!S.ribbonOff && !S.kb && !S.explorer); // the wspc window hid the ribbon
    menuBtn.classList.toggle('on', menuShown);
    menuBtn.textContent = menuShown ? (cfg.menuOpen ? '☰ fold' : '☰ keep open') : '☰ menu';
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
    if (S.authNeeded) { if (hasPending()) stash(); location.reload(); return; }
    if (S.ended) { S.ended = false; schedule(); return; }
    const p = devPt(e);
    if (activePointer != null) return;
    const c = toCanvas(p);
    if (CONTINUOUS[S.tool]) {
      if (S.explorer) return toast('history explorer is read-only');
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
    toast(ok ? 'committed and ended' : 'ended — uncommitted changes kept locally');
  }));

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
  addEventListener('beforeunload', () => { if (hasPending()) stash(); });
  if (INST) document.title = `sboard pad · ${INST}`;
  setInterval(() => {
    if (cfg.syncSec && !S.instGone && !S.authNeeded && !S.busy && !S.stroke && !S.kb && !S.explorer && Date.now() - S.lastSync >= cfg.syncSec * 1000) {
      S.lastSync = Date.now();
      enqueue(() => sync(false).catch(e => { S.online = false; toast('sync failed: ' + e.message); }));
    }
    if (S.toast && Date.now() - S.toastAt < 4500) schedule();
  }, 1000);

  // test hook
  self.sboard = { S, cfg, core, commit, sync, flip, applyLocal, tap, setTool, openMenu, rootMenu, currentMenu, enqueue, openDocs, docsArea, get cache() { return cache; } };
  applyModeLayout();
  localModel();
  enqueue(connect);
})();
