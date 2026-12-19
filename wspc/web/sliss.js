/* wspc-sliss — system-level integration solution suite
 * The layer that handles the information exchanged between wspc-web's apps and the wspc-web system:
 *   universal subsession explorer  (W.sliss.explorer)  where a file is opened from or saved to, and the workspace's
 *                                                       file actions (multi-select, open, open with, copy, cut, paste,
 *                                                       instant fork, move, rename, history, touch, download, new,
 *                                                       delete, hide, permissions)
 *   universal viewer               (W.sliss.viewer)    every entry type wspc-web knows, and outside files, inline
 *   universal input form           (W.sliss.form)      text, dropdowns, entries, folders and outside files, processed
 *                                                       before they go back to the calling app
 * It stands apart from the default implementations (W.form, the editor's open and fork dialogs and its picture and PDF
 * viewers, the calculator's export dialog, the chat's entry picker) and, while it is on, is used before them. It is on by
 * default; the switch (instance data `sliss` = { on, theme }) is in the sliss launcher app (W.apps.sliss), which also
 * opens each component on its own.
 * Each component is embedded for a while in the caller's window — all of its body ('full'), its lower or right part
 * ('bottom', 'right') or a card in the middle ('center') — instead of opening another window, and shows only the features
 * the caller turns on. With no window to embed in (called from a dashboard panel or the home page) it opens one small
 * window of its own. Integration comes first: its look may not match the host's. It follows the host's light or dark
 * look ('auto'), or keeps one of its own themes (light, dark, glass).
 * Nothing an entry or an outside file holds runs in this page's origin: HTML and SVG show in an iframe with an empty
 * sandbox (srcdoc — no scripts, no forms, an opaque origin), pictures in <img>, PDFs in the browser's PDF viewer, and
 * text is escaped. Outside files are never given an object URL unless they are a picture or a PDF, typed as such.
 */
