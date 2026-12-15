// wspc-web as an installable app (PWA): node test/pwa.test.js
// manifest, service worker and icons per page (/wspc, /<code>/wspc), served without a login; the worker and the
// registration script run here in a stand-in context.
'use strict';
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const vm = require('vm');
const assert = require('assert');

const ROOT = path.join(__dirname, '..');
const PORT = 21000 + Math.floor(Math.random() * 1000);
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const get = (url, opt) => fetch(BASE + url, Object.assign({ redirect: 'manual' }, opt));

/** width and height from a PNG's IHDR */
function pngSize(buf) {
  assert.ok(buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), 'PNG signature');
  assert.strictEqual(buf.slice(12, 16).toString('ascii'), 'IHDR');
  return [buf.readUInt32BE(16), buf.readUInt32BE(20)];
}

/** the committed icons are what tools/make-icons.js draws */
function iconsUpToDate() {
  const { FILES, draw } = require('../tools/make-icons.js');
  for (const [name, size, full] of FILES) {
    const f = path.join(ROOT, 'wspc', 'web', 'icons', name);
    assert.ok(fs.existsSync(f), name + ' is committed');
    assert.deepStrictEqual(pngSize(fs.readFileSync(f)), [size, size], name + ' size');
    assert.ok(draw(size, full).equals(fs.readFileSync(f)), name + ' matches tools/make-icons.js (run it again)');
  }
  // the maskable icon is opaque at its corners; the "any" icon is transparent there
  const zlib = require('zlib');
  const corner = name => { const b = fs.readFileSync(path.join(ROOT, 'wspc', 'web', 'icons', name)); let i = 8, idat = [];
    while (i < b.length) { const len = b.readUInt32BE(i), t = b.slice(i + 4, i + 8).toString('ascii'); if (t === 'IDAT') idat.push(b.slice(i + 8, i + 8 + len)); i += 12 + len; }
    return zlib.inflateSync(Buffer.concat(idat))[4]; }; // row 0: filter byte, then pixel 0's RGBA -> alpha at [4]
  assert.strictEqual(corner('icon-512.png'), 0);
  assert.strictEqual(corner('icon-maskable-512.png'), 255);
  assert.strictEqual(corner('apple-touch-icon.png'), 255);
  console.log('pwa icons: ok');
}

/** sw.js in a stand-in worker scope */
async function serviceWorker() {
  const src = fs.readFileSync(path.join(ROOT, 'wspc', 'web', 'sw.js'), 'utf8');
  const run = (swPath, netOK) => {
    const on = {}, fetched = [];
    const self = { location: new URL('http://h' + swPath), navigator: { language: 'ko-KR' }, clients: { claim: () => Promise.resolve() },
      skipWaiting: () => {}, addEventListener: (t, fn) => { on[t] = fn; } };
    vm.runInNewContext(src, { self, URL, Response, fetch: req => { fetched.push(req.url); return netOK ? Promise.resolve(new Response('page')) : Promise.reject(new TypeError('offline')); } });
    const fire = (url, init) => { let out = null; on.fetch({ request: Object.assign({ method: 'GET', mode: 'navigate', url: 'http://h' + url }, init), respondWith: p => { out = p; } }); return out; };
    return { on, fire, fetched };
  };
  const w = run('/wspc/sw.js', false);
  assert.ok(w.on.install && w.on.activate && w.on.fetch);
  for (const p of ['/wspc', '/wspc/']) {
    const r = await w.fire(p);
    assert.strictEqual(r.status, 503, 'offline page for ' + p);
    assert.match(await r.text(), /다시 시도/);
    assert.strictEqual(r.headers.get('cache-control'), 'no-store');
  }
  // everything else goes past the worker: the API, entry files, scripts, other pages, other methods, other origins
  for (const [url, init] of [['/wspc/api/ws/x/entries/y/raw'], ['/wspc/api/info', { mode: 'cors' }], ['/wspc/web/wm.js', { mode: 'no-cors' }],
    ['/'], ['/ccws'], ['/abcd1234/wspc'], ['/wspc', { method: 'POST' }]]) assert.strictEqual(w.fire(url, init), null, url);
  assert.strictEqual(w.on.fetch({ request: { method: 'GET', mode: 'navigate', url: 'http://other/wspc' }, respondWith: () => assert.fail('other origin') }), undefined);
  // online: the network's answer as it is (a login page, a 404…), nothing cached
  const on = run('/fig1234/wspc/sw.js', true);
  assert.strictEqual(await (await on.fire('/fig1234/wspc')).text(), 'page');
  assert.strictEqual(on.fire('/wspc'), null, 'an instance worker leaves the root page alone');
  assert.deepStrictEqual(on.fetched, ['http://h/fig1234/wspc']);
  assert.ok(!/\bcaches\.|cache\.put/.test(src), 'the worker keeps no cache');
  console.log('pwa service worker: ok');
}

