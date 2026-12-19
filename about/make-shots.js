#!/usr/bin/env node
/*
 * Regenerates the screenshots of the about pages (about/img/*.webp): node about/make-shots.js [filter]
 *
 * Starts a throwaway sboard server (wspc on, temp data dir), fills it with sample content through the MCP server and the
 * HTTP API, then drives headless Microsoft Edge / Chrome over the DevTools protocol and saves each shot as WebP.
 * Set SB_BROWSER to the browser executable when it is not found. [filter] keeps only the shots whose name contains it
 * (several: comma-separated, e.g. node about/make-shots.js theme-pad,feat-pad,feat-display,theme-editor-sb).
 * Nothing touches the real data directory.
 * SB_SHOTS_HOLD=1: seed the sample content, then keep the server running (no browser, no shots) to look around by hand;
 * SB_SHOTS_PORT fixes its port. Ctrl+C ends it and removes the temp data.
 */
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(__dirname, 'img');
const PORT = +process.env.SB_SHOTS_PORT || 18600 + Math.floor(Math.random() * 300), CDP_PORT = PORT + 1000;
const BASE = `http://127.0.0.1:${PORT}`;
const FILTERS = (process.argv[2] || '').split(',').map(f => f.trim()).filter(Boolean);
const keep = name => !FILTERS.length || FILTERS.some(f => name.includes(f));
const sleep = ms => new Promise(r => setTimeout(r, ms));

