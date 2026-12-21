// The pad's commit as history log entries: core.stateLines (a state diff written as entries, for work the revisions
// cannot replay) and the server's commit sources (rasters and recipes that NEW lines name and only the client has).
'use strict';
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const zlib = require('zlib');
const assert = require('assert');
const core = require('../shared/core.js');

const eq = (a, b, msg) => assert.deepStrictEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)), msg);
const blobBytes = (w, h, rgba) => { const r = core.blankRaster(w, h); for (let i = 0; i < w * h; i++) r.data.set(rgba, i * 4); return core.blobPack(w, h, zlib.deflateSync(Buffer.from(r.data.buffer))); };
const F = e => core.formatEntry(e);
let n = 0;
const ok = msg => { n++; console.log('ok ' + msg); };

/* ---------- core.stateLines ---------- */
{
  const src = k => 'n' + String(k).padStart(16, '0');
  const replay = (a, es) => core.validateEntries(a, es.map(e => core.parseEntry(F(e))), { recipes: new Map() });
  const a = core.emptyState(200, 100);
  a.segs = { a: { src: src(1), x: 0, y: 0, w: 10, h: 10 }, b: { src: src(2), x: 5, y: 5, w: 4, h: 4 }, c: { src: src(3), x: 1, y: 1, w: 2, h: 2 } };
  a.order = ['a', 'b', 'c'];
  const b = core.cloneState(a);
  delete b.segs.a; b.segs.b.x = 7; b.segs.c = { src: 'd' + '9'.repeat(16), x: 1, y: 1, w: 3, h: 3 }; b.segs.n = { src: src(4), x: 2, y: 2, w: 5, h: 5 };
  b.order = ['c', 'n', 'b']; b.size = { w: 240, h: 90 };
  const L = core.stateLines(a, b);
  assert.strictEqual(core.stateDiff(replay(a, L), b), null, 'the entries lead to the other state');
  eq(L.map(e => e.op), ['NEW', 'CSZ', 'DEL', 'DEL', 'DEL', 'NEW', 'NEW', 'POS', 'ORD', 'ORD', 'ORD']);
  assert.ok(L[0].params[4].startsWith('b64:') && L[0].seg === L[1].seg && L[1].seg === L[2].seg, 'the canvas size on a temporary 1x1 segment');
  eq(core.stateLines(a, core.cloneState(a)), [], 'the same state: no entries');
  // back again, and random states both ways
  assert.strictEqual(core.stateDiff(replay(b, core.stateLines(b, a)), a), null, 'and back');
  let seed = 7; const rnd = k => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % k; };
  const randomState = () => {
    const s = core.emptyState(100 + rnd(3) * 10, 100), ids = ['p', 'q', 'r', 's', 't', 'u'].filter(() => rnd(3));
    for (const id of ids) s.segs[id] = { src: src(1 + rnd(4)), x: rnd(20), y: rnd(20), w: 1 + rnd(3), h: 1 + rnd(3) };
    s.order = ids.slice().sort(() => rnd(3) - 1);
    return s;
  };
  for (let k = 0; k < 300; k++) { const x = randomState(), y = randomState(); assert.strictEqual(core.stateDiff(replay(x, core.stateLines(x, y)), y), null, 'random #' + k); }
  ok('stateLines: deletes, new segments, raster changes (DEL + NEW), moves, z-order and the canvas size as entries');
}

