/* wspc-web desktop customisation and the dashboard hub (WM.hooks):
 *   KDE 3 control centre (UI element scale, how much the panel shows), Plasma 4 panel & desktop settings (detail level,
 *   panel position, translucency, accent), GNOME 2 appearance (wallpaper) and script panel widgets, the flat dashboard
 *   home page, and the workspace status the panels show. Settings live in the instance data "desktop"
 *   { theme, hub, prefs: { kde3, plasma4, gnome2 } }.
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
    { id: 'ws-summary', name: '워크스페이스 요약', panel: 'top', code:
`api.every(5000, () => {
  const l = api.wspc.listing;
  el.textContent = l ? '🗂 ' + l.name + ' · ' + l.entries.length + '개' : '🗂 …';
});
el.onclick = () => api.open('explorer');` },
    { id: 'windows', name: '창 개수', panel: 'bottom', code:
`api.every(1000, () => {
  const n = api.wm.wins.length, here = api.wm.visible().length;
  el.textContent = '▢ ' + here + '/' + n;
  el.title = '이 작업 공간에 보이는 창 / 전체 창';
});` },
    { id: 'memo', name: '빠른 메모', panel: 'top', code:
`let text = '';
const show = () => { el.textContent = '📝 ' + (text || '메모'); el.title = text || '눌러서 메모 쓰기'; };
api.load('memo', '').then(v => { text = v || ''; show(); });
el.onclick = async () => {
  const v = await api.wspc.ask('빠른 메모', '패널에 보일 한 줄', text);
  if (v != null) { text = v.slice(0, 80); api.save('memo', text); show(); }
};
show();` },
  ];
  const NEW_WIDGET = `// el: 패널 안의 위젯 요소, api: every / wspc / open / load / save / menu / esc / $
api.every(1000, () => {
  el.textContent = '⏱ ' + new Date().toLocaleTimeString();
});`;

  const desk = () => W.data.desktop || {};
  const saveDesk = patch => { W.save('desktop', Object.assign({}, desk(), patch)); };
  const g2 = () => Object.assign({}, WM.PREFS.gnome2, WM.prefs.gnome2);
  const widgets = () => { const w = g2().widgets; return Array.isArray(w) ? w : BUILTIN_WIDGETS.map(x => Object.assign({ on: true }, x)); };

  /* ---------- GNOME 2 wallpaper ---------- */
  const WALLPAPERS = {
    tango: { label: 'Tango 파랑 (기본)', css: 'linear-gradient(160deg, #6d9ad3 0, #3465a4 45%, #1f3f72 100%)' },
    hills: { label: '초록 언덕', css: 'radial-gradient(ellipse at 50% 120%, #8ae234 0, #4e9a06 40%, transparent 41%), linear-gradient(#a7cbef, #e8f1fb 60%, #b9d78c 61%, #73a530)' },
    dusk: { label: '해질녘', css: 'linear-gradient(#2e3456 0, #7a4f7d 45%, #f0a35e 80%, #f8d488)' },
    graphite: { label: '흑연', css: 'repeating-linear-gradient(45deg, rgba(255,255,255,.03) 0 2px, transparent 2px 7px), linear-gradient(#5a5f66, #2e3236)' },
    sand: { label: '모래', css: 'radial-gradient(circle at 30% 30%, #f5e6c8, #d2b48c 60%, #a8865a)' },
  };
  let wallUrl = null, wallFor = null;
  async function applyWallpaper() {
    const d = WM.desktop; if (!d) return;
    if (WM.hub !== 'desktop' || WM.theme !== 'gnome2') { d.style.background = ''; return; }
    const wp = g2().wallpaper || { kind: 'preset', value: 'tango' }, fit = wp.fit || 'cover';
    const sizing = fit === 'tile' ? 'auto' : fit === 'center' ? 'auto' : 'cover', repeat = fit === 'tile' ? 'repeat' : 'no-repeat';
    const img = url => `#2b4f80 url("${url.replace(/["\\]/g, encodeURIComponent)}") center / ${sizing} ${repeat}`;
    if (wp.kind === 'color' && /^#[0-9a-f]{6}$/i.test(wp.value)) d.style.background = wp.value;
    else if (wp.kind === 'url' && /^(https?:|data:image\/)/i.test(wp.value)) d.style.background = img(wp.value);
    else if (wp.kind === 'entry' && wp.value) {
      try {
        if (wallFor !== wp.value) { const blob = await (await W.wsApi('GET', `/entries/${wp.value}/raw`, null, true)).blob(); if (wallUrl) URL.revokeObjectURL(wallUrl); wallUrl = URL.createObjectURL(blob); wallFor = wp.value; }
        if (WM.theme === 'gnome2' && WM.hub === 'desktop') d.style.background = img(wallUrl);
      } catch (e) { W.toast('배경 그림을 불러오지 못했습니다: ' + e.message); d.style.background = WALLPAPERS.tango.css; }
    } else d.style.background = (WALLPAPERS[wp.value] || WALLPAPERS.tango).css;
  }

  /* ---------- dialogs ---------- */
  async function kdeControl() {
    const p = Object.assign({}, WM.PREFS.kde3, WM.prefs.kde3);
    const v = await W.form('KDE 제어 센터 · 모양과 패널', [
      { name: 'scale', label: 'UI 요소 크기 (제목 표시줄, 단추, 패널, 글자)', type: 'select', value: String(p.scale), options: [[0.85, '작게'], [1, '보통'], [1.2, '크게'], [1.4, '아주 크게']].map(([v, l]) => ({ value: String(v), label: l })) },
      { name: 'info', label: '패널에 보이는 정보의 양', type: 'select', value: p.info, options: [['minimal', '최소 — K 메뉴, 아이콘만 있는 작업 표시줄, 페이저, 시계'], ['normal', '보통 — + 빠른 실행, 창 제목'], ['rich', '풍부 — + 창의 데스크·상태, 페이저의 창 점, 시스템 트레이(워크스페이스·엔트리·창), 날짜']].map(([v, l]) => ({ value: v, label: l })) },
    ], '적용');
    if (v) WM.setPrefs('kde3', { scale: +v.scale, info: v.info });
  }
  async function plasmaSettings() {
    const p = Object.assign({}, WM.PREFS.plasma4, WM.prefs.plasma4);
    const v = await W.form('Plasma 패널·데스크톱 설정', [
      { name: 'detail', label: '정보 표시 (패널의 ◨ 단추, 우클릭 메뉴로도 전환)', type: 'select', value: p.detail, options: [{ value: 'compact', label: '간단히 — 아이콘 작업 관리자, 시각' }, { value: 'detailed', label: '자세히 — 창 제목·상태, 날짜, 트레이 정보, 데스크톱 plasmoid' }] },
      { name: 'pos', label: '패널 위치', type: 'select', value: p.pos, options: [{ value: 'bottom', label: '아래' }, { value: 'top', label: '위' }] },
      { name: 'opacity', label: '패널 불투명도', type: 'select', value: String(p.opacity), options: [0.35, 0.5, 0.62, 0.72, 0.85, 0.95].map(o => ({ value: String(o), label: Math.round(o * 100) + '%' })) },
      { name: 'accent', label: '강조 색', type: 'color', value: p.accent },
      { name: 'glass', label: '창 제목 표시줄 반투명(블러)', type: 'select', value: p.glass ? '1' : '0', options: [{ value: '1', label: '켜기' }, { value: '0', label: '끄기' }] },
    ], '적용');
    if (v) WM.setPrefs('plasma4', { detail: v.detail, pos: v.pos, opacity: +v.opacity, accent: /^#[0-9a-f]{6}$/i.test(v.accent) ? v.accent : p.accent, glass: v.glass === '1' });
  }
  function gnomeAppearance(tab) {
    const win = WM.open({ title: '모양새 기본 설정 (GNOME 2)', icon: '🖼', width: 640, height: 540 });
    win.body.innerHTML = `<div class="toolbar"><button data-t="wallpaper">🖼 배경</button><button data-t="widgets">⚙ 패널 위젯</button></div><div class="pad" data-b></div>`;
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
      <label>단색 <input type="color" data-c value="${wp.kind === 'color' ? esc(wp.value) : '#3465a4'}"> <button class="btn" data-cs>단색으로</button></label>
      <label>그림 주소 (http, https, data:image) <input data-u style="width:100%" value="${wp.kind === 'url' ? esc(wp.value) : ''}" placeholder="https://…"></label>
      <label>워크스페이스의 그림 엔트리 <select data-e><option value="">—</option>${images.map(e => `<option value="${e.id}"${wp.kind === 'entry' && wp.value === e.id ? ' selected' : ''}>${esc(W.folderPath(e.folder) + ' / ' + e.name + '.' + e.ext)}</option>`).join('')}</select></label>
      <label>배치 <select data-f>${[['cover', '화면 채우기'], ['center', '가운데'], ['tile', '바둑판']].map(([v, l]) => `<option value="${v}"${wp.fit === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
      <div><button class="btn" data-ok>그림 적용</button> <span class="muted">${WM.theme === 'gnome2' ? '' : '(GNOME 2 테마에서 보입니다)'}</span></div></div>`;
    const q = s => el.querySelector(s), set = w => WM.setPrefs('gnome2', { wallpaper: Object.assign({ fit: q('[data-f]').value }, w) });
    q('[data-pre]').onclick = e => { const t = e.target.closest('[data-k]'); if (t) { set({ kind: 'preset', value: t.dataset.k }); wallTab(el); } };
    q('[data-cs]').onclick = () => set({ kind: 'color', value: q('[data-c]').value });
    q('[data-ok]').onclick = () => {
      const u = q('[data-u]').value.trim(), e = q('[data-e]').value;
      if (e) set({ kind: 'entry', value: e });
      else if (/^(https?:|data:image\/)/i.test(u)) set({ kind: 'url', value: u });
      else W.toast('그림 주소(http/https/data:image)나 그림 엔트리를 고르세요');
    };
    q('[data-f]').onchange = () => { const cur = g2().wallpaper || {}; WM.setPrefs('gnome2', { wallpaper: Object.assign({}, cur, { fit: q('[data-f]').value }) }); };
  }
  function widgetsTab(el) {
    const list = widgets();
    const save = l => WM.setPrefs('gnome2', { widgets: l });
    el.innerHTML = `<p class="muted" style="margin-top:0">위젯은 <code>function (el, api) { … }</code>의 본문인 스크립트입니다. 이 페이지에서 이 인스턴스로 실행되고, 이 인스턴스만 바꿀 수 있습니다.
      api: <code>every(ms, fn)</code>, <code>wspc</code>, <code>wm</code>, <code>open(앱)</code>, <code>load(key, 기본값)</code>/<code>save(key, 값)</code>, <code>menu(x, y, 항목, 제목)</code>, <code>esc</code>, <code>$</code>. 정리할 것이 있으면 <code>{ destroy() }</code>를 돌려주세요.</p>
      <table class="grid" style="width:100%">${list.map((w, i) => `<tr><td><input type="checkbox" data-on="${i}"${w.on !== false ? ' checked' : ''}></td><td>${esc(w.name || w.id)}</td>
        <td><select data-p="${i}"><option value="top"${(w.panel || 'top') === 'top' ? ' selected' : ''}>위 패널</option><option value="bottom"${w.panel === 'bottom' ? ' selected' : ''}>아래 패널</option></select></td>
        <td><button class="btn small" data-ed="${i}">편집</button> <button class="btn small" data-up="${i}">▲</button> <button class="btn small" data-del="${i}">삭제</button></td></tr>`).join('') || '<tr><td class="muted">위젯 없음</td></tr>'}</table>
      <div style="margin-top:8px;display:flex;gap:6px;flex-wrap:wrap"><button class="btn" data-new>＋ 새 위젯</button><button class="btn" data-reset>기본 위젯으로 되돌리기</button></div>`;
    const q = s => el.querySelectorAll(s), upd = (i, patch) => { const l = widgets().map(x => Object.assign({}, x)); Object.assign(l[i], patch); save(l); widgetsTab(el); };
    for (const c of q('[data-on]')) c.onchange = () => upd(+c.dataset.on, { on: c.checked });
    for (const c of q('[data-p]')) c.onchange = () => upd(+c.dataset.p, { panel: c.value });
    for (const b of q('[data-del]')) b.onclick = () => { const l = widgets().slice(); l.splice(+b.dataset.del, 1); save(l); widgetsTab(el); };
    for (const b of q('[data-up]')) b.onclick = () => { const i = +b.dataset.up; if (!i) return; const l = widgets().slice(); [l[i - 1], l[i]] = [l[i], l[i - 1]]; save(l); widgetsTab(el); };
    for (const b of q('[data-ed]')) b.onclick = () => editWidget(+b.dataset.ed, () => widgetsTab(el));
    el.querySelector('[data-new]').onclick = () => editWidget(-1, () => widgetsTab(el));
    el.querySelector('[data-reset]').onclick = () => { if (confirm('위젯 목록을 기본 위젯 세 개로 되돌릴까요? 직접 만든 위젯은 지워집니다.')) { save(null); widgetsTab(el); } };
  }
  function editWidget(i, done) {
    const cur = i >= 0 ? widgets()[i] : { id: 'w' + Date.now().toString(36), name: '새 위젯', panel: 'top', code: NEW_WIDGET, on: true };
    const win = WM.open({ title: '패널 위젯 편집 · ' + (cur.name || cur.id), icon: '⚙', width: 620, height: 460 });
    win.body.innerHTML = `<form class="dialog" style="height:100%;display:flex;flex-direction:column">
      <label><span>이름</span><input name="name" value="${esc(cur.name || '')}"></label>
      <label style="flex:1;display:flex;flex-direction:column"><span>스크립트 — function (el, api) { … }의 본문</span><textarea name="code" class="mono" spellcheck="false" style="flex:1;min-height:200px">${esc(cur.code)}</textarea></label>
      <div style="display:flex;gap:6px;justify-content:flex-end"><button type="button" class="btn" data-x>취소</button><button class="btn">저장하고 실행</button></div></form>`;
    const f = win.body.querySelector('form');
    win.body.querySelector('[data-x]').onclick = () => WM.close(win);
    f.onsubmit = e => {
      e.preventDefault();
      try { new Function('el', 'api', f.elements.code.value); } catch (err) { W.toast('스크립트 문법 오류: ' + err.message, 5000); return; }
      const l = widgets().map(x => Object.assign({}, x)), w = Object.assign({}, cur, { name: f.elements.name.value.trim().slice(0, 40) || cur.id, code: f.elements.code.value });
      if (i >= 0) l[i] = w; else l.push(w);
      WM.setPrefs('gnome2', { widgets: l }); WM.close(win); if (done) done();
    };
  }

  /* ---------- dashboard home ---------- */
  let dashQuery = '', workspaces = null;
  const ago = t => { if (!t) return ''; const s = (Date.now() - t) / 1000; return s < 60 ? '방금' : s < 3600 ? Math.floor(s / 60) + '분 전' : s < 86400 ? Math.floor(s / 3600) + '시간 전' : Math.floor(s / 86400) + '일 전'; };
  function dashHome(el) {
    const L = W.listing;
    if (!L) { el.innerHTML = '<div class="dash-empty">워크스페이스를 불러오는 중…</div>'; return; }
    const typeCount = {}; for (const e of L.entries) typeCount[e.type] = (typeCount[e.type] || 0) + 1;
    el.innerHTML = `<input class="dash-search" placeholder="엔트리 검색 — 이름, 종류, 폴더 (Enter: 첫 결과 열기)">
      <div class="dash-stats">
        <div class="dash-stat"><div class="n">${L.entries.length}</div><div class="k">엔트리</div></div>
        <div class="dash-stat"><div class="n">${L.folders.length}</div><div class="k">폴더</div></div>
        <div class="dash-stat"><div class="n">${Object.keys(L.members || {}).length}</div><div class="k">멤버 (인스턴스 인덱스)</div></div>
        <div class="dash-stat"><div class="n">${WM.wins.length}</div><div class="k">열린 창</div></div>
      </div>
      <div class="dash-grid">
        <div class="dash-card" style="grid-row:span 2"><h3><span data-rt>최근에 바뀐 엔트리</span><a data-exp>탐색기 열기 ↗</a></h3><div data-list></div></div>
        <div class="dash-card"><h3>도구</h3><div class="dash-apps" data-apps></div></div>
        <div class="dash-card"><h3>폴더</h3><div data-folders></div></div>
        <div class="dash-card"><h3>엔트리 종류</h3><div>${Object.keys(typeCount).sort((a, b) => typeCount[b] - typeCount[a]).map(t => `<div class="dash-row" data-type="${esc(t)}"><span>${W.iconOf(t)}</span><span class="nm">${esc(t)}</span><span class="dash-tag">${typeCount[t]}</span></div>`).join('') || '<div class="dash-empty">아직 엔트리가 없습니다</div>'}</div></div>
        <div class="dash-card"><h3><span>워크스페이스</span><a data-set>설정 ↗</a></h3><div data-ws><div class="dash-empty">…</div></div></div>
      </div>`;
    const q = s => el.querySelector(s), search = q('.dash-search');
    search.value = dashQuery;
    const list = () => {
      const needle = dashQuery.trim().toLowerCase();
      const rows = L.entries.filter(e => !needle || `${e.name}.${e.ext} ${e.type} ${W.folderPath(e.folder)}`.toLowerCase().includes(needle))
        .sort((a, b) => (b.updated || 0) - (a.updated || 0)).slice(0, needle ? 50 : 12);
      q('[data-rt]').textContent = needle ? `검색 결과 ${rows.length}개` : '최근에 바뀐 엔트리';
      q('[data-list]').innerHTML = rows.map(e => `<div class="dash-row" data-e="${e.id}"><span>${W.iconOf(e.type)}</span><span class="nm">${esc(e.name + '.' + e.ext)}<br><span class="meta">${esc(W.folderPath(e.folder))}</span></span><span class="meta">v${e.head} · ${ago(e.updated)}</span></div>`).join('') || `<div class="dash-empty">${needle ? '일치하는 엔트리가 없습니다' : '아직 엔트리가 없습니다'}</div>`;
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
    q('[data-folders]').innerHTML = subs.map(f => `<div class="dash-row" data-f="${f.id}"><span>${f.inScope === false ? '🔒' : '📁'}</span><span class="nm">${esc(f.name)}</span><span class="meta">${L.entries.filter(e => e.folder === f.id).length}개</span></div>`).join('') || '<div class="dash-empty">하위 폴더가 없습니다</div>';
    q('[data-folders]').onclick = e => { const r = e.target.closest('[data-f]'); if (r) W.apps.explorer({ folder: r.dataset.f }); };
    const wsEl = q('[data-ws]');
    const drawWs = () => { wsEl.innerHTML = workspaces.map(w => `<div class="dash-row" data-w="${w.id}"><span>${w.id === W.ws ? '●' : '○'}</span><span class="nm">${esc(w.name)}</span><span class="meta">멤버 ${w.members}</span></div>`).join(''); };
    wsEl.onclick = async e => { const r = e.target.closest('[data-w]'); if (r && r.dataset.w !== W.ws) { await W.useWorkspace(r.dataset.w); } };
    if (workspaces) drawWs();
    W.api('GET', '/wspc/api/ws').then(l => { workspaces = l; if (el.contains(wsEl)) drawWs(); }).catch(() => { wsEl.innerHTML = '<div class="dash-empty">목록을 불러오지 못했습니다</div>'; });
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
    applied: () => { applyWallpaper(); },
    dashHome,
  });
  WM.onPrefs = prefs => saveDesk({ prefs });
  WM.onTheme = t => saveDesk({ theme: t });
  WM.onHub = h => saveDesk({ hub: h });
  W.listeners.push(() => {
    if (WM.hub === 'dashboard' && WM.homeEl && !WM.homeEl.hidden) { const a = document.activeElement, typing = a && a.classList && a.classList.contains('dash-search'); if (!typing) dashHome(WM.homeEl); }
    WM.renderChrome(); // panels that show the workspace status
  });
  Object.assign(W, { BUILTIN_WIDGETS, WALLPAPERS });
})(window);
