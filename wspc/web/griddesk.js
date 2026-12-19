/* wspc-web: the grid desktops — the modern dashboard hub's (the "desktop" area; WM.hooks.deskShow draws one into
 * WM.deskEl) and the flat dashboard's widget desktops (WM.hooks.fdDeskShow, into WM.fdDeskEl): two instances of make().
 *
 * A desktop is a grid (cols × rows cells) holding entries and widgets. Items move and resize by whole cells (a widget
 * keeps its kind's minimum size, shared/desktop.js WIDGETS). Everything a workspace's desktops hold lives in its
 * desktop folder: each desktop's layout is an .skbd entry there (saved through POST …/desktops/<id>), and the entries
 * placed on a desktop are entries of that folder — made there, or moved / copied there when brought in. An entry of
 * the folder that no layout places is put on the desktop in view.
 *
 * Several desktops: the vertical pager on the right, a vertical wheel or swipe over the desktop, Page Up / Page Down,
 * or the list in the settings panel (desk.js). W.grid is that panel's handle on them.
 *
 * The flat dashboard's desktops (cfg.flat): the same grid and widgets, widgets only (no entries: nothing to adopt,
 * create or bring in), kept in desktop/flat/ — the server's ?space=flat / space: 'flat' (shared/desktop.js). W.flatGrid.
 */
