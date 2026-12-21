/* gas2-mdl (greeter / authenticator screen service): the settings model, and on a running server the start screen of
   passwordless instances, the password screen of protected ones, the direct greeter page, the settings API, the
   assets and the cleanup when an instance ends. */
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const assert = require('assert');
const G = require('../gas2/server.js');

const ROOT = path.join(__dirname, '..');
const PORT = 24000 + Math.floor(Math.random() * 1000);
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let n = 0;
const ok = msg => { n++; console.log('ok ' + msg); };

/* ---------------- the settings model ---------------- */
function model() {
  assert.deepStrictEqual(G.DEFAULTS, { mode: 'system', palette: 'sboard', message: '', tips: true });
  const has = id => id === 'sboard' || id === 'ocean';
  let s = G.applySettings(G.DEFAULTS, { mode: 'dark', palette: 'ocean', message: '  hello  ', tips: false }, has);
  assert.deepStrictEqual(s, { mode: 'dark', palette: 'ocean', message: 'hello', tips: false });
  assert.deepStrictEqual(G.applySettings(s, {}, has), s, 'an empty change keeps everything');
  assert.deepStrictEqual(G.applySettings(Object.assign({ look: 'flat', skin: 'wood' }, s), {}, has), s, 'the look and the flat dashboard theme of older settings are dropped');
  for (const bad of [{ mode: 'dim' }, { palette: 'nope' }, { message: 3 }, { tips: 'yes' }, { message: 'x'.repeat(121) }]) {
    assert.throws(() => G.applySettings(G.DEFAULTS, bad, has), Error, JSON.stringify(bad).slice(0, 40));
  }
  ok('settings: mode, palette, greeting and tips are checked; an empty change keeps them');
}

/* ---------------- the server ---------------- */
async function start(env, data) {
  const p = spawn(process.execPath, [path.join(ROOT, 'server.js')], { env: Object.assign({}, process.env, { PORT, SB_DATA: data, SB_APPLY_MS: '0' }, env), stdio: ['ignore', 'pipe', 'inherit'] });
  for (let i = 0; i < 50; i++) { await sleep(100); try { await fetch(BASE + '/api/info'); return p; } catch (e) { /* not up yet */ } }
  return p;
}
const stop = p => new Promise(r => { p.once('exit', r); p.kill(); });
/** a fetch with a cookie jar: { status, type, text, json, cookie } */
function browser() {
  const jar = {};
  const call = async (method, url, opts) => {
    opts = opts || {};
    const headers = Object.assign({}, opts.headers);
    if (opts.body) headers['Content-Type'] = 'application/json';
    if (opts.inst) headers['X-SB-Instance'] = opts.inst;
    if (opts.top) headers['Sec-Fetch-Dest'] = 'document';
    const c = Object.keys(jar).map(k => k + '=' + jar[k]).join('; ');
    if (c) headers.Cookie = c;
    const r = await fetch(BASE + url, { method, headers, body: opts.body ? JSON.stringify(opts.body) : undefined, redirect: 'manual' });
    for (const sc of r.headers.getSetCookie ? r.headers.getSetCookie() : []) { const m = /^([^=]+)=([^;]*)/.exec(sc); if (m) jar[m[1]] = m[2]; }
    const type = r.headers.get('content-type') || '', text = await r.text();
    return { status: r.status, type, text, json: type.includes('json') ? JSON.parse(text) : null, cache: r.headers.get('cache-control') };
  };
  return { call, jar };
}
const bootOf = html => { const m = /<script id="gas2-boot" type="application\/json">([\s\S]*?)<\/script>/.exec(html); return m ? JSON.parse(m[1]) : null; };

