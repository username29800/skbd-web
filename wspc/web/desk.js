/* wspc-web desktop customisation and the dashboard hub (WM.hooks):
 *   KDE 3 control centre (UI element scale, how much the panel shows), Plasma 4 panel & desktop settings (detail level,
 *   panel position, translucency, accent), GNOME 2 appearance (wallpaper) and script panel widgets, the flat dashboard
 *   home page, and the workspace status the panels show. Settings live in the instance data "desktop"
 *   { theme, hub, prefs: { kde3, plasma4, gnome2, modern, dashboard } }; the flat dashboard's settings app (themes,
 *   window layout, the glass themes' backdrop) is here too.
 *
 * GNOME 2 panel widgets are small scripts: the body of function (el, api) { ... }. They run in this page with this
 * instance's identity (like any app here) and are stored per instance, so only this instance can change them.
 *   el                    the widget's element in the panel
 *   api.every(ms, fn)     run fn now and every ms (>= 250); stopped when the widget is removed or edited
 *   api.wspc              the app core (listing, wsApi, apps, toast, ...)       api.open(name)  open an app (calc, chat, ...)
 *   api.load(key, def) / api.save(key, value)   the widget's own instance data (stored as "widget-<key>")
 *   api.menu(x, y, [{label, fn}], title)          api.esc(s), api.$(tag, cls, html)
 *   return { destroy() } to clean up anything else.
 */