function findBrowser() {
  const c = [process.env.SB_BROWSER,
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/microsoft-edge'];
  const f = c.find(p => p && fs.existsSync(p));
  if (!f) throw new Error('no Edge / Chrome found: set SB_BROWSER');
  return f;
}

/* ---------------- sample content ---------------- */
const CODE = `// projectile.js — sample for the sboard workspace
import { plot } from './graph.js';

const G = 9.81; // m/s²

/** Height of a projectile after t seconds. */
export function height(v0, angle, t) {
  const vy = v0 * Math.sin(angle * Math.PI / 180);
  return vy * t - 0.5 * G * t ** 2;
}

export class Launch {
  constructor(v0 = 12, angle = 45) {
    this.v0 = v0;
    this.angle = angle;
  }
  get flightTime() {
    return 2 * this.v0 * Math.sin(this.angle * Math.PI / 180) / G;
  }
  samples(n = 50) {
    const T = this.flightTime;
    return Array.from({ length: n + 1 }, (_, i) => {
      const t = (T * i) / n;
      return [t, height(this.v0, this.angle, t)];
    });
  }
}

const shot = new Launch(12, 45);
console.log(\`flight time: \${shot.flightTime.toFixed(2)} s\`);
plot(shot.samples(), { color: '#d6336c', label: "y(t)" });
`;
const PLAN = `# 3주차 수업 계획

## 목표
- 포물선 운동을 **식**과 **그래프**로 설명한다
- 조별로 발사 각도를 바꿔 보고 결과를 비교한다

## 진행
1. 판서로 개념 정리 (10분)
2. 조별 캔버스에서 실험 (20분)
3. 결과 발표 — 진행자가 FLIP (15분)

> 준비물: 태블릿, 프로젝터
`;
const CLOUD_TEXT = ('판서 커밋 플립 캔버스 세그먼트 판서 커밋 협업 워크스페이스 편집기 판서 그래프 계산기 커밋 버전 히스토리 플립 ' +
  '채널 채팅 권한 역할 인스턴스 판서 캔버스 다이어그램 지식 그래프 테마 다크 라이트 커밋 판서 MCP 엔트리 폴더 스니펫 ' +
  '클립보드 템플릿 판서 캔버스 커밋 플립 발표 강의 회의 워크숍 스터디 판서 그래프 캔버스 세그먼트 커밋 ').repeat(3);

async function seed(mcpCall) {
  const ok = r => { if (!r || r.isError) throw new Error('seed: ' + JSON.stringify(r && r.content)); return r; };
  const C = 'lesson';
  ok(await mcpCall('sboard_create_canvas', { id: C, width: 1600, height: 1000 }));
  ok(await mcpCall('sboard_text', { canvas: C, text: 'Projectile motion', x: 70, y: 50, size: 64, color: '#111111' }));
  ok(await mcpCall('sboard_draw', { canvas: C, radius: 3, color: '#111111', strokes: [Array.from({ length: 60 }, (_, i) => [74 + i * 9.4, 140 + Math.sin(i / 3) * 3])] }));
  ok(await mcpCall('sboard_graph', { canvas: C, expr: '4*x-0.5*x^2', x: 70, y: 190, w: 760, h: 500, x_range: [-0.5, 8.5], integrate: [0, 8] }));
  ok(await mcpCall('sboard_text', { canvas: C, text: 'v0 = 12 m/s\ntheta = 45°\ny = vy·t - g·t²/2', x: 930, y: 80, size: 40, color: '#1c7ed6' }));
  ok(await mcpCall('sboard_shape', { canvas: C, kind: 'rtri', points: [[960, 640], [1260, 380]], radius: 3, color: '#2b8a3e' }));
  ok(await mcpCall('sboard_text', { canvas: C, text: '45°', x: 1010, y: 590, size: 30, color: '#f08c00' }));
  ok(await mcpCall('sboard_shape', { canvas: C, kind: 'circle', points: [[1420, 300], [1480, 300]], radius: 3, color: '#7048e8' }));
  // a hand-drawn arrow from the note to the triangle
  const arrow = Array.from({ length: 40 }, (_, i) => { const t = i / 39; return [1150 + t * 140 + Math.sin(t * 9) * 4, 250 + t * 120 + t * t * 30]; });
  ok(await mcpCall('sboard_draw', { canvas: C, radius: 3, color: '#d6336c', strokes: [arrow, [[1290, 400], [1300, 372]], [[1290, 400], [1262, 392]]] }));
  ok(await mcpCall('sboard_text', { canvas: C, text: 'range R = v0² sin 2θ / g ≈ 14.7 m', x: 900, y: 730, size: 34, color: '#111111' }));
  ok(await mcpCall('sboard_draw', { canvas: C, radius: 4, color: '#f08c00', inner_radius: 0, strokes: [Array.from({ length: 50 }, (_, i) => [895 + i * 13, 790 + Math.sin(i / 2.3) * 4])] }));
  ok(await mcpCall('sboard_flip', {}));

  // workspace content (the root instance owns the default workspace)
  const api = async (method, p, body) => {
    const r = await fetch(BASE + p, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const d = await r.json(); if (!r.ok) throw new Error(`${method} ${p}: ${JSON.stringify(d)}`); return d;
  };
  await fetch(BASE + '/wspc'); // the first visit makes the default workspace
  let list = await api('GET', '/wspc/api/ws');
  if (!list.length) list = [await api('POST', '/wspc/api/ws', { name: 'workspace' })];
  const ws = list[0].id, B = `/wspc/api/ws/${ws}`;
  const lectures = await api('POST', `${B}/folders`, { name: 'lectures' });
  const code = await api('POST', `${B}/folders`, { name: 'code' });
  const team = await api('POST', `${B}/folders`, { name: 'team-a', parent: lectures.id });
  await api('POST', `${B}/entries`, { type: 'markdown', name: 'week3-plan', ext: 'md', body: PLAN, folder: 'root' });
  await api('POST', `${B}/entries`, { type: 'canvas', name: 'projectile', fromCanvas: C, folder: lectures.id });
  await api('POST', `${B}/entries`, { type: 'canvas', name: 'team-a-result', width: 1600, height: 1000, folder: team.id });
  const js = await api('POST', `${B}/entries`, { type: 'text', name: 'projectile', ext: 'js', body: CODE, folder: code.id });
  await api('POST', `${B}/entries`, { type: 'xml', name: 'handout', ext: 'html', body: '<!doctype html>\n<h1>Projectile motion</h1>\n<p>Handout</p>\n', folder: 'root' });
  await api('POST', `${B}/entries`, { type: 'link', name: 'reference', url: 'https://example.com/physics', folder: 'root' });
  await api('POST', `${B}/entries`, { type: 'comment', name: 'review-notes', text: 'Check the units on slide 2.', folder: lectures.id });

  // chat
  ok(await mcpCall('sboard_wspc_chat', { action: 'create', name: 'lecture-qna' }));
  let speaker = null; // the MCP client keeps one chat context: leave and join again under each speaker's nickname
  const say = async (nick, text, extra) => {
    if (speaker !== nick) {
      if (speaker) ok(await mcpCall('sboard_wspc_chat', { action: 'leave', channel: 'lecture-qna' }));
      ok(await mcpCall('sboard_wspc_chat', { action: 'join', channel: 'lecture-qna', nick })); speaker = nick;
    }
    ok(await mcpCall('sboard_wspc_chat', Object.assign({ action: 'send', channel: 'lecture-qna', text }, extra)));
  };
  await say('instructor', '오늘은 포물선 운동입니다. 판서는 lectures/projectile 캔버스에 있어요.');
  await say('minji', '각도를 30°로 바꾸면 도달 거리가 얼마나 줄어드나요?');
  await say('instructor', '**R = v0² sin 2θ / g** 로 계산해 보세요. 30°면 약 12.7 m입니다.', { format: 'markdown' });
  await say('jun', '코드로도 확인했어요 👇', { entries: [js.id] });
  await say('minji', '감사합니다! 조별 결과는 team-a 폴더에 올릴게요.');

  // instances for the console
  for (const name of ['minji', 'jun', 'team-b']) ok(await mcpCall('sboard_instance', { action: 'create', name }));

  // odcs-web: the root's companion in this workspace (pastel look), with a few interactions in its chat log
  await api('POST', `${B}/odcs/setup`, { gender: 'female', name: '하루', avatar: 'human', look: 'pastel', persona: { self: '작업실을 지키는 밝은 조수', traits: ['warm', 'playful'] } });
  for (const b of [{ emote: 'smile' }, { life: 'call' }, { touch: 'head' }, { emote: 'love' }]) await api('POST', `${B}/odcs/act`, b);

  // the modern hub's grid desktop: widgets, two entries of the desktop folder and the companion
  const dk = await api('GET', `${B}/desktops`);
  const desk = dk.desktops[0] || (await api('POST', `${B}/desktops`, { name: 'desktop 1' })).desktop, folder = dk.folder || (await api('GET', `${B}/desktops`)).folder;
  const todo = await api('POST', `${B}/entries`, { type: 'markdown', name: 'todo', ext: 'md', body: '# 오늘 할 일\n- 3주차 판서 정리\n- 팀 A 결과 검토\n', folder: folder.id });
  const ref = await api('POST', `${B}/entries`, { type: 'link', name: 'physics-ref', url: 'https://example.com/physics', folder: folder.id });
  const doc = desk.doc;
  Object.assign(doc.desktop, { cols: 11, rows: 6 });
  doc.desktop.items = [
    { id: 'w1', kind: 'widget', widget: 'clock', x: 0, y: 0, w: 3, h: 1 },
    { id: 'w2', kind: 'widget', widget: 'memo', opts: { text: '목요일 3교시 · 포물선 운동\n실험 영상 준비하기' }, x: 0, y: 1, w: 3, h: 2 },
    { id: 'w3', kind: 'widget', widget: 'status', x: 0, y: 3, w: 3, h: 2 },
    { id: 'w4', kind: 'widget', widget: 'recent', x: 3, y: 0, w: 3, h: 4 },
    { id: 'w5', kind: 'widget', widget: 'app', opts: { app: 'calc' }, x: 6, y: 0, w: 1, h: 1 },
    { id: 'w6', kind: 'widget', widget: 'app', opts: { app: 'editor' }, x: 6, y: 1, w: 1, h: 1 },
    { id: 'i1', kind: 'entry', entry: todo.id, x: 6, y: 3, w: 1, h: 1 },
    { id: 'i2', kind: 'entry', entry: ref.id, x: 6, y: 4, w: 1, h: 1 },
    { id: 'w7', kind: 'widget', widget: 'companion', x: 8, y: 0, w: 3, h: 5 },
  ];
  await api('POST', `${B}/desktops/${desk.id}`, { doc });
  return { ws, codeEntry: js.id };
}

/* ---------------- DevTools protocol ---------------- */
async function cdpPage() {
  const t = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?about:blank`, { method: 'PUT' })).json();
  const sock = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((res, rej) => { sock.onopen = res; sock.onerror = rej; });
  let id = 0; const pending = new Map(), waiters = [];
  sock.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); }
    else if (m.method) for (const w of waiters.slice()) if (w.method === m.method) { waiters.splice(waiters.indexOf(w), 1); w.res(m.params); }
  };
  const send = (method, params) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); sock.send(JSON.stringify({ id: i, method, params: params || {} })); });
  const once = method => new Promise(res => waiters.push({ method, res }));
  await send('Page.enable'); await send('Runtime.enable');
  const P = {
    async size(w, h) { await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }); },
    async go(url, wait) {
      const l = once('Page.loadEventFired'); await send('Page.navigate', { url: BASE + url }); await l;
      // gas2-mdl: a passwordless instance shows its start screen once per browser session; pass it like a person would
      const boot = await P.js("const b = document.getElementById('gas2-boot'); return b ? JSON.parse(b.textContent) : null");
      if (boot && boot.entered && !boot.direct) {
        await P.js(`await fetch('/gas2/api/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ instance: ${JSON.stringify(boot.code || '')} }) })`);
        const l2 = once('Page.loadEventFired'); await send('Page.reload'); await l2;
      }
      await sleep(wait == null ? 1200 : wait);
    },
    async js(expr) {
      const r = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error('page: ' + (r.exceptionDetails.exception ? r.exceptionDetails.exception.description : r.exceptionDetails.text));
      return r.result.value;
    },
    async shot(name, clip, scale) {
      if (!keep(name)) return;
      const params = { format: 'webp', quality: 82 };
      if (clip || scale) {
        const vp = clip || await P.js('return { x: 0, y: 0, width: innerWidth, height: innerHeight }');
        params.clip = Object.assign({ scale: scale || 1 }, vp);
      }
      const r = await send('Page.captureScreenshot', params);
      const file = path.join(OUT, name + '.webp');
      fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
      console.log(`  ${name}.webp  ${(fs.statSync(file).size / 1024).toFixed(0)} KiB`);
    },
    close() { sock.close(); },
  };
  return P;
}

