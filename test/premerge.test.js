// Pre-merge buffers (shared/premerge.js): new ink waits as its own segment and merges at commit, one MRG per target.
//   nothing selected   -> the default segment is selected automatically; the pre-merge-default buffer
//   something selected -> the new segment is select-added and merges into the first selected segment at commit
// node test/premerge.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const core = require('../shared/core.js');
const PM = require('../shared/premerge.js');

const blobs = new Map();
function rasterOf(w, h, rgba) { const r = core.blankRaster(w, h); for (let i = 0; i < w * h; i++) r.data.set(rgba, i * 4); return r; }
function NEW(seg, x, y, r) {
  const id = 'n' + core.hashBytes(new Uint8Array(r.data.buffer)).slice(0, 16) + r.w + 'x' + r.h;
  blobs.set(id, r);
  return core.makeEntry(seg, 'NEW', [x, y, r.w, r.h, 'src:' + id]);
}
const E = (seg, op, params) => core.makeEntry(seg, op, params);
function model(entries) {
  const m = new core.CanvasModel({ id: 't', width: 40, height: 40, history: entries.map(core.formatEntry) });
  m.ctx.hasSource = id => blobs.has(id);
  return m;
}
function get(m, id) { return blobs.get(id) || core.computeRecipe(m.recipes.get(id), s => get(m, s)); }
const px = (m, seg, x, y) => { const st = m.current(), g = st.segs[seg], r = get(m, g.src); return Array.from(r.data.subarray(((y - g.y) * r.w + (x - g.x)) * 4, ((y - g.y) * r.w + (x - g.x)) * 4 + 4)); };
/** what the pad's commit does: (NEW default if needed) + one MRG per buffer, members' own buffers first */
function commitEntries(buf, st) {
  const steps = PM.plan(PM.live(buf, st));
  const es = steps.some(([t]) => t === 'default') && !st.segs.default ? [NEW('default', 0, 0, core.blankRaster(40, 40))] : [];
  return es.concat(steps.map(([t, ids]) => E(t, 'MRG', ids)));
}
const red = rasterOf(4, 4, [255, 0, 0, 255]), blue = rasterOf(4, 4, [0, 0, 255, 255]), green = rasterOf(4, 4, [0, 255, 0, 255]);
const base = rasterOf(10, 10, [9, 9, 9, 255]);
let n = 0; const ok = msg => { n++; console.log('ok ' + msg); };

// 1. nothing selected: new segments go into the pre-merge-default buffer; the commit creates and fills the default segment
let buf = PM.normalize(null), hist = [NEW('s1', 2, 2, red), NEW('s2', 20, 20, blue)];
PM.add(buf, 'default', 's1'); PM.add(buf, 'default', 's2');
let m = model(hist);
assert.deepStrictEqual(m.current().order, ['s1', 's2'], 'before the commit the strokes are segments of their own');
let es = commitEntries(buf, m.current());
assert.deepStrictEqual(es.map(e => e.seg + '+' + e.op), ['default+NEW', 'default+MRG'], 'one NEW default + ONE merge');
assert.deepStrictEqual(es[1].params, ['s1', 's2']);
m = model(hist.concat(es));
assert.deepStrictEqual(m.current().order, ['default'], 'everything is in the default segment');
assert.deepStrictEqual(px(m, 'default', 3, 3), [255, 0, 0, 255]);
assert.deepStrictEqual(px(m, 'default', 21, 21), [0, 0, 255, 255]);
buf = PM.normalize(null); // the buffer is emptied after the merge
assert.deepStrictEqual(PM.plan(PM.live(buf, m.current())), []);
ok('nothing selected: pre-merge-default buffer, merged into the default segment at commit, then emptied');

