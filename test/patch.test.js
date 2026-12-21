// The pad's local revisions: state diffs (core PAT, still read for older clients and history), the diff stack without branches (core.Revisions),
// the sum of the diffs since the last commit sent as ONE change in parts of 24 items, joined again by the server.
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
const L = (seg, op, params) => core.formatEntry(core.makeEntry(seg, op, params));
let n = 0;
const ok = msg => { n++; console.log('ok ' + msg); };

/* ---------- state diffs ---------- */
{
  const a = core.emptyState(100, 80);
  a.segs.x = { src: 'n0000000000000001', x: 1, y: 2, w: 3, h: 4 }; a.segs.y = { src: 'n0000000000000002', x: 0, y: 0, w: 5, h: 5 }; a.order = ['x', 'y'];
  const b = core.cloneState(a);
  b.segs.x.x = 9; delete b.segs.y; b.segs.z = { src: 'n0000000000000003', x: 7, y: 7, w: 2, h: 2 }; b.order = ['z', 'x']; b.size = { w: 120, h: 80 };
  const d = core.stateDiff(a, b);
  eq(d, { set: { x: { src: 'n0000000000000001', x: 9, y: 2, w: 3, h: 4 }, z: { src: 'n0000000000000003', x: 7, y: 7, w: 2, h: 2 } }, del: ['y'], order: ['z', 'x'], size: { w: 120, h: 80 } });
  eq(core.applyPatch(core.cloneState(a), d), b, 'a diff applied gives the other state');
  eq(core.applyPatch(core.cloneState(b), core.stateDiff(b, a)), a, 'and back');
  assert.strictEqual(core.stateDiff(a, core.cloneState(a)), null, 'no change: no diff');
  eq(core.decodePatch(core.encodePatch(d)), d, 'encoded for the PAT entry and back');
  assert.ok(!core.encodePatch(d).includes(','), 'no comma in the entry parameter');
  assert.throws(() => core.applyPatch(core.cloneState(a), { set: {}, del: ['nope'] }), /segment not found/);
  assert.throws(() => core.applyPatch(core.cloneState(a), { set: {}, del: [], order: ['x'] }), /every segment/);
  // loose: onto a state that moved on (another pad added "w", removed "y")
  const moved = core.cloneState(a); moved.segs.w = { src: 'n0000000000000004', x: 0, y: 0, w: 1, h: 1 }; moved.order = ['x', 'y', 'w']; delete moved.segs.y; moved.order = ['x', 'w'];
  const L2 = core.applyPatch(moved, d, true);
  eq([Object.keys(L2.segs).sort(), L2.order], [['w', 'x', 'z'], ['z', 'x', 'w']], 'loose: a missing delete is skipped, unnamed segments stay on top');
  ok('state diffs: both ways, encoded, strict and loose');
}

/* ---------- parts of 24 items ---------- */
{
  const pt = { set: {}, del: [] };
  for (let i = 0; i < 50; i++) pt.set['s' + i] = { src: 'n000000000000000' + (i % 10), x: i, y: 0, w: 1, h: 1 };
  pt.del = ['a', 'b', 'c']; pt.order = ['q']; pt.size = { w: 64, h: 64 }; // 55 items
  const parts = core.splitPatch(pt, 24);
  eq(parts.map(p => p.part), [[0, 3], [1, 3], [2, 3]], '55 items: 24 + 24 + 7');
  const es = parts.map(q => core.makeEntry('patch', 'PAT', [core.encodePatch(q)]));
  const joined = core.joinPatches([core.makeEntry('t', 'POS', [1, 1])].concat(es));
  assert.strictEqual(joined.length, 2, 'the parts are one entry again');
  eq(core.decodePatch(joined[1].params[0]), pt, 'the same patch');
  assert.throws(() => core.joinPatches(es.slice(0, 2)), /part 3 of 3/);
  assert.throws(() => core.joinPatches([es[1], es[0], es[2]]), /part 1 of 3/);
  assert.throws(() => core.applyEntry(core.emptyState(64, 64), core.parseEntry(core.formatEntry(es[0])), { recipes: new Map() }), /not joined/);
  eq(core.splitPatch({ set: {}, del: ['x'] }).map(p => p.part), [undefined], 'one part: no mark');
  ok('a patch in parts of 24 items, joined again');
}

