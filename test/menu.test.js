// Pad menu layout (shared/ui.js layoutMenu / hitMenu / drawMenu): every menu as mosaic tiles of the reference composition.
'use strict';
const assert = require('assert');
require('../shared/core.js');
require('../shared/ui.js');
const UI = globalThis.SBUI;

const N = 14; // cells per tile
const menu = (labels, x) => Object.assign({ title: 't', items: labels.map(label => ({ label })) }, x || {});
const icons = n => Array.from({ length: n }, (_, i) => '✎\ni' + i);
const inside = (r, p) => p[0] >= r.x - 1e-6 && p[0] <= r.x + r.w + 1e-6 && p[1] >= r.y - 1e-6 && p[1] <= r.y + r.h + 1e-6;
const centre = c => [c.box.x + c.box.w / 2, c.box.y + c.box.h / 2];
const LIST = ['◀  back', 'theme:  sboard · dark   ▸', 'display language:  English   ▸', 'menu: popup on the canvas', 'segment dynamics:  on',
  'data storage   ▸', 'instance   ▸', 'about sboard', 'load canvas   ▸', 'rename canvas', 'canvas size  1600 × 1000', 'delete canvas   ▸'];

for (const [w, h] of [[300, 300], [300, 700], [640, 1100], [1100, 560], [420, 1300], [220, 380]]) {
  const rect = { x: 10, y: 20, w, h };
  for (const kind of ['icons', 'list']) for (let n = 1; n <= 34; n += kind === 'list' ? 3 : 1) {
    const labels = kind === 'icons' ? icons(n) : Array.from({ length: n }, (_, i) => LIST[i % LIST.length] + ' ' + i);
    const lay = UI.layoutMenu(menu(labels), rect), at = `${w}x${h} ${kind} n=${n}`;
    assert.ok(lay.mosaic && lay.tiles.length >= 1 && lay.tiles.length <= 3, at + ': mosaic tiles');
    const seen = lay.cells.map(c => c.index);
    assert.strictEqual(new Set(seen).size, seen.length, 'each item at most once');
    assert.deepStrictEqual(seen, seen.slice().sort((a, b) => a - b), at + ': items in order');
    if (lay.maxScroll === 0) assert.deepStrictEqual(seen, Array.from({ length: n }, (_, i) => i), at + ': all items shown');
    // every cell of the composition is either one item's or empty; only the last tile shown has empty cells
    const cellsHeld = lay.tiles.map(t => t.groups.flat().length + t.empty.length);
    assert.deepStrictEqual(cellsHeld, lay.tiles.map(() => N), at + ': cells accounted for');
    for (const c of lay.cells) {
      assert.ok(c.box.w > 0 && c.box.h > 0, 'label box');
      for (const p of c.polys.flat()) assert.ok(inside(rect, p), 'cell inside the menu screen');
      assert.deepStrictEqual(UI.hitMenu(lay, ...centre(c)), { type: 'item', index: c.index }, `${at}: tap on the label hits item ${c.index}`);
    }
  }
}