/* ---------------- shots ---------------- */
require('../shared/core.js'); require('../shared/ui.js');
const PAD_THEMES = Object.keys(globalThis.SBUI.THEMES); // every built-in sboard preset (shared/ui.js), mood by mood
const SB_ED_THEMES = ['ember', 'sboard', 'neon', 'forest', 'paper']; // sboard presets in the text editor (opt-in), one per mood
const ED_THEMES = ['paper', 'ocean', 'forest', 'ember', 'mono', 'solarized', 'monokai', 'dracula', 'nord', 'gruvbox', 'one', 'github', 'tokyonight', 'catppuccin'];
const DESK_THEMES = ['kde3', 'plasma4', 'twm', 'cde', 'afterstep', 'gnome2', 'gnome3'];
const DASH_LOOKS = ['flat', 'metal', 'notepad', 'glass', 'frost', 'wood', 'tatami', 'paper', 'grass', 'fantasy', 'treehouse', 'candy', 'fresh', 'cozy', 'nebula', 'garden', 'palace', 'palacein', 'suit', 'meal', 'cafe', 'dining']; // the flat dashboard's looks (wspc/web/wm.js DASH_LOOKS)
const want = prefix => !FILTERS.length || FILTERS.some(f => prefix.includes(f) || f.includes(prefix));

