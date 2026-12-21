#!/usr/bin/env node
/*
 * Regenerates the screenshots of the about pages (about/img/*.webp): node about/make-shots.js [filter]
 *
 * Starts a throwaway sboard server (temp data dir), fills it with sample content through the MCP server and the
 * HTTP API, then drives headless Microsoft Edge / Chrome over the DevTools protocol and saves each shot as WebP.
 * Set SB_BROWSER to the browser executable when it is not found. [filter] keeps only the shots whose name contains it
 * (several: comma-separated, e.g. node about/make-shots.js theme-pad,feat-pad,feat-display).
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

  // a few instances
  for (const name of ['minji', 'jun', 'team-b']) ok(await mcpCall('sboard_instance', { action: 'create', name }));

  return {};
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
const want = prefix => !FILTERS.length || FILTERS.some(f => prefix.includes(f) || f.includes(prefix));

async function shots(P) {
  await P.size(1280, 800);
  const cfg = m => `localStorage.setItem('sboard.cfg', JSON.stringify(Object.assign(JSON.parse(localStorage.getItem('sboard.cfg') || '{}'), ${JSON.stringify(m)})));`;

  // the pad and the display
  if (want('feat-pad') || want('theme-pad')) {
    await P.go('/', 300);
    // feat-pad: the board with the menu folded; theme-pad-*: every theme and mode with the menu open
    const list = [['feat-pad', 'sboard', 'dark', false, 1]].concat(...PAD_THEMES.map(t => ['dark', 'light'].map(m => [`theme-pad-${t}-${m}`, t, m, true, 0.5])));
    for (const [name, t, mode, menu, scale] of list) {
      if (!keep(name)) continue;
      await P.js(cfg({ theme: t, themeMode: mode, lastCanvas: 'lesson', mode: 'integrated', menuOpen: menu, drawer: true }));
      await P.go('/', 1500);
      await P.shot(name, null, scale);
    }
  }
  if (want('feat-display')) { await P.go('/display', 1800); await P.shot('feat-display', null, 0.75); }
  // display language: the pad's settings menu in Spanish (?lang= is for the page only)
  if (want('lang-')) {
    await P.go('/', 300);
    await P.js(cfg({ theme: 'sboard', themeMode: 'light', lastCanvas: 'lesson', mode: 'integrated', menuOpen: true, drawer: true }));
    await P.go('/?lang=es', 1500);
    await P.js(`const m = sboard.currentMenu(); const it = m.items.find(i => /settings|ajustes/i.test(String(i.label))); if (it) it.fn(); await new Promise(r => setTimeout(r, 600));`);
    await P.shot('lang-pad-es', null, 0.5);
  }
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'sboard-shots-'));
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'sboard-shots-browser-'));
  const kids = [];
  try {
    const srv = spawn(process.execPath, [path.join(ROOT, 'server.js')], { env: Object.assign({}, process.env, { PORT: String(PORT), SB_DATA: data }), stdio: ['ignore', 'ignore', 'inherit'] });
    kids.push(srv);
    for (let k = 0; k < 50; k++) { try { if ((await fetch(BASE + '/api/info')).ok) break; } catch (e) { /* starting */ } await sleep(150); }
    const mcp = spawn(process.execPath, [path.join(ROOT, 'mcp', 'server.js')], { env: Object.assign({}, process.env, { SB_URL: BASE }), stdio: ['pipe', 'pipe', 'ignore'] });
    kids.push(mcp);
    const pending = new Map(); let nextId = 1;
    readline.createInterface({ input: mcp.stdout }).on('line', l => { const m = JSON.parse(l), p = pending.get(m.id); if (p) { pending.delete(m.id); p(m); } });
    const rpc = (method, params) => new Promise(res => { const id = nextId++; pending.set(id, res); mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
    await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'about-shots', version: '0' } });
    console.log('seeding sample content…');
    await seed(async (name, args) => (await rpc('tools/call', { name, arguments: args })).result);
    if (process.env.SB_SHOTS_HOLD) {
      console.log(`holding: ${BASE}/ (Ctrl+C ends)`);
      await new Promise(res => process.once('SIGINT', res));
      return;
    }

    const browser = spawn(findBrowser(), ['--headless=new', `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${prof}`, '--hide-scrollbars',
      '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--lang=ko-KR', 'about:blank'], { stdio: 'ignore' });
    kids.push(browser);
    for (let k = 0; k < 60; k++) { try { if ((await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`)).ok) break; } catch (e) { /* starting */ } await sleep(200); }
    const P = await cdpPage();
    console.log(`shots -> ${path.relative(ROOT, OUT)}`);
    await shots(P);
    P.close();
  } finally {
    for (const k of kids) try { k.kill(); } catch (e) { /* gone */ }
    await sleep(800);
    for (const d of [data, prof]) try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) { /* the browser may still hold files */ }
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
