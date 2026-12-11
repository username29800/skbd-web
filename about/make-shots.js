#!/usr/bin/env node
/*
 * Regenerates the screenshots of the about pages (about/img/*.webp): node about/make-shots.js [filter]
 *
 * Starts a throwaway sboard server (wspc on, temp data dir), fills it with sample content through the MCP server and the
 * HTTP API, then drives headless Microsoft Edge / Chrome over the DevTools protocol and saves each shot as WebP.
 * Set SB_BROWSER to the browser executable when it is not found. [filter] keeps only the shots whose name contains it
 * (several: comma-separated, e.g. node about/make-shots.js theme-pad,feat-pad,feat-display,theme-editor-sb).
 * Nothing touches the real data directory.
 */
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(__dirname, 'img');
const PORT = 18600 + Math.floor(Math.random() * 300), CDP_PORT = PORT + 1000;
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
    async go(url, wait) { const l = once('Page.loadEventFired'); await send('Page.navigate', { url: BASE + url }); await l; await sleep(wait == null ? 1200 : wait); },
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
const want = prefix => !FILTERS.length || FILTERS.some(f => prefix.includes(f) || f.includes(prefix));

async function shots(P, s) {
  const dash = '/wspc?hub=dashboard';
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

  // wspc-web features, dashboard hub
  if (want('feat-explorer')) {
    await P.go(dash);
    await P.js(`${lastWin} const row = [...win.querySelectorAll('tr')].find(r => /week3-plan/.test(r.textContent)); if (row) row.click(); await new Promise(r => setTimeout(r, 500));`);
    await P.shot('feat-explorer');
  }
  if (want('feat-editor') || want('theme-editor')) {
    await P.go(dash);
    await P.js(`await WSPC.save('editor', { theme: 'one', dark: true, side: false }); ${openApp('editor', { eid: s.codeEntry })}`);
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
    await P.js(`${openApp('calc')} ${lastWin} [...win.querySelectorAll('[data-tab]')][1].click();
      const set = (k, v) => { const e = q(k); e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); };
      set('[data-f]', 'sin(x)*exp(-x/6)*4'); set('[data-xr]', '-2,14'); set('[data-ab]', '0,6'); q('[data-plot]').click(); q('[data-integ]').click();
      await new Promise(r => setTimeout(r, 4500));`);
    await P.shot('feat-calc');
  }
  if (want('feat-diagram')) {
    await P.go(dash);
    await P.js(`${openApp('diagram')} ${lastWin} q('[data-run]').click(); await new Promise(r => setTimeout(r, 1200));`);
    await P.shot('feat-diagram');
  }
  if (want('feat-wordcloud')) {
    await P.go(dash);
    await P.js(`${openApp('cloud')} ${lastWin} q('[data-t]').value = ${JSON.stringify(CLOUD_TEXT)}; q('[data-t]').dispatchEvent(new Event('input', { bubbles: true })); q('[data-run]').click(); await new Promise(r => setTimeout(r, 1200));`);
    await P.shot('feat-wordcloud');
  }
  if (want('feat-chat')) {
    await P.go(dash);
    await P.js(`${openApp('chat')} ${lastWin} const el = [...win.querySelectorAll('button, li, tr, .chan, a, div')].find(x => x.children.length < 4 && /lecture-qna/.test(x.textContent)); if (el) el.click(); await new Promise(r => setTimeout(r, 1000));
      const nick = win.querySelector('input'); const btn = [...win.querySelectorAll('button')].find(b => /입장|join|들어가기/i.test(b.textContent));
      if (nick && btn) { nick.value = 'viewer'; btn.click(); } await new Promise(r => setTimeout(r, 2000));`);
    await P.shot('feat-chat');
  }
  if (want('feat-console')) {
    await P.go(dash);
    await P.js(`${openApp('console')} await new Promise(r => setTimeout(r, 1000));`);
    await P.shot('feat-console');
  }
  if (want('feat-dashboard')) {
    await P.go(dash);
    await P.js(`${openApp('editor', { eid: s.codeEntry })} await WSPC.apps.calc(); await new Promise(r => setTimeout(r, 500));
      const home = [...document.querySelectorAll('.dash-side *')].find(x => !x.children.length && x.textContent.trim() === '홈'); (home.closest('a, button, li, div') || home).click(); await new Promise(r => setTimeout(r, 800));`);
    await P.shot('feat-dashboard');
  }
  // web desktop themes (the desktop hub)
  if (want('theme-desk')) for (const t of DESK_THEMES) {
    await P.go('/wspc?hub=desktop');
    await P.js(`WM.setTheme('${t}'); await new Promise(r => setTimeout(r, 300)); ${openApp('editor', { eid: s.codeEntry })} await WSPC.apps.calc(); await new Promise(r => setTimeout(r, 900));`);
    await P.shot(`theme-desk-${t}`, null, 0.5);
  }
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'sboard-shots-'));
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'sboard-shots-browser-'));
  const kids = [];
  try {
    const srv = spawn(process.execPath, [path.join(ROOT, 'server.js'), '--wspc'], { env: Object.assign({}, process.env, { PORT: String(PORT), SB_DATA: data }), stdio: ['ignore', 'ignore', 'inherit'] });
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
