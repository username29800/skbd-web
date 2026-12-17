// Auto viewport (shared/ui.js AUTO_VP, vpCreate / vpResize / vpScale / vpScroll) and canvases without an upper size limit.
'use strict';
const assert = require('assert');
const core = require('../shared/core.js');
require('../shared/ui.js');
const UI = globalThis.SBUI;
let n = 0;
const ok = m => { n++; console.log('ok ' + m); };

// every scale is a power-of-two fraction
assert.deepStrictEqual(UI.AUTO_VP.SCALES, [1, 2, 4, 8, 16, 32, 64]);
assert.deepStrictEqual(UI.AUTO_VP.OVERLAPS, [2, 4, 8]);
assert.deepStrictEqual(UI.AUTO_VP.ANCHORS, ['top-left', 'top-right', 'bottom-left', 'bottom-right']);
assert.ok(UI.AUTO_VP.SCALES.concat(UI.AUTO_VP.OVERLAPS).every(k => Math.log2(k) % 1 === 0));
ok('scales: 1/K for K = 1 … 64, overlaps 1/2, 1/4, 1/8, four anchors');

const size = { w: 1600, h: 1000 };
// create: 1/kx × 1/ky of the canvas, in the anchor's corner
assert.deepStrictEqual(UI.vpCreate(size, 2, 4, 'top-left'), { x: 0, y: 0, w: 800, h: 250 });
assert.deepStrictEqual(UI.vpCreate(size, 2, 4, 'top-right'), { x: 800, y: 0, w: 800, h: 250 });
assert.deepStrictEqual(UI.vpCreate(size, 4, 2, 'bottom-left'), { x: 0, y: 500, w: 400, h: 500 });
assert.deepStrictEqual(UI.vpCreate(size, 64, 64, 'bottom-right'), { x: 1575, y: 984, w: 25, h: 16 });
assert.deepStrictEqual(UI.vpCreate(size, 1, 1, 'bottom-right'), { x: 0, y: 0, w: 1600, h: 1000 });
ok('create: horizontal and vertical scale apart, placed on the anchor corner');

// resize (from the canvas size) and modify geometry (from the viewport size) keep the anchor corner
const v = { x: 400, y: 200, w: 800, h: 500 };
assert.deepStrictEqual(UI.vpResize(v, size, 4, 4, 'top-left'), { x: 400, y: 200, w: 400, h: 250 });
assert.deepStrictEqual(UI.vpResize(v, size, 4, 4, 'bottom-right'), { x: 800, y: 450, w: 400, h: 250 }); // corner 1200,700 kept
assert.deepStrictEqual(UI.vpResize(v, size, 1, 1, 'top-left'), { x: 0, y: 0, w: 1600, h: 1000 }); // as big as the canvas: pushed inside
assert.deepStrictEqual(UI.vpScale(v, size, 2, 1, 'top-right'), { x: 800, y: 200, w: 400, h: 500 }); // corner 1200,200 kept
assert.deepStrictEqual(UI.vpScale(v, size, 2, 2, 'bottom-left'), { x: 400, y: 450, w: 400, h: 250 });
assert.deepStrictEqual(UI.vpScale({ x: 0, y: 0, w: 3, h: 3 }, size, 64, 64, 'top-left'), { x: 0, y: 0, w: 1, h: 1 }); // never below 1 px
ok('resize from the canvas size and modify from the viewport size, the anchor corner kept');

// scroll: the new area overlaps the previous one by 1/K, and stops at the canvas edge
const s0 = { x: 0, y: 0, w: 400, h: 400 };
assert.deepStrictEqual(UI.vpScroll(s0, size, 'right', 2), { x: 200, y: 0, w: 400, h: 400 });
assert.deepStrictEqual(UI.vpScroll(s0, size, 'right', 4), { x: 300, y: 0, w: 400, h: 400 });
assert.deepStrictEqual(UI.vpScroll(s0, size, 'down', 8), { x: 0, y: 350, w: 400, h: 400 });
assert.deepStrictEqual(UI.vpScroll(s0, size, 'left', 2), s0, 'at the edge it stays');
assert.deepStrictEqual(UI.vpScroll({ x: 1100, y: 500, w: 400, h: 400 }, size, 'right', 2), { x: 1200, y: 500, w: 400, h: 400 });
assert.deepStrictEqual(UI.vpScroll({ x: 1100, y: 500, w: 400, h: 400 }, size, 'up', 2), { x: 1100, y: 300, w: 400, h: 400 });
ok('scroll: overlap 1/2, 1/4, 1/8 of the viewport with the previous area, clamped to the canvas');

// canvases have no upper size limit any more (only the minimum); rendering keeps its own output cap
const st = { segs: { z: { src: 's', x: 0, y: 0, w: 1, h: 1 } }, order: ['z'], size: { w: 1600, h: 1000 } };
const big = core.validateEntries(st, [core.makeEntry('z', 'CSZ', [20000, 30000])]);
assert.deepStrictEqual(big.size, { w: 20000, h: 30000 });
assert.throws(() => core.validateEntries(st, [core.makeEntry('z', 'CSZ', [32, 1000])]), /at least/);
assert.ok(!('MAX_DIM' in core.LIMITS) && core.LIMITS.RENDER_MAX === 8192);
ok('canvas size: 20000 × 30000 is accepted, the minimum still holds, RENDER_MAX only caps rendered images');

console.log(`autovp: ${n} ok`);
