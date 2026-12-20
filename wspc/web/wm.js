/* wspc-web window manager: windows (move, resize, minimise, maximise, close, focus), four virtual desks, the
 * per-theme desktop chrome (KDE 3 Kicker panel, Plasma 4 translucent panel, vtwm/ctwm root menu + icon manager, CDE front
 * panel, AfterStep wharf, GNOME 2 top and bottom panels with script widgets, GNOME 3 top bar with the Activities
 * overview) and the alternative hubs: a flat web dashboard (a flat or a skeuomorphic look, a widget desktop), and the
 * modern dashboard (neumorphic surfaces in an sboard colour theme over a wallpaper, translucent, with sliding panels, and
 * two areas: the dashboard and the grid desktop). Each dashboard has two window managers, switched in its settings panel
 * (dashWm / setDashWm): its own tiling (at most two windows) and the web desktop's floating windows. Customisation
 * dialogs, the dashboard home page, the
 * modern dashboard's look and the built-in panel widgets live in desk.js (WM.hooks). */
(function (root) {
  'use strict';
  const $ = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const THEMES = { kde3: _t('{0} style', 'KDE 3'), plasma4: _t('{0} style', 'Plasma 4'), twm: _t('{0} style', 'vtwm / ctwm'), cde: _t('{0} style', 'CDE / Motif'), afterstep: _t('{0} style', 'AfterStep'), gnome2: _t('{0} style', 'GNOME 2'), gnome3: _t('{0} style', 'GNOME 3') };
  const THEME_ALIAS = { kde: 'kde3' }; // the earlier combined KDE 3/4 theme
  const HUBS = { desktop: 'web desktop', dashboard: 'flat dashboard', modern: 'modern dashboard' };
  const HUB_KO = { desktop: _t('웹 데스크톱'), dashboard: _t('플랫 대시보드'), modern: _t('모던 대시보드') };
  /** themes of other hosts, not offered in the theme menu: ccws-web (windows as popups over the map, no desktop chrome) */
  const HOST_THEMES = { ccws: _t('ccws castle') };
  /** customisation defaults per theme (stored with the theme in the instance data "desktop") */
  const PREFS = {
    kde3: { scale: 1, info: 'normal' }, // UI element scale 0.85-1.4; information shown: minimal | normal | rich
    plasma4: { detail: 'compact', pos: 'bottom', opacity: 0.72, accent: '#3daee9', glass: true }, // detail: compact | detailed
    gnome2: { wallpaper: { kind: 'preset', value: 'tango' }, widgets: null }, // widgets: null = the built-in set (desk.js)
    // the modern dashboard hub: an sboard colour preset (shared/ui.js) and mode, the wallpaper (a graphic drawn in the
    // preset's colours, or an image), the opacity of its surfaces, the blur behind them and motion (panel and tile
    // transitions)
    // the flat dashboard hub (its settings app, desk.js hooks.dashSettings): the look — flat (the default) or one of the
    // skeuomorphic themes (DASH_LOOKS; body.dash-skeuo dash-look-<k>); how two tiled windows share the content area
    // (split: auto | row (side by side) | col (one above the other), ratio: the first window's share); the backdrop
    // behind the glass themes (a preset, a colour, or an image: { kind: preset | color | url | entry, value, fit }); pro: the
    // pro mode (fdPro: the command palette, the shortcuts, workspace contexts, recent entries); aero: the glass theme's
    // kind — clear (translucent, Windows 7-like) or opaque (smoky, Vista-like); hide: the now panel and dock shrink to a
    // third of their height (fdBarMin; on by default, always on in pro mode — fdHideOn); hideMove: with the floating window
    // manager, how far (CSS px, 1–100, default 10) a press on the title bar of a window that is not maximised may move from
    // where it went down to where it came up and still hide or bring back the panels (fdTitleTrigger); suit: the suit theme's fabrics —
    // light (a light cloth behind, dark cloth for the UI) or dark (a dark cloth behind, light cloth for the UI);
    // palaceBackdrop: the palace themes' own backdrop (the sky, the view through the windows) — kind 'theme' is their sky
    // wm (both dashboards): the window manager — tile (the hub's own tiling, at most two windows) or float (the web
    // desktop's floating windows); DASH_WMS, dashWm, setDashWm
    // ictui (the flat dashboard only): ICT-UI, Interactive Clickable UI — every app in a text-mode UI in the text-mode
    // version of an sboard colour preset (theme: a preset key of shared/ui.js, mode: dark | light | system), still worked
    // with the mouse; pictures and drawn areas show inline as they are (ictui.js, ictui.css; body.ict-ui). While it is
    // on the look rests (dashLook: flat) and comes back when it is off. The web desktop hub does not support it.
    dashboard: { look: 'flat', split: 'auto', ratio: 0.5, backdrop: { kind: 'preset', value: 'lake', fit: 'cover' }, pro: false, aero: 'clear', hide: true, hideMove: 10, suit: 'light',
      palaceBackdrop: { kind: 'theme', value: '', fit: 'cover' }, wm: 'tile', ictui: { on: false, theme: 'sboard', mode: 'dark' } },
    modern: { theme: 'sboard', mode: 'system', wallpaper: { kind: 'graphic', value: 'aurora', fit: 'cover' }, opacity: 0.6, blur: true, motion: true, companionDash: 'top', companionNow: true, wm: 'tile' },
  };

  /** the flat dashboard's skeuomorphic themes (flat is the plain look), in the spec's order; an earlier single look
   *  'skeuo' opens as metal. fantasy, nebula and palace have a live background (wspc.css #desktop::before / ::after),
   *  fantasy a light that wanders by itself too (DASH_LIGHT, fdLight); suit comes in two fabrics (DASH_SUIT); meal, cafe
   *  and dining lay PNG food (tools/make-food.js, wspc/web/food) on their tables */
  const DASH_LOOKS = {
    metal: _t('금속'), notepad: _t('가죽 표지 노란 노트'), glass: _t('투명한 유리'), frost: _t('반투명한 유리'),
    wood: _t('목제 테이블'), tatami: _t('다다미'), paper: _t('흰 종이'), grass: _t('풀숲'),
    fantasy: _t('판타지 숲'), treehouse: _t('나무 집'), candy: _t('솜사탕·마시멜로'), fresh: _t('산뜻한 방'), cozy: _t('포근한 방'),
    nebula: _t('우주·성운'), garden: _t('저택 정원'), palace: _t('궁전'), palacein: _t('궁전(실내)'), suit: _t('정장'),
    meal: _t('식탁'), cafe: _t('디저트 카페'), dining: _t('파인 다이닝'),
  };
  /** the suit theme's two fabrics (prefs.dashboard.suit) */
  const DASH_SUIT = ['light', 'dark'];
  /** the categories the settings show the looks in (every look, flat included, in exactly one), in order: a name, a
   *  line that says what it is, its looks */
  const DASH_GROUPS = [
    { key: 'noble', tag: _t('고귀한 데스크탑. 품격있는 테마.'), looks: ['dining', 'tatami', 'suit'] },
    { key: 'progressive', tag: _t('남다른 데스크탑. 한 발 앞서나가는 테마.'), looks: ['nebula', 'fantasy'] },
    { key: 'advanced', tag: _t('재미있는 디자인을 원한다면'), looks: ['palace', 'palacein', 'garden'] },
    { key: 'humane', tag: _t('데스크탑 또한 사람 사는 곳.'), looks: ['treehouse', 'meal', 'cafe'] },
    { key: 'pastel', tag: _t('포근한 색깔. 포근한 데스크탑.'), looks: ['candy', 'cozy'] },
    { key: 'office', tag: _t('깔끔. 시야에 들어오는 그 무엇보다도.'), looks: ['flat', 'paper', 'fresh'] },
    { key: 'glass', tag: _t('반짝반짝 작은 별, 추억의 유리 테마'), looks: ['glass', 'frost'] },
    { key: 'legacy', tag: _t('구관이 명관, 스큐어모피즘의 자취'), looks: ['metal', 'notepad', 'wood', 'grass'] },
  ];
  /** the looks lit by a light that follows the pointer (dynamic lighting) */
  const DASH_LIGHT = ['fantasy'];
  const DASH_LOOK_ALIAS = { skeuo: 'metal' };
  /** the glass theme's two kinds (prefs.dashboard.aero) */
  const DASH_AERO = ['clear', 'opaque'];
  /** the dashboards' window managers (prefs.dashboard.wm, prefs.modern.wm): the hub's own tiling, or floating windows */
  const DASH_WMS = ['tile', 'float'];
  /** ICT-UI's light / dark modes (prefs.dashboard.ictui.mode) */
  const ICT_MODES = ['dark', 'light', 'system'];

  const WM = {
    THEMES, HUBS, HUB_KO, PREFS, DASH_LOOKS, DASH_AERO, DASH_LIGHT, DASH_SUIT, DASH_GROUPS, DASH_WMS, ICT_MODES, esc, $,
    wins: [], z: 10, desk: 1, theme: 'kde3', hub: 'desktop', launchers: [], onChange: null,
    desktop: null, chrome: null, prefs: {}, hooks: {}, widgetLive: new Map(), dashCur: null,
    pref(k) { return Object.assign({}, PREFS[this.theme] && JSON.parse(JSON.stringify(PREFS[this.theme])), this.prefs[this.theme]); },
    /** the modern dashboard's settings (defaults + saved) */
    modPref() { return Object.assign({}, JSON.parse(JSON.stringify(PREFS.modern)), this.prefs.modern); },
    /** the flat dashboard's settings (defaults + saved; the look checked: an unknown one is flat) */
    dashPref() {
      const p = Object.assign({}, JSON.parse(JSON.stringify(PREFS.dashboard)), this.prefs.dashboard);
      p.look = DASH_LOOK_ALIAS[p.look] || p.look; if (!DASH_LOOKS[p.look]) p.look = 'flat';
      if (['auto', 'row', 'col'].indexOf(p.split) < 0) p.split = 'auto';
      p.ratio = Math.max(0.15, Math.min(0.85, +p.ratio || 0.5));
      p.pro = p.pro === true;
      p.hide = p.hide !== false;
      p.hideMove = typeof p.hideMove === 'number' && isFinite(p.hideMove) ? Math.round(Math.max(1, Math.min(100, p.hideMove))) : 10;
      if (DASH_AERO.indexOf(p.aero) < 0) p.aero = 'clear';
      if (DASH_SUIT.indexOf(p.suit) < 0) p.suit = 'light';
      if (DASH_WMS.indexOf(p.wm) < 0) p.wm = 'tile';
      const ict = Object.assign({}, PREFS.dashboard.ictui, p.ictui && typeof p.ictui === 'object' ? p.ictui : {});
      p.ictui = { on: ict.on === true, theme: typeof ict.theme === 'string' && ict.theme ? ict.theme : 'sboard', mode: ICT_MODES.indexOf(ict.mode) >= 0 ? ict.mode : 'dark' };
      return p;
    },
    /** ICT-UI (Interactive Clickable UI) is on: the flat dashboard only (the web desktop and the modern hub never) */
    fdIct() { return this.hub === 'dashboard' && this.dashPref().ictui.on; },
    /** the look the flat dashboard shows: its own, or flat while ICT-UI is on (the chosen look is kept for later) */
    dashLook() { return this.fdIct() ? 'flat' : this.dashPref().look; },
    /** change ICT-UI's settings (on, theme, mode), kept with the flat dashboard's */
    setDashIct(patch) { this.setPrefs('dashboard', { ictui: Object.assign({}, this.dashPref().ictui, patch) }); },
    /** the category of a look (DASH_GROUPS; an unknown look: the first) */
    dashGroupOf(look) { return (DASH_GROUPS.find(g => g.looks.indexOf(look) >= 0) || DASH_GROUPS[0]).key; },
    /** the flat dashboard shows a skeuomorphic theme (any look but flat) */
    dashSkeuo() { return this.dashLook() !== 'flat'; },
    /** dynamic lighting (the fantasy forest): body.dash-fx-light, and a light that wanders by itself — every 2.5–6 s
     *  it heads for a new random place in the upper part of the screen (x 40–88 %, y 8–46 %) with a new random strength
     *  (0.75–1.2), eased there; --fx-x / --fx-y (% of the screen) and --fx-a on body, about 25 times a second. wspc.css
     *  draws it with fixed-attached gradients so it falls on the desk and the panels alike. It stops with the theme and
     *  waits while the page is hidden (requestAnimationFrame). */
    fdLight(on) {
      document.body.classList.toggle('dash-fx-light', !!on);
      if (!on || this.fdLightRaf || typeof requestAnimationFrame !== 'function') return;
      const st = document.body.style, rnd = (a, b) => a + Math.random() * (b - a);
      let cur = { x: 68, y: 24, a: 1 }, from = cur, to = cur, t0 = 0, dur = 1, last = 0;
      const step = now => {
        if (!document.body.classList.contains('dash-fx-light')) { this.fdLightRaf = 0; return; }
        this.fdLightRaf = requestAnimationFrame(step);
        if (now - last < 40) return; // a slow light: no need for every frame
        last = now;
        if (!t0 || now - t0 >= dur) { from = cur; to = { x: rnd(40, 88), y: rnd(8, 46), a: rnd(0.75, 1.2) }; t0 = now; dur = rnd(2500, 6000); }
        const k = Math.min(1, (now - t0) / dur), e = k * k * (3 - 2 * k);
        cur = { x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e, a: from.a + (to.a - from.a) * e };
        st.setProperty('--fx-x', cur.x.toFixed(2) + '%'); st.setProperty('--fx-y', cur.y.toFixed(2) + '%'); st.setProperty('--fx-a', cur.a.toFixed(3));
      };
      this.fdLightRaf = requestAnimationFrame(step);
    },
    /** the glass theme's refraction: an SVG filter (#fd-aero-refract — a soft turbulence that bends what is behind the
     *  glass) put in the page once, used by wspc.css through backdrop-filter. Only where that works: Chromium (it has
     *  navigator.userAgentData) and CSS.supports says so; elsewhere false and the glass keeps its blur. */
    fdAeroFx() {
      if (this.fdAeroOk === undefined) {
        let ok = false;
        try { ok = typeof navigator !== 'undefined' && !!navigator.userAgentData && typeof CSS !== 'undefined' && CSS.supports('backdrop-filter', 'url(#fd-aero-refract) blur(4px)'); } catch (_) { ok = false; }
        this.fdAeroOk = ok;
      }
      if (this.fdAeroOk && !document.getElementById('fd-aero-fx')) {
        const box = document.createElement('div');
        box.id = 'fd-aero-fx'; box.setAttribute('aria-hidden', 'true'); box.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden';
        box.innerHTML = '<svg width="0" height="0" focusable="false"><filter id="fd-aero-refract" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">'
          + '<feTurbulence type="fractalNoise" baseFrequency="0.006 0.011" numOctaves="2" seed="7" result="n"/>'
          + '<feDisplacementMap in="SourceGraphic" in2="n" scale="14" xChannelSelector="R" yChannelSelector="G"/></filter></svg>';
        document.body.append(box);
      }
      return this.fdAeroOk;
    },
    /** the flat dashboard is in pro mode (only on the flat dashboard hub) */
    fdPro() { return this.hub === 'dashboard' && this.dashPref().pro; },
    /** turn the flat dashboard's pro mode on or off (off: the windows kept for other workspaces come back, minimised) */
    setDashPro(on) { if (!on) this.fdUnstash(); this.fdPalClose(); this.setPrefs('dashboard', { pro: !!on }); },
    /** the now panel and dock may shrink: the setting, or always in pro mode (only on the flat dashboard hub) */
    fdHideOn() { const p = this.dashPref(); return this.hub === 'dashboard' && (p.pro || p.hide); },
    /** turn the panels' hiding on or off (off: a shrunk panel comes back at once; pro mode keeps it on whatever this is) */
    setDashHide(on) { this.setPrefs('dashboard', { hide: !!on }); },
    /** with the floating window manager, the most a press on a title bar that is not maximised may move (CSS px, from
     *  pointerdown to pointerup) and still be a trigger (prefs.dashboard.hideMove, 1–100, default 10) */
    fdTitleMove() { return this.dashPref().hideMove; },
    setDashHideMove(px) { px = Math.round(+px); if (isFinite(px)) this.setPrefs('dashboard', { hideMove: Math.max(1, Math.min(100, px)) }); },
    /** pick the flat dashboard's look: flat or a key of DASH_LOOKS (kept with the other settings) */
    setDashLook(look) { look = DASH_LOOK_ALIAS[look] || look; this.setPrefs('dashboard', { look: DASH_LOOKS[look] ? look : 'flat' }); },
    /** the hubs that show one window at a time in a content area (the flat and the modern dashboard) */
    dashLike() { return this.hub === 'dashboard' || this.hub === 'modern'; },
    /** the modern hub's two areas (the dash panel moves between them; not kept: the hub opens on the dashboard):
     *  dash — the workspace's dashboard (the home page), the windows over it;
     *  desk — the grid desktop (griddesk.js, hooks.deskShow), the windows over it.
     *  The windows follow the hub's window manager (dashWm) in either area. */
    MO_AREAS: ['dash', 'desk'],
    moArea: 'dash',
    /** the window manager of the dashboard hub shown: 'tile' — the hub's own tiling (the flat dashboard's two-window
     *  split, dashPair; the modern dashboard's binary tree, tiles), at most two windows on screen — or 'float' — the web
     *  desktop's floating windows (title bars back; moved, resized, maximised and minimised as there). Kept per hub in
     *  prefs.dashboard.wm / prefs.modern.wm, switched in the hub's settings panel (setDashWm); other hubs: 'tile'. */
    dashWm() {
      const p = this.hub === 'modern' ? this.prefs.modern : this.hub === 'dashboard' ? this.prefs.dashboard : null;
      return p && p.wm === 'float' ? 'float' : 'tile';
    },
    /** the modern dashboard floats its windows (body.mo-float) */
    moFloat() { return this.hub === 'modern' && this.dashWm() === 'float'; },
    /** the flat dashboard floats its windows (body.fd-float) */
    fdFloat() { return this.hub === 'dashboard' && this.dashWm() === 'float'; },
    /** either dashboard floats its windows */
    dashFloat() { return this.moFloat() || this.fdFloat(); },
    /** switch the dashboard's window manager ('tile' | 'float'; kept with the hub's settings). To floating: the tiling
     *  lets go of the windows (the flat dashboard's pair and the modern tree are kept for the way back), every window
     *  comes inside the area and the selected one stays in front. To tiling: the window in front is tiled (none: the
     *  area's page). */
    setDashWm(wm) {
      const key = this.hub === 'modern' ? 'modern' : this.hub === 'dashboard' ? 'dashboard' : null;
      if (!key) return;
      wm = wm === 'float' ? 'float' : 'tile';
      if (this.dashWm() === wm) return;
      const live = w => !!w && !w.min && this.wins.includes(w);
      const cur = live(this.dashCur) && !(key === 'modern' && this.moHome) ? this.dashCur : live(this.focused) ? this.focused : null;
      this.prefs[key] = Object.assign({}, this.prefs[key], { wm });
      if (wm === 'float') {
        for (const w of this.wins) { w.el.classList.remove('tile', 'sel', 'mo-frame', 'dash-on', 'dash-sel', 'dash-frame'); w.tileKey = null; w.dashKey = null; }
        this.moClampWins();
        const top = cur || this.visible().sort((x, y) => y.el.style.zIndex - x.el.style.zIndex)[0] || null;
        this.dashCur = null; this.focused = null;
        if (key === 'dashboard') this.dashShow(top); // the flat dashboard: the page under the windows, the one in front selected
        if (top) this.focus(top);
      } else {
        for (const w of this.wins) if (w.max) { w.max = false; w.el.classList.remove('max'); if (w.prev) Object.assign(w.el.style, w.prev); }
        this.focused = null; this.dashCur = null;
        if (cur) this.focus(cur); else this.dashShow(null);
      }
      this.setPrefs(key, { wm });
      for (const w of this.wins) if (w.onResize) setTimeout(() => w.onResize(), 0);
    },
    /** merge customisation for a theme, persist (onPrefs), re-apply */
    setPrefs(theme, patch) {
      this.prefs[theme] = Object.assign({}, this.prefs[theme], patch);
      if (this.onPrefs) this.onPrefs(this.prefs);
      this.applyPrefs(); this.renderChrome(); this.fitMax();
    },
    applyPrefs() {
      const b = document.body.style, p = this.pref();
      b.setProperty('--k3', this.theme === 'kde3' ? p.scale : 1);
      if (this.theme === 'plasma4') { b.setProperty('--p4-op', p.opacity); b.setProperty('--p4-acc', p.accent); }
      document.body.classList.toggle('p4-top', this.theme === 'plasma4' && p.pos === 'top');
      document.body.classList.toggle('p4-noglass', this.theme === 'plasma4' && !p.glass);
      const look = this.hub === 'dashboard' ? this.dashLook() : 'flat';
      document.body.classList.toggle('dash-skeuo', look !== 'flat');
      document.body.classList.toggle('ict-ui', this.fdIct());
      if (this.hooks.ictApply) this.hooks.ictApply(this.fdIct()); // ictui.js: the text-mode palette on body, or none
      for (const k of Object.keys(DASH_LOOKS)) document.body.classList.toggle('dash-look-' + k, look === k);
      document.body.classList.toggle('dash-pro', this.fdPro());
      document.body.classList.toggle('fd-float', this.fdFloat());
      this.fdLight(DASH_LIGHT.indexOf(look) >= 0);
      const aero = look === 'glass' ? this.dashPref().aero : null;
      document.body.classList.toggle('dash-aero-opaque', aero === 'opaque');
      document.body.classList.toggle('dash-suit-dark', look === 'suit' && this.dashPref().suit === 'dark');
      document.body.classList.toggle('aero-refract', !!aero && this.fdAeroFx());
      // hiding off (and not in pro mode): a shrunk panel comes back; the chrome is drawn again right after (setPrefs)
      if (this.hub === 'dashboard' && this.fdMin && (this.fdMin.now || this.fdMin.dock) && !this.fdHideOn()) {
        this.fdMin = { now: false, dock: false };
        document.body.classList.remove('fd-now-min', 'fd-dock-min');
      }
      if (this.hooks.applied) this.hooks.applied(this.dashLike() ? this.hub : this.theme, p);
    },

    init(launchers) {
      this.desktop = document.getElementById('desktop'); this.chrome = document.getElementById('chrome');
      this.launchers = launchers;
      // minimised-window icons (twm, CDE, AfterStep) live on the root window, under every window
      this.icons = $('div', 'icon-layer'); this.desktop.prepend(this.icons);
      // the apps' ribbons get their group strips (rbBuild) whenever the windows' content changes
      if (typeof MutationObserver === 'function') {
        let queued = false;
        new MutationObserver(() => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; this.rbScan(); }); })
          .observe(this.desktop, { childList: true, subtree: true });
      }
      addEventListener('resize', () => { this.renderChrome(); this.fitMax(); });
      this.desktop.addEventListener('mousedown', e => { if (e.target === this.desktop) this.desktopClick(e); });
      this.desktop.addEventListener('contextmenu', e => { if (e.target === this.desktop) { e.preventDefault(); this.rootMenu(e.clientX, e.clientY); } });
      document.addEventListener('mousedown', e => { if (this.menuEl && !this.menuEl.contains(e.target)) this.closeMenu(); }, true);
      setInterval(() => this.tick(), 15000);
      // GNOME 3: the top-left hot corner and Escape open / close the Activities overview
      document.addEventListener('pointermove', e => {
        if (this.theme !== 'gnome3' || this.hub !== 'desktop' || e.pointerType !== 'mouse') return;
        if (e.clientX <= 1 && e.clientY <= 1) { if (!this.hot) { this.hot = true; this.toggleOverview(); } } else if (e.clientX > 8 || e.clientY > 8) this.hot = false;
      });
      document.addEventListener('keydown', e => { if (e.key === 'Escape' && this.overview) { this.overview = false; this.renderChrome(); } if (e.key === 'Escape' && this.moPanel) this.moClose(); if (e.key === 'Escape' && this.fdPanel && this.hub === 'dashboard') this.fdClose(); });
      document.addEventListener('keydown', e => this.fdKey(e), true); // the flat dashboard's pro shortcuts (fdPro only)
      this.setTheme(this.theme);
    },
    setTheme(t) {
      t = THEME_ALIAS[t] || t;
      if (!THEMES[t] && !HOST_THEMES[t]) t = 'kde3';
      this.theme = t; this.overview = false;
      if (this.dashLike()) { this.applyPrefs(); this.renderChrome(); return; } // a dashboard keeps its own look; the theme waits
      document.body.className = 'theme-' + t;
      this.applyPrefs();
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
    /** switch between the web desktop and the dashboard hubs (same windows, apps and launchers) */
    setHub(h, quiet) {
      if (!HUBS[h]) h = 'desktop';
      if (this.hub === 'modern' && h !== 'modern') this.tileOff();
      if (this.hub === 'dashboard' && h !== 'dashboard') { this.fdUnstash(); this.fdPalClose(); for (const w of this.wins.filter(x => x.dashOnly)) this.close(w); for (const w of this.wins) w.el.classList.remove('dash-on', 'dash-sel', 'dash-frame'); }
      this.hub = h; this.closeMenu(); this.moPanel = null; clearTimeout(this.fdTimer); this.fdPanel = null; this.fdShut = false; this.fdMin = { now: false, dock: false }; this.moHid = { now: false, dock: false };
      if (this.dashLike()) {
        document.body.className = h === 'modern' ? 'hub-modern' : 'hub-dash';
        if (this.dashFloat()) this.moClampWins(); // floating windows: inside the area between the now panel and the dock
        this.dashShow(this.focused && !this.focused.min ? this.focused : null);
      }
      else { document.body.className = 'theme-' + this.theme; for (const w of this.wins) w.el.classList.remove('dash-on', 'dash-sel', 'dash-frame'); }
      this.applyPrefs(); this.changed(); this.fitMax();
      for (const w of this.wins) if (w.onResize) w.onResize();
      if (this.onHub && !quiet) this.onHub(h);
    },
    /** dashboard: show one window in the content area, or the home page (null); the modern hub tiles instead */
    dashShow(win) {
      if (this.dashFloat()) { // windows float: nothing to lay out; the area's page (home, desktop) stays under them
        if (win) { win.min = false; win.el.classList.remove('hidden'); }
        if (this.hub === 'modern') { this.dashCur = null; return; }
        if (win) this.dashCur = win; // the flat dashboard's selected window is the one in front (the now panel's)
        else if (this.fdMin) this.fdBarAll(false);
        this.dashLayout(); this.fdHomes(true);
        return;
      }
      if (this.hub === 'modern') return this.tileShow(win);
      this.dashCur = win || null;
      if (!win) this.focused = null; // so picking the same window again shows it
      if (win) { win.min = false; win.el.classList.remove('hidden'); this.dashPut(win); }
      if (!win && this.hub === 'dashboard' && this.fdMin) this.fdBarAll(false); // the home page: the now panel and dock open at once
      this.dashLayout();
      this.fdHomes(true);
    },

    /* ---------- flat dashboard: a tiling window manager for at most two windows ----------
     * dashPair holds the windows on screen (one, or two in order: the first takes the left or the top part). Showing a
     * window that is not there takes a free place, or the place of the one that is not selected (it stays open: the side
     * navigation brings it back). Closing or minimising a shown window gives the whole area to the other one, which
     * becomes the selected one. The split follows prefs.dashboard: split auto (side by side when the area is wider than
     * tall, else one above the other; always stacked at 640 px and below), row or col, and ratio (15-85 %, the handle
     * between the two). Windows are placed through CSS variables (--dx --dy --dw --dh) and keep their own geometry for
     * the web desktop. The home page shows when no window is selected (the pair is kept for later). */
    dashPair: [], DASH_MAX: 2, DASH_GAP: 8,
    /** put a window in the pair (the selected one keeps its place) */
    dashPut(win) {
      this.dashPair = this.dashPair.filter(w => this.wins.includes(w) && !w.min);
      if (this.dashPair.includes(win)) return;
      if (this.dashPair.length < this.DASH_MAX) { this.dashPair.push(win); return; }
      const keep = this.focused && this.dashPair.includes(this.focused) && this.focused !== win ? this.focused : null;
      const out = this.dashPair.filter(w => w !== keep).sort((a, b) => (a.used || 0) - (b.used || 0))[0];
      this.dashPair[this.dashPair.indexOf(out)] = win;
    },
    /** a window was closed or minimised: the other shown window takes the area and the selection (none left: the home
     *  page); returns whether the window was shown */
    dashDrop(win) {
      const had = this.dashPair.includes(win);
      this.dashPair = this.dashPair.filter(w => w !== win && this.wins.includes(w) && !w.min);
      if (this.dashCur && !this.dashPair.includes(this.dashCur)) this.dashCur = this.dashPair[0] || null;
      return had;
    },
    /** the split's direction now: row (side by side) or col (one above the other) */
    dashDir() {
      const p = this.dashPref(), a = this.area();
      if (innerWidth <= 640) return 'col';
      if (p.split === 'row' || p.split === 'col') return p.split;
      return a.w >= a.h ? 'row' : 'col';
    },
    /** the rectangles of the shown windows, in dashPair's order */
    dashRects() {
      const a = this.area(), n = this.dashPair.length, G = this.DASH_GAP;
      if (n < 2) return n ? [a] : [];
      const r = this.dashPref().ratio;
      if (this.dashDir() === 'row') { const w1 = Math.round((a.w - G) * r); return [{ x: a.x, y: a.y, w: w1, h: a.h }, { x: a.x + w1 + G, y: a.y, w: a.w - w1 - G, h: a.h }]; }
      const h1 = Math.round((a.h - G) * r); return [{ x: a.x, y: a.y, w: a.w, h: h1 }, { x: a.x, y: a.y + h1 + G, w: a.w, h: a.h - h1 - G }];
    },
    /** place the shown windows (none while the home page is up); a window whose place changed is told (onResize) */
    dashLayout() {
      this.dashPair = this.dashPair.filter(w => this.wins.includes(w) && !w.min);
      if (this.fdFloat()) { // floating windows keep their own place (the pair is kept for the way back to tiling)
        for (const w of this.wins) { w.el.classList.remove('dash-on', 'dash-sel', 'dash-frame'); w.dashRect = null; w.dashKey = null; }
        return;
      }
      const home = !this.dashCur, rects = home ? [] : this.dashRects(), two = rects.length === 2;
      for (const w of this.wins) {
        const i = home ? -1 : this.dashPair.indexOf(w), r = i >= 0 ? rects[i] : null;
        w.el.classList.toggle('dash-on', !!r);
        w.el.classList.toggle('dash-sel', !!r && two && w === this.dashCur);
        w.el.classList.toggle('dash-frame', !!r && two && w !== this.dashCur && !!(w.body && w.body.querySelector && w.body.querySelector('iframe')));
        w.dashRect = r;
        if (!r) { w.dashKey = null; continue; }
        const s = w.el.style, key = `${r.x},${r.y},${r.w},${r.h}`;
        s.setProperty('--dx', r.x + 'px'); s.setProperty('--dy', r.y + 'px'); s.setProperty('--dw', r.w + 'px'); s.setProperty('--dh', r.h + 'px');
        if (w.dashKey !== key) { w.dashKey = key; if (w.onResize) setTimeout(() => w.onResize(), 0); }
      }
    },
    /** the handle between two shown windows: dragging it changes the split (15-85 %, kept in prefs.dashboard.ratio) */
    dashSplitter(c) {
      if (!this.dashCur || this.dashPair.length !== 2 || this.fdFloat()) return;
      const a = this.area(), G = this.DASH_GAP, row = this.dashDir() === 'row', first = this.dashRects()[0];
      const h = $('div', 'dash-split ' + (row ? 'row' : 'col'));
      const place = f => Object.assign(h.style, row ? { left: (f.x + f.w) + 'px', top: a.y + 'px', width: G + 'px', height: a.h + 'px' } : { left: a.x + 'px', top: (f.y + f.h) + 'px', width: a.w + 'px', height: G + 'px' });
      place(first);
      h.title = _t('끌어서 나누는 비율 바꾸기'); h.setAttribute('role', 'separator'); h.setAttribute('aria-orientation', row ? 'vertical' : 'horizontal');
      h.addEventListener('pointerdown', e => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        e.preventDefault(); try { h.setPointerCapture(e.pointerId); } catch (err) { /* gone */ }
        document.body.classList.add('dash-dragging');
        let ratio = this.dashPref().ratio;
        const mv = ev => {
          ratio = Math.max(0.15, Math.min(0.85, row ? (ev.clientX - a.x - G / 2) / (a.w - G) : (ev.clientY - a.y - G / 2) / (a.h - G)));
          this.prefs.dashboard = Object.assign({}, this.prefs.dashboard, { ratio }); // live; saved on release
          this.dashLayout(); place(this.dashRects()[0]);
        };
        const up = () => { h.removeEventListener('pointermove', mv); h.removeEventListener('pointerup', up); h.removeEventListener('pointercancel', up); document.body.classList.remove('dash-dragging'); this.setPrefs('dashboard', { ratio }); };
        h.addEventListener('pointermove', mv); h.addEventListener('pointerup', up); h.addEventListener('pointercancel', up);
      });
      c.append(h);
    },
    /** usable area for windows (panels excluded) */
    area() {
      const W = innerWidth, H = innerHeight;
      if (this.hub === 'dashboard') { const t = this.fdBarH('now'), b = this.fdBarH('dock'); return { x: 0, y: t, w: W, h: H - t - b }; } // between the now panel and the dock (shrunk or not)
      if (this.hub === 'modern') { const b = this.moBands(); return { x: 0, y: b.top, w: W, h: H - b.top - b.bottom }; } // between the now panel and the dock
      if (this.theme === 'kde3') { const ph = Math.round(38 * this.pref().scale); return { x: 0, y: 0, w: W, h: H - ph }; }
      if (this.theme === 'plasma4') return this.pref().pos === 'top' ? { x: 0, y: 40, w: W, h: H - 40 } : { x: 0, y: 0, w: W, h: H - 40 };
      if (this.theme === 'cde') return { x: 0, y: 0, w: W, h: H - 70 };
      if (this.theme === 'afterstep') return { x: 0, y: 0, w: W - 62, h: H };
      if (this.theme === 'gnome2') return { x: 0, y: 26, w: W, h: H - 26 - 26 };
      if (this.theme === 'gnome3') return { x: 0, y: 28, w: W, h: H - 28 };
      if (this.theme === 'ccws') return { x: 0, y: 0, w: W, h: H - 74 }; // the pocket bar
      return { x: 0, y: 0, w: W, h: H };
    },
    /** area a maximised window fills: vtwm/ctwm also keep the icon manager (top right) uncovered; AfterStep's wharf is
     *  already outside area(). On a screen too narrow to spare the column the window takes the full width. */
    maxArea() {
      const a = this.area();
      if (this.theme === 'twm') { const m = this.chrome && this.chrome.querySelector('.twm-iconmgr'), off = (m ? m.offsetWidth : 194) + 12; if (a.w - off >= 320) a.w -= off; }
      return a;
    },
    fitMax() {
      if (this.dashLike() && !this.dashFloat()) return; // a dashboard lays its one window out with CSS (floating mode: as here)
      const a = this.maxArea();
      for (const w of this.wins) if (w.max) { Object.assign(w.el.style, { left: a.x + 'px', top: a.y + 'px', width: a.w + 'px', height: a.h + 'px' }); if (w.onResize) w.onResize(); }
    },

    /* ---------- windows ---------- */
    open(o) {
      const a = this.area(), n = this.wins.length;
      const w = Math.min(o.width || 640, a.w - 20), h = Math.min(o.height || 440, a.h - 20);
      const win = { id: 'w' + Math.random().toString(36).slice(2, 8), title: o.title || 'window', icon: o.icon || '▢', desk: this.desk, min: false, max: false, onClose: o.onClose, data: o.data || {} };
      if (o.dashOnly) win.dashOnly = true; // the flat dashboard's own window (its settings app): closed when the hub changes
      if (o.noRibbon) win.noRibbon = true; // the window has no ribbon at all, not even a framed page's (see hasRibbon)
      const el = win.el = $('div', 'win');
      this.ribbonWatch();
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

    /* ---------- the ribbon: an app's menu or tool bar, hidden or shown per window (the modern dock's window icons) ----------
     * An app marks its menu / tool bar with the class ribbon (more than one is fine: an editor's panes add theirs).
     * setRibbon hides or shows every ribbon of the window (class no-ribbon on it, see wspc.css), tells the app
     * (win.onRibbon(show), if it set one) and posts { wspc: 'ribbon', show } to the window's frames of this origin.
     * A framed page of this server asks for the state with { wspc: 'ribbon?' } (the sboard pad does: its ribbon is its
     * menu panel), which also counts as a ribbon of that window. The state lasts as long as the window.
     * A window opened with { noRibbon: true } (the original sboard pad app) opts out: it has no ribbon, its frames'
     * asks go unanswered and nothing is posted to them, so a framed pad there runs exactly as in a tab of its own. */
    hasRibbon(win) { return !!(win && !win.noRibbon && win.body && (win.onRibbon || win.ribbonFrame || win.body.querySelector('.ribbon'))); },
    setRibbon(win, show) {
      if (!win || win.noRibbon) return;
      show = show === undefined ? !!win.ribbonOff : !!show;
      win.ribbonOff = !show;
      if (win.el) win.el.classList.toggle('no-ribbon', !show);
      if (!show && this.rbCur && win.el && win.el.contains(this.rbCur.bar)) this.rbClose();
      if (win.onRibbon) { try { win.onRibbon(show); } catch (e) { /* the app's own trouble */ } }
      this.ribbonPost(win);
      if (win.onResize) setTimeout(() => win.onResize(), 0); // the body's content area changed
    },
    ribbonFrames(win) { return win && win.body && win.body.querySelectorAll ? Array.from(win.body.querySelectorAll('iframe')) : []; },
    ribbonPost(win, to) {
      if (!win || win.noRibbon) return;
      const targets = to ? [to] : this.ribbonFrames(win).map(f => f.contentWindow);
      for (const t of targets) { try { if (t) t.postMessage({ wspc: 'ribbon', show: !win.ribbonOff }, location.origin); } catch (e) { /* gone */ } }
    },
    /* ---------- the ribbon as dropdown menus (modern dashboard hub only; wspc.css shows the strip there) ----------
     * An app declares its groups on the ribbon's own children: data-rg="group name" on a button puts it in that group
     * (data-rl: the item's label in the menu, else the button's text, with its title for an icon-only button). Children
     * with no data-rg (an address field, a slider, a list) stay in the bar as they are. rbBuild puts a strip of group
     * buttons (.rb-strip > .rb-g, "name ▾") first in the bar; on the modern hub the grouped buttons are hidden and the
     * strip shows (other hubs keep the bar as it was). A group opens as a menu (.rb-menu) laid over the page in the
     * document's body, so no window edge clips it; its items stand in for the app's own buttons, read anew each time
     * it opens (text, on, disabled, hidden), and a pick clicks the app's button (its handler sees the group button's
     * place as its own, for the menus that apps open under their button). Mouse, touch and keys: a click opens or
     * closes; ↓ / Enter / Space open with the first item focused; ↑ ↓ Home End move, ← → go to the next group, Escape
     * and Tab close; a press outside, a scroll, a resize or leaving the page closes. The window's ribbon toggle (the
     * dock) hides the strip with the rest. */
    rbItems(bar, g) { return Array.from(bar.children).filter(c => c.dataset && c.dataset.rg && (g == null || c.dataset.rg === g)); },
    rbGroups(bar) { const out = []; for (const c of this.rbItems(bar)) if (!out.includes(c.dataset.rg)) out.push(c.dataset.rg); return out; },
    rbScan(root) {
      root = root || this.desktop || document.body;
      for (const bar of Array.from(root.querySelectorAll('.ribbon'))) this.rbBuild(bar);
    },
    rbBuild(bar) {
      const groups = this.rbGroups(bar), key = groups.join('\u0001');
      let strip = Array.from(bar.children).find(c => c.classList.contains('rb-strip'));
      if (strip && strip.dataset.key === key) return strip;
      if (strip) strip.remove();
      if (!groups.length) return null;
      if (this.rbCur && this.rbCur.bar === bar) this.rbClose();
      strip = $('span', 'rb-strip'); strip.dataset.key = key; strip.setAttribute('role', 'menubar');
      for (const g of groups) {
        const b = $('button', 'rb-g', esc(g) + ' <span class="rb-car">▾</span>'); b.type = 'button'; b.dataset.g = g;
        b.setAttribute('aria-haspopup', 'menu'); b.setAttribute('aria-expanded', 'false');
        b.addEventListener('click', e => { if (this.rbCur && this.rbCur.btn === b) this.rbClose(); else this.rbOpen(b, bar, e.detail === 0); });
        b.addEventListener('keydown', e => {
          if (e.key === 'ArrowDown') { e.preventDefault(); this.rbOpen(b, bar, true); }
          else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); const n = this.rbNext(b, e.key === 'ArrowRight' ? 1 : -1); if (n) n.focus(); }
        });
        b.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse' && this.rbCur && this.rbCur.bar === bar && this.rbCur.btn !== b) this.rbOpen(b, bar, false); });
        strip.append(b);
      }
      bar.insertBefore(strip, bar.firstChild);
      return strip;
    },
    rbNext(b, d) { const all = Array.from(b.parentNode.children); return all[(all.indexOf(b) + d + all.length) % all.length]; },
    rbLabel(o) {
      if (o.dataset.rl) return o.dataset.rl;
      const t = (o.textContent || '').trim(), title = o.title || o.getAttribute('aria-label') || '';
      return t.replace(/\s*▾$/, '') + (title && !/[A-Za-z가-힣]{2}/.test(t) ? ' ' + title : '') || title;
    },
    rbOpen(btn, bar, focusFirst) {
      this.rbClose(); this.rbWatch();
      const g = btn.dataset.g, m = $('div', 'rb-menu');
      m.setAttribute('role', 'menu'); m.setAttribute('aria-label', g);
      for (const o of this.rbItems(bar, g)) {
        if (o.hidden || o.style.display === 'none') continue;
        const on = o.classList.contains('on'), it = $('button', 'rb-mi' + (on ? ' on' : ''), `<span class="rb-ck">${on ? '✓' : ''}</span><span class="rb-l">${esc(this.rbLabel(o))}</span>`);
        it.type = 'button'; it.tabIndex = -1; it.setAttribute('role', on ? 'menuitemcheckbox' : 'menuitem');
        if (on) it.setAttribute('aria-checked', 'true');
        if (o.title && this.rbLabel(o).indexOf(o.title) < 0) it.title = o.title;
        it.disabled = !!o.disabled;
        it.addEventListener('click', () => this.rbPick(o, btn));
        m.append(it);
      }
      if (!m.children.length) m.append($('div', 'rb-none', _t('지금은 쓸 수 있는 항목이 없습니다')));
      m.addEventListener('keydown', e => this.rbKey(e));
      document.body.append(m);
      this.rbCur = { menu: m, btn, bar };
      btn.classList.add('open'); btn.setAttribute('aria-expanded', 'true');
      this.rbPlace();
      if (focusFirst) this.rbFocus(0);
      return m;
    },
    /** under its group button, inside the screen: above it when there is more room there; scrolls when too tall */
    rbPlace() {
      const c = this.rbCur; if (!c) return;
      const r = c.btn.getBoundingClientRect(), m = c.menu, P = 6, H = innerHeight, W = innerWidth;
      const below = H - r.bottom - P - 4, above = r.top - P - 4, mr = m.getBoundingClientRect();
      const up = mr.height > below && above > below;
      m.style.maxHeight = Math.max(80, up ? above : below) + 'px';
      const h = Math.min(mr.height, up ? above : below);
      m.style.left = Math.max(P, Math.min(W - mr.width - P, r.left)) + 'px';
      m.style.top = (up ? Math.max(P, r.top - 4 - h) : r.bottom + 4) + 'px';
      m.classList.toggle('up', up);
    },
    rbFocus(i) {
      const c = this.rbCur; if (!c) return;
      const items = Array.from(c.menu.children).filter(x => x.classList.contains('rb-mi') && !x.disabled);
      if (!items.length) return;
      const k = ((i % items.length) + items.length) % items.length;
      items[k].focus(); c.at = k;
    },
    rbKey(e) {
      const c = this.rbCur; if (!c) return;
      const items = Array.from(c.menu.children).filter(x => x.classList.contains('rb-mi') && !x.disabled), at = Math.max(0, items.indexOf(document.activeElement));
      if (e.key === 'ArrowDown') { e.preventDefault(); this.rbFocus(at + 1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); this.rbFocus(at - 1); }
      else if (e.key === 'Home') { e.preventDefault(); this.rbFocus(0); }
      else if (e.key === 'End') { e.preventDefault(); this.rbFocus(items.length - 1); }
      else if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); const b = c.btn; this.rbClose(); b.focus(); }
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); const n = this.rbNext(c.btn, e.key === 'ArrowRight' ? 1 : -1); if (n) this.rbOpen(n, c.bar, true); }
    },
    rbPick(o, btn) {
      const r = btn.getBoundingClientRect();
      this.rbClose();
      if (o.disabled) return;
      o.getBoundingClientRect = () => r; // a menu that the app opens under "its" button opens under the group's
      try { o.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window, detail: 1, clientX: r.left + 8, clientY: r.bottom - 6 })); }
      finally { delete o.getBoundingClientRect; }
    },
    rbClose() {
      const c = this.rbCur; if (!c) return;
      this.rbCur = null; c.menu.remove();
      c.btn.classList.remove('open'); c.btn.setAttribute('aria-expanded', 'false');
    },
    rbWatch() {
      if (this.rbWatching) return; this.rbWatching = true;
      const out = t => this.rbCur && !(t && (this.rbCur.menu.contains(t) || this.rbCur.btn.contains(t)));
      document.addEventListener('pointerdown', e => { if (out(e.target)) this.rbClose(); }, true);
      document.addEventListener('scroll', e => { if (out(e.target)) this.rbClose(); }, true);
      addEventListener('resize', () => this.rbClose());
      addEventListener('blur', () => this.rbClose());
    },
    ribbonWatch() {
      if (this.ribbonWatching) return; this.ribbonWatching = true;
      addEventListener('message', e => {
        if (e.origin !== location.origin || !e.data || e.data.wspc !== 'ribbon?') return;
        const win = this.wins.find(w => this.ribbonFrames(w).some(f => f.contentWindow === e.source));
        if (win && !win.noRibbon) { win.ribbonFrame = true; this.ribbonPost(win, e.source); }
      });
    },
    focus(win) {
      const modernHome = this.hub === 'modern' && !this.moFloat() && (this.moHome || !this.tileFind(win));
      const float = this.dashFloat();
      if (float && win.min) { win.min = false; win.el.classList.remove('hidden'); } // a dashboard's dock, dash or palette brings a minimised window back
      if (this.fdFloat()) this.dashCur = win; // the flat dashboard's selected window: the one in front
      if (this.focused === win && win.el.style.zIndex == this.z && !modernHome) return;
      for (const w of this.wins) w.el.classList.toggle('focus', w === win);
      win.el.style.zIndex = ++this.z; this.focused = win; win.used = ++this.useSeq;
      if (win.desk !== this.desk) this.switchDesk(win.desk);
      if (this.dashLike() && !this.dashFloat() && (this.dashCur !== win || modernHome)) { this.dashShow(win); }
      this.changed();
    },
    close(win) {
      if (win.onClose && win.onClose() === false) return;
      win.el.remove(); this.wins = this.wins.filter(w => w !== win);
      if (this.tiles) { if (this.hub !== 'modern') this.tileDrop(win); else { this.tileRemove(win); if (!this.moFloat()) { this.focused = this.dashCur; this.changed(); return; } } }
      if (this.fdFloat()) this.fdFloatDrop(win);
      else if (this.hub === 'dashboard' && this.dashDrop(win)) { this.focused = null; if (this.dashCur) this.focus(this.dashCur); else this.dashShow(null); this.dashLayout(); this.changed(); return; } // the other shown window takes the area
      if (this.dashLike() && !this.dashFloat() && this.dashCur === win) { this.focused = null; this.dashShow(null); } // back to the home page
      else if (this.focused === win) { this.focused = null; const top = this.visible().sort((a, b) => b.el.style.zIndex - a.el.style.zIndex)[0]; if (top) this.focus(top); }
      this.changed();
    },
    /** the flat dashboard's floating mode: a window closed or minimised leaves the pair kept for tiling and stops being
     *  the selected one (the window in front next takes its place) */
    fdFloatDrop(win) { this.dashPair = this.dashPair.filter(w => w !== win); if (this.dashCur === win) this.dashCur = null; },
    minimize(win) {
      win.min = true; win.el.classList.add('hidden'); if (this.focused === win) this.focused = null;
      if (this.tiles) { if (this.hub !== 'modern') this.tileDrop(win); else { this.tileRemove(win); if (!this.moFloat()) { this.focused = this.dashCur; this.changed(); return; } } }
      if (this.fdFloat()) this.fdFloatDrop(win);
      else if (this.hub === 'dashboard' && this.dashDrop(win)) { if (this.dashCur) this.focus(this.dashCur); else this.dashShow(null); this.dashLayout(); this.changed(); return; }
      if (this.dashLike() && !this.dashFloat() && this.dashCur === win) this.dashShow(null);
      if (this.dashFloat() && !this.focused) { const top = this.visible().sort((a, b) => b.el.style.zIndex - a.el.style.zIndex)[0]; if (top) this.focus(top); }
      this.changed();
    },

    /* ---------- modern hub: a tiling window manager (binary tree, at most 2 windows on screen) ----------
     * The content area under the bar is a binary tree: a leaf holds a window, an inner node splits its rectangle in two
     * (dir 'row' = side by side, 'col' = one above the other, ratio = the first part's share). Showing a window splits
     * the selected window's tile along its longer side (wider than tall: side by side, else stacked); the new window
     * takes the second half and becomes the selected one. With 2 windows on screen (TILE_MAX), the one other than the
     * selected leaves the screen first (it stays open: the bar's pills and the left panel bring it back).
     * Closing or minimising a tiled window gives its space to its sibling. Tiles are placed through CSS variables
     * (--tx --ty --tw --th), so the windows keep their own geometry for the web desktop. */
    tiles: null, useSeq: 0, moHome: false,
    TILE_MAX: 2, TILE_GAP: 12,
    tileLeaves(n) { n = n === undefined ? this.tiles : n; return !n ? [] : n.win ? [n] : this.tileLeaves(n.a).concat(this.tileLeaves(n.b)); },
    tileFind(win, n, parent) {
      n = n === undefined ? this.tiles : n;
      if (!n) return null;
      if (n.win) return n.win === win ? { n, parent: parent || null } : null;
      return this.tileFind(win, n.a, n) || this.tileFind(win, n.b, n);
    },
    /** the content area between the now panel and the dock (the now panel's band shrinks while it is hidden) */
    tileArea() { const W = innerWidth, H = innerHeight, b = this.moBands(), m = W <= 640 ? 8 : 16, G = this.TILE_GAP; return { x: m, y: b.top + G, w: W - 2 * m, h: H - b.top - b.bottom - 2 * G }; },
    /** the rectangle of every node (kept on it as .rect); returns the leaves */
    tileRects(n, r, out) {
      n = n === undefined ? this.tiles : n; r = r || this.tileArea(); out = out || [];
      if (!n) return out;
      n.rect = r;
      if (n.win) { out.push(n); return out; }
      const G = this.TILE_GAP;
      if (n.dir === 'row') { const w1 = Math.round((r.w - G) * n.ratio); this.tileRects(n.a, { x: r.x, y: r.y, w: w1, h: r.h }, out); this.tileRects(n.b, { x: r.x + w1 + G, y: r.y, w: r.w - w1 - G, h: r.h }, out); }
      else { const h1 = Math.round((r.h - G) * n.ratio); this.tileRects(n.a, { x: r.x, y: r.y, w: r.w, h: h1 }, out); this.tileRects(n.b, { x: r.x, y: r.y + h1 + G, w: r.w, h: r.h - h1 - G }, out); }
      return out;
    },
    /** show a window in the tiling (null: the home page, the tiling kept for later) */
    tileShow(win) {
      if (!win) { this.moHome = true; this.dashCur = null; this.focused = null; this.tileLayout(); return; }
      this.moHome = false; win.min = false; win.el.classList.remove('hidden');
      this.tilePrune();
      if (!this.tileFind(win)) {
        if (this.tileLeaves().length >= this.TILE_MAX) {
          const out = this.tileLeaves().filter(l => l.win !== this.dashCur).sort((a, b) => (a.win.used || 0) - (b.win.used || 0))[0];
          if (out) this.tileDrop(out.win);
        }
        if (!this.tiles) this.tiles = { win };
        else {
          const sel = this.dashCur && this.tileFind(this.dashCur), leaves = this.tileLeaves();
          const target = sel ? sel.n : leaves.sort((a, b) => (b.win.used || 0) - (a.win.used || 0))[0];
          this.tileRects();
          const r = target.rect, old = target.win;
          delete target.win;
          Object.assign(target, { dir: r.w >= r.h ? 'row' : 'col', ratio: 0.5, a: { win: old }, b: { win } });
        }
      }
      this.dashCur = win;
      this.tileLayout();
    },
    /** take a window's leaf out of the tree: its sibling takes the parent's place */
    tileDrop(win) {
      const f = this.tileFind(win);
      if (!f) return false;
      if (!f.parent) { this.tiles = null; return true; }
      const p = f.parent, sib = p.a === f.n ? p.b : p.a;
      for (const k of Object.keys(p)) delete p[k];
      Object.assign(p, sib);
      return true;
    },
    /** a tiled window was closed or minimised: the most recently used tile left becomes the selected one */
    tileRemove(win) {
      if (!this.tileDrop(win)) return;
      if (this.dashCur === win || !this.dashCur) { const rest = this.tileLeaves().sort((a, b) => (b.win.used || 0) - (a.win.used || 0)); this.dashCur = rest.length ? rest[0].win : null; }
      if (!this.tiles) this.moHome = true;
      if (this.hub === 'modern') this.tileLayout();
    },
    /** leaves of windows that are gone (closed in another hub) leave the tree */
    tilePrune() { for (const l of this.tileLeaves()) if (!this.wins.includes(l.win) || l.win.min) this.tileDrop(l.win); },
    /** place the tiled windows (or the home page); a window whose tile changed is told (onResize) */
    tileLayout() {
      this.tilePrune();
      if (this.moFloat()) { // floating mode: every window keeps its own place, nothing is tiled; the area's page lies under them
        for (const w of this.wins) { w.el.classList.remove('tile', 'sel', 'mo-frame', 'dash-on'); w.tileKey = null; }
        this.moHomes(true);
        return;
      }
      if (!this.tiles) this.moHome = true;
      const leaves = this.moHome ? [] : this.tileRects(), at = new Map(leaves.map(l => [l.win, l.rect]));
      for (const w of this.wins) {
        const r = at.get(w);
        w.el.classList.remove('dash-on');
        w.el.classList.toggle('tile', !!r); w.el.classList.toggle('sel', !!r && w === this.dashCur);
        w.el.classList.toggle('mo-frame', !!r && w !== this.dashCur && !!w.body.querySelector('iframe')); // see wspc.css
        if (!r) { w.tileKey = null; continue; }
        const s = w.el.style, key = `${r.x},${r.y},${r.w},${r.h}`;
        s.setProperty('--tx', r.x + 'px'); s.setProperty('--ty', r.y + 'px'); s.setProperty('--tw', r.w + 'px'); s.setProperty('--th', r.h + 'px');
        if (w.tileKey !== key) { w.tileKey = key; if (w.onResize) setTimeout(() => w.onResize(), 230); } // after the CSS transition
      }
      this.moHomes(this.moHome);
    },
    /** the area's own page under the tiles: the dashboard (homeEl, hooks.dashHome) or the grid desktop (deskEl,
     *  hooks.deskShow), drawn when it comes into view */
    moHomes(on) {
      const area = this.hub === 'modern' ? this.moArea : 'dash';
      if (this.homeEl) {
        const was = this.homeEl.hidden;
        this.homeEl.hidden = !(on && area === 'dash');
        if (was && !this.homeEl.hidden && this.hooks.dashHome) this.hooks.dashHome(this.homeEl);
      }
      if (this.deskEl) {
        const was = this.deskEl.hidden;
        this.deskEl.hidden = !(on && area === 'desk');
        if (was && !this.deskEl.hidden && this.hooks.deskShow) this.hooks.deskShow(this.deskEl);
      }
    },
    /** move to an area of the modern hub (the dash panel): the dashboard or the grid desktop shows its page. Tiling:
     *  the page comes to the front (the tiled windows stay for the dock to bring back); floating: the page changes
     *  under the windows, which stay where they are */
    setArea(a) {
      if (this.MO_AREAS.indexOf(a) < 0) a = 'dash';
      this.moArea = a;
      if (this.hub !== 'modern') return;
      if (this.moFloat()) { this.changed(); return; }
      this.tileShow(null); this.changed();
      for (const w of this.wins) if (w.onResize) setTimeout(() => w.onResize(), 0);
    },
    /** floating windows (either dashboard): keep each window's title bar inside the area between the now panel and the dock */
    moClampWins() {
      const a = this.area();
      for (const w of this.wins) {
        if (w.max) { Object.assign(w.el.style, { left: a.x + 'px', top: a.y + 'px', width: a.w + 'px', height: a.h + 'px' }); continue; }
        const st = w.el.style, l = parseFloat(st.left) || 0, t = parseFloat(st.top) || 0, wd = parseFloat(st.width) || 640, ht = parseFloat(st.height) || 440;
        const W2 = Math.min(wd, a.w), H2 = Math.min(ht, a.h);
        st.width = W2 + 'px'; st.height = H2 + 'px';
        st.left = Math.max(a.x, Math.min(a.x + a.w - W2, l)) + 'px';
        st.top = Math.max(a.y, Math.min(a.y + a.h - H2, t)) + 'px';
      }
    },
    /** floating mode: snap a window to a half or a quarter of the area (where: l r t b tl tr bl br) */
    MO_SNAPS: [['l', _t('왼쪽 절반')], ['r', _t('오른쪽 절반')], ['t', _t('위쪽 절반')], ['b', _t('아래쪽 절반')],
      ['tl', _t('왼쪽 위 1/4')], ['tr', _t('오른쪽 위 1/4')], ['bl', _t('왼쪽 아래 1/4')], ['br', _t('오른쪽 아래 1/4')]],
    snapRect(where) {
      const a = this.area(), g = 8, m = innerWidth <= 640 ? 8 : 12;
      const X = a.x + m, Y = a.y + g, Wd = a.w - 2 * m, Ht = a.h - 2 * g, hw = Math.floor((Wd - g) / 2), hh = Math.floor((Ht - g) / 2);
      const r = { l: [X, Y, hw, Ht], r: [X + Wd - hw, Y, hw, Ht], t: [X, Y, Wd, hh], b: [X, Y + Ht - hh, Wd, hh],
        tl: [X, Y, hw, hh], tr: [X + Wd - hw, Y, hw, hh], bl: [X, Y + Ht - hh, hw, hh], br: [X + Wd - hw, Y + Ht - hh, hw, hh] }[where];
      return r ? { x: r[0], y: r[1], w: r[2], h: r[3] } : null;
    },
    snap(win, where) {
      const r = win && this.snapRect(where);
      if (!r) return;
      if (win.max) { win.max = false; win.el.classList.remove('max'); }
      win.min = false; win.el.classList.remove('hidden');
      Object.assign(win.el.style, { left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px' });
      win.snapped = where;
      this.focus(win); this.changed();
      if (win.onResize) setTimeout(() => win.onResize(), 0);
    },
    /** leave the tiling (another hub): the tile classes go; the tree stays for the way back */
    tileOff() { for (const w of this.wins) w.el.classList.remove('tile', 'sel'); },
    restore(win) { win.min = false; win.el.classList.remove('hidden'); if (win.desk !== this.desk) this.switchDesk(win.desk); this.focus(win); this.changed(); },
    toggleMax(win) {
      if (this.dashLike() && !this.dashFloat()) return; // every dashboard window already fills the content area (not in floating mode)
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
        if (win.max || (this.dashLike() && !this.dashFloat())) return;
        const r = win.el.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top, id = e.pointerId, A = this.area();
        try { handle.setPointerCapture(id); } catch (err) { /* pointer already gone */ } e.preventDefault();
        const mv = ev => {
          if (ev.pointerId !== id) return;
          const x = Math.max(A.x - r.width + 60, Math.min(A.x + A.w - 60, ev.clientX - dx)), y = Math.max(A.y, Math.min(A.y + A.h - 32, ev.clientY - dy)); // the title bar stays above the theme's panels
          win.el.style.left = x + 'px'; win.el.style.top = y + 'px'; win.snapped = null;
          if (Math.abs(ev.clientX - e.clientX) + Math.abs(ev.clientY - e.clientY) > 8) win.lastTap = 0; // a drag is not a tap
        };
        const up = ev => { if (ev.pointerId !== id) return; handle.removeEventListener('pointermove', mv); handle.removeEventListener('pointerup', up); handle.removeEventListener('pointercancel', up); };
        handle.addEventListener('pointermove', mv); handle.addEventListener('pointerup', up); handle.addEventListener('pointercancel', up);
      });
    },
    /** may a window be resized now? A tiled dashboard lays its windows out itself (not in floating mode). */
    canResize(win) { return !!(win && win.el) && !(this.dashLike() && !this.dashFloat()); },
    /**
     * Resize a window from inside its app (wspc-sliss: the size buttons and the grip in a sliss app). A maximised window
     * comes back to a normal one first. The size stays inside the usable area and above the corner grip's minimum
     * (220 × 120). keepPos: the left and top edges stay (a drag); otherwise the window moves in to fit (a step).
     * quiet: no renderChrome (while dragging). -> false where the window cannot be resized now.
     */
    resizeTo(win, w, h, o) {
      if (!this.canResize(win)) return false;
      o = o || {};
      if (win.max) { win.max = false; win.el.classList.remove('max'); }
      const A = this.area(), r = win.el.getBoundingClientRect();
      let W, H, x = r.left, y = r.top;
      if (o.keepPos) { W = Math.min(w, A.x + A.w - x); H = Math.min(h, A.y + A.h - y); }
      else {
        W = Math.min(w, A.w); H = Math.min(h, A.h);
        x = Math.max(A.x, Math.min(x, A.x + A.w - W)); y = Math.max(A.y, Math.min(y, A.y + A.h - H));
        win.el.style.left = Math.round(x) + 'px'; win.el.style.top = Math.round(y) + 'px';
      }
      win.el.style.width = Math.round(Math.max(220, W)) + 'px'; win.el.style.height = Math.round(Math.max(120, H)) + 'px';
      win.snapped = null;
      if (win.onResize) win.onResize();
      if (!o.quiet) this.changed();
      return true;
    },
    resizeWith(grip, win) {
      grip.addEventListener('pointerdown', e => {
        if ((e.pointerType === 'mouse' && e.button !== 0) || win.max || (this.dashLike() && !this.dashFloat())) return;
        const r = win.el.getBoundingClientRect(), sx = e.clientX, sy = e.clientY, id = e.pointerId;
        try { grip.setPointerCapture(id); } catch (err) { /* pointer already gone */ } e.preventDefault(); e.stopPropagation();
        const mv = ev => { if (ev.pointerId !== id) return; win.snapped = null; win.el.style.width = Math.max(220, Math.min(innerWidth - r.left, r.width + ev.clientX - sx)) + 'px'; win.el.style.height = Math.max(120, Math.min(innerHeight - r.top, r.height + ev.clientY - sy)) + 'px'; if (win.onResize) win.onResize(); };
        const up = ev => { if (ev.pointerId !== id) return; grip.removeEventListener('pointermove', mv); grip.removeEventListener('pointerup', up); grip.removeEventListener('pointercancel', up); if (win.onResize) win.onResize(); };
        grip.addEventListener('pointermove', mv); grip.addEventListener('pointerup', up); grip.addEventListener('pointercancel', up);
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
        { label: '⇆  ' + _t('desk {0}(으)로 이동', this.desk % 4 + 1), fn: () => this.switchDesk(this.desk % 4 + 1) },
      ], this.themeItems(x, y), ['-',
        { label: ('✦  ' + _t('테마 바꾸기') + '…'), fn: () => this.themeMenu(x, y) },
        { label: ('▦  ' + _t('대시보드 허브로 전환')), fn: () => this.setHub('dashboard') },
      ]), this.theme === 'twm' ? 'Root Menu' : 'wspc');
    },
    /** theme-specific quick settings for context menus (Plasma 4 detail level, KDE 3 panel size / information, GNOME 2) */
    themeItems(x, y) {
      const p = this.pref(), T = this.theme, set = patch => () => this.setPrefs(T, patch), dot = on => on ? '● ' : '○ ';
      const custom = { label: '⚙  ' + ({ kde3: (_t('제어 센터') + '…'), plasma4: (_t('패널·데스크톱 설정') + '…'), gnome2: (_t('모양새·패널 위젯') + '…') }[T] || ''), fn: () => this.hooks.customize && this.hooks.customize(T) };
      if (T === 'plasma4') return ['-',
        { label: dot(p.detail === 'compact') + _t('정보 표시: 간단히'), fn: set({ detail: 'compact' }) },
        { label: dot(p.detail === 'detailed') + _t('정보 표시: 자세히'), fn: set({ detail: 'detailed' }) },
        { label: ('⇅  ' + _t('패널 위치') + ': ') + (p.pos === 'top' ? _t('아래로') : _t('위로')), fn: set({ pos: p.pos === 'top' ? 'bottom' : 'top' }) }, custom];
      if (T === 'kde3') return ['-',
        ...[['minimal', I18N.tc('info', '최소')], ['normal', _t('보통')], ['rich', _t('풍부')]].map(([v, l]) => ({ label: dot(p.info === v) + (_t('정보 표시') + ': ') + l, fn: set({ info: v }) })),
        ...[[0.85, _t('작게')], [1, _t('보통')], [1.2, _t('크게')], [1.4, _t('아주 크게')]].map(([v, l]) => ({ label: dot(p.scale === v) + (_t('UI 크기') + ': ') + l, fn: set({ scale: v }) })), custom];
      if (T === 'gnome2') return ['-', custom];
      return [];
    },
    themeMenu(x, y) {
      this.menu(x, y, Object.keys(THEMES).map(t => ({ label: (t === this.theme && this.hub === 'desktop' ? '● ' : '○ ') + THEMES[t], fn: () => { if (this.hub !== 'desktop') this.setHub('desktop'); this.setTheme(t); if (this.onTheme) this.onTheme(t); } }))
        .concat(['-', { label: (this.hub === 'dashboard' ? '● ' : '○ ') + _t('플랫 대시보드 (허브)'), fn: () => this.setHub('dashboard') },
          { label: (this.hub === 'modern' ? '● ' : '○ ') + _t('모던 대시보드 (허브)'), fn: () => this.setHub('modern') },
          '-', { label: ('🌐  ' + _t('Display language') + '…'), fn: () => this.langMenu(x, y) }]), 'Theme');
    },
    /** the display language (shared/i18n.js), shared with the pad and ccws-web: the page reloads in the new language */
    langMenu(x, y) {
      this.menu(x, y, I18N.LANGS.map(l => ({ label: (l.id === I18N.lang ? '● ' : '○ ') + l.name + (l.primary ? '' : ' — ' + I18N.PARTIAL[l.id]), fn: () => this.pickLanguage(l.id) })), _t('Display language'));
    },
    /** false when open windows hold uncommitted text (their title ends in ●) and the user keeps them */
    mayReload() {
      return !this.wins.some(w => / ●$/.test(w.title || '')) || confirm(_t('Some open windows have uncommitted changes, and reloading loses them. Reload in the new language anyway?'));
    },
    pickLanguage(id) {
      if (id === I18N.lang || !this.mayReload()) return;
      I18N.set(id); location.reload();
    },
    desktopClick(e) {
      if (this.theme === 'twm' && e.button === 0) this.rootMenu(e.clientX, e.clientY); // vtwm / ctwm: the root menu lives on the root window
    },
    tick() {
      const c = this.chrome.querySelector('.clock'); if (c) c.textContent = this.clockText();
      const tip = this.hub === 'modern' && this.chrome.querySelector('.mo-now-msg.tip'); if (tip) tip.textContent = this.moTip(); // a new line each minute
      const ft = this.hub === 'dashboard' && this.chrome.querySelector('.fd-tip'); if (ft) ft.textContent = this.fdTip();
    },
    clockText() {
      // dates in the display language (Intl): "12월 13일 (일)", "Sun, Dec 13", ...
      const d = new Date(), hm = d.toTimeString().slice(0, 5), loc = I18N.locale, p = this.pref();
      const day = d.toLocaleDateString(loc, { weekday: 'short' }), md = d.toLocaleDateString(loc, { month: 'short', day: 'numeric' });
      if (this.dashLike() || this.theme === 'gnome2') return `${d.toLocaleDateString(loc, { weekday: 'short', month: 'short', day: 'numeric' })} ${hm}`;
      if (this.theme === 'gnome3') return `${day} ${md} ${hm}`;
      if ((this.theme === 'kde3' && p.info === 'rich') || (this.theme === 'plasma4' && p.detail === 'detailed')) return `${hm}\n${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} (${day})`;
      return hm;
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
      if (this.hub === 'modern') this.moCarryTake(); // before the panels are drawn anew: where a sliding one is now
      const c = this.chrome; c.innerHTML = ''; this.icons.innerHTML = ''; this.moTipHide();
      const clock = () => { const d = $('div', 'clock'); d.textContent = this.clockText(); return d; };
      const desks = (cls, label) => { const d = $('div', cls); for (let n = 1; n <= 4; n++) { const s = $('span', n === this.desk ? 'on' : '', label(n)); s.onclick = () => this.switchDesk(n); d.append(s); } return d; };
      const winsHere = this.wins.filter(w => w.desk === this.desk), P = this.pref(), st = this.hooks.status ? this.hooks.status() : null;
      const ctx = el => el.addEventListener('contextmenu', e => { e.preventDefault(); e.stopPropagation(); this.menu(e.clientX, e.clientY, this.themeItems(e.clientX, e.clientY).filter(i => i !== '-').concat(['-', { label: ('✦  ' + _t('테마') + '…'), fn: () => this.themeMenu(e.clientX, e.clientY) }]), THEMES[this.theme]); });
      const taskClick = w => () => (w === this.focused && !w.min ? this.minimize(w) : this.restore(w));
      if (this.deskEl && this.hub !== 'modern') this.deskEl.hidden = true; // the grid desktop is the modern hub's
      if (this.fdDeskEl && this.hub !== 'dashboard') this.fdDeskEl.hidden = true; // the widget desktop is the flat dashboard's
      if (this.hub === 'dashboard') { this.renderDash(c, clock, st); return; }
      if (this.hub === 'modern') { this.renderModern(c, clock, st); return; }
      if (HOST_THEMES[this.theme]) return; // the host draws its own surroundings
      if (this.homeEl) this.homeEl.hidden = true;
      if (this.theme === 'kde3') {
        // Kicker: K menu, quick launcher, taskbar, pager with window dots, system tray (rich), clock. Information level and
        // UI element size come from the KDE 3 control centre (desk.js) or the panel's context menu.
        const rich = P.info === 'rich', min = P.info === 'minimal';
        const p = $('div', 'k3-panel k3-' + P.info), k = $('button', 'kbtn', '<b>K</b>');
        k.title = _t('K 메뉴');
        k.onclick = () => { const r = k.getBoundingClientRect(); this.menu(r.left, 0, this.launchItems().concat(['-', { label: ('⚙  ' + _t('제어 센터') + '…'), fn: () => this.hooks.customize && this.hooks.customize('kde3') }, { label: ('✦  ' + _t('테마') + '…'), fn: () => this.themeMenu(r.left, r.top - 260) }, { label: ('▦  ' + _t('대시보드 허브로 전환')), fn: () => this.setHub('dashboard') }]), 'wspc · KDE'); const m = this.menuEl; if (m) m.style.top = Math.max(0, r.top - m.offsetHeight - 2) + 'px'; };
        p.append(k, $('span', 'k3-grip'));
        if (!min) { const ql = $('div', 'k3-quick'); for (const l of this.launchers.slice(0, rich ? 6 : 4)) { const b = $('span', '', esc(l.icon)); b.title = l.label; b.onclick = l.fn; ql.append(b); } p.append(ql, $('span', 'k3-grip')); }
        const tasks = $('div', 'tasks');
        for (const w of winsHere) {
          const t = $('div', 'task' + (w === this.focused && !w.min ? ' on' : '') + (w.min ? ' min' : ''));
          t.innerHTML = min ? esc(w.icon) : `${esc(w.icon)} ${esc(w.min ? '[' + w.title + ']' : w.title)}${rich ? `<small>${_t('desk {0}', w.desk)}${w.max ? (' · ' + _t('최대화')) : ''}</small>` : ''}`;
          t.title = w.title; t.onclick = taskClick(w); tasks.append(t);
        }
        const pager = $('div', 'pager');
        for (let n = 1; n <= 4; n++) { const k2 = this.wins.filter(w => w.desk === n).length, s2 = $('span', n === this.desk ? 'on' : '', `${n}${rich && k2 ? `<i>${'•'.repeat(Math.min(k2, 4))}</i>` : ''}`); s2.title = _t('desk {0}: 창 {1}개', n, k2); s2.onclick = () => this.switchDesk(n); pager.append(s2); }
        p.append(tasks, pager);
        if (rich && st) { const tray = $('div', 'k3-tray', `<span title="${_t('워크스페이스')}">🗂 ${esc(st.ws)}</span><span title="${_t('엔트리 / 폴더')}">${st.entries}e · ${st.folders}f</span><span title="${_t('열린 창')}">▢ ${this.wins.length}</span>`); p.append(tray); }
        const ck = clock(); if (rich) ck.classList.add('two'); p.append(ck);
        ctx(p); c.append(p);
      } else if (this.theme === 'plasma4') {
        // translucent panel: Kickoff, task manager, pager, system tray, clock and the cashew toolbox. The toolbox (and the
        // context menu of the panel or the desktop) switches between compact and detailed information.
        const det = P.detail === 'detailed';
        const p = $('div', 'p4-panel' + (det ? ' det' : '')), ko = $('button', 'p4-kickoff', '');
        ko.title = 'Kickoff';
        ko.onclick = () => { const r = ko.getBoundingClientRect(); this.menu(r.left, P.pos === 'top' ? r.bottom + 4 : 0, this.launchItems().concat(['-', { label: ('⚙  ' + _t('패널·데스크톱 설정') + '…'), fn: () => this.hooks.customize && this.hooks.customize('plasma4') }, { label: ('✦  ' + _t('테마') + '…'), fn: () => this.themeMenu(r.left, 60) }, { label: ('▦  ' + _t('대시보드 허브로 전환')), fn: () => this.setHub('dashboard') }]), 'Kickoff'); const m = this.menuEl; if (m && P.pos !== 'top') m.style.top = Math.max(0, r.top - m.offsetHeight - 4) + 'px'; };
        const tasks = $('div', 'tasks');
        for (const w of winsHere) {
          const t = $('div', 'task' + (w === this.focused && !w.min ? ' on' : '') + (w.min ? ' min' : ''));
          t.innerHTML = det ? `<span class="i">${esc(w.icon)}</span><span class="t">${esc(w.title)}<small>${w.min ? _t('최소화됨') : w.max ? _t('최대화') : _t('창')} · ${_t('desk {0}', w.desk)}</small></span>` : `<span class="i">${esc(w.icon)}</span>`;
          t.title = w.title; t.onclick = taskClick(w); tasks.append(t);
        }
        const tray = $('div', 'p4-tray', det && st ? `<span>🗂 ${esc(st.ws)}</span><span>${_t('{0} 엔트리', st.entries)}</span>` : '<span>🔊</span><span>🔋</span>');
        const cashew = $('button', 'p4-cashew', det ? '◧' : '◨');
        cashew.title = det ? _t('간단히 보기') : _t('자세히 보기');
        cashew.onclick = () => this.setPrefs('plasma4', { detail: det ? 'compact' : 'detailed' });
        const ck = clock(); if (det) ck.classList.add('two');
        p.append(ko, tasks, desks('pager', n => n), tray, ck, cashew);
        ctx(p); c.append(p);
        if (det) this.icons.append(this.plasmoid(winsHere, st));
      } else if (this.theme === 'twm') {
        const m = $('div', 'twm-iconmgr');
        const h = $('div', 'h', `<span>Icon Manager</span><span>${this.wins.length}</span>`); m.append(h);
        for (const w of this.wins) { const r = $('div', 'row' + (w.min ? ' min' : '')); r.textContent = `${w.desk}: ${w.title}`; r.onclick = () => (w.min || w !== this.focused ? this.restore(w) : this.minimize(w)); m.append(r); }
        m.append(desks('ws', n => 'ws' + n));
        c.append(m, $('div', 'twm-hint', _t('click the root window for the menu')));
      } else if (this.theme === 'cde') {
        const p = $('div', 'cde-panel');
        p.append(clock());
        for (const l of this.launchers.slice(0, 4)) { const cell = $('div', 'cell', `<div class="g">${esc(l.icon)}</div>${esc(l.short || l.label)}`); cell.onclick = l.fn; p.append(cell); }
        p.append(desks('switch', n => ['One', 'Two', 'Three', 'Four'][n - 1]));
        for (const l of this.launchers.slice(4, 8)) { const cell = $('div', 'cell', `<div class="g">${esc(l.icon)}</div>${esc(l.short || l.label)}`); cell.onclick = l.fn; p.append(cell); }
        const more = $('div', 'cell', '<div class="g">☰</div>' + _t('more')); more.onclick = e => this.rootMenu(e.clientX, e.clientY - 220); p.append(more);
        c.append(p);
        this.iconify(this.icons);
      } else if (this.theme === 'gnome2') {
        // top panel: Applications / Places / System menus, launcher icons, clock; bottom panel: show desktop, window list, workspaces
        const top = $('div', 'g2-panel g2-top'), bot = $('div', 'g2-panel g2-bottom');
        const drop = (label, items, title) => { const b = $('div', 'g2-menu', label); b.onclick = () => { const r = b.getBoundingClientRect(); this.menu(r.left, r.bottom, items(), title); }; return b; };
        const places = this.launchers.filter(l => /^(explorer|settings)$/.test(l.key || l.short));
        top.append($('div', 'g2-foot', '🦶'),
          drop(_t('프로그램'), () => this.launchItems(), 'Applications'),
          drop(_t('위치'), () => (places.length ? places : this.launchers.slice(0, 1)).map(l => ({ label: `${l.icon}  ${l.label}`, fn: l.fn })), 'Places'),
          drop(_t('시스템'), () => [{ label: ('🖼  ' + _t('기본 설정 ▸ 배경') + '…'), fn: () => this.hooks.customize && this.hooks.customize('gnome2', 'wallpaper') }, { label: ('⚙  ' + _t('기본 설정 ▸ 패널 위젯') + '…'), fn: () => this.hooks.customize && this.hooks.customize('gnome2', 'widgets') }, { label: ('✦  ' + _t('테마') + '…'), fn: () => this.themeMenu(40, 30) }, { label: ('▦  ' + _t('대시보드 허브로 전환')), fn: () => this.setHub('dashboard') }, { label: ('⇆  ' + _t('다음 작업 공간')), fn: () => this.switchDesk(this.desk % 4 + 1) }, { label: ('▭  ' + _t('바탕 화면 보기')), fn: () => this.showDesktop() }], 'System'));
        const quick = $('div', 'g2-quick');
        for (const l of this.launchers.slice(0, 4)) { const q = $('span', '', esc(l.icon)); q.title = l.label; q.onclick = l.fn; quick.append(q); }
        top.append(quick, $('div', 'g2-fill'), this.widgetBox('top'), clock());
        const sd = $('div', 'g2-showdesk', '▭'); sd.title = _t('바탕 화면 보기'); sd.onclick = () => this.showDesktop();
        const tasks = $('div', 'g2-tasks');
        for (const w of winsHere) { const t = $('div', 'task' + (w === this.focused && !w.min ? ' on' : '') + (w.min ? ' min' : '')); t.textContent = `${w.icon} ${w.min ? '[' + w.title + ']' : w.title}`; t.onclick = taskClick(w); tasks.append(t); }
        bot.append(sd, tasks, this.widgetBox('bottom'), desks('g2-ws', () => ''));
        for (const pnl of [top, bot]) pnl.addEventListener('contextmenu', e => { if (e.target.closest('.g2-widget')) return; e.preventDefault(); this.menu(e.clientX, e.clientY, [{ label: ('＋  ' + _t('패널에 추가… (위젯)')), fn: () => this.hooks.customize && this.hooks.customize('gnome2', 'widgets') }, { label: ('🖼  ' + _t('바탕 화면 배경 바꾸기') + '…'), fn: () => this.hooks.customize && this.hooks.customize('gnome2', 'wallpaper') }, '-', { label: ('✦  ' + _t('테마') + '…'), fn: () => this.themeMenu(e.clientX, e.clientY) }], _t('패널')); });
        c.append(top, bot);
      } else if (this.theme === 'gnome3') {
        // top bar: Activities, the date and time in the middle, a status menu; Activities (or the hot corner) opens the overview
        const bar = $('div', 'g3-bar'), act = $('div', 'g3-act' + (this.overview ? ' on' : ''), _t('현재 활동'));
        act.onclick = () => this.toggleOverview();
        const focus = $('div', 'g3-app', this.focused && !this.overview ? `${esc(this.focused.icon)} ${esc(this.focused.title)}` : '');
        const sm = $('div', 'g3-status', '🔊 🔋 ⏻ ▾');
        sm.onclick = () => { const r = sm.getBoundingClientRect(); this.menu(r.right - 200, r.bottom + 4, [{ label: ('✦  ' + _t('테마') + '…'), fn: () => this.themeMenu(r.right - 200, 40) }, { label: ('▦  ' + _t('현재 활동')), fn: () => this.toggleOverview(true) }, { label: ('▦  ' + _t('대시보드 허브로 전환')), fn: () => this.setHub('dashboard') }], 'wspc'); };
        bar.append(act, focus, clock(), $('div', 'g3-fill'), sm);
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
    /** Plasma 4 "detailed": a desktop plasmoid with the workspace status and this desk's windows (in the icon layer) */
    plasmoid(winsHere, st) {
      const d = $('div', 'p4-plasmoid');
      d.innerHTML = `<div class="h">${st ? '🗂 ' + esc(st.ws) : 'wspc'}</div>` + (st ? `<div class="kv"><span>${_t('엔트리')}</span><b>${st.entries}</b><span>${_t('폴더')}</span><b>${st.folders}</b><span>${_t('멤버')}</span><b>${st.members}</b></div>` : '') +
        `<div class="h2">${_t('desk {0} · 창 {1}개', this.desk, winsHere.length)}</div>` + (winsHere.map(w => `<div class="w" data-w="${w.id}">${esc(w.icon)} ${esc(w.title)}${w.min ? ` <i>(${_t('최소화')})</i>` : ''}</div>`).join('') || `<div class="none">${_t('열린 창 없음')}</div>`);
      d.addEventListener('click', e => { const r = e.target.closest('[data-w]'); const w = r && this.wins.find(x => x.id === r.dataset.w); if (w) this.restore(w); });
      return d;
    },
    /** GNOME 2 panel widgets: user scripts (desk.js keeps the list). A widget's element and live instance survive
     *  re-renders and are rebuilt only when its code changes; errors show inside the widget. */
    widgetBox(panel) {
      const box = $('div', 'g2-widgets'), defs = (this.hooks.widgets ? this.hooks.widgets() : []).filter(w => w.on !== false && (w.panel || 'top') === panel);
      for (const def of defs) {
        const key = def.id + ':' + def.code;
        let live = this.widgetLive.get(def.id);
        if (!live || live.key !== key) { if (live) this.killWidget(live); live = this.startWidget(def, key); this.widgetLive.set(def.id, live); }
        box.append(live.el);
      }
      for (const [id, live] of this.widgetLive) if (!(this.hooks.widgets ? this.hooks.widgets() : []).some(w => w.id === id && w.on !== false)) { this.killWidget(live); this.widgetLive.delete(id); }
      return box;
    },
    startWidget(def, key) {
      const el = $('div', 'g2-widget'), timers = [], live = { key, el, timers, inst: null };
      el.title = def.name || def.id;
      const api = Object.assign({ wm: this, esc, $, every: (ms, fn) => { const t = setInterval(() => { try { fn(); } catch (e) { fail(e); } }, Math.max(250, ms)); timers.push(t); try { fn(); } catch (e) { fail(e); } return t; },
        menu: (x, y, items, title) => this.menu(x, y, items, title) }, this.hooks.widgetApi ? this.hooks.widgetApi() : {});
      const fail = e => { el.classList.add('err'); el.textContent = '⚠ ' + (def.name || def.id); el.title = String(e && e.message || e); };
      try { live.inst = new Function('el', 'api', '"use strict";\n' + def.code)(el, api) || null; } catch (e) { fail(e); }
      return live;
    },
    killWidget(live) { for (const t of live.timers) clearInterval(t); try { if (live.inst && live.inst.destroy) live.inst.destroy(); } catch (e) { /* the widget's own problem */ } },
    /**
     * Flat dashboard hub: four panels around the home page or the tiled windows (one or two, dashLayout). They follow
     * the modern dashboard's panels (now, dock, dash, settings) but are their own implementation (fd*, .fd-*), drawn
     * flat (or in the chosen skeuomorphic theme) and made for this hub's work:
     *  - top — the now panel (.dash-top.fd-now): the selected window's icon and name (else the workspace's name), a
     *    short tip about the flat dashboard (FD_TIPS, a new one each minute), the clock, and the selected window's
     *    minimise and close.
     *  - bottom — the dock (.fd-dock): ☰ (the dash panel), ⌂ home, the open windows (icon and name; icons only at
     *    640 px and below; the selected one .on, the other one on screen .vis, a minimised one .min), ⚙ (the settings
     *    panel). A click on another window brings it up (into the pair); on the selected one it hides or shows that
     *    app's ribbon; a right click (or a long press) opens its menu: ribbon, minimise, close.
     *  - left — dash (fdDash): home, the open windows (× closes), the apps, the workspaces, the dashboard settings app,
     *    the other hubs.
     *  - right — settings (desk.js hooks.dashPanel): the theme, the window layout, the glass themes' backdrop, the
     *    display language, and the full settings app.
     * The now panel and the dock shrink to a third of their height (fdBarMin, fdBarWatch) on a click anywhere on them
     * (a button's own click first), or on a click or a key outside them; a click on the shrunk strip, or the mouse
     * leaving it and coming back onto it, or no window on screen (fdShown) brings them back, and they never shrink then. The windows then reach the shrunk strip.
     * The side panels slide in between the now panel and the dock over a scrim; a click on the scrim, × or Escape
     * closes them; a redraw while one is open keeps it open, and its scroll position. The windows' area is between the
     * now panel and the dock (area()).
     */
    FD_NOW_H: 52, FD_DOCK_H: 56, FD_NOW_MIN: 17, FD_DOCK_MIN: 19, // shrunk: a third (wspc.css .fd-now-min / .fd-dock-min)
    FD_TIPS: [
      _t('팁: 창은 두 개까지 나란히 보여요. 두 창 사이의 손잡이를 끌면 비율이 바뀌어요.'),
      _t('팁: 왼쪽 아래 ☰는 앱, 열린 창, 워크스페이스가 있는 dash 패널을 열어요.'),
      _t('팁: 오른쪽 아래 ⚙에서 테마와 창 배치를 바로 바꿀 수 있어요.'),
      _t('팁: 독에서 선택된 창의 아이콘을 누르면 그 앱의 리본이 숨거나 다시 보여요.'),
      _t('팁: 독의 창 아이콘을 오른쪽 클릭하거나 길게 누르면 최소화·닫기 메뉴가 열려요.'),
      _t('팁: 앱의 리본은 기능별로 묶여 있어요. 그룹 이름을 누르면 메뉴가 열려요.'),
      _t('팁: Esc 키로 열려 있는 옆 패널을 닫을 수 있어요.'),
    ],
    /** shrinking the flat dashboard's now panel ('now') and dock ('dock') */
    fdMin: { now: false, dock: false },
    fdBarH(which) { const min = this.fdMin && this.fdMin[which]; return which === 'now' ? (min ? this.FD_NOW_MIN : this.FD_NOW_H) : (min ? this.FD_DOCK_MIN : this.FD_DOCK_H); },
    /** the strip a panel keeps while shrunk, in px (the whole width) */
    fdBarRect(which) { const H = innerHeight; return which === 'now' ? { l: 0, r: innerWidth, t: 0, b: this.FD_NOW_MIN } : { l: 0, r: innerWidth, t: H - this.FD_DOCK_MIN, b: H }; },
    fdIn(r, x, y) { return x != null && x >= r.l && x <= r.r && y >= r.t && y <= r.b; },
    /** what may lie over a shrunk strip (a side panel, its scrim, the palette, a menu): a press there is theirs, not
     *  the strip's */
    FD_OVER: ['fd-panel', 'fd-scrim', 'fd-pal-back', 'rb-menu', 'menu'],
    fdOver(t) { return !!(t && t.closest && this.FD_OVER.some(k => t.closest('.' + k))); },
    fdOnBar(t) { return !!(t && t.closest && (t.closest('.fd-now') || t.closest('.fd-dock'))); },
    /** shrink (min) or bring back a panel: a class on the body (wspc.css sets --fd-now / --fd-dock, so the panel, the
     *  home page and the side panels follow) and the windows laid out again against it. Nothing to shrink with no open
     *  window. e: the event that shrank it — the mouse must leave the strip before coming back onto it restores it. */
    fdBarMin(which, min, e) {
      min = !!min;
      if (!this.fdMin || this.hub !== 'dashboard') this.fdMin = { now: false, dock: false };
      if (this.hub !== 'dashboard' || this.fdMin[which] === min || (min && (!this.fdShown() || !this.fdHideOn()))) return;
      this.fdMin = Object.assign({}, this.fdMin, { [which]: min });
      document.body.classList.toggle('fd-' + which + '-min', min);
      if (min) this.fdAway = Object.assign({}, this.fdAway, { [which]: !(e && this.fdIn(this.fdBarRect(which), e.clientX, e.clientY)) });
      this.dashLayout();
      if (this.fdFloat()) this.fitMax(); // a maximised floating window follows the area
      if (this.chrome) { for (const h of this.chrome.querySelectorAll('.dash-split')) h.remove(); this.dashSplitter(this.chrome); }
    },
    /** a window is on screen (not the home page: no window at all, or every one minimised or put away); without one the
     *  now panel and dock always stay open, as there is nothing for them to make room for */
    fdShown() { const w = this.dashCur; return !!w && !w.min && !w.fdStash && this.wins.includes(w); },
    fdBarAll(min, e) { this.fdBarMin('now', min, e); this.fdBarMin('dock', min, e); },
    /** the open window whose title bar (.tb) t is in, or null */
    fdTitleWin(t) { const tb = t && t.closest ? t.closest('.tb') : null; return tb ? this.wins.find(w => w.el && w.el.contains(tb)) || null : null; },
    fdOnTitle(t) { return !!this.fdTitleWin(t); },
    /** a window's title bar hides and brings back the panels — every window's while tiling. With the floating window
     *  manager: a maximised one's always; one that is not maximised only when the press moved less than fdTitleMove()
     *  px from where it went down to where it came up (moved; a drag that moves the window is no trigger); never the click
     *  that follows a double tap that maximised or restored the window (tapMaxAt, 600 ms) */
    fdTitleTrigger(w, moved) {
      if (!this.fdFloat()) return true;
      if (Date.now() - (w.tapMaxAt || 0) <= 600) return false;
      return !!w.max || (+moved || 0) < this.fdTitleMove();
    },
    /** the triggers (prefs-free, flat dashboard only):
     *  - shrink: a click anywhere on a panel, its buttons included (the button's own click first, then this; a click
     *    from the keyboard too) shrinks that panel; a click or an input anywhere outside the two panels (the windows,
     *    the home page, the side panels, the palette, a menu; a press in an app page, which takes the focus into its
     *    frame) shrinks both. An input: any key but a modifier alone (Shift, Ctrl, Alt, Meta), and the input event
     *    (pasting, typing by IME or the on-screen keyboard).
     *  - bring back: a click on a window's title bar while a panel is shrunk (see fdBarWatch; with the floating window
     *    manager a title bar that is not maximised only when the press did not move fdTitleMove() px or more, fdTitleTrigger), a press on a shrunk strip (that press and its click then do nothing else), the mouse leaving the
     *    strip and coming back onto it, no window on screen (renderDash; fdShown), or keyboard focus coming into the panel. */
    fdBar(el, which) {
      // a click anywhere in the panel, buttons and keyboard clicks included, shrinks it once the button has done its job;
      // if a button stops the click before it reaches the panel, the timer catches it after the click is over
      el.addEventListener('click', e => { setTimeout(() => { if (this.fdBarDone !== e) this.fdBarMin(which, true, e); }, 0); }, true);
      el.addEventListener('click', e => { this.fdBarDone = e; this.fdBarMin(which, true, e); });
      el.addEventListener('focusin', e => { let kb = true; try { kb = e.target.matches(':focus-visible'); } catch (_) {} if (kb) this.fdBarMin(which, false); });
    },
    fdBarWatch() {
      if (this.fdBarWatching) return;
      this.fdBarWatching = true;
      this.fdAway = { now: false, dock: false };
      let swallow = false, press = null; // press: the last press on a title bar { id, x, y, d } — d: how far it moved, down to up
      const on = () => this.hub === 'dashboard';
      const outside = t => !this.fdOnBar(t);
      document.addEventListener('pointerdown', e => {
        swallow = false;
        if (!on()) return;
        press = this.fdTitleWin(e.target) ? { id: e.pointerId, x: e.clientX, y: e.clientY, d: null } : null;
        let back = false;
        for (const which of ['now', 'dock']) {
          if (!this.fdMin[which] || !this.fdIn(this.fdBarRect(which), e.clientX, e.clientY) || this.fdOver(e.target)) continue;
          this.fdBarMin(which, false); back = true;
        }
        if (back) { swallow = true; e.preventDefault(); e.stopPropagation(); }
      }, true);
      // where a press on a title bar came up (the window's own drag captures the pointer; its events still pass here)
      document.addEventListener('pointerup', e => { if (press && press.id === e.pointerId && press.d === null) press.d = Math.hypot(e.clientX - press.x, e.clientY - press.y); }, true);
      document.addEventListener('pointercancel', e => { if (press && press.id === e.pointerId) press = null; }, true);
      document.addEventListener('click', e => {
        const moved = press && press.d !== null ? press.d : 0; press = null; // a click with no press (the keyboard) did not move
        if (swallow) { swallow = false; e.preventDefault(); e.stopPropagation(); return; }
        if (!on()) return;
        // a window's title bar (its icon, name and buttons included): with a panel shrunk, a click there brings both
        // back instead of shrinking them (the button still does its job); the second click of a double-click does nothing.
        // With the floating window manager the title bar of a window that is not maximised is a trigger only when the
        // press came up less than fdTitleMove() px from where it went down: a drag that moves the window neither shrinks
        // the panels nor brings them back (fdTitleTrigger); there the second click of a double-click (which maximises or
        // restores the window) does nothing either way
        const tw = this.fdTitleWin(e.target);
        if (tw) {
          if (!this.fdTitleTrigger(tw, moved)) return;
          if (this.fdFloat() && e.detail > 1) return;
          if (this.fdMin.now || this.fdMin.dock) this.fdBarAll(false);
          else if (!(e.detail > 1)) this.fdBarAll(true, e);
          return;
        }
        if (outside(e.target)) this.fdBarAll(true, e);
      }, true);
      const input = e => { if (on() && outside(e.target) && !this.fdOnTitle(e.target)) this.fdBarAll(true); }; // a title bar's own keys go by its click
      document.addEventListener('keydown', e => { if (!['Shift', 'Control', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'Fn', 'OS'].includes(e.key)) input(e); }, true);
      document.addEventListener('input', input, true);
      document.addEventListener('pointermove', e => {
        if (!on() || e.pointerType !== 'mouse') return;
        for (const which of ['now', 'dock']) {
          if (!this.fdMin[which]) continue;
          if (!this.fdIn(this.fdBarRect(which), e.clientX, e.clientY)) this.fdAway[which] = true;
          else if (this.fdAway[which]) this.fdBarMin(which, false);
        }
      }, true);
      addEventListener('blur', () => setTimeout(() => { // a press in an app page (a frame): a click outside
        const a = document.activeElement;
        if (on() && a && a.tagName === 'IFRAME' && this.wins.some(w => w.el.contains(a))) this.fdBarAll(true);
      }, 0));
    },
    /** the flat dashboard's page under the windows: the home (⌂) or the widget desktop (▦, fdDesk; griddesk.js draws it
     *  through hooks.fdDeskShow, its layouts kept in the workspace's desktop/flat/ folder) — shown when no window is.
     *  redraw: draw the home again (as dashShow always did) */
    fdDesk: false,
    fdHomes(redraw) {
      const page = this.fdFloat() || !this.dashCur; // floating windows: the page always lies under them
      const desk = this.hub === 'dashboard' && this.fdDesk && page;
      if (this.homeEl) { const was = this.homeEl.hidden; this.homeEl.hidden = !page || desk; if (!this.homeEl.hidden && (redraw || was) && this.hooks.dashHome) this.hooks.dashHome(this.homeEl); }
      if (this.fdDeskEl) { const was = this.fdDeskEl.hidden; this.fdDeskEl.hidden = !desk; if (desk && was && this.hooks.fdDeskShow) this.hooks.fdDeskShow(this.fdDeskEl); }
    },
    /** go to the home page (desk false) or the widget desktop (desk true), the windows out of view */
    fdShowPage(desk) { this.fdDesk = !!desk; this.fdClose(); this.dashShow(null); this.changed(); },
    fdShowDesk() { this.fdShowPage(true); },
    fdTip() { return this.FD_TIPS[Math.floor(Date.now() / 60000) % this.FD_TIPS.length]; },
    fdPanel: null,
    renderDash(c, clock, st) {
      if (!this.homeEl) { this.homeEl = $('div', 'dash-home'); this.homeEl.hidden = true; this.desktop.append(this.homeEl); }
      if (!this.fdDeskEl) { this.fdDeskEl = $('div', 'fd-desk'); this.fdDeskEl.hidden = true; this.fdDeskEl.setAttribute('role', 'region'); this.fdDeskEl.setAttribute('aria-label', _t('바탕 화면')); this.desktop.append(this.fdDeskEl); }
      this.fdHomes(false);
      const cur = this.dashCur, pro = this.fdPro(), shownWins = this.fdWins(), float = this.fdFloat(), page = float || !cur;
      this.fdBarWatch();
      if (!this.fdShown()) { this.fdBarMin('now', false); this.fdBarMin('dock', false); } // no window on screen: both stay open
      if (cur && cur !== this.fdLast) { if (this.fdLast && this.wins.includes(this.fdLast)) this.fdPrev = this.fdLast; this.fdLast = cur; } // Alt+` goes back
      const btn = (cls, icon, label, title, fn, on) => {
        const b = $('button', 'dash-btn' + (cls ? ' ' + cls : '') + (on ? ' on' : ''), `<span class="i">${esc(icon)}</span>` + (label ? `<span class="l">${esc(label)}</span>` : ''));
        b.type = 'button'; b.title = title; b.setAttribute('aria-label', title); b.onclick = fn; return b;
      };

      // top: the now panel
      const now = $('div', 'dash-top fd-now'), right = $('div', 'fd-now-r');
      now.setAttribute('role', 'region'); now.setAttribute('aria-label', _t('now 패널'));
      const title = $('div', 'dash-title', cur ? `<span class="i">${esc(cur.icon)}</span> ${esc(cur.title)}` : `<span class="i">◆</span> ${esc(st && st.ws ? st.ws : 'wspc')}`);
      title.title = cur ? cur.title : (st && st.ws) || 'wspc';
      // pro: the command palette's field takes the tip's place
      const tip = pro ? btn('fd-palbtn', '⌕', _t('찾기·명령'), _t('명령 팔레트 — 엔트리, 앱, 창, 리본 명령, 워크스페이스 (Ctrl+K)'), () => this.fdPalOpen())
        : $('div', 'fd-tip', esc(this.fdTip()));
      if (pro) tip.append($('kbd', 'fd-kbd', 'Ctrl K'));
      right.append(clock());
      if (pro && cur && !float && this.dashPair.length === 2) right.append(btn('fd-nbtn', '⇄', '', _t('두 창 자리 바꾸기') + ' (Alt+X)', () => this.fdSwap()));
      if (cur) right.append(btn('fd-nbtn', '_', '', _t('창 최소화') + (pro ? ' (Alt+M)' : ''), () => this.minimize(cur)), btn('fd-nbtn', '×', '', _t('창 닫기') + (pro ? ' (Alt+W)' : ''), () => this.close(cur)));
      now.append(title, tip, right);
      this.fdBar(now, 'now');
      c.append(now);

      // bottom: the dock
      const dock = $('div', 'fd-dock'), wins = $('div', 'fd-dwins');
      dock.setAttribute('role', 'toolbar'); dock.setAttribute('aria-label', _t('독'));
      const dname = (w, k) => w.title + (w.min ? (' (' + _t('최소화됨') + ')') : '') + (w.ribbonOff ? (' · ' + _t('리본 숨김')) : '') + (pro && k < 9 ? ` (Alt+${k + 1})` : '');
      for (const [k, w] of shownWins.entries()) {
        const shown = float ? !w.min : !!cur && this.dashPair.includes(w);
        // a click on the selected window hides or shows its ribbon; in pro mode a click always brings the window up
        // (the ribbon: Alt+R, the menu)
        const d = btn('fd-dwin' + (shown && w !== cur ? ' vis' : '') + (w.min ? ' min' : '') + (w.ribbonOff ? ' noribbon' : ''), w.icon, w.title, dname(w, k), () => {
          if (w !== cur || w.min || pro) return this.focus(w);
          if (!this.hasRibbon(w)) return;
          this.setRibbon(w);
          d.classList.toggle('noribbon', !!w.ribbonOff); d.title = dname(w, k); d.setAttribute('aria-label', dname(w, k));
        }, w === cur);
        if (w === cur) d.setAttribute('aria-current', 'true');
        const menu = (x, y) => this.menu(x, y, [
          ...(this.hasRibbon(w) ? [{ label: (w.ribbonOff ? '▤  ' + _t('리본 보이기') : '▭  ' + _t('리본 숨기기')), fn: () => { this.setRibbon(w); this.renderChrome(); } }] : []),
          ...(w.min ? [{ label: '▢  ' + _t('보이기'), fn: () => this.focus(w) }] : [{ label: '_  ' + _t('창 최소화'), fn: () => this.minimize(w) }]),
          { label: '×  ' + _t('창 닫기'), fn: () => this.close(w) }], w.title);
        d.addEventListener('contextmenu', e => { e.preventDefault(); menu(e.clientX, e.clientY); });
        let hold = null;
        d.addEventListener('pointerdown', e => { if (e.pointerType === 'mouse') return; hold = setTimeout(() => { hold = 'done'; const r = d.getBoundingClientRect(); menu(r.left, r.top - 8); }, 550); });
        const stop = () => { if (hold && hold !== 'done') clearTimeout(hold); };
        d.addEventListener('pointerup', stop); d.addEventListener('pointercancel', stop); d.addEventListener('pointerleave', stop);
        d.addEventListener('click', e => { if (hold === 'done') { hold = null; e.stopImmediatePropagation(); e.preventDefault(); } }, true);
        wins.append(d);
      }
      if (!shownWins.length) wins.append($('span', 'fd-dempty', _t('열린 창이 없습니다')));
      dock.append(btn('fd-dbtn', '☰', '', _t('dash — 앱, 열린 창, 워크스페이스, 허브'), () => this.fdToggle('left'), this.fdPanel === 'left'),
        btn('fd-dbtn', '⌂', '', _t('홈'), () => this.fdShowPage(false), page && !this.fdDesk),
        btn('fd-dbtn fd-deskbtn', '▦', '', _t('바탕 화면 — 위젯을 놓는 곳'), () => this.fdShowPage(true), page && this.fdDesk), wins,
        btn('fd-dbtn', '⚙', '', _t('설정 — 테마, 창 배치, 배경, 언어'), () => this.fdToggle('right'), this.fdPanel === 'right'));
      this.fdBar(dock, 'dock');
      c.append(dock);
      this.dashLayout();
      this.dashSplitter(c);

      // left / right: the side panels
      if (!this.fdPanel) return;
      const side = this.fdPanel, scrim = $('div', 'fd-scrim'), pnl = $(side === 'left' ? 'nav' : 'div', 'fd-panel ' + side + (side === 'left' ? ' dash-side' : ' fd-set')), pbody = $('div', 'fd-pbody');
      pnl.setAttribute('aria-label', side === 'left' ? 'dash' : _t('설정'));
      scrim.onclick = () => this.fdClose();
      const head = $('div', 'fd-phead', `<b>${side === 'left' ? '◆ dash' : ('⚙ ' + esc(_t('설정')))}</b>`);
      const x = $('button', 'fd-pclose', '×'); x.type = 'button'; x.title = _t('닫기'); x.setAttribute('aria-label', _t('닫기')); x.onclick = () => this.fdClose();
      head.append(x); pnl.append(head, pbody);
      if (side === 'left') this.fdDash(pbody, st);
      else if (this.hooks.dashPanel) this.hooks.dashPanel(pbody);
      c.append(scrim, pnl);
      if (this.fdScroll) pbody.scrollTop = this.fdScroll;
      pbody.addEventListener('scroll', () => { this.fdScroll = pbody.scrollTop; });
      const open = () => { pnl.classList.add('open'); scrim.classList.add('open'); };
      if (this.fdShut) return; // sliding out
      if (this.fdOpening) { this.fdOpening = false; void pnl.offsetWidth; requestAnimationFrame(open); } else open();
    },
    /** the flat dashboard's dash panel: home, the open windows, the apps, the workspaces, the settings app, the hubs */
    fdDash(body, st) {
      const item = (icon, label, on, fn, extra) => {
        const d = $('div', 'dash-item' + (on ? ' on' : ''), `<span class="i">${esc(icon)}</span><span class="l">${esc(label)}</span>`);
        d.title = label; d.tabIndex = 0; d.setAttribute('role', 'button');
        d.onclick = () => { this.fdClose(); fn(); };
        d.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); d.onclick(); } };
        if (extra) d.append(extra); return d;
      };
      const sec = t => $('div', 'dash-sec', `<span class="l">${esc(t)}</span>`);
      const page = this.fdFloat() || !this.dashCur; // floating windows: the page always lies under them
      body.append(item('⌂', _t('홈'), page && !this.fdDesk, () => this.fdShowPage(false)),
        item('▦', _t('바탕 화면'), page && this.fdDesk, () => this.fdShowPage(true)));
      const open = this.fdWins();
      if (open.length) {
        body.append(sec(_t('열린 창')));
        for (const w of open) {
          const x = $('b', 'dash-x', '×'); x.title = _t('닫기'); x.onclick = e => { e.stopPropagation(); this.close(w); };
          const d = item(w.icon, w.title, w === this.dashCur, () => this.focus(w), x);
          if (this.dashCur && w !== this.dashCur && (this.fdFloat() ? !w.min : this.dashPair.includes(w))) d.classList.add('vis');
          body.append(d);
        }
      }
      // pro: the entries opened lately in this workspace (hooks.recentEntries)
      const recent = this.fdPro() && this.hooks.recentEntries ? this.hooks.recentEntries().slice(0, 8) : [];
      if (recent.length) {
        body.append(sec(_t('최근 연 엔트리')));
        for (const r of recent) body.append(item(r.icon || '📄', r.name, false, () => this.hooks.openEntry(r.id)));
      }
      body.append(sec(_t('앱')));
      const grid = $('div', 'fd-apps');
      for (const l of this.launchers) { const a = $('button', 'fd-app', `<span class="g">${esc(l.icon)}</span><span class="l">${esc(l.label)}</span>`); a.type = 'button'; a.title = l.label; a.onclick = () => { this.fdClose(); l.fn(); }; grid.append(a); }
      body.append(grid);
      if (this.hooks.workspaces) {
        body.append(sec(_t('워크스페이스')));
        const list = $('div', 'fd-wslist');
        const draw = () => {
          list.innerHTML = '';
          const ws = this.fdWs;
          if (!ws) { list.append($('div', 'fd-empty', (_t('불러오는 중') + '…'))); return; }
          if (ws.error) { list.append($('div', 'fd-empty', _t('목록을 불러오지 못했습니다'))); return; }
          const here = this.hooks.currentWorkspace ? this.hooks.currentWorkspace() : null;
          for (const w of ws) { const on = w.id === here; list.append(item(on ? '●' : '○', w.name, on, () => { if (!on) this.fdUseWorkspace(w.id); })); }
        };
        draw();
        body.append(list);
        if (this.fdOpening || !this.fdWs) // read again each time the panel opens
          Promise.resolve(this.hooks.workspaces()).then(l => { this.fdWs = l; }, () => { this.fdWs = { error: true }; }).then(() => { if (body.isConnected) draw(); });
      }
      if (this.hooks.dashSettings) { body.append(sec(_t('설정'))); body.append(item('⚙', _t('대시보드 설정'), false, () => this.hooks.dashSettings())); }
      body.append(sec(_t('허브')));
      const hubs = $('div', 'fd-seg');
      for (const h of Object.keys(HUBS)) { const b = $('button', h === this.hub ? 'on' : '', esc(HUB_KO[h])); b.type = 'button'; b.setAttribute('aria-pressed', h === this.hub ? 'true' : 'false'); b.onclick = () => { if (h !== this.hub) { this.fdPanel = null; this.setHub(h); } }; hubs.append(b); }
      body.append(hubs);
    },
    fdToggle(side) {
      if (this.fdPanel === side && !this.fdShut) return this.fdClose();
      clearTimeout(this.fdTimer); this.fdShut = false;
      if (this.fdPanel !== side) this.fdScroll = 0;
      this.fdOpening = this.fdPanel !== side; this.fdPanel = side; this.renderChrome();
    },
    fdClose() {
      if (!this.fdPanel || this.fdShut) return;
      this.fdShut = true;
      const p = this.chrome && this.chrome.querySelector('.fd-panel'), s = this.chrome && this.chrome.querySelector('.fd-scrim');
      if (p) p.classList.remove('open'); if (s) s.classList.remove('open');
      this.fdTimer = setTimeout(() => { this.fdShut = false; this.fdPanel = null; this.renderChrome(); }, 220);
    },
    /* ---------- flat dashboard: pro mode (prefs.dashboard.pro, fdPro; the settings panel turns it on) ----------
     * For long working sessions: less hunting with the mouse and less to set up again after switching work.
     *  - the command palette (fdPal*, Ctrl+K or the now panel's field): one box for the open windows (@), the apps and
     *    commands (>: the dashboard's own, and the selected window's ribbon items — the same items as its dropdowns),
     *    the workspace's entries (/) and the workspaces (#); with nothing typed it shows the recent entries
     *  - shortcuts (fdKey): Alt+1…9 the dock's windows, Alt+` the window before, Alt+0 home and back, Alt+O the other
     *    window of the pair, Alt+X swap the two, Alt+R the ribbon, Alt+M minimise, Alt+W close
     *  - workspace contexts (fdUseWorkspace): switching workspace from the dash panel or the palette puts the open windows
     *    and their layout away for the workspace they belong to, and brings back the ones kept for the workspace switched
     *    to (kept while the page is open; leaving pro mode or the hub gives them back, minimised)
     *  - the dock always brings a window up (the ribbon: Alt+R or the window's menu); the now panel swaps the pair (⇄)
     *  - the dash panel lists the entries opened lately (desk.js hooks.recentEntries) */
    /** the open windows the flat dashboard lists: not those put away for another workspace */
    fdWins() { return this.wins.filter(w => !w.fdStash); },
    /** pro: swap the two shown windows */
    fdSwap() { if (this.dashPair.length !== 2 || this.fdFloat()) return; this.dashPair.reverse(); this.dashLayout(); this.changed(); },
    /** pro: select the other window of the pair */
    fdOther() {
      const o = this.fdFloat() ? this.visible().filter(w => !w.fdStash && w !== this.dashCur).sort((a, b) => b.el.style.zIndex - a.el.style.zIndex)[0] // floating: the next window down
        : this.dashCur && this.dashPair.find(w => w !== this.dashCur);
      if (o) this.focus(o);
    },
    /** pro: switch workspace keeping each workspace's windows apart (without pro mode: hooks.useWorkspace as is) */
    fdUseWorkspace(id) {
      const from = this.hooks.currentWorkspace ? this.hooks.currentWorkspace() : null;
      if (!this.fdPro() || !from || id === from) return this.hooks.useWorkspace(id);
      const keep = this.wins.filter(w => !w.fdStash && !w.dashOnly);
      this.fdCtx = this.fdCtx || {};
      this.fdCtx[from] = { pair: this.dashPair.filter(w => keep.includes(w)), cur: keep.includes(this.dashCur) ? this.dashCur : null };
      for (const w of keep) { w.fdStash = from; w.fdWasMin = !!w.min; w.min = true; w.el.classList.add('hidden'); }
      this.focused = null; this.dashPair = []; this.dashShow(null); this.changed();
      return Promise.resolve(this.hooks.useWorkspace(id)).then(() => this.fdRestore(this.hooks.currentWorkspace()));
    },
    /** bring back the windows kept for a workspace, in their layout */
    fdRestore(ws) {
      const back = this.wins.filter(w => w.fdStash && w.fdStash === ws), ctx = (this.fdCtx || {})[ws];
      if (this.fdCtx) delete this.fdCtx[ws];
      for (const w of back) { delete w.fdStash; w.min = !!w.fdWasMin; delete w.fdWasMin; if (!w.min) w.el.classList.remove('hidden'); }
      if (this.hub !== 'dashboard' || !back.length) { this.changed(); return; }
      this.dashPair = ((ctx && ctx.pair) || []).filter(w => back.includes(w) && !w.min);
      const cur = ctx && (this.dashPair.includes(ctx.cur) || (this.fdFloat() && back.includes(ctx.cur) && !ctx.cur.min)) ? ctx.cur : this.dashPair[0];
      this.focused = null;
      if (cur) this.focus(cur); else this.dashShow(null);
      this.dashLayout(); this.changed();
    },
    /** give back every window put away (as minimised windows): pro mode off, or another hub */
    fdUnstash() {
      for (const w of this.wins) if (w.fdStash) { delete w.fdStash; delete w.fdWasMin; w.min = true; w.el.classList.add('hidden'); }
      this.fdCtx = null;
    },
    /** pro: the keyboard (capture phase, so an app's own keys come after; nothing happens outside pro mode) */
    fdKey(e) {
      if (!this.fdPro()) return;
      const ctrl = e.ctrlKey || e.metaKey;
      if (ctrl && !e.altKey && !e.shiftKey && e.code === 'KeyK') { e.preventDefault(); e.stopPropagation(); if (this.fdPalEl) this.fdPalClose(); else this.fdPalOpen(); return; }
      if (!e.altKey || ctrl || e.shiftKey) return;
      const cur = this.dashCur, list = this.fdWins();
      const act = {
        Backquote: () => { const p = this.fdPrev; if (p && p !== cur && list.includes(p)) this.focus(p); },
        Digit0: () => { if (cur) { this.fdHomeFrom = cur; this.dashShow(null); this.changed(); } else if (this.fdHomeFrom && list.includes(this.fdHomeFrom)) this.focus(this.fdHomeFrom); },
        KeyO: () => this.fdOther(),
        KeyX: () => this.fdSwap(),
        KeyR: () => { if (cur && this.hasRibbon(cur)) { this.setRibbon(cur); this.renderChrome(); } },
        KeyM: () => { if (cur) this.minimize(cur); },
        KeyW: () => { if (cur) this.close(cur); },
      }[e.code] || (/^Digit[1-9]$/.test(e.code) ? () => { const w = list[+e.code.slice(5) - 1]; if (w) this.focus(w); } : null);
      if (!act) return;
      e.preventDefault(); e.stopPropagation(); act();
    },
    /** pro: what the palette can find: [{ group, icon, label, hint, run }] (entries and workspaces from the hooks) */
    fdPalItems() {
      const out = [], cur = this.dashCur, add = (group, icon, label, hint, run) => out.push({ group, icon, label, hint: hint || '', run });
      for (const [k, w] of this.fdWins().entries()) add('@', w.icon, w.title, (w === cur ? _t('선택된 창') : w.min ? _t('최소화됨') : '') + (k < 9 ? `  Alt+${k + 1}` : ''), () => this.focus(w));
      add('>', '⌂', _t('홈'), 'Alt+0', () => this.fdShowPage(false));
      add('>', '▦', _t('바탕 화면'), '', () => this.fdShowPage(true));
      if (this.fdFloat()) { if (this.visible().filter(w => !w.fdStash).length > 1) add('>', '⇥', _t('다른 창으로'), 'Alt+O', () => this.fdOther()); }
      else if (this.dashPair.length === 2) { add('>', '⇄', _t('두 창 자리 바꾸기'), 'Alt+X', () => this.fdSwap()); add('>', '⇥', _t('다른 창으로'), 'Alt+O', () => this.fdOther()); }
      if (cur) {
        if (this.hasRibbon(cur)) add('>', '▤', cur.ribbonOff ? _t('리본 보이기') : _t('리본 숨기기'), 'Alt+R', () => { this.setRibbon(cur); this.renderChrome(); });
        add('>', '_', _t('창 최소화'), 'Alt+M', () => this.minimize(cur));
        add('>', '×', _t('창 닫기'), 'Alt+W', () => this.close(cur));
        // the selected window's ribbon: the same items its dropdown menus show
        for (const bar of Array.from(cur.body ? cur.body.querySelectorAll('.ribbon') : [])) for (const o of this.rbItems(bar)) {
          if (o.hidden || o.style.display === 'none' || o.disabled) continue;
          const gb = Array.from(bar.querySelectorAll('.rb-g')).find(g => g.dataset.g === o.dataset.rg); // its group button, for a menu the app opens under it
          add('>', '▸', `${o.dataset.rg} › ${this.rbLabel(o)}`, cur.title, () => {
            if (gb) this.rbPick(o, gb); else o.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window, detail: 1 }));
          });
        }
      }
      for (const l of this.launchers) add('>', l.icon, l.label, _t('앱'), () => l.fn());
      add('>', '◆', _t('dash 패널 열기'), '', () => this.fdToggle('left'));
      add('>', '⚙', _t('설정 패널 열기'), '', () => this.fdToggle('right'));
      if (this.hooks.dashSettings) add('>', '⚙', _t('대시보드 설정'), '', () => this.hooks.dashSettings());
      add('>', '◇', _t('프로 모드 끄기'), '', () => this.setDashPro(false));
      for (const e of (this.hooks.entries ? this.hooks.entries() : [])) add('/', e.icon || '📄', e.name, e.meta, () => this.hooks.openEntry(e.id));
      const here = this.hooks.currentWorkspace ? this.hooks.currentWorkspace() : null;
      for (const w of (Array.isArray(this.fdWs) ? this.fdWs : [])) if (w.id !== here) add('#', '○', w.name, _t('워크스페이스로 전환'), () => this.fdUseWorkspace(w.id));
      return out;
    },
    /** pro: the matches for what was typed (a leading @ > / # keeps to that group); nothing typed: the recent entries,
     *  the open windows, then the dashboard's commands */
    fdPalMatch(q) {
      const all = this.fdPalItems(), G = { '@': _t('열린 창'), '>': _t('명령'), '/': _t('엔트리'), '#': _t('워크스페이스'), r: _t('최근 연 엔트리') };
      let only = null; q = String(q || '');
      if (/^[@>/#]/.test(q)) { only = q[0]; q = q.slice(1); }
      q = q.trim().toLowerCase();
      let hits;
      if (!q) {
        const recent = only ? [] : (this.hooks.recentEntries ? this.hooks.recentEntries() : []).slice(0, 6).map(r => ({ group: 'r', icon: r.icon || '📄', label: r.name, hint: r.meta || '', run: () => this.hooks.openEntry(r.id) }));
        hits = recent.concat(all.filter(i => only ? i.group === only : (i.group === '@' || (i.group === '>' && i.icon !== '▸' && !this.launchers.some(l => l.label === i.label)))));
      } else {
        const words = q.split(/\s+/);
        hits = all.filter(i => (!only || i.group === only) && words.every(w => (i.label + ' ' + i.hint).toLowerCase().indexOf(w) >= 0))
          .map(i => ({ i, s: i.label.toLowerCase().startsWith(words[0]) ? 0 : 1 }))
          .sort((a, b) => a.s - b.s).map(x => x.i);
      }
      const per = {}; hits = hits.filter(i => (per[i.group] = (per[i.group] || 0) + 1) <= (only ? 50 : 8)).slice(0, 60);
      return hits.map(i => Object.assign({ head: G[i.group] }, i));
    },
    fdPalOpen() {
      if (!this.fdPro()) return;
      this.fdPalClose(); this.closeMenu();
      if (this.fdPanel) { clearTimeout(this.fdTimer); this.fdPanel = null; this.fdShut = false; this.renderChrome(); }
      if (this.hooks.workspaces && !Array.isArray(this.fdWs)) Promise.resolve(this.hooks.workspaces()).then(l => { this.fdWs = l; if (this.fdPalEl) this.fdPalDraw(); }, () => {});
      const back = $('div', 'fd-pal-back'), box = $('div', 'fd-pal'), inp = $('input', 'fd-pal-in'), list = $('div', 'fd-pal-list');
      box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', _t('명령 팔레트'));
      inp.type = 'text'; inp.placeholder = _t('찾을 것 입력 — @ 창, > 명령, / 엔트리, # 워크스페이스');
      inp.setAttribute('role', 'combobox'); inp.setAttribute('aria-expanded', 'true'); inp.setAttribute('aria-controls', 'fd-pal-list'); inp.setAttribute('aria-label', _t('명령 팔레트'));
      list.id = 'fd-pal-list'; list.setAttribute('role', 'listbox');
      box.append(inp, list, $('div', 'fd-pal-foot', esc(_t('↑↓ 고르기 · Enter 실행 · Esc 닫기'))));
      back.append(box); document.body.append(back);
      back.addEventListener('mousedown', e => { if (e.target === back) this.fdPalClose(); });
      inp.addEventListener('input', () => { this.fdPalSel = 0; this.fdPalDraw(); });
      inp.addEventListener('keydown', e => {
        const n = this.fdPalHits ? this.fdPalHits.length : 0;
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (n) { this.fdPalSel = (this.fdPalSel + (e.key === 'ArrowDown' ? 1 : n - 1)) % n; this.fdPalDraw(true); } }
        else if (e.key === 'Enter') { e.preventDefault(); this.fdPalRun(this.fdPalSel); }
        else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); this.fdPalClose(); }
      });
      this.fdPalEl = back; this.fdPalIn = inp; this.fdPalList = list; this.fdPalSel = 0;
      this.fdPalDraw();
      inp.focus();
    },
    fdPalDraw(keepList) {
      const list = this.fdPalList; if (!list) return;
      if (!keepList) this.fdPalHits = this.fdPalMatch(this.fdPalIn.value);
      const hits = this.fdPalHits; this.fdPalSel = Math.min(this.fdPalSel || 0, Math.max(0, hits.length - 1));
      list.innerHTML = '';
      let head = null;
      hits.forEach((h, k) => {
        if (h.head !== head) { head = h.head; list.append($('div', 'fd-pal-h', esc(head))); }
        const it = $('div', 'fd-pal-it' + (k === this.fdPalSel ? ' on' : ''), `<span class="i">${esc(h.icon)}</span><span class="l">${esc(h.label)}</span><span class="h">${esc(h.hint)}</span>`);
        it.id = 'fd-pal-' + k; it.setAttribute('role', 'option'); it.setAttribute('aria-selected', k === this.fdPalSel ? 'true' : 'false');
        it.addEventListener('mousedown', e => e.preventDefault());
        it.addEventListener('click', () => this.fdPalRun(k));
        list.append(it);
        if (k === this.fdPalSel && it.scrollIntoView) it.scrollIntoView({ block: 'nearest' });
      });
      if (!hits.length) list.append($('div', 'fd-pal-none', esc(_t('찾은 것이 없습니다'))));
      if (this.fdPalIn) this.fdPalIn.setAttribute('aria-activedescendant', hits.length ? 'fd-pal-' + this.fdPalSel : '');
    },
    fdPalRun(k) {
      const h = this.fdPalHits && this.fdPalHits[k]; if (!h) return;
      this.fdPalClose();
      try { h.run(); } catch (err) { console.error(err); }
    },
    fdPalClose() {
      if (!this.fdPalEl) return;
      this.fdPalEl.remove(); this.fdPalEl = this.fdPalIn = this.fdPalList = null; this.fdPalHits = null;
    },
    /**
     * Modern dashboard hub: four sliding popup panels over the wallpaper, around the home page or the tiled windows.
     *  - top — the "now" panel (.mo-now): a thin strip meant to stay out. It takes over the selected window's title bar:
     *    the icon and name at its left end, minimise and close at its right end. No tile shows a title bar, selected or
     *    not: a press anywhere in a tile selects it (a cover takes the first press on a tile whose page is a frame); the
     *    space in the middle holds a short encouraging line or a feature tip (MO_TIPS, a new one each minute).
     *  - bottom — the dock (.mo-dock), 1.5 × the now panel's height: the open windows as icons (a hover or a long press
     *    shows the name) between the buttons of the left and the right panel.
     *  Both are shown to begin with. A click anywhere on one (its buttons too, which still do their job) slides it off
     *  the screen edge until only half its height stays; a click in its original area, or the mouse leaving that area
     *  and then coming back onto the half that stays, brings it back (moBarHide, moBarWatch). The windows keep their
     *  size either way.
     *  - left — dash (moDash): home, apps, the workspaces, the other hubs.
     *  - right — settings (desk.js hooks.modernSettings): sboard colour theme, light / dark, wallpaper, visual effects.
     * The side panels slide in and out (CSS transitions); a redraw while one is open keeps it open, and its scroll position.
     * The AI companion (odcs-web, wspc/web/companion.js): hooks.nowCompanionEnd(el) fills the now panel's right end
     * (prefs.modern.companionNow), hooks.dashCompanion(el) the top or the bottom of the dash panel
     * (prefs.modern.companionDash: top / bottom / off). hooks.nowCompanion(el, ctx) may still fill the now panel's
     * middle (return true to replace the tip; ctx: { win, ws }); odcs-web leaves the middle to the tips.
     */
    MO_NOW_H: 40, MO_DOCK_H: 60, // the dock is 1.5 × the now panel
    MO_TIPS: [
      _t('오늘도 한 걸음씩, 잘하고 있어요.'),
      _t('작은 진전도 진전이에요. 하나씩 해 봐요.'),
      _t('잠깐 숨 고르고 다시 시작해도 괜찮아요.'),
      _t('좋은 아이디어는 메모해 두면 더 커져요.'),
      _t('팁: 왼쪽 아래 ☰ 버튼은 앱과 워크스페이스가 있는 dash 메뉴를 열어요.'),
      _t('팁: 오른쪽 아래 ◐ 버튼에서 색 테마와 배경 화면을 바꿀 수 있어요.'),
      _t('팁: 독의 아이콘 위에 마우스를 올리거나 길게 누르면 창 이름이 보여요.'),
      _t('팁: 창은 화면에 최대 세 개까지 나란히 놓여요. 창 사이 틈을 끌면 비율이 바뀌어요.'),
      _t('팁: 이 패널이나 독을 누르면 반쯤 숨고, 다시 누르거나 마우스를 뺐다가 다시 올리면 펼쳐져요.'),
      _t('팁: Esc 키로 열려 있는 옆 패널을 닫을 수 있어요.'),
    ],
    moTip() { return this.MO_TIPS[Math.floor(Date.now() / 60000) % this.MO_TIPS.length]; },
    moHid: { now: false, dock: false }, // the now panel / the dock is slid half off the screen (not kept: they open shown)
    /** the band each panel takes: { top, bottom } in px from the screen edges (the now panel and the dock, shown, with
     *  their margins; the same while they are hidden, so the windows keep their size) */
    moBands() {
      const m = innerWidth <= 640 ? 8 : 12;
      return { m, top: m + this.MO_NOW_H, bottom: m + this.MO_DOCK_H };
    },
    renderModern(c, clock, st) {
      if (!this.homeEl) { this.homeEl = $('div', 'dash-home'); this.homeEl.hidden = true; this.desktop.append(this.homeEl); }
      if (!this.deskEl) { this.deskEl = $('div', 'grid-desk'); this.deskEl.hidden = true; this.desktop.append(this.deskEl); }
      const float = this.moFloat();
      const body = document.body;
      body.classList.toggle('mo-float', float);
      body.classList.toggle('mo-desk', this.moArea === 'desk');
      body.classList.toggle('mo-now-hidden', this.moHid.now);
      body.classList.toggle('mo-dock-hidden', this.moHid.dock);
      body.classList.toggle('mo-still', this.modPref().motion === false);
      this.moBarWatch();
      this.tileLayout();
      const cur = float ? (this.focused && !this.focused.min && this.wins.includes(this.focused) ? this.focused : null) : (this.moHome ? null : this.dashCur);
      const btn = (cls, txt, title, fn, on) => { const b = $('button', cls + (on ? ' on' : ''), txt); b.type = 'button'; b.setAttribute('aria-label', title); this.moTipFor(b, () => b.getAttribute('aria-label')); b.onclick = fn; return b; };

      // top: the now panel — left end: the selected window's title (else the workspace's name); middle: a line or a
      // tip (or the companion); right end: the clock, then minimise and close (floating mode: the snap buttons — the
      // window's own title bar minimises and closes it there)
      const now = $('div', 'mo-now'), left = $('div', 'mo-now-l'), msg = $('div', 'mo-now-msg'), right = $('div', 'mo-now-r');
      now.setAttribute('role', 'region'); now.setAttribute('aria-label', _t('now 패널'));
      if (cur) { left.classList.add('cur'); left.innerHTML = `<span class="i">${esc(cur.icon)}</span><span class="t">${esc(cur.title)}</span>`; left.title = cur.title; }
      else left.innerHTML = `<span class="i">◆</span><span class="t">${esc(st && st.ws ? st.ws : 'wspc')}</span>`;
      const filled = this.hooks.nowCompanion ? this.hooks.nowCompanion(msg, { win: cur, ws: st && st.ws }) === true : false;
      if (!filled) { msg.classList.add('tip'); msg.textContent = this.moTip(); }
      right.append(clock());
      if (cur && float) {
        if (innerWidth <= 640) right.append(btn('mo-nbtn snap-menu', '⊞', _t('창 스냅'), e => { e.stopPropagation(); this.menu(e.clientX, e.clientY, this.MO_SNAPS.map(([k, l]) => [l, () => this.snap(cur, k)])); }));
        else { const g = $('span', 'mo-snaps'); g.setAttribute('role', 'group'); g.setAttribute('aria-label', _t('창 스냅'));
          for (const [k, l] of this.MO_SNAPS) { const b = btn('mo-nbtn snap snap-' + k + (cur.snapped === k ? ' on' : ''), '<i></i>', l, () => this.snap(cur, k)); b.dataset.snap = k; g.append(b); }
          right.append(g); }
      } else if (cur) right.append(btn('mo-nbtn', '_', _t('최소화'), () => this.minimize(cur)), btn('mo-nbtn', '×', _t('창 닫기'), () => this.close(cur)));
      if (this.hooks.nowCompanionEnd && this.modPref().companionNow !== false) { const comp = $('span', 'mo-now-comp'); this.hooks.nowCompanionEnd(comp); right.append(comp); } // odcs-web: the right end
      now.append(left, msg, right);
      this.moBar(now, 'now');
      c.append(now);

      // bottom: the dock
      const dock = $('div', 'mo-dock'), wins = $('div', 'mo-dwins');
      dock.setAttribute('role', 'toolbar'); dock.setAttribute('aria-label', _t('독'));
      // a window's icon: its name on hover or a long press; a click on the selected window (on screen) hides or shows
      // that app's ribbon; on any other window (not selected, minimised, off screen) it brings that window up
      const dname = w => w.title + (w.min ? (' (' + _t('최소화됨') + ')') : '') + (w.ribbonOff ? (' · ' + _t('리본 숨김')) : '');
      for (const w of this.wins) {
        const tiled = float ? !w.min : (!this.moHome && !!this.tileFind(w));
        const d = btn('mo-dwin' + (tiled ? ' tiled' : '') + (w.min ? ' min' : '') + (w.ribbonOff ? ' noribbon' : ''), esc(w.icon), dname(w), () => {
          if (float && w.min) { this.restore(w); return; }
          if (w !== cur || w.min || !tiled) return this.focus(w);
          if (!this.hasRibbon(w)) return;
          this.setRibbon(w);
          d.classList.toggle('noribbon', !!w.ribbonOff); d.setAttribute('aria-label', dname(w));
        }, w === cur);
        wins.append(d);
      }
      if (!this.wins.length) wins.append($('span', 'mo-dempty', _t('열린 창이 없습니다')));
      dock.append(btn('mo-dbtn', '☰', _t('dash — 앱, 워크스페이스, 허브'), () => this.moToggle('left'), this.moPanel === 'left'), wins,
        btn('mo-dbtn', '◐', _t('설정 — 색 테마, 모드, 배경 화면, 시각 효과'), () => this.moToggle('right'), this.moPanel === 'right'));
      this.moBar(dock, 'dock');
      c.append(dock);
      this.moCarryPut(c);
      if (!this.moHome && !float) this.tileSplitters(c);

      // left / right: the side panels
      if (!this.moPanel) return;
      const scrim = $('div', 'mo-scrim'), pnl = $('div', 'mo-panel ' + this.moPanel), pbody = $('div', 'mo-pbody');
      scrim.onclick = () => this.moClose();
      const head = $('div', 'mo-phead', `<b>${this.moPanel === 'left' ? '◆ dash' : ('◐ ' + _t('설정'))}</b>`);
      head.append(btn('mo-btn', '×', _t('닫기'), () => this.moClose()));
      pnl.append(head, pbody);
      if (this.moPanel === 'left') this.moDash(pbody, st);
      else if (this.hooks.modernSettings) this.hooks.modernSettings(pbody);
      c.append(scrim, pnl);
      if (this.moScroll) pbody.scrollTop = this.moScroll;
      pbody.addEventListener('scroll', () => { this.moScroll = pbody.scrollTop; });
      const open = () => { pnl.classList.add('open'); scrim.classList.add('open'); };
      if (this.moShut) return; // sliding out
      if (this.moOpening) { this.moOpening = false; void pnl.offsetWidth; requestAnimationFrame(open); } else open();
    },
    /** the now panel or the dock: a click anywhere on it (after a button's own click, which bubbles up to here) slides
     *  it half off the screen; keyboard focus coming in brings it back. A click from the keyboard (Enter, Space:
     *  detail 0) leaves it where it is. */
    moBar(el, which) {
      el.addEventListener('click', e => { if (!this.moHid[which] && e.detail !== 0) this.moBarHide(which, true, e); });
      el.addEventListener('focusin', e => { let kb = true; try { kb = e.target.matches(':focus-visible'); } catch (_) {} if (kb) this.moBarHide(which, false); });
    },
    /** where the now panel ('now') or the dock ('dock') is, in px: full — its place when shown; half — the part that
     *  stays on screen while it is hidden. Across: from the element (a vertical slide does not move it sideways). */
    moBarRect(which, part) {
      const m = this.moBands().m, H = innerHeight, el = this.chrome && this.chrome.querySelector(which === 'now' ? '.mo-now' : '.mo-dock');
      const r = el && el.getBoundingClientRect(), x = r && r.width ? { l: r.left, r: r.right } : { l: 0, r: innerWidth };
      const h = which === 'now' ? this.MO_NOW_H : this.MO_DOCK_H;
      const y = which === 'now' ? (part === 'half' ? [0, h / 2] : part === 'full' ? [m, m + h] : [0, m + h])
        : (part === 'half' ? [H - h / 2, H] : part === 'full' ? [H - m - h, H - m] : [H - m - h, H]);
      return { l: x.l, r: x.r, t: y[0], b: y[1] };
    },
    MO_SLIDE_MS: 260, // the panels' CSS transition (wspc.css .mo-now, .mo-dock)
    /** compute the panels' style now, so that a class change after this slides them from where they are */
    moBarFlush() {
      if (!this.chrome || typeof getComputedStyle !== 'function') return;
      for (const el of this.chrome.querySelectorAll('.mo-now, .mo-dock')) void getComputedStyle(el).transform;
    },
    /** a redraw while a panel slides: note where it is (moCarryPut sets the new panel off from there) */
    moCarryTake() {
      this.moCarry = null;
      if (!this.chrome || typeof getComputedStyle !== 'function' || !(Date.now() - (this.moBarAt || 0) < this.MO_SLIDE_MS + 40)) return;
      const at = {}, now = this.chrome.querySelector('.mo-now'), dock = this.chrome.querySelector('.mo-dock');
      if (now) at.now = getComputedStyle(now).transform;
      if (dock) at.dock = getComputedStyle(dock).transform;
      this.moCarry = at;
    },
    moCarryPut(c) {
      const at = this.moCarry; this.moCarry = null;
      if (!at || typeof getComputedStyle !== 'function') return;
      for (const [which, t] of Object.entries(at)) {
        const el = c.querySelector(which === 'now' ? '.mo-now' : '.mo-dock');
        if (!el || !t) continue;
        el.style.transition = 'none'; el.style.transform = t;
        void getComputedStyle(el).transform; // start from there…
        el.style.transition = ''; el.style.transform = ''; // …and slide on to where the class puts it
      }
    },
    moIn(r, x, y) { return x >= r.l && x <= r.r && y >= r.t && y <= r.b; },
    /** hide (slide half off the screen) or bring back the now panel or the dock: a class on the body, so the panel
     *  moves by its CSS transition and a redraw keeps the state. e: the click that hid it (where the pointer is). */
    moBarHide(which, hide, e) {
      hide = !!hide;
      if (this.moHid[which] === hide) return;
      // a button on the panel may just have drawn the panels anew (minimise, close: changed → renderChrome) and the
      // new panel has no style yet: give it its present place first, or it would start where the class puts it and
      // not slide
      this.moBarFlush();
      this.moBarAt = Date.now();
      this.moHid = Object.assign({}, this.moHid, { [which]: hide });
      document.body.classList.toggle(which === 'now' ? 'mo-now-hidden' : 'mo-dock-hidden', hide);
      if (hide) this.moTipHide();
      // to come back by the mouse, it must first leave the panel's whole area (so the click that hid it does not undo it)
      this.moAway = Object.assign({}, this.moAway, { [which]: !(e && e.clientX != null && this.moIn(this.moBarRect(which, 'both'), e.clientX, e.clientY)) });
    },
    /** listened for once on the document, for both panels while hidden: a press in a panel's original area (or on the
     *  half that stays) brings it back, and that press then does nothing else; the mouse leaving the area and coming
     *  back onto the half that stays brings it back too. And, since the tiles have no title bar: focus going into a
     *  window's frame (an app page, whose presses do not reach this document) selects that window. */
    moBarWatch() {
      if (this.moBarWatching) return;
      this.moBarWatching = true;
      this.moAway = { now: false, dock: false };
      let swallow = false;
      document.addEventListener('pointerdown', e => {
        swallow = false;
        if (this.hub !== 'modern') return;
        for (const which of ['now', 'dock']) {
          if (!this.moHid[which] || !this.moIn(this.moBarRect(which, 'both'), e.clientX, e.clientY)) continue;
          if (e.target && e.target.closest && e.target.closest('.mo-panel, .mo-scrim, .rb-menu')) continue; // an open side panel or ribbon menu is on top
          this.moBarHide(which, false); swallow = true; e.preventDefault(); e.stopPropagation();
        }
      }, true);
      document.addEventListener('click', e => { if (swallow) { swallow = false; e.preventDefault(); e.stopPropagation(); } }, true);
      document.addEventListener('pointermove', e => {
        if (this.hub !== 'modern' || e.pointerType !== 'mouse') return;
        for (const which of ['now', 'dock']) {
          if (!this.moHid[which]) continue;
          if (!this.moIn(this.moBarRect(which, 'both'), e.clientX, e.clientY)) this.moAway[which] = true;
          else if (this.moAway[which] && this.moIn(this.moBarRect(which, 'half'), e.clientX, e.clientY)) this.moBarHide(which, false);
        }
      }, true);
      addEventListener('blur', () => setTimeout(() => {
        const a = document.activeElement, w = a && a.tagName === 'IFRAME' && this.wins.find(x => x.el.contains(a));
        if (w && this.hub === 'modern' && w !== (this.moFloat() ? this.focused : this.dashCur)) this.focus(w);
      }, 0));
    },
    /** the name of a panel button in a bubble: on mouse hover, or on a long press (touch, pen) — the press then does not
     *  click. text: a string or a function giving it. Register before the button's own click handler. */
    moTipFor(el, text) {
      let timer = 0, long = false;
      const show = () => {
        this.moTipHide();
        const t = this.moTipEl = $('div', 'mo-tip'); t.textContent = typeof text === 'function' ? text() : text; t.setAttribute('role', 'tooltip');
        document.body.append(t);
        const r = el.getBoundingClientRect(), tr = t.getBoundingClientRect(), below = r.top < innerHeight / 2;
        t.style.left = Math.max(6, Math.min(innerWidth - tr.width - 6, r.left + r.width / 2 - tr.width / 2)) + 'px';
        t.style.top = (below ? r.bottom + 8 : r.top - tr.height - 8) + 'px';
        t.classList.add(below ? 'below' : 'above');
      };
      el.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') show(); });
      el.addEventListener('pointerleave', e => { clearTimeout(timer); if (e.pointerType === 'mouse') this.moTipHide(); }); // a finger leaves on lifting: its bubble stays a moment
      el.addEventListener('pointerdown', e => { long = false; if (e.pointerType === 'mouse') return; clearTimeout(timer); timer = setTimeout(() => { long = true; show(); }, 450); });
      const end = () => { clearTimeout(timer); if (long) setTimeout(() => this.moTipHide(), 1200); };
      el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
      el.addEventListener('contextmenu', e => { if (long) e.preventDefault(); }); // a long press opens no menu
      el.addEventListener('click', e => { if (long) { long = false; e.preventDefault(); e.stopImmediatePropagation(); } }, true);
    },
    moTipHide() { if (this.moTipEl) { this.moTipEl.remove(); this.moTipEl = null; } },
    /** handles on the gaps between tiles: dragging one moves that split (15-85 %) */
    tileSplitters(c) {
      const walk = n => {
        if (!n || n.win) return;
        walk(n.a); walk(n.b);
        const r = n.rect, a = n.a.rect, G = this.TILE_GAP, row = n.dir === 'row';
        const h = $('div', 'mo-split ' + (row ? 'row' : 'col'));
        Object.assign(h.style, row ? { left: (a.x + a.w) + 'px', top: r.y + 'px', width: G + 'px', height: r.h + 'px' } : { left: r.x + 'px', top: (a.y + a.h) + 'px', width: r.w + 'px', height: G + 'px' });
        h.title = _t('끌어서 나누는 비율 바꾸기');
        h.addEventListener('pointerdown', e => {
          if (e.pointerType === 'mouse' && e.button !== 0) return;
          e.preventDefault(); try { h.setPointerCapture(e.pointerId); } catch (err) { /* gone */ }
          document.body.classList.add('mo-dragging');
          const mv = ev => {
            n.ratio = Math.max(0.15, Math.min(0.85, row ? (ev.clientX - r.x - G / 2) / (r.w - G) : (ev.clientY - r.y - G / 2) / (r.h - G)));
            this.tileLayout();
            const na = n.a.rect; if (row) h.style.left = (na.x + na.w) + 'px'; else h.style.top = (na.y + na.h) + 'px';
          };
          const up = () => { h.removeEventListener('pointermove', mv); h.removeEventListener('pointerup', up); h.removeEventListener('pointercancel', up); document.body.classList.remove('mo-dragging'); this.renderChrome(); };
          h.addEventListener('pointermove', mv); h.addEventListener('pointerup', up); h.addEventListener('pointercancel', up);
        });
        c.append(h);
      };
      walk(this.tiles);
    },
    /** the left (dash) panel: home, the apps, the workspaces (hooks.workspaces() -> [{ id, name, meta }],
     *  hooks.currentWorkspace(), hooks.useWorkspace(id); desk.js), the hubs */
    moDash(body, st) {
      const item = (icon, label, on, fn, meta) => { const d = $('div', 'mo-item' + (on ? ' on' : ''), `<span class="i">${esc(icon)}</span><span class="l">${esc(label)}</span>${meta ? `<span class="m">${esc(meta)}</span>` : ''}`); d.title = label; d.onclick = () => { this.moClose(); fn(); }; return d; };
      const sec = t => $('div', 'mo-sec', esc(t));
      // the companion (odcs-web, hooks.dashCompanion): the top or the bottom of the panel, or none (prefs.modern.companionDash)
      const compAt = this.modPref().companionDash, comp = this.hooks.dashCompanion && compAt !== 'off' ? $('div', 'mo-companion') : null;
      if (comp) { this.hooks.dashCompanion(comp); if (compAt !== 'bottom') body.append(comp); }
      // the two areas: the dashboard (the workspace's home page) and the grid desktop (the window manager — tiling or
      // floating — is switched in the settings panel)
      body.append(sec(_t('영역')));
      const deskName = this.hooks.deskName ? this.hooks.deskName() : '';
      for (const [k, icon, label, meta] of [['dash', '◫', _t('대시보드'), st && st.ws], ['desk', '▦', _t('바탕 화면'), deskName]]) {
        const on = this.moArea === k && (this.moFloat() || this.moHome);
        const d = item(icon, label, on, () => this.setArea(k), meta);
        d.dataset.area = k; d.setAttribute('aria-current', on ? 'true' : 'false');
        body.append(d);
      }
      body.append(sec(_t('앱')));
      const grid = $('div', 'mo-apps');
      for (const l of this.launchers) { const a = $('div', 'mo-app', `<div class="g">${esc(l.icon)}</div>${esc(l.label)}`); a.title = l.label; a.onclick = () => { this.moClose(); l.fn(); }; grid.append(a); }
      body.append(grid);
      if (this.hooks.workspaces) {
        body.append(sec(_t('워크스페이스')));
        const list = $('div', 'mo-wslist');
        const draw = () => {
          list.innerHTML = '';
          const ws = this.moWs;
          if (!ws) { list.append($('div', 'mo-empty', (_t('불러오는 중') + '…'))); return; }
          if (ws.error) { list.append($('div', 'mo-empty', _t('목록을 불러오지 못했습니다'))); return; }
          const here = this.hooks.currentWorkspace ? this.hooks.currentWorkspace() : null;
          for (const w of ws) { const on = w.id === here; list.append(item(on ? '●' : '○', w.name, on, () => { if (!on) this.hooks.useWorkspace(w.id); }, w.meta)); }
        };
        draw();
        body.append(list);
        if (this.moOpening || !this.moWs) // read again each time the panel opens
          Promise.resolve(this.hooks.workspaces()).then(l => { this.moWs = l; }, () => { this.moWs = { error: true }; }).then(() => { if (body.isConnected) draw(); });
      }
      body.append(sec(_t('허브')));
      const hubs = $('div', 'mo-seg');
      for (const h of Object.keys(HUBS)) { const b = $('button', h === this.hub ? 'on' : '', esc(HUB_KO[h])); b.type = 'button'; b.onclick = () => this.setHub(h); hubs.append(b); }
      body.append(hubs);
      if (comp && compAt === 'bottom') body.append(comp);
    },
    moToggle(side) {
      if (this.moPanel === side && !this.moShut) return this.moClose();
      clearTimeout(this.moTimer); this.moShut = false;
      if (this.moPanel !== side) this.moScroll = 0;
      this.moOpening = this.moPanel !== side; this.moPanel = side; this.moTipHide(); this.renderChrome();
    },
    moClose() {
      if (!this.moPanel || this.moShut) return;
      this.moShut = true; this.moTipHide();
      const p = this.chrome.querySelector('.mo-panel'), s = this.chrome.querySelector('.mo-scrim');
      if (p) p.classList.remove('open'); if (s) s.classList.remove('open');
      this.moTimer = setTimeout(() => { this.moShut = false; this.moPanel = null; this.renderChrome(); }, 260);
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
      search.placeholder = _t('검색하려면 입력하십시오'); search.value = this.ovQuery || '';
      search.oninput = () => { this.ovQuery = search.value; const pos = search.selectionStart; this.renderChrome(); const i = this.chrome.querySelector('.g3-search'); if (i) { i.focus(); i.setSelectionRange(pos, pos); } };
      search.onkeydown = e => { if (e.key === 'Enter') { const first = this.chrome.querySelector('.g3-win, .g3-tile'); if (first) first.click(); } };
      mid.append(search);
      const wins = $('div', 'g3-wins');
      for (const w of winsHere.filter(w => !q || w.title.toLowerCase().includes(q))) {
        const r = w.el.getBoundingClientRect(), card = $('div', 'g3-win' + (w.min ? ' min' : ''));
        card.style.aspectRatio = w.min || !r.width ? '4 / 3' : `${r.width} / ${r.height}`;
        card.innerHTML = `<div class="g3-thumb">${esc(w.icon)}</div><div class="g3-cap">${esc(w.title)}${w.min ? (' (' + _t('최소화') + ')') : ''}</div>`;
        const x = $('span', 'g3-close', '×'); x.onclick = e => { e.stopPropagation(); this.close(w); }; card.append(x);
        card.onclick = pick(() => this.restore(w)); wins.append(card);
      }
      if (!wins.children.length) wins.append($('div', 'g3-none', q ? _t('일치하는 창이 없습니다') : _t('이 작업 공간에 열린 창이 없습니다')));
      const apps = $('div', 'g3-apps');
      for (const l of this.launchers.filter(l => !q || (l.label + ' ' + (l.short || '') + ' ' + (l.key || '')).toLowerCase().includes(q))) { const t = $('div', 'g3-tile', `<div class="g">${esc(l.icon)}</div>${esc(l.label)}`); t.onclick = pick(l.fn); apps.append(t); }
      mid.append(wins, apps);
      const ws = $('div', 'g3-wsl');
      for (let n = 1; n <= 4; n++) {
        const k = this.wins.filter(w => w.desk === n && !w.min).length, s = $('div', n === this.desk ? 'on' : '', `${n}<small>${k ? _t('{0}개 창', k) : ''}</small>`);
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
  // a language picked in another tab of this server: reload to follow it, unless open windows hold uncommitted text
  I18N.onChange((l, fromOtherPage) => {
    if (!fromOtherPage) return;
    if (!WM.wins.some(w => / ●$/.test(w.title || ''))) return location.reload();
    if (root.WSPC && root.WSPC.toast) root.WSPC.toast(_t('The display language was changed in another tab. Reload this page to show it here.'), 8000);
  });
})(window);
