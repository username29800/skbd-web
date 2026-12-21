/* Where the server listens (security default): this computer only unless --lan / SB_HOST / --host opens it.
   node test/listen.test.js */
'use strict';
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const assert = require('assert');

const ROOT = path.join(__dirname, '..');
const sleep = ms => new Promise(r => setTimeout(r, ms));
let n = 0;
const ok = msg => { n++; console.log('ok ' + msg); };

// the choice itself (server.js is required with a throwaway data folder; it does not listen when required)
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-listen-'));
process.env.SB_DATA = tmp;
const { listenHost } = require('../server.js');
assert.strictEqual(listenHost([], {}), null, 'default: this computer only');
for (const h of ['localhost', 'loopback', '127.0.0.1', ' ']) assert.strictEqual(listenHost([], { SB_HOST: h }), null, h);
assert.strictEqual(listenHost(['--lan'], {}), '0.0.0.0');
assert.strictEqual(listenHost([], { SB_HOST: 'lan' }), '0.0.0.0');
assert.strictEqual(listenHost([], { SB_HOST: '0.0.0.0' }), '0.0.0.0');
assert.strictEqual(listenHost(['--host', '192.168.0.12'], {}), '192.168.0.12');
assert.strictEqual(listenHost(['--host=10.0.0.5'], { SB_HOST: 'lan' }), '10.0.0.5', 'a flag wins over SB_HOST');
ok('the listen address: this computer by default; --lan, SB_HOST or --host open it');

// a running server
const lan = (() => { for (const l of Object.values(os.networkInterfaces())) for (const a of l || []) if ((a.family === 'IPv4' || a.family === 4) && !a.internal) return a.address; return null; })();
async function run(args, env) {
  const PORT = 25000 + Math.floor(Math.random() * 1000);
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-listen-'));
  const p = spawn(process.execPath, [path.join(ROOT, 'server.js')].concat(args), { env: Object.assign({}, process.env, { PORT, SB_DATA: data }, env), stdio: ['ignore', 'pipe', 'inherit'] });
  let out = ''; p.stdout.on('data', d => { out += d; });
  for (let i = 0; i < 50 && !out.includes('data      :'); i++) await sleep(100);
  const reach = async host => { try { return (await fetch(`http://${host}:${PORT}/api/info`)).status; } catch (e) { return 0; } };
  const r = { out, local: await reach('127.0.0.1'), lan: lan ? await reach(lan) : null };
  await new Promise(res => { p.once('exit', res); p.kill(); });
  fs.rmSync(data, { recursive: true, force: true });
  return r;
}
(async () => {
  let r = await run([], {});
  assert.ok(r.local > 0, 'this computer reaches it');
  if (lan) assert.strictEqual(r.lan, 0, `not reachable at ${lan}`);
  assert.ok(r.out.includes('this computer only') && r.out.includes('npm run start:lan'), 'the log says how to open it');
  assert.ok(r.out.includes('no root password yet') && r.out.includes('/gas2'), 'and to set the root password now');
  ok(`default: 127.0.0.1 answers${lan ? `, ${lan} does not` : ''}; the log says how to open it to the network`);
  r = await run(['--lan'], { SB_REQUIRE_ROOT_PW: '0' });
  assert.ok(r.local > 0);
  if (lan) { assert.ok(r.lan > 0, `reachable at ${lan}`); assert.ok(r.out.includes(`http://${lan}:`), 'the log lists the address other devices use'); }
  assert.ok(!r.out.includes('no root password yet'));
  ok(`--lan: every interface${lan ? `, ${lan} answers and is shown` : ''}`);
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`listen: ${n} ok`);
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
