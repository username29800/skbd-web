// Virtual segments (shared/virtual.js + core.Revisions' floor): segments that work like any other on the pad but are
// never committed (annotations). Same source buffer, told apart by the virtual segment index; no operation mixes the two
// kinds; new segments are virtual while a virtual one is selected; never merged into the default segment; can be made
// common. Their changes stay at the bottom of the diff stack (the floor) after a commit and are rebased at every commit.
// node test/virtual.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const core = require('../shared/core.js');
const VS = require('../shared/virtual.js');

let n = 0;
const t = (name, fn) => { fn(); n++; console.log('ok ' + name); };
const seg = (x, src) => ({ src: src || 'n' + x, x, y: 0, w: 10, h: 10 });
const state = (ids, size) => { const s = core.emptyState(size || 100, size || 100); for (const id of ids) { s.segs[id] = seg(ids.indexOf(id), 'n' + id); s.order.push(id); } return s; };
const E = (s, op, p) => core.makeEntry(s, op, p || []);

t('strip and carry', () => {
  const V = new Set(['v1', 'gone']), w = state(['a', 'v1', 'b']);
  const s = VS.strip(w, V);
  assert.deepStrictEqual(s.order, ['a', 'b']); assert.ok(!s.segs.v1 && s.size.w === 100);
  const c = VS.carry(state(['a', 'b', 'c']), w, V);
  assert.deepStrictEqual(c.order, ['a', 'b', 'c', 'v1'], 'virtual segments back on top'); assert.deepStrictEqual(c.segs.v1, w.segs.v1);
  assert.deepStrictEqual(VS.carry(w, w, V).order, w.order, 'already there: unchanged');
});

t('an entry may not mix the kinds; new segments join the kind they come from', () => {
  const V = new Set(['v1']), st = state(['default', 'a', 'v1']);
  assert.deepStrictEqual(VS.check(st, [E('a', 'MRG', ['v1'])], V, false), { ok: false, id: 'a' }, 'merge across kinds');
  assert.strictEqual(VS.check(st, [E('v1', 'ORD', ['below', 'a'])], V, true).ok, false, 'z-order across kinds');
  assert.deepStrictEqual(VS.check(st, [E('d', 'DUP', ['v1', 1, 1])], V, false), { ok: true, added: ['d'] }, 'a copy of a virtual segment is virtual');
  assert.deepStrictEqual(VS.check(st, [E('d', 'DUP', ['a', 1, 1])], V, true), { ok: true, added: [] }, 'a copy of a common one is common');
  assert.deepStrictEqual(VS.check(st, [E('n', 'NEW', [0, 0, 1, 1, 'b64:x'])], V, true).added, ['n'], 'from nothing, a virtual one selected: virtual');
  assert.deepStrictEqual(VS.check(st, [E('n', 'NEW', [0, 0, 1, 1, 'b64:x'])], V, false).added, [], 'otherwise common');
  assert.deepStrictEqual(VS.check(state(['a']), [E('default', 'NEW', [0, 0, 1, 1, 'b64:x'])], V, true).added, [], 'the default segment is never virtual');
  // one entry at a time: an eraser stroke made common, then cut out of a virtual segment, is refused
  assert.strictEqual(VS.check(st, [E('e', 'NEW', [0, 0, 1, 1, 'b64:x']), E('v1', 'SUB', ['e'])], V, false).ok, false);
  assert.strictEqual(VS.check(st, [E('e', 'NEW', [0, 0, 1, 1, 'b64:x']), E('v1', 'SUB', ['e'])], V, true).ok, true);
  // a batch may hold entries of both kinds, each of one kind
  assert.strictEqual(VS.check(st, [E('a', 'DEL'), E('v1', 'DEL')], V, false).ok, true);
  // a replayed segment that the index already names stays virtual
  assert.deepStrictEqual(VS.check(state(['a']), [E('v1', 'NEW', [0, 0, 1, 1, 'b64:x'])], V, false).added, ['v1']);
});

t('pre-merge: no virtual segment goes into the default segment or a common one', () => {
  const V = new Set(['v1', 'v2', 'vt']);
  assert.deepStrictEqual(VS.sameKind([['default', ['s1', 'v1']], ['vt', ['v2', 's2']], ['c', ['v1']]], V), [['default', ['s1']], ['vt', ['v2']]]);
  assert.deepStrictEqual(VS.closure({ vt: ['v2', 'v3'], v3: ['v4'] }, 'vt').sort(), ['v2', 'v3', 'v4', 'vt']);
  assert.deepStrictEqual([...VS.normalize(['a', 3, null, 'b'])], ['a', 'b']); assert.strictEqual(VS.normalize(null).size, 0);
});

