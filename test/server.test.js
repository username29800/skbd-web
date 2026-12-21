// Integration test for the output server: node test/server.test.js
'use strict';
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const zlib = require('zlib');
const assert = require('assert');
const core = require('../shared/core.js');

const PORT = 18000 + Math.floor(Math.random() * 1000);
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'sboard-test-'));
const BASE = `http://127.0.0.1:${PORT}`;

function raster(w, h, rgba) {
  const r = core.blankRaster(w, h);
  for (let i = 0; i < w * h; i++) r.data.set(rgba, i * 4);
  return r;
}
function blobB64(r) { return core.b64encode(core.blobPack(r.w, r.h, zlib.deflateSync(Buffer.from(r.data.buffer)))); }
function decode(buf) {
  const u8 = new Uint8Array(buf); const { w, h } = core.blobHeader(u8);
  return { w, h, data: zlib.inflateSync(Buffer.from(u8.buffer, 8)) };
}
/**
 * Commit step 1 for the tests: commit / resize requests without an "approval" first ask for one with the body's version
 * (a refusal — e.g. 409 behind — is returned as the result). approval: null sends none.
 */
const COMMIT_URL = /\/(commit|resize)$/;
async function withApproval(url, body, send) {
  if (!COMMIT_URL.test(url) || !body || body.approval !== undefined) return null;
  const ap = await send(url.replace(COMMIT_URL, '/approval'), { version: body.version, instance: body.instance });
  if (ap.status !== 200) return ap;
  body.approval = ap.data.approval;
  return null;
}
async function api(method, url, body) {
  const refused = await withApproval(url, body, (u, b) => api('POST', u, b));
  if (refused) return refused;
  const r = await fetch(BASE + url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const ct = r.headers.get('content-type') || '';
  const data = ct.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer());
  return { status: r.status, data };
}
const L = (seg, op, params) => core.formatEntry(core.makeEntry(seg, op, params));

