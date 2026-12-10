/* wspc-web window manager: windows (move, resize, minimise, maximise, close, focus), four virtual desks and the
 * per-theme desktop chrome (KDE-style panel, vtwm/ctwm root menu + icon manager, CDE front panel, AfterStep wharf,
 * GNOME 2 top and bottom panels, GNOME 3 top bar with the Activities overview). */
(function (root) {
  'use strict';
  const $ = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const THEMES = { kde: 'KDE 3/4 style', twm: 'vtwm / ctwm style', cde: 'CDE / Motif style', afterstep: 'AfterStep style', gnome2: 'GNOME 2 style', gnome3: 'GNOME 3 style' };

  const WM = {
    THEMES, esc, $,
    wins: [], z: 10, desk: 1, theme: 'kde', launchers: [], onChange: null,
    desktop: null, chrome: null,

    init(launchers) {
      this.desktop = document.getElementById('desktop'); this.chrome = document.getElementById('chrome');
      this.launchers = launchers;
      // minimised-window icons (twm, CDE, AfterStep) live on the root window, under every window
      this.icons = $('div', 'icon-layer'); this.desktop.prepend(this.icons);
      addEventListener('resize', () => { this.renderChrome(); this.fitMax(); });
      this.desktop.addEventListener('mousedown', e => { if (e.target === this.desktop) this.desktopClick(e); });
      this.desktop.addEventListener('contextmenu', e => { if (e.target === this.desktop) { e.preventDefault(); this.rootMenu(e.clientX, e.clientY); } });
      document.addEventListener('mousedown', e => { if (this.menuEl && !this.menuEl.contains(e.target)) this.closeMenu(); }, true);
      setInterval(() => this.tick(), 15000);
      // GNOME 3: the top-left hot corner and Escape open / close the Activities overview
      document.addEventListener('pointermove', e => {
        if (this.theme !== 'gnome3' || e.pointerType !== 'mouse') return;
        if (e.clientX <= 1 && e.clientY <= 1) { if (!this.hot) { this.hot = true; this.toggleOverview(); } } else if (e.clientX > 8 || e.clientY > 8) this.hot = false;
      });
      document.addEventListener('keydown', e => { if (e.key === 'Escape' && this.overview) { this.overview = false; this.renderChrome(); } });
      this.setTheme(this.theme);
    },
    setTheme(t) {
      if (!THEMES[t]) t = 'kde';
      this.theme = t; this.overview = false;
      document.body.className = 'theme-' + t;
      // keep windows out from under the new theme's panels
      const a = this.area();
      for (const w of this.wins) {
        const r = w.el.getBoundingClientRect();
        if (!w.max) {
          if (r.right > a.x + a.w) w.el.style.left = Math.max(a.x, a.x + a.w - r.width) + 'px';
          if (r.bottom > a.y + a.h) w.el.style.top = Math.max(a.y, a.y + a.h - r.height) + 'px';
          if (r.top < a.y) w.el.style.top = a.y + 'px'; // GNOME: under the top panel
        }
      }
      this.renderChrome();
      this.fitMax(); // after the chrome, so the icon manager can be measured
    },
    /** usable area for windows (panels excluded) */
    area() {
      const W = innerWidth, H = innerHeight;
      if (this.theme === 'kde') return { x: 0, y: 0, w: W, h: H - 36 };
      if (this.theme === 'cde') return { x: 0, y: 0, w: W, h: H - 70 };
      if (this.theme === 'afterstep') return { x: 0, y: 0, w: W - 62, h: H };
      if (this.theme === 'gnome2') return { x: 0, y: 26, w: W, h: H - 26 - 26 };
      if (this.theme === 'gnome3') return { x: 0, y: 28, w: W, h: H - 28 };
      return { x: 0, y: 0, w: W, h: H };
    },
    /** area a maximised window fills: area() (panels and AfterStep's wharf excluded), and for vtwm/ctwm the part below the
     *  icon manager */
    maxArea() {
      const a = this.area();
      if (this.theme === 'twm') {
        // vtwm / ctwm: the window starts below the icon manager (top right) and keeps the full width; its height follows the
        // icon manager, which grows with the window count. When less than 200 px would be left it takes the full height.
        const m = this.chrome && this.chrome.querySelector('.twm-iconmgr'), off = Math.ceil(m ? m.getBoundingClientRect().bottom : 0) + 6;
        if (m && a.h - (off - a.y) >= 200) { a.h -= off - a.y; a.y = off; }
      }
      return a;
    },
    fitMax() {
      const a = this.maxArea();
      const g = { left: a.x + 'px', top: a.y + 'px', width: a.w + 'px', height: a.h + 'px' };
      for (const w of this.wins) {
        if (!w.max || Object.keys(g).every(k => w.el.style[k] === g[k])) continue; // only when the area moved
        Object.assign(w.el.style, g); if (w.onResize) w.onResize();
      }
    },

    /* ---------- windows ---------- */
    open(o) {
      const a = this.area(), n = this.wins.length;
      const w = Math.min(o.width || 640, a.w - 20), h = Math.min(o.height || 440, a.h - 20);
      const win = { id: 'w' + Math.random().toString(36).slice(2, 8), title: o.title || 'window', icon: o.icon || '▢', desk: this.desk, min: false, max: false, onClose: o.onClose, data: o.data || {} };
      const el = win.el = $('div', 'win');
      el.style.left = Math.max(a.x + 8, Math.min(a.w - w - 8, (o.x != null ? o.x : 40 + (n % 8) * 28))) + 'px';
      el.style.top = Math.max(a.y + 8, Math.min(a.h - h - 8, (o.y != null ? o.y : 30 + (n % 8) * 24))) + 'px';
      el.style.width = w + 'px'; el.style.height = h + 'px';
      const tb = $('div', 'tb'), title = $('span', 'title'), btns = $('span', 'btns');
      title.textContent = win.title;
      btns.append(this.btn('min', '_', () => this.minimize(win)), this.btn('max', '□', () => this.toggleMax(win)), this.btn('x', '×', () => this.close(win)));
      tb.append($('span', 'ico', esc(win.icon)), title, btns);
      const body = win.body = $('div', 'body');
      const grip = $('div', 'grip');
      el.append(tb, body, grip);
      this.desktop.append(el);
      win.titleEl = title;
      this.dragTo(tb, win); this.resizeWith(grip, win);
      tb.addEventListener('dblclick', e => { if ((e.target === tb || e.target === title) && Date.now() - (win.tapMaxAt || 0) > 600) this.toggleMax(win); });
      el.addEventListener('pointerdown', () => this.focus(win), true); // mouse, pen and touch
      this.wins.push(win);
      if (o.content) o.content(body, win);
      this.focus(win); this.changed();
      return win;
    },
    btn(cls, txt, fn) { const b = $('button', cls, txt); b.addEventListener('click', e => { e.stopPropagation(); fn(); }); b.addEventListener('pointerdown', e => e.stopPropagation()); return b; },
    setTitle(win, t) { win.title = t; win.titleEl.textContent = t; this.changed(); },
    focus(win) {
      if (this.focused === win && win.el.style.zIndex == this.z) return;
      for (const w of this.wins) w.el.classList.toggle('focus', w === win);
      win.el.style.zIndex = ++this.z; this.focused = win;
      if (win.desk !== this.desk) this.switchDesk(win.desk);
      this.changed();
    },
    close(win) {
      if (win.onClose && win.onClose() === false) return;
      win.el.remove(); this.wins = this.wins.filter(w => w !== win);
      if (this.focused === win) { this.focused = null; const top = this.visible().sort((a, b) => b.el.style.zIndex - a.el.style.zIndex)[0]; if (top) this.focus(top); }
      this.changed();
    },
    minimize(win) { win.min = true; win.el.classList.add('hidden'); if (this.focused === win) this.focused = null; this.changed(); },
    restore(win) { win.min = false; win.el.classList.remove('hidden'); if (win.desk !== this.desk) this.switchDesk(win.desk); this.focus(win); this.changed(); },
    toggleMax(win) {
      win.max = !win.max; win.el.classList.toggle('max', win.max);
      const st = win.el.style;
      if (win.max) { win.prev = { left: st.left, top: st.top, width: st.width, height: st.height }; this.fitMax(); }
      else { if (win.prev) Object.assign(st, win.prev); if (win.onResize) win.onResize(); }
      this.changed();
    },
    visible() { return this.wins.filter(w => w.desk === this.desk && !w.min); },
    switchDesk(n) {
      this.desk = n;
      for (const w of this.wins) w.el.classList.toggle('off-desk', w.desk !== n);
      this.changed();
    },
    sendToDesk(win, n) { win.desk = n; this.switchDesk(this.desk); },
    /**
     * Pointer events (mouse, pen and touch): the title bar moves a window, the corner grip resizes it. The pointer is
     * captured, so a finger may leave the bar while dragging. A window always keeps 60 px of its title bar inside the usable area (not under a panel).
     * Touch: a double tap on the title bar maximises / restores (dblclick does it for the mouse).
     */
    dragTo(handle, win) {
      handle.addEventListener('pointerdown', e => {
        if ((e.pointerType === 'mouse' && e.button !== 0) || e.target.closest('button')) return;
        if (e.pointerType !== 'mouse') {
          const t = Date.now();
          if (t - (win.lastTap || 0) < 350) { win.lastTap = 0; win.tapMaxAt = t; this.toggleMax(win); e.preventDefault(); return; }
          win.lastTap = t;
        }
        if (win.max) return;
        const r = win.el.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top, id = e.pointerId, A = this.area();
        try { handle.setPointerCapture(id); } catch (err) { /* pointer already gone */ } e.preventDefault();
        const mv = ev => {
          if (ev.pointerId !== id) return;
          const x = Math.max(A.x - r.width + 60, Math.min(A.x + A.w - 60, ev.clientX - dx)), y = Math.max(A.y, Math.min(A.y + A.h - 32, ev.clientY - dy)); // the title bar stays above the theme's panels
          win.el.style.left = x + 'px'; win.el.style.top = y + 'px';
          if (Math.abs(ev.clientX - e.clientX) + Math.abs(ev.clientY - e.clientY) > 8) win.lastTap = 0; // a drag is not a tap
        };
        const up = ev => { if (ev.pointerId !== id) return; handle.removeEventListener('pointermove', mv); handle.removeEventListener('pointerup', up); handle.removeEventListener('pointercancel', up); };
        handle.addEventListener('pointermove', mv); handle.addEventListener('pointerup', up); handle.addEventListener('pointercancel', up);
      });
    },
    resizeWith(grip, win) {
      grip.addEventListener('pointerdown', e => {
        if ((e.pointerType === 'mouse' && e.button !== 0) || win.max) return;
        const r = win.el.getBoundingClientRect(), sx = e.clientX, sy = e.clientY, id = e.pointerId;
        try { grip.setPointerCapture(id); } catch (err) { /* pointer already gone */ } e.preventDefault(); e.stopPropagation();
        const mv = ev => { if (ev.pointerId !== id) return; win.el.style.width = Math.max(220, Math.min(innerWidth - r.left, r.width + ev.clientX - sx)) + 'px'; win.el.style.height = Math.max(120, Math.min(innerHeight - r.top, r.height + ev.clientY - sy)) + 'px'; if (win.onResize) win.onResize(); };
        const up = ev => { if (ev.pointerId !== id) return; grip.removeEventListener('pointermove', mv); grip.removeEventListener('pointerup', up); grip.removeEventListener('pointercancel', up); if (win.onResize) win.onResize(); };
        grip.addEventListener('pointermove', mv); grip.addEventListener('pointerup', up); grip.addEventListener('pointercancel', up);
      });
    },
    changed() { this.renderChrome(); if (this.theme === 'twm') this.fitMax(); if (this.onChange) this.onChange(); }, // twm: the icon manager's height follows the windows

    /* ---------- menus ---------- */
    menu(x, y, items, title) {
      this.closeMenu();
      const m = this.menuEl = $('div', 'menu');
      if (title) m.append($('div', 'head', esc(title)));
      for (const it of items) {
        if (it === '-') { m.append($('div', 'sep')); continue; }
        const d = $('div', '', esc(it.label));
        d.addEventListener('click', () => { this.closeMenu(); it.fn(); });
        m.append(d);
      }
      document.body.append(m);
      const r = m.getBoundingClientRect();
      m.style.left = Math.min(x, innerWidth - r.width - 4) + 'px'; m.style.top = Math.max(0, Math.min(y, innerHeight - r.height - 4)) + 'px';
    },
    closeMenu() { if (this.menuEl) { this.menuEl.remove(); this.menuEl = null; } },
    launchItems() { return this.launchers.map(l => ({ label: `${l.icon}  ${l.label}`, fn: l.fn })); },
    rootMenu(x, y) {
      this.menu(x, y, this.launchItems().concat(['-',
        { label: '⇆  desk ' + (this.desk % 4 + 1) + ' 로 이동', fn: () => this.switchDesk(this.desk % 4 + 1) },
        { label: '✦  테마 바꾸기…', fn: () => this.themeMenu(x, y) },
      ]), this.theme === 'twm' ? 'Root Menu' : 'wspc');
    },
    themeMenu(x, y) { this.menu(x, y, Object.keys(THEMES).map(t => ({ label: (t === this.theme ? '● ' : '○ ') + THEMES[t], fn: () => { this.setTheme(t); if (this.onTheme) this.onTheme(t); } })), 'Theme'); },
    desktopClick(e) {
      if (this.theme === 'twm' && e.button === 0) this.rootMenu(e.clientX, e.clientY); // vtwm / ctwm: the root menu lives on the root window
    },
    tick() { const c = this.chrome.querySelector('.clock'); if (c) c.textContent = this.clockText(); },
    clockText() {
      const d = new Date(), hm = d.toTimeString().slice(0, 5);
      return this.theme === 'gnome3' ? `${'일월화수목금토'[d.getDay()]} ${d.getMonth() + 1}월 ${d.getDate()}일 ${hm}` : this.theme === 'gnome2' ? `${d.getMonth() + 1}월 ${d.getDate()}일 (${'일월화수목금토'[d.getDay()]}) ${hm}` : hm;
    },
    toggleOverview(on) { this.overview = on == null ? !this.overview : on; this.ovQuery = ''; this.renderChrome(); if (this.overview) setTimeout(() => { const i = this.chrome.querySelector('.g3-search'); if (i) i.focus(); }, 0); },
    /** GNOME 2 "show desktop": minimise every window of this desk, or bring back the ones it minimised */
    showDesktop() {
      const open = this.visible();
      if (open.length) { this.shown = open; for (const w of open) this.minimize(w); }
      else if (this.shown) { for (const w of this.shown) if (this.wins.includes(w)) this.restore(w); this.shown = null; }
    },

    /* ---------- theme chrome ---------- */
    renderChrome() {
      if (!this.chrome) return;
      const c = this.chrome; c.innerHTML = ''; this.icons.innerHTML = '';
      const clock = () => { const d = $('div', 'clock'); d.textContent = this.clockText(); return d; };
      const desks = (cls, label) => { const d = $('div', cls); for (let n = 1; n <= 4; n++) { const s = $('span', n === this.desk ? 'on' : '', label(n)); s.onclick = () => this.switchDesk(n); d.append(s); } return d; };
      const winsHere = this.wins.filter(w => w.desk === this.desk);
      if (this.theme === 'kde') {
        const p = $('div', 'kde-panel'), k = $('button', 'kbtn', 'K');
        k.onclick = e => { const r = k.getBoundingClientRect(); this.menu(r.left, r.top - 8 - 30 * (this.launchers.length + 3), this.launchItems().concat(['-', { label: '✦  테마…', fn: () => this.themeMenu(r.left, r.top - 160) }]), 'wspc'); };
        const tasks = $('div', 'tasks');
        for (const w of winsHere) { const t = $('div', 'task' + (w === this.focused && !w.min ? ' on' : '')); t.textContent = `${w.icon} ${w.title}`; t.onclick = () => (w === this.focused && !w.min ? this.minimize(w) : this.restore(w)); tasks.append(t); }
        p.append(k, tasks, desks('pager', n => n), clock());
        c.append(p);
      } else if (this.theme === 'twm') {
        const m = $('div', 'twm-iconmgr');
        const h = $('div', 'h', `<span>Icon Manager</span><span>${this.wins.length}</span>`); m.append(h);
        for (const w of this.wins) { const r = $('div', 'row' + (w.min ? ' min' : '')); r.textContent = `${w.desk}: ${w.title}`; r.onclick = () => (w.min || w !== this.focused ? this.restore(w) : this.minimize(w)); m.append(r); }
        m.append(desks('ws', n => 'ws' + n));
        c.append(m, $('div', 'twm-hint', 'click the root window for the menu'));
      } else if (this.theme === 'cde') {
        const p = $('div', 'cde-panel');
        p.append(clock());
        for (const l of this.launchers.slice(0, 4)) { const cell = $('div', 'cell', `<div class="g">${esc(l.icon)}</div>${esc(l.short || l.label)}`); cell.onclick = l.fn; p.append(cell); }
        p.append(desks('switch', n => ['One', 'Two', 'Three', 'Four'][n - 1]));
        for (const l of this.launchers.slice(4, 8)) { const cell = $('div', 'cell', `<div class="g">${esc(l.icon)}</div>${esc(l.short || l.label)}`); cell.onclick = l.fn; p.append(cell); }
        const more = $('div', 'cell', '<div class="g">☰</div>more'); more.onclick = e => this.rootMenu(e.clientX, e.clientY - 220); p.append(more);
        c.append(p);
        this.iconify(this.icons);
      } else if (this.theme === 'gnome2') {
        // top panel: Applications / Places / System menus, launcher icons, clock; bottom panel: show desktop, window list, workspaces
        const top = $('div', 'g2-panel g2-top'), bot = $('div', 'g2-panel g2-bottom');
        const drop = (label, items, title) => { const b = $('div', 'g2-menu', label); b.onclick = () => { const r = b.getBoundingClientRect(); this.menu(r.left, r.bottom, items(), title); }; return b; };
        const places = this.launchers.filter(l => /explorer|settings/i.test(l.short + l.label));
        top.append($('div', 'g2-foot', '🦶'),
          drop('프로그램', () => this.launchItems(), 'Applications'),
          drop('위치', () => (places.length ? places : this.launchers.slice(0, 1)).map(l => ({ label: `${l.icon}  ${l.label}`, fn: l.fn })), 'Places'),
          drop('시스템', () => [{ label: '✦  테마…', fn: () => this.themeMenu(40, 30) }, { label: '⇆  다음 작업 공간', fn: () => this.switchDesk(this.desk % 4 + 1) }, { label: '▭  바탕 화면 보기', fn: () => this.showDesktop() }], 'System'));
        const quick = $('div', 'g2-quick');
        for (const l of this.launchers.slice(0, 4)) { const q = $('span', '', esc(l.icon)); q.title = l.label; q.onclick = l.fn; quick.append(q); }
        top.append(quick, $('div', 'g2-fill'), clock());
        const sd = $('div', 'g2-showdesk', '▭'); sd.title = '바탕 화면 보기'; sd.onclick = () => this.showDesktop();
        const tasks = $('div', 'g2-tasks');
        for (const w of winsHere) { const t = $('div', 'task' + (w === this.focused && !w.min ? ' on' : '') + (w.min ? ' min' : '')); t.textContent = `${w.icon} ${w.min ? '[' + w.title + ']' : w.title}`; t.onclick = () => (w === this.focused && !w.min ? this.minimize(w) : this.restore(w)); tasks.append(t); }
        bot.append(sd, tasks, desks('g2-ws', () => ''));
        c.append(top, bot);
      } else if (this.theme === 'gnome3') {
        // top bar: Activities, the date and time in the middle, a status menu; Activities (or the hot corner) opens the overview
        const bar = $('div', 'g3-bar'), act = $('div', 'g3-act' + (this.overview ? ' on' : ''), '현재 활동');
        act.onclick = () => this.toggleOverview();
        const focus = $('div', 'g3-app', this.focused && !this.overview ? `${esc(this.focused.icon)} ${esc(this.focused.title)}` : '');
        const st = $('div', 'g3-status', '🔊 🔋 ⏻ ▾');
        st.onclick = () => { const r = st.getBoundingClientRect(); this.menu(r.right - 200, r.bottom + 4, [{ label: '✦  테마…', fn: () => this.themeMenu(r.right - 200, 40) }, { label: '▦  현재 활동', fn: () => this.toggleOverview(true) }], 'wspc'); };
        bar.append(act, focus, clock(), $('div', 'g3-fill'), st);
        c.append(bar);
        if (this.overview) c.append(this.overviewEl(winsHere));
      } else {
        const wh = $('div', 'as-wharf');
        for (const l of this.launchers) { const t = $('div', 'tile', `<div class="g">${esc(l.icon)}</div>${esc(l.short || l.label)}`); t.onclick = l.fn; wh.append(t); }
        wh.append(desks('desks', n => n));
        const bar = $('div', 'as-iconbar');
        for (const w of winsHere.filter(w => w.min)) { const i = $('div', 'ic', `${esc(w.icon)}<br>${esc(w.title)}`); i.onclick = () => this.restore(w); bar.append(i); }
        c.append(wh); this.icons.append(bar);
      }
      if (this.theme === 'twm') this.iconify(this.icons);
    },
    /** GNOME 3 Activities overview: dash (launchers), search, the windows of this desk (minimised ones too), app grid,
     *  workspace column. Picking anything closes it. */
    overviewEl(winsHere) {
      const ov = $('div', 'g3-overview'), q = (this.ovQuery || '').toLowerCase();
      const pick = fn => () => { this.overview = false; fn(); this.renderChrome(); };
      ov.addEventListener('mousedown', e => { if (e.target === ov) { this.overview = false; this.renderChrome(); } });
      const dash = $('div', 'g3-dash');
      for (const l of this.launchers) { const d = $('div', 'g3-dicon', esc(l.icon)); d.title = l.label; d.onclick = pick(l.fn); dash.append(d); }
      const mid = $('div', 'g3-mid'), search = $('input', 'g3-search');
      search.placeholder = '검색하려면 입력하십시오'; search.value = this.ovQuery || '';
      search.oninput = () => { this.ovQuery = search.value; const pos = search.selectionStart; this.renderChrome(); const i = this.chrome.querySelector('.g3-search'); if (i) { i.focus(); i.setSelectionRange(pos, pos); } };
      search.onkeydown = e => { if (e.key === 'Enter') { const first = this.chrome.querySelector('.g3-win, .g3-tile'); if (first) first.click(); } };
      mid.append(search);
      const wins = $('div', 'g3-wins');
      for (const w of winsHere.filter(w => !q || w.title.toLowerCase().includes(q))) {
        const r = w.el.getBoundingClientRect(), card = $('div', 'g3-win' + (w.min ? ' min' : ''));
        card.style.aspectRatio = w.min || !r.width ? '4 / 3' : `${r.width} / ${r.height}`;
        card.innerHTML = `<div class="g3-thumb">${esc(w.icon)}</div><div class="g3-cap">${esc(w.title)}${w.min ? ' (최소화)' : ''}</div>`;
        const x = $('span', 'g3-close', '×'); x.onclick = e => { e.stopPropagation(); this.close(w); }; card.append(x);
        card.onclick = pick(() => this.restore(w)); wins.append(card);
      }
      if (!wins.children.length) wins.append($('div', 'g3-none', q ? '일치하는 창이 없습니다' : '이 작업 공간에 열린 창이 없습니다'));
      const apps = $('div', 'g3-apps');
      for (const l of this.launchers.filter(l => !q || (l.label + ' ' + (l.short || '')).toLowerCase().includes(q))) { const t = $('div', 'g3-tile', `<div class="g">${esc(l.icon)}</div>${esc(l.label)}`); t.onclick = pick(l.fn); apps.append(t); }
      mid.append(wins, apps);
      const ws = $('div', 'g3-wsl');
      for (let n = 1; n <= 4; n++) {
        const k = this.wins.filter(w => w.desk === n && !w.min).length, s = $('div', n === this.desk ? 'on' : '', `${n}<small>${k ? k + '개 창' : ''}</small>`);
        s.onclick = () => { this.switchDesk(n); }; ws.append(s);
      }
      ov.append(dash, mid, ws);
      return ov;
    },
    /** minimised windows as desktop icons (twm, CDE), drawn in the icon layer under the windows */
    iconify(c) {
      let k = 0;
      for (const w of this.wins.filter(w => w.min && w.desk === this.desk)) {
        const i = $('div', 'icon-desk', `<div class="glyph">${esc(w.icon)}</div>${esc(w.title)}`);
        if (this.theme === 'twm') { i.style.left = (12 + (k % 10) * 84) + 'px'; i.style.top = (innerHeight - 90 - Math.floor(k / 10) * 80) + 'px'; }
        else { i.style.left = (innerWidth - 88 - Math.floor(k / 8) * 84) + 'px'; i.style.top = (12 + (k % 8) * 80) + 'px'; } // CDE: a column on the right
        i.onclick = () => this.restore(w); c.append(i); k++;
      }
    },
  };
  root.WM = WM;
})(window);