t('the floor: virtual changes stay at the bottom of the stack after a commit, rebased at every commit', () => {
  const V = new Set(), keep = id => V.has(id), add = (st, id, x) => { const s = core.cloneState(st); s.segs[id] = seg(x, 'n' + id); s.order.push(id); return s; };
  const R = new core.Revisions(state(['c1']), null, 1);
  V.add('v1'); R.push(add(R.work, 'v1', 5), [E('v1', 'NEW')]);        // a virtual segment
  R.push(add(R.work, 'c2', 6), [E('c2', 'NEW')]);                      // a common one
  const sum = core.stateDiff(R.base, VS.strip(R.work, V));
  assert.deepStrictEqual(Object.keys(sum.set), ['c2'], 'the commit has the common segment only'); assert.deepStrictEqual(sum.order, ['c1', 'c2']);
  R.committed(2, 1); R.rebaseFloor(keep);
  assert.deepStrictEqual(R.base.order, ['c1', 'c2'], 'the committed state: without the virtual segment');
  assert.deepStrictEqual(Object.keys(R.floor.set), ['v1'], 'the floor puts it back');
  assert.strictEqual(R.stRevPst.length, 1, 'the commit keeps its common revision only'); assert.strictEqual(R.index, 1);
  assert.ok(!R.stRevPst[0].fwd.order.includes('v1') && !('v1' in R.stRevPst[0].fwd.set));
  assert.strictEqual(core.stateDiff(R.base, VS.strip(R.work, V)), null, 'nothing pending');
  // undo goes through the commit's revision but not below the floor
  assert.ok(R.undoStep()); assert.deepStrictEqual(R.work.order, ['c1', 'v1']);
  assert.strictEqual(R.undoStep(), null, 'the floor is not undone');
  assert.ok(R.redoStep()); assert.deepStrictEqual(R.work.order.slice().sort(), ['c1', 'c2', 'v1']);
  // the work since: a virtual one moved, another made, a common one; discarding keeps the floor
  const moved = core.cloneState(R.work); moved.segs.v1 = Object.assign({}, moved.segs.v1, { x: 40 });
  R.push(moved, [E('v1', 'POS')]); V.add('v2'); R.push(add(R.work, 'v2', 7), [E('v2', 'NEW')]);
  assert.deepStrictEqual(Object.keys(R.summed().set).sort(), ['v1', 'v2'], 'summed from the floor');
  R.discard(); assert.strictEqual(R.work.segs.v1.x, 5, 'discard: back to the commit with its floor'); assert.ok(!R.work.segs.v2);
  R.push(moved, [E('v1', 'POS')]); R.push(add(R.work, 'v2', 7), [E('v2', 'NEW')]); R.push(add(R.work, 'c3', 8), [E('c3', 'NEW')]);
  R.committed(3, 2); R.rebaseFloor(keep);
  assert.deepStrictEqual(Object.keys(R.floor.set).sort(), ['v1', 'v2'], 'rebased: the floor has both, v1 where it was moved');
  assert.strictEqual(R.floor.set.v1.x, 40);
  assert.strictEqual(R.stRevPst.length, 1, 'only the common revision is the commit\'s'); assert.deepStrictEqual(R.base.order, ['c1', 'c2', 'c3']);
  // a virtual segment made common: in the next commit, then out of the floor
  V.delete('v2');
  assert.deepStrictEqual(Object.keys(core.stateDiff(R.base, VS.strip(R.work, V)).set), ['v2']);
  R.committed(4, 3); R.rebaseFloor(keep);
  assert.deepStrictEqual(Object.keys(R.floor.set), ['v1']); assert.ok(R.base.segs.v2);
  // a fetch: the floor laid on the new committed state
  const F = new core.Revisions(state(['c1', 'c9']), null, 5); F.layFloor(VS.carry(F.base, R.work, V));
  assert.deepStrictEqual(F.work.order, ['c1', 'c9', 'v1']); assert.ok(F.floor && !F.pending() && F.length === 0);
  // no virtual segments: a commit stays as it was
  const P = new core.Revisions(state(['a']), null, 0); P.push(add(P.work, 'b', 1), []);
  P.committed(1, 0); P.rebaseFloor(() => false); assert.strictEqual(P.floor, null); assert.strictEqual(P.stRevPst.length, 1); assert.strictEqual(P.index, 1);
});

t('pad wiring', () => {
  const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  const app = read('client/app.js'), src = read('client/index.src.html');
  assert.ok(src.indexOf('../shared/virtual.js') > src.indexOf('../shared/core.js') && src.indexOf('../shared/virtual.js') < src.indexOf('<script src="app.js">'), 'virtual.js loads before app.js');
  assert.ok(/core\.stateDiff\(R\.base, VS\.strip\(R\.work, S\.virtual\)\)/.test(app) && /sum = commitSum\(\); \/\/ virtual segments are not committed/.test(app), 'the commit sends the work without them');
  assert.ok(/S\.revs\.committed\([^;]*\); rebaseVirtual\(\);/.test(app) && /S\.revs\.rebaseFloor\(isV\)/.test(app), 'rebased to the floor at every commit');
  assert.ok(/VS\.check\(R\.work, entries, S\.virtual,/.test(app) && /S\.virtual\.add\(id\)/.test(app), 'applyLocal keeps the kinds apart and indexes new virtual segments');
  assert.ok(/id && !isV\(id\) && virtualSel\(\)/.test(app), 'a virtual segment selected: no common one can be selected');
  assert.ok(/VS\.sameKind\(PM\.plan\(pmLive\(\)\), S\.virtual\)/.test(app), 'never auto-merged into the default segment');
  assert.ok(/function makeCommon\(\)/.test(app) && /toolItem\(\('◌\\n' \+ _t\('virtual'\)\), 'vcreate'\)/.test(app), 'menu: virtual segment, make common');
  if (fs.existsSync(path.join(__dirname, '..', 'public', 'index.html'))) assert.ok(read('public/index.html').includes('/* ../shared/virtual.js */'), 'the built pad has the module (run npm run build)');
});
console.log(`virtual: ok (${n})`);