// 2. a segment selected: the new segments wait in its buffer and merge into it at commit (one MRG)
buf = PM.normalize(null);
hist = [NEW('a', 0, 0, base), NEW('b', 2, 2, red), NEW('c', 12, 12, green)];
PM.add(buf, 'a', 'b'); PM.add(buf, 'a', 'c');
m = model(hist);
assert.deepStrictEqual(m.current().order, ['a', 'b', 'c'], 'no MRG at drawing time');
es = commitEntries(buf, m.current());
assert.deepStrictEqual(es.map(core.describeEntry), ['merge b+c into a'], 'no default segment is made for a selection');
m = model(hist.concat(es));
assert.deepStrictEqual(m.current().order, ['a']);
const A = m.current().segs.a;
assert.deepStrictEqual([A.x, A.y, A.w, A.h], [0, 0, 16, 16], 'the target grows over the new ink');
assert.deepStrictEqual(px(m, 'a', 3, 3), [255, 0, 0, 255]);
assert.deepStrictEqual(px(m, 'a', 13, 13), [0, 255, 0, 255]);
assert.deepStrictEqual(px(m, 'a', 0, 0), [9, 9, 9, 255]);
ok('segment selected: new segments merge into it at commit');

// 3. both buffers in one commit, and a waiting segment that has its own buffer merges first
buf = PM.normalize(null);
hist = [NEW('a', 0, 0, base), NEW('s1', 30, 30, red), NEW('b', 2, 2, red), NEW('c', 4, 4, blue)];
PM.add(buf, 'default', 's1'); PM.add(buf, 'a', 'b'); PM.add(buf, 'b', 'c'); // c was drawn with b selected
m = model(hist);
es = commitEntries(buf, m.current());
assert.deepStrictEqual(es.map(e => e.seg + '+' + e.op + ':' + e.params.join(',')).filter(l => !l.startsWith('default+NEW')),
  ['default+MRG:s1', 'b+MRG:c', 'a+MRG:b'], 'b takes c before a takes b');
m = model(hist.concat(es));
assert.deepStrictEqual(m.current().order.slice().sort(), ['a', 'default']);
assert.deepStrictEqual(px(m, 'a', 5, 5), [0, 0, 255, 255], 'c reached a through b');
ok('several buffers: one MRG each, nested buffers first');

// 4. buffers as they apply now: removed segments drop out, a removed target drops its buffer
buf = PM.normalize({ a: ['b', 'c', 'b', 'a', 'default'], gone: ['c'], default: ['zz'] });
let st = model([NEW('a', 0, 0, base), NEW('b', 2, 2, red)]).current();
assert.deepStrictEqual({ ...PM.live(buf, st) }, { a: ['b'] });
assert.deepStrictEqual(buf.a, ['b', 'c', 'b', 'a', 'default'], 'the stored buffer is kept (a redo brings segments back)');
assert.deepStrictEqual({ ...PM.normalize(['s1', 's2']) }, { default: ['s1', 's2'] }, 'older stash: an array = the pre-merge-default buffer');
assert.deepStrictEqual({ ...PM.normalize({ x: [], y: 'no' }) }, {});
ok('live view and stored formats');

// 5. an operation on a target merges its buffer first, unless it names a waiting segment itself
let lv = PM.live({ a: ['b'], b: ['c'], default: ['s1'] }, model([NEW('a', 0, 0, base), NEW('b', 2, 2, red), NEW('c', 3, 3, red), NEW('s1', 30, 30, red)]).current());
assert.deepStrictEqual(PM.touched(lv, [E('a', 'POS', [5, 5])]), ['a'], 'moving a moves its waiting ink with it');
assert.deepStrictEqual(PM.plan(lv, PM.touched(lv, [E('a', 'POS', [5, 5])])).map(([t]) => t), ['b', 'a'], '... including c (waiting in b)');
assert.ok(PM.touched(lv, [E('a', 'MRG', ['b'])]).indexOf('a') < 0, 'merge of the selection names b: a is not merged automatically');
assert.deepStrictEqual(PM.touched(lv, [E('a', 'MRG', ['b'])]), ['b'], '... but b takes c first, so c goes along');
assert.deepStrictEqual(PM.touched(lv, [E('a', 'MRG', ['b', 'c'])]), [], 'merge naming b and c: nothing automatic');
assert.deepStrictEqual(PM.touched(lv, [E('a', 'DEL', []), E('b', 'DEL', [])]), ['b'], 'removing a and b: only b (not named members) flushes c');
assert.deepStrictEqual(PM.touched(lv, [E('x', 'DUP', ['default', 0, 0])]), ['default']);
assert.deepStrictEqual(PM.touched(lv, [E('n1', 'NEW', [0, 0, 1, 1, 'src:q'])]), [], 'new ink touches nothing');
assert.deepStrictEqual(PM.closure(lv, 'a'), ['b', 'c'], 'the eraser on a also reaches b and c');
assert.deepStrictEqual(PM.closure(lv, 'zz'), []);
assert.strictEqual(PM.count(lv), 3);
const dropped = PM.drop({ a: ['b'], b: ['c'], default: ['s1'] }, PM.plan(lv, ['a']));
assert.deepStrictEqual({ ...dropped }, { default: ['s1'] }, 'merged buffers leave the store');
ok('operations on a target merge its buffer first');

