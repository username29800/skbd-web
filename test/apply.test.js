// Commit step 5: changes are stored at once and applied after the quiet period (SB_APPLY_MS; 2 s by default, 500 ms here)
'use strict';
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const zlib = require('zlib');
const assert = require('assert');
const core = require('../shared/core.js');

const PORT = 21000 + Math.floor(Math.random() * 1000), BASE = `http://127.0.0.1:${PORT}`, QUIET = 500;
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'sboard-apply-'));
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function api(method, url, body) {
  const r = await fetch(BASE + url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const ct = r.headers.get('content-type') || '';
  return { status: r.status, data: ct.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()) };
}
const L = (seg, op, params) => core.formatEntry(core.makeEntry(seg, op, params));
const blob = (w, h, rgba) => { const r = core.blankRaster(w, h); for (let i = 0; i < w * h; i++) r.data.set(rgba, i * 4); return core.b64encode(core.blobPack(w, h, zlib.deflateSync(Buffer.from(r.data.buffer)))); };

async function main() {
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: Object.assign({}, process.env, { PORT, SB_DATA: DATA, SB_WSPC: '1', SB_APPLY_MS: String(QUIET) }), stdio: ['ignore', 'ignore', 'inherit'] });
  for (let k = 0; k < 50; k++) { try { if ((await fetch(BASE + '/api/info')).ok) break; } catch (e) { /* starting */ } await sleep(150); }
  try {
    /* ---------- canvases ---------- */
    await api('POST', '/api/canvases', { id: 'q', width: 400, height: 300 });
    const commit = async (version, keep, entries, held) => {
      const ap = held || (await api('POST', '/api/canvases/q/approval', { version })).data.approval;
      return api('POST', '/api/canvases/q/commit', { version, keep, cursor: keep + entries.length, entries, approval: ap, ui: { toolLabel: 'v' + (version + 1) } });
    };
    const front0 = (await api('GET', '/api/display')).data.seq;
    // a stroke merged into a canvas-sized default segment: the merge is a derived raster made in step 5
    let r = await commit(0, 0, [L('d', 'NEW', [0, 0, 400, 300, 'b64:' + blob(400, 300, [0, 0, 0, 0])]), L('s1', 'NEW', [10, 10, 20, 20, 'b64:' + blob(20, 20, [255, 0, 0, 255])]), L('d', 'MRG', ['s1'])]);
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    const t1 = Date.now();
    assert.strictEqual(r.data.version, 1, 'step 4: stored at once');
    assert.strictEqual((await api('GET', '/api/canvases/q/head')).data.version, 1, 'freshness checks see it at once');
    const derived = new core.CanvasModel(r.data).current().segs.d.src;
    const srcFile = path.join(DATA, 'canvases', 'q', 'sources', derived + '.bin');
    assert.ok(!fs.existsSync(srcFile), 'the merged raster waits for step 5');
    assert.strictEqual((await api('GET', '/api/display')).data.seq, front0, 'the auto-flip waits for step 5');
    // a new commit request inside the quiet period restarts it
    await sleep(QUIET * 0.6);
    const held = (await api('POST', '/api/canvases/q/approval', { version: 1 })).data.approval; // (used by the next commit)
    assert.ok(held);
    await sleep(QUIET * 0.6); // past the first deadline, inside the restarted one
    assert.strictEqual((await api('GET', '/api/display')).data.seq, front0, 'a commit request restarted the quiet period');
    assert.ok(Date.now() - t1 > QUIET);
    await sleep(QUIET * 0.8);
    let disp = (await api('GET', '/api/display')).data;
    assert.ok(disp.seq > front0 && disp.canvasId === 'q' && disp.version === 1, 'step 5 flipped the display');
    assert.strictEqual(disp.ui.toolLabel, 'v1', 'with the commit\'s ui');
    assert.ok(fs.existsSync(srcFile), 'step 5 rendered the merged raster');
    // a burst of commits is applied once, at its end; sources stay readable on demand meanwhile
    const seq1 = disp.seq;
    r = await commit(1, 3, [L('s2', 'NEW', [50, 50, 20, 20, 'b64:' + blob(20, 20, [0, 0, 255, 255])]), L('d', 'MRG', ['s2'])], held);
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    r = await commit(2, 5, [L('d', 'POS', [5, 5])]);
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    const d3 = new core.CanvasModel(r.data).current().segs.d.src;
    assert.strictEqual((await api('GET', `/api/canvases/q/src/${d3}`)).status, 200, 'a source is made on demand before step 5');
    await sleep(QUIET + 300);
    disp = (await api('GET', '/api/display')).data;
    assert.deepStrictEqual([disp.seq, disp.version, disp.ui.toolLabel], [seq1 + 1, 3, 'v3'], 'one flip for the burst, with the last commit\'s ui');
    // an explicit FLIP applies the pending commits at once (and replaces their auto-flip)
    r = await commit(3, 6, [L('d', 'POS', [6, 6])]);
    r = await api('POST', '/api/flip', { canvasId: 'q', ui: { toolLabel: 'manual' } });
    assert.strictEqual(r.data.version, 4);
    const seq2 = r.data.seq;
    await sleep(QUIET + 300);
    disp = (await api('GET', '/api/display')).data;
    assert.deepStrictEqual([disp.seq, disp.ui.toolLabel], [seq2, 'manual'], 'no second flip after the explicit one');
    // instance commits are applied too, without flipping the display
    const inst = (await api('POST', '/api/instances', {})).data.code;
    const ia = async (method, url, body) => { const x = await fetch(BASE + url, { method, headers: { 'Content-Type': 'application/json', 'X-SB-Instance': inst }, body: JSON.stringify(body) }); return { status: x.status, data: await x.json() }; };
    const ap = (await ia('POST', '/api/canvases/q/approval', { version: 4 })).data.approval;
    r = await ia('POST', '/api/canvases/q/commit', { version: 4, keep: 7, cursor: 8, entries: [L('d', 'POS', [7, 7])], approval: ap });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    await sleep(QUIET + 300);
    assert.strictEqual((await api('GET', '/api/display')).data.seq, seq2, 'instance commits never flip the display');

    /* ---------- wspc-web entries ---------- */
    await fetch(BASE + '/wspc');
    let list = (await api('GET', '/wspc/api/ws')).data;
    if (!list.length) list = [(await api('POST', '/wspc/api/ws', { name: 'w' })).data];
    const W = `/wspc/api/ws/${list[0].id}`;
    const e = (await api('POST', `${W}/entries`, { type: 'text', name: 'note', ext: 'txt', body: 'one\n' })).data;
    const file = path.join(DATA, 'wspc'), find = () => {
      const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(x => x.isDirectory() ? walk(path.join(d, x.name)) : [path.join(d, x.name)]);
      return walk(file).find(f => f.includes(e.id) && path.basename(f) === 'content.txt');
    };
    const wcommit = async (stamp, next, held) => {
      const ap = held || (await api('POST', `${W}/entries/${e.id}/approval`, { stamp })).data.approval;
      return api('POST', `${W}/entries/${e.id}/commit`, { approval: ap, stamp, replace: next });
    };
    r = await wcommit(0, 'two\n');
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    assert.strictEqual(r.data.version, 1);
    assert.strictEqual(fs.readFileSync(find(), 'utf8'), 'one\n', 'content.<ext> waits for step 5');
    assert.strictEqual((await api('GET', `${W}/entries/${e.id}`)).data.body, 'two\n', 'reads see the commit at once');
    assert.strictEqual((await api('GET', `${W}/entries/${e.id}/raw`)).data.toString(), 'two\n');
    assert.strictEqual((await api('GET', `${W}/entries/${e.id}`)).data.meta.size, 4, 'with its size');
    r = await wcommit(1, 'three\n');
    assert.strictEqual(r.data.version, 2);
    await sleep(QUIET * 0.6);
    const wheld = (await api('POST', `${W}/entries/${e.id}/approval`, { stamp: 2 })).data.approval; // restarts the quiet period
    await sleep(QUIET * 0.6);
    assert.strictEqual(fs.readFileSync(find(), 'utf8'), 'one\n', 'still waiting: a commit request came in');
    await sleep(QUIET * 0.8);
    assert.strictEqual(fs.readFileSync(find(), 'utf8'), 'three\n', 'step 5 wrote the last body once');
    assert.strictEqual((await api('GET', `${W}/entries/${e.id}/raw?version=1`)).data.toString(), 'two\n', 'history is intact');
    // moving an entry writes its staged body first
    r = await wcommit(2, 'four\n', wheld);
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    const fd = (await api('POST', `${W}/folders`, { name: 'moved' })).data;
    assert.strictEqual((await api('POST', `${W}/entries/${e.id}`, { folder: fd.id })).status, 200);
    assert.ok(find().includes(fd.id) && fs.readFileSync(find(), 'utf8') === 'four\n', 'written before the move');
    assert.strictEqual((await api('GET', `${W}/entries/${e.id}`)).data.body, 'four\n');
    console.log('commit apply: ok');
  } finally { srv.kill(); await sleep(300); fs.rmSync(DATA, { recursive: true, force: true }); }
}
main().catch(e => { console.error(e); process.exit(1); });