(function (root) {
  'use strict';
  const W = root.WSPC, { $, esc } = WM;
  const FEATURES = ['multi', 'open', 'openWith', 'copy', 'cut', 'paste', 'fork', 'move', 'rename', 'history', 'touch', 'download', 'new', 'delete', 'hide', 'perm', 'preview'];
  /* the explorer's ribbon menu: its actions grouped into drop-down menus (o.ribbon 'grouped'), or each on its own as a
     button (o.ribbon 'flat') */
  const RIBBON_GROUPS = [
    ['open', '열기', ['open', 'openWith']],
    ['clip', '클립보드', ['copy', 'cut', 'paste']],
    ['arrange', '정리', ['fork', 'move', 'rename', 'touch']],
    ['record', '기록·내보내기', ['history', 'download']],
    ['make', '만들기·지우기', ['new', 'delete', 'hide']],
    ['perm', '권한', ['perm']],
  ];
  const RIBBONS = ['grouped', 'flat'];
  const rgLabel = id => ({ open: _t('열기'), clip: _t('클립보드'), arrange: _t('정리'), record: _t('기록·내보내기'), make: _t('만들기·지우기'), perm: _t('권한') })[id] || id;
  const MODE_DEFAULT = { browse: FEATURES.filter(f => f !== 'multi').concat(['multi']), open: ['preview'], save: ['new'], folder: ['new'] };
  const THEMES = ['auto', 'light', 'dark', 'glass'];
  const AREAS = ['full', 'bottom', 'right', 'center'];
  const TEXTUAL = ['text', 'markdown', 'xml', 'data'];
  const IMG_EXT = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp', avif: 'image/avif', ico: 'image/x-icon' };
  const TEXT_EXT = /^(txt|text|md|markdown|csv|tsv|json|js|mjs|ts|css|xml|sbml|skbd|log|ini|cfg|conf|yml|yaml|toml|py|rb|go|rs|java|c|h|cpp|hpp|sh|bat|sql|tex)$/;
  const TEXT_SHOW_MAX = 2000000; // characters shown of a long text
  const FILE_TEXT_MAX = 4 * 1048576; // bytes of an outside text file read for showing

  /* ---------- pure helpers (also used by test/sliss.test.js) ---------- */
  const isHidden = x => !!x && (x.concealed === true || x.concealed === '1');
  const extOf = name => { const s = String(name || ''), i = s.lastIndexOf('.'); return i > 0 ? s.slice(i + 1).toLowerCase() : ''; };
  /** how the universal viewer shows an entry */
  function viewKind(m) {
    if (!m) return 'none';
    if (m.type === 'cloudobj') return 'cloud';
    if (m.chat === 'channel') return 'code';
    if (m.type === 'image') return 'image';
    if (m.type === 'pdf') return 'pdf';
    if (m.type === 'xml') return m.ext === 'svg' ? 'svg' : (m.ext === 'html' || m.ext === 'htm') ? 'html' : 'code';
    if (m.type === 'markdown') return 'markdown';
    if (m.type === 'canvas') return 'canvas';
    if (m.type === 'comment') return 'comment';
    if (m.type === 'link') return 'link';
    if (m.type === 'entryref' || m.type === 'folderref') return 'ref';
    return 'code';
  }
  /** how the universal viewer shows an outside file (name, MIME type); 'text?' = text if it reads as text */
  function fileKind(name, mime) {
    const x = extOf(name);
    if (x === 'pdf' || mime === 'application/pdf') return 'pdf';
    if (x === 'svg' || mime === 'image/svg+xml') return 'svg';
    if (IMG_EXT[x]) return 'image';
    if (x === 'html' || x === 'htm' || mime === 'text/html') return 'html';
    if (x === 'md' || x === 'markdown') return 'markdown';
    if (TEXT_EXT.test(x) || /^text\//.test(mime || '')) return 'code';
    return 'text?';
  }
  /** the formats an instant fork of an entry may take: [{ value: 'type:ext', type, ext, label }] (the entry's own first) */
  function forkFormats(m) {
    const own = { value: `${m.type}:${m.ext}`, type: m.type, ext: m.ext, label: `${m.type} · .${m.ext}` };
    if (!TEXTUAL.includes(m.type) || m.chat === 'channel') return [own];
    const all = [['text', 'txt'], ['markdown', 'md'], ['xml', 'xml'], ['xml', 'html'], ['xml', 'svg'], ['data', 'skbd'], ['data', 'sbml']]
      .map(([type, ext]) => ({ value: `${type}:${ext}`, type, ext, label: `${type} · .${ext}` }));
    return [own].concat(all.filter(f => f.value !== own.value));
  }
  /** the features a mode shows: the caller's list (only known names), or the mode's default */
  function featureSet(mode, list) {
    const want = Array.isArray(list) ? list : MODE_DEFAULT[mode] || [];
    return new Set(want.filter(f => FEATURES.includes(f)));
  }
  /** the ribbon's layout for the actions shown (in FEATURES order): grouped -> [{ id, label, keys }] (empty groups left
   *  out), flat -> [{ id: null, label: '', keys }]. style: the caller's ('grouped' | 'flat'), else the mode's default
   *  (browse: grouped; the pickers open, save and folder: flat) */
  function ribbonLayout(keys, style, mode) {
    const st = RIBBONS.includes(style) ? style : mode === 'browse' ? 'grouped' : 'flat';
    const order = k => FEATURES.indexOf(k), ks = keys.slice().sort((a, b) => order(a) - order(b));
    if (st === 'flat') return ks.length ? [{ id: null, label: '', keys: ks }] : [];
    return RIBBON_GROUPS.map(([id, label, g]) => ({ id, label, keys: ks.filter(k => g.includes(k)) })).filter(g => g.keys.length);
  }
  /**
   * May the app resize its window from inside? (user spec: "sliss launcher을 통해 호출되었거나 기본 앱을 완전히 대체하도록
   * 창 전체에 임베딩된 경우 앱 내에서 창 크기 조절이 가능함." — and while the app runs)
   *   'app':  yes — the component fills a sliss app's window: the sliss launcher's window (every component the launcher
   *           calls is shown there) or the window of its own that replaces a default app (o.window: the workspace
   *           explorer). Both are marked win.slissApp. The component's title row gets size buttons and its corner a grip.
   *   'none': no in-app control — embedded for a while in a caller's window, drawn inline (embed), a card or a side part
   *           (area center, bottom, right), or no window. The window manager's own resizing is left as it is everywhere.
   * c: { embed, own, window, hostWin, area }
   */
  function sizeRule(c) {
    if (c.embed) return 'none';
    if (c.own) return c.window ? 'app' : 'none';
    if (!c.hostWin || !c.hostWin.slissApp) return 'none';
    return (c.area || 'full') === 'full' ? 'app' : 'none';
  }
  /** a step of the in-app size buttons: smaller or larger by about a sixth */
  const SIZE_STEP = { smaller: 1 / 1.18, larger: 1.18 };
  /** the version and time stamp query of an entry's raw file */
  const rawQuery = (m, version) => (version != null ? 'version=' + (+version) + '&' : '') + 't=' + (m.stamp || 0);

  const S = W.sliss = {
    FEATURES, THEMES, AREAS,
    settings: { on: true, theme: 'auto' },
    clip: null, // the explorer's own clipboard: { op: copy | cut, ws, items: [{ kind, id, name }] }
    lastFolder: null,
    _: { isHidden, viewKind, fileKind, forkFormats, featureSet, extOf, ribbonLayout, RIBBON_GROUPS, sizeRule, SIZE_STEP },
    on() { return this.settings.on !== false; },
    async load() {
      const v = await W.load('sliss', {});
      S.settings = Object.assign({ on: true, theme: 'auto' }, v && typeof v === 'object' ? v : {});
      if (!THEMES.includes(S.settings.theme)) S.settings.theme = 'auto';
    },
    set(patch) { Object.assign(S.settings, patch); W.save('sliss', Object.assign({}, S.settings)); },
  };
  // the switch lives in the instance data of each workspace: read it again whenever the workspace changes
  const useWs = W.useWorkspace;
  W.useWorkspace = async function (id) { await useWs.call(W, id); try { await S.load(); } catch (e) { /* keeps the default */ } };

  /* ---------- the host: which window a component is embedded in ----------
   * Named by the caller (a window, an element inside one, an event), else the window the person last pressed or typed
   * in — a menu or a ribbon menu opened from a window counts as that window. A press outside every window (a panel,
   * the home page, the grid desktop) means no host: the component opens a window of its own. */
  let hit = null, hitWin = null;
  const winOf = t => (t && t.nodeType === 1 && WM.wins) ? WM.wins.find(w => w.el && w.el.contains(t)) || null : null;
  const onHit = e => {
    const t = e.target && e.target.nodeType === 1 ? e.target : null, w = winOf(t);
    if (w) { hitWin = w; hit = 'win'; }
    else if (t && t.closest && t.closest('.menu, .rb-menu, .fd-pal-back')) hit = 'menu';
    else hit = 'other';
  };
  document.addEventListener('pointerdown', onHit, true);
  document.addEventListener('keydown', onHit, true);
  const usable = w => !!(w && WM.wins.includes(w) && !w.min && w.el.isConnected && w.el.getClientRects().length);
  S.hostOf = function (x) {
    if (x && x.el && x.body) return usable(x) ? { win: x, el: x.body } : null; // a window
    if (x && x.target) x = x.target; // an event
    if (x && x.nodeType === 1) { const w = winOf(x); if (w) return usable(w) ? { win: w, el: x.closest('.sliss-host') || w.body } : null; return x.isConnected ? { win: null, el: x } : null; }
    if (hit === 'win' || hit === 'menu') return usable(hitWin) ? { win: hitWin, el: hitWin.body } : null;
    if (hit === 'other') return null;
    return usable(WM.focused) ? { win: WM.focused, el: WM.focused.body } : null;
  };

  /* ---------- theme ---------- */
  function themeFor(el) {
    const t = S.settings.theme;
    if (t && t !== 'auto') return t;
    for (let x = el; x && x.nodeType === 1 && x !== document.documentElement; x = x.parentElement) {
      if (x.classList.contains('dark')) return 'dark';
      const m = /rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?/.exec(getComputedStyle(x).backgroundColor || '');
      if (m && (m[4] == null || +m[4] > 0.5)) return 0.299 * m[1] + 0.587 * m[2] + 0.114 * m[3] < 110 ? 'dark' : 'light';
    }
    return 'light';
  }

  /* ---------- mounting a component ----------
   * o: { area, title, icon, width, height, embed (draw inline into that element: no overlay, no closing) }
   * -> { card, hostEl, close(), cancel() }; onCancel runs once when the person closes it (✕, Esc, the host going away) */
  function mount(hostArg, o, onCancel) {
    let own = null, closed = false, el;
    const finish = () => { if (closed) return false; closed = true; clearInterval(watch); return true; };
    if (o.embed) {
      el = o.embed; el.innerHTML = '';
      const card = $('div', `sliss sliss-inline sliss-t-${themeFor(el)}`); el.append(card);
      var watch = setInterval(() => { if (!card.isConnected && finish()) onCancel(); }, 1500);
      return { card, hostEl: el, close: finish, cancel() { if (finish()) onCancel(); } };
    }
    const h = o.window ? null : S.hostOf(hostArg); // o.window: a window of its own (the workspace explorer)
    if (h) el = h.el;
    else {
      own = WM.open({ title: o.title || 'wspc-sliss', icon: o.icon || '🧩', width: o.width || 680, height: o.height || 500, onClose: () => { if (finish()) { ov.remove(); onCancel(); } } });
      el = own.body; el.classList.add('sliss-own');
      if (o.window) own.slissApp = true; // it replaces a default app: a sliss app window, resizable from inside
    }
    const area = own ? 'full' : AREAS.includes(o.area) ? o.area : 'full';
    if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
    const depth = +(el.dataset.slissDepth || 0);
    if (!depth) el._slissOv = el.style.overflow;
    el.dataset.slissDepth = depth + 1; el.style.overflow = 'hidden'; el.classList.add('sliss-host');
    const ov = $('div', `sliss sliss-${area} sliss-t-${themeFor(el)}`);
    ov.style.top = el.scrollTop + 'px'; ov.style.left = el.scrollLeft + 'px';
    const card = $('div', 'sliss-card'); ov.append(card);
    // in-app resizing (see sizeRule): the window the app fills
    const appWin = sizeRule({ own: !!own, window: !!o.window, hostWin: h && h.win, area }) === 'app' ? own || h.win : null;
    if (appWin) ov.append(sizeGrip(appWin));
    el.append(ov);
    ov.addEventListener('keydown', e => {
      if (e.key !== 'Escape') return;
      e.preventDefault(); e.stopPropagation();
      if (WM.menuEl) return WM.closeMenu(); // a drop-down or right-click menu is open: Esc closes it first
      cancel();
    });
    if (area === 'center') ov.addEventListener('pointerdown', e => { if (e.target === ov) cancel(); });
    var watch = setInterval(() => { if (!ov.isConnected) cancel(); }, 800); // the host window closed under it
    function release() {
      ov.remove();
      const d = Math.max(0, +(el.dataset.slissDepth || 1) - 1);
      if (d) el.dataset.slissDepth = d; else { delete el.dataset.slissDepth; el.style.overflow = el._slissOv || ''; el.classList.remove('sliss-host'); }
    }
    function close() { if (!finish()) return; release(); if (own && WM.wins.includes(own)) WM.close(own); }
    function cancel() { if (!finish()) return; release(); if (own && WM.wins.includes(own)) WM.close(own); onCancel(); }
    return { card, hostEl: el, close, cancel, own, appWin };
  }
  /**
   * Resize a sliss app's window from inside the app, while it runs: 'smaller' and 'larger' step the size (SIZE_STEP),
   * 'max' maximises or restores. A tiled dashboard lays its windows out itself: a note instead.
   */
  S.resizeWin = function (win, how) {
    if (!win || !WM.wins.includes(win)) return false;
    if (!WM.canResize || !WM.canResize(win)) { if (W.toast) W.toast(_t('지금 창 관리자에서는 창 크기를 바꿀 수 없습니다')); return false; }
    if (how === 'max') { WM.toggleMax(win); return true; }
    const k = SIZE_STEP[how];
    if (!k) return false;
    if (win.max && how === 'smaller') { WM.toggleMax(win); return true; } // maximised: smaller first brings it back
    const r = win.el.getBoundingClientRect();
    return WM.resizeTo(win, r.width * k, r.height * k);
  };
  /** the grip in the app's corner: drag to resize its window (pointer events: mouse, pen and touch) */
  function sizeGrip(win) {
    const g = $('div', 'sliss-grip'); g.title = _t('끌어서 창 크기 조절');
    g.addEventListener('pointerdown', e => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault(); e.stopPropagation();
      if (!WM.canResize || !WM.canResize(win)) { if (W.toast) W.toast(_t('지금 창 관리자에서는 창 크기를 바꿀 수 없습니다')); return; }
      const r = win.el.getBoundingClientRect(), sx = e.clientX, sy = e.clientY, id = e.pointerId;
      try { g.setPointerCapture(id); } catch (err) { /* pointer already gone */ }
      const mv = ev => { if (ev.pointerId === id) WM.resizeTo(win, r.width + ev.clientX - sx, r.height + ev.clientY - sy, { keepPos: true, quiet: true }); };
      const up = ev => { if (ev.pointerId !== id) return; g.removeEventListener('pointermove', mv); g.removeEventListener('pointerup', up); g.removeEventListener('pointercancel', up); if (WM.changed) WM.changed(); };
      g.addEventListener('pointermove', mv); g.addEventListener('pointerup', up); g.addEventListener('pointercancel', up);
    });
    return g;
  }
  /** the component's title row; appWin: the sliss app's window, which gets the size buttons */
  function head(card, icon, title, onClose, appWin) {
    const h = $('div', 'sliss-head', `<span class="sliss-ico">${esc(icon)}</span><span class="sliss-title">${esc(title || '')}</span>`);
    if (appWin) {
      const box = $('span', 'sliss-size');
      for (const [how, label, tip] of [['smaller', '−', _t('창 줄이기')], ['larger', '+', _t('창 키우기')], ['max', '⤢', _t('창 최대화 / 원래 크기')]]) {
        const b = $('button', 'sliss-sz-' + how, esc(label)); b.type = 'button'; b.title = tip;
        b.onclick = e => { e.stopPropagation(); S.resizeWin(appWin, how); };
        box.append(b);
      }
      h.append(box);
    }
    if (onClose) { const x = $('button', 'sliss-x', '×'); x.type = 'button'; x.title = _t('닫기 (Esc)'); x.onclick = onClose; h.append(x); }
    card.append(h); return h;
  }
  const btn = (label, fn, title, cls) => { const b = $('button', 'sliss-btn' + (cls ? ' ' + cls : ''), esc(label)); b.type = 'button'; if (title) b.title = title; if (fn) b.onclick = fn; return b; };
  const fmtSize = n => W.fmtBytes ? W.fmtBytes(+n || 0) : (+n || 0) + ' B';
  const fmtTime = t => { const d = new Date(+t || 0); return isNaN(d) || !+t ? '' : d.toLocaleString(); };
  const pathOf = fid => (W.folderPath ? W.folderPath(fid) : '') || '/';
  const entryName = e => e ? `${e.name}.${e.ext}` : '';
  /** a yes or no inside the host (in place of confirm()) */
  S.confirm = (host, title, text, okLabel) => S.form({ host, title, fields: [{ type: 'note', label: text }], ok: okLabel || _t('OK') }).then(v => !!v);

  /* ================= universal input form ================= */
  /**
   * S.form({ host, title, icon, fields, ok, width, area: center | full | bottom | right, process(values) }) -> values | null
   * fields: [{ name, label, type, value, options, required, rows, accept, onchange(input, form), process(value, values) }]
   *   type: text | textarea | number | password | color | select | checks | note (a line of explanation) |
   *         file   (an outside file; multiple → File[]; read: 'text' | 'b64' → { file, name, size, type, text | b64 };
   *                 import: true → uploaded to the workspace first (folder: a folder id, or folderField: the field that
   *                 holds one) and the value is the new entry's id) |
   *         entry  (an entry of the workspace, picked in the universal subsession explorer; multi → ids; types: entry
   *                 types allowed) |
   *         folder (a folder, picked the same way)
   * The defaults of W.form (app.js) take the same fields, so an app can call either.
   */
  S.form = function (o) {
    o = o || {};
    return new Promise(resolve => {
      let done = false;
      const w = o.width || 420;
      const m = mount(o.host, { area: o.area || 'center', title: o.title, icon: o.icon || '✎', width: w + 40, height: Math.min(640, 160 + (o.fields || []).length * 64) }, () => { if (!done) { done = true; resolve(null); } });
      const card = m.card; card.style.width = `min(${w}px, 100%)`;
      head(card, o.icon || '✎', o.title, () => m.cancel(), m.appWin);
      const f = $('form', 'sliss-form'); f.noValidate = true; card.append(f);
      const getters = {};
      for (const fd of o.fields || []) {
        if (fd.type === 'note') { f.append($('p', 'sliss-note', esc(fd.label))); continue; }
        const options = typeof fd.options === 'function' ? fd.options() : fd.options || [];
        if (fd.type === 'checks') {
          const box = $('fieldset', 'sliss-checks', `<legend>${esc(fd.label)}</legend>`);
          for (const op of options) box.append($('label', '', `<input type="checkbox" value="${esc(op.value)}"${(fd.value || []).indexOf(op.value) >= 0 ? ' checked' : ''}> ${esc(op.label)}`));
          f.append(box); getters[fd.name] = () => [...box.querySelectorAll('input:checked')].map(i => i.value); continue;
        }
        const l = $('label', 'sliss-field', `<span>${esc(fd.label || '')}</span>`);
        if (fd.type === 'file') { getters[fd.name] = fileField(l, fd, m); f.append(l); continue; }
        if (fd.type === 'entry' || fd.type === 'folder') { getters[fd.name] = pickField(l, fd, m); f.append(l); continue; }
        let inp;
        if (fd.type === 'select') { inp = $('select'); for (const op of options) { const x = $('option'); x.value = op.value; x.textContent = op.label; inp.append(x); } }
        else if (fd.type === 'textarea') { inp = $('textarea'); inp.rows = fd.rows || 5; }
        else { inp = $('input'); inp.type = fd.type || 'text'; }
        inp.name = fd.name; if (fd.value != null) inp.value = fd.value;
        if (fd.onchange) inp.addEventListener('change', () => fd.onchange(inp, f));
        l.append(inp); f.append(l); getters[fd.name] = () => inp.value;
      }
      const err = $('div', 'sliss-err'); f.append(err);
      const row = $('div', 'sliss-foot'), ok = $('button', 'sliss-btn sliss-primary', esc(o.ok || _t('OK')));
      row.append(btn(_t('취소'), () => m.cancel()), ok); f.append(row);
      f.onsubmit = async e => {
        e.preventDefault(); if (done) return;
        err.textContent = ''; ok.disabled = true;
        try {
          const v = {};
          for (const fd of (o.fields || []).filter(x => x.type !== 'note')) v[fd.name] = getters[fd.name] ? getters[fd.name]() : undefined;
          for (const fd of (o.fields || []).filter(x => x.type !== 'note')) {
            const x = v[fd.name], empty = x == null || x === '' || (Array.isArray(x) && !x.length);
            if (fd.required && empty) throw new Error(_t('{0}: 값을 넣으세요', fd.label || fd.name));
            if (fd.type === 'file' && !empty) v[fd.name] = await processFile(fd, x, v);
            if (fd.process) v[fd.name] = await fd.process(v[fd.name], v);
          }
          const out = o.process ? await o.process(v) : v;
          done = true; m.close(); resolve(out === undefined ? v : out);
        } catch (x) { err.textContent = x.message || String(x); ok.disabled = false; }
      };
      setTimeout(() => { const first = f.querySelector('input:not([type=hidden]),select,textarea,button.sliss-pick'); if (first) first.focus(); }, 0);
    });
  };
  /** an outside file: a picker button, drop target and inline preview; returns the getter */
  function fileField(l, fd, m) {
    const inp = $('input'); inp.type = 'file'; inp.hidden = true; if (fd.accept) inp.accept = fd.accept; if (fd.multiple) inp.multiple = true;
    const row = $('div', 'sliss-pickrow'), name = $('span', 'sliss-picked', esc(_t('고른 파일 없음'))), prev = $('div', 'sliss-prev');
    let files = [];
    const show = () => {
      name.textContent = files.length ? files.map(x => `${x.name} (${fmtSize(x.size)})`).join(', ') : _t('고른 파일 없음');
      prev.innerHTML = ''; prev.hidden = true; pv.disabled = files.length !== 1;
      if (fd.onchange) fd.onchange(inp, l.closest('form'));
    };
    const pick = btn((_t('파일 고르기') + '…'), () => inp.click(), null, 'sliss-pick');
    const pv = btn(_t('미리 보기'), () => { if (!prev.hidden) { prev.hidden = true; prev.innerHTML = ''; return; } prev.hidden = false; S.viewer({ embed: prev, file: files[0], features: [] }); });
    inp.onchange = () => { files = [...inp.files]; show(); };
    l.addEventListener('dragover', e => { e.preventDefault(); l.classList.add('drop'); });
    l.addEventListener('dragleave', () => l.classList.remove('drop'));
    l.addEventListener('drop', e => { e.preventDefault(); l.classList.remove('drop'); const got = [...(e.dataTransfer.files || [])]; if (got.length) { files = fd.multiple ? got : got.slice(0, 1); show(); } });
    row.append(pick, name, pv); l.append(inp, row, prev); show();
    return () => fd.multiple ? files : files[0];
  }
  /** process an outside file the way the field asks (read it, or import it as an entry) */
  async function processFile(fd, x, v) {
    const one = async file => {
      if (fd.import) {
        const folder = fd.folder || (fd.folderField && v[fd.folderField]) || 'root';
        if (!W.uploadFile) throw new Error(_t('파일을 올릴 수 없습니다'));
        const meta = await W.uploadFile(file, folder, null, null, true);
        if (!meta) throw new Error(_t('{0}: 올리지 못했습니다', file.name));
        await W.refresh(); return meta.id;
      }
      if (fd.read === 'text') return { file, name: file.name, size: file.size, type: file.type, text: await file.text() };
      if (fd.read === 'b64') return { file, name: file.name, size: file.size, type: file.type, b64: await W.fileB64(file) };
      return file;
    };
    return Array.isArray(x) ? Promise.all(x.map(one)) : one(x);
  }
  /** an entry or a folder of the workspace, picked in the explorer embedded over the same host; returns the getter */
  function pickField(l, fd, m) {
    const folder = fd.type === 'folder';
    let val = fd.value != null ? fd.value : folder ? 'root' : fd.multi ? [] : '';
    const row = $('div', 'sliss-pickrow'), name = $('span', 'sliss-picked'), prev = $('div', 'sliss-prev'); prev.hidden = true;
    const label = id => { if (folder) return W.folder(id) ? pathOf(id) : ''; const e = W.entry(id); return e ? `${pathOf(e.folder)} / ${entryName(e)}` : ''; };
    const show = () => {
      const ids = Array.isArray(val) ? val : val ? [val] : [];
      name.textContent = ids.length ? ids.map(label).join(', ') : (folder ? '/' : _t('고른 엔트리 없음'));
      prev.hidden = true; prev.innerHTML = ''; if (pv) pv.disabled = folder || ids.length !== 1;
      if (fd.onchange) fd.onchange({ value: val }, l.closest('form'));
    };
    const pick = btn((_t('고르기') + '…'), async () => {
      const cur = Array.isArray(val) ? val[0] : val, ce = !folder && W.entry(cur);
      const r = await S.explorer({ host: m.hostEl, mode: folder ? 'folder' : 'open', multi: !!fd.multi, types: fd.types, filter: fd.filter, title: fd.label, folder: folder ? cur : ce ? ce.folder : undefined, features: folder ? ['new'] : ['preview', 'new'] });
      if (!r) return;
      val = folder ? r.folder : fd.multi ? r.map(e => e.id) : r.id; show();
    }, null, 'sliss-pick');
    const pv = folder ? null : btn(_t('미리 보기'), () => { if (!prev.hidden) { prev.hidden = true; prev.innerHTML = ''; return; } prev.hidden = false; S.viewer({ embed: prev, eid: Array.isArray(val) ? val[0] : val, features: [] }); });
    const clear = btn('✕', () => { val = folder ? 'root' : fd.multi ? [] : ''; show(); }, _t('비우기'));
    row.append(pick, name); if (pv) row.append(pv); row.append(clear); l.append(row, prev); show();
    return () => val;
  }

  /* ================= universal viewer ================= */
  /**
   * S.viewer({ host, area, embed, eid, version, file, features }) -> { done: Promise (closed), close() }
   *   eid (+ version): an entry; file: an outside File (not uploaded). features: toolbar actions — download, openWith.
   *   embed: draw inline into that element (no title row, no closing).
   */
  S.viewer = function (o) {
    o = o || {};
    let resolveDone; const done = new Promise(r => { resolveDone = r; });
    const urls = [];
    const meta = o.eid ? W.entry(o.eid) : null;
    const title = meta ? entryName(meta) : o.file ? o.file.name : _t('universal viewer');
    const m = mount(o.host, { area: o.area || 'full', title, icon: '👁', width: 760, height: 560, embed: o.embed }, () => { urls.forEach(u => URL.revokeObjectURL(u)); resolveDone(); });
    const card = m.card, feats = new Set((o.features || (o.embed ? [] : ['download', 'openWith'])).filter(f => ['download', 'openWith'].includes(f)));
    if (!o.embed) head(card, '👁', title, () => m.cancel(), m.appWin);
    const info = $('div', 'sliss-info'), bar = $('div', 'sliss-bar'), box = $('div', 'sliss-view');
    card.append(info, bar, box);
    if (meta) {
      info.textContent = [meta.type === 'cloudobj' ? 'cloudObj' : meta.type, meta.type === 'cloudobj' ? '' : 'v' + (o.version != null ? o.version : meta.head), meta.size != null ? fmtSize(meta.size) : '', fmtTime(meta.updated), pathOf(meta.folder)].filter(Boolean).join(' · ');
      if (feats.has('download')) bar.append(btn('⇩ ' + _t('내려받기'), () => W.download(meta.id)));
      if (feats.has('openWith') && meta.type !== 'cloudobj') bar.append(btn(('▾ ' + _t('앱으로 연결') + '…'), e => W.openWith(meta.id, e.clientX, e.clientY + 10, {})));
    } else if (o.file) info.textContent = [o.file.type || extOf(o.file.name) || '?', fmtSize(o.file.size), _t('외부 파일 (아직 워크스페이스에 없음)')].join(' · ');
    if (!bar.children.length) bar.remove();
    show(box, o, meta, urls).catch(e => { box.innerHTML = `<div class="sliss-msg">${esc(_t('보일 수 없습니다'))}: ${esc(e.message)}</div>`; });
    return { done, close: () => { m.close(); urls.forEach(u => URL.revokeObjectURL(u)); resolveDone(); } };
  };
  /** an HTML or SVG document, shown with no scripts in an opaque origin */
  function isolated(text) {
    const f = $('iframe', 'sliss-frame'); f.setAttribute('sandbox', ''); f.setAttribute('referrerpolicy', 'no-referrer'); f.srcdoc = text; return f;
  }
  function codeBlock(text) {
    const s = String(text), cut = s.length > TEXT_SHOW_MAX;
    const pre = $('pre', 'sliss-code'); pre.textContent = cut ? s.slice(0, TEXT_SHOW_MAX) : s;
    if (!cut) return pre;
    const d = $('div'); d.append($('div', 'sliss-msg', esc(_t('앞부분 {0}자만 보입니다', TEXT_SHOW_MAX))), pre); return d;
  }
  /** two views of one document (rendered / source) */
  function tabs(box, views) {
    const t = $('div', 'sliss-tabs'), body = $('div', 'sliss-tabbody');
    views.forEach(([label, make], k) => { const b = btn(label, () => { t.querySelectorAll('.on').forEach(x => x.classList.remove('on')); b.classList.add('on'); body.innerHTML = ''; body.append(make()); }); if (!k) b.classList.add('on'); t.append(b); });
    box.append(t, body); body.append(views[0][1]());
  }
  async function show(box, o, meta, urls) {
    let kind = meta ? viewKind(meta) : o.file ? fileKind(o.file.name, o.file.type) : 'none';
    if (o.eid && !meta) { box.innerHTML = `<div class="sliss-msg">${esc(_t('엔트리를 찾을 수 없거나 범위 밖입니다'))}</div>`; return; }
    if (kind === 'none') { box.innerHTML = `<div class="sliss-msg">${esc(_t('보일 것이 없습니다'))}</div>`; return; }
    const ver = meta && o.version != null ? '?version=' + (+o.version) : '';
    const text = async () => {
      if (meta) return (await W.wsApi('GET', `/entries/${meta.id}${ver}`)).body;
      const f = o.file.size > FILE_TEXT_MAX ? o.file.slice(0, FILE_TEXT_MAX) : o.file;
      return f.text();
    };
    const blobUrl = type => { const u = URL.createObjectURL(new Blob([o.file], { type })); urls.push(u); return u; };
    if (kind === 'text?') { // an outside file of no known kind: text if its start reads as text
      const head8 = new Uint8Array(await o.file.slice(0, 8192).arrayBuffer());
      let ctl = 0; for (const b of head8) if (b === 0 || (b < 9) || (b > 13 && b < 32 && b !== 27)) ctl++;
      kind = ctl === 0 ? 'code' : 'binary';
    }
    box.innerHTML = '';
    switch (kind) {
      case 'image': {
        const img = $('img', 'sliss-img'); img.alt = ''; img.src = meta ? W.rawUrl(meta.id, rawQuery(meta, o.version)) : blobUrl(IMG_EXT[extOf(o.file.name)] || o.file.type || 'image/png');
        box.append(img); break;
      }
      case 'pdf': {
        const f = $('iframe', 'sliss-frame'); f.src = meta ? W.rawUrl(meta.id, rawQuery(meta, o.version)) : blobUrl('application/pdf');
        box.append(f); break;
      }
      case 'html': case 'svg': {
        const t = await text();
        tabs(box, [[(_t('미리 보기') + ' (' + _t('격리') + ')'), () => { const d = $('div', 'sliss-fill'); d.append($('div', 'sliss-msg', esc(_t('스크립트·폼·같은 출처 접근 없이 격리해서 보여 줍니다'))), isolated(t)); return d; }], [_t('소스'), () => codeBlock(t)]]);
        break;
      }
      case 'markdown': {
        const t = await text();
        tabs(box, [[_t('미리 보기'), () => $('div', 'sliss-md md', W.markdown ? W.markdown(t) : esc(t))], [_t('소스'), () => codeBlock(t)]]);
        break;
      }
      case 'canvas': {
        const t = await text(), cv = $('canvas', 'sliss-canvas'), note = $('div', 'sliss-msg');
        box.append(note, cv);
        if (W.drawCanvasDoc) { try { const d = await W.drawCanvasDoc(cv, t); note.textContent = _t('{0}×{1} · 세그먼트 {2}개', d.canvas.base.size.w, d.canvas.base.size.h, d.canvas.base.order.length); } catch (e) { note.textContent = (_t('cannot draw') + ': ') + e.message; } }
        else box.append(codeBlock(t));
        break;
      }
      case 'comment': {
        let c = {}; try { c = JSON.parse(await text()); } catch (e) { /* shown empty */ }
        box.append($('blockquote', 'sliss-comment', esc(c.text || ''))); break;
      }
      case 'link': {
        const x = SBExchange.parseXML(await text()).children.find(c => c.name === 'link');
        const a = x ? x.attrs : {}, okUrl = /^https?:\/\//i.test(a.url || '');
        box.append($('div', 'sliss-msg', `<b>${esc(a.name || '')}</b>`), $('div', 'sliss-code', esc(a.url || '')));
        if (okUrl) box.append(btn(('↗ ' + _t('새 탭에서 열기')), () => window.open(a.url, '_blank', 'noopener')));
        break;
      }
      case 'ref': {
        const x = SBExchange.parseXML(await text()).children.find(c => c.name === 'ref'), r = x ? x.attrs : {};
        const target = meta.type === 'entryref' ? W.entry(r.entry) : W.folder(r.folder);
        box.append($('div', 'sliss-msg', `<b>${esc(r.name || '')}</b>`),
          $('div', 'sliss-code', esc(meta.type === 'entryref' ? (target ? `${pathOf(target.folder)} / ${entryName(target)}` : r.entry || '') : (target ? pathOf(target.id) : r.folder || ''))));
        if ((r.workspace || W.ws) !== W.ws) box.append($('div', 'sliss-msg', esc(_t('다른 워크스페이스의 대상입니다'))));
        box.append(btn(('↪ ' + _t('대상 열기')), () => W.openEntry(meta.id, {}, meta.type === 'entryref' ? 'follow' : 'folder')));
        break;
      }
      case 'cloud': {
        box.append($('div', 'sliss-msg', esc(_t('cloudObj는 워크스페이스 안에서 열 수 없습니다. 내려받아 쓰세요.'))),
          $('div', 'sliss-code', esc(`${entryName(meta)} · ${fmtSize(meta.size)}${meta.sha256 ? '\nsha256 ' + meta.sha256 : ''}`)),
          btn('⇩ ' + _t('내려받기'), () => W.download(meta.id), null, 'sliss-primary'));
        break;
      }
      case 'binary':
        box.append($('div', 'sliss-msg', esc(_t('텍스트가 아닌 파일이라 내용을 보일 수 없습니다. 올리면 cloudObj가 됩니다.')))); break;
      default: box.append(codeBlock(await text()));
    }
  }

  /* ================= universal subsession explorer ================= */
  /**
   * S.explorer({ host, area, embed, mode, multi, features, folder, types, filter, title, name, ext, formats })
   *   mode browse: the file actions; resolves null when closed
   *        open:   pick entries -> an entry's meta (multi: an array of them) | null
   *        save:   pick a folder and a name -> { folder, name, ext?, format? } | null (formats: [{ value, label }] shows a
   *                format list, ext: true or a string shows an extension box)
   *        folder: pick a folder -> { folder } | null
   *   features: the actions shown (FEATURES; the mode's default when left out). types / filter(meta): entries offered.
   */
  S.explorer = function (o) {
    o = o || {};
    const mode = ['browse', 'open', 'save', 'folder'].includes(o.mode) ? o.mode : 'browse';
    const feats = featureSet(mode, o.features), multi = mode === 'open' ? !!o.multi : mode === 'browse' && feats.has('multi');
    const TITLE = { browse: _t('universal subsession explorer'), open: _t('엔트리 고르기'), save: _t('저장할 곳'), folder: _t('폴더 고르기') };
    return new Promise(resolve => {
      let done = false;
      const st = { folder: W.folder(o.folder) ? o.folder : (mode !== 'browse' && W.folder(S.lastFolder)) ? S.lastFolder : 'root', sel: new Map(), anchor: null, q: '', hidden: false, view: 'list', hist: null, prevKey: null };
      const m = mount(o.host, { area: o.area || 'full', title: o.title || TITLE[mode], icon: '🗂', width: o.window ? 900 : 820, height: 560, embed: o.embed, window: !!o.window }, () => end(null, true));
      const card = m.card; card.classList.add('sliss-ex');
      const listener = x => { if (x === 'clip') return; if (!card.isConnected) return end(null, true); render(); };
      W.listeners.push(listener);
      function end(v, cancelled) {
        if (done) return; done = true;
        W.listeners = W.listeners.filter(f => f !== listener);
        if (!cancelled) { if (mode !== 'browse') S.lastFolder = st.folder; m.close(); }
        resolve(v);
      }
      if (!o.embed) head(card, '🗂', o.title || TITLE[mode], () => m.cancel(), m.appWin);
      // navigation row: parent, path, search, hidden items
      const nav = $('div', 'sliss-nav'), crumbs = $('div', 'sliss-crumbs'), q = $('input', 'sliss-q');
      q.type = 'search'; q.placeholder = _t('이름·경로 검색 (워크스페이스 전체)');
      q.oninput = () => { st.q = q.value.trim().toLowerCase(); render(); };
      const up = btn('⬆', () => { const f = W.folder(st.folder); if (f && f.parent) go(f.parent, { kind: 'f', id: f.id }); }, _t('상위 폴더 (Backspace)'));
      const eye = btn('👁', () => { st.hidden = !st.hidden; eye.classList.toggle('on', st.hidden); render(); }, _t('숨긴 항목 보기'));
      nav.append(up, crumbs, q, eye);
      // as wspc-web's workspace explorer: the default (multi-pane) explorer is one press away
      if (o.basicLink && W.apps.explorerBasic) nav.append(btn('🗃', () => W.apps.explorerBasic({ folder: st.folder }), _t('기본 탐색기로 열기 (여러 칸, 끌어 놓기)')));
      const acts = $('div', 'sliss-acts'), main = $('div', 'sliss-main'), list = $('div', 'sliss-list'), side = $('div', 'sliss-side'), foot = $('div', 'sliss-foot');
      list.tabIndex = 0; main.append(list);
      if (feats.has('preview') && mode !== 'folder') main.append(side);
      card.append(nav, acts, main, foot);

      const sel = () => [...st.sel.values()];
      const selEntries = () => sel().filter(s => s.kind === 'e').map(s => W.entry(s.id)).filter(Boolean);
      const one = need => { const s = sel(); if (s.length !== 1 || (need && s[0].kind !== need)) { W.toast(need === 'e' ? _t('엔트리 하나를 고르세요') : _t('항목 하나를 고르세요')); return null; } return s[0]; };
      const itemOf = s => s.kind === 'e' ? W.entry(s.id) : W.folder(s.id);
      const nameOf = s => { const x = itemOf(s); return !x ? '' : s.kind === 'e' ? entryName(x) : s.id === 'root' ? W.listing.name : x.name; };
      const allowed = e => (mode !== 'open' || ((!o.types || o.types.includes(e.type)) && (!o.filter || o.filter(e))));
      const go = (fid, keep) => { st.folder = fid; st.sel.clear(); st.anchor = null; if (keep) st.sel.set(keep.kind + keep.id, keep); st.view = 'list'; q.value = ''; st.q = ''; render(); list.focus({ preventScroll: true }); };
      const fail = e => W.toast(e.message || String(e), 5000);
      const run = async (fn, okMsg) => { try { await fn(); await W.refresh(); if (okMsg) W.toast(okMsg); } catch (e) { fail(e); await W.refresh().catch(() => {}); } };

      /* ---------- actions ---------- */
      const ACT = {
        open: ['↗ ' + _t('열기'), () => { const s = sel(); if (!s.length) return W.toast(_t('열 항목을 고르세요')); if (s.length === 1 && s[0].kind === 'f') return go(s[0].id); for (const x of s) if (x.kind === 'e') openIt(x.id); }],
        openWith: ['▾ ' + _t('앱으로 연결'), e => { const s = one('e'); if (s) W.openWith(s.id, e.clientX, e.clientY + 10, {}); }],
        copy: ['⎘ ' + _t('복사'), () => setClip('copy'), 'Ctrl+C'],
        cut: ['✂ ' + _t('잘라내기'), () => setClip('cut'), 'Ctrl+X'],
        paste: ['📋 ' + _t('붙여넣기'), () => paste(), 'Ctrl+V'],
        fork: ['⑂ ' + _t('즉시 포크'), () => fork(), _t('이름과 형식을 정해 독립된 사본을 만듭니다')],
        move: ['➜ ' + _t('이동'), () => move()],
        rename: ['✎ ' + _t('이름 바꾸기'), () => rename(), 'F2'],
        history: ['🕘 ' + _t('히스토리'), () => { const s = one('e'); if (!s) return; const e = W.entry(s.id); if (e.type === 'cloudobj') return W.toast(_t('cloudObj에는 버전 기록이 없습니다')); st.view = 'history'; st.hist = s.id; render(); }],
        touch: ['⏱ ' + _t('타임스탬프 새로 고침'), () => touch(), _t('수정 시각(mtime)을 지금으로')],
        download: ['⇩ ' + _t('다운로드'), () => { const es = selEntries(); if (!es.length) return W.toast(_t('엔트리를 고르세요')); es.forEach((e, k) => setTimeout(() => W.download(e.id), k * 300)); }],
        new: ['＋ ' + _t('새로 만들기') + ' ▾', e => newMenu(e)],
        delete: ['🗑 ' + _t('삭제'), () => remove(), 'Delete'],
        hide: ['🙈 ' + _t('숨기기'), () => hide(), _t('숨긴 항목은 👁 로 다시 볼 수 있습니다')],
        perm: ['🔐 ' + _t('권한 설정'), () => { const s = sel(); const u = s.length === 1 ? s[0] : { kind: 'f', id: st.folder }; W.permDialog(u.kind, u.id); }],
      };
      const openIt = id => (o.onOpen ? o.onOpen(id) : W.openEntry(id, {}));
      // the ribbon menu: the actions the caller turned on, grouped into drop-down menus or each on its own (o.ribbon)
      const shown = FEATURES.filter(k => ACT[k] && feats.has(k) && (mode === 'browse' || ['new', 'rename', 'hide', 'delete', 'fork', 'copy', 'paste', 'perm', 'download', 'touch', 'move', 'history', 'cut', 'openWith'].includes(k)));
      const ribbon = ribbonLayout(shown, o.ribbon, mode);
      const hideLabel = () => { const s = sel(); return s.length && s.every(x => isHidden(itemOf(x))) ? ('👁 ' + _t('보이기')) : ('🙈 ' + _t('숨기기')); };
      const labelOf = k => k === 'hide' ? hideLabel() : k === 'new' ? ('＋ ' + _t('새로 만들기') + '…') : ACT[k][0];
      acts.classList.toggle('sliss-grouped', !!(ribbon[0] && ribbon[0].id));
      for (const g of ribbon) {
        if (!g.id) { for (const k of g.keys) { const b = btn(ACT[k][0], ACT[k][1], ACT[k][2]); b.dataset.act = k; acts.append(b); } continue; }
        // a group: one button that drops its actions down (labels as they are now: hide / show follows the selection)
        const b = btn(rgLabel(g.id) + ' ▾', () => {
          const r = b.getBoundingClientRect(), at = { clientX: r.left, clientY: r.bottom - 8, currentTarget: b };
          WM.menu(r.left, r.bottom + 2, g.keys.map(k => ({ label: labelOf(k) + (k === 'paste' && !(S.clip || W.exClip) ? '  (' + _t('비어 있음') + ')' : ''), fn: () => ACT[k][1](at) })), rgLabel(g.id));
        }, g.keys.map(k => ACT[k][0]).join(' · '));
        b.classList.add('sliss-dd'); b.dataset.group = g.id; acts.append(b);
      }
      if (!acts.children.length) acts.remove();

      function setClip(op) {
        const s = sel(); if (!s.length) return W.toast(_t('복사하거나 잘라 낼 항목을 고르세요'));
        if (op === 'cut' && s.some(x => x.kind === 'f' && x.id === 'root')) return W.toast(_t('루트 폴더는 옮길 수 없습니다'));
        S.clip = { op, ws: W.ws, items: s.map(x => ({ kind: x.kind, id: x.id, name: nameOf(x) })) };
        if (s.length === 1 && W.exSetClip) W.exSetClip({ op, ws: W.ws, kind: s[0].kind, id: s[0].id, name: nameOf(s[0]) }); // the workspace explorer can paste it too
        W.toast(_t('{0}: {1}개. 붙여넣을 폴더에서 📋 (Ctrl+V)', op === 'copy' ? _t('복사') : _t('잘라 냄'), s.length));
        render();
      }
      async function paste() {
        const c = S.clip && S.clip.items.length ? S.clip : W.exClip ? { op: W.exClip.op, ws: W.exClip.ws, items: [W.exClip] } : null;
        if (!c) return W.toast(_t('복사하거나 잘라 낸 항목이 없습니다'));
        const got = [];
        for (const it of c.items) { const r = await W.exPaste({ op: c.op, ws: c.ws, kind: it.kind, id: it.id, name: it.name }, st.folder); if (r) got.push(r); }
        if (c.op === 'cut') { S.clip = null; if (W.exClip && W.exClip.op === 'cut') W.exSetClip(null); }
        st.sel.clear(); for (const r of got) st.sel.set(r.kind + r.id, r); render();
      }
      async function fork() {
        const s = one(); if (!s) return;
        const x = itemOf(s); if (!x) return;
        if (s.kind === 'f') {
          if (s.id === 'root') return W.toast(_t('루트 폴더는 포크할 수 없습니다. 폴더를 고르세요'));
          const v = await S.form({ host: m.hostEl, title: _t('즉시 포크: {0}', x.name), icon: '⑂', fields: [{ name: 'name', label: _t('새 이름'), value: `${x.name}-fork`, required: true }, { name: 'folder', label: _t('넣을 폴더'), type: 'folder', value: x.parent || 'root' }], ok: _t('포크') });
          if (!v) return;
          return run(async () => { const r = await W.wsApi('POST', '/fork', { kind: 'folder', id: x.id, from: W.ws, folder: v.folder, name: v.name.trim() }); st.folder = v.folder; st.sel.clear(); st.sel.set('f' + r.id, { kind: 'f', id: r.id }); }, _t('포크했습니다: {0}', v.name));
        }
        const fmts = forkFormats(x);
        const v = await S.form({ host: m.hostEl, title: _t('즉시 포크: {0}', entryName(x)), icon: '⑂', fields: [
          { type: 'note', label: _t('지금 내용(head)을 복사해 기록 없는 독립 엔트리를 만듭니다. 형식을 바꾸면 그 형식의 규칙으로 검사합니다.') },
          { name: 'name', label: _t('새 이름'), value: `${x.name}-fork`, required: true },
          { name: 'format', label: _t('형식'), type: 'select', value: fmts[0].value, options: fmts },
          { name: 'folder', label: _t('넣을 폴더'), type: 'folder', value: x.folder }], ok: _t('포크') });
        if (!v) return;
        const fm = fmts.find(f => f.value === v.format) || fmts[0];
        await run(async () => {
          let r;
          if (fm === fmts[0]) r = await W.wsApi('POST', '/fork', { kind: 'entry', id: x.id, from: W.ws, folder: v.folder, name: v.name.trim() });
          else { const body = (await W.wsApi('GET', `/entries/${x.id}`)).body; r = await W.wsApi('POST', '/entries', { folder: v.folder, type: fm.type, ext: fm.ext, name: v.name.trim(), body }); }
          st.folder = v.folder; st.sel.clear(); st.sel.set('e' + r.id, { kind: 'e', id: r.id });
        }, _t('포크했습니다: {0}', v.name));
      }
      async function move() {
        const s = sel(); if (!s.length) return W.toast(_t('옮길 항목을 고르세요'));
        const v = await S.form({ host: m.hostEl, title: _t('{0}개 옮기기', s.length), icon: '➜', fields: [{ name: 'folder', label: _t('옮길 폴더'), type: 'folder', value: st.folder }], ok: _t('이동') });
        if (!v) return;
        await run(async () => {
          for (const x of s) {
            const plan = W.exPastePlan({ op: 'cut', ws: W.ws, kind: x.kind, id: x.id }, v.folder, W.ws, W.listing.folders, W.listing.entries);
            if (plan.same) continue;
            if (plan.error) throw new Error(`${nameOf(x)}: ${plan.error}`);
            await W.wsApi('POST', x.kind === 'e' ? `/entries/${x.id}` : `/folders/${x.id}`, x.kind === 'e' ? { folder: v.folder } : { parent: v.folder });
          }
        }, _t('옮겼습니다: {0}개', s.length));
      }
      async function rename() {
        const s = one(); if (!s) return;
        const x = itemOf(s);
        const v = await S.form({ host: m.hostEl, title: _t('이름 바꾸기'), fields: [{ name: 'name', label: _t('새 이름'), value: x.name, required: true }], ok: _t('바꾸기') });
        if (v) await run(() => W.wsApi('POST', s.kind === 'e' ? `/entries/${s.id}` : `/folders/${s.id}`, { name: v.name.trim() }));
      }
      async function touch() {
        const es = selEntries(); if (!es.length) return W.toast(_t('엔트리를 고르세요'));
        await run(async () => { for (const e of es) await W.wsApi('POST', `/entries/${e.id}`, { touch: true }); }, _t('타임스탬프를 새로 고쳤습니다: {0}개', es.length));
      }
      async function remove() {
        const s = sel(); if (!s.length) return W.toast(_t('고른 것이 없습니다'));
        if (!await S.confirm(m.hostEl, _t('삭제'), _t('{0}을(를) 삭제할까요? 버전 기록까지 지워지며 되돌릴 수 없습니다. 폴더는 비어 있어야 지워집니다.', s.map(nameOf).join(', ')), _t('삭제'))) return;
        await run(async () => { for (const x of s) await W.wsApi('DELETE', x.kind === 'e' ? `/entries/${x.id}` : `/folders/${x.id}`); st.sel.clear(); }, _t('{0}개를 지웠습니다', s.length));
      }
      async function hide() {
        const s = sel().filter(x => x.id !== 'root'); if (!s.length) return W.toast(_t('숨기거나 보일 항목을 고르세요'));
        const on = !s.every(x => isHidden(itemOf(x)));
        await run(async () => { for (const x of s) await W.wsApi('POST', x.kind === 'e' ? `/entries/${x.id}` : `/folders/${x.id}`, { hidden: on }); if (on && !st.hidden) st.sel.clear(); },
          on ? _t('숨겼습니다: {0}개 (👁 로 보기)', s.length) : _t('다시 보이게 했습니다: {0}개', s.length));
      }
      function newMenu(e) {
        const r = e.currentTarget.getBoundingClientRect();
        const items = [{ label: '📁 ' + _t('새 폴더') + '…', fn: async () => {
          const v = await S.form({ host: m.hostEl, title: _t('새 폴더'), fields: [{ name: 'name', label: _t('이름'), required: true }], ok: _t('만들기') });
          if (v) await run(async () => { const f = await W.wsApi('POST', '/folders', { name: v.name.trim(), parent: st.folder }); st.sel.clear(); st.sel.set('f' + f.id, { kind: 'f', id: f.id }); });
        } }];
        if (mode !== 'folder' && W.createEntry) items.push('-', ...W.info.types.filter(t => t.type !== 'cloudobj').map(t => ({ label: `${W.iconOf(t.type)}  ${t.label}…`, fn: async () => {
          const meta = await W.createEntry(t.type, st.folder, { noOpen: mode !== 'browse' });
          if (meta) { st.sel.clear(); st.sel.set('e' + meta.id, { kind: 'e', id: meta.id }); render(); }
        } })));
        if (mode !== 'folder' && W.uploadFile) items.push('-', { label: '⤒ ' + _t('파일 올리기') + '…', fn: () => {
          const inp = $('input'); inp.type = 'file'; inp.multiple = true;
          inp.onchange = async () => { for (const f of inp.files) { const meta = await W.uploadFile(f, st.folder); if (meta) st.sel.set('e' + meta.id, { kind: 'e', id: meta.id }); } await W.refresh(); };
          inp.click();
        } });
        WM.menu(r.left, r.bottom + 2, items, _t('새로 만들기'));
      }

      /* ---------- drawing ---------- */
      function rowsHere() {
        const all = st.q !== '';
        const fs = W.listing.folders.filter(f => f.id !== 'root' && (all ? (pathOf(f.id).toLowerCase().includes(st.q)) : f.parent === st.folder) && (st.hidden || !isHidden(f)))
          .sort((a, b) => a.name.localeCompare(b.name)).map(f => ({ kind: 'f', id: f.id, icon: f.inScope === false && !f.open ? '🔒' : '📁', name: f.name, info: all ? pathOf(f.parent) : '', size: '', when: '', hidden: isHidden(f), ok: true }));
        const es = mode === 'folder' ? [] : W.listing.entries.filter(e => (all ? `${pathOf(e.folder)}/${entryName(e)}`.toLowerCase().includes(st.q) : e.folder === st.folder) && (st.hidden || !isHidden(e)))
          .sort((a, b) => a.name.localeCompare(b.name)).map(e => ({ kind: 'e', id: e.id, icon: e.chat === 'channel' ? '💬' : W.iconOf(e.type), name: entryName(e), info: (all ? pathOf(e.folder) + ' · ' : '') + (e.type === 'cloudobj' ? 'cloudObj' : `${e.type} · v${e.head}`), size: e.size != null ? fmtSize(e.size) : '', when: fmtTime(e.updated), hidden: isHidden(e), ok: allowed(e) }));
        return fs.concat(mode === 'open' ? es.filter(r => r.ok || !o.types) : es);
      }
      function render() {
        if (done) return;
        if (!W.folder(st.folder)) st.folder = 'root';
        for (const [k, s] of [...st.sel]) if (!itemOf(s)) st.sel.delete(k);
        // the path
        crumbs.innerHTML = '';
        const chain = []; for (let x = W.folder(st.folder), n = 0; x && n < 50; x = x.parent ? W.folder(x.parent) : null, n++) chain.unshift(x);
        chain.forEach((x, k) => { const a = $('a', '', esc(x.id === 'root' ? W.listing.name : x.name) + (x.inScope === false ? ' 🔒' : '')); a.onclick = () => go(x.id); crumbs.append(a); if (k < chain.length - 1) crumbs.append($('span', 'sliss-sep', '›')); });
        up.disabled = st.folder === 'root';
        const cutIds = S.clip && S.clip.op === 'cut' ? new Set(S.clip.items.map(i => i.id)) : new Set();
        syncActs();
        if (st.view === 'history') return renderHistory();
        const rows = rowsHere();
        list.innerHTML = `<table class="sliss-grid"><tr>${multi ? '<th></th>' : ''}<th></th><th>${esc(_t('이름'))}</th><th>${esc(_t('형식'))}</th><th>${esc(_t('크기'))}</th><th>${esc(_t('수정 시각'))}</th><th></th></tr>${rows.map(r =>
          `<tr data-k="${r.kind}" data-id="${esc(r.id)}" class="${st.sel.has(r.kind + r.id) ? 'sel' : ''}${r.hidden ? ' hid' : ''}${cutIds.has(r.id) ? ' cut' : ''}${r.ok ? '' : ' off'}">${multi ? `<td><input type="checkbox" tabindex="-1"${st.sel.has(r.kind + r.id) ? ' checked' : ''}></td>` : ''}<td>${r.icon}</td><td>${esc(r.name)}${r.hidden ? ' <span class="sliss-tag">' + esc(_t('숨김')) + '</span>' : ''}</td><td class="sliss-dim">${esc(r.info)}</td><td class="sliss-dim">${esc(r.size)}</td><td class="sliss-dim">${esc(r.when)}</td><td>${r.kind === 'f' ? `<button type="button" class="sliss-enter" title="${esc(_t('폴더 열기'))}">›</button>` : ''}</td></tr>`).join('')}</table>` +
          (rows.length ? '' : `<div class="sliss-msg">${esc(st.q ? _t('찾는 항목이 없습니다') : _t('빈 폴더입니다'))}</div>`);
        renderSide(); renderFoot();
      }
      function syncActs() {
        acts.querySelectorAll('[data-act=paste]').forEach(b => { b.disabled = !(S.clip || W.exClip); });
        acts.querySelectorAll('[data-act=hide]').forEach(b => { const s = sel(); b.textContent = s.length && s.every(x => isHidden(itemOf(x))) ? ('👁 ' + _t('보이기')) : ('🙈 ' + _t('숨기기')); });
      }
      /** a change of selection only: the rows stay the same elements (so a double click lands on one row) */
      function refreshSel() {
        for (const tr of list.querySelectorAll('tr[data-id]')) {
          const on = st.sel.has(tr.dataset.k + tr.dataset.id); tr.classList.toggle('sel', on);
          const cb = tr.querySelector('input[type=checkbox]'); if (cb) cb.checked = on;
        }
        syncActs(); renderSide(); renderFoot();
      }
      function renderSide() {
        if (!side.parentNode) return;
        const s = sel(), e = s.length === 1 && s[0].kind === 'e' ? W.entry(s[0].id) : null, key = e ? e.id + ':' + e.stamp : '';
        if (key === st.prevKey) return; st.prevKey = key;
        side.innerHTML = '';
        if (e) S.viewer({ embed: side, eid: e.id, features: [] });
        else side.append($('div', 'sliss-msg', esc(s.length > 1 ? _t('{0}개 골랐습니다', s.length) : _t('엔트리를 고르면 여기에 보입니다'))));
      }
      function renderFoot() {
        foot.innerHTML = '';
        const s = sel(), cancel = btn(_t('취소'), () => m.cancel());
        // one folder selected: every mode offers to open it (go inside), as a double click, › or → does
        const selFolder = s.length === 1 && s[0].kind === 'f' ? s[0].id : null;
        const enter = selFolder ? btn('📂 ' + _t('폴더 열기'), () => go(selFolder), 'Enter / →') : null;
        if (mode === 'browse') { foot.append($('span', 'sliss-dim grow', esc(s.length ? _t('{0}개 골랐습니다', s.length) : ''))); if (enter) foot.append(enter); if (!o.embed) foot.append(btn(_t('닫기'), () => end(null))); return; }
        if (mode === 'open') {
          const es = selEntries().filter(allowed);
          if (selFolder && !es.length) { enter.classList.add('sliss-primary'); foot.append($('span', 'sliss-dim grow', esc(pathOf(selFolder))), cancel, enter); return; }
          const ok = btn(_t('열기'), () => pick(), null, 'sliss-primary'); ok.disabled = !es.length || (!multi && es.length !== 1);
          foot.append($('span', 'sliss-dim grow', esc(es.length ? es.map(entryName).join(', ') : _t('엔트리를 고르세요'))), cancel, ok); return;
        }
        if (mode === 'folder') {
          const f = selFolder || st.folder;
          foot.append($('span', 'sliss-dim grow', esc(pathOf(f))), cancel); if (enter) foot.append(enter);
          foot.append(btn(_t('이 폴더 고르기'), () => end({ folder: f }), null, 'sliss-primary')); return;
        }
        // save: the name (and the format or extension) in the folder shown
        const nm = $('input', 'sliss-name'); nm.value = st.name != null ? st.name : o.name || ''; nm.placeholder = _t('이름'); nm.oninput = () => { st.name = nm.value; };
        foot.append($('span', 'sliss-dim', esc(pathOf(st.folder) + ' /')), nm);
        let fmt = null, ext = null;
        if (o.formats && o.formats.length) { fmt = $('select'); for (const f of o.formats) { const x = $('option'); x.value = f.value; x.textContent = f.label; fmt.append(x); } fmt.value = st.format || o.format || o.formats[0].value; fmt.onchange = () => { st.format = fmt.value; }; foot.append(fmt); }
        else if (o.ext) { ext = $('input', 'sliss-ext'); ext.value = st.ext != null ? st.ext : typeof o.ext === 'string' ? o.ext : 'txt'; ext.oninput = () => { st.ext = ext.value; }; foot.append($('span', 'sliss-dim', '.'), ext); }
        const here = W.folder(st.folder), save = btn(_t('저장'), () => {
          const name = nm.value.trim(); if (!name) return W.toast(_t('이름을 넣으세요'));
          if (here && here.inScope === false && !here.open) return W.toast(_t('역할 범위 밖: 여기에는 만들거나 옮길 수 없습니다'));
          end(Object.assign({ folder: st.folder, name }, fmt ? { format: fmt.value } : {}, ext ? { ext: ext.value.trim().toLowerCase() } : {}));
        }, null, 'sliss-primary');
        nm.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); save.click(); } };
        foot.append(cancel); if (enter) foot.append(enter); foot.append(save);
      }
      function pick() {
        const es = selEntries().filter(allowed); if (!es.length) return;
        end(multi ? es : es[0]);
      }
      async function renderHistory() {
        const e = W.entry(st.hist); if (!e) { st.view = 'list'; return render(); }
        list.innerHTML = ''; if (side.parentNode) { side.innerHTML = ''; st.prevKey = null; }
        const bar = $('div', 'sliss-bar'), tbl = $('div', 'sliss-histlist'), view = $('div', 'sliss-histview');
        bar.append(btn('◀ ' + _t('목록으로'), () => { st.view = 'list'; render(); }), $('b', '', esc(' 🕘 ' + entryName(e))));
        list.append(bar, tbl, view);
        let data; try { data = await W.wsApi('GET', `/entries/${e.id}/versions`); } catch (x) { tbl.textContent = x.message; return; }
        let picked = null;
        const draw = () => {
          tbl.innerHTML = `<table class="sliss-grid"><tr><th>v</th><th>${esc(_t('수정 시각'))}</th><th>${esc(_t('by'))}</th><th>${esc(_t('message'))}</th></tr>${data.versions.slice().reverse().map(v => `<tr data-n="${v.n}" class="${v.n === picked ? 'sel' : ''}"><td>${v.n}${v.n === data.head ? ' ●' : ''}</td><td class="sliss-dim">${esc(fmtTime(v.at))}</td><td>${esc(v.by || '')}</td><td>${esc(v.message || '')}</td></tr>`).join('')}</table>`;
        };
        draw();
        const headBtn = btn(_t('head를 이 버전으로'), async () => {
          if (picked == null) return W.toast(_t('버전을 고르세요'));
          try { await W.moveHead(e.id, data.stamp, picked); data = await W.wsApi('GET', `/entries/${e.id}/versions`); draw(); W.toast(_t('head → version {0}', picked)); } catch (x) { fail(x); }
        }); headBtn.disabled = true; bar.append(headBtn);
        tbl.onclick = ev => { const tr = ev.target.closest('tr[data-n]'); if (!tr) return; picked = +tr.dataset.n; headBtn.disabled = false; draw(); S.viewer({ embed: view, eid: e.id, version: picked, features: [] }); };
        foot.innerHTML = ''; if (!o.embed && mode === 'browse') foot.append($('span', 'grow'), btn(_t('닫기'), () => end(null)));
      }

      /* ---------- the list: pointer and keyboard ---------- */
      const rowAt = t => t.closest && t.closest('tr[data-id]');
      function choose(tr, e) {
        const s = { kind: tr.dataset.k, id: tr.dataset.id }, k = s.kind + s.id;
        if (multi && e && e.shiftKey && st.anchor) {
          const trs = [...list.querySelectorAll('tr[data-id]')], a = trs.findIndex(x => x.dataset.k + x.dataset.id === st.anchor), b = trs.indexOf(tr);
          if (a >= 0) { st.sel.clear(); for (const x of trs.slice(Math.min(a, b), Math.max(a, b) + 1)) st.sel.set(x.dataset.k + x.dataset.id, { kind: x.dataset.k, id: x.dataset.id }); refreshSel(); return; }
        }
        if (multi && e && (e.ctrlKey || e.metaKey || (e.target && e.target.type === 'checkbox'))) { if (st.sel.has(k)) st.sel.delete(k); else st.sel.set(k, s); }
        else { st.sel.clear(); st.sel.set(k, s); }
        st.anchor = k;
        if (mode === 'save' && s.kind === 'e') { const x = W.entry(s.id); if (x) st.name = x.name; }
        refreshSel();
      }
      function activate(tr) {
        const s = { kind: tr.dataset.k, id: tr.dataset.id };
        if (s.kind === 'f') return go(s.id);
        if (mode === 'open') { const e = W.entry(s.id); if (e && allowed(e)) end(multi ? [e] : e); return; }
        if (mode === 'browse') openIt(s.id);
      }
      // a folder opens with a double click or double tap on its row, its › button, Enter or → (and the footer's 📂 button);
      // taps are timed here because touch screens send no dblclick
      let lastTap = null, lastAct = 0;
      const act = tr => { lastAct = Date.now(); lastTap = null; activate(tr); };
      list.onclick = e => {
        const tr = rowAt(e.target); if (!tr) return;
        if (e.target.closest('.sliss-enter')) { e.stopPropagation(); return act(tr); }
        const k = tr.dataset.k + tr.dataset.id, t = Date.now(), plain = !(e.shiftKey || e.ctrlKey || e.metaKey) && e.target.type !== 'checkbox';
        if (plain && lastTap && lastTap.k === k && t - lastTap.t < 450) return act(tr);
        lastTap = plain ? { k, t } : null;
        choose(tr, e);
      };
      list.ondblclick = e => { const tr = rowAt(e.target); if (tr && Date.now() - lastAct > 600) act(tr); };
      list.oncontextmenu = e => {
        if (mode !== 'browse') return;
        const tr = rowAt(e.target); if (!tr) return;
        e.preventDefault(); if (!st.sel.has(tr.dataset.k + tr.dataset.id)) choose(tr, null);
        const items = []; for (const k of ['open', 'openWith', 'copy', 'cut', 'paste', 'fork', 'move', 'rename', 'history', 'touch', 'download', 'hide', 'delete', 'perm']) if (feats.has(k)) items.push({ label: ACT[k][0], fn: () => ACT[k][1]({ clientX: e.clientX, clientY: e.clientY, currentTarget: tr }) });
        WM.menu(e.clientX, e.clientY, items, sel().length > 1 ? _t('{0}개 골랐습니다', sel().length) : nameOf(sel()[0]));
      };
      list.onkeydown = e => {
        if (st.view !== 'list') return;
        const trs = [...list.querySelectorAll('tr[data-id]')], cur = trs.findIndex(x => st.anchor === x.dataset.k + x.dataset.id), k = e.key, ctl = e.ctrlKey || e.metaKey;
        if (k === 'ArrowDown' || k === 'ArrowUp') { e.preventDefault(); if (!trs.length) return; const n = cur < 0 ? 0 : Math.max(0, Math.min(trs.length - 1, cur + (k === 'ArrowDown' ? 1 : -1))); choose(trs[n], multi && e.shiftKey ? e : null); setTimeout(() => { const r = list.querySelector('tr.sel'); if (r) r.scrollIntoView({ block: 'nearest' }); }, 0); }
        else if (k === 'Enter') { e.preventDefault(); const tr = trs[cur]; if (tr) activate(tr); else if (mode !== 'browse') foot.querySelector('.sliss-primary') && foot.querySelector('.sliss-primary').click(); }
        else if (k === 'ArrowRight' && trs[cur] && trs[cur].dataset.k === 'f') { e.preventDefault(); act(trs[cur]); }
        else if (k === 'Backspace' || k === 'ArrowLeft' || (e.altKey && k === 'ArrowUp')) { e.preventDefault(); up.click(); }
        else if (multi && ctl && /^a$/i.test(k)) { e.preventDefault(); st.sel.clear(); for (const tr of trs) st.sel.set(tr.dataset.k + tr.dataset.id, { kind: tr.dataset.k, id: tr.dataset.id }); refreshSel(); }
        else if (ctl && /^[cxv]$/i.test(k) && feats.has(/c/i.test(k) ? 'copy' : /x/i.test(k) ? 'cut' : 'paste')) { e.preventDefault(); if (/v/i.test(k)) paste(); else setClip(/c/i.test(k) ? 'copy' : 'cut'); }
        else if (k === 'Delete' && feats.has('delete')) { e.preventDefault(); remove(); }
        else if (k === 'F2' && feats.has('rename')) { e.preventDefault(); rename(); }
      };
      render();
      setTimeout(() => { if (mode === 'save') { const nm = foot.querySelector('.sliss-name'); if (nm) { nm.focus(); nm.select(); return; } } list.focus({ preventScroll: true }); }, 0);
    });
  };

  /* ================= wspc-web's workspace explorer ================= */
  // while sliss is on, opening the workspace explorer opens the universal subsession explorer instead (browse, every
  // feature, in a window of its own, or in the element the caller gives: an editor pane); the default explorer stays as
  // W.apps.explorerBasic (opts.basic, or the 🗃 button in the sliss explorer)
  const basicExplorer = W.apps.explorer;
  if (basicExplorer && !W.apps.explorerBasic) {
    W.apps.explorerBasic = basicExplorer;
    W.apps.explorer = function (opts) {
      opts = opts || {};
      if (opts.basic || !S.on()) return basicExplorer.call(this, opts);
      S.explorer({ mode: 'browse', window: !opts.embed, embed: opts.embed || null, folder: opts.folder, onOpen: opts.onOpen, ribbon: opts.ribbon,
        title: _t('explorer · {0}', W.listing ? W.listing.name : ''), basicLink: true });
      return null;
    };
  }

  /* ================= sliss launcher ================= */
  W.apps.sliss = function () {
    const win = WM.open({ title: _t('sliss launcher'), icon: '🧩', width: 620, height: 520 });
    win.slissApp = true; // components called through the launcher fill its window and can resize it from inside
    const box = $('div', 'sliss-launch'); win.body.append(box);
    const draw = () => {
      box.innerHTML = `<h3>🧩 wspc-sliss</h3><p class="muted">${esc(_t('앱과 시스템 사이의 정보 교환(파일 열기·저장 경로, 보기, 입력)을 맡는 통합 계층입니다. 켜 두면 앱이 기본 구현보다 먼저 씁니다.'))}</p>`;
      const sw = $('label', 'sliss-switch', `<input type="checkbox"${S.on() ? ' checked' : ''}> ${esc(_t('앱이 sliss를 먼저 사용'))}`);
      sw.querySelector('input').onchange = e => { S.set({ on: e.target.checked }); W.toast(e.target.checked ? _t('sliss를 켰습니다') : _t('sliss를 껐습니다: 앱이 기본 구현을 씁니다')); };
      const th = $('label', 'sliss-switch', `${esc(_t('sliss 테마'))} <select>${THEMES.map(t => `<option value="${t}"${S.settings.theme === t ? ' selected' : ''}>${esc({ auto: _t('호스트를 따름'), light: _t('밝게'), dark: _t('어둡게'), glass: _t('유리') }[t])}</option>`).join('')}</select>`);
      th.querySelector('select').onchange = e => S.set({ theme: e.target.value });
      box.append(sw, th);
      const tiles = $('div', 'sliss-tiles');
      const tile = (icon, name, text, fn) => { const b = $('button', 'sliss-tile', `<span class="sliss-ti">${icon}</span><b>${esc(name)}</b><span class="muted">${esc(text)}</span>`); b.type = 'button'; b.onclick = fn; tiles.append(b); };
      tile('🗂', _t('universal subsession explorer'), _t('여러 항목 고르기, 열기, 앱으로 연결, 복사·잘라내기·붙여넣기, 즉시 포크, 이동, 이름 바꾸기, 히스토리, 타임스탬프, 다운로드, 새로 만들기, 삭제, 숨기기, 권한'), () => S.explorer({ host: win, mode: 'browse' }));
      tile('👁', _t('universal viewer'), _t('엔트리나 외부 파일(pdf, 그림, 텍스트, HTML…)을 바로 봅니다'), viewSomething);
      tile('✎', _t('universal input form'), _t('텍스트나 외부 파일을 받아 엔트리로 가져옵니다'), importSomething);
      box.append(tiles);
    };
    async function viewSomething() {
      const v = await S.form({ host: win, title: _t('universal viewer'), icon: '👁', fields: [
        { type: 'note', label: _t('엔트리를 고르거나 외부 파일을 고르세요 (외부 파일은 올리지 않고 보기만 합니다)') },
        { name: 'entry', label: _t('엔트리'), type: 'entry' }, { name: 'file', label: _t('외부 파일'), type: 'file' }],
        ok: _t('보기'), process: x => { if (!x.entry && !x.file) throw new Error(_t('엔트리나 파일을 고르세요')); } });
      if (v) S.viewer({ host: win, eid: v.file ? null : v.entry, file: v.file || null });
    }
    async function importSomething() {
      const v = await S.form({ host: win, title: _t('엔트리로 가져오기'), icon: '✎', fields: [
        { name: 'folder', label: _t('넣을 폴더'), type: 'folder', value: S.lastFolder && W.folder(S.lastFolder) ? S.lastFolder : 'root' },
        { name: 'kind', label: _t('가져올 것'), type: 'select', options: [{ value: 'file', label: _t('외부 파일 (형식은 서버가 정함)') }, { value: 'text', label: _t('텍스트 (.txt)') }, { value: 'markdown', label: _t('마크다운 (.md)') }] },
        { name: 'name', label: _t('이름 (텍스트·마크다운)'), value: '' },
        { name: 'text', label: _t('내용 (텍스트·마크다운)'), type: 'textarea', rows: 6 },
        { name: 'file', label: _t('외부 파일'), type: 'file', import: true, folderField: 'folder' }],
        ok: _t('가져오기'), width: 480,
        process: async x => {
          if (x.kind === 'file') { if (!x.file) throw new Error(_t('파일을 고르세요')); return { id: x.file }; }
          if (!x.name.trim()) throw new Error(_t('이름을 넣으세요'));
          const meta = await W.wsApi('POST', '/entries', { folder: x.folder, type: x.kind, name: x.name.trim(), ext: x.kind === 'markdown' ? 'md' : 'txt', body: x.text });
          await W.refresh(); return { id: meta.id };
        } });
      if (v && v.id && W.entry(v.id)) { W.toast(_t('가져왔습니다: {0}', entryName(W.entry(v.id)))); S.viewer({ host: win, eid: v.id }); }
    }
    draw();
    return win;
  };
})(window);