(function (root) {
  'use strict';
  const W = root.WSPC, { $, esc } = WM;

  /* ---------- built-in GNOME 2 widgets (also examples for writing new ones) ---------- */
  const BUILTIN_WIDGETS = [
    { id: 'ws-summary', name: _t('워크스페이스 요약'), panel: 'top', code:
`api.every(5000, () => {
  const l = api.wspc.listing;
  el.textContent = l ? '🗂 ' + l.name + ' · ' + _t('{0}개', l.entries.length) : '🗂 …';
});
el.onclick = () => api.open('explorer');` },
    { id: 'windows', name: _t('창 개수'), panel: 'bottom', code:
`api.every(1000, () => {
  const n = api.wm.wins.length, here = api.wm.visible().length;
  el.textContent = '▢ ' + here + '/' + n;
  el.title = _t('이 작업 공간에 보이는 창 / 전체 창');
});` },
    { id: 'memo', name: _t('빠른 메모'), panel: 'top', code:
`let text = '';
const show = () => { el.textContent = '📝 ' + (text || _t('메모')); el.title = text || _t('눌러서 메모 쓰기'); };
api.load('memo', '').then(v => { text = v || ''; show(); });
el.onclick = async () => {
  const v = await api.wspc.ask(_t('빠른 메모'), _t('패널에 보일 한 줄'), text);
  if (v != null) { text = v.slice(0, 80); api.save('memo', text); show(); }
};
show();` },
  ];
  const NEW_WIDGET = `// el: ${_t('패널 안의 위젯 요소')}, api: every / wspc / open / load / save / menu / esc / $
api.every(1000, () => {
  el.textContent = '⏱ ' + new Date().toLocaleTimeString();
});`;

  const desk = () => W.data.desktop || {};
  const saveDesk = patch => { W.save('desktop', Object.assign({}, desk(), patch)); };
  const g2 = () => Object.assign({}, WM.PREFS.gnome2, WM.prefs.gnome2);
  const widgets = () => { const w = g2().widgets; return Array.isArray(w) ? w : BUILTIN_WIDGETS.map(x => Object.assign({ on: true }, x)); };

  /* ---------- GNOME 2 wallpaper ---------- */
  const WALLPAPERS = {
    tango: { label: _t('Tango 파랑 (기본)'), css: 'linear-gradient(160deg, #6d9ad3 0, #3465a4 45%, #1f3f72 100%)' },
    hills: { label: _t('초록 언덕'), css: 'radial-gradient(ellipse at 50% 120%, #8ae234 0, #4e9a06 40%, transparent 41%), linear-gradient(#a7cbef, #e8f1fb 60%, #b9d78c 61%, #73a530)' },
    dusk: { label: _t('해질녘'), css: 'linear-gradient(#2e3456 0, #7a4f7d 45%, #f0a35e 80%, #f8d488)' },
    graphite: { label: _t('흑연'), css: 'repeating-linear-gradient(45deg, rgba(255,255,255,.03) 0 2px, transparent 2px 7px), linear-gradient(#5a5f66, #2e3236)' },
    sand: { label: _t('모래'), css: 'radial-gradient(circle at 30% 30%, #f5e6c8, #d2b48c 60%, #a8865a)' },
  };
  let wallUrl = null, wallFor = null, wallSeq = 0;
  /** the wallpaper of GNOME 2 (desktop hub) or of the modern dashboard; other themes keep their stylesheet background */
  async function applyWallpaper() {
    const d = WM.desktop; if (!d) return;
    if (WM.hub === 'modern') return setWall(d, mo().wallpaper || PREFS_MO.wallpaper, wp => graphicCss(wp.value, moPalette()), moPalette().bg);
    const bs = document.body.style;
    if (WM.hub === 'dashboard' && DASH_PALACE.indexOf(WM.dashLook()) >= 0) {
      // the palaces draw their own scene and put their backdrop (prefs.dashboard.palaceBackdrop) behind it, through
      // --dash-backdrop on body: outside it is the sky, inside it is what the windows look out on; 'theme' = the palace's sky
      d.style.background = '';
      const bp = Object.assign({}, WM.PREFS.dashboard.palaceBackdrop, WM.dashPref().palaceBackdrop);
      if (bp.kind === 'theme') { bs.removeProperty('--dash-backdrop'); return; }
      return setWall(d, bp, wp => (DASH_BACKDROPS[wp.value] || DASH_BACKDROPS.lake).css, '#8ec8f2', css => bs.setProperty('--dash-backdrop', css));
    }
    bs.removeProperty('--dash-backdrop');
    if (WM.hub === 'dashboard') { // the flat dashboard: only the glass themes show a backdrop; the others draw their own desk
      const dp = WM.dashPref();
      if (DASH_GLASS.indexOf(WM.dashLook()) < 0) { d.style.background = ''; return; } // ICT-UI rests the look: no backdrop
      return setWall(d, dp.backdrop || WM.PREFS.dashboard.backdrop, wp => (DASH_BACKDROPS[wp.value] || DASH_BACKDROPS.lake).css, '#1d3550');
    }
    if (WM.hub !== 'desktop' || WM.theme !== 'gnome2') { d.style.background = ''; return; }
    return setWall(d, g2().wallpaper || { kind: 'preset', value: 'tango' }, wp => (WALLPAPERS[wp.value] || WALLPAPERS.tango).css, '#2b4f80');
  }
  /** a wallpaper { kind: color | url | entry (an image entry of this workspace) | preset / graphic, value, fit }, as d's
   *  background — or handed to put (the palaces' --dash-backdrop) */
  async function setWall(d, wp, presetCss, under, put) {
    put = put || (css => { d.style.background = css; });
    const seq = ++wallSeq, fit = wp.fit || 'cover';
    const sizing = fit === 'tile' || fit === 'center' ? 'auto' : fit === 'contain' ? 'contain' : 'cover', repeat = fit === 'tile' ? 'repeat' : 'no-repeat';
    const img = url => `${under} url("${url.replace(/["\\]/g, encodeURIComponent)}") center / ${sizing} ${repeat}`;
    if (wp.kind === 'color' && /^#[0-9a-f]{6}$/i.test(wp.value)) put(wp.value);
    else if (wp.kind === 'url' && /^(https?:|data:image\/)/i.test(wp.value)) put(img(wp.value));
    else if (wp.kind === 'entry' && wp.value) {
      try {
        if (wallFor !== wp.value) { const blob = await (await W.wsApi('GET', `/entries/${wp.value}/raw`, null, true)).blob(); if (wallUrl) URL.revokeObjectURL(wallUrl); wallUrl = URL.createObjectURL(blob); wallFor = wp.value; }
        if (seq === wallSeq) put(img(wallUrl));
      } catch (e) { W.toast((_t('배경 그림을 불러오지 못했습니다') + ': ') + e.message); if (seq === wallSeq) put(presetCss({ value: '' })); }
    } else put(presetCss(wp));
  }

  /* ---------- the modern dashboard hub: sboard colour themes, neumorphism, wallpaper, translucency ----------
   * The surfaces take the preset's palette (SBUI.palette: built-in and the server's custom presets, light / dark /
   * system); neumorphic shadows are a lighter and a darker tone of the surface. Surfaces are translucent (opacity) and
   * blur what is behind them, over a wallpaper: a graphic drawn in the preset's colours, a colour, or an image. */
  const PREFS_MO = WM.PREFS.modern;
  const mo = () => WM.modPref();
  const moPalette = () => SBUI.palette(mo().theme, mo().mode);
  const rgbOf = h => { const m = /^#?([0-9a-f]{6})/i.exec(h || ''); const n = m ? parseInt(m[1], 16) : 0; return [n >> 16 & 255, n >> 8 & 255, n & 255]; };
  const mixHex = (a, b, t) => '#' + rgbOf(a).map((c, k) => Math.round(c + (rgbOf(b)[k] - c) * t).toString(16).padStart(2, '0')).join('');
  const rgba = (h, a) => `rgba(${rgbOf(h).join(',')},${a})`;
  const GRAPHICS = {
    aurora: _t('오로라'), mesh: _t('색 메시'), waves: _t('물결'), dots: _t('점 격자'), plain: _t('단색 (클래식 뉴모피즘)'),
  };
  /** a wallpaper graphic in a palette's colours */
  function graphicCss(kind, p) {
    const bg = p.bg, a = p.accent, pt = p.point, s = p.surface, k = p.dark ? 1 : 0.8;
    switch (kind) {
      case 'mesh': return `radial-gradient(at 12% 18%, ${rgba(a, 0.55 * k)} 0, transparent 46%), radial-gradient(at 88% 12%, ${rgba(pt, 0.45 * k)} 0, transparent 42%), radial-gradient(at 78% 88%, ${rgba(mixHex(a, pt, 0.5), 0.5 * k)} 0, transparent 48%), radial-gradient(at 20% 90%, ${rgba(mixHex(a, '#ffffff', 0.35), 0.35 * k)} 0, transparent 40%), ${bg}`;
      case 'waves': return `repeating-radial-gradient(circle at 50% 115%, ${rgba(a, 0.10)} 0 2px, transparent 2px 38px), radial-gradient(ellipse at 50% 120%, ${rgba(a, 0.35 * k)} 0, transparent 60%), linear-gradient(180deg, ${mixHex(bg, pt, 0.08)}, ${bg})`;
      case 'dots': return `radial-gradient(${rgba(p.dark ? '#ffffff' : '#000000', p.dark ? 0.07 : 0.08)} 1.2px, transparent 1.3px) 0 0 / 22px 22px, linear-gradient(135deg, ${mixHex(bg, a, 0.10)}, ${bg} 55%, ${mixHex(bg, pt, 0.08)})`;
      case 'plain': return s === bg ? bg : mixHex(bg, s, 0.5);
      default: return `radial-gradient(ellipse at 15% 0%, ${rgba(a, 0.6 * k)} 0, transparent 55%), radial-gradient(ellipse at 85% 10%, ${rgba(pt, 0.45 * k)} 0, transparent 50%), radial-gradient(ellipse at 50% 110%, ${rgba(mixHex(a, pt, 0.4), 0.45 * k)} 0, transparent 60%), ${bg}`; // aurora
    }
  }
  /** the palette as CSS variables of the modern hub (body.hub-modern) */
  function applyModern() {
    const b = document.body.style, m = mo(), p = moPalette(), op = Math.max(0.15, Math.min(1, +m.opacity || PREFS_MO.opacity));
    const base = p.dark ? mixHex(p.surface, p.bg, 0.5) : p.surface;
    const vars = {
      '--mo-base': base, '--mo-surf': rgba(base, op), '--mo-surf2': rgba(mixHex(base, p.dark ? '#ffffff' : '#000000', 0.05), Math.min(1, op + 0.12)),
      '--mo-fg': p.fg, '--mo-mute': p.mute, '--mo-acc': p.accent, '--mo-acc2': p.accent2, '--mo-acc-fg': p.accentFg, '--mo-point': p.point, '--mo-line': rgba(p.fg, 0.10),
      '--mo-sh-d': rgba(p.dark ? '#000000' : mixHex(base, '#000000', 0.45), p.dark ? 0.55 : 0.32), '--mo-sh-l': rgba(p.dark ? mixHex(base, '#ffffff', 0.3) : '#ffffff', p.dark ? 0.10 : 0.85),
      '--mo-blur': m.blur === false ? '0px' : '18px', '--mo-scheme': p.dark ? 'dark' : 'light',
    };
    for (const k in vars) b.setProperty(k, vars[k]);
    document.body.classList.toggle('mo-dark', p.dark);
  }
  function clearModern() { const b = document.body.style; for (const k of Array.from(b)) if (k.startsWith('--mo-')) b.removeProperty(k); document.body.classList.remove('mo-dark'); }
  let customThemesAt = 0;
  /** the server's custom sboard presets join the built-in ones (once a minute at most) */
  async function loadCustomThemes() {
    if (Date.now() - customThemesAt < 60000) return;
    customThemesAt = Date.now();
    try { const l = await W.api('GET', '/api/themes'); SBUI.setCustomThemes(l && l.presets || []); if (WM.hub === 'modern') { applyModern(); WM.renderChrome(); } } catch (e) { /* the built-in presets stay */ }
  }
  SBUI.onSystemTheme(() => { if (WM.hub === 'modern' && mo().mode === 'system') { applyModern(); applyWallpaper(); } });
  /** the right (settings) panel of the modern hub: colour theme, light / dark mode, wallpaper, visual effects */
  function modernSettings(el) {
    loadCustomThemes();
    const m = mo(), p = moPalette(), set = patch => WM.setPrefs('modern', patch);
    const sec = (title, hint) => { const s = $('div', 'mo-set'); s.append($('div', 'mo-sec', esc(title) + (hint ? ` <span class="hint">${esc(hint)}</span>` : ''))); el.append(s); return s; };
    // the grid desktops (griddesk.js): switch, make, rename, delete
    if (W.grid) {
      const G = W.grid, ds = sec(_t('바탕 화면'), _t('desktop 폴더에 보관돼요')), f = $('div', 'mo-form');
      const fill = () => {
        f.innerHTML = '';
        const list = G.list(), cur = G.current();
        if (!list.length) f.append($('div', 'mo-empty', esc(G.state.loaded ? _t('아직 바탕 화면이 없어요') : (_t('불러오는 중') + '…'))));
        else {
          const lab = $('label', '', esc(_t('보이는 바탕 화면'))), sel = $('select');
          list.forEach((d, i) => { const o = $('option'); o.value = String(i); o.textContent = d.name + (d.writable ? '' : ` (${_t('읽기 전용')})`); if (d === cur) o.selected = true; sel.append(o); });
          sel.setAttribute('data-desk', '');
          sel.onchange = () => { G.switchTo(+sel.value); G.goDesk(); };
          lab.append(sel); f.append(lab);
        }
        const row = $('div', 'mo-desk-row'), b = (t, fn) => { const x = $('button', '', esc(t)); x.type = 'button'; x.onclick = fn; row.append(x); };
        if (G.state.mayCreate) b('＋ ' + _t('새로 만들기'), () => G.createAsk());
        if (cur && G.state.mayCreate) b('✎ ' + _t('이름 바꾸기'), () => G.rename(cur));
        if (cur && W.can('sys/destructive')) b('🗑 ' + _t('삭제'), () => G.remove(cur));
        if (WM.moArea !== 'desk') b('▦ ' + _t('바탕 화면으로 가기'), () => WM.setArea('desk'));
        if (row.children.length) f.append(row);
      };
      fill();
      if (!G.state.loaded || G.state.ws !== W.ws) G.load().then(() => { if (f.isConnected) fill(); }, () => {});
      ds.append(f);
    }
    // the window manager: the binary-tree tiling (at most two windows; a new one halves the selected window's tile
    // along its longer side) or floating windows, as on the web desktop
    const wmf = $('div', 'mo-form');
    wmf.append(wmSeg('mo-seg'), $('p', 'mo-hint', esc(_t('타일링은 창을 두 개까지 화면에 나눠 보여요. 플로팅은 웹 데스크톱처럼 창을 옮기고 크기를 바꿔요.'))));
    sec(_t('창 관리자')).append(wmf);
    // the sboard colour theme, by mood
    const th = sec(_t('색 테마'), _t('sboard 색 테마 프리셋'));
    for (const g of SBUI.themeGroups()) {
      if (!g.themes.length) continue;
      th.append($('div', 'mo-mood', esc(_t(g.ko))));
      const row = $('div', 'mo-swatches');
      for (const k of g.themes) {
        const t = SBUI.THEMES[k], sw = $('button', 'mo-swatch' + (k === m.theme ? ' on' : ''), `<i style="background:${t.secondary}"></i><i style="background:${t.accent}"></i><i style="background:${t.point}"></i><span>${esc(t.label)}</span>`);
        sw.type = 'button'; sw.title = `${t.label}${t.custom ? (' (' + _t('사용자 프리셋') + ')') : ''}`; sw.onclick = () => set({ theme: k });
        row.append(sw);
      }
      th.append(row);
    }
    // the display language: shared with the pad and ccws-web, applied by reloading the page
    const lf = $('div', 'mo-form'), lab = $('label');
    lab.append(I18N.picker(() => location.reload(), () => WM.mayReload()));
    lf.append(lab); sec(_t('Display language'), _t('The page reloads in the new language.')).append(lf);
    const md = $('div', 'mo-seg');
    for (const [v, l] of [['light', ('☀ ' + _t('라이트'))], ['dark', ('☾ ' + _t('다크'))], ['system', ('◑ ' + _t('시스템'))]]) { const b = $('button', v === m.mode ? 'on' : '', l); b.type = 'button'; b.onclick = () => set({ mode: v }); md.append(b); }
    sec(_t('모드')).append(md);
    // the wallpaper: graphics in the theme's colours, or an image
    const wp = Object.assign({ kind: 'graphic', value: 'aurora', fit: 'cover' }, m.wallpaper);
    const ws = sec(_t('배경 화면'), _t('그래픽은 색 테마를 따라갑니다'));
    const gr = $('div', 'mo-walls');
    for (const k of Object.keys(GRAPHICS)) {
      const t = $('button', 'mo-wall' + (wp.kind === 'graphic' && wp.value === k ? ' on' : ''), `<i style="background:${graphicCss(k, p).replace(/"/g, "'")}"></i><span>${esc(GRAPHICS[k])}</span>`);
      t.type = 'button'; t.onclick = () => set({ wallpaper: { kind: 'graphic', value: k, fit: wp.fit } }); gr.append(t);
    }
    ws.append(gr);
    const imgs = W.listing ? W.listing.entries.filter(e => e.type === 'image') : [];
    const imgRow = $('div', 'mo-form');
    imgRow.innerHTML = `<label>${_t('이미지 엔트리')} <select data-e><option value="">— ${_t('고르기')} —</option>${imgs.map(e => `<option value="${e.id}"${wp.kind === 'entry' && wp.value === e.id ? ' selected' : ''}>${esc(e.name + '.' + e.ext)}</option>`).join('')}</select></label>
      <label>${_t('이미지 주소')} <span class="mo-inline"><input data-u placeholder="${_t('https://… 또는 data:image')}/…" value="${wp.kind === 'url' ? esc(wp.value) : ''}"><button type="button" data-ua>${_t('적용')}</button></span></label>
      <label>${_t('맞춤')} <select data-f>${[['cover', _t('채우기')], ['contain', _t('맞추기')], ['tile', _t('바둑판')], ['center', _t('가운데')]].map(([v, l]) => `<option value="${v}"${wp.fit === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label>`;
    if (!imgs.length) imgRow.querySelector('[data-e]').disabled = true;
    ws.append(imgRow);
    const q = s => imgRow.querySelector(s);
    q('[data-e]').onchange = () => { if (q('[data-e]').value) set({ wallpaper: { kind: 'entry', value: q('[data-e]').value, fit: q('[data-f]').value } }); };
    q('[data-ua]').onclick = () => { const u = q('[data-u]').value.trim(); if (!/^(https?:|data:image\/)/i.test(u)) return W.toast(_t('http(s) 주소나 data:image 주소를 넣으세요')); set({ wallpaper: { kind: 'url', value: u, fit: q('[data-f]').value } }); };
    q('[data-f]').onchange = () => set({ wallpaper: Object.assign({}, wp, { fit: q('[data-f]').value }) });
    // visual effects: translucency, blur, motion
    const tr = sec(_t('시각 효과'), _t('반투명, 흐림, 움직임'));
    const op = $('div', 'mo-form');
    op.innerHTML = `<label>${_t('불투명도')} <span class="mo-inline"><input type="range" min="0.2" max="1" step="0.05" value="${m.opacity}" data-o><b data-ov>${Math.round(m.opacity * 100)}%</b></span></label>
      <label class="mo-check"><input type="checkbox" data-b${m.blur !== false ? ' checked' : ''}> ${_t('뒤쪽 흐림 (글래스)')}</label>
      <label class="mo-check"><input type="checkbox" data-m${m.motion !== false ? ' checked' : ''}> ${_t('움직임 효과 (패널이 미끄러지고 창이 부드럽게 옮겨감)')}</label>`;
    tr.append(op);
    const o = op.querySelector('[data-o]');
    o.oninput = () => { op.querySelector('[data-ov]').textContent = Math.round(o.value * 100) + '%'; document.body.style.setProperty('--mo-surf', rgba(getComputedStyle(document.body).getPropertyValue('--mo-base').trim(), +o.value)); };
    o.onchange = () => set({ opacity: +o.value });
    op.querySelector('[data-b]').onchange = e => set({ blur: e.target.checked });
    op.querySelector('[data-m]').onchange = e => set({ motion: e.target.checked });
    // the companion (odcs-web): where it shows in the hub
    if (W.apps.companion) {
      const cs = sec(_t('컴패니언'), _t('odcs-web 데스크톱 컴패니언')), cf = $('div', 'mo-form');
      const at = m.companionDash || 'top', seg = $('div', 'mo-seg');
      for (const [v, l] of [['top', _t('dash 위')], ['bottom', _t('dash 아래')], ['off', _t('dash에 안 보임')]]) { const b = $('button', v === at ? 'on' : '', esc(l)); b.type = 'button'; b.onclick = () => set({ companionDash: v }); seg.append(b); }
      cf.innerHTML = `<label class="mo-check"><input type="checkbox" data-cn${m.companionNow !== false ? ' checked' : ''}> ${esc(_t('now 패널 오른쪽 끝에 보이기'))}</label>`;
      cf.querySelector('[data-cn]').onchange = e => set({ companionNow: e.target.checked });
      const open = $('button', 'mo-link', esc(_t('컴패니언 열기 (설정, 아바타, LLM 연결)'))); open.type = 'button'; open.onclick = () => { WM.moClose(); W.apps.companion(); };
      cs.append(seg, cf, open);
      cs.append($('div', 'mo-mood', esc(_t('바탕 화면에서는 오른쪽 클릭(길게 누르기) ▸ 위젯: 컴패니언으로 놓을 수 있어요.'))));
    }
    const reset = $('button', 'mo-link', _t('기본값으로')); reset.type = 'button'; reset.onclick = () => { WM.prefs.modern = {}; set({}); };
    el.append(reset);
  }

  /* ---------- dialogs ---------- */
  async function kdeControl() {
    const p = Object.assign({}, WM.PREFS.kde3, WM.prefs.kde3);
    const v = await W.form(_t('KDE 제어 센터 · 모양과 패널'), [
      { name: 'scale', label: _t('UI 요소 크기 (제목 표시줄, 단추, 패널, 글자)'), type: 'select', value: String(p.scale), options: [[0.85, _t('작게')], [1, _t('보통')], [1.2, _t('크게')], [1.4, _t('아주 크게')]].map(([v, l]) => ({ value: String(v), label: l })) },
      { name: 'info', label: _t('패널에 보이는 정보의 양'), type: 'select', value: p.info, options: [['minimal', _t('최소 — K 메뉴, 아이콘만 있는 작업 표시줄, 페이저, 시계')], ['normal', _t('보통 — + 빠른 실행, 창 제목')], ['rich', _t('풍부 — + 창의 데스크·상태, 페이저의 창 점, 시스템 트레이(워크스페이스·엔트리·창), 날짜')]].map(([v, l]) => ({ value: v, label: l })) },
    ], _t('적용'));
    if (v) WM.setPrefs('kde3', { scale: +v.scale, info: v.info });
  }
  async function plasmaSettings() {
    const p = Object.assign({}, WM.PREFS.plasma4, WM.prefs.plasma4);
    const v = await W.form(_t('Plasma 패널·데스크톱 설정'), [
      { name: 'detail', label: _t('정보 표시 (패널의 ◨ 단추, 우클릭 메뉴로도 전환)'), type: 'select', value: p.detail, options: [{ value: 'compact', label: _t('간단히 — 아이콘 작업 관리자, 시각') }, { value: 'detailed', label: _t('자세히 — 창 제목·상태, 날짜, 트레이 정보, 데스크톱 plasmoid') }] },
      { name: 'pos', label: _t('패널 위치'), type: 'select', value: p.pos, options: [{ value: 'bottom', label: _t('아래') }, { value: 'top', label: _t('위') }] },
      { name: 'opacity', label: _t('패널 불투명도'), type: 'select', value: String(p.opacity), options: [0.35, 0.5, 0.62, 0.72, 0.85, 0.95].map(o => ({ value: String(o), label: Math.round(o * 100) + '%' })) },
      { name: 'accent', label: _t('강조 색'), type: 'color', value: p.accent },
      { name: 'glass', label: _t('창 제목 표시줄 반투명(블러)'), type: 'select', value: p.glass ? '1' : '0', options: [{ value: '1', label: _t('켜기') }, { value: '0', label: _t('끄기') }] },
    ], _t('적용'));
    if (v) WM.setPrefs('plasma4', { detail: v.detail, pos: v.pos, opacity: +v.opacity, accent: /^#[0-9a-f]{6}$/i.test(v.accent) ? v.accent : p.accent, glass: v.glass === '1' });
  }
  function gnomeAppearance(tab) {
    const win = WM.open({ title: _t('모양새 기본 설정 (GNOME 2)'), icon: '🖼', width: 640, height: 540 });
    win.body.innerHTML = `<div class="toolbar ribbon"><button data-t="wallpaper" data-rg="${_t('보기')}">🖼 ${_t('배경')}</button><button data-t="widgets" data-rg="${_t('보기')}">⚙ ${_t('패널 위젯')}</button></div><div class="pad" data-b></div>`;
    const body = win.body.querySelector('[data-b]');
    const show = t => { for (const b of win.body.querySelectorAll('[data-t]')) b.classList.toggle('on', b.dataset.t === t); (t === 'widgets' ? widgetsTab : wallTab)(body); };
    for (const b of win.body.querySelectorAll('[data-t]')) b.onclick = () => show(b.dataset.t);
    show(tab || 'wallpaper');
    return win;
  }
  function wallTab(el) {
    const wp = Object.assign({ kind: 'preset', value: 'tango', fit: 'cover' }, g2().wallpaper);
    const images = (W.listing ? W.listing.entries : []).filter(e => e.type === 'image');
    el.innerHTML = `<div style="display:grid;gap:10px">
      <div class="dash-apps" data-pre>${Object.keys(WALLPAPERS).map(k => `<div class="dash-app${wp.kind === 'preset' && wp.value === k ? ' on' : ''}" data-k="${k}"><div style="width:100%;height:46px;border-radius:5px;background:${WALLPAPERS[k].css}"></div>${esc(WALLPAPERS[k].label)}</div>`).join('')}</div>
      <label>${_t('단색')} <input type="color" data-c value="${wp.kind === 'color' ? esc(wp.value) : '#3465a4'}"> <button class="btn" data-cs>${_t('단색으로')}</button></label>
      <label>${_t('그림 주소 (http, https, data:image)')} <input data-u style="width:100%" value="${wp.kind === 'url' ? esc(wp.value) : ''}" placeholder="https://…"></label>
      <label>${_t('워크스페이스의 그림 엔트리')} <select data-e><option value="">—</option>${images.map(e => `<option value="${e.id}"${wp.kind === 'entry' && wp.value === e.id ? ' selected' : ''}>${esc(W.folderPath(e.folder) + ' / ' + e.name + '.' + e.ext)}</option>`).join('')}</select></label>
      <label>${_t('배치')} <select data-f>${[['cover', _t('화면 채우기')], ['center', _t('가운데')], ['tile', _t('바둑판')]].map(([v, l]) => `<option value="${v}"${wp.fit === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
      <div><button class="btn" data-ok>${_t('그림 적용')}</button> <span class="muted">${WM.theme === 'gnome2' ? '' : ('(' + _t('GNOME 2 테마에서 보입니다') + ')')}</span></div></div>`;
    const q = s => el.querySelector(s), set = w => WM.setPrefs('gnome2', { wallpaper: Object.assign({ fit: q('[data-f]').value }, w) });
    q('[data-pre]').onclick = e => { const t = e.target.closest('[data-k]'); if (t) { set({ kind: 'preset', value: t.dataset.k }); wallTab(el); } };
    q('[data-cs]').onclick = () => set({ kind: 'color', value: q('[data-c]').value });
    q('[data-ok]').onclick = () => {
      const u = q('[data-u]').value.trim(), e = q('[data-e]').value;
      if (e) set({ kind: 'entry', value: e });
      else if (/^(https?:|data:image\/)/i.test(u)) set({ kind: 'url', value: u });
      else W.toast(_t('그림 주소(http/https/data:image)나 그림 엔트리를 고르세요'));
    };
    q('[data-f]').onchange = () => { const cur = g2().wallpaper || {}; WM.setPrefs('gnome2', { wallpaper: Object.assign({}, cur, { fit: q('[data-f]').value }) }); };
  }
  function widgetsTab(el) {
    const list = widgets();
    const save = l => WM.setPrefs('gnome2', { widgets: l });
    el.innerHTML = `<p class="muted" style="margin-top:0">${_t('위젯은 {0}의 본문인 스크립트입니다. 이 페이지에서 이 인스턴스로 실행되고, 이 인스턴스만 바꿀 수 있습니다.', '<code>function (el, api) { … }</code>')}
      api: <code>every(ms, fn)</code>, <code>wspc</code>, <code>wm</code>, <code>open(${_t('앱')})</code>, <code>load(key, ${_t('기본값')})</code>/<code>save(key, ${_t('값')})</code>, <code>menu(x, y, ${_t('항목')}, ${_t('제목')})</code>, <code>esc</code>, <code>$</code>. ${_t('정리할 것이 있으면 {0}를 돌려주세요.', '<code>{ destroy() }</code>')}</p>
      <table class="grid" style="width:100%">${list.map((w, i) => `<tr><td><input type="checkbox" data-on="${i}"${w.on !== false ? ' checked' : ''}></td><td>${esc(w.name || w.id)}</td>
        <td><select data-p="${i}"><option value="top"${(w.panel || 'top') === 'top' ? ' selected' : ''}>${_t('위 패널')}</option><option value="bottom"${w.panel === 'bottom' ? ' selected' : ''}>${_t('아래 패널')}</option></select></td>
        <td><button class="btn small" data-ed="${i}">${_t('편집')}</button> <button class="btn small" data-up="${i}">▲</button> <button class="btn small" data-del="${i}">${_t('삭제')}</button></td></tr>`).join('') || `<tr><td class="muted">${_t('위젯 없음')}</td></tr>`}</table>
      <div style="margin-top:8px;display:flex;gap:6px;flex-wrap:wrap"><button class="btn" data-new>＋ ${_t('새 위젯')}</button><button class="btn" data-reset>${_t('기본 위젯으로 되돌리기')}</button></div>`;
    const q = s => el.querySelectorAll(s), upd = (i, patch) => { const l = widgets().map(x => Object.assign({}, x)); Object.assign(l[i], patch); save(l); widgetsTab(el); };
    for (const c of q('[data-on]')) c.onchange = () => upd(+c.dataset.on, { on: c.checked });
    for (const c of q('[data-p]')) c.onchange = () => upd(+c.dataset.p, { panel: c.value });
    for (const b of q('[data-del]')) b.onclick = () => { const l = widgets().slice(); l.splice(+b.dataset.del, 1); save(l); widgetsTab(el); };
    for (const b of q('[data-up]')) b.onclick = () => { const i = +b.dataset.up; if (!i) return; const l = widgets().slice(); [l[i - 1], l[i]] = [l[i], l[i - 1]]; save(l); widgetsTab(el); };
    for (const b of q('[data-ed]')) b.onclick = () => editWidget(+b.dataset.ed, () => widgetsTab(el));
    el.querySelector('[data-new]').onclick = () => editWidget(-1, () => widgetsTab(el));
    el.querySelector('[data-reset]').onclick = () => { if (confirm(_t('위젯 목록을 기본 위젯 세 개로 되돌릴까요? 직접 만든 위젯은 지워집니다.'))) { save(null); widgetsTab(el); } };
  }
  function editWidget(i, done) {
    const cur = i >= 0 ? widgets()[i] : { id: 'w' + Date.now().toString(36), name: _t('새 위젯'), panel: 'top', code: NEW_WIDGET, on: true };
    const win = WM.open({ title: (_t('패널 위젯 편집') + ' · ') + (cur.name || cur.id), icon: '⚙', width: 620, height: 460 });
    win.body.innerHTML = `<form class="dialog" style="height:100%;display:flex;flex-direction:column">
      <label><span>${_t('이름')}</span><input name="name" value="${esc(cur.name || '')}"></label>
      <label style="flex:1;display:flex;flex-direction:column"><span>${_t('스크립트 — function (el, api) { … }의 본문')}</span><textarea name="code" class="mono" spellcheck="false" style="flex:1;min-height:200px">${esc(cur.code)}</textarea></label>
      <div style="display:flex;gap:6px;justify-content:flex-end"><button type="button" class="btn" data-x>${_t('취소')}</button><button class="btn">${_t('저장하고 실행')}</button></div></form>`;
    const f = win.body.querySelector('form');
    win.body.querySelector('[data-x]').onclick = () => WM.close(win);
    f.onsubmit = e => {
      e.preventDefault();
      try { new Function('el', 'api', f.elements.code.value); } catch (err) { W.toast((_t('스크립트 문법 오류') + ': ') + err.message, 5000); return; }
      const l = widgets().map(x => Object.assign({}, x)), w = Object.assign({}, cur, { name: f.elements.name.value.trim().slice(0, 40) || cur.id, code: f.elements.code.value });
      if (i >= 0) l[i] = w; else l.push(w);
      WM.setPrefs('gnome2', { widgets: l }); WM.close(win); if (done) done();
    };
  }

  /* ---------- the flat dashboard's settings app (flat dashboard only: WM.hooks.dashSettings) ----------
   * One window (dashOnly: it closes when another hub is picked) with three parts, all kept in prefs.dashboard:
   * the theme (flat or one of the twenty-one skeuomorphic themes, WM.DASH_LOOKS, picked within their categories,
   *   WM.DASH_GROUPS — lookPicker; the glass and suit themes' kinds), the window layout (how two tiled windows
   * share the area: split auto | row | col, the ratio back to half), and the backdrop behind the two glass themes (a
   * preset, a colour, an image entry of this workspace or an image address, and how the image fits). */
  const DASH_GLASS = ['glass', 'frost'];
  /** the themes with a backdrop of their own (prefs.dashboard.palaceBackdrop; 'theme' = the palace's own sky) */
  const DASH_PALACE = ['palace', 'palacein'];
  const PALACE_SKY = 'radial-gradient(ellipse 30% 12% at 30% 30%, rgba(255,255,255,.95), transparent 70%), linear-gradient(#4ea3e6, #8ec8f2 50%, #d6ecfa)';
  /** which backdrop the settings edit for the look: the palaces' own, else the glass themes' */
  const bdFor = p => DASH_PALACE.indexOf(p.look) >= 0
    ? { key: 'palaceBackdrop', palace: true, bd: Object.assign({}, WM.PREFS.dashboard.palaceBackdrop, p.palaceBackdrop) }
    : { key: 'backdrop', palace: false, bd: Object.assign({ kind: 'preset', value: 'lake', fit: 'cover' }, p.backdrop) };
  const aeroKinds = () => [['clear', _t('반투명 (Windows 7 풍)')], ['opaque', _t('불투명 (Vista 풍)')]];
  /**
   * The theme picker of the settings app and the settings panel: the categories (WM.DASH_GROUPS) as tabs, the chosen
   * one's line, its looks with their samples. It opens on the current look's category; a tab only changes what is shown
   * (lookGroup, kept while the page is open), a look is picked as before (WM.setDashLook). k: 'ds' (the app) or 'fd'
   * (the panel); redraw: draw the picker's place again after a tab is pressed.
   */
  let lookGroup = null;
  function lookPicker(p, k, redraw) {
    const groups = WM.DASH_GROUPS, cur = groups.find(g => g.key === lookGroup) || groups.find(g => g.key === WM.dashGroupOf(p.look));
    const box = $('div', k + '-lookpick');
    const tabs = $('div', k + '-groups'); tabs.setAttribute('role', 'tablist'); tabs.setAttribute('aria-label', _t('테마 분류'));
    for (const g of groups) {
      const has = g.looks.indexOf(p.look) >= 0;
      const b = $('button', k + '-group' + (g === cur ? ' on' : '') + (has ? ' has' : ''), esc(g.key));
      b.type = 'button'; b.dataset.group = g.key; b.title = g.tag + (has ? ' — ' + _t('지금 테마가 있는 분류') : '');
      b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', g === cur ? 'true' : 'false');
      b.onclick = () => { lookGroup = g.key; redraw(); };
      tabs.append(b);
    }
    const grid = $('div', k + '-looks'); grid.setAttribute('role', 'radiogroup'); grid.setAttribute('aria-label', cur.key + ' — ' + cur.tag);
    for (const lk of cur.looks) {
      const label = lk === 'flat' ? _t('플랫 (기본)') : WM.DASH_LOOKS[lk];
      const b = $('button', k + '-look' + (p.look === lk ? ' on' : ''), `<span class="ds-prev look-${lk}"><i></i><b></b><u></u></span><span class="l">${esc(label)}</span>`);
      b.type = 'button'; b.dataset.look = lk; b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', p.look === lk ? 'true' : 'false');
      b.onclick = () => { lookGroup = cur.key; WM.setDashLook(lk); };
      grid.append(b);
    }
    box.append(tabs, $('p', k + '-gtag', `<b>${esc(cur.key)}</b> ${esc(cur.tag)}`), grid);
    return box;
  }
  /** the suit theme's two fabrics (prefs.dashboard.suit) */
  const suitKinds = () => [['light', _t('밝은 원단 배경 + 어두운 원단 UI')], ['dark', _t('어두운 원단 배경 + 밝은 원단 UI')]];
  function suitSeg(cls, p, set) {
    const sg = $('div', cls); sg.setAttribute('aria-label', _t('정장 원단'));
    for (const [v, l] of suitKinds()) { const b = $('button', v === p.suit ? 'on' : '', esc(l)); b.type = 'button'; b.dataset.suit = v; b.setAttribute('aria-pressed', v === p.suit ? 'true' : 'false'); b.onclick = () => set({ suit: v }); sg.append(b); }
    return sg;
  }
  /** the dashboards' two window managers (WM.setDashWm): the hub's own tiling, or the web desktop's floating windows */
  const wmKinds = () => [['tile', '▥ ' + _t('타일링')], ['float', '❐ ' + _t('플로팅')]];
  function wmSeg(cls) {
    const cur = WM.dashWm(), g = $('div', cls); g.setAttribute('role', 'group'); g.setAttribute('aria-label', _t('창 관리자'));
    for (const [v, l] of wmKinds()) { const b = $('button', v === cur ? 'on' : '', esc(l)); b.type = 'button'; b.dataset.wm = v; b.setAttribute('aria-pressed', v === cur ? 'true' : 'false'); b.onclick = () => WM.setDashWm(v); g.append(b); }
    return g;
  }
  const DASH_BACKDROPS = {
    lake: { label: _t('호수'), css: 'radial-gradient(ellipse at 20% 15%, rgba(255,255,255,.55), transparent 45%), linear-gradient(165deg, #a8d8ef 0, #5aa0cf 40%, #23628f 75%, #143a5c)' },
    sunset: { label: _t('노을'), css: 'radial-gradient(circle at 70% 72%, #ffe29a 0, #ffb36b 12%, transparent 40%), linear-gradient(#2c2f5e 0, #8a4f86 42%, #e8845f 72%, #f6c37a)' },
    aurora: { label: _t('오로라'), css: 'radial-gradient(ellipse at 30% 30%, rgba(80,240,170,.55), transparent 50%), radial-gradient(ellipse at 75% 20%, rgba(160,110,255,.5), transparent 45%), linear-gradient(#071428, #0d2a3f 60%, #10202c)' },
    forest: { label: _t('숲'), css: 'radial-gradient(ellipse at 50% -10%, rgba(255,250,210,.6), transparent 50%), linear-gradient(#b9d99a 0, #5e9a4b 35%, #2f6235 70%, #1b3a22)' },
    bokeh: { label: _t('밤거리 불빛'), css: 'radial-gradient(circle at 15% 30%, rgba(255,200,90,.7) 0 4%, transparent 9%), radial-gradient(circle at 70% 60%, rgba(255,120,150,.6) 0 5%, transparent 11%), radial-gradient(circle at 45% 80%, rgba(110,190,255,.6) 0 4%, transparent 10%), radial-gradient(circle at 85% 20%, rgba(255,240,170,.55) 0 3%, transparent 8%), linear-gradient(#141826, #262a3e)' },
    blossom: { label: _t('꽃잎'), css: 'radial-gradient(circle at 25% 25%, rgba(255,255,255,.8), transparent 30%), radial-gradient(circle at 80% 70%, rgba(255,170,200,.7), transparent 40%), linear-gradient(135deg, #fde3ec, #f5b5cb 50%, #d98aa8)' },
  };
  let dashSetWin = null;
  function dashSettings() {
    if (WM.hub !== 'dashboard') return null;
    if (dashSetWin && WM.wins.includes(dashSetWin)) { WM.restore(dashSetWin); return dashSetWin; }
    dashSetWin = WM.open({ title: _t('대시보드 설정'), icon: '⚙', width: 560, height: 620, dashOnly: true, noRibbon: true,
      content: body => { body.classList.add('ds-body'); drawDashSettings(body); } });
    return dashSetWin;
  }
  function drawDashSettings(body) {
    const p = WM.dashPref(), set = patch => WM.setPrefs('dashboard', patch); // redrawn by hooks.applied
    const top = body.scrollTop;
    body.innerHTML = '';
    const sec = (title, hint) => { const s = $('section', 'ds-sec'); s.append($('h3', '', esc(title))); if (hint) s.append($('p', 'ds-hint', esc(hint))); body.append(s); return s; };
    // ICT-UI (Interactive Clickable UI, ictui.js): the switch, its text-mode colour theme and mode
    if (W.ictui) W.ictui.section(body, 'ds');
    // the theme: flat, then the skeuomorphic themes (each tile a small sample of the look)
    const th = sec(_t('테마'), _t('플랫 대시보드의 모양이에요. 스큐어모피즘 테마는 실제 재질처럼 보여요.') + ' ' + _t('분류를 고르고 그 안에서 테마를 골라요.'));
    th.append(lookPicker(p, 'ds', () => drawDashSettings(body)));
    // the glass theme's kind: clear (Windows 7-like) or opaque (Vista-like)
    if (p.look === 'glass') {
      const ag = $('div', 'ds-seg'); ag.setAttribute('aria-label', _t('유리 종류'));
      for (const [v, l] of aeroKinds()) { const b = $('button', v === p.aero ? 'on' : '', esc(l)); b.type = 'button'; b.dataset.aero = v; b.setAttribute('aria-pressed', v === p.aero ? 'true' : 'false'); b.onclick = () => set({ aero: v }); ag.append(b); }
      th.append($('h4', 'ds-sub', esc(_t('유리 종류'))), ag, $('p', 'ds-hint', esc(_t('반투명은 맑은 유리(Windows 7 풍), 불투명은 짙게 물든 유리(Vista 풍)예요. 뒤에 보이는 배경은 아래 유리 테마 배경에서 바꿔요.'))));
    }
    // the suit theme's fabrics: a light cloth behind and dark cloth for the UI, or the other way round
    if (p.look === 'suit') th.append($('h4', 'ds-sub', esc(_t('정장 원단'))), suitSeg('ds-seg', p, set));
    // the window manager: tiling (at most two windows) or floating windows, as on the web desktop
    sec(_t('창 관리자'), _t('타일링은 창을 두 개까지 화면에 나눠 보여요. 플로팅은 웹 데스크톱처럼 창을 옮기고 크기를 바꿔요.')).append(wmSeg('ds-seg'));
    // the window layout: at most two windows side by side or one above the other
    const ly = sec(_t('창 배치'), _t('창은 두 개까지 함께 보여요. 두 창 사이의 손잡이를 끌면 나누는 비율이 바뀌어요.')), seg = $('div', 'ds-seg');
    for (const [v, l] of [['auto', _t('자동')], ['row', _t('좌우로')], ['col', _t('위아래로')]]) { const b = $('button', v === p.split ? 'on' : '', esc(l)); b.type = 'button'; b.dataset.split = v; b.setAttribute('aria-pressed', v === p.split ? 'true' : 'false'); b.onclick = () => set({ split: v }); seg.append(b); }
    ly.append(seg);
    const rr = $('div', 'ds-row'), reset = $('button', 'ds-btn', esc(_t('비율을 반반으로 되돌리기')));
    reset.type = 'button'; reset.disabled = Math.abs(p.ratio - 0.5) < 0.005; reset.onclick = () => set({ ratio: 0.5 });
    rr.append($('span', 'ds-note', esc(_t('지금 비율: {0}% / {1}%', Math.round(p.ratio * 100), 100 - Math.round(p.ratio * 100)))), reset);
    ly.append(rr, $('p', 'ds-hint', esc(_t('자동은 넓은 화면에서 좌우로, 높은 화면에서 위아래로 나눠요. 폭이 640 px 이하이면 늘 위아래로 놓여요.'))));
    if (p.wm === 'float') ly.append($('p', 'ds-hint', esc(_t('창 배치는 타일링에서 쓰여요.'))));
    // the backdrop: the glass themes', or the palaces' own while a palace theme is on
    const { key: bkey, palace, bd } = bdFor(p);
    const gs = palace ? sec(_t('궁전 테마 배경'), _t('궁전 테마에서는 궁전 뒤의 하늘로, 궁전(실내) 테마에서는 창밖으로 보이는 배경이에요. 기본 하늘은 테마의 맑은 하늘이에요.'))
      : sec(_t('유리 테마 배경'), _t('투명한 유리·반투명한 유리 테마에서 뒤에 보이는 배경이에요.') + (DASH_GLASS.indexOf(p.look) < 0 ? ' ' + _t('지금 테마에서는 보이지 않아요.') : ''));
    const walls = $('div', 'ds-walls');
    if (palace) {
      const t = $('button', 'ds-wall' + (bd.kind === 'theme' ? ' on' : ''), `<i style="background:${PALACE_SKY.replace(/"/g, "'")}"></i><span>${esc(_t('기본 하늘'))}</span>`);
      t.type = 'button'; t.dataset.backdrop = 'theme'; t.onclick = () => set({ [bkey]: { kind: 'theme', value: '', fit: bd.fit } }); walls.append(t);
    }
    for (const [k, v] of Object.entries(DASH_BACKDROPS)) {
      const t = $('button', 'ds-wall' + (bd.kind === 'preset' && bd.value === k ? ' on' : ''), `<i style="background:${v.css.replace(/"/g, "'")}"></i><span>${esc(v.label)}</span>`);
      t.type = 'button'; t.dataset.backdrop = k; t.onclick = () => set({ [bkey]: { kind: 'preset', value: k, fit: bd.fit } }); walls.append(t);
    }
    gs.append(walls);
    const imgs = W.listing ? W.listing.entries.filter(e => e.type === 'image') : [];
    const f = $('div', 'ds-form');
    f.innerHTML = `<label><span>${_t('단색')}</span><input type="color" data-c value="${bd.kind === 'color' && /^#[0-9a-f]{6}$/i.test(bd.value) ? bd.value : '#3a6f9c'}"></label>
      <label><span>${_t('이미지 엔트리')}</span><select data-e><option value="">— ${_t('고르기')} —</option>${imgs.map(e => `<option value="${e.id}"${bd.kind === 'entry' && bd.value === e.id ? ' selected' : ''}>${esc(e.name + '.' + e.ext)}</option>`).join('')}</select></label>
      <label><span>${_t('이미지 주소')}</span><span class="ds-inline"><input data-u placeholder="${_t('https://… 또는 data:image')}/…" value="${bd.kind === 'url' ? esc(bd.value) : ''}"><button type="button" class="ds-btn" data-ua>${_t('적용')}</button></span></label>
      <label><span>${_t('맞춤')}</span><select data-f>${[['cover', _t('채우기')], ['contain', _t('맞추기')], ['tile', _t('바둑판')], ['center', _t('가운데')]].map(([v, l]) => `<option value="${v}"${bd.fit === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label>`;
    gs.append(f);
    const q = sel => f.querySelector(sel);
    if (!imgs.length) q('[data-e]').disabled = true;
    q('[data-c]').onchange = () => set({ [bkey]: { kind: 'color', value: q('[data-c]').value, fit: bd.fit } });
    q('[data-e]').onchange = () => { if (q('[data-e]').value) set({ [bkey]: { kind: 'entry', value: q('[data-e]').value, fit: q('[data-f]').value } }); };
    q('[data-ua]').onclick = () => { const u = q('[data-u]').value.trim(); if (!/^(https?:|data:image\/)/i.test(u)) return W.toast(_t('http(s) 주소나 data:image 주소를 넣으세요')); set({ [bkey]: { kind: 'url', value: u, fit: q('[data-f]').value } }); };
    q('[data-f]').onchange = () => set({ [bkey]: Object.assign({}, bd, { fit: q('[data-f]').value }) });
    body.scrollTop = top;
  }

  /* ---------- the flat dashboard's settings panel (the dock's ⚙, WM.hooks.dashPanel) ----------
   * The quick settings beside the work: the theme, the window layout, the glass themes' backdrop (presets), the display
   * language, and a way into the full settings app (colour, image entry, image address, fit). Kept in prefs.dashboard
   * like the app's; a change redraws the panel with the chrome (WM.setPrefs). */
  function dashPanel(el) {
    const p = WM.dashPref(), set = patch => WM.setPrefs('dashboard', patch);
    const sec = t => el.append($('div', 'dash-sec', `<span class="l">${esc(t)}</span>`));
    if (W.ictui) W.ictui.section(el, 'fd'); // ICT-UI (ictui.js): the switch, its colour theme and mode
    sec(_t('테마'));
    el.append(lookPicker(p, 'fd', () => WM.renderChrome()));
    if (p.look === 'glass') {
      sec(_t('유리 종류'));
      const ag = $('div', 'fd-seg');
      for (const [v, l] of aeroKinds()) { const b = $('button', v === p.aero ? 'on' : '', esc(l)); b.type = 'button'; b.dataset.aero = v; b.setAttribute('aria-pressed', v === p.aero ? 'true' : 'false'); b.onclick = () => set({ aero: v }); ag.append(b); }
      el.append(ag);
    }
    if (p.look === 'suit') { sec(_t('정장 원단')); el.append(suitSeg('fd-seg', p, set)); }
    // the window manager: tiling (at most two windows) or floating windows
    sec(_t('창 관리자'));
    el.append(wmSeg('fd-seg'));
    el.append($('p', 'fd-hint', esc(_t('타일링은 창을 두 개까지 화면에 나눠 보여요. 플로팅은 웹 데스크톱처럼 창을 옮기고 크기를 바꿔요.'))));
    sec(_t('창 배치'));
    if (p.wm === 'float') el.append($('p', 'fd-hint', esc(_t('창 배치는 타일링에서 쓰여요.'))));
    const seg = $('div', 'fd-seg');
    for (const [v, l] of [['auto', _t('자동')], ['row', _t('좌우로')], ['col', _t('위아래로')]]) { const b = $('button', v === p.split ? 'on' : '', esc(l)); b.type = 'button'; b.dataset.split = v; b.setAttribute('aria-pressed', v === p.split ? 'true' : 'false'); b.onclick = () => set({ split: v }); seg.append(b); }
    el.append(seg);
    const reset = $('button', 'fd-pbtn', esc(_t('비율을 반반으로 되돌리기'))); reset.type = 'button';
    reset.disabled = Math.abs(p.ratio - 0.5) < 0.005; reset.onclick = () => set({ ratio: 0.5 });
    el.append(reset);
    const { key: bkey, palace, bd } = bdFor(p);
    sec(palace ? _t('궁전 테마 배경') : _t('유리 테마 배경'));
    if (!palace && DASH_GLASS.indexOf(p.look) < 0) el.append($('p', 'fd-hint', esc(_t('지금 테마에서는 보이지 않아요.'))));
    const walls = $('div', 'fd-walls');
    if (palace) {
      const t = $('button', 'fd-wall' + (bd.kind === 'theme' ? ' on' : ''), `<i style="background:${PALACE_SKY.replace(/"/g, "'")}"></i><span>${esc(_t('기본 하늘'))}</span>`);
      t.type = 'button'; t.dataset.backdrop = 'theme'; t.title = _t('기본 하늘'); t.onclick = () => set({ [bkey]: { kind: 'theme', value: '', fit: bd.fit } }); walls.append(t);
    }
    for (const [k, v] of Object.entries(DASH_BACKDROPS)) {
      const t = $('button', 'fd-wall' + (bd.kind === 'preset' && bd.value === k ? ' on' : ''), `<i style="background:${v.css.replace(/"/g, "'")}"></i><span>${esc(v.label)}</span>`);
      t.type = 'button'; t.dataset.backdrop = k; t.title = v.label; t.onclick = () => set({ [bkey]: { kind: 'preset', value: k, fit: bd.fit } }); walls.append(t);
    }
    el.append(walls);
    // hiding the now panel and dock: a switch, held on in pro mode
    sec(_t('패널 숨기기'));
    const hideOn = p.pro || p.hide;
    const hide = $('button', 'fd-pro fd-hide' + (hideOn ? ' on' : ''), `<span class="fd-sw" aria-hidden="true"><i></i></span><span class="l">${esc(hideOn ? _t('패널 숨기기 켜짐') : _t('패널 숨기기 꺼짐'))}</span>`);
    hide.type = 'button'; hide.setAttribute('role', 'switch'); hide.setAttribute('aria-checked', hideOn ? 'true' : 'false'); hide.setAttribute('aria-label', _t('패널 숨기기'));
    if (p.pro) hide.disabled = true; else hide.onclick = () => WM.setDashHide(!p.hide);
    el.append(hide);
    el.append($('p', 'fd-hint', esc(p.pro ? _t('프로 모드에서는 항상 켜져 있어요.') : _t('패널이나 다른 곳을 누르거나 입력하면 now 패널과 독이 1/3 높이로 줄고, 창이 그만큼 커져요.'))));
    // with the floating window manager: how far a press on the title bar of a window that is not maximised may move and
    // still hide or bring back the panels (prefs.dashboard.hideMove, WM.setDashHideMove; the label follows the slider,
    // the setting is kept when it is let go)
    const mv = $('div', 'fd-move', `<label><span class="l">${esc(_t('제목 표시줄 이동 허용 거리'))}</span><span class="fd-inline"><input type="range" min="1" max="100" step="1" value="${p.hideMove}" data-hm><b data-hmv>${p.hideMove} px</b></span></label>`);
    const hm = mv.querySelector('[data-hm]'), hmv = mv.querySelector('[data-hmv]');
    hm.setAttribute('aria-label', _t('제목 표시줄 이동 허용 거리'));
    hm.oninput = () => { hmv.textContent = hm.value + ' px'; };
    hm.onchange = () => WM.setDashHideMove(+hm.value);
    el.append(mv);
    el.append($('p', 'fd-hint', esc(_t('플로팅 창 관리자에서 최대화되지 않은 창의 제목 표시줄은, 누른 곳과 뗀 곳이 이 거리보다 가까울 때만 패널을 줄이거나 펼쳐요. 창을 끌어 옮기면 패널은 그대로예요.'))));
    // the pro mode: a switch, what it adds, and its keys
    sec(_t('프로 모드'));
    const pro = $('button', 'fd-pro' + (p.pro ? ' on' : ''), `<span class="fd-sw" aria-hidden="true"><i></i></span><span class="l">${esc(p.pro ? _t('프로 모드 켜짐') : _t('프로 모드 꺼짐'))}</span>`);
    pro.type = 'button'; pro.setAttribute('role', 'switch'); pro.setAttribute('aria-checked', p.pro ? 'true' : 'false'); pro.setAttribute('aria-label', _t('프로 모드'));
    pro.onclick = () => WM.setDashPro(!p.pro);
    el.append(pro);
    el.append($('p', 'fd-hint', esc(_t('명령 팔레트(Ctrl+K), 단축키, 워크스페이스별 창 배치 기억, 최근 연 엔트리를 더해 일을 빨리 하고 전환 비용을 줄여요.'))));
    if (p.pro) {
      const keys = $('div', 'fd-keys');
      for (const [k, l] of [['Ctrl K', _t('명령 팔레트')], ['Alt 1…9', _t('독의 n번째 창')], ['Alt `', _t('바로 전 창')], ['Alt 0', _t('홈 ↔ 창')], ['Alt O', _t('다른 창으로')], ['Alt X', _t('두 창 자리 바꾸기')], ['Alt R', _t('리본 숨기기/보이기')], ['Alt M', _t('창 최소화')], ['Alt W', _t('창 닫기')]])
        keys.append($('kbd', '', esc(k)), $('span', '', esc(l)));
      el.append(keys);
    }
    sec(_t('표시 언어'));
    const lg = $('button', 'fd-pbtn', '🌐 ' + esc(_t('Display language')) + '…'); lg.type = 'button';
    lg.onclick = () => { const r = lg.getBoundingClientRect(); WM.langMenu(r.left, r.bottom + 4); };
    el.append(lg);
    const all = $('button', 'fd-pbtn pri', '⚙ ' + esc(_t('모든 대시보드 설정 열기'))); all.type = 'button';
    all.onclick = () => { WM.fdClose(); dashSettings(); };
    el.append(all);
  }

  /* ---------- the flat dashboard's pro mode: the entries opened lately ----------
   * Each workspace's list (newest first, 30 at most) is kept with the user's data in that workspace (W.save('fdrecent'));
   * an entry is noted when it is opened while the flat dashboard is in pro mode (WM.fdPro), whatever opened it. */
  const RECENT_MAX = 30, recentByWs = {};
  function recentEntries() {
    const ws = W.ws; if (!ws) return [];
    if (!recentByWs[ws]) { recentByWs[ws] = []; W.load('fdrecent', []).then(l => { if (!Array.isArray(l)) return; const now = recentByWs[ws]; recentByWs[ws] = now.concat(l.filter(r => r && /^e[0-9a-f]+$/.test(r.id) && !now.some(n => n.id === r.id))).slice(0, RECENT_MAX); if (now.length) W.save('fdrecent', recentByWs[ws]); if (WM.fdPro()) WM.renderChrome(); }); }
    return recentByWs[ws].map(r => ({ r, e: W.entry(r.id) })).filter(x => x.e).map(({ r, e }) => ({ id: e.id, name: e.name + '.' + e.ext, meta: W.folderPath(e.folder) + ' · ' + ago(r.at), icon: W.iconOf(e.type) }));
  }
  function noteRecent(eid) {
    const ws = W.ws; if (!ws || !W.entry(eid)) return;
    recentEntries(); // loads the list once
    const l = recentByWs[ws].filter(r => r.id !== eid);
    l.unshift({ id: eid, at: Date.now() });
    recentByWs[ws] = l.slice(0, RECENT_MAX);
    W.save('fdrecent', recentByWs[ws]);
  }
  const openEntry = W.openEntry;
  W.openEntry = function (eid) { if (WM.fdPro()) noteRecent(eid); return openEntry.apply(this, arguments); };

  /* ---------- dashboard home ---------- */
  let dashQuery = '', workspaces = null;
  const ago = t => { if (!t) return ''; const s = (Date.now() - t) / 1000; return s < 60 ? _t('방금') : s < 3600 ? _t('{0}분 전', Math.floor(s / 60)) : s < 86400 ? _t('{0}시간 전', Math.floor(s / 3600)) : _t('{0}일 전', Math.floor(s / 86400)); };
  function dashHome(el) {
    const L = W.listing;
    if (!L) { el.innerHTML = `<div class="dash-empty">${_t('워크스페이스를 불러오는 중')}…</div>`; return; }
    const typeCount = {}; for (const e of L.entries) typeCount[e.type] = (typeCount[e.type] || 0) + 1;
    el.innerHTML = `<input class="dash-search" placeholder="${_t('엔트리 검색 — 이름, 종류, 폴더 (Enter: 첫 결과 열기)')}">
      <div class="dash-stats">
        <div class="dash-stat"><div class="n">${L.entries.length}</div><div class="k">${_t('엔트리')}</div></div>
        <div class="dash-stat"><div class="n">${L.folders.length}</div><div class="k">${_t('폴더')}</div></div>
        <div class="dash-stat"><div class="n">${Object.keys(L.members || {}).length}</div><div class="k">${_t('멤버 (인스턴스 인덱스)')}</div></div>
        <div class="dash-stat"><div class="n">${WM.wins.length}</div><div class="k">${_t('열린 창')}</div></div>
      </div>
      <div class="dash-grid">
        <div class="dash-card" style="grid-row:span 2"><h3><span data-rt>${_t('최근에 바뀐 엔트리')}</span><a data-exp>${_t('탐색기 열기')} ↗</a></h3><div data-list></div></div>
        <div class="dash-card"><h3>${_t('도구')}</h3><div class="dash-apps" data-apps></div></div>
        <div class="dash-card"><h3>${_t('폴더')}</h3><div data-folders></div></div>
        <div class="dash-card"><h3>${_t('엔트리 종류')}</h3><div>${Object.keys(typeCount).sort((a, b) => typeCount[b] - typeCount[a]).map(t => `<div class="dash-row" data-type="${esc(t)}"><span>${W.iconOf(t)}</span><span class="nm">${esc(t)}</span><span class="dash-tag">${typeCount[t]}</span></div>`).join('') || `<div class="dash-empty">${_t('아직 엔트리가 없습니다')}</div>`}</div></div>
        <div class="dash-card"><h3><span>${_t('워크스페이스')}</span><a data-set>${_t('설정')} ↗</a></h3><div data-ws><div class="dash-empty">…</div></div></div>
      </div>`;
    const q = s => el.querySelector(s), search = q('.dash-search');
    search.value = dashQuery;
    const list = () => {
      const needle = dashQuery.trim().toLowerCase();
      const rows = L.entries.filter(e => !needle || `${e.name}.${e.ext} ${e.type} ${W.folderPath(e.folder)}`.toLowerCase().includes(needle))
        .sort((a, b) => (b.updated || 0) - (a.updated || 0)).slice(0, needle ? 50 : 12);
      q('[data-rt]').textContent = needle ? _t('검색 결과 {0}개', rows.length) : _t('최근에 바뀐 엔트리');
      q('[data-list]').innerHTML = rows.map(e => `<div class="dash-row" data-e="${e.id}"><span>${W.iconOf(e.type)}</span><span class="nm">${esc(e.name + '.' + e.ext)}<br><span class="meta">${esc(W.folderPath(e.folder))}</span></span><span class="meta">v${e.head} · ${ago(e.updated)}</span></div>`).join('') || `<div class="dash-empty">${needle ? _t('일치하는 엔트리가 없습니다') : _t('아직 엔트리가 없습니다')}</div>`;
      return rows;
    };
    let rows = list();
    search.oninput = () => { dashQuery = search.value; rows = list(); };
    search.onkeydown = e => { if (e.key === 'Enter' && rows[0]) W.openEntry(rows[0].id, {}); };
    q('[data-list]').onclick = e => { const r = e.target.closest('[data-e]'); if (r) W.openEntry(r.dataset.e, {}); };
    q('[data-list]').oncontextmenu = e => { const r = e.target.closest('[data-e]'); if (r) { e.preventDefault(); W.openWith(r.dataset.e, e.clientX, e.clientY, {}); } };
    q('[data-exp]').onclick = () => W.apps.explorer();
    q('[data-set]').onclick = () => W.apps.settings();
    for (const t of el.querySelectorAll('[data-type]')) t.onclick = () => { dashQuery = t.dataset.type; search.value = dashQuery; rows = list(); search.focus(); };
    const apps = q('[data-apps]');
    for (const l of WM.launchers) { const a = $('div', 'dash-app', `<div class="g">${esc(l.icon)}</div>${esc(l.label)}`); a.onclick = l.fn; apps.append(a); }
    const subs = L.folders.filter(f => f.parent === 'root');
    q('[data-folders]').innerHTML = subs.map(f => `<div class="dash-row" data-f="${f.id}"><span>${f.inScope === false ? '🔒' : '📁'}</span><span class="nm">${esc(f.name)}</span><span class="meta">${_t('{0}개', L.entries.filter(e => e.folder === f.id).length)}</span></div>`).join('') || `<div class="dash-empty">${_t('하위 폴더가 없습니다')}</div>`;
    q('[data-folders]').onclick = e => { const r = e.target.closest('[data-f]'); if (r) W.apps.explorer({ folder: r.dataset.f }); };
    const wsEl = q('[data-ws]');
    const drawWs = () => { wsEl.innerHTML = workspaces.map(w => `<div class="dash-row" data-w="${w.id}"><span>${w.id === W.ws ? '●' : '○'}</span><span class="nm">${esc(w.name)}</span><span class="meta">${_t('멤버 {0}', w.members)}</span></div>`).join(''); };
    wsEl.onclick = async e => { const r = e.target.closest('[data-w]'); if (r && r.dataset.w !== W.ws) { await W.useWorkspace(r.dataset.w); } };
    if (workspaces) drawWs();
    W.api('GET', '/wspc/api/ws').then(l => { workspaces = l; if (el.contains(wsEl)) drawWs(); }).catch(() => { wsEl.innerHTML = `<div class="dash-empty">${_t('목록을 불러오지 못했습니다')}</div>`; });
    if (dashQuery) setTimeout(() => { search.focus(); search.setSelectionRange(dashQuery.length, dashQuery.length); }, 0);
  }

  /* ---------- hooks ---------- */
  Object.assign(WM.hooks, {
    status: () => W.listing ? { ws: W.listing.name, entries: W.listing.entries.length, folders: W.listing.folders.length, members: Object.keys(W.listing.members || {}).length } : null,
    customize(theme, section) { if (theme === 'kde3') kdeControl(); else if (theme === 'plasma4') plasmaSettings(); else if (theme === 'gnome2') gnomeAppearance(section); },
    widgets: () => WM.theme === 'gnome2' ? widgets() : [],
    widgetApi: () => ({
      wspc: W, open: name => W.apps[name] && W.apps[name](),
      load: (key, def) => W.load('widget-' + String(key).toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 20), def),
      save: (key, value) => W.save('widget-' + String(key).toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 20), value),
    }),
    applied: () => { if (WM.hub === 'modern') { applyModern(); loadCustomThemes(); } else clearModern(); applyWallpaper(); if (dashSetWin && WM.wins.includes(dashSetWin)) drawDashSettings(dashSetWin.body); },
    dashHome,
    dashSettings,
    dashPanel,
    // the flat dashboard's pro mode: the entries for its command palette, and the ones opened lately here
    entries: () => W.listing ? W.listing.entries.map(e => ({ id: e.id, name: e.name + '.' + e.ext, meta: W.folderPath(e.folder), icon: W.iconOf(e.type) })) : [],
    openEntry: id => W.openEntry(id, {}),
    recentEntries,
    modernSettings,
    // the modern hub's dash panel: the workspaces to move to
    workspaces: () => W.api('GET', '/wspc/api/ws').then(l => l.map(w => ({ id: w.id, name: w.name, meta: _t('멤버 {0}', w.members) }))),
    currentWorkspace: () => W.ws,
    useWorkspace: id => W.useWorkspace(id).catch(e => W.toast((_t('워크스페이스를 바꾸지 못했습니다') + ': ') + e.message, 5000)),
  });
  WM.onPrefs = prefs => saveDesk({ prefs });
  WM.onTheme = t => saveDesk({ theme: t });
  WM.onHub = h => saveDesk({ hub: h });
  W.listeners.push(() => {
    if (WM.dashLike() && WM.homeEl && !WM.homeEl.hidden) { const a = document.activeElement, typing = a && a.classList && a.classList.contains('dash-search'); if (!typing) dashHome(WM.homeEl); }
    WM.renderChrome(); // panels that show the workspace status
  });
  Object.assign(W, { BUILTIN_WIDGETS, WALLPAPERS, MODERN_GRAPHICS: GRAPHICS, DASH_BACKDROPS });
})(window);
