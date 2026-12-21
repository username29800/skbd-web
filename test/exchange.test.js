// Export / import (.skbd, .sbml), attachments and the shared exchange codec: node test/exchange.test.js
'use strict';
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const zlib = require('zlib');
const assert = require('assert');
const core = require('../shared/core.js');
const X = require('../shared/exchange.js');

const PORT = 19000 + Math.floor(Math.random() * 1000);
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'sboard-exch-'));
const BASE = `http://127.0.0.1:${PORT}`;

function raster(w, h, rgba) { const r = core.blankRaster(w, h); for (let i = 0; i < w * h; i++) r.data.set(rgba, i * 4); return r; }
const blob = r => core.blobPack(r.w, r.h, zlib.deflateSync(Buffer.from(r.data.buffer)));
const b64 = u8 => core.b64encode(u8);
async function api(method, url, body) {
  const r = await fetch(BASE + url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const ct = r.headers.get('content-type') || '';
  const data = ct.includes('application/json') && !r.headers.get('content-disposition') ? await r.json() : Buffer.from(await r.arrayBuffer());
  return { status: r.status, data, headers: r.headers };
}
const L = (seg, op, params) => core.formatEntry(core.makeEntry(seg, op, params));
const fakePng = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('not really an image')]);

function unit() {
  // sniffing
  assert.strictEqual(X.sniff(fakePng()), 'image/png');
  assert.strictEqual(X.sniff(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])), 'image/jpeg');
  assert.strictEqual(X.sniff(Buffer.from('RIFF\0\0\0\0WEBPVP8L')), 'image/webp');
  assert.strictEqual(X.sniff(Buffer.from('%PDF-1.4\n%xxxx')), 'application/pdf');
  assert.strictEqual(X.sniff(Buffer.from('hello world, plain text')), null);

  // both encodings carry the same document (escaping included)
  const doc = {
    format: 'skbd', version: 1, kind: 'canvas', app: 'sboard', exportedAt: '2026-01-01T00:00:00.000Z',
    canvas: { id: 'c1', width: 300, height: 200, compressCount: 2, version: 7, cursor: 1, created: 123,
      base: { size: { w: 300, h: 200 }, order: ['a', 'b'], segs: { a: { src: 'n0123456789abcdef', x: -3, y: 4, w: 5, h: 6 }, b: { src: 'd0123456789abcdef', x: 0, y: 0, w: 1, h: 1 } } },
      backup: ['1:0 = q+POS:1,2'], history: ['2:0 = a+DEL:'] },
    sources: { n0123456789abcdef: 'AAAA', d0123456789abcdef: 'BBBB' },
    attachments: { n0123456789abcdef: { name: 'a <&> "b".pdf', mime: 'application/pdf', size: 3, data: 'JVBE' } },
  };
  const viaJson = X.decode(X.encode(doc, 'skbd')), viaXml = X.decode(X.encode(doc, 'sbml'));
  assert.strictEqual(viaXml.format, 'sbml');
  delete viaXml.format; const plain = Object.assign({}, viaJson); delete plain.format;
  assert.deepStrictEqual(viaXml, plain, 'sbml and skbd decode to the same document');
  assert.deepStrictEqual(viaJson.canvas.base.order, ['a', 'b']);
  // segment source metadata (common / default / virtual) and the virtual segments, in both encodings
  const withMeta = Object.assign({}, doc, {
    segmentSources: { common: { a: 'n0123456789abcdef', b: 'd0123456789abcdef' }, default: { default: 'n0123456789abcdef' }, virtual: { v1: 'nfedcba9876543210' } },
    virtual: { order: ['v1'], segs: { v1: { src: 'nfedcba9876543210', x: 7, y: -2, w: 3, h: 4 } } },
    sources: Object.assign({ nfedcba9876543210: 'CCCC' }, doc.sources),
  });
  const mJson = X.decode(X.encode(withMeta, 'skbd')), mXml = X.decode(X.encode(withMeta, 'sbml'));
  delete mJson.format; delete mXml.format;
  assert.deepStrictEqual(mXml, mJson, 'segment source metadata: sbml and skbd decode to the same document');
  assert.deepStrictEqual(mXml.segmentSources, withMeta.segmentSources);
  assert.deepStrictEqual(mXml.virtual, withMeta.virtual);
  assert.throws(() => X.decode(X.encode(Object.assign({}, withMeta, { segmentSources: { common: { a: 'nmissing' } } }), 'skbd')), /not in the file/);
  assert.throws(() => X.decode(X.encode(Object.assign({}, withMeta, { segmentSources: { other: {} } }), 'skbd')), /bad segment sources/);
  assert.throws(() => X.decode(X.encode(Object.assign({}, withMeta, { virtual: { order: ['v1'], segs: { v1: { src: 'nmissing', x: 0, y: 0, w: 1, h: 1 } } } }), 'skbd')), /bad virtual segment/);
  const snip = { format: 'skbd', version: 1, kind: 'snippet', app: 'sboard', exportedAt: 'x', snippet: { name: 'n', store: 'public', comment: 'a\nb & c' }, raster: 'AAAA' };
  assert.deepStrictEqual(X.decode(X.encode(snip, 'sbml')).snippet, snip.snippet);

  // rejected input
  assert.throws(() => X.decode('PNG...'), /not an sboard file/);
  assert.throws(() => X.decode('{"format":"other"}'), /format must be "skbd"/);
  assert.throws(() => X.decode('<?xml version="1.0"?><!DOCTYPE x [<!ENTITY e "boom">]><sbml/>'), /doctype/);
  assert.throws(() => X.decode('<sbml version="1" kind="snippet"><snippet name="a"></sbml>'), /mismatched/);
  assert.throws(() => X.decode(X.encode(Object.assign({}, snip, { version: 9 }), 'skbd')), /unsupported/);
  assert.throws(() => X.decode(X.encode(Object.assign({}, snip, { raster: '' }), 'skbd')), /no raster/);

  // PDF: header, one image object, xref offsets point at the objects
  const rgb = zlib.deflateSync(Buffer.alloc(4 * 2 * 3, 200));
  const pdf = Buffer.from(X.pdfFromRGB(4, 2, rgb));
  const txt = pdf.toString('latin1');
  assert.ok(txt.startsWith('%PDF-1.4') && txt.trimEnd().endsWith('%%EOF'));
  assert.ok(/\/Width 4 \/Height 2 /.test(txt) && txt.includes('/MediaBox [0 0 3 1.5]'));
  const xref = +/startxref\n(\d+)/.exec(txt)[1];
  assert.ok(txt.slice(xref).startsWith('xref'));
  const offs = txt.slice(xref).split('\n').slice(3, 8).map(l => +l.slice(0, 10));
  offs.forEach((o, k) => assert.ok(txt.slice(o).startsWith(`${k + 1} 0 obj`), 'xref entry ' + (k + 1)));
  assert.strictEqual(zlib.inflateSync(pdf.subarray(txt.indexOf('stream\n') + 7, txt.indexOf('stream\n') + 7 + rgb.length)).length, 24);
  console.log('exchange codec: ok');
}

