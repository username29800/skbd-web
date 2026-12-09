/* wspc-web window manager: windows (move, resize, minimise, maximise, close, focus), four virtual desks and the
 * per-theme desktop chrome (KDE-style panel, vtwm/ctwm root menu + icon manager, CDE front panel, AfterStep wharf). */
(function (root) {
  'use strict';
  const $ = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const THEMES = { kde: 'KDE 3/4 style', twm: 'vtwm / ctwm style', cde: 'CDE / Motif style', afterstep: 'AfterStep style' };

  const WM = {
    THEMES, esc, $,
    wins: [], z: 10, desk: 1, theme: 'kde', launchers: [], onChange: null,
    desktop: null, chrome: null,

    init(launchers) {
      this.desktop = document.getElementById('desktop'); this.chrome = document.getElementById('chrome');
      this.launchers = launchers;
      this.desktop.addEventListener('mousedown', e => { if (e.target === this.desktop) this.desktopClick(e); });
      this.desktop.addEventListener('contextmenu', e => { if (e.target === this.desktop) { e.preventDefault(); this.rootMenu(e.clientX, e.clientY); } });
      document.addEventListener('mousedown', e => { if (this.menuEl && !this.menuEl.contains(e.target)) this.closeMenu(); }, true);
      setInterval(() => this.tick(), 15000);
      this.setTheme(this.theme);
    },
    setTheme(t) {
      if (!THEMES[t]) t = 'kde';
      this.theme = t;
      document.body.className = 'theme-' + t;
      // keep windows out from under the new theme's panels
      const a = this.area();
      for (const w of this.wins) {
        const r = w.el.getBoundingClientRect();
        if (w.max) w.el.style.height = a.h + 'px';
        else {
          if (r.right > a.x + a.w) w.el.style.left = Math.max(a.x, a.x + a.w - r.width) + 'px';
          if (r.bottom > a.y + a.h) w.el.style.top = Math.max(a.y, a.y + a.h - r.height) + 'px';
        }
      }
      this.renderChrome();
    },
    /** usable area for windows (panels excluded) */
    area() {
      const W = innerWidth, H = innerHeight;
      if (this.theme === 'kde') return { x: 0, y: 0, w: W, h: H - 36 };
      if (this.theme === 'cde') return { x: 0, y: 0, w: W, h: H - 70 };
      if (this.theme === 'afterstep') return { x: 0, y: 0, w: W - 62, h: H };
      return { x: 0, y: 0, w: W, h: H };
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
      tb.addEventListener('dblclick', e => { if (e.target === tb || e.target === title) this.toggleMax(win); });
      el.addEventListener('mousedown', () => this.focus(win), true);
      this.wins.push(win);
      if (o.content) o.content(body, win);
      this.focus(win); this.changed();
      return win;
    },
    btn(cls, txt, fn) { const b = $('button', cls, txt); b.addEventListener('click', e => { e.stopPropagation(); fn(); }); b.addEventListener('mousedown', e => e.stopPropagation()); return b; },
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
      if (win.max) { win.prevH = win.el.style.height; win.el.style.height = this.area().h + 'px'; }
      else if (win.prevH) win.el.style.height = win.prevH;
      if (win.onResize) win.onResize();
      this.changed();
    },
    visible() { return this.wins.filter(w => w.desk === this.desk && !w.min); },
    switchDesk(n) {
      this.desk = n;
      for (const w of this.wins) w.el.classList.toggle('off-desk', w.desk !== n);
      this.changed();
    },
    sendToDesk(win, n) { win.desk = n; this.switchDesk(this.desk); },
    dragTo(handle, win) {
      handle.addEventListener('mousedown', e => {
        if (e.button !== 0 || win.max || e.target.tagName === 'BUTTON') return;
        const r = win.el.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
        const mv = ev => { win.el.style.left = Math.max(-r.width + 60, ev.clientX - dx) + 'px'; win.el.style.top = Math.max(0, ev.clientY - dy) + 'px'; };
        const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); };
        addEventListener('mousemove', mv); addEventListener('mouseup', up); e.preventDefault();
      });
    },
    resizeWith(grip, win) {
      grip.addEventListener('mousedown', e => {
        const r = win.el.getBoundingClientRect(), sx = e.clientX, sy = e.clientY;
        const mv = ev => { win.el.style.width = Math.max(220, r.width + ev.clientX - sx) + 'px'; win.el.style.height = Math.max(120, r.height + ev.clientY - sy) + 'px'; if (win.onResize) win.onResize(); };
        const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); if (win.onResize) win.onResize(); };
        addEventListener('mousemove', mv); addEventListener('mouseup', up); e.preventDefault(); e.stopPropagation();
      });
    },
    changed() { this.renderChrome(); if (this.onChange) this.onChange(); },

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
    tick() { const c = this.chrome.querySelector('.clock'); if (c) c.textContent = new Date().toTimeString().slice(0, 5); },

    /* ---------- theme chrome ---------- */
    renderChrome() {
      if (!this.chrome) return;
      const c = this.chrome; c.innerHTML = '';
      const clock = () => { const d = $('div', 'clock'); d.textContent = new Date().toTimeString().slice(0, 5); return d; };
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
        this.iconify(c, 'desk-icons');
      } else {
        const wh = $('div', 'as-wharf');
        for (const l of this.launchers) { const t = $('div', 'tile', `<div class="g">${esc(l.icon)}</div>${esc(l.short || l.label)}`); t.onclick = l.fn; wh.append(t); }
        wh.append(desks('desks', n => n));
        const bar = $('div', 'as-iconbar');
        for (const w of winsHere.filter(w => w.min)) { const i = $('div', 'ic', `${esc(w.icon)}<br>${esc(w.title)}`); i.onclick = () => this.restore(w); bar.append(i); }
        c.append(wh, bar);
      }
      if (this.theme === 'twm') this.iconify(c, 'desk-icons');
    },
    /** minimised windows as desktop icons (twm, CDE) */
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