// tiles fill one at a time: 14 icon items in one big tile, more spill into a second (mirrored) one
{
  const one = UI.layoutMenu(menu(icons(14)), { x: 0, y: 0, w: 600, h: 700 });
  assert.strictEqual(one.tiles.length, 1);
  assert.strictEqual(one.tiles[0].empty.length, 0, 'a full tile has no empty cell');
  assert.ok(one.cells.every(c => c.polys.length === 1), 'large enough: one cell each');
  const two = UI.layoutMenu(menu(icons(20)), { x: 0, y: 0, w: 600, h: 1400 });
  assert.strictEqual(two.tiles.length, 2);
  assert.ok(!two.tiles[0].tile.mirror && two.tiles[1].tile.mirror);
  assert.strictEqual(two.tiles[0].empty.length, 0);
  assert.strictEqual(two.cells.length, 20);
}
// paging a whole tile at a time
{
  const r = { x: 0, y: 0, w: 600, h: 760 }, lay = UI.layoutMenu(menu(icons(40)), r);
  assert.strictEqual(lay.tiles.length, 1);
  assert.strictEqual(lay.maxScroll, 2);
  const last = UI.layoutMenu(menu(icons(40), { scroll: 2 }), r);
  assert.deepStrictEqual(last.cells.map(c => c.index), Array.from({ length: 12 }, (_, i) => 28 + i));
  assert.strictEqual(UI.layoutMenu(menu(icons(40), { scroll: 9 }), r).scroll, 2, 'scroll clamped');
}
// fewer items than cells: the largest cells first, in reading order
{
  const lay = UI.layoutMenu(menu(icons(2)), { x: 0, y: 0, w: 600, h: 700 });
  const [a, b] = lay.cells;
  assert.ok(a.index === 0 && b.index === 1 && a.y < b.y, 'the two largest cells (top-left and bottom-right bands), upper one first');
  assert.ok(Math.abs(a.w * a.h - b.w * b.h) < 1, 'same size');
}
// small cells: a long label takes in neighbouring cells, and the lines between them are not drawn
{
  const r = { x: 0, y: 0, w: 320, h: 560 }, m = menu(LIST.slice(0, 9));
  const lay = UI.layoutMenu(m, r);
  const merged = lay.cells.filter(c => c.polys.length > 1);
  assert.ok(merged.length > 0, 'some items take more than one cell');
  assert.ok(lay.cells.reduce((s, c) => s + c.polys.length, 0) > lay.cells.length);
  for (const c of merged) assert.deepStrictEqual(UI.hitMenu(lay, ...centre(c)), { type: 'item', index: c.index });
  // record the line segments drawMenu strokes
  const segs = []; let cur = null, pending = [];
  const ctx = new Proxy({ measureText: t => ({ width: t.length * 6 }), createLinearGradient: () => ({ addColorStop() {} }),
    beginPath() { pending = []; }, moveTo(x, y) { cur = [x, y]; }, lineTo(x, y) { pending.push([cur, [x, y]]); cur = [x, y]; },
    stroke() { segs.push(...pending); } }, { get: (o, k) => k in o ? o[k] : () => {}, set: () => true });
  UI.drawMenu(ctx, m, r);
  // a point on the segment a-b (away from its ends)?
  const on = (p, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy), t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (L * L);
    return L > 0 && Math.abs(dx * (p[1] - a[1]) - dy * (p[0] - a[0])) / L < 0.5 && t > 0.01 && t < 0.99; };
  const edgesOf = pl => pl.map((p, i) => [p, pl[(i + 1) % pl.length]]);
  let shared = 0;
  for (const { tile, groups } of lay.tiles) for (const g of groups.filter(g => g.length > 1)) for (const i of g) for (const k of g) {
    if (i >= k) continue;
    for (const [a, b] of edgesOf(tile.cells[i].poly)) for (const [p, q] of edgesOf(tile.cells[k].poly)) {
      // the middle of the stretch the two edges share
      const ends = [p, q, a, b].filter(x => (x === p || x === q ? on(x, a, b) || x.join() === a.join() || x.join() === b.join() : on(x, p, q) || x.join() === p.join() || x.join() === q.join()));
      if (ends.length < 2 || !on(p, a, b) && !on(q, a, b) && !on(a, p, q) && !on(b, p, q) && !(p.join() === a.join() && q.join() === b.join()) && !(p.join() === b.join() && q.join() === a.join())) continue;
      const m = [(ends[0][0] + ends[1][0]) / 2, (ends[0][1] + ends[1][1]) / 2];
      if (!on(m, a, b)) continue;
      shared++;
      assert.ok(!segs.some(([u, v]) => on(m, u, v)), 'no line inside an item that takes several cells');
    }
  }
  assert.ok(shared > 0, 'checked some shared edges');
  assert.ok(segs.length > 20, 'the other lines are drawn');
}
// margins still page and go back
{
  const lay = UI.layoutMenu(menu(icons(5)), { x: 0, y: 0, w: 400, h: 400 });
  assert.deepStrictEqual(UI.hitMenu(lay, 200, 5), { type: 'top' });
  assert.deepStrictEqual(UI.hitMenu(lay, 200, 395), { type: 'bottom' });
}
// the 6-key keyboard and list menus are mosaics too (their layout field no longer matters)
{
  const kb = UI.layoutMenu(menu(['a\na–f', 'g\ng–l', 'm\nm–r', 's\ns–x', 'y\ny z ␣ ⌫ ⏎ ⇧', '0\n0–9 #+'], { layout: 'square' }), { x: 0, y: 0, w: 640, h: 1100 });
  const kb2 = UI.layoutMenu(menu(['a', 'b', 'c', 'd', 'e', 'f'], { layout: 'square' }), { x: 0, y: 0, w: 640, h: 1100 });
  assert.ok(kb.mosaic && kb.cells.length === 6);
  assert.deepStrictEqual(kb.cells.map(c => c.box), kb2.cells.map(c => c.box), 'keys keep their places from level to level');
  const wide = UI.layoutMenu(menu(LIST.slice(0, 6), { layout: 'wide' }), { x: 0, y: 0, w: 640, h: 1100 });
  assert.ok(wide.mosaic && wide.cells.length === 6);
}
console.log('menu.test: ok');