(function (root) {
  'use strict';
  const W = root.WSPC, DK = root.SBDesk, { $, esc } = WM;
  const WNAMES = { clock: _t('시계'), memo: _t('메모'), status: _t('워크스페이스 상태'), recent: _t('최근 엔트리'), app: _t('앱 실행'), companion: _t('컴패니언') };
  const WICONS = { clock: '🕒', memo: '📝', status: '📊', recent: '🕘', app: '▶', companion: '✦' };

  /** one set of grid desktops; cfg: { flat: the flat dashboard's (widgets only, desktop/flat/), goDesk() } */
  function make(cfg) {
    const G = {
      ws: null, folder: null, mayCreate: false, list: [], cur: 0, loaded: false, loading: null, triedCreate: false, el: null,
      previews: new Map(), // entry id -> { at: updated, html }
    };
    const curDesk = () => G.list[G.cur] || null;
    const entryOf = id => W.entry(id);
    const placedAnywhere = id => G.list.some(d => d.doc.desktop.items.some(it => it.kind === 'entry' && it.entry === id));
    const isOurEntry = e => e && G.folder && e.folder === G.folder.id && e.desktop !== 'layout';

    /* ---------- loading and saving ---------- */
    /** read the desktops (again with force); mk: make the first one when there is none and this instance may */
    async function load(force, mk) {
      if (G.loading) return G.loading;
      if (G.ws !== W.ws) { Object.assign(G, { ws: W.ws, folder: null, list: [], cur: 0, loaded: false, triedCreate: false }); G.previews.clear(); }
      else if (G.loaded && !force) return;
      G.loading = (async () => {
        try {
          const r = await W.wsApi('GET', cfg.flat ? '/desktops?space=flat' : '/desktops');
          const keep = curDesk() && curDesk().id;
          G.folder = r.folder; G.mayCreate = !!r.mayCreate; G.list = r.desktops || [];
          G.cur = Math.max(0, G.list.findIndex(d => d.id === keep));
          G.loaded = true;
          if (mk && !G.list.length && G.mayCreate && !G.triedCreate) { G.triedCreate = true; await create(null, true); }
          await adoptLoose();
        } finally { G.loading = null; }
      })();
      return G.loading;
    }
    /** entries of the desktop folder that no layout places: onto the desktop in view */
    async function adoptLoose() {
      if (cfg.flat) return; // widgets only
      const d = curDesk();
      if (!d || !d.writable || !W.listing || !G.folder) return;
      let n = 0;
      for (const e of W.listing.entries) if (isOurEntry(e) && !placedAnywhere(e.id) && putItem(d, { id: DK.itemId(), kind: 'entry', entry: e.id })) n++;
      if (n) save(d);
    }
    /** place an item on desktop d (near a cell when given): pushes it, or returns false when the desktop is full */
    function putItem(d, it, near) {
      const ok = DK.place(d.doc.desktop, it, near);
      if (!ok) return false;
      d.doc.desktop.items.push(it);
      return true;
    }
    /** save a layout (debounced; one request at a time; base = the savedAt it was read at) */
    function save(d, now) {
      d.dirty = true;
      clearTimeout(d.saveT);
      d.saveT = setTimeout(() => flush(d), now ? 0 : 450);
    }
    async function flush(d) {
      if (d.inflight) { d.again = true; return; }
      if (!d.dirty) return;
      d.dirty = false; d.inflight = true;
      try {
        const r = await W.wsApi('POST', `/desktops/${d.id}`, { doc: d.doc, base: d.doc.savedAt });
        d.doc.savedAt = r.savedAt;
      } catch (e) {
        if (e.code === 'behind') { W.toast(_t('다른 곳에서 이 바탕 화면이 바뀌어서 다시 불러왔어요')); d.inflight = false; await load(true); draw(); return; }
        W.toast((_t('바탕 화면을 저장하지 못했습니다') + ': ') + e.message, 5000);
      } finally { d.inflight = false; }
      if (d.again) { d.again = false; flush(d); }
    }

    /* ---------- desktops: make, rename, delete, switch ---------- */
    async function create(name, quiet) {
      const a = WM.area(), g = DK.gridFor(a.w - 64, a.h - 40);
      const r = await W.wsApi('POST', '/desktops', Object.assign({ cols: g.cols, rows: g.rows }, name ? { name } : {}, cfg.flat ? { space: 'flat' } : {}));
      G.folder = r.folder; G.list.push(r.desktop); G.cur = G.list.length - 1;
      if (!quiet) { W.refresh(); draw(); }
      return r.desktop;
    }
    async function createAsk() {
      const n = await W.ask(_t('새 바탕 화면'), _t('이름 (비워 두면 자동)'), '');
      if (n == null) return;
      try { await create(n.trim() || null); goDesk(); } catch (e) { W.toast(e.message, 5000); }
    }
    async function rename(d) {
      d = d || curDesk(); if (!d) return;
      const n = await W.ask(_t('바탕 화면 이름 바꾸기'), _t('이름'), d.name);
      if (n == null || !n.trim() || n.trim() === d.name) return;
      try { await flush(d); const r = await W.wsApi('POST', `/desktops/${d.id}`, { name: n.trim(), base: d.doc.savedAt }); d.name = d.doc.desktop.name = r.name; d.doc.savedAt = r.savedAt; W.refresh(); draw(); }
      catch (e) { W.toast(e.message, 5000); }
    }
    async function remove(d) {
      d = d || curDesk(); if (!d) return;
      const placed = d.doc.desktop.items.filter(it => it.kind === 'entry').length;
      const v = await W.form(_t('바탕 화면 삭제'), [{ type: 'note', label: cfg.flat ? _t('"{0}" 바탕 화면을 지워요. 놓여 있던 위젯과 배치가 사라져요.', d.name) : _t('"{0}" 바탕 화면을 지워요. 위젯과 배치는 사라지고, 놓여 있던 엔트리 {1}개는 desktop 폴더에 남아 다른 바탕 화면에 놓여요.', d.name, placed) }], _t('삭제'));
      if (!v) return;
      try {
        clearTimeout(d.saveT);
        await W.wsApi('DELETE', `/entries/${d.id}`);
        G.list = G.list.filter(x => x !== d); G.cur = Math.min(G.cur, Math.max(0, G.list.length - 1));
        await W.refresh(); await adoptLoose(); draw();
      } catch (e) { W.toast(e.message, 5000); }
    }
    /** show desktop i (with a slide up or down) */
    function switchTo(i, dir) {
      if (i < 0 || i >= G.list.length || i === G.cur) return;
      dir = dir || (i > G.cur ? 1 : -1);
      G.cur = i;
      draw(dir);
      if (WM.renderChrome) WM.renderChrome(); // the dash panel names the desktop in view
    }
    /** bring the desktop area forward (from the settings panel) */
    function goDesk() { cfg.goDesk(draw); }

    /* ---------- drawing ---------- */
    function draw(dir) {
      const el = G.el;
      if (!el || el.hidden) return;
      const keepFocus = document.activeElement && el.contains(document.activeElement) && document.activeElement.matches('textarea') ? document.activeElement.dataset.item : null;
      el.innerHTML = '';
      const wrap = $('div', 'gd-wrap'), d = curDesk();
      el.append(wrap);
      if (!G.loaded) { wrap.append($('div', 'gd-msg', esc(_t('바탕 화면을 불러오는 중…')))); return; }
      if (!d) {
        const m = $('div', 'gd-msg', esc(G.mayCreate ? _t('아직 바탕 화면이 없어요.') : _t('바탕 화면이 없고, 이 인스턴스는 새로 만들 수 없어요.')));
        if (G.mayCreate) { const b = $('button', 'gd-btn', '+ ' + esc(_t('바탕 화면 만들기'))); b.type = 'button'; b.onclick = createAsk; m.append($('br'), b); }
        wrap.append(m); return;
      }
      const D = d.doc.desktop, ro = !d.writable;
      const head = $('div', 'gd-head');
      head.append($('span', 'gd-name', esc(d.name)));
      if (ro) head.append($('span', 'gd-ro', esc(_t('읽기 전용'))));
      if (!ro) { const add = $('button', 'gd-btn', '+'); add.type = 'button'; add.title = _t('바탕 화면에 추가'); add.setAttribute('aria-label', add.title); add.onclick = e => addMenu(e.clientX, e.clientY, null); head.append(add); }
      const grid = $('div', 'gd-grid' + (ro ? ' ro' : '') + (dir ? (dir > 0 ? ' in-down' : ' in-up') : ''));
      grid.style.setProperty('--gc', D.cols); grid.style.setProperty('--gr', D.rows);
      grid.setAttribute('role', 'grid'); grid.setAttribute('aria-label', d.name);
      for (const it of D.items) grid.append(itemEl(d, it));
      wrap.append(head, grid);
      // the pager: one dot per desktop, then + (new)
      if (G.list.length > 1 || G.mayCreate) {
        const pg = $('div', 'gd-pager');
        pg.setAttribute('role', 'tablist'); pg.setAttribute('aria-label', _t('바탕 화면'));
        G.list.forEach((x, i) => { const b = $('button', 'gd-dot' + (i === G.cur ? ' on' : '')); b.type = 'button'; b.title = x.name; b.setAttribute('aria-label', x.name); b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', i === G.cur); b.onclick = () => switchTo(i); pg.append(b); });
        if (G.mayCreate) { const b = $('button', 'gd-dot add', '+'); b.type = 'button'; b.title = _t('새 바탕 화면'); b.setAttribute('aria-label', b.title); b.onclick = createAsk; pg.append(b); }
        wrap.append(pg);
      }
      gridEvents(d, grid);
      if (keepFocus) { const t = grid.querySelector(`textarea[data-item="${keepFocus}"]`); if (t) { t.focus(); t.setSelectionRange(t.value.length, t.value.length); } }
    }
    const pos = (el, r) => { el.style.gridColumn = `${r.x + 1} / span ${r.w}`; el.style.gridRow = `${r.y + 1} / span ${r.h}`; };
    function itemEl(d, it) {
      const el = $('div', 'gd-item ' + (it.kind === 'entry' ? 'entry' : 'widget w-' + it.widget));
      el.dataset.id = it.id; pos(el, it);
      if (it.kind === 'entry') {
        const e = entryOf(it.entry);
        if (!e) { el.classList.add('gone'); el.innerHTML = `<div class="gd-ic">∅</div><div class="gd-lb">${esc(_t('보이지 않는 엔트리'))}</div>`; el.title = _t('지워졌거나 이 인스턴스가 읽을 수 없는 엔트리'); }
        else {
          el.title = `${e.name}.${e.ext}`;
          const big = it.w >= 2 && it.h >= 2;
          el.innerHTML = `${big ? '<div class="gd-pv"></div>' : `<div class="gd-ic">${W.iconOf(e.type)}</div>`}<div class="gd-lb"><span>${big ? W.iconOf(e.type) + ' ' : ''}${esc(e.name)}</span></div>`;
          if (big) preview(e, el.querySelector('.gd-pv'));
        }
        el.tabIndex = 0;
        el.setAttribute('role', 'button');
        el.addEventListener('keydown', ev => { if (ev.key === 'Enter') openItem(it); if (ev.key === 'ContextMenu' || (ev.shiftKey && ev.key === 'F10')) { ev.preventDefault(); const r = el.getBoundingClientRect(); itemMenu(d, it, r.left + 10, r.top + 10); } });
      } else widgetBody(d, it, el);
      if (d.writable) el.append($('div', 'gd-grip'));
      return el;
    }
    function preview(e, box) {
      if (e.type === 'image') { box.innerHTML = `<img alt="" loading="lazy" src="${esc(W.rawUrl(e.id, 'v=' + (e.updated || 0)))}">`; return; }
      if (!(e.type === 'text' || e.type === 'markdown' || e.type === 'xml')) { box.innerHTML = `<div class="gd-big">${W.iconOf(e.type)}</div>`; return; }
      const c = G.previews.get(e.id);
      if (c && c.at === e.updated) { box.textContent = c.text; return; }
      box.innerHTML = `<div class="gd-big">${W.iconOf(e.type)}</div>`;
      W.text(`/entries/${e.id}/raw`).then(t => { const text = String(t).slice(0, 800); G.previews.set(e.id, { at: e.updated, text }); if (box.isConnected) box.textContent = text; }).catch(() => {});
    }
    function widgetBody(d, it, el) {
      const o = it.opts || {};
      el.dataset.widget = it.widget;
      if (it.widget === 'clock') { el.innerHTML = '<div class="gd-clock"><b></b><span></span></div>'; tickClock(el); }
      else if (it.widget === 'memo') {
        const ta = $('textarea', 'gd-memo'); ta.value = o.text || ''; ta.placeholder = _t('메모'); ta.maxLength = DK.MEMO_MAX; ta.dataset.item = it.id;
        ta.readOnly = !d.writable; ta.setAttribute('aria-label', _t('메모'));
        ta.oninput = () => { it.opts = Object.assign({}, it.opts, { text: ta.value.slice(0, DK.MEMO_MAX) }); save(d); };
        el.append(ta);
      } else if (it.widget === 'status') {
        const L = W.listing || { entries: [], folders: [], members: {} };
        el.innerHTML = `<div class="gd-wt">${esc(L.name || '')}</div><div class="gd-stats">
          <span><b>${L.entries.length}</b> ${esc(_t('엔트리'))}</span><span><b>${L.folders.length}</b> ${esc(_t('폴더'))}</span>
          <span><b>${Object.keys(L.members || {}).length}</b> ${esc(_t('멤버'))}</span><span><b>${WM.wins.length}</b> ${esc(_t('창'))}</span></div>`;
      } else if (it.widget === 'recent') {
        const L = W.listing ? W.listing.entries.filter(e => e.desktop !== 'layout' && e.type !== 'comment') : [];
        const rows = L.slice().sort((a, b) => (b.updated || 0) - (a.updated || 0)).slice(0, Math.max(3, it.h * 2));
        el.innerHTML = `<div class="gd-wt">${esc(WNAMES.recent)}</div><div class="gd-list">${rows.map(e => `<div class="gd-row" data-e="${esc(e.id)}"><span>${W.iconOf(e.type)}</span><span class="nm">${esc(e.name)}</span></div>`).join('') || `<div class="gd-empty">${esc(_t('아직 엔트리가 없습니다'))}</div>`}</div>`;
        el.querySelector('.gd-list').addEventListener('click', ev => { const r = ev.target.closest('[data-e]'); if (r) W.openEntry(r.dataset.e, {}).catch(err => W.toast(err.message, 5000)); });
      } else if (it.widget === 'app') {
        const l = WM.launchers.find(x => x.key === o.app);
        el.innerHTML = `<div class="gd-ic">${l ? esc(l.icon) : '▶'}</div><div class="gd-lb"><span>${esc(l ? l.label : _t('앱 고르기'))}</span></div>`;
        el.title = l ? l.label : _t('앱 고르기');
        el.tabIndex = 0; el.setAttribute('role', 'button');
        el.addEventListener('keydown', ev => { if (ev.key === 'Enter') openItem(it); });
      } else if (it.widget === 'companion') { // odcs-web (wspc/web/companion.js)
        const box = $('div', 'gd-comp'); el.append(box);
        if (WM.hooks.companionWidget) WM.hooks.companionWidget(box); else box.textContent = WNAMES.companion;
      }
    }
    function tickClock(el) {
      const b = el.querySelector('b'), s = el.querySelector('span'), n = new Date();
      if (b) b.textContent = n.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      if (s) s.textContent = n.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
    }
    setInterval(() => { if (G.el && !G.el.hidden) for (const c of G.el.querySelectorAll('.w-clock')) tickClock(c); }, 15000);

    function openItem(it) {
      if (it.kind === 'entry') { if (entryOf(it.entry)) W.openEntry(it.entry, {}).catch(e => W.toast(e.message, 5000)); return; }
      if (it.widget === 'app') { const l = WM.launchers.find(x => x.key === (it.opts || {}).app); if (l) l.fn(); else pickApp(curDesk(), it); }
    }

    /* ---------- pointer: drag (move), the grip (resize), a press without moving (open), long press / right click (menu) ---------- */
    function cellAt(grid, D, x, y) {
      const r = grid.getBoundingClientRect();
      return { x: Math.max(0, Math.min(D.cols - 1, Math.floor((x - r.left) / (r.width / D.cols)))), y: Math.max(0, Math.min(D.rows - 1, Math.floor((y - r.top) / (r.height / D.rows)))) };
    }
    function gridEvents(d, grid) {
      const D = d.doc.desktop;
      grid.addEventListener('contextmenu', ev => {
        if (ev.target.closest('textarea')) return;
        ev.preventDefault();
        const iel = ev.target.closest('.gd-item'), it = iel && D.items.find(x => x.id === iel.dataset.id);
        if (it) itemMenu(d, it, ev.clientX, ev.clientY); else if (d.writable) addMenu(ev.clientX, ev.clientY, cellAt(grid, D, ev.clientX, ev.clientY));
      });
      grid.addEventListener('pointerdown', ev => {
        if ((ev.pointerType === 'mouse' && ev.button !== 0) || ev.target.closest('textarea, input, select, .gd-list .gd-row, button')) return;
        const iel = ev.target.closest('.gd-item'), it = iel && D.items.find(x => x.id === iel.dataset.id);
        const resize = !!ev.target.closest('.gd-grip');
        const sx = ev.clientX, sy = ev.clientY, id = ev.pointerId, start = it && cellAt(grid, D, sx, sy);
        let moved = false, ghost = null, target = null, longT = null;
        if (ev.pointerType !== 'mouse') longT = setTimeout(() => { longT = null; if (moved) return; done(); if (it) itemMenu(d, it, sx, sy); else if (d.writable) addMenu(sx, sy, cellAt(grid, D, sx, sy)); }, 550);
        if (!it) { // the background: a vertical swipe switches desktops
          const up = e2 => { if (e2.pointerId !== id) return; clearTimeout(longT); grid.removeEventListener('pointerup', up); grid.removeEventListener('pointercancel', up); const dy = e2.clientY - sy; if (ev.pointerType !== 'mouse' && Math.abs(dy) > 60 && Math.abs(dy) > Math.abs(e2.clientX - sx) * 1.5) switchTo(G.cur + (dy < 0 ? 1 : -1)); };
          grid.addEventListener('pointerup', up); grid.addEventListener('pointercancel', up);
          return;
        }
        try { grid.setPointerCapture(id); } catch (err) { /* gone */ }
        const mv = e2 => {
          if (e2.pointerId !== id) return;
          if (!moved && Math.abs(e2.clientX - sx) + Math.abs(e2.clientY - sy) < 7) return;
          if (!moved) { moved = true; clearTimeout(longT); if (!d.writable) return; iel.classList.add('dragging'); ghost = $('div', 'gd-ghost'); grid.append(ghost); document.body.classList.add('gd-dragging'); }
          if (!d.writable) return;
          e2.preventDefault();
          const c = cellAt(grid, D, e2.clientX, e2.clientY);
          const r = resize ? { x: it.x, y: it.y, w: Math.max(1, c.x - it.x + 1), h: Math.max(1, c.y - it.y + 1) }
            : { x: it.x + c.x - start.x, y: it.y + c.y - start.y, w: it.w, h: it.h };
          if (!resize) { r.x = Math.max(0, Math.min(D.cols - r.w, r.x)); r.y = Math.max(0, Math.min(D.rows - r.h, r.y)); }
          const m = DK.minOf(it); r.w = Math.max(m[0], Math.min(D.cols - r.x, r.w)); r.h = Math.max(m[1], Math.min(D.rows - r.y, r.h));
          target = DK.canSet(D, it, r) ? r : null;
          pos(ghost, r); ghost.classList.toggle('bad', !target);
        };
        const done = () => {
          clearTimeout(longT);
          grid.removeEventListener('pointermove', mv); grid.removeEventListener('pointerup', up); grid.removeEventListener('pointercancel', cancel);
          document.body.classList.remove('gd-dragging');
          if (ghost) ghost.remove(); iel.classList.remove('dragging');
        };
        const up = e2 => {
          if (e2.pointerId !== id) return;
          const wasLong = longT === null && ev.pointerType !== 'mouse' && !moved;
          done();
          if (!moved) { if (!resize && !wasLong) openItem(it); return; }
          if (target && (target.x !== it.x || target.y !== it.y || target.w !== it.w || target.h !== it.h)) { Object.assign(it, target); save(d); draw(); }
        };
        const cancel = e2 => { if (e2.pointerId === id) done(); };
        grid.addEventListener('pointermove', mv); grid.addEventListener('pointerup', up); grid.addEventListener('pointercancel', cancel);
      });
    }

    /* ---------- menus ---------- */
    function addMenu(x, y, cell) {
      const d = curDesk(); if (!d || !d.writable) return;
      const items = Object.keys(DK.WIDGETS).map(k => ({ label: `${WICONS[k]}  ${_t('위젯')}: ${WNAMES[k]}`, fn: () => addWidget(d, k, cell) }));
      if (!cfg.flat) items.push('-', // the flat dashboard's desktops hold widgets only
        { label: '📄  ' + _t('새 텍스트 엔트리'), fn: () => newEntry(d, 'text', cell) },
        { label: '📝  ' + _t('새 마크다운 엔트리'), fn: () => newEntry(d, 'markdown', cell) },
        { label: '⤵  ' + _t('기존 엔트리 가져오기') + '…', fn: () => bringIn(d, cell) });
      items.push('-',
        { label: '＋  ' + _t('새 바탕 화면') + '…', fn: createAsk },
        { label: '✎  ' + _t('바탕 화면 이름 바꾸기') + '…', fn: () => rename(d) });
      if (W.can('sys/destructive')) items.push({ label: '🗑  ' + _t('바탕 화면 삭제') + '…', fn: () => remove(d) });
      WM.menu(x, y, items, d.name);
    }
    function itemMenu(d, it, x, y) {
      const items = [];
      if (it.kind === 'entry') {
        const e = entryOf(it.entry);
        if (e) items.push({ label: '↗  ' + _t('열기'), fn: () => openItem(it) });
        if (d.writable) {
          for (const o of G.list) if (o !== d && o.writable) items.push({ label: '⇅  ' + _t('"{0}"(으)로 보내기', o.name), fn: () => sendTo(d, it, o) });
          if (e) items.push({ label: '⤴  ' + _t('바탕 화면에서 꺼내기'), fn: () => takeOut(d, it) });
          else items.push({ label: '✕  ' + _t('바탕 화면에서 치우기'), fn: () => { d.doc.desktop.items = d.doc.desktop.items.filter(x => x !== it); save(d); draw(); } });
        }
      } else {
        if (it.widget === 'app') items.push({ label: '▶  ' + _t('열기'), fn: () => openItem(it) });
        if (d.writable) {
          if (it.widget === 'app') items.push({ label: '⚙  ' + _t('앱 바꾸기') + '…', fn: () => pickApp(d, it) });
          items.push({ label: '✕  ' + _t('위젯 지우기'), fn: () => { d.doc.desktop.items = d.doc.desktop.items.filter(x => x !== it); save(d); draw(); } });
        }
      }
      if (!items.length) return;
      WM.menu(x, y, items, it.kind === 'entry' ? (entryOf(it.entry) || {}).name || _t('엔트리') : WNAMES[it.widget]);
    }
    const full = () => W.toast(_t('바탕 화면에 빈 칸이 모자라요. 다른 것을 줄이거나 치워 주세요'), 5000);
    async function addWidget(d, kind, cell) {
      const it = { id: DK.itemId(), kind: 'widget', widget: kind };
      if (kind === 'app') {
        const l = await chooseApp();
        if (!l) return;
        it.opts = { app: l.key };
      }
      if (!putItem(d, it, cell)) return full();
      save(d); draw();
    }
    async function chooseApp(curKey) {
      const v = await W.form(_t('앱 고르기'), [{ name: 'app', label: _t('앱'), type: 'select', value: curKey || '', options: WM.launchers.map(l => ({ value: l.key, label: `${l.icon} ${l.label}` })) }], _t('고르기'));
      return v && WM.launchers.find(l => l.key === v.app);
    }
    async function pickApp(d, it) {
      if (!d || !d.writable) return;
      const l = await chooseApp((it.opts || {}).app);
      if (!l) return;
      it.opts = Object.assign({}, it.opts, { app: l.key }); save(d); draw();
    }
    async function newEntry(d, type, cell) {
      const name = await W.ask(type === 'markdown' ? _t('새 마크다운 엔트리') : _t('새 텍스트 엔트리'), _t('이름'), '');
      if (!name || !name.trim()) return;
      const probe = { id: DK.itemId(), kind: 'entry', entry: 'x' };
      if (!DK.place({ cols: d.doc.desktop.cols, rows: d.doc.desktop.rows, items: d.doc.desktop.items.slice() }, probe, cell)) return full();
      try {
        const e = await W.wsApi('POST', '/entries', { folder: G.folder.id, type, ext: type === 'markdown' ? 'md' : 'txt', name: name.trim(), body: '' });
        putItem(d, { id: DK.itemId(), kind: 'entry', entry: e.id }, cell);
        save(d, true); await W.refresh(); draw();
        W.openEntry(e.id, {}).catch(() => {});
      } catch (err) { W.toast(err.message, 5000); }
    }
    /** bring an entry of another folder onto the desktop: moved into the desktop folder (its folder is remembered, so
     *  taking it out puts it back), or copied there */
    async function bringIn(d, cell) {
      const L = W.listing ? W.listing.entries.filter(e => e.folder !== (G.folder && G.folder.id) && e.chat !== 'channel' && !e.ccws && e.desktop !== 'layout') : [];
      if (!L.length) return W.toast(_t('가져올 엔트리가 없어요'));
      const v = await W.form(_t('기존 엔트리 가져오기'), [
        { name: 'e', label: _t('엔트리'), type: 'select', options: L.map(e => ({ value: e.id, label: `${W.folderPath(e.folder) || '/'} / ${e.name}.${e.ext}` })) },
        { name: 'how', label: _t('가져오는 방법'), type: 'select', value: 'move', options: [{ value: 'move', label: _t('옮기기 (꺼내면 원래 폴더로 돌아가요)') }, { value: 'fork', label: _t('복사본 놓기 (원본은 그대로)') }] },
      ], _t('가져오기'));
      if (!v) return;
      const src = L.find(e => e.id === v.e);
      if (!src) return;
      if (!DK.place({ cols: d.doc.desktop.cols, rows: d.doc.desktop.rows, items: d.doc.desktop.items.slice() }, { id: 'probe', kind: 'entry', entry: 'x' }, cell)) return full();
      try {
        let it;
        if (v.how === 'fork') { const r = await W.wsApi('POST', '/fork', { kind: 'entry', id: src.id, folder: G.folder.id }); it = { id: DK.itemId(), kind: 'entry', entry: r.id }; }
        else { await W.wsApi('POST', `/entries/${src.id}`, { folder: G.folder.id }); it = { id: DK.itemId(), kind: 'entry', entry: src.id, from: src.folder }; }
        putItem(d, it, cell); save(d, true); await W.refresh(); draw();
      } catch (err) { W.toast(err.message, 5000); }
    }
    function sendTo(d, it, o) {
      const copy = Object.assign({}, it, { id: DK.itemId() });
      if (!putItem(o, copy)) return full();
      d.doc.desktop.items = d.doc.desktop.items.filter(x => x !== it);
      save(d, true); save(o, true); draw();
      W.toast(_t('"{0}"(으)로 보냈어요', o.name));
    }
    /** take an entry off the desktop: back to the folder it came from (else the root folder) */
    async function takeOut(d, it) {
      const back = it.from && W.folder(it.from) ? it.from : 'root';
      try {
        await W.wsApi('POST', `/entries/${it.entry}`, { folder: back });
        d.doc.desktop.items = d.doc.desktop.items.filter(x => x !== it);
        save(d, true); await W.refresh(); draw();
        W.toast(_t('{0}(으)로 옮겼어요', W.folderPath(back) || '/'));
      } catch (err) { W.toast(err.message, 5000); }
    }

    /* ---------- switching by wheel and keys (while the desktop area shows) ---------- */
    let wheelSum = 0, wheelAt = 0, wheelQuiet = 0;
    addEventListener('wheel', ev => {
      if (!G.el || G.el.hidden || !G.el.contains(ev.target) || ev.ctrlKey) return;
      if (ev.target.closest('textarea, .gd-list') && (ev.target.closest('textarea, .gd-list').scrollHeight > ev.target.closest('textarea, .gd-list').clientHeight)) return; // it scrolls itself
      if (Math.abs(ev.deltaY) <= Math.abs(ev.deltaX)) return;
      ev.preventDefault();
      const t = Date.now();
      if (t < wheelQuiet) return;
      if (t - wheelAt > 300) wheelSum = 0;
      wheelAt = t; wheelSum += ev.deltaMode === 1 ? ev.deltaY * 30 : ev.deltaY;
      if (Math.abs(wheelSum) >= 80) { const i = G.cur + (wheelSum > 0 ? 1 : -1); wheelSum = 0; wheelQuiet = t + 450; switchTo(i); }
    }, { passive: false });
    addEventListener('keydown', ev => {
      if (!G.el || G.el.hidden || ev.altKey || ev.ctrlKey || ev.metaKey) return;
      const a = document.activeElement;
      if (a && (a.matches('input, textarea, select, [contenteditable=""], [contenteditable="true"]') || (a.closest('.win') && !a.closest('.grid-desk')))) return;
      if (WM.dashCur && !WM.moHome) return; // a tiled window is in view
      if (ev.key === 'PageDown') { ev.preventDefault(); switchTo(G.cur + 1); }
      else if (ev.key === 'PageUp') { ev.preventDefault(); switchTo(G.cur - 1); }
    });

    /* ---------- showing it ---------- */
    async function show(el) {
      G.el = el;
      const first = G.ws !== W.ws || !G.loaded;
      if (first) draw();
      try { await load(!first, true); } catch (e) { if (!G.loaded) { el.innerHTML = ''; el.append($('div', 'gd-msg', esc((_t('바탕 화면을 불러오지 못했습니다') + ': ') + e.message))); } return; }
      draw();
    }
    W.listeners.push(what => {
      if (what === 'clip' || !G.el || G.el.hidden) return;
      if (G.ws !== W.ws) { show(G.el); return; } // another workspace: its desktops
      if (!G.loaded) return;
      adoptLoose();
      const a = document.activeElement;
      if (a && G.el.contains(a) && a.matches('textarea')) return; // typing in a memo
      draw();
    });
    return {
      state: G, show, load, draw, create, createAsk, rename, remove, switchTo, goDesk,
      name: () => { const d = G.ws === W.ws ? curDesk() : null; return d ? d.name : ''; },
      list: () => (G.ws === W.ws ? G.list : []), current: curDesk,
    };
  }

  /* ---------- the modern dashboard's desktops (with entries) ---------- */
  // goDesk: bring the desktop into view (floating windows stay where they are; tiled ones make way for it)
  const modern = make({ flat: false, goDesk: draw => { if (WM.hub === 'modern') { if (WM.moArea !== 'desk') WM.setArea('desk'); else if (WM.moFloat()) draw(); else { WM.tileShow(null); draw(); } } } });
  WM.hooks.deskShow = modern.show;
  WM.hooks.deskName = modern.name;
  W.grid = modern;
  /* ---------- the flat dashboard's widget desktops (desktop/flat/) ---------- */
  const flat = make({ flat: true, goDesk: () => { if (WM.fdShowDesk) WM.fdShowDesk(); } });
  WM.hooks.fdDeskShow = flat.show;
  WM.hooks.fdDeskName = flat.name;
  W.flatGrid = flat;
})(window);