async function server() {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-gas2-'));
  let p = await start({}, data);
  try {
    const A = browser(), B = browser();
    // the assets and the catalog are public
    for (const [u, type] of [['/gas2/web/greeter.js', 'javascript'], ['/gas2/web/greeter.css', 'text/css'], ['/shared/i18n-gas2.js', 'javascript']]) {
      const r = await A.call('GET', u);
      assert.strictEqual(r.status, 200, u); assert.ok(r.type.includes(type), `${u}: ${r.type}`);
    }
    assert.strictEqual((await A.call('GET', '/gas2/web/nope.js')).status, 404);
    ok('the greeter script, style and catalog are served');

    // the passwordless root: scripts, iframes and API clients go straight in; a browser opening it shows the start screen once
    let r = await A.call('GET', '/');
    assert.strictEqual(r.status, 200); assert.strictEqual(bootOf(r.text), null, 'a non-browser client gets the pad');
    r = await A.call('GET', '/', { top: true });
    assert.strictEqual(r.status, 200);
    let boot = bootOf(r.text);
    assert.ok(boot, 'a top-level browser load gets the greeter');
    assert.strictEqual(boot.code, null); assert.strictEqual(boot.locked, false); assert.strictEqual(boot.entered, true);
    assert.strictEqual(boot.settings.palette, 'sboard'); assert.strictEqual(r.cache, 'no-store');
    assert.ok(!('skins' in boot) && !('wspc' in boot), 'no flat dashboard themes, no workspace');
    assert.ok(Array.isArray(boot.themes), 'the custom colour themes for the theme menu');
    assert.ok(!r.text.includes('skins.css') && !r.text.includes('id="intro"') && !r.text.includes('lookBtn'), 'no flat look, no introduction panel');
    assert.strictEqual((await A.call('GET', '/gas2/web/skins.css')).status, 404);
    assert.ok(r.text.includes('/shared/i18n-gas2.js') && r.text.includes('/gas2/web/greeter.js'));
    r = await A.call('POST', '/gas2/api/start', { body: {} });
    assert.strictEqual(r.status, 200); assert.strictEqual(A.jar.sb_go_root, '1');
    r = await A.call('GET', '/', { top: true });
    assert.strictEqual(bootOf(r.text), null, 'after "start", the same browser session goes in');
    r = await B.call('GET', '/', { top: true });
    assert.ok(bootOf(r.text), 'another browser sees the start screen');
    ok('passwordless root: the start screen once per browser session, only for top-level loads');

    // the direct page
    r = await B.call('GET', '/gas2');
    boot = bootOf(r.text);
    assert.strictEqual(r.status, 200); assert.strictEqual(boot.direct, true); assert.strictEqual(boot.next, '/');
    ok('/gas2: the greeter on its own, going on to the pad');

    // settings: GET / POST, checked, per instance
    r = await A.call('GET', '/gas2/api/settings');
    assert.deepStrictEqual(r.json, G.DEFAULTS);
    r = await A.call('POST', '/gas2/api/settings', { body: { palette: 'ocean', message: 'Welcome to the lab', tips: false } });
    assert.strictEqual(r.status, 200); assert.strictEqual(r.json.palette, 'ocean'); assert.strictEqual(r.json.tips, false);
    assert.strictEqual((await A.call('POST', '/gas2/api/settings', { body: { mode: 'dim' } })).status, 400);
    assert.strictEqual((await A.call('POST', '/gas2/api/settings', { body: { palette: 'no-such-theme' } })).status, 400);
    boot = bootOf((await B.call('GET', '/gas2')).text);
    assert.strictEqual(boot.settings.palette, 'ocean'); assert.strictEqual(boot.settings.message, 'Welcome to the lab');
    ok('settings: the root changes its greeter, bad values are refused, every browser gets the new defaults');

    // an instance with a password: 401 greeter for every client until the login, then in
    const inst = (await A.call('POST', '/api/instances', { body: { name: 'Team A' } })).json.code;
    assert.ok(/^[a-z]+\d{4}$/.test(inst));
    r = await A.call('POST', `/api/instances/${inst}/password`, { body: { password: 'pw-1234' } });
    assert.strictEqual(r.status, 200);
    const C = browser();
    r = await C.call('GET', '/' + inst);
    assert.strictEqual(r.status, 401);
    boot = bootOf(r.text);
    assert.strictEqual(boot.code, inst); assert.strictEqual(boot.name, 'Team A'); assert.strictEqual(boot.locked, true); assert.strictEqual(boot.entered, false);
    assert.strictEqual(boot.settings.palette, 'sboard', 'each instance has its own greeter settings');
    assert.strictEqual((await C.call('POST', '/gas2/api/start', { body: { instance: inst } })).status, 401, 'no start without the password');
    assert.strictEqual((await C.call('GET', '/gas2/api/settings', { inst })).status, 401);
    r = await C.call('POST', '/api/login', { body: { instance: inst, password: 'pw-1234' } });
    assert.strictEqual(r.status, 200);
    r = await C.call('GET', '/' + inst, { top: true });
    assert.strictEqual(r.status, 200); assert.strictEqual(bootOf(r.text), null, 'logged in: no start screen on top of the password');
    r = await C.call('POST', '/gas2/api/settings', { inst, body: { mode: 'dark' } });
    assert.strictEqual(r.json.mode, 'dark');
    assert.strictEqual((await A.call('GET', '/gas2/api/settings')).json.mode, 'system', "the root's settings are its own");
    r = await C.call('GET', `/${inst}/gas2`);
    boot = bootOf(r.text);
    assert.strictEqual(r.status, 200); assert.strictEqual(boot.entered, true); assert.strictEqual(boot.next, `/${inst}`);
    assert.strictEqual((await C.call('GET', '/zzzz9999/gas2')).status, 404);
    ok('protected instance: the password screen for every client (401), its own settings, in after the login');

    // ending the instance drops its greeter settings
    const file = path.join(data, 'gas2', inst + '.json');
    assert.ok(fs.existsSync(file));
    r = await A.call('POST', `/api/instances/${inst}/term`, { body: { password: 'pw-1234' } });
    assert.strictEqual(r.status, 200);
    assert.ok(!fs.existsSync(file), 'the settings file is gone');
    assert.strictEqual((await A.call('POST', '/gas2/api/start', { body: { instance: inst } })).status, 410);
    ok('an ended instance: its greeter settings are dropped, "start" answers gone');

    // the display behind a root password shows the greeter, explaining why
    r = await A.call('POST', '/api/instances/root/password', { body: { password: 'root-pw' } });
    assert.strictEqual(r.status, 200);
    r = await browser().call('GET', '/display');
    assert.strictEqual(r.status, 401); assert.strictEqual(bootOf(r.text).purpose, 'display');
    r = await browser().call('GET', '/');
    assert.strictEqual(r.status, 401); assert.strictEqual(bootOf(r.text).locked, true);
    ok('root password: the display and the pad show the password screen');
  } finally { await stop(p); fs.rmSync(data, { recursive: true, force: true }); }
}

(async () => {
  model();
  await server();
  console.log(`gas2: ${n} ok`);
})().catch(e => { console.error(e); process.exit(1); });
