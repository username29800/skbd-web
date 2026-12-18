// Client data storage model (client/store.js): cache-oriented (browser data) or file-oriented (an .sbml file of kind
// "client" whose location the browser keeps, read back by itself, downloadable with the save button).
// node test/store.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const X = require('../shared/exchange.js');
const mem = new Map();
globalThis.localStorage = { getItem: k => mem.has(k) ? mem.get(k) : null, setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) };
const ST = require('../client/store.js');

let n = 0;
const t = (name, fn) => { fn(); n++; console.log('ok ' + name); };

t('client data as .sbml: every item round-trips', () => {
  const items = { cfg: { mode: 'integrated', color: '#111111', shape: { kind: 'circle' } }, stash: { canvasId: 'c1', work: [{ lines: ['a+NEW:0,0,1,1,b64:AA=='] }], note: '<&"> 한글 ]]>' } };
  const text = ST.encode('mango4821', items);
  assert.ok(/^<\?xml/.test(text) && /<sbml [^>]*kind="client"/.test(text) && /<client instance="mango4821">/.test(text) && /<item key="cfg" type="json">/.test(text));
  assert.deepStrictEqual(ST.decode(text), items);
  const doc = X.decode(text); assert.strictEqual(doc.kind, 'client'); assert.strictEqual(doc.client.instance, 'mango4821');
  assert.deepStrictEqual(X.decode(X.encode(doc, 'skbd')).client.items, items, 'the JSON encoding carries the same');
  assert.deepStrictEqual(ST.decode(''), {}, 'a new, empty file: nothing yet');
});

t('a file that is not client data is refused', () => {
  const canvas = X.encode({ format: 'sbml', version: 1, kind: 'canvas', app: 'sboard', canvas: { id: 'c', base: { size: { w: 64, h: 64 }, order: [], segs: {} }, backup: [], history: [] }, sources: {} }, 'sbml');
  assert.throws(() => ST.decode(canvas), /not a client data file/);
  assert.throws(() => X.decode('<sbml format="sbml" version="1" kind="client" app="sboard"></sbml>'), /client document is incomplete/);
  assert.throws(() => X.decode('<sbml format="sbml" version="1" kind="client" app="sboard"><client><item key="cfg" type="json">{bad</item></client></sbml>'), /bad client item: cfg/);
});

t('a file read late: changes made here meanwhile are newer and stay', () => {
  assert.deepStrictEqual(ST.merge({ cfg: { a: 1 }, stash: { s: 1 } }, { cfg: { a: 2 }, stash: null }, new Set()), { cfg: { a: 1 }, stash: { s: 1 } }, 'nothing changed here: the file');
  assert.deepStrictEqual(ST.merge({ cfg: { a: 1 }, stash: { s: 1 } }, { cfg: { a: 2 }, stash: null }, new Set(['cfg', 'stash'])), { cfg: { a: 2 } }, 'changed (or cleared) here: this side');
});

(async () => {
  mem.clear();
  mem.set('sboard.cfg', JSON.stringify({ mode: 'synced' }));
  const s = ST.create({ prefix: '', instance: '', keys: { cfg: 'sboard.cfg', stash: 'sboard.stash' } });
  await s.ready;
  assert.strictEqual(s.model, 'cache'); assert.strictEqual(s.supported, false, 'no file access here (node)');
  assert.deepStrictEqual(s.get('cfg'), { mode: 'synced' });
  assert.strictEqual(s.set('stash', { w: 1 }), true); assert.strictEqual(mem.get('sboard.stash'), '{"w":1}');
  s.set('stash', null); assert.ok(!mem.has('sboard.stash'));
  assert.deepStrictEqual(s.info(), { model: 'cache', supported: false, state: 'ready', file: '', error: '' });
  // a stored "file" choice in a browser without file access falls back to the browser data
  mem.set('sboard.storage@mango4821', '"file"');
  const f = ST.create({ prefix: 'mango4821', instance: 'mango4821', keys: { cfg: 'sboard.cfg@mango4821' } });
  assert.strictEqual(f.model, 'cache');
  assert.strictEqual(ST.create({ cacheOnly: true, keys: {} }).supported, false, 'the ccws sketchboard keeps its data in the browser');
  console.log('ok cache-oriented: the items live in the browser data; no file access: cache only');

  // wiring
  const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  const app = read('client/app.js'), src = read('client/index.src.html'), server = read('server.js');
  assert.ok(src.indexOf('<script src="store.js">') > src.indexOf('../shared/exchange.js') && src.indexOf('<script src="store.js">') < src.indexOf('<script src="app.js">'), 'store.js loads before app.js');
  assert.ok(/STORE\.get\('cfg'\)/.test(app) && /STORE\.set\('cfg', cfg\)/.test(app) && /STORE\.set\('stash', \{/.test(app) && /STORE\.get\('stash'\)/.test(app), 'settings and temp buffer go through the store');
  assert.ok(!/lsGet\(CFG_KEY\)|lsSet\(STASH_KEY/.test(app), 'nothing left that bypasses it');
  assert.ok(/await STORE\.ready/.test(app) && /STORE\.reopen\(\)/.test(app) && /STORE\.download\(\)/.test(app), 'read before connecting, reopened on a tap, saved by download');
  assert.ok(/if \(doc\.kind === 'client'\) throw new SBError/.test(server), 'the server does not import client data');
  if (fs.existsSync(path.join(__dirname, '..', 'public', 'index.html'))) assert.ok(read('public/index.html').includes('/* store.js */'), 'the built pad has the store (run npm run build)');
  console.log('ok pad wiring');
  console.log(`store: ok (${n + 2})`);
})().catch(e => { console.error(e); process.exit(1); });
