// Pad menu layout (shared/ui.js layoutMenu / hitMenu): square menus as mosaic tiles, the keyboard and wide menus as slits.
'use strict';
const assert = require('assert');
require('../shared/core.js');
require('../shared/ui.js');
const UI = globalThis.SBUI;

const menu = (n, x) => Object.assign({ title: 't', layout: 'square', items: Array.from({ length: n }, (_, i) => ({ label: 'i' + i })) }, x || {});
const inside = (r, p) => p[0] >= r.x - 1e-6 && p[0] <= r.x + r.w + 1e-6 && p[1] >= r.y - 1e-6 && p[1] <= r.y + r.h + 1e-6;
const centre = c => [c.box.x + c.box.w / 2, c.box.y + c.box.h / 2];

for (const [w, h] of [[300, 300], [300, 700], [640, 1100], [1100, 560], [420, 1300], [220, 380]]) {
  const rect = { x: 10, y: 20, w, h };
  for (let n = 1; n <= 34; n++) {
    const m = menu(n), lay = UI.layoutMenu(m, rect);
    assert.ok(lay.mosaic && lay.tiles.length >= 1 && lay.tiles.length <= 3, `${w}x${h} n=${n}: mosaic tiles`);
    const seen = lay.cells.map(c => c.index);
    assert.strictEqual(new Set(seen).size, seen.length, 'each item at most once');
    if (lay.maxScroll === 0) assert.deepStrictEqual(seen.slice().sort((a, b) => a - b), Array.from({ length: n }, (_, i) => i), `${w}x${h} n=${n}: all items shown`);
    for (const c of lay.cells) {
      assert.ok(c.box.w > 0 && c.box.h > 0, 'label box');
      for (const p of c.poly) assert.ok(inside(rect, p), 'cell inside the menu screen');
      assert.ok(!inside(lay.top, centre(c)) || centre(c)[1] > lay.top.y + lay.top.h, 'cells below the title margin');
      const hit = UI.hitMenu(lay, ...centre(c));
      assert.deepStrictEqual(hit, { type: 'item', index: c.index }, `${w}x${h} n=${n}: tap on the label hits item ${c.index}`);
    }
    // the reading order within a tile follows the item order
    for (const t of lay.tiles) assert.strictEqual(t.empty.length + lay.cells.filter(c => t.tile.cells.some(tc => tc.poly === c.poly)).length, 10);
  }
}

// a tall side panel stacks tiles (the second one mirrored); few items spread over them
{
  const lay = UI.layoutMenu(menu(14), { x: 0, y: 0, w: 300, h: 900 });
  assert.strictEqual(lay.tiles.length, 2);
  assert.ok(!lay.tiles[0].tile.mirror && lay.tiles[1].tile.mirror);
  assert.deepStrictEqual(lay.tiles.map(t => 10 - t.empty.length), [7, 7]);
  assert.strictEqual(lay.maxScroll, 0);
}
// a square area with more than 10 items: one more tile when it still has room, else whole tiles scroll
{
  assert.strictEqual(UI.layoutMenu(menu(14), { x: 0, y: 0, w: 640, h: 1100 }).tiles.length, 2);
  assert.strictEqual(UI.layoutMenu(menu(25), { x: 0, y: 0, w: 400, h: 400 }).tiles.length, 2, 'side by side');
  const sq = UI.layoutMenu(menu(25), { x: 0, y: 0, w: 300, h: 400 });
  assert.strictEqual(sq.tiles.length, 1);
  assert.strictEqual(sq.maxScroll, 2);
  const s2 = UI.layoutMenu(menu(25, { scroll: 2 }), { x: 0, y: 0, w: 300, h: 400 });
  assert.deepStrictEqual(s2.cells.map(c => c.index), [20, 21, 22, 23, 24]);
  assert.strictEqual(UI.layoutMenu(menu(25, { scroll: 9 }), { x: 0, y: 0, w: 300, h: 400 }).scroll, 2, 'scroll clamped');
}
// fewer items than cells: the largest cells first, laid out top to bottom
{
  const lay = UI.layoutMenu(menu(2), { x: 0, y: 0, w: 300, h: 400 });
  const [a, b] = lay.cells;
  assert.ok(a.index === 0 && b.index === 1 && a.y < b.y, 'the two diagonal cells, upper one first');
  const tw = lay.tiles[0].tile.w;
  assert.ok(a.w > 0.5 * tw && b.w > 0.5 * tw && Math.abs(a.w * a.h - b.w * b.h) < 1, 'the two diagonal cells, same size');
}
// margins still page and go back; outside every cell is no hit
{
  const lay = UI.layoutMenu(menu(5), { x: 0, y: 0, w: 400, h: 400 });
  assert.deepStrictEqual(UI.hitMenu(lay, 200, 5), { type: 'top' });
  assert.deepStrictEqual(UI.hitMenu(lay, 200, 395), { type: 'bottom' });
}
// the 6-key keyboard (grid: true) and wide menus keep their slits
{
  const kb = UI.layoutMenu(menu(6, { grid: true }), { x: 0, y: 0, w: 300, h: 400 });
  assert.ok(!kb.mosaic && kb.cells.every(c => c.sl > 0 && !c.poly));
  const wide = UI.layoutMenu(menu(6, { layout: 'wide' }), { x: 0, y: 0, w: 300, h: 400 });
  assert.ok(!wide.mosaic && wide.cells.length === 6 && wide.cells.every(c => !c.poly));
  assert.deepStrictEqual(UI.hitMenu(kb, kb.cells[0].x + kb.cells[0].sl / 2 + kb.cells[0].w / 2, kb.cells[0].y + kb.cells[0].h / 2), { type: 'item', index: 0 });
}
console.log('menu.test: ok');
