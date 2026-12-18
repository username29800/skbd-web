/* The display language (shared/i18n.js and its catalogs): every row has the primary languages, the secondary ones
   have every feature row, translations keep the placeholders, and every text the pages look up is in a catalog. */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const I18N = require('./i18n-env');
const C = require('../shared/ccws.js');
const Shapes = require('../shared/shapes.js');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const holes = s => (String(s).replace(/\{\{|\}\}/g, '').match(/\{\d+\}/g) || []).sort().join(',');
const plain = k => k.indexOf('\u0004') >= 0 ? k.slice(k.indexOf('\u0004') + 1) : k;
let n = 0;
const ok = msg => { n++; console.log('ok ' + msg); };

// the languages
assert.deepStrictEqual(I18N.PRIMARY, ['ko', 'ja', 'en', 'es']);
assert.deepStrictEqual(I18N.SECONDARY, ['fr', 'de', 'pt']);
for (const l of I18N.SECONDARY) assert.strictEqual(I18N.FALLBACK[l], 'en', `${l} falls back to English`);
assert.strictEqual(I18N.match('pt-BR'), 'pt'); assert.strictEqual(I18N.match('zh-CN'), null);
ok('seven languages: four full, three partial with an English fallback');

// the rows
const names = I18N.catalogs.map(c => c.name);
for (const want of ['i18n', 'i18n-pad', 'i18n-wspc', 'i18n-wspc-en', 'i18n-ccws', 'i18n-odcs', 'i18n-odcs-en', 'i18n-iiix', 'i18n-iiix-story', 'i18n-gas2', 'i18n-gas2-text']) assert.ok(names.includes(want), `catalog ${want} is loaded`);
const all = new Set();
for (const c of I18N.catalogs) {
  for (const k of c.keys) {
    all.add(k);
    const row = I18N.row(k);
    for (const l of I18N.PRIMARY) if (l !== row.src) assert.ok(row[l], `${c.name}: "${k}" has ${l}`);
    const sec = I18N.SECONDARY.filter(l => row[l] != null);
    assert.ok(sec.length === 0 || sec.length === 3, `${c.name}: "${k}" has all three secondary languages or none`);
    assert.strictEqual(row.feature, sec.length === 3);
    for (const l of I18N.LANGS.map(x => x.id)) {
      if (row[l] == null) continue;
      assert.strictEqual(holes(row[l]), holes(plain(k)), `${c.name}: "${k}" in ${l} keeps the placeholders`);
      for (const ch of '<>') assert.ok(plain(k).includes(ch) || !row[l].includes(ch), `${c.name}: "${k}" in ${l} adds no markup`);
    }
  }
}
ok(`${all.size} rows: primary languages complete, secondary languages all-or-none, placeholders and markup kept`);

// fallback and formatting
const prev = I18N.lang;
I18N.set('fr');
const nonFeature = [...all].find(k => !I18N.row(k).feature && I18N.row(k).src === 'ko');
assert.strictEqual(I18N.t(nonFeature), I18N.row(nonFeature).en, 'a French page shows the English text where French has none');
I18N.set('ja');
assert.strictEqual(I18N.t('{0} points', 3), I18N.row('{0} points').ja.replace('{0}', '3'));
assert.strictEqual(I18N.t('no such text {0} {{x}}', 1), 'no such text 1 {x}', 'unknown text shows as written');
I18N.set(prev);
ok('fallback to English, placeholders and braces');