/** pwa.js registers the page's own worker, only in a secure context */
function registration() {
  const src = fs.readFileSync(path.join(ROOT, 'wspc', 'web', 'pwa.js'), 'utf8');
  const run = (pathname, secure) => {
    const calls = [];
    const window = { isSecureContext: secure, addEventListener: () => assert.fail('waits for load only when not complete') };
    vm.runInNewContext(src, { window, location: { pathname }, document: { readyState: 'complete' }, console,
      navigator: { serviceWorker: { register: (u, o) => { calls.push([u, o.scope]); return Promise.resolve(); } } } });
    return calls;
  };
  assert.deepStrictEqual(run('/wspc', true), [['/wspc/sw.js', '/wspc']]);
  assert.deepStrictEqual(run('/wspc/', true), [['/wspc/sw.js', '/wspc']]);
  assert.deepStrictEqual(run('/fig1234/wspc', true), [['/fig1234/wspc/sw.js', '/fig1234/wspc']]);
  assert.deepStrictEqual(run('/wspc', false), [], 'plain http on a LAN address: no worker');
  assert.deepStrictEqual(run('/ccws', true), []);
  console.log('pwa registration: ok');
}

async function server() {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'sboard-pwa-'));
  const srv = spawn(process.execPath, [path.join(ROOT, 'server.js')], { env: Object.assign({}, process.env, { PORT, SB_DATA: data, SB_WSPC: '1' }), stdio: ['ignore', 'ignore', 'inherit'] });
  try {
    await sleep(700);
    const page = await get('/wspc');
    assert.strictEqual(page.status, 200);
    const html = await page.text();
    for (const s of ['<link rel="manifest" href="/wspc/manifest.webmanifest">', 'href="/wspc/web/icons/apple-touch-icon.png"', '<meta name="theme-color"', '<script src="/wspc/web/pwa.js"></script>'])
      assert.ok(html.includes(s), 'page has ' + s);

    const check = async (code) => {
      const base = (code ? '/' + code : '') + '/wspc';
      const r = await get(base + '/manifest.webmanifest');
      assert.strictEqual(r.status, 200, base + ' manifest');
      assert.match(r.headers.get('content-type'), /^application\/manifest\+json/);
      const m = await r.json();
      assert.strictEqual(m.start_url, base); assert.strictEqual(m.scope, base); assert.strictEqual(m.id, base);
      assert.strictEqual(m.display, 'standalone');
      assert.ok(m.name && m.short_name && m.theme_color && m.background_color);
      if (code) assert.ok(m.name.includes(code));
      const sizes = m.icons.map(i => i.sizes + ' ' + i.purpose);
      assert.ok(sizes.includes('192x192 any') && sizes.includes('512x512 any') && sizes.includes('512x512 maskable'));
      for (const i of m.icons) {
        const ir = await get(i.src);
        assert.strictEqual(ir.status, 200, i.src);
        assert.strictEqual(ir.headers.get('content-type'), 'image/png');
        assert.deepStrictEqual(pngSize(Buffer.from(await ir.arrayBuffer())), i.sizes.split('x').map(Number));
      }
      const sw = await get(base + '/sw.js');
      assert.strictEqual(sw.status, 200, base + ' sw.js');
      assert.match(sw.headers.get('content-type'), /^text\/javascript/);
      assert.strictEqual(sw.headers.get('service-worker-allowed'), base);
      assert.match(await sw.text(), /addEventListener\('fetch'/);
    };
    await check(null);
    assert.strictEqual((await get('/wspc/web/icons/apple-touch-icon.png')).status, 200);
    assert.strictEqual((await get('/wspc/web/icons/nope.png')).status, 404);
    assert.strictEqual((await get('/wspc/web/pwa.js')).status, 200);

    // an instance: its own app, named after it
    const code = (await get('/inst')).headers.get('location').slice(1);
    assert.match(code, /^[a-z]+\d{4}$/);
    const ih = await (await get(`/${code}/wspc`)).text();
    assert.ok(ih.includes(`<link rel="manifest" href="/${code}/wspc/manifest.webmanifest">`), 'instance page links its own manifest');
    await check(code);
    assert.strictEqual((await get('/zzz9999/wspc/manifest.webmanifest')).status, 404, 'no manifest for an instance that does not exist');
    assert.strictEqual((await get('/zzz9999/wspc/sw.js')).status, 404);

    // a password keeps the page behind the login, not the manifest, worker and icons (browsers fetch the manifest without cookies)
    const pw = await fetch(BASE + '/api/instances/root/password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'pw' }) });
    assert.strictEqual(pw.status, 200);
    assert.strictEqual((await get('/wspc')).status, 401);
    await check(null);
    const login = await fetch(BASE + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ instance: null, password: 'pw' }) });
    assert.strictEqual(login.status, 200);
    const cookie = login.headers.get('set-cookie').split(';')[0];
    assert.strictEqual((await get('/wspc', { headers: { cookie } })).status, 200, 'the session still opens the page');
    console.log('pwa server: ok');
  } finally { srv.kill(); await sleep(200); fs.rmSync(data, { recursive: true, force: true }); }
}

(async () => {
  iconsUpToDate();
  registration();
  await serviceWorker();
  await server();
  console.log('pwa: all ok');
})().catch(e => { console.error(e); process.exit(1); });
