// Single executable (tools/build-exe.js): builds it, then runs it as the server and as the MCP server.
// Opt-in (builds a ~90 MB file): npm run test:exe   (Windows: injected by tools/sea-pe.js; elsewhere needs --postject)
'use strict';
const { spawn, execFileSync } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const readline = require('readline');
const assert = require('assert');
const pe = require('../tools/sea-pe.js');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(os.tmpdir(), `sboard-exe-test-${process.pid}${process.platform === 'win32' ? '.exe' : ''}`);
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'sboard-exe-data-'));
const PORT = 22000 + Math.floor(Math.random() * 1000), BASE = `http://127.0.0.1:${PORT}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function main() {
  execFileSync(process.execPath, [path.join(ROOT, 'tools', 'build-exe.js'), '--out', OUT].concat(process.platform === 'win32' ? [] : ['--postject']), { stdio: 'inherit' });
  assert.ok(fs.statSync(OUT).size > 1e6);
  if (process.platform === 'win32') {
    const exe = fs.readFileSync(OUT);
    assert.ok(exe.includes(Buffer.from(pe.FUSE + ':1')), 'the fuse is set');
    assert.ok(pe.findBlob(exe).length > 1e5, 'the blob is a resource');
  }
  // allow the antivirus a moment with a fresh executable
  for (let k = 0; k < 20; k++) { try { execFileSync(OUT, ['--version'], { stdio: 'pipe' }); break; } catch (e) { if (k === 19) throw e; await sleep(500); } }
  assert.ok(/^sboard \d+\.\d+\.\d+ \(built \d{4}-\d\d-\d\d, node v/.test(execFileSync(OUT, ['--version']).toString()));
  assert.ok(execFileSync(OUT, ['--help']).toString().includes('--data DIR'));

  const srv = spawn(OUT, ['--port', String(PORT), '--data', DATA], { env: Object.assign({}, process.env, { SB_REQUIRE_ROOT_PW: '0' }), stdio: ['ignore', 'pipe', 'inherit'] });
  let out = ''; srv.stdout.on('data', d => { out += d; });
  try {
    for (let k = 0; k < 60; k++) { try { if ((await fetch(BASE + '/api/info')).ok) break; } catch (e) { /* starting */ } await sleep(200); }
    const info = await (await fetch(BASE + '/api/info')).json();
    assert.ok(!('wspc' in info), 'no workspace layer');
    assert.ok(out.includes(DATA), 'the data directory from --data');
    // the embedded files
    for (const [url, has] of [['/', '<title>sboard pad</title>'], ['/display', 'sboard display'], ['/shared/core.js', 'SBCore'],
      ['/shared/witmed.js', 'SBWitmed'], ['/shared/syntax.js', 'SBSyntax'], ['/about', 'sboard'], ['/about/sboard-theme.css', 'data-theme']]) {
      const r = await fetch(BASE + url);
      assert.strictEqual(r.status, 200, url);
      assert.ok((await r.text()).includes(has), url);
    }
    const img = await fetch(BASE + '/about/img/feat-pad.webp');
    assert.strictEqual(Buffer.from(await img.arrayBuffer()).toString('ascii', 8, 12), 'WEBP');
    // data on disk, outside the executable
    const c = await (await fetch(BASE + '/api/canvases', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'exe1', width: 200, height: 100 }) })).json();
    assert.strictEqual(c.id, 'exe1');
    assert.ok(fs.existsSync(path.join(DATA, 'canvases', 'exe1')), 'canvases are stored in the data directory');
    // the MCP server inside the same executable
    const mcp = spawn(OUT, ['mcp'], { env: Object.assign({}, process.env, { SB_URL: BASE }), stdio: ['pipe', 'pipe', 'ignore'] });
    const pending = new Map(); let id = 0;
    readline.createInterface({ input: mcp.stdout }).on('line', l => { const m = JSON.parse(l), p = pending.get(m.id); if (p) { pending.delete(m.id); p(m); } });
    const rpc = (method, params) => new Promise(res => { const i = ++id; pending.set(i, res); mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: i, method, params }) + '\n'); });
    try {
      const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'exe-test', version: '0' } });
      assert.ok(init.result.capabilities.tools);
      const tools = (await rpc('tools/list', {})).result.tools.map(t => t.name);
      assert.ok(tools.includes('sboard_draw') && tools.includes('sboard_hangul_segment') && tools.includes('sboard_hangul_compose'));
      const r = await rpc('tools/call', { name: 'sboard_list_canvases', arguments: {} });
      assert.ok(!r.result.isError && r.result.content[0].text.includes('exe1'), JSON.stringify(r.result));
    } finally { mcp.kill(); }
    console.log('single executable: ok');
  } finally {
    srv.kill(); await sleep(500);
    for (const f of [OUT, DATA]) try { fs.rmSync(f, { recursive: true, force: true }); } catch (e) { /* in use */ }
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