// 5b. auto select-added segments are selected but drawn only with the select add tool chosen
{
  const lv = PM.live({ a: ['s1', 's2'] }, { segs: { a: {}, s1: {}, s2: {}, b: {} } });
  const sel = ['a', 'b', 's1', 's2'];
  assert.deepStrictEqual(PM.shownSel(sel, lv, false), ['a', 'b'], 'waiting segments are hidden');
  assert.deepStrictEqual(PM.shownSel(sel, lv, true), sel, 'select add chosen: all shown');
  assert.deepStrictEqual(PM.shownSel(['s1'], lv, false), ['s1'], 'picked directly (first): shown');
  assert.deepStrictEqual(PM.shownSel(sel, {}, false), sel, 'nothing waiting: all shown');
  assert.deepStrictEqual(sel, ['a', 'b', 's1', 's2'], 'the selection itself is unchanged');
}
ok('selection marks of auto select-added segments');

// 6. the pad wiring: the module is bundled, selected ink is select-added, and the commit merges every buffer
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const src = read('client/index.src.html'), app = read('client/app.js');
assert.ok(src.indexOf('../shared/premerge.js') > src.indexOf('../shared/core.js') && src.indexOf('../shared/premerge.js') < src.indexOf('<script src="app.js">'), 'premerge.js loads before app.js');
assert.ok(/if \(sel\.length\) return isObjSeg\(sel\[0\]\) \? \{ id: null \} : \{ id: sel\[0\], selAdd: true \};/.test(app), 'a selection: ink goes to the first selected segment, select-added (a segObj takes none)');
assert.ok(/if \(autoDefault\(\)\) return \{ id: DEFAULT_SEG \};/.test(app), 'nothing selected: the default segment');
assert.ok(/PM\.add\(S\.preMerge, into\.id, nid\)/.test(app) && /S\.sel\.push\(nid\)/.test(app), 'recorded in the buffer and added to the selection');
assert.ok(!/makeEntry\(into\.id, 'MRG'/.test(app), 'no MRG at drawing time');
assert.ok(/await flushPreMerge\(\);/.test(app.slice(app.indexOf('async function commit('))), 'the commit merges the buffers');
if (fs.existsSync(path.join(__dirname, '..', 'public', 'index.html'))) assert.ok(read('public/index.html').includes('/* ../shared/premerge.js */'), 'the built pad has the module (run npm run build)');
assert.ok(/for \(const id of ids\) if \(st\.segs\[id\]\) \{ PM\.add\(S\.preMerge, t, id\)/.test(app) && /S\.sel = sel; S\.selHidden = new Set\(sel\)/.test(app), 'a merge undone: its segments select-added into the target\'s buffer (auto-merge), marks hidden');
assert.ok(/it\(\('∅\\n' \+ _t\('unselect'\)\), unselect\)/.test(app) && /S\.preMerge\[t\]\.filter\(id => !S\.selHidden\.has\(id\)\)/.test(app), 'unselect cancels the selection and that auto-merge');
assert.ok(/PM\.shownSel\(S\.sel\.filter\(id => !S\.selHidden\.has\(id\)\), pmLive\(\), S\.tool === 'selectAdd'\)/.test(app) && /sel: shownSel\(\)/.test(app), 'the overlay draws the shown selection (a merge undone: selected, not shown)');
ok('pad wiring');

console.log(`premerge: ok (${n})`);
