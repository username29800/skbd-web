/*
 * gas2-mdl greeter (browser side): the logon / start screen of one instance. The server (gas2/server.js) puts what the
 * page needs in #gas2-boot: { who, code, name, locked, entered, purpose, note, direct, next, settings, theme }.
 *
 *   look   the sboard style: neumorphism in an sboard colour theme (SBUI.palette), light or dark; the 🎨 button picks
 *          the colour theme, the ☾ button the dark mode. Both keep their choice in this browser (localStorage
 *          'sboard.gas2@<who>'); until then the instance's greeter settings decide.
 *   form   locked and not entered: the password goes to POST /api/login, then the page loads again (the app this time);
 *          otherwise a start button: POST /gas2/api/start (passwordless: the start cookie), then the same.
 *          The greeter asked for on its own (/gas2, /<code>/gas2) goes on to the instance's pad.
 *   setup  purpose 'setup' (the root instance has no password yet, and nothing else works until it has one): a new
 *          password and its repeat go to POST /gas2/api/setup, which also logs this browser in; then the page asked for.
 *   wait   password attempts are limited (two per 10-second window, gas2/limit.js). When the server says to wait
 *          (429, or a wrong password with no attempt left in this window), the form stays off and a countdown says when
 *          the next try can go.
 */
(function (root) {
  'use strict';
  const doc = root.document;
  const $ = id => doc.getElementById(id);
  const _t = (s, ...a) => (root._t ? root._t(s, ...a) : s);
  const I18N = root.I18N, SBUI = root.SBUI;
  let B;
  try { B = JSON.parse($('gas2-boot').textContent); } catch (e) { B = { who: 'root', settings: {} }; }
  const S = Object.assign({ mode: 'system', palette: 'sboard', message: '', tips: true }, B.settings || {});
  if (I18N) I18N.apply();

  /* ---------------- colour theme and mode ---------------- */
  const KEY = 'sboard.gas2@' + B.who;
  const local = (() => { try { return JSON.parse(root.localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } })();
  const keep = () => { try { root.localStorage.setItem(KEY, JSON.stringify(local)); } catch (e) { /* private mode: this page only */ } };
  let mode = ['light', 'dark', 'system'].includes(local.mode) ? local.mode : S.mode;
  const customs = (B.themes && B.themes.length ? B.themes : B.theme ? [B.theme] : []);
  if (customs.length && SBUI) { try { SBUI.setCustomThemes(customs); } catch (e) { /* the built-in presets then */ } }
  const hasPalette = k => !!(SBUI && SBUI.THEMES && SBUI.THEMES[k]);
  let palette = hasPalette(local.palette) ? local.palette : S.palette;
  const mq = root.matchMedia ? root.matchMedia('(prefers-color-scheme: dark)') : null;
  const dark = () => mode === 'dark' || (mode === 'system' && !!(mq && mq.matches));

  const rgbOf = h => { const m = /^#?([0-9a-f]{6})/i.exec(h || ''); const n = m ? parseInt(m[1], 16) : 0; return [n >> 16 & 255, n >> 8 & 255, n & 255]; };
  const mixHex = (a, b, t) => '#' + rgbOf(a).map((c, k) => Math.round(c + (rgbOf(b)[k] - c) * t).toString(16).padStart(2, '0')).join('');
  const rgba = (h, a) => `rgba(${rgbOf(h).join(',')},${a})`;
  /** the greeter's CSS variables from an sboard palette: one surface tone with raised and pressed shadows */
  function modernVars(p) {
    const base = p.dark ? mixHex(p.surface, p.bg, 0.5) : p.surface;
    return {
      '--g-base': base, '--g-base2': mixHex(base, p.dark ? '#ffffff' : '#000000', 0.04), '--g-fg': p.fg, '--g-mute': p.mute,
      '--g-acc': p.accent, '--g-acc2': p.accent2, '--g-acc-fg': p.accentFg, '--g-point': p.point, '--g-line': rgba(p.fg, 0.10),
      '--g-sh-d': rgba(p.dark ? '#000000' : mixHex(base, '#000000', 0.45), p.dark ? 0.55 : 0.32),
      '--g-sh-l': rgba(p.dark ? mixHex(base, '#ffffff', 0.3) : '#ffffff', p.dark ? 0.10 : 0.85),
      '--g-glow1': rgba(p.accent, p.dark ? 0.22 : 0.18), '--g-glow2': rgba(p.point, p.dark ? 0.14 : 0.12),
    };
  }
  const FALLBACK = { light: { surface: '#e6e9ef', bg: '#d9dde5', fg: '#1d2230', mute: '#5d6577', accent: '#3d6df2', accent2: '#3d6df2', accentFg: '#ffffff', point: '#e8590c', dark: false },
    dark: { surface: '#262a33', bg: '#181b21', fg: '#eef1f6', mute: '#9aa3b4', accent: '#5b85f5', accent2: '#5b85f5', accentFg: '#ffffff', point: '#ff922b', dark: true } };
  function apply() {
    const body = doc.body, st = body.style;
    body.classList.add('look-modern');
    for (const k of Array.from(st)) if (k.startsWith('--g-')) st.removeProperty(k);
    const isDark = dark();
    let p;
    try { p = SBUI ? SBUI.palette(palette, isDark ? 'dark' : 'light') : null; } catch (e) { p = null; }
    p = p || FALLBACK[isDark ? 'dark' : 'light'];
    const v = modernVars(p);
    for (const k in v) st.setProperty(k, v[k]);
    const themeColor = v['--g-base'];
    body.classList.toggle('dark', isDark);
    doc.documentElement.style.colorScheme = isDark ? 'dark' : 'light';
    const meta = doc.querySelector('meta[name="theme-color"]'); if (meta) meta.content = themeColor;
    const db = $('darkBtn');
    db.setAttribute('aria-pressed', isDark ? 'true' : 'false');
    db.title = isDark ? _t('라이트 모드로') : _t('다크 모드로');
    $('darkIc').textContent = isDark ? '☀' : '☾';
    const tb = $('themeBtn');
    $('themeLbl').textContent = paletteLabel(palette);
    tb.title = _t('색 테마 고르기');
    tb.setAttribute('aria-label', tb.title);
    tb.hidden = !SBUI;
    if (!menu.hidden) fillMenu();
  }
  function paletteLabel(k) { const t = SBUI && SBUI.THEMES && SBUI.THEMES[k]; return t ? t.label : k; }

  /* the theme menu: the sboard colour themes, by mood */
  const menu = $('themeMenu');
  function fillMenu() {
    menu.textContent = '';
    const add = (label, on, pick, swatch) => {
      const b = doc.createElement('button');
      b.type = 'button'; b.setAttribute('role', 'menuitemradio'); b.setAttribute('aria-checked', on ? 'true' : 'false');
      b.className = 'mi' + (on ? ' on' : '');
      if (swatch) { const sw = doc.createElement('span'); sw.className = 'sw'; sw.setAttribute('aria-hidden', 'true'); for (const c of swatch) { const i = doc.createElement('i'); i.style.background = c; sw.appendChild(i); } b.appendChild(sw); }
      const t = doc.createElement('span'); t.textContent = label; b.appendChild(t);
      b.onclick = () => { pick(); keep(); apply(); closeMenu(true); };
      menu.appendChild(b);
    };
    const head = text => { if (!text) return; const h = doc.createElement('div'); h.className = 'mh'; h.setAttribute('role', 'presentation'); h.textContent = text; menu.appendChild(h); };
    for (const g of SBUI.themeGroups()) {
      if (!g.themes.length) continue;
      head(_t(g.ko));
      for (const k of g.themes) { const t = SBUI.THEMES[k]; add(t.label, k === palette, () => { palette = k; local.palette = k; }, [t.secondary, t.accent, t.point]); }
    }
  }
  function openMenu() {
    fillMenu(); menu.hidden = false; $('themeBtn').setAttribute('aria-expanded', 'true');
    const on = menu.querySelector('.mi.on') || menu.querySelector('.mi'); if (on) { on.focus(); if (on.scrollIntoView) on.scrollIntoView({ block: 'nearest' }); }
  }
  function closeMenu(refocus) { if (menu.hidden) return; menu.hidden = true; $('themeBtn').setAttribute('aria-expanded', 'false'); if (refocus) $('themeBtn').focus(); }
  $('themeBtn').onclick = () => (menu.hidden ? openMenu() : closeMenu(false));
  doc.addEventListener('click', e => { if (!menu.hidden && !menu.contains(e.target) && !$('themeBtn').contains(e.target)) closeMenu(false); });
  menu.addEventListener('keydown', e => {
    const items = Array.from(menu.querySelectorAll('.mi')), i = items.indexOf(doc.activeElement);
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMenu(true); }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const n = items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]; if (n) n.focus(); }
    else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); const n = e.key === 'Home' ? items[0] : items[items.length - 1]; if (n) n.focus(); }
    else if (e.key === 'Tab') closeMenu(false);
  });
  $('darkBtn').onclick = () => { mode = dark() ? 'light' : 'dark'; local.mode = mode; keep(); apply(); };
  if (mq) { const f = () => { if (mode === 'system') apply(); }; if (mq.addEventListener) mq.addEventListener('change', f); else if (mq.addListener) mq.addListener(f); }
  apply();

  /* ---------------- the instance ---------------- */
  const isRoot = !B.code;
  const name = isRoot ? _t('루트 인스턴스') : (B.name || B.code);
  $('iname').textContent = name;
  $('icode').textContent = B.code || 'root';
  $('avatar').textContent = (isRoot ? 'S' : String(name).trim().charAt(0) || 'S').toUpperCase();
  const lockPill = $('lockPill');
  const isSetup = B.purpose === 'setup';
  lockPill.textContent = isSetup ? '🔑 ' + _t('비밀번호를 정해야 해요') : B.locked ? '🔒 ' + _t('비밀번호로 보호됨') : _t('비밀번호 없음');
  lockPill.classList.toggle('locked', !!B.locked || isSetup);
  doc.title = `${name} · sboard`;

  function greeting() {
    if (S.message) return S.message;
    const h = new Date().getHours();
    return h >= 5 && h < 12 ? _t('좋은 아침이에요.') : h >= 12 && h < 18 ? _t('좋은 오후예요.') : h >= 18 && h < 23 ? _t('좋은 저녁이에요.') : _t('늦은 시간까지 수고가 많아요.');
  }
  $('greet').textContent = greeting();
  const NOTES = {
    display: () => _t('출력 화면은 루트 인스턴스의 비밀번호로 잠겨 있어요.'),
    create: () => _t('세션 모드에서는 여기서 인스턴스를 만들려면 루트 인스턴스의 비밀번호가 필요해요.'),
    setup: () => _t('먼저 루트 인스턴스의 비밀번호를 정해 주세요. 정하기 전에는 sboard의 다른 기능을 쓸 수 없어요.'),
  };
  const note = B.purpose && NOTES[B.purpose] ? NOTES[B.purpose]() : B.note || '';
  $('note').textContent = note;
  $('note').hidden = !note;

  /* ---------------- clock ---------------- */
  const locale = (I18N && I18N.locale) || undefined;
  let fmtT, fmtD;
  try {
    fmtT = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' });
    fmtD = new Intl.DateTimeFormat(locale, { weekday: 'long', month: 'long', day: 'numeric' });
  } catch (e) { fmtT = { format: d => d.toTimeString().slice(0, 5) }; fmtD = { format: d => d.toDateString() }; }
  function tick() {
    const d = new Date();
    $('time').textContent = fmtT.format(d);
    $('date').textContent = fmtD.format(d);
    $('time').setAttribute('datetime', d.toISOString());
    setTimeout(tick, 1000 - d.getMilliseconds() + 5);
  }
  tick();

  /* ---------------- tips ---------------- */
  const TIPS = [
    _t('판서는 입력 패드에서 커밋한 뒤 플립하면 출력 화면에 나타나요.'),
    _t('/display를 프로젝터나 두 번째 모니터에 띄우면 출력 화면이 돼요.'),
    _t('패드의 FLIP 버튼을 길게 누르면 커밋하고 패드를 끝낼 수 있어요.'),
    _t('/inst 주소로 들어가면 새 입력단 인스턴스가 만들어져요.'),
    _t('/about에서 sboard 소개와 사용자 매뉴얼을 로그인 없이 볼 수 있어요.'),
    _t('오른쪽 위 🎨 버튼으로 이 화면의 색 테마를 바꿀 수 있어요.'),
  ];
  let tipAt = Math.floor(Math.random() * TIPS.length), tipTimer = 0;
  function showTip(step) {
    tipAt = (tipAt + (step || 0) + TIPS.length) % TIPS.length;
    const el = $('tipText');
    el.classList.add('fade');
    setTimeout(() => { el.textContent = TIPS[tipAt]; el.classList.remove('fade'); }, step ? 180 : 0);
    clearTimeout(tipTimer);
    tipTimer = setTimeout(() => showTip(1), 9000);
  }
  if (S.tips !== false) { $('tip').hidden = false; showTip(0); $('tipBtn').onclick = () => showTip(1); }

  /* ---------------- enter: password, start or setup ---------------- */
  const form = $('form'), start = $('start'), err = $('err'), card = $('card'), setup = $('setup');
  const needPw = !isSetup && !!B.locked && !B.entered;
  form.hidden = !needPw;
  start.hidden = needPw || isSetup;
  setup.hidden = !isSetup;
  $('user').value = B.code || 'root'; // lets a password manager tell the instances apart
  const go = () => { if (B.next) root.location.assign(B.next); else root.location.replace(root.location.href); };
  const fail = msg => {
    err.textContent = msg;
    card.classList.remove('shake'); void card.offsetWidth; card.classList.add('shake');
  };
  let busy = false;
  async function post(url, body) {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), credentials: 'same-origin' });
    let j = {}; try { j = await r.json(); } catch (e) { /* no body */ }
    return { ok: r.ok, status: r.status, data: j };
  }
  /* the login limit: keep the form off until the server takes attempts again, with a countdown */
  const waitEl = $('wait');
  let waitUntil = 0, waitTimer = 0, waitMany = false;
  function waitFor(ms, tooMany) {
    waitUntil = Math.max(waitUntil, Date.now() + Math.max(0, ms));
    waitMany = !!tooMany;
    $('pw').disabled = true; $('go').disabled = true; card.classList.add('waiting');
    clearTimeout(waitTimer);
    (function step() {
      const left = waitUntil - Date.now();
      if (left <= 0) {
        waitEl.hidden = true; waitEl.textContent = ''; card.classList.remove('waiting');
        $('pw').disabled = false; $('go').disabled = false; err.textContent = ''; $('pw').focus();
        return;
      }
      waitEl.hidden = false;
      const secs = Math.ceil(left / 1000);
      waitEl.textContent = waitMany ? _t('로그인 시도가 너무 많아요. {0}초 뒤에 다시 해 볼 수 있어요.', secs) : _t('{0}초 뒤에 다시 해 볼 수 있어요.', secs);
      waitTimer = setTimeout(step, Math.min(250, left));
    })();
  }
  const waiting = () => Date.now() < waitUntil;
  form.onsubmit = async ev => {
    ev.preventDefault();
    if (busy || waiting()) return;
    const pw = $('pw');
    if (!pw.value) { fail(_t('비밀번호를 입력해 주세요.')); pw.focus(); return; }
    busy = true; err.textContent = ''; card.classList.add('busy');
    let pause = 0, tooMany = false;
    try {
      const r = await post('/api/login', { instance: B.code || null, password: pw.value });
      if (r.ok) { card.classList.add('ok'); return go(); }
      if (r.status === 429) { tooMany = true; pause = +r.data.retryAfter || 10000; err.textContent = ''; }
      else {
        if (r.status === 401 && r.data.left === 0 && r.data.retryAfter > 0) pause = +r.data.retryAfter;
        fail(r.status === 401 ? _t('비밀번호가 맞지 않아요.') : r.status === 410 ? _t('이 인스턴스는 끝났어요.') : (r.data.error || _t('들어가지 못했어요. 다시 해 주세요.')));
      }
      pw.value = '';
      if (!pause) pw.focus();
    } catch (e) { fail(_t('서버에 연결하지 못했어요.')); }
    finally {
      busy = false; card.classList.remove('busy');
      if (pause) waitFor(pause, tooMany);
    }
  };
  /* the first root password */
  setup.onsubmit = async ev => {
    ev.preventDefault();
    if (busy) return;
    const a = $('np'), b = $('np2'), min = B.pwMin || 4;
    if (a.value.length < min) { fail(_t('비밀번호는 {0}자 이상이어야 해요.', min)); a.focus(); return; }
    if (a.value !== b.value) { fail(_t('두 비밀번호가 서로 달라요.')); b.value = ''; b.focus(); return; }
    busy = true; err.textContent = ''; card.classList.add('busy');
    try {
      const r = await post('/gas2/api/setup', { password: a.value });
      if (r.ok) { card.classList.add('ok'); return go(); }
      if (r.status === 409) return root.location.reload(); // set meanwhile (another browser): the login form this time
      fail(r.data.error || _t('들어가지 못했어요. 다시 해 주세요.'));
    } catch (e) { fail(_t('서버에 연결하지 못했어요.')); }
    finally { busy = false; card.classList.remove('busy'); }
  };
  start.onclick = async () => {
    if (busy) return;
    busy = true; err.textContent = ''; card.classList.add('busy');
    try {
      const r = await post('/gas2/api/start', { instance: B.code || null });
      if (r.ok) { card.classList.add('ok'); return go(); }
      if (r.status === 401) return root.location.reload(); // a password was set meanwhile: the form this time
      fail(r.status === 410 ? _t('이 인스턴스는 끝났어요.') : (r.data.error || _t('들어가지 못했어요. 다시 해 주세요.')));
    } catch (e) { fail(_t('서버에 연결하지 못했어요.')); }
    finally { busy = false; card.classList.remove('busy'); }
  };
  (isSetup ? $('np') : needPw ? $('pw') : start).focus();

  root.GAS2 = { boot: B, get dark() { return dark(); }, get palette() { return palette; }, openMenu, closeMenu, waitFor };
})(typeof self !== 'undefined' ? self : globalThis);
