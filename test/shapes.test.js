// Shape tool geometry (shared/shapes.js): which component of each reference point is used.
'use strict';
const assert = require('assert');
const Shapes = require('../shared/shapes.js');
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-6, `${msg}: ${a} != ${b}`);
const nearPt = (p, q, msg) => { near(p[0], q[0], msg + ' x'); near(p[1], q[1], msg + ' y'); };
const one = (kind, pts, opt) => { const polys = Shapes.build(kind, pts, opt); assert.strictEqual(polys.length, 1); return polys[0]; };

// point counts
const need = { vline: 2, hline: 2, angle: 3, circle: 2, ellipse: 3, rect: 3, square: 2, para: 3, rhombus: 2, rtri: 2 };
for (const k of Object.keys(need)) assert.strictEqual(Shapes.KINDS[k].steps.length, need[k], k);
assert.throws(() => Shapes.build('rect', [[0, 0], [1, 1]]), /needs 3 points/);
assert.throws(() => Shapes.build('star', [[0, 0]]), /unknown shape/);

// lines keep only one component of the second point
assert.deepStrictEqual(one('vline', [[10, 20], [99, 80]]), [[10, 20], [10, 80]]);
assert.deepStrictEqual(one('hline', [[10, 20], [70, 99]]), [[10, 20], [70, 20]]);

// circle / ellipse
let pl = one('circle', [[100, 100], [130, 140]]);
for (const p of pl) near(Math.hypot(p[0] - 100, p[1] - 100), 50, 'circle radius');
nearPt(pl[0], pl[pl.length - 1], 'circle closed');
pl = one('ellipse', [[100, 100], [160, 999], [-5, 130]]);
for (const p of pl) near(((p[0] - 100) / 60) ** 2 + ((p[1] - 100) / 30) ** 2, 1, 'ellipse');

// rectangle: x from the 2nd point, y from the 3rd
assert.deepStrictEqual(one('rect', [[10, 10], [50, 999], [999, 40]]), [[10, 10], [50, 10], [50, 40], [10, 40], [10, 10]]);
// square: the larger side wins, directions follow the drag
assert.deepStrictEqual(one('square', [[10, 10], [40, 20]]), [[10, 10], [40, 10], [40, 40], [10, 40], [10, 10]]);
assert.deepStrictEqual(one('square', [[10, 10], [5, -40]]), [[10, 10], [-40, 10], [-40, -40], [10, -40], [10, 10]]);
// parallelogram: left side as given, top side length from the 3rd point's x, right side parallel to the left
assert.deepStrictEqual(one('para', [[20, 10], [10, 50], [80, 999]]), [[20, 10], [80, 10], [70, 50], [10, 50], [20, 10]]);
// rhombus: top center + right end -> four hypotenuses around (top.x, right.y)
assert.deepStrictEqual(one('rhombus', [[50, 10], [80, 40]]), [[50, 10], [80, 40], [50, 70], [20, 40], [50, 10]]);
// right triangle: right angle below the top end
assert.deepStrictEqual(one('rtri', [[10, 10], [60, 50]]), [[10, 10], [60, 50], [10, 50], [10, 10]]);

// angle: first side horizontal from the start to the vertex (vertex y ignored); the second side turns by the angle
pl = one('angle', [[0, 100], [100, 7], [50, 40]], { angle: 60, unit: 'deg' });
nearPt(pl[1], [100, 100], 'vertex on the start row');
const end = pl[2], ang = Math.atan2(-(end[1] - 100), end[0] - 100); // math angle, y up
near(Math.abs(Math.PI - ang), Math.PI / 3, 'angle between the sides');
near(end[0], 50, 'second side ends at the end point x');
assert.ok(end[1] < 100, 'end above the start -> side turns up');
pl = one('angle', [[0, 100], [100, 100], [50, 160]], { angle: Math.PI / 3, unit: 'rad' });
assert.ok(pl[2][1] > 100, 'end below the start -> side turns down');
near(pl[2][0], 50, 'radians');
pl = one('angle', [[0, 100], [100, 100], [130, 40]], { angle: 90, unit: 'deg' }); // vertical side: length = horizontal distance
nearPt(pl[2], [100, 70], 'right angle');
pl = one('angle', [[200, 100], [100, 100], [40, 40]], { angle: 135, unit: 'deg' }); // start right of the vertex
assert.ok(pl[2][0] < 100 && pl[2][1] < 100, 'obtuse angle opens to the left');
near(pl[2][0], 40, 'obtuse end x');
assert.throws(() => Shapes.build('angle', [[100, 0], [100, 50], [0, 0]], { angle: 30, unit: 'deg' }), /left or right/);
assert.throws(() => Shapes.build('angle', [[0, 0], [100, 50], [0, 0]], { angle: 0, unit: 'deg' }), /between/);

console.log('shapes: ok');