// everything the pages look up is in a catalog
function used(file) {
  const src = read(file), out = [];
  const lit = q => q.slice(1, -1).replace(/\\n/g, '\n').replace(/\\'/g, "'").replace(/\\"/g, '"').replace(/\\u0004/g, '\u0004');
  for (const m of src.matchAll(/(?:\b_t|I18N\.t)\(\s*('(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*")/g)) out.push(lit(m[1]));
  for (const m of src.matchAll(/I18N\.tc\(\s*'([^']+)'\s*,\s*('(?:[^'\\\n]|\\.)*')/g)) out.push(m[1] + '\u0004' + lit(m[2]));
  for (const m of src.matchAll(/data-i18n(?:-title|-ph|-aria)?="([^"]*)"/g)) out.push(m[1].replace(/&amp;/g, '&').replace(/&quot;/g, '"'));
  return out;
}
const files = ['client/app.js', 'client/index.src.html', 'wspc/web/index.html', 'ccws/web/index.html', 'odcs/web/index.html', 'gas2/web/greeter.html']
  .concat(fs.readdirSync(path.join(ROOT, 'wspc/web')).filter(f => f.endsWith('.js')).map(f => 'wspc/web/' + f))
  .concat(fs.readdirSync(path.join(ROOT, 'ccws/web')).filter(f => f.endsWith('.js')).map(f => 'ccws/web/' + f))
  .concat(fs.readdirSync(path.join(ROOT, 'odcs/web')).filter(f => f.endsWith('.js')).map(f => 'odcs/web/' + f))
  .concat(fs.readdirSync(path.join(ROOT, 'iiix/web')).filter(f => f.endsWith('.js')).map(f => 'iiix/web/' + f))
  .concat(fs.readdirSync(path.join(ROOT, 'gas2/web')).filter(f => f.endsWith('.js')).map(f => 'gas2/web/' + f));
let count = 0;
for (const f of files) for (const k of used(f)) { count++; assert.ok(all.has(k), `${f}: "${k}" is in a catalog`); }
ok(`${count} texts looked up in ${files.length} files are all in a catalog`);

// the shared tables shown through the catalogs are feature text: the secondary languages have them too
const feature = k => { assert.ok(all.has(k), `"${k}" is in a catalog`); assert.ok(I18N.row(k).feature, `"${k}" is feature text`); };
for (const t of [C.KINDS, C.MAPOBJS]) for (const k in t) for (const f of ['label', 'verb']) if (t[k][f]) feature(t[k][f]);
for (const it of C.SHOP) if (it.label) feature(it.label);
for (const k in C.BOUNTY_TYPES) feature('bounty\u0004' + C.BOUNTY_TYPES[k]);
for (const k in C.SHAPES) feature('shape\u0004' + C.SHAPES[k]);
for (const k in Shapes.KINDS) { feature(Shapes.KINDS[k].label); for (const s of Shapes.KINDS[k].steps) feature(s); }
require('../shared/ui.js');
const UI = global.SBUI;
for (const m of UI.MOODS) { feature(m.label); feature(m.ko); }
for (const k in UI.ALTERS) feature(UI.ALTERS[k]);
{
  const src = read('client/app.js'), a = src.indexOf('const TOOLS = {'), body = src.slice(a, src.indexOf('};', a));
  for (const m of body.matchAll(/:\s*'((?:[^'\\]|\\.)*)'/g)) feature(m[1].replace(/\\'/g, "'"));
}
ok('ccws objects, shop, bounties and the pad\'s shapes, moods, accent effects and tools are feature text');

// odcs-web: every row of its catalogs is feature text, and the pages that show the companion load the catalog
for (const name of ['i18n-odcs', 'i18n-odcs-en']) { const c = I18N.catalogs.find(x => x.name === name); assert.ok(c.keys.every(k => I18N.row(k).feature), `every ${name} row has all six languages`); }
for (const f of ['wspc/web/index.html', 'odcs/web/index.html']) assert.ok(read(f).includes('/shared/i18n-odcs.js'), `${f} loads i18n-odcs`);
ok('odcs-web: its rows are feature text and both pages load its catalog');

// the pad (sboard core) is fully translated, the secondary languages included
const pad = I18N.catalogs.find(c => c.name === 'i18n-pad');
assert.ok(pad.keys.every(k => I18N.row(k).feature), 'every pad row has all six languages');
ok(`pad: ${pad.keys.length} rows in all seven languages`);

// wspc-web's launchers: the label and the short name (looked up with _t(short)) are feature text, and both pages load the
// catalog of the English-written workspace text
const launches = [...read('wspc/web/app.js').matchAll(/launch\('[^']*', _t\('([^']+)'\), '([^']+)'/g)];
assert.ok(launches.length >= 13, 'the launchers are found');
for (const m of launches) { feature(m[1]); feature(m[2]); }
for (const f of ['wspc/web/index.html', 'ccws/web/index.html']) assert.ok(read(f).includes('/shared/i18n-wspc-en.js'), `${f} loads i18n-wspc-en`);
ok(`wspc-web: ${launches.length} launchers and their short names are feature text`);

console.log(`i18n: ${n} tests passed`);
