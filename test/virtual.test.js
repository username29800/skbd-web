// Virtual segments (shared/virtual.js): segments that work like any other on the pad but are never committed
// (annotations). They are a local layer of their own (Layer: an overlay snapshot and a local log with its own undo),
// shown over the canvas; no operation mixes the two kinds; new segments are virtual while a virtual one is selected;
// never merged into the default segment; can be made common. The log folds into the overlay snapshot when the canvas's
// history is compacted (or the log is full).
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

t('overlay: the layer on top of the canvas', () => {
  const main = state(['a', 'b']), layer = { segs: { v1: seg(5, 'nv') }, order: ['v1'] };
  const o = VS.overlay(main, layer);
  assert.deepStrictEqual(o.order, ['a', 'b', 'v1']); assert.deepStrictEqual(o.segs.v1, layer.segs.v1); assert.strictEqual(o.size.w, 100);
  assert.ok(!main.segs.v1, 'the canvas is left as it is'); assert.strictEqual(VS.overlay(main, { segs: {}, order: [] }), main, 'an empty layer: the canvas itself');
});

t('an entry may not mix the kinds; new segments join the kind they come from', () => {
  const V = new Set(['v1']), st = state(['default', 'a', 'v1']); // a Set stands in for the layer (has)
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

t('the layer: its own log, undo and redo, folded into its overlay snapshot', () => {
  const validate = (st, es) => core.validateEntries(st, es, { recipes: new Map() });
  const L = new VS.Layer(validate, null, 6), N = (id, x) => E(id, 'NEW', [x, 0, 4, 4, 'src:n' + '0'.repeat(15) + x]);
  assert.ok(L.empty && !L.has('v1'));
  const push = es => L.push(validate(L.state, es), es);
  push([N('v1', 1)]); push([E('v1', 'POS', [9, 9])]); push([N('v2', 2)]);
  assert.ok(L.has('v1') && L.has('v2') && L.state.segs.v1.x === 9 && L.lines === 3);
  assert.ok(L.undo() && !L.has('v2')); assert.ok(L.undo() && L.state.segs.v1.x === 1, 'undo replays the log from the snapshot');
  assert.ok(L.redo() && L.state.segs.v1.x === 9);
  push([E('v1', 'POS', [3, 3])]); assert.ok(!L.canRedo() && L.steps.length === 3, 'a new step drops the undone ones');
  const rev = L.rev; L.fold();
  assert.ok(L.rev > rev && L.steps.length === 0 && L.snap.segs.v1.x === 3 && !L.canUndo(), 'folded: the state is the overlay snapshot');
  assert.strictEqual(L.undo(), null, 'nothing to undo below the snapshot');
  // the log is folded once it holds more than max entries
  for (let k = 0; k < 7; k++) push([E('v1', 'POS', [k, k])]);
  assert.ok(L.lines <= 6 && L.state.segs.v1.x === 6);
  // the temp buffer: out and back; a step that no longer applies ends the log
  push([N('v3', 3)]); L.undo();
  const j = JSON.parse(JSON.stringify(L.toJSON()));
  const M = new VS.Layer(validate).load({ snap: j.snap, steps: j.steps.map(es => es.map(e => core.parseEntry(core.formatEntry(e)))), cursor: j.cursor });
  assert.deepStrictEqual(M.state, L.state); assert.strictEqual(M.steps.length, L.steps.length); assert.ok(M.canRedo());
  const bad = new VS.Layer(validate).load({ snap: j.snap, steps: [[E('nope', 'POS', [1, 1])], [N('v4', 4)]], cursor: 2 });
  assert.strictEqual(bad.steps.length, 0, 'the log ends at a step that does not apply');
  // the canvas's revisions keep no virtual segments: a commit sends its own work
  const R = new core.Revisions(state(['c1']), null, 1);
  R.push(Object.assign(core.cloneState(R.work), { segs: Object.assign({}, R.work.segs, { c2: seg(6, 'nc2') }), order: ['c1', 'c2'] }), [E('c2', 'NEW')]);
  assert.deepStrictEqual(Object.keys(R.summed().set), ['c2']); assert.ok(!('floor' in R) && typeof R.rebaseFloor === 'undefined', 'no floor in the stack');
});

t('the history explorer reads the layer\'s log: its states by step, set here moves the cursor', () => {
  const validate = (st, es) => core.validateEntries(st, es, { recipes: new Map() });
  const L = new VS.Layer(validate), N = (id, x) => E(id, 'NEW', [x, 0, 4, 4, 'src:n' + '0'.repeat(15) + x]);
  const push = es => L.push(validate(L.state, es), es);
  push([N('v1', 1)]); push([E('v1', 'POS', [9, 9])]); push([N('v2', 2)]);
  assert.deepStrictEqual(L.stateAt(0).order, [], 'step 0: the overlay snapshot');
  assert.strictEqual(L.stateAt(1).segs.v1.x, 1); assert.strictEqual(L.stateAt(2).segs.v1.x, 9); assert.ok(L.stateAt(3).segs.v2);
  assert.ok(L.state.segs.v2 && L.cursor === 3, 'reading leaves the layer as it is');
  const rev = L.rev; L.moveTo(1);
  assert.ok(L.cursor === 1 && L.state.segs.v1.x === 1 && !L.has('v2') && L.rev > rev, 'set here: the cursor and the state');
  assert.ok(L.canRedo() && L.steps.length === 3, 'the steps after it stay (redo)');
  L.moveTo(99); assert.strictEqual(L.cursor, 3, 'clamped to the log');
});

t('pad wiring', () => {
  const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  const app = read('client/app.js'), src = read('client/index.src.html');
  assert.ok(src.indexOf('../shared/virtual.js') > src.indexOf('../shared/core.js') && src.indexOf('../shared/virtual.js') < src.indexOf('<script src="app.js">'), 'virtual.js loads before app.js');
  assert.ok(/core\.stateDiff\(R\.base, R\.work\)/.test(app) && /sum = commitSum\(\); \/\/ virtual segments are not committed/.test(app), 'the commit sends the canvas\'s work');
  assert.ok(/VS\.check\(st, entries, L,/.test(app) && /L\.push\(nextV, vEs\)/.test(app) && /R\.push\(nextC, cEs\)/.test(app), 'applyLocal keeps the kinds apart: virtual entries to the layer\'s log');
  assert.ok(/else if \(compacted\) S\.vl\.fold\(\)/.test(app), 'the layer folds when the canvas is compacted');
  assert.ok(/function undoVirtual\(\)/.test(app) && /e\.altKey \? \[undoVirtual, redoVirtual\]/.test(app), 'its own undo: menu and Ctrl+Alt+Z');
  assert.ok(/id && !isV\(id\) && virtualSel\(\)/.test(app), 'a virtual segment selected: no common one can be selected');
  assert.ok(/VS\.sameKind\(PM\.plan\(pmLive\(\)\), S\.vl\)/.test(app), 'never auto-merged into the default segment');
  assert.ok(/function layerExplorerMenu\(\)/.test(app) && /explorerLog\('local'\)/.test(app) && /L\.stateAt\(E\.vcursor\)/.test(app) && /L\.moveTo\(c\)/.test(app), 'the history explorer: the main log or the layer\'s log');
  assert.ok(/body\.previewCursor = S\.explorer\.cursor/.test(app) && /S\.explorer\.log !== 'local'/.test(app), 'a preview flip only for the main log');
  assert.ok(/function makeCommon\(\)/.test(app) && /toolItem\(\('◌\\n' \+ _t\('virtual'\)\), 'vcreate'\)/.test(app), 'menu: virtual segment, make common');
  if (fs.existsSync(path.join(__dirname, '..', 'public', 'index.html'))) assert.ok(read('public/index.html').includes('/* ../shared/virtual.js */'), 'the built pad has the module (run npm run build)');
});
console.log(`virtual: ok (${n})`);
