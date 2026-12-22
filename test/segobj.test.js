// segObj (segment objects): files in a segment's place on a canvas made with segObj support — the formats
// (shared/exchange.js), the sealed check (shared/core.js) and the server: upload, limit, no merge, export / import,
// and the server copies of virtual segObjs (unversioned, replaceable, downloaded only).
// node test/segobj.test.js
'use strict';
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const zlib = require('zlib');
const assert = require('assert');
const core = require('../shared/core.js');
const X = require('../shared/exchange.js');

const blobBytes = (w, h, rgba) => { const r = core.blankRaster(w, h); for (let i = 0; i < w * h; i++) r.data.set(rgba, i * 4); return core.blobPack(w, h, zlib.deflateSync(Buffer.from(r.data.buffer))); };
const F = e => core.formatEntry(e);
const enc = s => new TextEncoder().encode(s);
let n = 0;
const ok = msg => { n++; console.log('ok ' + msg); };

/* ---------- formats ---------- */
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
const GIF = enc('GIF89a\x01\x00\x01\x00\x00\x00\x00;');
const BMP = new Uint8Array(30); BMP.set(enc('BM')); BMP[14] = 40;
{
  assert.strictEqual(X.sniff(GIF), 'image/gif'); assert.strictEqual(X.sniff(BMP), 'image/bmp');
  assert.strictEqual(X.objectMime(PNG, 'a.png'), 'image/png');
  assert.strictEqual(X.objectMime(enc('# title\nbody'), 'notes.md'), 'text/markdown');
  assert.strictEqual(X.objectMime(enc('<a/>'), 'x.XML'), 'application/xml');
  assert.strictEqual(X.objectMime(enc('hello'), 'readme'), 'text/plain');
  assert.strictEqual(X.objectMime(Uint8Array.from([0xff, 0xfe, 0, 1]), 'x.bin'), null, 'not text, not an image');
  assert.strictEqual(X.objectMime(enc('%PDF-1.4 xxxxxxxxx'), 'a.pdf'), 'application/pdf');
  assert.strictEqual(X.objectMime(enc('PK\x03\x04\x14\x00\x00\x00\x08\x00\x00\x00\x00\x00'), 'a.zip'), null, 'a zip: only a virtual segObj');
  assert.strictEqual(X.objectType(enc('hi'), 'text/markdown'), 'text/markdown');
  assert.strictEqual(X.objectType(PNG, 'image/gif'), null, 'the content must be the claimed type');
  assert.strictEqual(X.objectType(Uint8Array.from([0xc3, 0x28]), 'text/plain'), null, 'invalid UTF-8');
  ok('formats: images by content (png, jpeg, bmp, gif, webp), text by name once it is UTF-8 without NUL');
}
{
  const b = (...parts) => { const out = []; for (const p of parts) for (const x of (typeof p === 'string' ? enc(p) : p)) out.push(x); while (out.length < 64) out.push(0); return Uint8Array.from(out); };
  const box = brand => b([0, 0, 0, 24], 'ftyp' + brand);
  const cases = [
    [b('RIFF', [0, 0, 0, 0], 'WAVEfmt '), 'a.wav', 'audio/wav'],
    [b('RIFF', [0, 0, 0, 0], 'AVI LIST'), 'a.avi', 'video/x-msvideo'],
    [b('OggS', new Uint8Array(24), 'OpusHead'), 'a.opus', 'audio/opus'],
    [b('OggS', new Uint8Array(24), '\x01vorbis'), 'a.ogg', 'audio/ogg'],
    [b('MThd', [0, 0, 0, 6]), 'a.mid', 'audio/midi'],
    [b([0x30, 0x26, 0xb2, 0x75, 0x8e, 0x66, 0xcf, 0x11]), 'a.wma', 'audio/x-ms-wma'],
    [b('ID3', [3, 0, 0]), 'a.mp3', 'audio/mpeg'],
    [b([0xff, 0xfb, 0x90, 0x64]), 'a.mp3', 'audio/mpeg'],
    [b([0xff, 0xf1, 0x50, 0x80]), 'a.aac', 'audio/aac'],
    [box('M4A '), 'a.m4a', 'audio/mp4'],
    [box('isom'), 'a.mp4', 'video/mp4'],
    [box('isom'), 'song.m4a', 'audio/mp4'],
    [box('qt  '), 'a.mov', 'video/quicktime'],
    [b([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x82, 0x84], 'webm'), 'a.webm', 'video/webm'],
    [b([0x1a, 0x45, 0xdf, 0xa3, 0xa3, 0x42, 0x82, 0x88], 'matroska'), 'a.mkv', 'video/x-matroska'],
  ];
  for (const [u8, name, mime] of cases) {
    assert.strictEqual(X.objectMime(u8, name), mime, name);
    assert.strictEqual(X.objectType(u8, mime), mime, name + ' checked');
    assert.strictEqual(X.OBJ_TYPES[mime], mime.split('/')[0], name + ' kind');
  }
  assert.strictEqual(X.objectType(cases[0][0], 'video/mp4'), null, 'a WAV is no MP4');
  assert.strictEqual(X.objectType(enc('%PDF-1.7 xxxxxxxx'), 'application/pdf'), 'application/pdf');
  assert.strictEqual(X.OBJ_TYPES['application/pdf'], 'pdf');
  assert.strictEqual(X.mimeByName('x.MIDI'), 'audio/midi'); assert.strictEqual(X.mimeByName('x.unknown'), null);
  ok('formats: audio (mp3, wav, opus, ogg, wma, midi, aac, m4a), video (mp4, mov, mkv, avi, webm) and pdf by content');
}
{
  const a = enc('some file content '.repeat(999)), h = core.hasher();
  for (let o = 0; o < a.length; o += 1000) h.update(a.subarray(o, o + 1000));
  assert.strictEqual(h.digest(), core.hashBytes(a));
  ok('core.hasher: a file hashed in parts is hashed as a whole');
}
{
  // the pad: a file that is no segObj (or over the limit) becomes a virtual segObj card; files open only as safe types
  const app = fs.readFileSync(path.join(__dirname, '..', 'client', 'app.js'), 'utf8');
  assert.ok(/openMenu\(virtualChoice\(file, /.test(app), 'the pad offers a virtual segObj for other files');
  assert.ok(/applyLocal\(\[await newEntry\(nid, P\[0\], P\[1\], at\.raster, rb\)\], false, \{ virtual: true \}\)/.test(app), 'its card is a virtual segment');
  assert.ok(/const isObjSrc = src => .*\|\| !!S\.vobjs\[src\];/.test(app), 'a virtual segObj card is sealed too');
  assert.ok(/k === 'text' \? 'text\/plain;charset=utf-8' : k === 'file' \? 'application\/octet-stream' : mime/.test(app), 'files open only as media, pdf or plain text');
  assert.ok(/vobjs: VOBJ_KEY/.test(app), 'the records are client data (the data storage model)');
  ok('pad: virtual segObj cards on the virtual layer, their records in the client data, safe types only');
}

/* ---------- the sealed check ---------- */
{
  const src = k => 'n' + String(k).padStart(16, '0');
  const st = core.emptyState(100, 100);
  st.segs = { o: { src: src(1), x: 0, y: 0, w: 10, h: 10 }, a: { src: src(2), x: 5, y: 5, w: 4, h: 4 } }; st.order = ['o', 'a'];
  const ctx = () => ({ recipes: new Map(), sealed: s => s === src(1) });
  for (const e of [core.makeEntry('o', 'MRG', ['a']), core.makeEntry('a', 'MRG', ['o']), core.makeEntry('a', 'SUB', ['o']), core.makeEntry('o', 'RSZ', [5, 5]), core.makeEntry('c', 'CAP', ['a', 'o'])]) {
    assert.throws(() => core.validateEntries(st, [e], ctx()), err => err.code === 'sealed', F(e));
  }
  const after = core.validateEntries(st, [core.makeEntry('o', 'POS', [20, 20]), core.makeEntry('o2', 'DUP', ['o', 40, 40]), core.makeEntry('o', 'ORD', ['top'])], ctx());
  assert.strictEqual(after.segs.o2.src, src(1), 'a duplicate shows the same object');
  assert.doesNotThrow(() => core.validateEntries(st, [core.makeEntry('o', 'DEL', [])], ctx()));
  ok('sealed: a segObj segment is never merged, subtracted, captured or resized; it moves, duplicates, orders, deletes');
}

/* ---------- the server ---------- */
const PORT = 26000 + Math.floor(Math.random() * 1000), BASE = `http://127.0.0.1:${PORT}`;
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-segobj-'));
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function api(method, p, body) {
  const r = await fetch(BASE + p, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); let data; try { data = JSON.parse(t); } catch (e) { data = t; }
  return { status: r.status, data, headers: r.headers };
}
async function commit(id, version, keep, lines) {
  const ap = (await api('POST', `/api/canvases/${id}/approval`, { version })).data.approval;
  return api('POST', `/api/canvases/${id}/commit`, { version, keep, entries: lines, approval: ap });
}
(async () => {
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: Object.assign({}, process.env, { PORT, SB_DATA: DATA, SB_REQUIRE_ROOT_PW: '0', SB_APPLY_MS: '0', SB_VOBJ_MAX: '4096' }), stdio: ['ignore', 'ignore', 'inherit'] });
  for (let k = 0; k < 60; k++) { try { if ((await fetch(BASE + '/api/info')).ok) break; } catch (e) { /* starting */ } await sleep(150); }
  try {
    let r = await api('POST', '/api/canvases', { id: 'plain', width: 200, height: 100 });
    assert.strictEqual(r.data.segObj, null, 'no segObj support unless asked');
    r = await api('POST', '/api/canvases', { id: 'so', width: 400, height: 300, segObj: { maxBytes: 2048 } });
    assert.deepStrictEqual(r.data.segObj, { maxBytes: 2048 });
    assert.strictEqual((await api('POST', '/api/canvases', { id: 'bad', segObj: { maxBytes: 10 } })).status, 400, 'a limit under 1 KiB');
    assert.strictEqual((await api('GET', '/api/canvases')).data.find(c => c.id === 'so').segObj, true);
    ok('canvas: segObj support chosen when it is made, with its size limit');

    const card = blobBytes(16, 16, [240, 240, 240, 255]), cid = core.sourceIdForBlob(card);
    const text = 'line one\nline <b>two</b>\n';
    const up = (id, body) => api('POST', `/api/canvases/${id}/objects`, Object.assign({ src: cid, name: 'notes.md', mime: 'text/markdown', b64: core.b64encode(enc(text)) }, body));
    assert.strictEqual((await up('plain')).status, 403, 'not on a canvas without segObj support');
    assert.strictEqual((await up('so', { b64: core.b64encode(new Uint8Array(3000)) })).status, 413, 'over the limit');
    assert.strictEqual((await up('so', { mime: 'image/png' })).status, 400, 'content that is not the claimed type');
    assert.strictEqual((await up('so', { mime: 'application/zip' })).status, 400, 'not a segObj format');
    assert.strictEqual((await up('so', { mime: 'application/pdf' })).status, 400, 'text is not a pdf');
    r = await up('so');
    assert.strictEqual(r.status, 201, JSON.stringify(r.data)); assert.strictEqual(r.data.obj, 'text');
    assert.strictEqual((await up('so')).status, 201, 'the same file for the same card again');
    assert.strictEqual((await up('so', { b64: core.b64encode(enc('other text')) })).status, 409, 'a card shows one file');
    r = await commit('so', 0, 0, [F(core.makeEntry('o1', 'NEW', [10, 10, 16, 16, 'b64:' + core.b64encode(card)])), F(core.makeEntry('a1', 'NEW', [50, 10, 4, 4, 'b64:' + core.b64encode(blobBytes(4, 4, [0, 0, 0, 255]))]))]);
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    assert.deepStrictEqual(r.data.attachments[cid], { name: 'notes.md', mime: 'text/markdown', size: text.length, obj: 'text' });
    r = await api('GET', `/api/canvases/so/attachments/${cid}`);
    assert.strictEqual(r.data, text); assert.strictEqual(r.headers.get('x-content-type-options'), 'nosniff');
    assert.ok(/attachment;/.test(r.headers.get('content-disposition')), 'a download, never a page');
    ok('objects: uploaded for a card, checked (support, limit, type), committed as the card, downloaded as a file');

    r = await commit('so', 1, 2, [F(core.makeEntry('a1', 'MRG', ['o1']))]);
    assert.strictEqual(r.status, 400, 'merging a segObj into a segment'); assert.strictEqual(r.data.code, 'sealed');
    r = await commit('so', 1, 2, [F(core.makeEntry('o1', 'RSZ', [8, 8]))]);
    assert.strictEqual(r.data.code, 'sealed', 'resizing it');
    r = await commit('so', 1, 2, [F(core.makeEntry('o1', 'POS', [100, 100])), F(core.makeEntry('o2', 'DUP', ['o1', 150, 100]))]);
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    ok('commits: a segObj segment is never merged or resized; moving and duplicating it work');

    assert.deepStrictEqual((await api('POST', '/api/canvases/so/segobj', { maxBytes: 8192 })).data.segObj, { maxBytes: 8192 });
    assert.strictEqual((await api('POST', '/api/canvases/plain/segobj', { maxBytes: 8192 })).status, 403, 'support itself is chosen at creation');
    ok('the limit can change on a canvas with segObj support');

    for (const fmt of ['skbd', 'sbml']) {
      const doc = (await api('GET', `/api/canvases/so/export?format=${fmt}`)).data;
      const d = X.decode(typeof doc === 'string' ? doc : JSON.stringify(doc));
      assert.strictEqual(d.canvas.segObjMax, 8192, fmt); assert.strictEqual(d.attachments[cid].obj, 'text', fmt);
      r = await api('POST', '/api/import', { data: typeof doc === 'string' ? doc : JSON.stringify(doc) });
      assert.strictEqual(r.status, 201, JSON.stringify(r.data));
      const c = (await api('GET', `/api/canvases/${r.data.id}`)).data;
      assert.deepStrictEqual(c.segObj, { maxBytes: 8192 }, fmt); assert.strictEqual(c.attachments[cid].obj, 'text', fmt);
    }
    ok('export / import (.skbd, .sbml): the canvas keeps its segObj support, limit and objects');

    // virtual segObjs: the server copy
    const raw = (method, p, body, headers) => fetch(BASE + p, { method, headers: Object.assign({ 'X-SB-Name': encodeURIComponent('clip 1.zip') }, headers), body });
    const zip = enc('PK\x03\x04 a zip of sorts ' + 'z'.repeat(3000));
    assert.strictEqual((await raw('POST', '/api/canvases/plain/vobjs', zip)).status, 403, 'only on a canvas with segObj support');
    r = await raw('POST', '/api/canvases/so/vobjs', zip);
    assert.strictEqual(r.status, 201); const v = await r.json();
    assert.ok(/^v[a-z0-9]{12}$/.test(v.vid), v.vid);
    assert.deepStrictEqual([v.canvas, v.name, v.size, v.hash, v.rev, v.mime], ['so', 'clip 1.zip', zip.length, core.hashBytes(zip), 1, 'application/octet-stream']);
    r = await api('GET', '/api/canvases/so/vobjs');
    assert.strictEqual(r.data.max, 4096); assert.deepStrictEqual(r.data.items.map(x => x.vid), [v.vid]);
    r = await raw('GET', `/api/canvases/so/vobjs/${v.vid}`);
    assert.strictEqual(r.status, 200); assert.deepStrictEqual(new Uint8Array(await r.arrayBuffer()), zip);
    assert.strictEqual(r.headers.get('content-type'), 'application/octet-stream'); assert.strictEqual(r.headers.get('x-content-type-options'), 'nosniff');
    assert.ok(/^attachment;/.test(r.headers.get('content-disposition'))); assert.strictEqual(r.headers.get('x-sb-rev'), '1');
    const wav = enc('RIFF\x00\x00\x00\x00WAVEfmt ' + 'w'.repeat(100));
    r = await raw('POST', `/api/canvases/so/vobjs/${v.vid}`, wav, { 'X-SB-Name': 'take2.wav' });
    const v2 = await r.json();
    assert.deepStrictEqual([r.status, v2.vid, v2.rev, v2.name, v2.mime, v2.hash], [200, v.vid, 2, 'take2.wav', 'audio/wav', core.hashBytes(wav)], 'a replacement: same vid, the next rev');
    assert.deepStrictEqual(new Uint8Array(await (await raw('GET', `/api/canvases/so/vobjs/${v.vid}`)).arrayBuffer()), wav, 'the old file is gone');
    assert.strictEqual((await raw('POST', '/api/canvases/so/vobjs', new Uint8Array(5000))).status, 413, 'over SB_VOBJ_MAX');
    assert.strictEqual((await raw('POST', '/api/canvases/so/vobjs', zlib.gzipSync(zip), { 'Content-Encoding': 'gzip' })).status, 415, 'the file as it is');
    assert.strictEqual((await raw('POST', '/api/canvases/so/vobjs', new Uint8Array(0))).status, 400, 'empty');
    assert.strictEqual((await raw('GET', '/api/canvases/so/vobjs/vnope')).status, 404);
    assert.strictEqual((await raw('POST', '/api/canvases/so/vobjs/v000000000000', zip)).status, 404, 'a replacement needs a copy');
    assert.strictEqual((await api('DELETE', `/api/canvases/so/vobjs/${v.vid}`)).status, 200);
    assert.strictEqual((await raw('GET', `/api/canvases/so/vobjs/${v.vid}`)).status, 404, 'deleted');
    assert.deepStrictEqual((await api('GET', '/api/canvases/so/vobjs')).data.items, []);
    assert.ok(!fs.readdirSync(path.join(DATA, 'canvases', 'so', 'vobjs')).some(f => f.endsWith('.part')), 'no half-written files left');
    ok('virtual segObj server copies: uploaded raw, listed, downloaded only, replaced in place (rev), limited, deleted');
  } finally {
    await new Promise(r => { srv.once('exit', r); srv.kill(); });
    fs.rmSync(DATA, { recursive: true, force: true });
  }
  console.log(`segobj: ${n} ok`);
})().catch(e => { console.error(e); process.exit(1); });