async function shots(P, s) {
  // wspc-web features are shot in the modern dashboard hub (the default), one app alone in a full-width tile of the
  // dashboard area, in a fixed look (sboard preset, light, aurora wallpaper); theme-hub-* and theme-dash-* show the hubs
  const dash = '/wspc?hub=modern';
  const MODERN = { theme: 'sboard', mode: 'light', wallpaper: { kind: 'graphic', value: 'aurora', fit: 'cover' }, opacity: 0.6, blur: true };
  const look = (m) => `WM.setPrefs('modern', ${JSON.stringify(Object.assign({}, MODERN, m || {}))}); await new Promise(r => setTimeout(r, 300));`;
  const alone = 'for (const w of WM.wins.slice()) WM.close(w); await new Promise(r => setTimeout(r, 300));'; // no explorer beside the app
  const openApp = (app, args) => `await new Promise(r => setTimeout(r, 300)); await WSPC.apps.${app}(${args ? JSON.stringify(args) : ''}); await new Promise(r => setTimeout(r, 700));`;
  const lastWin = 'const win = [...document.querySelectorAll(".win")].pop(), q = s => win.querySelector(s);';
  await P.size(1280, 800);

  // the pad and the display
  if (want('feat-pad') || want('theme-pad')) {
    await P.go('/', 300);
    // feat-pad: the board with the menu folded; theme-pad-*: every theme and mode with the menu open
    const list = [['feat-pad', 'sboard', 'dark', false, 1]].concat(...PAD_THEMES.map(t => ['dark', 'light'].map(m => [`theme-pad-${t}-${m}`, t, m, true, 0.5])));
    for (const [name, t, mode, menu, scale] of list) {
      if (!keep(name)) continue;
      await P.js(`localStorage.setItem('sboard.cfg', JSON.stringify(Object.assign(JSON.parse(localStorage.getItem('sboard.cfg') || '{}'), { theme: '${t}', themeMode: '${mode}', lastCanvas: 'lesson', mode: 'integrated', menuOpen: ${menu}, drawer: true })));`);
      await P.go('/', 1500);
      await P.shot(name, null, scale);
    }
  }
  if (want('feat-display')) { await P.go('/display', 1800); await P.shot('feat-display', null, 0.75); }

  // wspc-web features, modern dashboard hub: the dashboard area with one app alone in a full-width tile
  if (want('feat-') || want('theme-editor') || want('theme-hub') || want('lang-')) { await P.go(dash); await P.js(look()); }
  const area = a => `WM.setArea('${a}'); await new Promise(r => setTimeout(r, 1200));`;
  if (want('feat-dashboard')) { // the dashboard area: workspace home, the now panel (with the companion's face) and the dock
    await P.go(dash);
    await P.js(`${alone} ${area('dash')}`);
    await P.shot('feat-dashboard');
  }
  if (want('feat-desktop')) { // the grid desktop: widgets, entries and the companion widget
    await P.go(dash);
    await P.js(`${alone} ${area('desk')} await new Promise(r => setTimeout(r, 1500));`);
    await P.shot('feat-desktop');
    await P.js(area('dash'));
  }
  if (want('feat-float')) { // the floating window manager: title bars again, three windows snapped (left half, two quarters)
    await P.go(dash);
    await P.js(`${alone} ${area('dash')} WM.setDashWm('float'); await new Promise(r => setTimeout(r, 1200)); ${openApp('editor', { eid: s.codeEntry })} ${openApp('calc')} ${openApp('cloud')}
      const [a, b, c] = WM.wins.slice(-3); WM.snap(a, 'l'); WM.snap(b, 'tr'); WM.snap(c, 'br');
      const q = sel => c.el.querySelector(sel); q('[data-t]').value = ${JSON.stringify(CLOUD_TEXT)}; q('[data-t]').dispatchEvent(new Event('input', { bubbles: true })); q('[data-run]').click();
      await new Promise(r => setTimeout(r, 1500));`);
    await P.shot('feat-float');
    await P.js(`WM.setDashWm('tile'); ${alone} ${area('dash')}`);
  }
  if (want('feat-wspc-pad')) { // the sboard pad as a wspc-web app: the lesson canvas in a tile of the modern dashboard
    await P.go(dash);
    await P.js(`${alone} ${openApp('pad', { canvas: 'lesson' })} await new Promise(r => setTimeout(r, 2500));`);
    await P.shot('feat-wspc-pad');
  }
  if (want('feat-sliss')) { // the universal subsession explorer inside the editor's window (open), a file picked
    await P.go(dash);
    await P.js(`${alone} ${openApp('editor', { eid: s.codeEntry })} const win = WM.wins[WM.wins.length - 1];
      WSPC.sliss.explorer({ host: win, mode: 'open', title: '엔트리 열기', features: ['preview', 'new'] }); await new Promise(r => setTimeout(r, 1200));
      const row = [...document.querySelectorAll('.sliss-grid tr')].find(r => /week3-plan/.test(r.textContent)); if (row) row.click(); await new Promise(r => setTimeout(r, 900));`);
    await P.shot('feat-sliss');
  }
  if (want('feat-companion')) { await P.go('/odcs', 2500); await P.shot('feat-companion'); await P.go(dash); }
  if (want('feat-explorer')) {
    await P.go(dash);
    await P.js(`${alone} ${openApp('explorer')} ${lastWin} const row = [...win.querySelectorAll('tr')].find(r => /week3-plan/.test(r.textContent)); if (row) row.click(); await new Promise(r => setTimeout(r, 500));`);
    await P.shot('feat-explorer');
  }
  if (want('feat-editor') || want('theme-editor')) {
    await P.go(dash);
    await P.js(`${alone} await WSPC.save('editor', { theme: 'one', dark: true, side: false }); ${openApp('editor', { eid: s.codeEntry })}`);
    await P.js('await new Promise(r => setTimeout(r, 800));');
    await P.shot('feat-editor');
    for (const t of ED_THEMES) for (const dark of [true, false]) {
      await P.js(`const root = document.querySelector('.edwin'), v = WSPC.Syntax.themeVars('${t}', ${dark}); for (const k in v) root.style.setProperty(k, v[k]); root.classList.toggle('dark', ${dark}); await new Promise(r => setTimeout(r, 120));`);
      const clip = await P.js(`const r = document.querySelector('.edarea').getBoundingClientRect(); return { x: r.x, y: r.y, width: Math.min(r.width, 760), height: Math.min(r.height, 430) };`);
      await P.shot(`theme-editor-${t}-${dark ? 'dark' : 'light'}`, clip, 0.75);
    }
    for (const t of SB_ED_THEMES) for (const dark of [true, false]) {
      await P.js(`const root = document.querySelector('.edwin'), v = WSPC.Syntax.themeVars('sb:${t}', ${dark}); for (const k in v) root.style.setProperty(k, v[k]); root.classList.toggle('dark', ${dark}); await new Promise(r => setTimeout(r, 120));`);
      const clip = await P.js(`const r = document.querySelector('.edarea').getBoundingClientRect(); return { x: r.x, y: r.y, width: Math.min(r.width, 760), height: Math.min(r.height, 430) };`);
      await P.shot(`theme-editor-sb-${t}-${dark ? 'dark' : 'light'}`, clip, 0.75);
    }
  }
  if (want('feat-calc')) {
    await P.go(dash);
    await P.js(`${alone} ${openApp('calc')} ${lastWin} [...win.querySelectorAll('[data-tab]')][1].click();
      const set = (k, v) => { const e = q(k); e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); };
      set('[data-f]', 'sin(x)*exp(-x/6)*4'); set('[data-xr]', '-2,14'); set('[data-ab]', '0,6'); q('[data-plot]').click(); q('[data-integ]').click();
      await new Promise(r => setTimeout(r, 4500));`);
    await P.shot('feat-calc');
  }
  if (want('feat-diagram')) {
    await P.go(dash);
    await P.js(`${alone} ${openApp('diagram')} ${lastWin} q('[data-run]').click(); await new Promise(r => setTimeout(r, 1200));`);
    await P.shot('feat-diagram');
  }
  if (want('feat-wordcloud')) {
    await P.go(dash);
    await P.js(`${alone} ${openApp('cloud')} ${lastWin} q('[data-t]').value = ${JSON.stringify(CLOUD_TEXT)}; q('[data-t]').dispatchEvent(new Event('input', { bubbles: true })); q('[data-run]').click(); await new Promise(r => setTimeout(r, 1200));`);
    await P.shot('feat-wordcloud');
  }
  if (want('feat-chat')) {
    await P.go(dash);
    await P.js(`${alone} ${openApp('chat')} ${lastWin} const el = [...win.querySelectorAll('button, li, tr, .chan, a, div')].find(x => x.children.length < 4 && /lecture-qna/.test(x.textContent)); if (el) el.click(); await new Promise(r => setTimeout(r, 1000));
      const nick = win.querySelector('input'); const btn = [...win.querySelectorAll('button')].find(b => /입장|join|들어가기/i.test(b.textContent));
      if (nick && btn) { nick.value = 'viewer'; btn.click(); } await new Promise(r => setTimeout(r, 2000));`);
    await P.shot('feat-chat');
  }
  if (want('feat-console')) {
    await P.go(dash);
    await P.js(`${alone} ${openApp('console')} await new Promise(r => setTimeout(r, 1000));`);
    await P.shot('feat-console');
  }
  // the hubs: the modern dashboard tiling two windows (light), the same in dark with the settings panel open, the flat
  // dashboard with two windows, then the flat dashboard's home in each of its looks (flat and seven skeuomorphic themes)
  if (want('theme-hub') || want('theme-dash')) {
    await P.go(dash);
    await P.js(`${alone} ${openApp('editor', { eid: s.codeEntry })} ${openApp('calc')} await new Promise(r => setTimeout(r, 800));`);
    await P.shot('theme-hub-modern', null, 0.5);
    await P.js(`${look({ theme: 'dusk', mode: 'dark', wallpaper: { kind: 'graphic', value: 'mesh', fit: 'cover' } })} WM.moToggle('right'); await new Promise(r => setTimeout(r, 900));`);
    await P.shot('theme-hub-modern-dark', null, 0.5);
    await P.js(`WM.moClose(); ${look()} ${alone}`);
    await P.go('/wspc?hub=dashboard');
    await P.js(`${alone} WM.setDashLook('flat'); ${openApp('editor', { eid: s.codeEntry })} ${openApp('calc')} await new Promise(r => setTimeout(r, 600));`);
    await P.shot('theme-hub-dashboard', null, 0.5);
    await P.js(alone);
    for (const l of DASH_LOOKS) {
      if (!keep(`theme-dash-${l}`)) continue;
      await P.js(`WM.setDashLook('${l}'); await new Promise(r => setTimeout(r, 900));`);
      await P.shot(`theme-dash-${l}`, null, 0.5);
    }
    await P.js(`WM.setDashLook('flat');`);
  }
  // display language: the modern dashboard in Japanese, the pad's settings menu in Spanish (?lang= is for the page only)
  if (want('lang-')) {
    await P.go(dash.replace('?', '?lang=ja&'), 1500);
    await P.js(`${look()} ${alone} ${area('dash')}`);
    await P.shot('lang-wspc-ja', null, 0.5);
    await P.js(`localStorage.setItem('sboard.cfg', JSON.stringify(Object.assign(JSON.parse(localStorage.getItem('sboard.cfg') || '{}'), { theme: 'sboard', themeMode: 'light', lastCanvas: 'lesson', mode: 'integrated', menuOpen: true, drawer: true })));`);
    await P.go('/?lang=es', 1500);
    await P.js(`const m = sboard.currentMenu(); const it = m.items.find(i => /settings|ajustes/i.test(String(i.label))); if (it) it.fn(); await new Promise(r => setTimeout(r, 600));`);
    await P.shot('lang-pad-es', null, 0.5);
  }
  if (want('feat-ccws')) await ccwsShots(P);
  // web desktop themes (the desktop hub)
  if (want('theme-desk')) for (const t of DESK_THEMES) {
    await P.go('/wspc?hub=desktop');
    await P.js(`WM.setTheme('${t}'); await new Promise(r => setTimeout(r, 300)); ${openApp('editor', { eid: s.codeEntry })} await WSPC.apps.calc(); await new Promise(r => setTimeout(r, 900));`);
    await P.shot(`theme-desk-${t}`, null, 0.5);
  }
}