/* ---------- derived rasters: recipes checked by their id ---------- */
{
  const m = new core.CanvasModel({ id: 't', width: 64, height: 64, history: [L('a', 'NEW', [0, 0, 4, 4, 'src:n0000000000000001']), L('b', 'NEW', [2, 2, 4, 4, 'src:n0000000000000002']), L('a', 'MRG', ['b']), L('a', 'RSZ', [3, 3])] });
  const st = m.current(), d = st.segs.a.src, r = m.recipes.get(d);
  assert.strictEqual(core.recipeId(r), d, 'the id is the hash of the recipe');
  for (const [id, rc] of m.recipes) assert.strictEqual(core.recipeId(rc), id, rc.op);
  // a PAT that uses the derived raster carries its recipes; a wrong id or an unknown input is refused
  const pt = { set: { c: { src: d, x: 9, y: 9, w: 3, h: 3 } }, del: [], recipes: {} };
  pt.recipes[d] = r; pt.recipes[r.src] = m.recipes.get(r.src);
  const known = id => /^n/.test(id);
  const S0 = core.emptyState(64, 64), ctx = { recipes: new Map(), hasSource: known };
  core.applyEntry(S0, core.makeEntry('patch', 'PAT', [core.encodePatch(pt)]), ctx);
  assert.ok(S0.segs.c && ctx.recipes.has(d), 'applied, the recipes registered');
  const bad = JSON.parse(JSON.stringify(pt)); bad.recipes[d].w = 4;
  assert.throws(() => core.applyEntry(core.emptyState(64, 64), core.makeEntry('patch', 'PAT', [core.encodePatch(bad)]), { recipes: new Map(), hasSource: known }), /does not match its id/);
  assert.throws(() => core.applyEntry(core.emptyState(64, 64), core.makeEntry('patch', 'PAT', [core.encodePatch({ set: pt.set, del: [] })]), { recipes: new Map(), hasSource: known }), /unknown source/);
  // rasters inline on the wire, stored as sources
  const bytes = blobBytes(2, 2, [1, 2, 3, 255]), nid = core.sourceIdForBlob(bytes), got = new Map();
  const e = core.makeEntry('patch', 'PAT', [core.encodePatch({ set: { q: { src: nid, x: 0, y: 0, w: 2, h: 2 } }, del: [], blobs: { [nid]: bytes } })]);
  core.applyEntry(core.emptyState(64, 64), e, { recipes: new Map(), hasSource: known, onBlob: (id, b) => got.set(id, b) });
  assert.ok(got.has(nid) && !core.decodePatch(e.params[0]).blobs, 'the raster went to onBlob and left the entry');
  assert.throws(() => core.applyEntry(core.emptyState(64, 64), core.makeEntry('patch', 'PAT', [core.encodePatch({ set: { q: { src: nid, x: 0, y: 0, w: 3, h: 2 } }, del: [], blobs: { [nid]: bytes } })]), { recipes: new Map() }), /size mismatch/);
  assert.ok(/^patch: set c/.test(core.describeEntry(core.makeEntry('patch', 'PAT', [core.encodePatch(pt)]))));
  ok('derived rasters: recipes checked against their ids, rasters inline then stored');
}

