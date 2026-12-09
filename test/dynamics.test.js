// Segment dynamics: the CAP (capture) op and the extract sequence, on the shared core: node test/dynamics.test.js
'use strict';
const assert = require('assert');
const core = require('../shared/core.js');

// sources by id, rasters computed through the recipes the model registers
const blobs = new Map();
function rasterOf(w, h, rgba) { const r = core.blankRaster(w, h); for (let i = 0; i < w * h; i++) r.data.set(rgba, i * 4); return r; }
function newLine(seg, x, y, r) {
  const id = 'n' + core.hashBytes(new Uint8Array(r.data.buffer)).slice(0, 16);
  blobs.set(id, r);
  return core.formatEntry(core.makeEntry(seg, 'NEW', [x, y, r.w, r.h, 'src:' + id]));
}
const L = (seg, op, params) => core.formatEntry(core.makeEntry(seg, op, params));
function model(lines) { const m = new core.CanvasModel({ id: 't', width: 100, height: 100, history: lines }); m.ctx.hasSource = id => blobs.has(id); return m; }
function get(m, id) { if (blobs.has(id)) return blobs.get(id); const r = core.computeRecipe(m.recipes.get(id), s => get(m, s)); return r; }
const px = (r, x, y) => Array.from(r.data.subarray((y * r.w + x) * 4, (y * r.w + x) * 4 + 4));

// two content segments and a half-transparent region mask
const red = rasterOf(20, 20, [255, 0, 0, 255]), blue = rasterOf(10, 10, [0, 0, 255, 255]);
const mask = rasterOf(10, 10, [0, 0, 0, 255]); for (let i = 0; i < 10 * 5; i++) mask.data[i * 4 + 3] = 128; // top half: half alpha
let m = model([newLine('a', 0, 0, red), newLine('b', 15, 15, blue), newLine('m', 10, 10, mask), L('c', 'CAP', ['m', 'b', 'a'])]);
let st = m.current();
assert.deepStrictEqual(st.order, ['a', 'b', 'm', 'c'], 'capture goes on top');
assert.deepStrictEqual([st.segs.c.x, st.segs.c.y, st.segs.c.w, st.segs.c.h], [10, 10, 10, 10], 'on the mask box');
let c = get(m, st.segs.c.src);
assert.deepStrictEqual(px(c, 7, 7), [0, 0, 255, 255], 'blue (above red in z-order) where it covers');
assert.deepStrictEqual(px(c, 2, 7), [255, 0, 0, 255], 'red elsewhere');
assert.deepStrictEqual(px(c, 2, 2), [255, 0, 0, 128], 'alpha follows the mask');
assert.strictEqual(st.segs.a.src, m.history[0].params[4].slice(4), 'sources unchanged');
assert.strictEqual(core.describeEntry(m.history[3]), 'capture b+a inside m -> c');
assert.throws(() => model([newLine('a', 0, 0, red), L('c', 'CAP', ['a'])]).current(), /CAP needs/);
assert.throws(() => model([newLine('a', 0, 0, red), L('a', 'CAP', ['a', 'a'])]).current(), /segment exists|bad argument/);
assert.throws(() => model([newLine('a', 0, 0, red), L('c', 'CAP', ['a', 'zz'])]).current(), /not found/);

// extract: filled f -> CAP into x -> DUP f + SUB per target -> DEL f
const full = rasterOf(6, 6, [255, 255, 255, 255]);
m = model([newLine('a', 0, 0, red), newLine('b', 15, 15, blue),
  newLine('f', 12, 12, full), L('x', 'CAP', ['f', 'a', 'b']),
  L('f1', 'DUP', ['f', 12, 12]), L('a', 'SUB', ['f1']), L('f2', 'DUP', ['f', 12, 12]), L('b', 'SUB', ['f2']), L('f', 'DEL', [])]);
st = m.current();
assert.deepStrictEqual(st.order, ['a', 'b', 'x'], 'only the targets and the extracted segment remain');
const a = get(m, st.segs.a.src), b = get(m, st.segs.b.src), x = get(m, st.segs.x.src);
assert.strictEqual(px(a, 13, 13)[3], 0, 'cut out of a');
assert.strictEqual(px(a, 11, 11)[3], 255, 'a keeps the rest');
assert.strictEqual(px(b, 1, 1)[3], 0, 'cut out of b');
assert.strictEqual(px(b, 5, 5)[3], 255, 'b keeps the rest');
assert.deepStrictEqual(px(x, 0, 0), [255, 0, 0, 255], 'extracted: red part');
assert.deepStrictEqual(px(x, 4, 4), [0, 0, 255, 255], 'extracted: blue part');
// undo restores the originals
const before = m.stateAt(2);
assert.strictEqual(get(m, before.segs.a.src).data[(13 * 20 + 13) * 4 + 3], 255);
console.log('dynamics: ok');