async function main() {
  unit();
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: Object.assign({}, process.env, { PORT, SB_DATA: DATA, SB_REQUIRE_ROOT_PW: '0', SB_HIST_SIZE: '8', SB_KEEP: '3', SB_MAX_COMPRESS: '50', SB_APPLY_MS: '0' }),
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise(r => setTimeout(r, 600));
  try {
    let r = await api('POST', '/api/canvases', { id: 'ex', width: 200, height: 120 });
    assert.strictEqual(r.status, 201);
    const red = blob(raster(10, 10, [255, 0, 0, 255])), blue = blob(raster(10, 10, [0, 0, 255, 255])), green = blob(raster(6, 6, [0, 160, 0, 255]));
    let v = 0;
    const commit = async (entries, extra) => {
      const head = (await api('GET', '/api/canvases/ex/head')).data;
      const approval = (await api('POST', '/api/canvases/ex/approval', { version: v })).data.approval; // commit step 1
      const res = await api('POST', '/api/canvases/ex/commit', Object.assign({ version: v, keep: head.length, entries, cursor: head.length + entries.length, approval }, extra));
      assert.strictEqual(res.status, 200, JSON.stringify(res.data)); v = res.data.version; return res.data;
    };
    await commit([L('a', 'NEW', [0, 0, 10, 10, 'b64:' + b64(red)]), L('b', 'NEW', [5, 5, 10, 10, 'b64:' + b64(blue)]), L('a', 'MRG', ['b'])]);
    // enough entries to compact (HIST_SIZE=8 entries): the base snapshot then holds the merged (derived) source with no recipe left
    for (let k = 0; k < 8; k++) await commit([L('a', 'POS', [k, k]), L('a', 'POS', [k + 1, k])]);
    let p = (await api('GET', '/api/canvases/ex')).data;
    assert.ok(p.compressCount >= 1, 'compacted');
    assert.ok(Object.values(p.base.segs).some(g => g.src[0] === 'd'), 'base holds a derived source');

    // attachment: original stored under the preview raster's source id
    const att = core.sourceIdForBlob(green);
    r = await api('POST', '/api/canvases/ex/attachments', { src: att, name: 'pic.png', mime: 'image/png', b64: b64(fakePng()) });
    assert.strictEqual(r.status, 201, JSON.stringify(r.data));
    assert.strictEqual((await api('POST', '/api/canvases/ex/attachments', { src: att, name: 'x.pdf', mime: 'application/pdf', b64: b64(fakePng()) })).status, 400, 'content must match the type');
    assert.strictEqual((await api('POST', '/api/canvases/ex/attachments', { src: att, name: 'x.gif', mime: 'image/gif', b64: b64(fakePng()) })).status, 400, 'only png / jpeg / webp / pdf');
    await commit([L('att1', 'NEW', [50, 50, 6, 6, 'b64:' + b64(green)]), L('att2', 'DUP', ['att1', 80, 50])]);
    p = (await api('GET', '/api/canvases/ex')).data;
    assert.deepStrictEqual(p.attachments[att], { name: 'pic.png', mime: 'image/png', size: fakePng().length });
    r = await api('GET', `/api/canvases/ex/attachments/${att}`);
    assert.strictEqual(r.status, 200); assert.deepStrictEqual(r.data, fakePng());
    assert.strictEqual(r.headers.get('content-type'), 'image/png');
    assert.ok(/filename="pic.png"/.test(r.headers.get('content-disposition')));

    // canvas export: source GC first, then the source of every segment there is now in the segmentSources metadata
    await commit([L('default', 'NEW', [0, 0, 200, 120, 'b64:' + b64(blob(raster(200, 120, [0, 0, 0, 0])))]), L('m1', 'NEW', [20, 20, 10, 10, 'b64:' + b64(red)]), L('m2', 'NEW', [24, 24, 6, 6, 'b64:' + b64(green)]), L('m1', 'MRG', ['m2'])]);
    p = (await api('GET', '/api/canvases/ex')).data;
    const stray = path.join(DATA, 'canvases', 'ex', 'sources', 'nstray0123456789.bin');
    fs.writeFileSync(stray, blob(raster(2, 2, [9, 9, 9, 255])));
    {
      const d = X.decode((await api('GET', '/api/canvases/ex/export?format=sbml')).data.toString());
      assert.ok(!fs.existsSync(stray), 'the export ran the source GC');
      assert.deepStrictEqual(Object.keys(d.segmentSources).sort(), ['common', 'default', 'virtual']);
      assert.deepStrictEqual(d.segmentSources.virtual, {}, 'the server has no virtual segments');
      assert.ok(d.segmentSources.default.default && !d.segmentSources.common.default, 'the default segment is listed as default');
      assert.ok(d.segmentSources.common.m1[0] === 'd', 'a merged (derived) source is listed');
      for (const k of X.SEG_KINDS) for (const id in d.segmentSources[k]) assert.ok(d.sources[d.segmentSources[k][id]], `source of ${id} is in the file`);
      const all = Object.assign({}, d.segmentSources.common, d.segmentSources.default);
      assert.ok(Object.keys(all).length >= 5 && all.att2 === all.att1, 'every committed segment: ' + Object.keys(all).join(' '));
      // a pad export with a virtual segment: imports fine; its source is not written to the new canvas
      const purple = blob(raster(10, 10, [128, 0, 128, 255])), vsrc = core.sourceIdForBlob(purple);
      d.sources[vsrc] = b64(purple); d.segmentSources.virtual = { v1: vsrc }; d.virtual = { order: ['v1'], segs: { v1: { src: vsrc, x: 1, y: 1, w: 10, h: 10 } } };
      r = await api('POST', '/api/import', { data: X.encode(d, 'sbml'), id: 'withv' });
      assert.strictEqual(r.status, 201, JSON.stringify(r.data));
      const vq = (await api('GET', '/api/canvases/withv')).data;
      assert.ok(!Object.values(vq.base.segs).some(g => g.src === vsrc), 'virtual segments do not become canvas segments');
      const used = new Set(fs.readdirSync(path.join(DATA, 'canvases', 'withv', 'sources')).map(f => f.replace(/\.bin$/, '')));
      assert.ok(!used.has(vsrc), 'the virtual source is not kept on the server');
      assert.deepStrictEqual(await (await api('GET', '/api/canvases/withv/render.png?max=8192')).data, (await api('GET', '/api/canvases/ex/render.png?max=8192')).data, 'same picture');
    }

    // canvas export in both formats -> import -> identical canvas (history, cursor, rendering, attachments)
    const render = async id => (await api('GET', `/api/canvases/${id}/render.png?max=8192`)).data;
    const want = await render('ex');
    for (const fmt of ['skbd', 'sbml']) {
      r = await api('GET', `/api/canvases/ex/export?format=${fmt}`);
      assert.strictEqual(r.status, 200);
      assert.ok(r.headers.get('content-disposition').includes(`ex.${fmt}`));
      const text = r.data.toString('utf8');
      assert.ok(fmt === 'skbd' ? text.startsWith('{') : text.startsWith('<?xml'));
      const doc = X.decode(text);
      assert.strictEqual(doc.kind, 'canvas');
      assert.ok(doc.attachments[att], 'attachment exported');
      r = await api('POST', '/api/import', { data: text });
      assert.strictEqual(r.status, 201, JSON.stringify(r.data));
      const id = r.data.id;
      assert.strictEqual(id, fmt === 'skbd' ? 'ex_2' : 'ex_3', 'a free id next to the original');
      const q = (await api('GET', `/api/canvases/${id}`)).data;
      assert.deepStrictEqual([q.history, q.backup, q.cursor, q.compressCount, q.width, q.height, q.commits], [p.history, p.backup, p.cursor, p.compressCount, p.width, p.height, p.commits]);
      assert.deepStrictEqual(q.base, p.base);
      assert.deepStrictEqual(await render(id), want, fmt + ': same picture');
      assert.deepStrictEqual((await api('GET', `/api/canvases/${id}/attachments/${att}`)).data, fakePng());
      // undo still works on the imported history (derived sources are recomputed)
      assert.strictEqual((await api('GET', `/api/canvases/${id}/render.png?cursor=0`)).status, 200);
    }
    r = await api('POST', '/api/import', { data: (await api('GET', '/api/canvases/ex/export')).data.toString(), id: 'fresh' });
    assert.strictEqual(r.data.id, 'fresh', 'chosen id');

    // tampered files are refused, nothing is left behind
    const doc = JSON.parse((await api('GET', '/api/canvases/ex/export')).data.toString());
    const n = Object.keys(doc.sources).find(s => s[0] === 'n');
    const bad1 = JSON.parse(JSON.stringify(doc)); bad1.sources[n] = b64(blob(raster(10, 10, [1, 2, 3, 255])));
    assert.match((await api('POST', '/api/import', { data: JSON.stringify(bad1), id: 'bad' })).data.error, /does not match/);
    const bad2 = JSON.parse(JSON.stringify(doc)); delete bad2.sources[n];
    assert.match((await api('POST', '/api/import', { data: JSON.stringify(bad2), id: 'bad' })).data.error, /lacks source|is not in the file/);
    delete bad2.segmentSources; // an older file (no metadata): the timeline check still finds the missing source
    assert.match((await api('POST', '/api/import', { data: JSON.stringify(bad2), id: 'bad' })).data.error, /lacks source/);
    const bad3 = JSON.parse(JSON.stringify(doc)); bad3.canvas.history.push('9:9 = zz+DEL:');
    assert.strictEqual((await api('POST', '/api/import', { data: JSON.stringify(bad3), id: 'bad' })).status, 400);
    assert.ok(!fs.existsSync(path.join(DATA, 'canvases', 'bad')), 'no half-imported canvas');
    assert.strictEqual((await api('POST', '/api/import', { data: 'GIF89a' })).status, 400);

    // segment export -> snippet import; snippet export -> import
    r = await api('GET', '/api/canvases/ex/segments/att2/export?format=sbml');
    assert.strictEqual(r.status, 200);
    const segText = r.data.toString();
    const segDoc = X.decode(segText);
    assert.deepStrictEqual([segDoc.segment.x, segDoc.segment.y, segDoc.segment.w], [80, 50, 6]);
    assert.ok(segDoc.attachments[att], 'segment export carries its attachment');
    assert.strictEqual((await api('GET', '/api/canvases/ex/segments/nope/export')).status, 404);
    assert.match((await api('POST', '/api/import', { data: segText, target: 'canvas' })).data.error, /imports as a snippet/);
    r = await api('POST', '/api/import', { data: segText });
    assert.strictEqual(r.status, 201, JSON.stringify(r.data));
    assert.deepStrictEqual([r.data.kind, r.data.name, r.data.from], ['snippet', 'att2', 'segment']);
    assert.deepStrictEqual(new Uint8Array((await api('GET', '/api/snippets/att2')).data), green);
    r = await api('GET', '/api/snippets/att2/export?format=skbd');
    const snipText = r.data.toString();
    assert.strictEqual(X.decode(snipText).snippet.name, 'att2');
    r = await api('POST', '/api/import', { data: snipText, name: 'copy' });
    assert.strictEqual(r.data.name, 'copy');
    r = await api('POST', '/api/import', { data: snipText, name: 'copy' });
    assert.strictEqual(r.data.name, 'copy_2', 'no overwrite');
    assert.match((await api('POST', '/api/import', { data: (await api('GET', '/api/canvases/ex/export')).data.toString(), target: 'snippet' })).data.error, /imports as a canvas/);
    assert.strictEqual((await api('GET', '/api/canvases/ex/export?format=png')).status, 400);
    console.log('all exchange tests passed');
  } finally {
    srv.kill();
    await new Promise(r => setTimeout(r, 200));
    fs.rmSync(DATA, { recursive: true, force: true });
  }
}
main().catch(e => { console.error(e); process.exit(1); });