async function main() {
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: Object.assign({}, process.env, { PORT, SB_DATA: DATA, SB_REQUIRE_ROOT_PW: '0', SB_HIST_SIZE: '8', SB_KEEP: '3', SB_MAX_COMPRESS: '2', SB_APPROVAL_MS: '2000', SB_APPLY_MS: '0' }),
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  srv.stdout.on('data', d => process.env.VERBOSE && process.stdout.write(d));
  await new Promise(r => setTimeout(r, 600));
  try {
    let m = (await api('POST', '/api/canvases', { id: 't1', width: 200, height: 100 })).data;
    assert.strictEqual(m.version, 0);

    // NEW red 10x10 at 0,0 ; NEW blue 10x10 at 5,5 ; MRG
    const red = blobB64(raster(10, 10, [255, 0, 0, 255])), blue = blobB64(raster(10, 10, [0, 0, 255, 255]));
    let r = await api('POST', '/api/canvases/t1/commit', { version: 0, keep: 0, cursor: 3, entries: [
      L('a', 'NEW', [0, 0, 10, 10, 'b64:' + red]), L('b', 'NEW', [5, 5, 10, 10, 'b64:' + blue]), L('a', 'MRG', ['b']),
    ] });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    m = r.data;
    assert.deepStrictEqual(m.history.map(l => l.split(' = ')[0]), ['0:0', '0:1', '0:2']);
    assert.ok(m.history[0].includes('src:n'), 'stored line uses src token');
    const disp = (await api('GET', '/api/display')).data;
    assert.strictEqual(disp.canvasId, 't1'); // autoFlip on
    // display events by long polling (shared/feed.js): a reset with hello first, then a waiting poll woken by a flip
    let ev = (await api('GET', '/api/events')).data;
    assert.deepStrictEqual([ev.reset, ev.events, ev.hello.seq, typeof ev.hello.settings.autoFlip], [true, [], disp.seq, 'boolean'], 'first poll: reset + hello');
    const evWait = api('GET', `/api/events?after=${ev.seq}&epoch=${ev.epoch}&wait=1`), evT0 = Date.now();
    await new Promise(r => setTimeout(r, 100));
    assert.strictEqual((await api('POST', '/api/flip', { canvasId: 't1' })).status, 200);
    const ev2 = (await evWait).data;
    assert.ok(Date.now() - evT0 < 3000, 'answered on the flip');
    assert.deepStrictEqual(ev2.events.map(e => e.type), ['flip']);
    assert.strictEqual(ev2.events[0].data.canvasId, 't1');
    assert.strictEqual(ev2.seq, ev.seq + 1);
    const seg = disp.state.segs.a;
    assert.deepStrictEqual([seg.x, seg.y, seg.w, seg.h], [0, 0, 15, 15]);
    const img = decode((await api('GET', `/api/canvases/t1/src/${seg.src}`)).data);
    const px = (x, y) => Array.from(img.data.subarray((y * img.w + x) * 4, (y * img.w + x) * 4 + 4));
    assert.deepStrictEqual(px(0, 0), [255, 0, 0, 255]);
    assert.deepStrictEqual(px(7, 7), [0, 0, 255, 255]);
    assert.deepStrictEqual(px(14, 0), [0, 0, 0, 0]);

    // compression: commits may arrive gzip / deflate / br encoded; JSON answers are gzipped for clients that accept it
    const raw = (method, url, body, headers) => new Promise((resolve, reject) => {
      const rq = require('http').request(BASE + url, { method, headers }, rs => {
        const ch = []; rs.on('data', d => ch.push(d)); rs.on('end', () => resolve({ status: rs.statusCode, headers: rs.headers, body: Buffer.concat(ch) }));
      });
      rq.on('error', reject); rq.end(body);
    });
    const unz = r => JSON.parse((r.headers['content-encoding'] === 'gzip' ? zlib.gunzipSync(r.body) : r.body).toString('utf8'));
    await api('POST', '/api/canvases', { id: 'tz', width: 200, height: 100 }); // its own canvas: t1 stays at version 1
    for (const [enc, pack] of [['gzip', zlib.gzipSync], ['deflate', zlib.deflateSync], ['br', zlib.brotliCompressSync]]) {
      const v = (await api('GET', '/api/canvases/tz')).data.version;
      const ap = (await api('POST', '/api/canvases/tz/approval', { version: v })).data.approval;
      const green = blobB64(raster(40, 40, [0, 160, 0, 255]));
      // the ui snapshot's text makes the body compressible whatever the approval id (a deflated raster in base64 is not)
      const body = JSON.stringify({ version: v, keep: v, cursor: v + 1, approval: ap, entries: [L('z' + enc, 'NEW', [100, 50, 40, 40, 'b64:' + green])], ui: { hint: 'commit '.repeat(16) } });
      const zb = pack(Buffer.from(body));
      assert.ok(zb.length < body.length, enc);
      r = await raw('POST', '/api/canvases/tz/commit', zb, { 'Content-Type': 'application/json', 'Content-Encoding': enc, 'Accept-Encoding': 'gzip' });
      assert.strictEqual(r.status, 200, enc + ' ' + r.body);
      assert.strictEqual(unz(r).version, v + 1, `${enc}-encoded commit applied`);
      if (r.body.length >= 1024) assert.strictEqual(r.headers['content-encoding'], 'gzip', 'a large commit answer is gzipped');
    }
    const plain = await raw('GET', '/api/canvases/tz', null, {});
    assert.strictEqual(plain.headers['content-encoding'], undefined, 'no Accept-Encoding: plain');
    assert.strictEqual(JSON.parse(plain.body).id, 'tz');
    assert.strictEqual(Number(plain.headers['content-length']), plain.body.length);
    r = await raw('GET', '/api/canvases/tz', null, { 'Accept-Encoding': 'gzip, deflate' });
    assert.strictEqual(r.headers['content-encoding'], plain.body.length >= 1024 ? 'gzip' : undefined, 'sync answers are gzipped when large');
    assert.deepStrictEqual(unz(r), JSON.parse(plain.body));
    r = await raw('GET', '/', null, { 'Accept-Encoding': 'gzip' }); // the pad page: large text
    assert.strictEqual(r.headers['content-encoding'], 'gzip');
    assert.strictEqual(r.headers.vary, 'Accept-Encoding');
    assert.ok(zlib.gunzipSync(r.body).toString('utf8').includes('<title>sboard pad</title>'));
    assert.ok(r.body.length * 3 < zlib.gunzipSync(r.body).length, 'and much smaller');
    r = await raw('GET', '/api/settings', null, { 'Accept-Encoding': 'gzip' });
    assert.strictEqual(r.headers['content-encoding'], undefined, 'small answers stay plain');
    r = await raw('GET', `/api/canvases/t1/src/${seg.src}`, null, { 'Accept-Encoding': 'gzip' });
    assert.strictEqual(r.headers['content-encoding'], undefined, 'raster blobs are already compressed');
    r = await raw('POST', '/api/canvases/tz/approval', Buffer.from('{}'), { 'Content-Type': 'application/json', 'Content-Encoding': 'zstd' });
    assert.strictEqual(r.status, 415, 'unknown encodings are refused');
    r = await raw('POST', '/api/canvases/tz/approval', Buffer.from('not gzip'), { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' });
    assert.strictEqual(r.status, 400, 'a corrupt body is refused');
    assert.ok(/corrupt/.test(JSON.parse(r.body).error));

    {
    // batched commits: the entries go 24 at a time (commit/part, gzipped), the last batch commits them all as one
    await api('POST', '/api/canvases', { id: 'tb', width: 200, height: 100 });
    const dot = blobB64(raster(4, 4, [0, 0, 0, 255]));
    const many = [L('p', 'NEW', [0, 0, 4, 4, 'b64:' + dot])].concat(Array.from({ length: 59 }, (_, i) => L('p', 'POS', [i + 1, 2])));
    const gz = (url, body) => raw('POST', url, zlib.gzipSync(JSON.stringify(body)), { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' });
    const approve = async () => (await api('POST', '/api/canvases/tb/approval', { version: (await api('GET', '/api/canvases/tb')).data.version })).data.approval;
    let ap = await approve();
    r = await gz('/api/canvases/tb/commit/part', { approval: ap, part: 0, entries: many.slice(0, 25) });
    assert.strictEqual(r.status, 400, 'at most 24 lines per batch');
    r = await gz('/api/canvases/tb/commit/part', { approval: ap, part: 1, entries: many.slice(0, 24) });
    assert.ok(r.status === 400 && /out of order/.test(r.body), 'parts arrive in order');
    r = await gz('/api/canvases/tb/commit/part', { approval: 'nope', part: 0, entries: many.slice(0, 24) });
    assert.strictEqual(r.status, 409, 'only the current approval stages');
    for (let k = 0; k < 2; k++) {
      r = await gz('/api/canvases/tb/commit/part', { approval: ap, part: k, entries: many.slice(k * 24, (k + 1) * 24) });
      assert.strictEqual(r.status, 200, String(r.body));
      assert.deepStrictEqual([JSON.parse(r.body).staged, JSON.parse(r.body).lines], [k + 1, (k + 1) * 24]);
      await new Promise(res => setTimeout(res, 1200)); // SB_APPROVAL_MS is 2 s here: every part restarts the timeout
    }
    r = await gz('/api/canvases/tb/commit', { approval: ap, version: 0, keep: 0, cursor: 60, entries: many.slice(48), staged: 3 });
    assert.ok(r.status === 400 && /3 part\(s\) announced, 2 staged/.test(r.body), 'the staged count must match');
    r = await gz('/api/canvases/tb/commit', { approval: ap, version: 0, keep: 0, cursor: 60, entries: many.slice(48), staged: 2 });
    assert.strictEqual(r.status, 200, String(r.body));
    let tb = JSON.parse(r.body);
    assert.strictEqual(tb.version, 1, 'one commit, one version'); // (history is compacted to SB_HIST_SIZE here)
    const segP = (await api('GET', '/api/display')).data.state.segs.p;
    assert.deepStrictEqual([segP.x, segP.y], [59, 2]);
    // only the approval the parts were staged on can commit them (own canvas: the 60-entry commit may have continued tb elsewhere)
    await api('POST', '/api/canvases', { id: 'tc', width: 200, height: 100 });
    r = await api('POST', '/api/canvases/tc/commit', { version: 0, keep: 0, cursor: 1, entries: [L('q', 'NEW', [0, 0, 4, 4, 'b64:' + dot])] });
    assert.strictEqual(r.status, 200);
    const apC = (await api('POST', '/api/canvases/tc/approval', { version: 1 })).data.approval;
    r = await gz('/api/canvases/tc/commit/part', { approval: apC, part: 0, entries: [L('q', 'POS', [5, 5])] });
    assert.strictEqual(r.status, 200, String(r.body));
    const apOther = (await api('POST', '/api/canvases/tc/approval', { version: 1 })).data.approval; // queued behind apC
    r = await gz('/api/canvases/tc/commit', { approval: apOther, version: 1, keep: 1, cursor: 2, entries: [L('q', 'POS', [6, 6])], staged: 1 });
    assert.strictEqual(r.status, 409, 'only the current approval commits staged parts');
    r = await gz('/api/canvases/tc/commit', { approval: apC, version: 1, keep: 1, cursor: 3, entries: [L('q', 'POS', [7, 7])], staged: 1 });
    assert.strictEqual(r.status, 200, String(r.body));
    const tc = JSON.parse(r.body);
    assert.deepStrictEqual([tc.version, tc.cursor], [2, 3]);
    const segQ = (await api('GET', '/api/display')).data.state.segs.q;
    assert.deepStrictEqual([segQ.x, segQ.y], [7, 7], 'the staged line and the last batch both applied');
    }

    // SUB: cut blue square out of a
    r = await api('POST', '/api/canvases/t1/commit', { version: 1, keep: 3, cursor: 5, entries: [
      L('e', 'NEW', [0, 0, 10, 10, 'b64:' + blue]), L('a', 'SUB', ['e']),
    ] });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    const s2 = (await api('GET', '/api/display')).data.state.segs.a;
    const img2 = decode((await api('GET', `/api/canvases/t1/src/${s2.src}`)).data);
    assert.strictEqual(img2.data[3], 0, 'cut out');
    assert.strictEqual(img2.data[(12 * 15 + 12) * 4 + 3], 255, 'kept outside cutter');

    // undo (cursor move only), then branch-free overwrite truncates redo tail
    r = await api('POST', '/api/canvases/t1/commit', { version: 2, cursor: 3, entries: [] });
    assert.strictEqual(r.data.cursor, 3); assert.strictEqual(r.data.history.length, 5);
    r = await api('POST', '/api/canvases/t1/commit', { version: 3, keep: 3, cursor: 4, entries: [L('a', 'POS', [20, 20])] });
    assert.strictEqual(r.data.history.length, 4); assert.strictEqual(r.data.cursor, 4);

    // version conflict
    r = await api('POST', '/api/canvases/t1/commit', { version: 1, keep: 4, entries: [L('a', 'POS', [1, 1])] });
    assert.strictEqual(r.status, 409);
    // invalid entry rejected without changes
    r = await api('POST', '/api/canvases/t1/commit', { version: 4, keep: 4, entries: [L('zz', 'DEL', [])] });
    assert.strictEqual(r.status, 400);

    // the history buffer (HIST_SIZE=8 entries): when it is full it is compacted before the next entry goes in
    m = (await api('GET', '/api/canvases/t1')).data;
    let v = m.version;
    const put = async (entries, id) => {
      r = await api('POST', `/api/canvases/${id || 't1'}/commit`, { version: m.version, keep: m.backup.length + m.history.length, entries });
      assert.strictEqual(r.status, 200, JSON.stringify(r.data)); m = r.data; v = m.version; return m;
    };
    const fillTo = async n => { while (m.history.length < n) await put([L('a', 'POS', [m.history.length, 1])]); };
    await fillTo(8);
    assert.deepStrictEqual([m.compressCount, m.history.length], [0, 8], 'eight entries fill the buffer, no compaction yet');
    const moves = []; for (let k = 0; k < 6; k++) moves.push(L('a', 'POS', [k, k]));
    await put(moves); // the next entry: compaction first, the last 3 entries kept in the backup
    assert.strictEqual(m.compressCount, 1);
    assert.deepStrictEqual([m.backup.length, m.history.length, m.cursor], [3, 6, 9]);
    assert.deepStrictEqual(m.commits, [[0, 1], [1, 2], [2, 3], [3, 9]], 'the commits\' spans moved with the entries');
    assert.ok(m.history[0].startsWith('1:0 = '), m.history[0]);
    assert.ok(m.history.concat(m.backup).every(l => +l.split(' ')[0].split(':')[1] <= core.LIMITS.MAX_INDEX), 'indices stay within MAX_INDEX');
    const files = fs.readdirSync(path.join(DATA, 'canvases', 't1')).sort();
    assert.ok(files.includes('base.1.json') && !files.includes('base.0.json'), files.join());

    // rebase: undo into the backup buffer, then edit
    r = await api('POST', '/api/canvases/t1/commit', { version: v, cursor: 1, entries: [] }); v = r.data.version;
    r = await api('POST', '/api/canvases/t1/commit', { version: v, keep: 1, cursor: 2, entries: [L('a', 'POS', [99, 99])] });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    m = r.data; v = m.version;
    assert.strictEqual(m.compressCount, 2); assert.strictEqual(m.backup.length, 1); assert.strictEqual(m.history.length, 1);
    assert.deepStrictEqual(m.commits, [[0, 1], [1, 2]]);

    // next compaction exceeds MAX_COMPRESS=2 -> migrate to t1~1, here in the middle of a three-entry commit
    await fillTo(7);
    await put([L('a', 'POS', [5, 5]), L('a', 'POS', [6, 6]), L('n2', 'NEW', [0, 0, 10, 10, 'b64:' + red])]);
    assert.strictEqual(m.id, 't1~1'); assert.strictEqual(m.migratedFrom, 't1');
    assert.strictEqual(m.compressCount, 0);
    assert.deepStrictEqual([m.backup.length, m.history.length], [3, 2], 'the buffer filled after the first entry');
    assert.deepStrictEqual(m.commits, [[0, 1], [1, 2], [2, 5]], 'the cut commit starts in the backup and ends in the history');
    const st = (await api('GET', '/api/display')).data;
    assert.strictEqual(st.canvasId, 't1~1');
    assert.ok(st.state.segs.n2, 'entry after migration applied');
    r = await api('GET', `/api/canvases/t1~1/src/${st.state.segs.n2.src}`);
    assert.strictEqual(r.status, 200, 'pending blob carried to migrated canvas');

    // snippets
    r = await api('POST', '/api/snippets/sq', { canvasId: 't1~1', seg: 'a' }); assert.strictEqual(r.status, 201);
    r = await api('GET', '/api/snippets'); assert.strictEqual(r.data[0].name, 'sq');

    // canvas resize: recorded in the history as NEW tmp 1x1 / CSZ on tmp / DEL tmp (undoable, survives compaction + restart)
    let cv = (await api('GET', '/api/canvases/t1~1')).data;
    const size0 = [cv.width, cv.height], len0 = cv.backup.length + cv.history.length;
    r = await api('POST', '/api/canvases/t1~1/resize', { version: cv.version - 1, width: 300, height: 120 });
    assert.strictEqual(r.status, 409, 'stale version rejected');
    r = await api('POST', '/api/canvases/t1~1/resize', { version: cv.version, width: 20, height: 120 });
    assert.strictEqual(r.status, 400, 'too small rejected');
    r = await api('POST', '/api/canvases/t1~1/resize', { version: cv.version, width: 300, height: 120 });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    cv = r.data;
    assert.deepStrictEqual([cv.width, cv.height], [300, 120]);
    const tl = cv.backup.concat(cv.history), last3 = tl.slice(-3).map(l => core.parseEntry(l));
    assert.deepStrictEqual(last3.map(e => e.op), ['NEW', 'CSZ', 'DEL']);
    assert.ok(last3.every(e => e.seg === last3[0].seg), 'one temporary segment id carries the resize');
    assert.deepStrictEqual(last3[0].params.slice(0, 4), ['0', '0', '1', '1']);
    assert.deepStrictEqual(last3[1].params, ['300', '120']);
    assert.ok(tl.length === len0 + 3 || cv.compressCount > 0, 'three entries added (or compacted)');
    let fr = (await api('GET', '/api/display')).data;
    assert.deepStrictEqual([fr.canvasId, fr.width, fr.height], ['t1~1', 300, 120]);
    assert.ok(!Object.keys(fr.state.segs).includes(last3[0].seg), 'temporary segment is gone');
    // undo the three entries -> previous size, redo -> new size
    const end = cv.cursor;
    r = await api('POST', '/api/canvases/t1~1/commit', { version: cv.version, keep: tl.length, entries: [], cursor: end - 3 });
    assert.deepStrictEqual([r.data.width, r.data.height], size0, 'undo restores the size');
    r = await api('POST', '/api/canvases/t1~1/commit', { version: r.data.version, keep: tl.length, entries: [], cursor: end });
    assert.deepStrictEqual([r.data.width, r.data.height], [300, 120], 'redo applies it again');
    const listed = (await api('GET', '/api/canvases')).data.find(x => x.id === 't1~1');
    assert.deepStrictEqual([listed.width, listed.height], [300, 120], 'list shows the current size');

    // input-end instances: /inst creates + redirects, only the root instance drives the display, /term ends it
    let rr = await fetch(BASE + '/inst', { redirect: 'manual' });
    assert.strictEqual(rr.status, 302);
    const code = rr.headers.get('location').slice(1);
    assert.ok(/^[a-z]+\d{4}$/.test(code), 'food word + 4 digits: ' + code);
    rr = await fetch(BASE + '/' + code);
    assert.strictEqual(rr.status, 200); assert.ok((await rr.text()).includes('<canvas'), 'instance URL serves the pad');
    assert.strictEqual((await fetch(BASE + '/nosuch1234')).status, 404);
    const codes = new Set([code]);
    for (let i = 0; i < 30; i++) codes.add((await fetch(BASE + '/inst', { redirect: 'manual' })).headers.get('location').slice(1));
    assert.strictEqual(codes.size, 31, 'codes are unique among active instances');
    r = await api('POST', `/api/instances/${code}`, { name: 'side notes' });
    assert.strictEqual(r.data.name, 'side notes');
    const seq0 = (await api('GET', '/api/display')).data.seq;
    let ic = (await api('GET', '/api/canvases/t1~1')).data;
    r = await api('POST', '/api/canvases/t1~1/commit', { instance: code, version: ic.version, keep: ic.backup.length + ic.history.length, cursor: ic.backup.length + ic.history.length + 1,
      entries: [L('ix', 'NEW', [0, 0, 2, 2, 'b64:' + blobB64(raster(2, 2, [1, 2, 3, 255]))])] });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    assert.strictEqual((await api('GET', '/api/display')).data.seq, seq0, 'instance commits do not auto-flip the display');
    r = await api('POST', '/api/flip', { instance: code, canvasId: 't1~1' });
    assert.strictEqual(r.status, 403, 'instances cannot flip the display');
    rr = await fetch(BASE + `/${code}/term`);
    assert.strictEqual(rr.status, 200); assert.ok((await rr.text()).includes('sboard.'), 'term page clears local state');
    assert.strictEqual((await api('GET', `/api/instances/${code}`)).status, 410);
    assert.strictEqual((await fetch(BASE + '/' + code)).status, 404, 'ended instance URL is gone');
    r = await api('POST', '/api/canvases/t1~1/commit', { instance: code, version: r.data.version, keep: 0, entries: [], cursor: 0 });
    assert.strictEqual(r.status, 410, 'ended instance cannot commit');
    assert.strictEqual((await fetch(BASE + '/term')).status, 400, 'root instance cannot be ended');
    const left = (await api('GET', '/api/instances')).data;
    assert.ok(!left.find(i => i.code === code) && left.length === 30);

    // permissions: capabilities per instance, passwords (salted hash in data/cred/), sessions
    const call = async (method, url, o = {}) => {
      const refused = await withApproval(url, o.body, (u, b) => call('POST', u, Object.assign({}, o, { body: b })));
      if (refused) return refused;
      const headers = { 'Content-Type': 'application/json' };
      if (o.inst) headers['X-SB-Instance'] = o.inst;
      if (o.cookie) headers.Cookie = o.cookie;
      const res = await fetch(BASE + url, { method, headers, body: o.body ? JSON.stringify(o.body) : undefined, redirect: 'manual' });
      const ct = res.headers.get('content-type') || '';
      return { status: res.status, cookie: (res.headers.get('set-cookie') || '').split(';')[0], data: ct.includes('json') ? await res.json() : await res.text() };
    };
    const newInst = async () => (await fetch(BASE + '/inst', { redirect: 'manual' })).headers.get('location').slice(1);
    const A = await newInst(), B = await newInst();
    let w = await call('GET', '/api/whoami', { inst: A });
    assert.deepStrictEqual(w.data.caps, ['sync/read', 'sync/write', 'sys/segment', 'sys/canvas'], 'default caps: all but destructive');
    assert.strictEqual((await call('DELETE', '/api/canvases/t1', { inst: A })).status, 403, 'canvas delete needs sys/destructive');
    assert.strictEqual((await call('POST', `/api/instances/${B}/caps`, { inst: A, body: { caps: [] } })).status, 403, 'only root sets caps');
    r = await call('POST', `/api/instances/${A}/caps`, { body: { caps: ['sync/read', 'sync/write'] } });
    assert.deepStrictEqual(r.data.caps, ['sync/read', 'sync/write']);
    let pv = (await call('GET', '/api/canvases/t1~1', { inst: A })).data;
    const end1 = pv.backup.length + pv.history.length, segId = new core.CanvasModel(pv).current().order[0];
    r = await call('POST', '/api/canvases/t1~1/commit', { inst: A, body: { version: pv.version, keep: end1, cursor: end1 + 1, entries: [L('pz', 'NEW', [0, 0, 2, 2, 'b64:' + red])] } });
    assert.strictEqual(r.status, 403, 'NEW needs sys/segment'); assert.ok(/sys\/segment/.test(r.data.error));
    r = await call('POST', '/api/canvases/t1~1/resize', { inst: A, body: { version: pv.version, width: 400, height: 200 } });
    assert.strictEqual(r.status, 403, 'canvas resize needs sys/canvas');
    assert.ok(segId, 'a segment to move'); {
      r = await call('POST', '/api/canvases/t1~1/commit', { inst: A, body: { version: pv.version, keep: end1, cursor: end1 + 1, entries: [L(segId, 'POS', [3, 4])] } });
      assert.strictEqual(r.status, 200, 'moving a segment needs only sync/write: ' + JSON.stringify(r.data));
      r = await call('POST', '/api/canvases/t1~1/commit', { inst: A, body: { version: r.data.version, keep: end1 + 1, entries: [], cursor: end1 } });
      assert.strictEqual(r.status, 200, 'undoing a move needs only sync/write');
      r = await call('POST', '/api/canvases/t1~1/commit', { inst: A, body: { version: r.data.version, keep: end1 + 1, entries: [], cursor: end1 - 3 } });
      assert.strictEqual(r.status, 403, 'undoing past NEW / CSZ entries needs sys/segment / sys/canvas');
    }
    await call('POST', `/api/instances/${A}/caps`, { body: { caps: ['sync/write'] } });
    assert.strictEqual((await call('GET', '/api/canvases', { inst: A })).status, 403, 'listing needs sync/read');
    assert.strictEqual((await call('POST', '/api/canvases', { inst: A, body: { width: 100, height: 100 } })).status, 403, 'create needs sys/canvas');

    // password of an instance: set by itself, stored salted+hashed, needed to enter and to end
    r = await call('POST', `/api/instances/${A}/password`, { inst: A, body: { password: 'pa ss' } });
    assert.strictEqual(r.status, 200); assert.ok(r.data.protected); const cookA = r.cookie;
    assert.ok(/^sb_[a-z]+\d{4}=[0-9a-f]+$/.test(cookA), 'setting it keeps the setter logged in');
    const cred = JSON.parse(fs.readFileSync(path.join(DATA, 'cred', A + '.json'), 'utf8'));
    assert.ok(cred.salt && cred.hash && !JSON.stringify(cred).includes('pa ss'), 'only salt + hash stored');
    assert.strictEqual((await call('GET', '/api/whoami', { inst: A })).status, 401, 'no session -> 401');
    assert.strictEqual((await call('GET', '/' + A)).status, 401, 'entering shows the login page');
    assert.strictEqual((await call('GET', '/' + A, { cookie: cookA })).status, 200);
    assert.strictEqual((await call('POST', '/api/login', { body: { instance: A, password: 'nope' } })).status, 401);
    r = await call('POST', '/api/login', { body: { instance: A, password: 'pa ss' } });
    assert.strictEqual(r.status, 200); assert.ok(r.cookie.startsWith('sb_' + A + '='));
    assert.strictEqual((await call('GET', '/api/whoami', { inst: A, cookie: r.cookie })).status, 200);
    assert.strictEqual((await call('GET', `/${A}/term`)).status, 401, 'ending a protected instance asks for its password');
    assert.strictEqual((await call('POST', `/api/instances/${A}/term`, { body: { password: 'nope' } })).status, 401);
    assert.strictEqual((await call('POST', `/api/instances/${A}/term`, { inst: B, body: { force: true } })).status, 401, 'force needs sys/destructive');
    assert.strictEqual((await call('POST', `/api/instances/${A}/term`, { body: { password: 'pa ss' } })).status, 200);
    assert.ok(!fs.existsSync(path.join(DATA, 'cred', A + '.json')), 'cred file removed with the instance');
    // force end by root (sys/destructive) without the password
    await call('POST', `/api/instances/${B}/password`, { body: { password: 'x' } });
    assert.strictEqual((await call('POST', `/api/instances/${B}/term`, { body: { force: true } })).status, 200, 'root forces the end');

    // default caps for new instances, set from root
    r = await call('POST', '/api/settings', { body: { instanceCaps: ['sync/read'] } });
    assert.deepStrictEqual(r.data.instanceCaps, ['sync/read']);
    const C = await newInst();
    assert.deepStrictEqual((await call('GET', '/api/whoami', { inst: C })).data.caps, ['sync/read']);
    assert.strictEqual((await call('POST', '/api/settings', { inst: C, body: { autoFlip: true } })).status, 403, 'settings are root only');
    await call('POST', '/api/settings', { body: { instanceCaps: ['sync/read', 'sync/write', 'sys/segment', 'sys/canvas'] } });

    // colour-theme presets: moods, effects, custom presets made by any screen, deleted by their creator or the root
    r = await call('GET', '/api/themes');
    assert.deepStrictEqual(r.data.moods.map(m => m.id), ['warm', 'cool', 'creative', 'calm', 'clean']);
    assert.deepStrictEqual(r.data.alters, ['flat', 'lift', 'deep', 'glow', 'shift', 'soft']);
    assert.deepStrictEqual(r.data.presets, []);
    const mine = { label: 'Night lab', mood: 'creative', accent: '#E0368A', alter: 'glow', secondary: '#5a4a96', point: '#22d3ee' };
    r = await call('POST', '/api/themes', { inst: C, body: mine });
    assert.strictEqual(r.status, 201); assert.ok(/^my-/.test(r.data.id)); assert.strictEqual(r.data.accent, '#e0368a'); assert.strictEqual(r.data.creator, C);
    const tid = r.data.id;
    assert.strictEqual((await call('POST', '/api/themes', { body: Object.assign({}, mine, { mood: 'loud' }) })).status, 400, 'unknown mood');
    assert.strictEqual((await call('POST', '/api/themes', { body: Object.assign({}, mine, { accent: 'pink' }) })).status, 400, 'bad colour');
    r = await call('POST', '/api/themes', { body: Object.assign({}, mine, { label: 'Root one', mood: 'warm' }) });
    const rid = r.data.id; assert.strictEqual(r.data.creator, null);
    assert.deepStrictEqual((await call('GET', '/api/themes')).data.presets.map(t => t.id), [tid, rid]);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(DATA, 'themes.json'))).presets.map(t => t.label), ['Night lab', 'Root one'], 'kept on disk');
    assert.strictEqual((await call('DELETE', `/api/themes/${rid}`, { inst: C })).status, 403, 'not its creator');
    assert.strictEqual((await call('DELETE', '/api/themes/sboard')).status, 403, 'built-in presets stay');
    assert.strictEqual((await call('DELETE', '/api/themes/my-nope')).status, 404);
    assert.strictEqual((await call('DELETE', `/api/themes/${tid}`, { inst: C })).status, 200, 'its creator deletes it');
    assert.strictEqual((await call('DELETE', `/api/themes/${rid}`)).status, 200, 'the root deletes it');
    assert.deepStrictEqual((await call('GET', '/api/themes')).data.presets, []);

    // display lock off without a root password
    assert.strictEqual((await call('GET', '/display')).status, 200);
    assert.strictEqual((await call('GET', '/api/info')).data.displayLocked, false);
    // root password: everything without an instance needs the root session, the display included (forced lock)
    let ev0 = (await call('GET', '/api/events')).data;
    const lockWait = call('GET', `/api/events?after=${ev0.seq}&epoch=${ev0.epoch}&wait=1`), lockT0 = Date.now();
    await new Promise(r => setTimeout(r, 100));
    r = await call('POST', '/api/instances/root/password', { body: { password: 'rootpw' } });
    const cookR = r.cookie;
    assert.strictEqual((await lockWait).status, 200);
    assert.ok(Date.now() - lockT0 < 3000, 'a root password answers the waiting display polls at once (they ask again and meet the lock)'); assert.ok(cookR.startsWith('sb_root='));
    assert.strictEqual((await call('GET', '/api/canvases')).status, 401);
    assert.strictEqual((await call('GET', '/')).status, 401);
    r = await call('GET', '/display');
    assert.strictEqual(r.status, 401, 'display page locked');
    assert.ok(String(r.data).includes('id="gas2-boot"') && String(r.data).includes('"purpose":"display"'), 'the gas2-mdl logon screen (display purpose) instead of the display');
    assert.strictEqual((await call('GET', '/api/display')).status, 401, 'front buffer locked');
    assert.strictEqual((await call('GET', '/api/events')).status, 401, 'events locked');
    const shownSrc = Object.values((await call('GET', '/api/display', { cookie: cookR })).data.state.segs)[0].src;
    const frontId = (await call('GET', '/api/display', { cookie: cookR })).data.canvasId;
    assert.strictEqual((await call('GET', `/api/canvases/${encodeURIComponent(frontId)}/src/${shownSrc}`)).status, 401, 'sources locked');
    assert.strictEqual((await call('GET', `/api/canvases/${encodeURIComponent(frontId)}/src/${shownSrc}`, { inst: C })).status, 200, 'an instance with sync/read still reads sources');
    r = await call('GET', '/api/info');
    assert.deepStrictEqual([r.data.displayLocked, r.data.front], [true, null], 'info hides the front buffer');
    assert.strictEqual((await call('GET', '/display', { cookie: cookR })).status, 200, 'root session opens the display');
    // about pages: public even with a root password, links rewritten to the clean paths, file names redirect
    const aboutFiles = { '/about': 'index.html', '/about/manual': 'user-manual.html', '/about/recommend': 'use-cases.html' };
    for (const [url, file] of Object.entries(aboutFiles)) {
      for (const u of [url, url + '/']) {
        r = await call('GET', u);
        assert.strictEqual(r.status, 200, u);
        const title = /<title>[^<]*/.exec(fs.readFileSync(path.join(__dirname, '..', 'about', file), 'utf8'))[0];
        assert.ok(r.data.includes(title), `${u} serves ${file}`);
        assert.ok(!/href="(index|user-manual|use-cases)\.html/.test(r.data), `${u}: links point at clean paths`);
      }
      r = await call('GET', '/about/' + file);
      assert.deepStrictEqual([r.status, (await fetch(BASE + '/about/' + file, { redirect: 'manual' })).headers.get('location')], [301, url]);
    }
    assert.ok((await call('GET', '/about/recommend')).data.includes('href="/about/manual"'));
    assert.strictEqual((await call('GET', '/about/other')).status, 404);
    // their colour scheme and screenshots: public, and the clean paths point at them absolutely
    const idx = (await call('GET', '/about')).data;
    assert.ok(idx.includes('href="/about/sboard-theme.css"') && idx.includes('src="/about/sboard-theme.js"') && idx.includes('src="/about/img/feat-pad.webp"'));
    for (const [p, type] of [['/about/sboard-theme.css', 'text/css'], ['/about/sboard-theme.js', 'text/javascript'], ['/about/img/feat-pad.webp', 'image/webp']]) {
      const r2 = await fetch(BASE + p);
      assert.strictEqual(r2.status, 200, p); assert.ok(r2.headers.get('content-type').startsWith(type), p);
      if (type === 'image/webp') assert.strictEqual(Buffer.from(await r2.arrayBuffer()).toString('ascii', 8, 12), 'WEBP');
    }
    assert.strictEqual((await call('GET', '/about/img/nope.webp')).status, 404);
    assert.strictEqual((await call('GET', '/about/make-shots.js')).status, 404, 'only the assets are served');
    assert.strictEqual((await call('GET', '/api/display', { cookie: cookR })).status, 200);
    assert.strictEqual((await call('GET', '/api/canvases', { cookie: cookR })).status, 200);
    assert.strictEqual((await call('POST', '/api/instances/root/password', { inst: C, body: { password: null } })).status, 403);
    r = await call('POST', '/api/instances/root/password', { cookie: cookR, body: { password: null } });
    assert.strictEqual(r.status, 200); assert.ok(!fs.existsSync(path.join(DATA, 'cred', 'root.json')));
    assert.strictEqual((await call('GET', '/api/canvases')).status, 200);

    // ---- session mode (skbd-session) ----
    const other = (await call('POST', '/api/canvases', { body: { id: 'other', width: 100, height: 100 } })).data.id;
    assert.strictEqual((await call('POST', '/api/settings', { inst: await newInst(), body: { sessionMode: true } })).status, 403, 'only root switches modes');
    assert.strictEqual((await call('POST', '/api/roles', { body: { name: 'x' } })).status, 403, 'roles need session mode');
    assert.strictEqual((await call('POST', '/api/settings', { body: { sessionMode: true } })).data.sessionMode, true);
    const P = (await call('POST', '/api/instances', { body: { name: 'lead' } })).data.code;
    const K = (await call('POST', '/api/instances', { body: { parent: P } })).data.code;
    assert.strictEqual((await call('GET', '/api/instances/' + K)).data.parent, P);
    r = await call('GET', '/api/whoami', { inst: P });
    assert.deepStrictEqual([r.data.caps, r.data.scope, r.data.sessionMode], [[], [], true], 'no role = nothing');
    assert.strictEqual((await call('GET', '/api/canvases', { inst: P })).status, 403);
    // build: commits merge add-only, the override adds / removes, root masks nothing
    let tags = (await call('GET', '/api/roles')).data;
    assert.ok(tags.some(t => t.id === 'cap:sync/read') && tags.some(t => t.id === 'canvas:t1'));
    r = await call('POST', '/api/roles/preview', { body: { commits: [['cap:sync/read'], ['cap:sync/write', 'canvas:t1']], override: { add: { caps: ['sys/destructive', 'sys/segment'] }, remove: { caps: ['sync/write'] } } } });
    assert.deepStrictEqual(r.data.role, { caps: ['sync/read', 'sys/segment', 'sys/destructive'], scope: ['t1'] });
    r = await call('POST', '/api/roles', { body: { name: 'editor', commits: [['cap:sync/read', 'cap:sync/write', 'cap:sys/destructive', 'canvas:t1']] } });
    assert.strictEqual(r.status, 201); assert.strictEqual(r.data.id, 'root_editor');
    assert.ok(fs.existsSync(path.join(DATA, 'cred', 'role', 'presets', 'root_editor.json')));
    // only a direct parent assigns: root -> P, P -> K; K cannot assign to P
    assert.strictEqual((await call('POST', `/api/instances/${P}/role`, { inst: K, body: { role: 'root_editor' } })).status, 403);
    r = await call('POST', `/api/instances/${P}/role`, { body: { role: 'root_editor' } });
    assert.strictEqual(r.status, 200); assert.ok(fs.existsSync(path.join(DATA, 'cred', 'role', P + '.json')));
    r = await call('GET', '/api/canvases', { inst: P });
    assert.deepStrictEqual(r.data.map(c => c.id).sort(), ['t1', 't1~1'], 'scope filters the canvas list (t1~1 counts as t1)');
    assert.strictEqual((await call('GET', '/api/canvases/' + other, { inst: P })).status, 403, 'outside the scope');
    // P's own preset is masked by P's role: sys/canvas and canvas:* are dropped
    r = await call('POST', '/api/roles', { inst: P, body: { name: 'helper', commits: [['cap:sync/read', 'cap:sys/canvas', 'canvas:*']] } });
    assert.strictEqual(r.data.id, 'lead_helper');
    assert.deepStrictEqual([r.data.caps, r.data.scope, r.data.dropped.caps], [['sync/read'], ['t1'], ['sys/canvas']]);
    // assignment masks again: root_editor given by P stays within P's role
    r = await call('POST', `/api/instances/${K}/role`, { inst: P, body: { role: 'lead_helper' } });
    assert.deepStrictEqual([r.data.role.caps, r.data.role.scope, r.data.role.by], [['sync/read'], ['t1'], P]);
    // sys/destructive: create / end direct children only
    const K2 = (await call('POST', '/api/instances', { inst: P })).data.code;
    assert.strictEqual((await call('GET', '/api/instances/' + K2)).data.parent, P);
    assert.strictEqual((await call('POST', '/api/instances', { inst: K })).status, 403, 'K lacks sys/destructive');
    assert.strictEqual((await call('POST', `/api/instances/${P}/term`, { inst: P })).status, 403, 'not its own parent');
    assert.strictEqual((await call('POST', `/api/instances/${K2}/term`, { inst: K, body: { force: true } })).status, 403);
    // visibility: K sees P only by name; P sees K in full
    r = await call('GET', '/api/instances', { inst: K });
    assert.ok(!('role' in r.data.find(i => i.code === P)) && 'role' in r.data.find(i => i.code === K));
    // delegation: P hands K2 to K; cycles refused; root sees everything
    assert.strictEqual((await call('POST', `/api/instances/${P}/parent`, { body: { parent: K } })).status, 400, 'no cycles');
    assert.strictEqual((await call('POST', `/api/instances/${K2}/parent`, { inst: P, body: { parent: K } })).data.parent, K);
    assert.strictEqual((await call('POST', `/api/instances/${K2}/parent`, { inst: P, body: { parent: P } })).status, 403, 'no longer P\'s child');
    // snippets: own store, children's visible, publish with comment, public = normal-mode store
    assert.strictEqual((await call('POST', '/api/snippets/kdot', { inst: K, body: { b64: blobB64(raster(2, 2, [1, 2, 3, 255])) } })).status, 403, 'K lacks sync/write');
    r = await call('POST', '/api/snippets/pdot', { inst: P, body: { b64: blobB64(raster(2, 2, [1, 2, 3, 255])) } });
    assert.deepStrictEqual([r.status, r.data.store], [201, P]);
    assert.ok(fs.existsSync(path.join(DATA, 'snippets', P, 'pdot.bin')));
    assert.ok(!(await call('GET', '/api/snippets', { inst: K })).data.some(s => s.name === 'pdot'), 'a child does not see its parent\'s store');
    assert.ok((await call('GET', '/api/snippets')).data.some(s => s.name === 'pdot' && s.store === P), 'root sees every direct child');
    assert.strictEqual((await call('POST', '/api/snippets/pdot', { inst: P, body: { store: 'public', b64: blobB64(raster(1, 1, [0, 0, 0, 255])) } })).status, 403);
    r = await call('POST', '/api/snippets/pdot/publish', { inst: P, body: { comment: 'blue dot', as: 'dot' } });
    assert.strictEqual(r.status, 201);
    r = await call('GET', '/api/snippets', { inst: K });
    assert.deepStrictEqual(r.data.filter(s => s.name === 'dot').map(s => [s.store, s.comment, s.by]), [['public', 'blue dot', P]]);
    assert.strictEqual((await call('GET', '/api/snippets/dot?store=public', { inst: K })).status, 200);
    assert.strictEqual((await call('GET', `/api/snippets/pdot?store=${P}`, { inst: K })).status, 403);
    // end: K's role space and store go, its child falls back to the root
    assert.strictEqual((await call('POST', `/api/instances/${K}/term`, { inst: P })).status, 200);
    assert.ok(!fs.existsSync(path.join(DATA, 'cred', 'role', K + '.json')), 'role space released');
    assert.strictEqual((await call('GET', '/api/instances/' + K2)).data.parent, null, 'orphan falls back to the root');
    // a scoped instance that creates a canvas gets it in scope
    r = await call('POST', `/api/instances/${P}/role`, { body: { role: 'root_editor' } });
    await call('POST', '/api/roles', { body: { name: 'maker', commits: [['root_editor', 'cap:sys/canvas']] } });
    await call('POST', `/api/instances/${P}/role`, { body: { role: 'root_maker' } });
    const made = (await call('POST', '/api/canvases', { inst: P, body: { id: 'pmade', width: 100, height: 100 } })).data.id;
    assert.deepStrictEqual((await call('GET', '/api/whoami', { inst: P })).data.scope, ['pmade', 't1']);
    assert.strictEqual((await call('DELETE', '/api/canvases/' + made, { inst: P })).status, 200);
    assert.deepStrictEqual((await call('GET', '/api/whoami', { inst: P })).data.scope, ['t1'], 'deleted canvas leaves the scope');
    // back to normal mode: capabilities again, the public store is the plain store
    await call('POST', '/api/settings', { body: { sessionMode: false } });
    assert.strictEqual((await call('GET', '/api/canvases', { inst: K2 })).status, 200, 'normal-mode caps apply again');
    assert.ok((await call('GET', '/api/snippets', { inst: K2 })).data.some(s => s.name === 'dot'));
    assert.strictEqual((await call('DELETE', '/api/roles/root_maker')).status, 403);

    // commit = 1. check the head, 2. refused while behind, 3. send the entries
    let head = (await call('GET', '/api/canvases/other/head')).data;
    assert.deepStrictEqual([head.id, head.migratedTo], ['other', null]);
    const v0 = head.version, hl0 = head.length;
    const dot = (id) => [L(id, 'NEW', [1, 1, 2, 2, 'b64:' + blobB64(raster(2, 2, [9, 9, 9, 255]))])];
    r = await call('POST', '/api/canvases/other/commit', { body: { version: v0, keep: head.length, entries: dot('hA'), cursor: head.length + 1 } });
    assert.strictEqual(r.status, 200, 'pad A was up to date');
    head = (await call('GET', '/api/canvases/other/head')).data;
    assert.deepStrictEqual([head.version, head.length], [v0 + 1, hl0 + 1], 'the head moved on');
    r = await call('POST', '/api/canvases/other/commit', { body: { version: v0, keep: head.length - 1, entries: dot('hB'), cursor: head.length } });
    assert.strictEqual(r.status, 409, 'pad B is behind: refused until it fetches');
    assert.strictEqual(r.data.code, 'behind', 'refused at step 1: no approval for a pad that is behind');
    assert.strictEqual((await call('GET', '/api/canvases/other/head', { inst: await newInst() })).status, 200, 'readable with sync/read');

    // approvals: openSyncCurrent queue, only validSyncHead commits, timeout (SB_APPROVAL_MS = 2 s in this test)
    const sleep = ms => new Promise(res => setTimeout(res, ms));
    const approve = async (o) => (await call('POST', '/api/canvases/other/approval', Object.assign({ body: { version: head.version } }, o))).data;
    const send = (approval, id, o) => call('POST', '/api/canvases/other/commit', Object.assign({ body: { version: head.version, keep: head.length, entries: dot(id), cursor: head.length + 1, approval } }, o));
    const refresh = async () => { head = (await call('GET', '/api/canvases/other/head')).data; };
    await refresh();
    for (let k = 0; k < 3; k++) await call('GET', '/api/canvases/other/head');
    let a1 = await approve();
    assert.ok(/^\d{13}-[A-Za-z0-9_-]{12}$/.test(a1.approval), 'timestamp + random string: ' + a1.approval);
    assert.strictEqual(a1.queue, 1, 'GET head issues no approvals');
    r = await send(null, 'q0');
    assert.deepStrictEqual([r.status, r.data.code], [409, 'approval'], 'a commit needs an approval id');
    assert.match(r.data.error, /needs an approval id/);
    let a2 = await approve();
    assert.strictEqual(a2.queue, 2, 'queued behind a1');
    r = await send(a2.approval, 'q1');
    assert.deepStrictEqual([r.status, r.data.code], [409, 'approval'], 'a2 is not validSyncHead');
    assert.match(r.data.error, /another commit holds/);
    r = await send(a2.approval, 'q1');
    assert.match(r.data.error, /unknown or timed out/, 'the refused approval was dropped');
    r = await send(a1.approval, 'q2');
    assert.strictEqual(r.status, 200, 'validSyncHead commits');
    r = await send(a1.approval, 'q3');
    assert.match(r.data.error, /unknown or timed out/, 'used up');
    await refresh();
    a1 = await approve(); a2 = await approve();
    assert.strictEqual((await send(a1.approval, 'q4')).status, 200);
    r = await send(a2.approval, 'q5');
    assert.deepStrictEqual([r.status, r.data.code], [409, 'approval'], 'the next approval was issued for the old version: dropped');
    await refresh();
    const I = await newInst();
    const ai = await approve({ inst: I });
    r = await send(ai.approval, 'q6');
    assert.deepStrictEqual([r.status, r.data.code], [409, 'approval'], 'an approval belongs to the instance that asked');
    // timeout: a1 times out, the next element becomes current
    a1 = await approve(); await sleep(1200); a2 = await approve(); await sleep(1000);
    r = await send(a1.approval, 'q7');
    assert.match(r.data.error, /timed out/, 'over the time limit');
    assert.strictEqual((await send(a2.approval, 'q8')).status, 200, 'the next approval became current');
    await refresh();

    // crash recovery: leftover next-generation files are discarded
    const cdir = path.join(DATA, 'canvases', 't1~1');
    fs.writeFileSync(path.join(cdir, 'base.7.json'), '{}');
    const tmp = JSON.parse(fs.readFileSync(path.join(cdir, 'temp.json'))); tmp.status = 13;
    fs.writeFileSync(path.join(cdir, 'temp.json'), JSON.stringify(tmp));
    // canvas names: set, random (a US / European place + a time of day + 3 digits), rename; the id stays
    {
      const NAME = new RegExp(`^(${core.NAME_PLACES.join('|')}) (${core.NAME_TIMES.join('|')}) \\d{3}$`);
      const set = (await api('POST', '/api/canvases', { id: 'nm1', width: 200, height: 100, name: '  Field   notes \u0007 ' })).data;
      assert.strictEqual(set.name, 'Field notes', 'a set name, cleaned');
      const rnd = (await api('POST', '/api/canvases', { id: 'nm2', width: 200, height: 100 })).data;
      assert.ok(NAME.test(rnd.name), 'no name: a random one — ' + rnd.name);
      assert.ok(NAME.test((await api('POST', '/api/canvases', { id: 'nm3', width: 200, height: 100, name: 'x', random: true })).data.name), 'random: true');
      assert.strictEqual((await api('POST', '/api/canvases', { id: 'nm4', name: '   ' })).status, 400, 'an empty name is refused');
      const list = (await api('GET', '/api/canvases')).data;
      assert.strictEqual(list.find(c => c.id === 'nm1').name, 'Field notes', 'listed with its name');
      const rn = await api('POST', '/api/canvases/nm1/rename', { name: 'Margin notes' });
      assert.strictEqual(rn.status, 200); assert.deepStrictEqual([rn.data.id, rn.data.name], ['nm1', 'Margin notes']);
      assert.strictEqual((await api('GET', '/api/canvases/nm1')).data.name, 'Margin notes', 'renamed; the id stays');
      assert.ok(NAME.test((await api('POST', '/api/canvases/nm1/rename', { random: true })).data.name), 'renamed at random');
      assert.strictEqual((await api('POST', '/api/canvases/nm1/rename', { name: '' })).status, 400);
      assert.strictEqual((await api('POST', '/api/canvases/nm1/rename', { name: 'x'.repeat(100) })).data.name.length, core.NAME_MAX, 'cut to the longest name');
      const t1 = (await api('GET', '/api/canvases/t1')).data, t11 = (await api('GET', '/api/canvases/t1~1')).data;
      assert.ok(t1.name && t11.name === t1.name, 'a canvas continued elsewhere keeps its name');
      for (const id of ['nm1', 'nm2', 'nm3']) await api('DELETE', '/api/canvases/' + id);
    }
    console.log('all server tests passed (phase 1)');
  } finally {
    srv.kill();
  }
  // restart -> recovery
  const srv2 = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: Object.assign({}, process.env, { PORT, SB_DATA: DATA, SB_REQUIRE_ROOT_PW: '0', SB_HIST_SIZE: '8', SB_KEEP: '3', SB_MAX_COMPRESS: '2', SB_APPLY_MS: '0' }), stdio: 'ignore' });
  await new Promise(r => setTimeout(r, 600));
  try {
    const r = await api('GET', '/api/canvases/t1~1');
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.data.status, 1);
    assert.deepStrictEqual([r.data.width, r.data.height], [300, 120], 'resized size persisted');
    assert.ok(!fs.existsSync(path.join(DATA, 'canvases', 't1~1', 'base.7.json')));
    console.log('recovery test passed');
  } finally { srv2.kill(); fs.rmSync(DATA, { recursive: true, force: true }); }
}
main().catch(e => { console.error(e); process.exit(1); });