/* ---------- the diff stack: stRevPst + stRevCur under one index ---------- */
{
  const s0 = core.emptyState(64, 64), at = (st, id, x) => { const t = core.cloneState(st); t.segs[id] = { src: 'n000000000000000' + (x % 10), x, y: 0, w: 1, h: 1 }; if (t.order.indexOf(id) < 0) t.order.push(id); return t; };
  const R = new core.Revisions(s0);
  const s1 = at(s0, 'a', 1), s2 = at(s1, 'b', 2), s3 = at(s2, 'a', 3);
  // fetched (a new Revisions): no revisions of the last commit, the current changes only
  R.push(s1, ['e1']); R.push(s2, ['e2']); R.push(s3, ['e3']);
  assert.strictEqual(R.push(core.cloneState(s3)), null, 'no change: no revision');
  eq([R.stRevPst.length, R.stRevCur.length, R.index], [0, 3, 3], 'fetched: stRevPst empty, the changes in stRevCur');
  eq(R.work, s3); eq(R.summed(), core.stateDiff(s0, s3), 'the sum of the diffs since the commit');
  R.undoStep(); eq(R.work, s2, 'undo'); R.undoStep(); eq(R.work, s1); R.redoStep(); eq(R.work, s2, 'redo');
  eq(R.summed(), core.stateDiff(s0, s2), 'summed oldest first, undo and redo included');
  eq(R.since.length, 2, 'an undo followed by its redo cancels out on the path');
  eq(R.chain().map(r => r.entries[0]), ['e1', 'e2'], 'the revisions ahead of the commit');
  R.undoStep(); R.undoStep(); assert.ok(!R.undoStep() && R.commitOnly(), 'before the current changes of a fetched canvas: by commit only');
  eq(R.work, s0);
  R.redoStep(); R.redoStep();
  // a commit: its revisions become stRevPst, stRevCur starts empty
  R.committed(); assert.ok(!R.pending() && R.summed() === null, 'committed: nothing pending');
  eq([R.stRevPst.map(r => r.entries[0]), R.stRevCur.length, R.index, R.mark], [['e1', 'e2'], 0, 2, 2], 'stRevPst = the commit\'s revisions');
  R.undoStep(); eq(R.work, s1, 'a revision of the last commit can still be undone'); eq(R.summed(), core.stateDiff(s2, s1), 'and that is the next change to send');
  assert.strictEqual(R.chain(), null, 'behind the commit: no chain');
  R.redoStep(); eq([R.work, R.pending()], [s2, false], 'redone back to the commit: nothing pending');
  // consecutive commits: revision by revision only through the current changes and the one commit before them
  R.push(s3, ['e3']); R.committed();
  eq([R.stRevPst.map(r => r.entries[0]), R.index], [['e3'], 1], 'the older commit\'s revisions are gone');
  const s4 = at(s3, 'c', 4); R.push(s4, ['e4']);
  eq([R.index, R.length], [2, 2], 'one index over both stacks');
  R.undoStep(); R.undoStep(); eq(R.work, s2, 'back through stRevCur, then stRevPst'); assert.ok(!R.undoStep(), 'and no further');
  eq(R.summed(), core.stateDiff(s3, s2));
  // a change inside the last commit cuts it off (no branches)
  const s5 = at(s2, 'd', 5); R.push(s5, ['e5']);
  assert.ok(!R.canRedo(), 'a new change empties the redo side (no branches)');
  assert.strictEqual(R.mark, null, 'the committed point is cut off');
  eq(R.summed(), core.stateDiff(s3, s5));
  R.discard(); eq([R.work, R.pending(), R.length], [s3, false, 0], 'discard: back to the committed state');
  const R2 = new core.Revisions(s0); R2.push(s1); R2.committed(); R2.push(s2); R2.discard();
  eq([R2.work, R2.stRevPst.length, R2.stRevCur.length, R2.index], [s1, 1, 0, 1], 'discard keeps the last commit\'s revisions');
  R2.undoStep(); eq(R2.work, s0);
  ok('revisions: stRevPst and stRevCur under one index, undo only through the current changes and the last commit');
}

/* ---------- before the stacks: a commit at a time ---------- */
{
  // commit spans from the server -> the position one commit back
  const C = [[0, 1], [1, 4], [4, 5]];
  eq([5, 4, 3, 1, 0].map(p => core.commitBefore(C, p)), [4, 1, 1, 0, null], 'the start of the commit that ends at or spans the position');
  eq(core.commitBefore([[2, 4]], 6), 4, 'between commits: the last one\'s end'); eq(core.commitBefore([[2, 4]], 2), 0, 'before the first kept one: the start');
  eq([core.commitBefore(null, 3), core.commitBefore(null, 0)], [2, null], 'no recorded commits: one history entry at a time');
  // a fetched canvas at position 5: the current change, then by commit (each commit summed), and redo back up
  const s0 = core.emptyState(64, 64), at = (st, id, x) => { const t = core.cloneState(st); t.segs[id] = { src: 'n000000000000000' + (x % 10), x, y: 0, w: 1, h: 1 }; if (t.order.indexOf(id) < 0) t.order.push(id); return t; };
  const t1 = at(s0, 'a', 1), t4 = at(at(t1, 'b', 2), 'c', 3), t5 = at(t4, 'd', 4), timeline = { 0: s0, 1: t1, 4: t4, 5: t5 };
  const R = new core.Revisions(t5, null, 5), w = at(t5, 'e', 5);
  R.push(w, ['e1']);
  R.undoStep(); eq(R.work, t5);
  assert.ok(R.commitOnly() && !R.undoStep(), 'no revision of the fetched commit');
  const back = () => { const f = core.commitBefore(C, R.bottom); return R.undoCommit(f, R.bottom, timeline[f]); };
  assert.ok(back()); eq([R.work, R.bottom, R.index], [t4, 4, 0], 'one commit back: its changes summed, at once');
  assert.ok(back()); eq([R.work, R.bottom], [t1, 1], 'the next commit: three history entries, one step');
  eq(R.summed(), core.stateDiff(t5, t1), 'that is the next change to send');
  R.redoStep(); eq(R.work, t4, 'a commit undone can be redone'); R.redoStep(); R.redoStep(); eq(R.work, w);
  R.undoStep(); R.undoStep(); R.undoStep(); eq(R.work, t1);
  R.push(at(t1, 'f', 6), ['e2']); assert.ok(!R.canRedo() && R.mark === null, 'a change below the commit cuts it off');
  R.discard(); eq([R.work, R.bottom, R.length], [t5, 5, 0], 'discard: the committed state, the bottom with it');
  // this pad's commit: bottom = the start of the commit just made; its revisions undo first, then earlier commits
  const R2 = new core.Revisions(t4, null, 4); R2.push(t5, ['e3']); R2.committed(5, 4);
  R2.undoStep(); eq([R2.work, R2.bottom], [t4, 4]);
  const f = core.commitBefore(C, R2.bottom); R2.undoCommit(f, R2.bottom, timeline[f]); eq(R2.work, t1);
  ok('undo before the stacks: a commit at a time (summed), from the server\'s commit spans');
}

