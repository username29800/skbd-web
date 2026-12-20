// Pad menu layout (shared/ui.js layoutMenu / hitMenu / drawMenu): square and wide entries, scrolling, and picking an item
// (it grows to half the menu area in the middle with its description; a tap on it confirms, anywhere else cancels).
'use strict';
const assert = require('assert');
require('../shared/core.js');
require('../shared/ui.js');
const UI = globalThis.SBUI;

const menu = (n, x) => Object.assign({ title: 't', layout: 'square', items: Array.from({ length: n }, (_, i) => ({ label: '✎\ni' + i, fn() {} })) }, x || {});
const centre = c => [c.x + c.w / 2, c.y + c.h / 2];
const within = (r, c) => c.x >= r.x - 1e-6 && c.y >= r.y - 1e-6 && c.x + c.w <= r.x + r.w + 1e-6 && c.y + c.h <= r.y + r.h + 1e-6;
const overlaps = (a, b) => a.x < b.x + b.w - 1e-6 && b.x < a.x + a.w - 1e-6 && a.y < b.y + b.h - 1e-6 && b.y < a.y + a.h - 1e-6;

for (const [w, h] of [[300, 300], [300, 700], [640, 1100], [1100, 560], [220, 380]]) {
  const rect = { x: 10, y: 20, w, h };
  for (const layout of ['square', 'wide']) for (let n = 1; n <= 30; n++) {
    const lay = UI.layoutMenu(menu(n, { layout }), rect), at = `${w}x${h} ${layout} n=${n}`;
    assert.ok(lay.cells.length >= 1, at);
    for (const c of lay.cells) {
      assert.ok(within(rect, c), at + ': entry inside the menu screen');
      if (layout === 'square') assert.ok(Math.abs(c.w - c.h) < 1e-6, at + ': square entries');
      else assert.ok(c.w > c.h, at + ': wide entries');
      assert.ok(c.y >= lay.top.y + lay.top.h - 1e-6 && c.y + c.h <= lay.bottom.y + 1e-6, at + ': between the margins');
      assert.deepStrictEqual(UI.hitMenu(lay, ...centre(c)), { type: 'item', index: c.index }, at + ': tap hits the entry');
    }
    for (let i = 0; i < lay.cells.length; i++) for (let j = i + 1; j < lay.cells.length; j++) assert.ok(!overlaps(lay.cells[i], lay.cells[j]), at + ': entries do not overlap');
    const seen = lay.cells.map(c => c.index);
    assert.deepStrictEqual(seen, seen.slice().sort((a, b) => a - b), at + ': in order');
    if (lay.maxScroll === 0) assert.strictEqual(seen.length, n, at + ': all shown');
  }
}
// scrolling with the margins
{
  const r = { x: 0, y: 0, w: 300, h: 400 }, lay = UI.layoutMenu(menu(40), r);
  assert.ok(lay.maxScroll > 0);
  assert.deepStrictEqual(UI.hitMenu(lay, 150, 5), { type: 'top' });
  assert.deepStrictEqual(UI.hitMenu(lay, 150, 395), { type: 'bottom' });
  const end = UI.layoutMenu(menu(40, { scroll: 99 }), r);
  assert.strictEqual(end.scroll, end.maxScroll, 'scroll clamped');
  assert.strictEqual(end.cells[end.cells.length - 1].index, 39, 'the last item is reachable');
}
// picking: half the menu area in the middle; a tap on it confirms, anywhere else (margins included) cancels
{
  const r = { x: 0, y: 0, w: 400, h: 600 };
  const plain = UI.layoutMenu(menu(9), r);
  assert.strictEqual(plain.pick, null);
  const lay = UI.layoutMenu(menu(9, { pick: { index: 4, desc: 'does things', hint: 'tap', t: 1 } }), r);
  const A = { w: plain.top.w * 0.96, h: plain.bottom.y - (plain.top.y + plain.top.h) };
  assert.ok(Math.abs(lay.pick.w * lay.pick.h - A.w * A.h / 2) < 1, 'half the menu area');
  assert.ok(Math.abs(lay.pick.x + lay.pick.w / 2 - (r.x + r.w / 2)) < 1 && Math.abs(lay.pick.y + lay.pick.h / 2 - (r.y + r.h / 2)) < 1, 'in the middle');
  assert.deepStrictEqual(UI.hitMenu(lay, ...centre(lay.pick)), { type: 'confirm', index: 4 });
  assert.deepStrictEqual(UI.hitMenu(lay, 2, r.h / 2), { type: 'cancel' });
  assert.deepStrictEqual(UI.hitMenu(lay, 200, 5), { type: 'cancel' }, 'the top margin cancels too');
  assert.strictEqual(UI.layoutMenu(menu(9, { pick: { index: 12 } }), r).pick, null, 'a pick past the items is ignored');
  // drawn with the label, the description and the hint (and nothing throws mid-way through the grow)
  for (const t of [0, 0.5, 1]) {
    const texts = [];
    const ctx = new Proxy({ measureText: s => ({ width: String(s).length * 7 }), createLinearGradient: () => ({ addColorStop() {} }), fillText: s => texts.push(String(s)) },
      { get: (o, k) => k in o ? o[k] : () => {}, set: () => true });
    UI.drawMenu(ctx, menu(9, { pick: { index: 4, desc: 'does things', hint: 'tap to choose · or not', t } }), r);
    if (t === 1) for (const s of ['✎', 'i4', 'does things', 'tap to choose', 'or not']) assert.ok(texts.includes(s), `drawn: ${s}`);
    assert.strictEqual(texts.filter(s => s === 'i4').length, 1, 'the picked entry is drawn once (grown, not in its place)');
  }
}
// which items take the pick step (client/app.js): moving to a menu or calling a function does; changing a parameter value
// (pv items: values, toggles, choices) and the 6-key keyboard's keys act at once
{
  const app = require('fs').readFileSync(require('path').join(__dirname, '..', 'client', 'app.js'), 'utf8');
  assert.ok(/const pv = \(label, fn, x\) => it\(label, fn, Object\.assign\(\{ param: true \}, x \|\| \{\}\)\);/.test(app), 'pv marks parameter items');
  assert.ok(/if \(S\.kb \|\| item\.param\) quiverRun\(menu, item\); else S\.pick = /.test(app), 'parameter items and keys skip the pick step');
  assert.ok(/values\.map\(v => pv\(/.test(app), 'value pickers are parameter items');
  for (const re of [/pv\(_t\('auto clear/, /const kind = k => pv\(/, /pv\(_t\('pad mode/, /pv\(_t\('auto sync/, /pv\(_t\('light \/ dark/, /l => pv\(l\.name/, /return pv\(`\$\{t\.label\}/])
    assert.ok(re.test(app), 'parameter item: ' + re);
  for (const re of [/it\(\('✎\\n' \+ _t\('draw'\)\), \(\) => openMenu\(drawMenu\)/, /it\(\('↶\\n' \+ _t\('undo'\)\), undoLocal/, /it\(\('🗑\\n' \+ _t\('remove'\)\)/])
    assert.ok(re.test(app), 'menu / function item keeps the pick step: ' + re);
}
console.log('menu.test: ok');