/* ---------- the pad: commits are entries, PAT is only read ---------- */
{
  const src = k => 'n' + String(k).padStart(16, '0'), E = (seg, op, params) => core.makeEntry(seg, op, params);
  const base = core.emptyState(100, 100);
  base.segs.a = { src: src(1), x: 0, y: 0, w: 5, h: 5 }; base.order = ['a'];
  const virtual = new Set(['v1']), isV = id => virtual.has(id);
  const R = new core.Revisions(base, null, 1);
  const apply = es => R.push(core.validateEntries(R.work, es, { recipes: new Map() }), es);
  apply([E('s1', 'NEW', [10, 10, 4, 4, 'src:' + src(2)])]);
  apply([E('v1', 'NEW', [20, 20, 3, 3, 'src:' + src(3)])]);
  apply([E('a', 'MRG', ['s1'])]);
  apply([E('v1', 'POS', [30, 30])]);
  apply([E('a', 'POS', [1, 1])]); R.undoStep(); // undone: not sent
  const strip = st => { const o = core.cloneState(st); for (const id of virtual) delete o.segs[id]; o.order = o.order.filter(id => o.segs[id]); return o; };
  const ch = R.chain();
  let c = core.commitEntries(R.base, [].concat(...ch.map(r => r.entries)), strip(R.work), isV);
  assert.ok(c.replayed, 'the revisions replay');
  eq(c.entries.map(e => e.seg + ' ' + e.op), ['s1 NEW', 'a MRG'], 'the revisions\' entries, without the virtual segments\' and the undone one');
  // entries that do not make the state (here a NEW missing): the state diff is written as entries instead
  virtual.delete('v1');
  c = core.commitEntries(R.base, [].concat(...ch.map(r => r.entries)).filter(e => !(e.seg === 'v1' && e.op === 'NEW')), strip(R.work), isV);
  assert.ok(!c.replayed, 'entries that do not lead to the state are not sent');
  assert.strictEqual(core.stateDiff(core.validateEntries(R.base, c.entries, { recipes: new Map() }), strip(R.work)), null, 'the state diff as entries instead');
  assert.ok(c.entries.some(e => e.seg === 'v1' && e.op === 'NEW'), 'the segment made common is created');
  // no revisions to replay (undone past the last commit, a whole state set at once)
  c = core.commitEntries(R.base, null, strip(R.work), isV);
  assert.ok(!c.replayed && core.stateDiff(core.validateEntries(R.base, c.entries, { recipes: new Map() }), strip(R.work)) === null);
  const app = fs.readFileSync(path.join(__dirname, '..', 'client', 'app.js'), 'utf8');
  assert.ok(!/'PAT'/.test(app), 'the pad writes no PAT entry');
  assert.ok(/core\.commitEntries\(/.test(app), 'the commit sends entries');
  ok('the pad commits history log entries (the revisions\', or the state diff written as entries), not a PAT');
}

/* ---------- the server: entries in parts with their sources ---------- */
const PORT = 23000 + Math.floor(Math.random() * 1000), BASE = `http://127.0.0.1:${PORT}`;
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'sboard-oplines-'));
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function api(method, url, body) {
  const r = await fetch(BASE + url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const ct = r.headers.get('content-type') || '';
  return { status: r.status, data: ct.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()) };
}
async function commitLines(version, keep, lines, sources) {
  const ap = (await api('POST', '/api/canvases/o/approval', { version })).data.approval, parts = [];
  for (let k = 0; k < lines.length; k += 24) parts.push(lines.slice(k, k + 24));
  for (let k = 0; k < parts.length - 1; k++) {
    const r = await api('POST', '/api/canvases/o/commit/part', { approval: ap, part: k, entries: parts[k] });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
  }
  return api('POST', '/api/canvases/o/commit', Object.assign({ version, keep, entries: parts[parts.length - 1], approval: ap, staged: parts.length - 1 }, sources ? { sources } : {}));
}
(async () => {
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: Object.assign({}, process.env, { PORT, SB_DATA: DATA, SB_REQUIRE_ROOT_PW: '0', SB_APPLY_MS: '0' }), stdio: ['ignore', 'ignore', 'inherit'] });
  for (let k = 0; k < 60; k++) { try { if ((await fetch(BASE + '/api/info')).ok) break; } catch (e) { /* starting */ } await sleep(150); }
  try {
    await api('POST', '/api/canvases', { id: 'o', width: 200, height: 100 });
    // 30 new segments, each with its raster inline: 30 lines in two parts, one commit
    const lines = [];
    for (let i = 0; i < 30; i++) lines.push(F(core.makeEntry('s' + i, 'NEW', [i * 5, 0, 4, 4, 'b64:' + core.b64encode(blobBytes(4, 4, [i * 8, 0, 0, 255]))])));
    let r = await commitLines(0, 0, lines);
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    eq([r.data.version, r.data.history.length, r.data.commits], [1, 30, [[0, 30]]], 'one commit of 30 entries');
    assert.ok(r.data.history.every(l => core.parseEntry(l).op === 'NEW' && l.includes('src:')), 'stored as entries, the rasters as sources');
    ok('server: a commit of entries in parts is one commit');

    // a segment that only the pad had (a virtual segment made common): its derived raster comes as a recipe, its
    // input raster as a blob
    const m = new core.CanvasModel(r.data), raw = blobBytes(3, 3, [0, 200, 0, 255]), rid = core.sourceIdForBlob(raw);
    const rec = { op: 'MRG', w: 7, h: 4, layers: [{ src: m.current().segs.s0.src, dx: 0, dy: 0 }, { src: rid, dx: 4, dy: 1 }] }, did = core.recipeId(rec);
    const line = F(core.makeEntry('v1', 'NEW', [50, 50, 7, 4, 'src:' + did]));
    r = await commitLines(1, 30, [line]);
    assert.strictEqual(r.status, 400, 'a source the server does not have is refused');
    r = await commitLines(1, 30, [line], { recipes: { [did]: rec }, blobs: { [rid]: core.b64encode(raw) } });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    assert.strictEqual((await api('GET', `/api/canvases/o/src/${did}`)).status, 200, 'the derived raster is a source');
    assert.strictEqual((await api('GET', `/api/canvases/o/src/${rid}`)).status, 200, 'and its input');
    eq(new core.CanvasModel(r.data).current().segs.v1, { src: did, x: 50, y: 50, w: 7, h: 4 });
    // a recipe or a raster that does not match its id is refused
    const bad = Object.assign({}, rec, { w: 8 });
    r = await commitLines(2, 31, [F(core.makeEntry('v2', 'NEW', [0, 50, 8, 4, 'src:' + did]))], { recipes: { [did]: bad } });
    assert.strictEqual(r.status, 400, 'a recipe under another id');
    r = await commitLines(2, 31, [F(core.makeEntry('v2', 'NEW', [0, 50, 3, 3, 'src:' + rid]))], { blobs: { [rid]: core.b64encode(blobBytes(3, 3, [1, 2, 3, 255])) } });
    assert.strictEqual(r.status, 400, 'a raster under another id');
    ok('server: commit sources: rasters and derived rasters by recipe, checked against their ids');

    // the canvas size as entries (a temporary 1x1 segment) needs sys/canvas like a resize
    const st = new core.CanvasModel((await api('GET', '/api/canvases/o')).data).current(), to = core.cloneState(st); to.size = { w: 300, h: 100 };
    r = await commitLines(2, 31, core.stateLines(st, to).map(F));
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    eq(new core.CanvasModel(r.data).current().size, { w: 300, h: 100 });
    ok('server: the canvas size written as entries');

    // spec step 3: the pad and the MCP server send a commit in one request (no 24-line parts); 100 lines go at once
    for (const f of ['client/app.js', 'mcp/server.js']) assert.ok(!/commit\/part|COMMIT_BATCH|staged:/.test(fs.readFileSync(path.join(__dirname, '..', f), 'utf8')), f + ': one request');
    const one = blobBytes(1, 1, [1, 2, 3, 255]), oid = core.sourceIdForBlob(one), cm = new core.CanvasModel(r.data);
    const many = []; for (let i = 0; i < 100; i++) many.push(F(core.makeEntry('m' + i, 'NEW', [i, 0, 1, 1, 'src:' + oid])));
    const ap = (await api('POST', '/api/canvases/o/approval', { version: cm.version })).data.approval;
    r = await api('POST', '/api/canvases/o/commit', { version: cm.version, keep: cm.cursor, entries: many, approval: ap, sources: { blobs: { [oid]: core.b64encode(one) } } });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data).slice(0, 300));
    assert.strictEqual(new core.CanvasModel(r.data).length - cm.length, 100, 'all 100 lines in the history');
    ok('one request: 100 entry lines in one commit');
    console.log(`oplines: ${n} tests passed`);
  } finally { srv.kill(); await sleep(300); fs.rmSync(DATA, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exit(1); });