/* ---------- the server: a PAT in parts is one commit ---------- */
const PORT = 22000 + Math.floor(Math.random() * 1000), BASE = `http://127.0.0.1:${PORT}`;
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'sboard-patch-'));
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function api(method, url, body, inst) {
  const h = { 'Content-Type': 'application/json' }; if (inst) h['X-SB-Instance'] = inst;
  const r = await fetch(BASE + url, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  const ct = r.headers.get('content-type') || '';
  return { status: r.status, data: ct.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()) };
}
async function server() {
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: Object.assign({}, process.env, { PORT, SB_DATA: DATA, SB_REQUIRE_ROOT_PW: '0', SB_APPLY_MS: '0' }), stdio: ['ignore', 'ignore', 'inherit'] });
  for (let k = 0; k < 60; k++) { try { if ((await fetch(BASE + '/api/info')).ok) break; } catch (e) { /* starting */ } await sleep(150); }
  try {
    await api('POST', '/api/canvases', { id: 'p', width: 200, height: 100 });
    const commitParts = async (version, keep, pt, inst) => {
      const lines = core.splitPatch(pt, 24).map(q => L('patch', 'PAT', [core.encodePatch(q)]));
      const ap = (await api('POST', '/api/canvases/p/approval', { version }, inst)).data.approval;
      for (let k = 0; k < lines.length - 1; k++) {
        const r = await api('POST', '/api/canvases/p/commit/part', { approval: ap, part: k, entries: [lines[k]] }, inst);
        assert.strictEqual(r.status, 200, JSON.stringify(r.data));
      }
      return api('POST', '/api/canvases/p/commit', { version, keep, entries: [lines[lines.length - 1]], approval: ap, staged: lines.length - 1 }, inst);
    };
    // 30 new segments with their rasters: 60 items, three parts, ONE commit, one history entry
    const pt = { set: {}, del: [], blobs: {} };
    for (let i = 0; i < 30; i++) {
      const b = blobBytes(4, 4, [i * 8, 0, 0, 255]), id = core.sourceIdForBlob(b);
      pt.blobs[id] = b; pt.set['s' + i] = { src: id, x: i * 5, y: 0, w: 4, h: 4 };
    }
    pt.order = Object.keys(pt.set);
    let r = await commitParts(0, 0, pt);
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    eq([r.data.version, r.data.history.length, r.data.cursor], [1, 1, 1], 'one version, one history entry');
    eq(r.data.commits, [[0, 1]], 'the commit\'s span is recorded');
    const stored = core.parseEntry(r.data.history[0]);
    assert.strictEqual(stored.op, 'PAT');
    const sp = core.decodePatch(stored.params[0]);
    assert.ok(!sp.blobs && !sp.part && Object.keys(sp.set).length === 30, 'stored joined, without the rasters');
    assert.strictEqual((await api('GET', `/api/canvases/p/src/${pt.set.s3.src}`)).status, 200, 'the rasters are sources');
    let st = new core.CanvasModel(r.data).current();
    eq(st.order, pt.order);
    // a merge made on the pad: the derived raster comes as a recipe; moving and removing in the same change
    const m = new core.CanvasModel(r.data); const next = core.validateEntries(m.current(), [core.makeEntry('s0', 'MRG', ['s1', 's2']), core.makeEntry('s5', 'POS', [50, 50]), core.makeEntry('s9', 'DEL', [])], { recipes: m.recipes });
    const d2 = core.stateDiff(m.current(), next), did = next.segs.s0.src;
    d2.recipes = { [did]: m.recipes.get(did) };
    r = await commitParts(1, 1, d2);
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    st = new core.CanvasModel(r.data).current();
    eq([st.segs.s0.src, st.segs.s5.x, !!st.segs.s9, !!st.segs.s1, r.data.history.length], [did, 50, false, false, 2]);
    eq(r.data.commits, [[0, 1], [1, 2]]);
    assert.strictEqual((await api('GET', `/api/canvases/p/src/${did}`)).status, 200, 'the server makes the derived raster from the recipe');
    assert.strictEqual((await api('GET', '/api/canvases/p/render.png')).status, 200);
    // after a restart the history replays: the recipe is known again
    // refused: a recipe that does not match, an unknown source, missing parts; the approval is used up
    const bad = { set: { zz: { src: 'd0123456789abcdef', x: 0, y: 0, w: 4, h: 4 } }, del: [] };
    r = await commitParts(2, 2, bad);
    assert.strictEqual(r.status, 400, 'an unknown derived raster is refused'); assert.ok(/unknown source/.test(r.data.error));
    const ap = (await api('POST', '/api/canvases/p/approval', { version: 2 })).data.approval;
    const parts = core.splitPatch(pt, 24).map(q => L('patch', 'PAT', [core.encodePatch(q)]));
    r = await api('POST', '/api/canvases/p/commit', { version: 2, keep: 2, entries: parts.slice(0, 2), approval: ap });
    assert.strictEqual(r.status, 400); assert.ok(/part 3 of 3/.test(r.data.error), r.data.error);
    // capabilities: an instance with sync/write only may move (POS-like) but not add or remove segments
    const inst = (await api('POST', '/api/instances', {})).data.code;
    assert.strictEqual((await api('POST', `/api/instances/${inst}/caps`, { caps: ['sync/read', 'sync/write'] })).status, 200);
    const caps = (await api('GET', '/api/whoami', null, inst)).data.caps;
    assert.ok(caps.indexOf('sys/segment') < 0, JSON.stringify(caps));
    {
      r = await commitParts(2, 2, { set: { s5: Object.assign({}, st.segs.s5, { x: 60 }) }, del: [] }, inst);
      assert.strictEqual(r.status, 200, 'a move needs sync/write only: ' + JSON.stringify(r.data));
      r = await commitParts(3, 3, { set: {}, del: ['s5'] }, inst);
      assert.strictEqual(r.status, 403, 'a delete needs sys/segment');
      ok('server: PAT capabilities (move: sync/write; delete: sys/segment)');
    }
    {
      // a commit of several history entries is one span; a commit from an earlier position cuts the later spans
      const ln = core.formatEntry, cur = (await api('GET', '/api/canvases/p')).data, v = cur.version, n0 = cur.history.length;
      eq(cur.commits, Array.from({ length: n0 }, (_, i) => [i, i + 1]), 'one span per commit');
      let r3 = await api('POST', '/api/canvases/p/approval', { version: v });
      r3 = await api('POST', '/api/canvases/p/commit', { version: v, keep: n0, approval: r3.data.approval, entries: [ln(core.makeEntry('s6', 'POS', [70, 0])), ln(core.makeEntry('s7', 'POS', [80, 0]))] });
      assert.strictEqual(r3.status, 200, JSON.stringify(r3.data)); eq(r3.data.commits.slice(-1), [[n0, n0 + 2]], 'two entries, one commit');
      r3 = await api('POST', '/api/canvases/p/approval', { version: v + 1 });
      r3 = await api('POST', '/api/canvases/p/commit', { version: v + 1, keep: 1, approval: r3.data.approval, entries: [ln(core.makeEntry('s8', 'POS', [90, 0]))] });
      assert.strictEqual(r3.status, 200, JSON.stringify(r3.data)); eq(r3.data.commits, [[0, 1], [1, 2]], 'from position 1: the later commits are cut');
      // the temp buffer: the current state as snapshot metadata (segments' image, position, size), the last operation, the status
      const temp = JSON.parse(fs.readFileSync(path.join(DATA, 'canvases', 'p', 'temp.json'), 'utf8'));
      eq([temp.cursor, temp.last.op, temp.last.seg, temp.last.params], [2, 'POS', 's8', ['90', '0']], 'the last operation');
      eq(Object.keys(temp.state.segs.s8).sort(), ['h', 'src', 'w', 'x', 'y']); assert.ok([0, 1].includes(temp.status), 'a status code');
      ok('server: every commit\'s timeline span is recorded (commits), cut with the timeline');
    }
    ok('server: a PAT sent in parts of 24 is one commit; recipes and rasters land; bad ones refused');
  } finally { srv.kill(); fs.rmSync(DATA, { recursive: true, force: true }); }
}
server().then(() => console.log(`patch: ${n} tests passed`)).catch(e => { console.error(e); process.exit(1); });