/* ccws-web: the castle. Seeds objects on the lobby and on floor 2 (the first workspace), a mirror channel with a few
 * messages and a sketchboard holding the lesson canvas, then shoots the lobby, a floor, the bag, two tool popups, the
 * sketchboard pad (ccws mode, dark) and the elevator of an instance outside the floors. A second workspace floor gets
 * the MapObjs that keep data in the workspace — quest, bounty, memo and image boards, the vault, the shop — with an
 * extended floor (upper deck, ladder), decorations, coloured lanterns and a thrown ball. */
async function ccwsShots(P) {
  const C = require('../shared/ccws.js');
  const api = async (method, p, body) => {
    const r = await fetch(BASE + p, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const t = await r.text(); let d; try { d = JSON.parse(t); } catch (e) { d = t; }
    if (!r.ok) throw new Error(`${method} ${p}: ${t.slice(0, 200)}`); return d;
  };
  await api('POST', '/wspc/api/ws', { name: '연구실' });
  const floors = (await api('GET', '/ccws/api/space')).floors, F2 = floors.find(f => f.kind === 'floor').n;
  const place = async (floor, x, o) => {
    o = Object.assign({ id: C.newId(), by: 'root', created: Date.now(), code: '0', data: {} }, o);
    const t = await api('POST', '/ccws/api/place', { floor, x, id: o.id, kind: o.kind });
    await api('POST', `/ccws/api/place/${t.ticket}/data`, { sbml: C.encode(o) });
    await api('POST', `/ccws/api/place/${t.ticket}/ack`, {});
    return o.id;
  };
  const mir = await api('POST', '/ccws/api/mirrors', { name: '회의실 거울' }), MB = `/ccws/api/mirrors/${mir.id}`;
  for (const [nick, text] of [['엘레노어', '3층 연구실 열쇠는 게시판 옆에 두었어요.'], ['minji', '고마워요! 그래프 판서는 2층 스케치보드에 올려 둘게요.'], ['jun', '거울 조각을 로비에 놓아 둘 테니 팀 B도 들어오세요 🪞']]) {
    const j = await api('POST', `${MB}/join`, { nick, key: mir.key });
    await api('POST', `${MB}/messages`, { ctx: j.ctx, text });
    await api('POST', `${MB}/leave`, { ctx: j.ctx });
  }
  const channel = { id: mir.id, key: mir.key, name: mir.name };
  await place(1, 560, { kind: 'lantern', name: '현관 랜턴', data: { lit: true } });
  await place(1, 680, { kind: 'mirror', name: '회의실 거울', channel });
  await place(1, 820, { kind: 'note', name: '환영 쪽지', data: { text: '처음 오셨다면 안내인에게 말을 걸어 보세요.' } });
  const lesson = await (await fetch(BASE + '/api/canvases/lesson/export?format=sbml')).text();
  await place(F2, 650, { kind: 'lantern', name: '책상 랜턴', data: { lit: true } });
  await place(F2, 720, { kind: 'calc', name: '탄도 계산기', data: { calc: { regs: [12, 45, 9.81, 0, 0, 0, 0, 0, 0, 0], ans: 14.68, angle: 'deg', tape: [{ x: 'R0^2*sin(2*R1)/R2', s: '14.6789' }], script: '' } } });
  const sketch = await place(F2, 790, { kind: 'sketch', name: '포물선 스케치', canvases: [{ n: 1, name: '포물선', doc: lesson }], data: { pad: { cfg: { themeMode: 'dark', menuOpen: true, drawer: true }, canvas: 1 } } });
  const textpad = await place(F2, 860, { kind: 'textpad', name: '실험 노트', text: { ext: 'md', body: '# 3주차 실험 노트\n\n- 발사각 45°, 초속 12 m/s\n- 사거리 측정값: **14.5 m** (이론값 14.7 m)\n- 오차 원인: 공기 저항, 발사대 높이\n\n> 다음 주: 각도를 30°·60°로 바꿔 비교\n' }, data: { editor: { dark: false, side: false, lang: 'Markdown' } } });
  const mirror2 = await place(F2, 1010, { kind: 'mirror', name: '연구실 거울', channel });
  await place(F2, 940, { kind: 'crate', name: '시료 상자', data: { text: '시료 A-3' } });

  const quiet = `{ const t = document.getElementById('toast-ccws'); if (t) t.hidden = true; const b = document.getElementById('boot'); if (b) b.remove(); }`;
  const stand = (x, ms) => `CCWS.A.x = ${x}; CCWS.A.dir = 1; await new Promise(r => setTimeout(r, ${ms || 700})); ${quiet}`;
  const at = async (floor, x, level) => { await P.go('/ccws', 300); await P.js(`await CCWSBag.setKv('welcomed', true); await CCWSBag.setKv('tutorial', Object.fromEntries(CCWSUse.TUTORIAL.map(s => [s[0], true]))); await CCWSBag.setKv('avatar', { floor: ${floor}, x: ${x}, level: ${level ? 1 : 0} });`); await P.go('/ccws', 1800); };

  // the lobby: the guide, the board, a lit lantern, a mirror and a note on the floor
  await at(1, 624); await P.js(stand(624)); await P.shot('feat-ccws-lobby');
  // a workspace floor with tools on it
  await at(F2, 850); await P.js(stand(850)); await P.shot('feat-ccws-floor');
  // the bag: tiles (pockets, bag, take out) and the detail of one object
  await P.js(`for (const k of ['calc', 'mirror', 'note']) await CCWSBag.make(k); for (const k of ['textpad', 'convert', 'lantern']) { const r = await CCWSBag.make(k); }
    const all = [...CCWSBag.items.values()]; await CCWSBag.update(all[0].id, { slot: 1 }); await CCWSBag.update(all[1].id, { slot: 2 }); await CCWSBag.update(all[3].id, { slot: 3 });
    CCWSBag.hold(2); CCWSBag.open(); CCWSBag.show(all[1].id); await new Promise(r => setTimeout(r, 600)); ${quiet}`);
  await P.shot('feat-ccws-bag');
  // tools in the castle theme: the textpad (light) and the mirror's chat
  await at(F2, 850);
  await P.js(`await CCWSUse.useMap('${textpad}'); await new Promise(r => setTimeout(r, 900)); await CCWSUse.useMap('${mirror2}'); await new Promise(r => setTimeout(r, 2500));
    const ws = WM.wins.slice(-2), put = (w, x, y, wd, h) => Object.assign(w.el.style, { left: x + 'px', top: y + 'px', width: wd + 'px', height: h + 'px' });
    put(ws[0], 24, 24, 700, 560); put(ws[1], 744, 70, 510, 560); for (const e of WSPC.editors) e.render(); await new Promise(r => setTimeout(r, 500)); ${quiet}`);
  await P.shot('feat-ccws-tools');
  // the sketchboard: the original pad in ccws mode (dark) on the object's canvas
  await at(F2, 850);
  await P.js(`await CCWSUse.useMap('${sketch}'); await new Promise(r => setTimeout(r, 3500)); const w = WM.wins[WM.wins.length - 1]; Object.assign(w.el.style, { left: '30px', top: '20px', width: '1220px', height: '680px' }); await new Promise(r => setTimeout(r, 1500)); ${quiet}`);
  await P.shot('feat-ccws-sketch');
  // the elevator of an instance outside the workspace floors: 🔒 floors cannot be left into
  const inst = (await api('GET', '/api/instances'))[0].code;
  await P.go(`/${inst}/ccws`, 300);
  await P.js(`await CCWSBag.setKv('welcomed', true); await CCWSBag.setKv('tutorial', Object.fromEntries(CCWSUse.TUTORIAL.map(s => [s[0], true]))); await CCWSBag.setKv('avatar', { floor: 1, x: 260 });`);
  await P.go(`/${inst}/ccws`, 1800);
  await P.js(`${stand(260)} const kd = k => document.getElementById('world').dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
    kd('f'); await new Promise(r => setTimeout(r, 300)); kd('k'); kd('k'); await new Promise(r => setTimeout(r, 300)); kd('f'); await new Promise(r => setTimeout(r, 2600));
    kd('f'); await new Promise(r => setTimeout(r, 300));`); // arrived at a locked floor: stepping out is refused (the toast stays)
  await P.shot('feat-ccws-elevator');

  // ---- a workspace floor with its boards, vault and shop (a second workspace) ----
  const ws = await api('POST', '/wspc/api/ws', { name: '공방' });
  const F3 = (await api('GET', '/ccws/api/space')).floors.find(f => f.ws === ws.id).n, BD = `/ccws/api/floors/${F3}/boards`;
  const spec = await api('POST', `/wspc/api/ws/${ws.id}/entries`, { type: 'markdown', name: '문 개선안', body: '# 엘리베이터 문 개선안\n\n| 항목 | 지금 | 목표 |\n|---|:-:|--:|\n| 닫힘 지연 | 0.9 s | 0.4 s |\n| 끼임 감지 | 없음 | 적외선 |\n\n> 3층 공방 회의에서 합의' });
  for (const [name, phases, priority, done, state] of [['성채 지도 다시 그리기', 5, 5, 3], ['실험 노트 정리', 4, 4, 4, 'complete'], ['연구실 장식 고르기', 3, 3, 1], ['도서관 목록 옮기기', 6, 2, 2, 'pause'], ['예비 열쇠 만들기', 2, 1, 0]]) {
    const q = (await api('POST', `${BD}/quest`, { op: 'add', name, phases, priority })).item;
    if (done) await api('POST', `${BD}/quest`, { op: 'progress', id: q.id, done });
    if (state) await api('POST', `${BD}/quest`, { op: state, id: q.id });
  }
  const bounty = async (b, close) => { const it = (await api('POST', `${BD}/bounty`, Object.assign({ op: 'add' }, b))).item; if (close) await api('POST', `${BD}/bounty`, { op: close, id: it.id }); return it; };
  await bounty({ type: 'milestone', title: '1분기: 공방 열기', reward: 800, body: '## 목표\n- [x] 작업대 놓기\n- [x] 게시판 달기\n- [x] 금고 열기' }, 'done');
  await bounty({ type: 'decide', title: '회의 시간 정하기', reward: 120, body: '매주 **화요일 10시** 와 ~~목요일~~ 중에서 투표' }, 'done');
  await bounty({ type: 'add', title: '탄도 계산기 공유', reward: 150, body: '2층 계산기의 레지스터 설정을 오브젝트로 첨부합니다.', attach: [{ type: 'object', sbml: C.encode({ id: C.newId(), kind: 'calc', name: '탄도 계산기', by: 'root', created: Date.now(), code: '0', data: {} }) }] });
  await bounty({ type: 'review', title: '도서관 분류표 검토', reward: 60, body: '분류 기호가 겹치는 곳이 있는지 봐 주세요.' }, 'pause');
  const bug = await bounty({ type: 'bug', title: '엘리베이터 문이 늦게 닫힘', reward: 200, attach: [{ type: 'entry', entry: spec.id }],
    body: '## 재현\n1. 1층에서 엘리베이터에 탄다\n2. **바로** 3층을 고른다\n\n문이 `0.9 s` 동안 열려 있다.\n\n```js\ndoors.close({ delay: 0.4, sensor: true });\n```\n\n> 끼임 감지를 같이 넣을 것\n\n---\n- [x] 원인 찾기\n- [ ] 고치기' });
  for (const [text, color] of [['점심은 12시에 공방 앞에서 🍞', 'yellow'], ['사다리 올라갈 때 조심하세요!', 'pink'], ['축음기 노래 추천 받아요 🎵', 'blue'], ['이번 주 현상금으로 920 골드 모았어요', 'green'], ['석상 자리 바꿔도 되나요?', 'yellow'], ['도서관 목록 절반 옮김 📚', 'pink']])
    await api('POST', `${BD}/memo`, { op: 'add', text, color });
  const pic = async q => Buffer.from(await (await fetch(BASE + '/api/canvases/lesson/render.png' + q)).arrayBuffer()).toString('base64');
  await api('POST', `${BD}/image`, { op: 'add', title: '포물선 판서', mime: 'image/png', data: await pic('') });
  await api('POST', `${BD}/image`, { op: 'add', title: '격자 위 판서', mime: 'image/png', data: await pic('?grid=100') });
  // the shop: the extension, decorations on both levels, lanterns and a ball (into the bag, then placed)
  const buy = b => api('POST', `/ccws/api/floors/${F3}/shop`, b);
  await buy({ item: 'expand' });
  for (const [item, x, level, color] of [['plant', 1040, 0], ['rug', 1170, 0, 'purple'], ['statue', 1330, 0], ['musicbox', 1180, 0], ['painting', 1120, 1, 'blue'], ['candelabra', 1210, 1], ['gramophone', 1300, 1], ['plant', 1370, 1], ['bell', 990, 1]]) await buy({ item, x, level, color });
  const placeAt = async (o, x, level, th) => {
    const t = await api('POST', '/ccws/api/place', { floor: F3, x, level, id: o.id, kind: o.kind, throw: th });
    await api('POST', `/ccws/api/place/${t.ticket}/data`, { sbml: C.encode(o) });
    return (await api('POST', `/ccws/api/place/${t.ticket}/ack`, {}));
  };
  for (const [color, shape, x] of [['purple', 'star', 1240], ['gold', 'round', 1260], ['green', 'square', 1060]]) {
    const o = C.decode((await buy({ item: 'lantern', color, shape })).object); o.data.lit = true;
    await placeAt(o, x, 1);
  }
  const ball = C.decode((await buy({ item: 'ball', color: 'red' })).object);

  // the boards on the floor (the deck above them)
  await at(F3, 680); await P.js(stand(680)); await P.shot('feat-ccws-boards');
  // the quest board and the vault
  await at(F3, 600);
  await P.js(`const f = CCWS.space.floors.find(x => x.n === ${F3}); CCWSBoards.quest(f); await new Promise(r => setTimeout(r, 600)); CCWSBoards.vault(f); await new Promise(r => setTimeout(r, 700));
    const ws = WM.wins.slice(-2), put = (w, x, y, wd, h) => Object.assign(w.el.style, { left: x + 'px', top: y + 'px', width: wd + 'px', height: h + 'px' });
    put(ws[0], 24, 24, 680, 590); put(ws[1], 726, 60, 520, 520); await new Promise(r => setTimeout(r, 300)); ${quiet}`);
  await P.shot('feat-ccws-quest');
  // the bounty board: an issue with markdown and an attached wspc entry (previewed)
  await at(F3, 660);
  await P.js(`const f = CCWS.space.floors.find(x => x.n === ${F3}); CCWSBoards.bounty(f); await new Promise(r => setTimeout(r, 700));
    [...document.querySelectorAll('.bb-item')].find(e => e.textContent.includes('엘리베이터 문')).click(); await new Promise(r => setTimeout(r, 1500));
    Object.assign(WM.wins[WM.wins.length - 1].el.style, { left: '24px', top: '16px', width: '1232px', height: '670px' }); await new Promise(r => setTimeout(r, 300)); ${quiet}`);
  await P.shot('feat-ccws-bounty');
  // the bounty editor: markdown with a live preview and the formatting ribbon
  await P.js(`document.querySelectorAll('.win .btns .x').forEach(b => b.click()); const f = CCWS.space.floors.find(x => x.n === ${F3}); CCWSBoards.bounty(f); await new Promise(r => setTimeout(r, 600));
    [...document.querySelectorAll('.bb-tools .btn')].find(b => b.textContent.includes('새 이슈')).click(); await new Promise(r => setTimeout(r, 500));
    const w = WM.wins[WM.wins.length - 1]; Object.assign(w.el.style, { left: '60px', top: '24px', width: '1160px', height: '650px' });
    w.el.querySelector('.ni-head select').value = 'publish'; w.el.querySelector('.ni-head input').value = '공방 소개 페이지 공개'; w.el.querySelector('.ni-head input[type=number]').value = 250;
    const ta = w.el.querySelector('.mde-text'); ta.value = '## 공개할 내용\\n- 공방 위치: **3층**\\n- 운영 시간: 매일 9–18시\\n\\n| 자리 | 담당 |\\n|---|---|\\n| 작업대 | 민지 |\\n| 도서관 | 준 |\\n\\n> 사진은 이미지 게시판에 있어요\\n\\n~~초안~~ → 검토 완료'; ta.dispatchEvent(new Event('input'));
    await new Promise(r => setTimeout(r, 400)); ${quiet}`);
  await P.shot('feat-ccws-editor');
  // the memo and image boards (anonymous)
  await at(F3, 870);
  await P.js(`const f = CCWS.space.floors.find(x => x.n === ${F3}); CCWSBoards.memo(f); await new Promise(r => setTimeout(r, 600)); CCWSBoards.image(f); await new Promise(r => setTimeout(r, 900));
    const ws = WM.wins.slice(-2), put = (w, x, y, wd, h) => Object.assign(w.el.style, { left: x + 'px', top: y + 'px', width: wd + 'px', height: h + 'px' });
    put(ws[0], 24, 24, 560, 560); put(ws[1], 604, 40, 650, 560); await new Promise(r => setTimeout(r, 300)); ${quiet}`);
  await P.shot('feat-ccws-memo');
  // the extended floor: the deck with decorations and lanterns, a ball in flight, a statue being moved
  await at(F3, 1180, 1);
  await P.js(`${stand(1180, 300)} CCWSBoards.sound.bgm = 1; // the gramophone's notes (no sound here)
    const kd = (k, s) => dispatchEvent(new KeyboardEvent('keydown', { key: k, shiftKey: !!s, bubbles: true }));
    for (const x of [...CCWSBag.items.values()].filter(x => x.slot === 9)) await CCWSBag.update(x.id, { slot: null });
    await CCWSBag.put(SBCcws.decode(${JSON.stringify(C.encode(ball))}), { slot: 9 }); CCWSBag.hold(9);
    CCWS.A.dir = -1; await new Promise(r => setTimeout(r, 300));
    kd('t'); await new Promise(r => setTimeout(r, 330)); ${quiet}`);
  await P.shot('feat-ccws-deck');
  // the shop: decorations, special objects and the extension, paid from the vault
  await at(F3, 1240);
  await P.js(`CCWSBoards.sound.bgm = 1; const f = CCWS.space.floors.find(x => x.n === ${F3}); CCWSBoards.shop(f); await new Promise(r => setTimeout(r, 800));
    Object.assign(WM.wins[WM.wins.length - 1].el.style, { left: '24px', top: '16px', width: '470px', height: '680px' });
    CCWS.A.x = 1330; await new Promise(r => setTimeout(r, 500));
    dispatchEvent(new KeyboardEvent('keydown', { key: 'F', shiftKey: true, bubbles: true })); await new Promise(r => setTimeout(r, 200));
    CCWS.A.x = 1372; CCWS.A.dir = 1; await new Promise(r => setTimeout(r, 600)); ${quiet}`);
  await P.shot('feat-ccws-shop');
  void bug;
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'sboard-shots-'));
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'sboard-shots-browser-'));
  const kids = [];
  try {
    const srv = spawn(process.execPath, [path.join(ROOT, 'server.js'), '--wspc'], { env: Object.assign({}, process.env, { PORT: String(PORT), SB_DATA: data, SB_IIIX: '0' }), stdio: ['ignore', 'ignore', 'inherit'] });
    kids.push(srv);
    for (let k = 0; k < 50; k++) { try { if ((await fetch(BASE + '/api/info')).ok) break; } catch (e) { /* starting */ } await sleep(150); }
    const mcp = spawn(process.execPath, [path.join(ROOT, 'mcp', 'server.js')], { env: Object.assign({}, process.env, { SB_URL: BASE }), stdio: ['pipe', 'pipe', 'ignore'] });
    kids.push(mcp);
    const pending = new Map(); let nextId = 1;
    readline.createInterface({ input: mcp.stdout }).on('line', l => { const m = JSON.parse(l), p = pending.get(m.id); if (p) { pending.delete(m.id); p(m); } });
    const rpc = (method, params) => new Promise(res => { const id = nextId++; pending.set(id, res); mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
    await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'about-shots', version: '0' } });
    console.log('seeding sample content…');
    const s = await seed(async (name, args) => (await rpc('tools/call', { name, arguments: args })).result);
    if (process.env.SB_SHOTS_HOLD) {
      console.log(`holding: ${BASE}/wspc (Ctrl+C ends)`);
      await new Promise(res => process.once('SIGINT', res));
      return;
    }

    const browser = spawn(findBrowser(), ['--headless=new', `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${prof}`, '--hide-scrollbars',
      '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--lang=ko-KR', 'about:blank'], { stdio: 'ignore' });
    kids.push(browser);
    for (let k = 0; k < 60; k++) { try { if ((await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`)).ok) break; } catch (e) { /* starting */ } await sleep(200); }
    const P = await cdpPage();
    console.log(`shots -> ${path.relative(ROOT, OUT)}`);
    await shots(P, s);
    P.close();
  } finally {
    for (const k of kids) try { k.kill(); } catch (e) { /* gone */ }
    await sleep(800);
    for (const d of [data, prof]) try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) { /* the browser may still hold files */ }
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
