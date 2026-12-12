// Hangul vector font + segmentation: node test/hangul.test.js
// The segmentation part needs a Korean TrueType font (SB_HANGUL_FONT or a system one); without it, it is skipped.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Ttf = require('../shared/ttf.js');
const H = require('../shared/hangul.js');

// decomposition
assert.deepStrictEqual(H.decompose('한'), { cho: 'ㅎ', jung: 'ㅏ', jong: 'ㄴ' });
assert.deepStrictEqual(H.decompose('뷁'), { cho: 'ㅂ', jung: 'ㅞ', jong: 'ㄺ' });
assert.deepStrictEqual(H.decompose('가'), { cho: 'ㄱ', jung: 'ㅏ', jong: '' });
assert.strictEqual(H.decompose('A'), null);
assert.strictEqual(H.JAMO.length, 51);

// tokens: 9 x 3, rows 1-3 / 7-9 merged per column, row 5 merged then halved -> 14
assert.strictEqual(H.NT, 14);
const N = 90, at = (c, r) => H.tokenAt(c, r, N); // x, y in px
assert.strictEqual(at(5, 5), 1); assert.strictEqual(at(45, 25), 2); assert.strictEqual(at(85, 29), 3);
assert.strictEqual(at(5, 35), 4); assert.strictEqual(at(85, 35), 6);
assert.strictEqual(at(10, 45), 7); assert.strictEqual(at(40, 45), 7); assert.strictEqual(at(50, 45), 8); assert.strictEqual(at(85, 45), 8);
assert.strictEqual(at(5, 55), 9); assert.strictEqual(at(85, 55), 11);
assert.strictEqual(at(5, 89), 12); assert.strictEqual(at(45, 60), 13); assert.strictEqual(at(89, 89), 14);
const has = (mask, ...t) => t.every(i => mask & 1 << i);
const groups = new Set(H.GROUPS);
const mask = (...t) => t.reduce((m, i) => m | 1 << i, 0);
assert.ok(groups.has(mask(1, 2)) && groups.has(mask(5, 7)) && groups.has(mask(5, 8)) && groups.has(mask(7, 8)) && groups.has(mask(8, 10)));
assert.ok(!groups.has(mask(1, 3)) && !groups.has(mask(4, 9)) && !groups.has(mask(6, 11))); // not adjacent
assert.ok(H.GROUPS.every(m => H.GROUPS.indexOf(m) >= 0 && (m & 1) === 0 && (m & ~0x7ffe) === 0));
assert.ok(has(mask(3, 6, 8, 11, 14), 3, 14));

// default layout and the vector font
const dl = H.defaultLayout('닭');
assert.deepStrictEqual(dl.parts.map(p => [p.jamo, p.role]), [['ㄷ', 'initial'], ['ㅏ', 'medial'], ['ㄺ', 'final']]);
for (const j of H.JAMO) { const g = H.glyphPolys(j); assert.ok(g && g.length, j); for (const pl of g) for (const [x, y] of pl) assert.ok(x >= -0.01 && x <= 10.01 && y >= -0.01 && y <= 10.01, j); }
const L = H.compose([dl, { char: ' ' }, { char: 'A' }, { char: '\n' }, H.defaultLayout('글')], { size: 50, x: 10, y: 20 });
assert.ok(L.polys.length > 8 && L.width >= 90 && L.height > 100 && !L.missing.length, JSON.stringify([L.width, L.height, L.missing]));
for (const pl of L.polys) for (const [x, y] of pl) assert.ok(x >= 10 && y >= 20 && x < 10 + L.width + 1 && y < 20 + L.height, `${x},${y}`);

// segmentation with a real font
const candidates = [process.env.SB_HANGUL_FONT, process.env.WINDIR && path.join(process.env.WINDIR, 'Fonts', 'malgun.ttf'),
  '/System/Library/Fonts/AppleSDGothicNeo.ttc', '/usr/share/fonts/truetype/nanum/NanumGothic.ttf'].filter(Boolean);
const file = candidates.find(f => fs.existsSync(f));
if (!file) { console.log('hangul: ok (segmentation skipped: no Korean TrueType font)'); process.exit(0); }
const S = H.createSegmenter(Ttf.parse(fs.readFileSync(file)));
const words = '한글가각의와닭흙읊쇄밟똠힣긔없';
let complete = 0;
for (const ch of words) {
  const r = S.segment(ch), d = H.decompose(ch);
  assert.deepStrictEqual(r.parts.map(p => p.of || p.jamo), [d.cho, d.jung, d.jong].filter(Boolean), ch);
  for (const p of r.parts) {
    assert.ok(p.box.every(v => v >= 0 && v <= 1) && p.box[2] > p.box[0] && p.box[3] > p.box[1], ch + JSON.stringify(p));
    if (p.matched) { assert.ok(p.tokens.length >= 2 && p.score >= 0.75, ch + JSON.stringify(p)); }
  }
  const all = r.parts.flatMap(p => p.tokens);
  assert.strictEqual(new Set(all).size, all.length, ch + ': a token used twice');
  if (r.complete) complete++;
}
assert.ok(complete >= words.length - 1, `complete ${complete}/${words.length}`);
// roles sit where they belong: the initial above / left of the final
const gak = S.segment('각');
assert.ok(gak.parts[0].box[1] < gak.parts[2].box[1], JSON.stringify(gak.parts));
// a jamo alone
assert.ok(S.segment('ㅘ').complete);
assert.throws(() => S.segment('A'), /not a Hangul/);
console.log(`hangul: ok (${path.basename(file)}: ${complete}/${words.length} complete)`);
