// ccws-web (the 2-D virtual workspace on top of wspc-web): node test/ccws.test.js
'use strict';
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const assert = require('assert');
const C = require('../shared/ccws.js');
const X = require('../shared/exchange.js');

const PORT = 21000 + Math.floor(Math.random() * 1000);
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function start(env, data) {
  const p = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: Object.assign({}, process.env, { PORT, SB_DATA: data, SB_APPLY_MS: '0' }, env), stdio: ['ignore', 'pipe', 'inherit'] });
  await sleep(700);
  return p;
}
function client(inst) {
  return async (method, url, body) => {
    const headers = { 'Content-Type': 'application/json' };
    if (inst) headers['X-SB-Instance'] = inst;
    const r = await fetch(BASE + url, { method, headers, body: body ? JSON.stringify(body) : undefined, redirect: 'manual' });
    const ct = r.headers.get('content-type') || '';
    return { status: r.status, data: ct.includes('json') ? await r.json() : await r.text() };
  };
}

/** object and map documents (shared/ccws.js) */
function documents() {
  const o = { id: C.newId(), kind: 'textpad', name: '  일지  ', by: 'root', created: 1, code: '0', data: { editor: { dark: true } }, text: { ext: 'md', body: '# <제목> & "인용"\n둘째 줄' } };
  const back = C.decode(C.encode(o));
  assert.strictEqual(back.name, '일지', 'names are trimmed');
  assert.deepStrictEqual(back.text, o.text, 'text entries survive escaping');
  assert.deepStrictEqual(back.data, o.data);
  assert.ok(C.isObjectDoc(C.encode(o)) && !C.isObjectDoc('<sbml kind="canvas"/>'));
  const placed = C.decode(C.encode(Object.assign({}, o, { floor: 3, x: 41.6 })));
  assert.deepStrictEqual([placed.floor, placed.x], [3, 42], 'the place element');
  const sk = { id: C.newId(), kind: 'sketch', canvases: [{ n: 1, name: 'a', doc: '<?xml version="1.0"?><sbml kind="canvas"><x a="1"/></sbml>' }, { n: 2, doc: '' }] };
  assert.deepStrictEqual(C.decode(C.encode(sk)).canvases.map(c => [c.n, c.doc]), [[1, sk.canvases[0].doc], [2, '']], 'canvas documents nest as text');
  const mr = { id: C.newId(), kind: 'mirror', data: { broken: true }, channel: { id: 'c0123456789', key: 'ab12cd34', name: '거울' } };
  assert.ok(/<channel id="c0123456789" key="ab12cd34" name="거울"\/>/.test(C.encode(mr)), 'a reference, not the channel data');
  assert.deepStrictEqual(C.decode(C.encode(mr)).channel, mr.channel);
  assert.strictEqual(C.summary(C.decode(C.encode(mr))).broken, true);
  assert.throws(() => C.encode(Object.assign({}, mr, { channel: '<sbml/>' })), /refers to its channel/);
  const legacy = C.decode(`<sbml kind="ccws-object"><object id="${mr.id}" kind="mirror" name="m"/><state code="1"><data>{"channel":{"id":"c0123456789","key":"ab12cd34","name":"m"}}</data><channel>&lt;sbml kind="chat-channel"/&gt;</channel></state></sbml>`);
  assert.deepStrictEqual([legacy.channel, legacy.data], [{ id: 'c0123456789', key: 'ab12cd34', name: 'm' }, {}], 'earlier mirrors: the reference moves out of data, the copy is dropped');
  assert.throws(() => C.encode({ id: 'x', kind: 'note' }), /object id/);
  assert.throws(() => C.encode({ id: C.newId(), kind: 'dragon' }), /kind/);
  assert.throws(() => C.encode({ id: C.newId(), kind: 'note', text: { body: 'x' } }), /only a textpad/);
  assert.throws(() => C.encode({ id: C.newId(), kind: 'note', canvases: [{ n: 1 }] }), /only a sketchboard/);
  assert.throws(() => C.encode({ id: C.newId(), kind: 'note', channel: 'x' }), /only a mirror/);
  assert.throws(() => C.decode('<sbml kind="ccws-object"><object id="o0000000000" kind="note"/><state><data>{nope</data></state></sbml>'), /not JSON/);
  const lobby = C.defaultFloor(1), fl = C.defaultFloor(4, '도서관');
  assert.ok(lobby.objs.some(m => m.kind === 'npc') && lobby.objs.some(m => m.kind === 'board') && lobby.objs.some(m => m.kind === 'elevator'), 'the lobby: guide, board, elevator');
  assert.ok(fl.objs.some(m => m.kind === 'elevator') && !fl.objs.some(m => m.kind === 'npc'));
  const mapDoc = C.encodeMap([lobby, Object.assign(fl, { ws: 'w1' })]), map = C.decodeMap(mapDoc);
  assert.strictEqual(C.encodeMap(map), mapDoc, 'map documents round-trip');
  assert.deepStrictEqual(map.map(f => [f.n, f.kind, f.ws, f.objs.length]), [[1, 'lobby', null, lobby.objs.length], [4, 'floor', 'w1', fl.objs.length]]);
  // the sketchboard's pad theme is a host preset: a palette, but never one of the pad's presets
  require('../shared/ui.js');
  const UI = globalThis.SBUI;
  assert.ok(UI.HOST_THEMES.ccws && !UI.THEMES.ccws);
  assert.strictEqual(UI.palette('ccws', 'light').name, 'ccws');
  assert.ok(UI.palette('ccws', 'dark').dark && !UI.palette('ccws', 'light').dark, 'one preset, light and dark');
  // three-way merge of concurrent textpad saves (shared/diff.js)
  const D = require('../shared/diff.js');
  const m3 = (b, m, t) => D.merge3Text(b, m, t);
  assert.deepStrictEqual(m3('a\nb\nc\nd\ne', 'A\nb\nc\nd\ne', 'a\nb\nc\nd\nE').lines, ['A', 'b', 'c', 'd', 'E'], 'changes apart are merged');
  assert.deepStrictEqual(m3('a\nb\nc', 'a\nB\nc', 'a\nB\nc').lines, ['a', 'B', 'c'], 'the same change on both sides counts once');
  assert.deepStrictEqual(m3('a\nb\nc', 'a\nc', 'a\nb\nc\nz').lines, ['a', 'c', 'z'], 'a deletion and an append');
  let x = m3('a\nb\nc', 'a\nB\nc', 'a\nX\nc');
  assert.deepStrictEqual([x.conflicts, x.lines, x.chunks], [1, null, [{ ok: ['a'] }, { conflict: { base: ['b'], mine: ['B'], theirs: ['X'] } }, { ok: ['c'] }]]);
  x = m3('a\nb', 'a\nb\nm', 'a\nb\nt');
  assert.deepStrictEqual(x.chunks[1], { conflict: { base: [], mine: ['m'], theirs: ['t'] } }, 'two insertions at the same place conflict');
  x = m3('1\n2\n3\n4\n5\n6', '1\nB\n3\n4\n5\nM', '1\nX\n3\n4\n5\n6');
  assert.deepStrictEqual([x.conflicts, x.chunks.map(c => c.ok ? c.ok.join('') : 'C')], [1, ['1', 'C', '345M']], 'a conflict next to a one-sided change');
  assert.deepStrictEqual(m3('a', 'a', 'a').lines, ['a']);

  // player data in the skbd format
  {
    const tp = { id: 'o0123456789', kind: 'textpad', name: '일지 "1" &', by: 'abc1234', created: 1700000000000, code: '3-local', data: { lang: 'md' }, text: { ext: 'md', body: '# hi\n"quoted" & <tag>' } };
    const sk = C.encodeSkbd(tp, { slot: 3, hidden: false, broken: false, t: 5 });
    const d = JSON.parse(sk);
    assert.deepStrictEqual([d.format, d.version, d.kind, d.app], ['skbd', 1, 'ccws-object', 'sboard']);
    const back = C.decodeSkbd(sk);
    assert.deepStrictEqual(back.bag, { slot: 3, hidden: false, broken: false, t: 5 });
    assert.strictEqual(C.encode(back.object), C.encode(tp), 'skbd and sbml carry the same object');
    assert.strictEqual(C.decodeSkbd(C.encodeSkbd(tp)).bag, null, 'an exported object has no bag place');
    assert.strictEqual(C.encode(C.decodeAny(C.encode(tp))), C.encode(tp), 'import takes .sbml');
    assert.strictEqual(C.encode(C.decodeAny(sk)), C.encode(tp), 'import takes .skbd');
    const sketch = { id: 'o00000000ab', kind: 'sketch', name: 's', code: '0', data: {}, canvases: [{ n: 1, name: 'c1', doc: '<sbml/>' }] };
    const mir = { id: 'o00000000cd', kind: 'mirror', name: 'm', code: '0', data: {}, channel: { id: 'c0123456789', key: 'ab12cd34', name: 'ch' } };
    for (const o of [sketch, mir]) assert.strictEqual(C.encode(C.decodeSkbd(C.encodeSkbd(o)).object), C.encode(o));
    assert.throws(() => C.decodeSkbd(JSON.stringify({ format: 'skbd', version: 1, kind: 'canvas', app: 'sboard' })), /not a ccws-object/);
    assert.throws(() => C.decodeSkbd(JSON.stringify({ format: 'skbd', version: 1, kind: 'ccws-object', app: 'sboard', object: { id: 'x', kind: 'calc' } })), /object id/);
    assert.throws(() => C.decodeSkbd('{nope'), /bad skbd/);
    assert.strictEqual(C.decodeSkbd(C.encodeSkbd(tp, { slot: 12 })).bag.slot, null, 'slots are 1-9');
    const pl = C.encodePlayer({ instance: 'abc1234', player: { avatar: { floor: 2, x: 400 }, hand: 3, tutorial: { walk: true }, pad: true },
      objects: [{ object: tp, bag: { slot: 3, t: 5 } }, { object: mir }] });
    const p = C.decodePlayer(pl);
    assert.strictEqual(JSON.parse(pl).kind, 'ccws-player');
    assert.deepStrictEqual(p.player, { avatar: { floor: 2, x: 400 }, hand: 3, tutorial: { walk: true }, pad: true });
    assert.deepStrictEqual(p.objects.map(x => [x.object.id, x.bag.slot]), [['o0123456789', 3], ['o00000000cd', null]]);
    assert.strictEqual(C.decodePlayer(C.encodePlayer({ player: { hand: 0 } })).objects, undefined, 'the stored settings document has no objects');
    assert.throws(() => C.decodePlayer(sk), /not a ccws-player/);
  }
  console.log('ccws documents: ok');
}

async function main() {
  documents();
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-ccws-'));
  let srv = await start({ SB_WSPC: '1' }, data);
  const root = client(null);
  try {
    let r;
    // pages
    for (const p of ['/ccws', '/space', '/ccws/', '/ccws/web/space.js', '/ccws/web/ccws.css', '/shared/ccws.js']) assert.strictEqual((await root('GET', p)).status, 200, p);
    assert.strictEqual((await root('GET', '/zzzz9999/ccws')).status, 404, 'no such instance');

    // the map: the lobby, then one floor per workspace (numbers stay once given)
    r = await root('GET', '/ccws/api/space');
    assert.deepStrictEqual(r.data.floors.map(f => [f.n, f.kind]), [[1, 'lobby']]);
    const ws1 = (await root('POST', '/wspc/api/ws', { name: '연구실' })).data.id;
    const ws2 = (await root('POST', '/wspc/api/ws', { name: '도서관' })).data.id;
    r = await root('GET', '/ccws/api/space');
    assert.deepStrictEqual(r.data.floors.map(f => [f.n, f.name, f.ws || null]), [[1, '로비', null], [2, '연구실', ws1], [3, '도서관', ws2]]);
    assert.ok(r.data.me.notices, 'the root posts notices');
    assert.ok(fs.readFileSync(path.join(data, 'ccws', 'map.sbml'), 'utf8').includes('kind="ccws-map"'), 'MapObjs are kept as .sbml');

    // instances: an outsider sees the floors but enters only the lobby; a member of ws1 enters floor 2
    const inst = async () => (await root('POST', '/api/instances', {})).data.code;
    const member = await inst(), outsider = await inst();
    const M = client(member), O = client(outsider);
    assert.strictEqual((await root('POST', `/wspc/api/ws/${ws1}/members`, { code: member })).status, 200);
    r = await O('GET', '/ccws/api/space');
    assert.deepStrictEqual(r.data.floors.map(f => f.enter), [true, false, false], 'only the lobby for an outsider');
    assert.strictEqual(r.data.floors[1].ws, undefined, 'a locked floor does not name its workspace');
    assert.strictEqual(r.data.me.notices, false);
    assert.deepStrictEqual((await M('GET', '/ccws/api/space')).data.floors.map(f => f.enter), [true, true, false]);
    assert.strictEqual((await O('GET', '/ccws/api/floors/2')).status, 403);
    assert.strictEqual((await root('GET', '/ccws/api/floors/9')).status, 404);

    // placing: request -> allowed, data -> ready, ack -> placed
    const note = { id: C.newId(), kind: 'note', name: '쪽지', by: member, created: 5, code: '3-local', data: { text: '안녕' } };
    assert.strictEqual((await O('POST', '/ccws/api/place', { floor: 2, x: 400, id: note.id, kind: 'note' })).status, 403, 'not on a floor it cannot enter');
    assert.strictEqual((await M('POST', '/ccws/api/place', { floor: 2, x: 99999, id: note.id, kind: 'note' })).status, 400, 'x within the floor');
    assert.strictEqual((await M('POST', '/ccws/api/place', { floor: 2, x: 400, id: 'bad', kind: 'note' })).status, 400);
    r = await M('POST', '/ccws/api/place', { floor: 2, x: 400, id: note.id, kind: 'note', size: 300 });
    assert.strictEqual(r.status, 200); const t = r.data.ticket;
    assert.strictEqual((await M('POST', '/ccws/api/place', { floor: 2, x: 500, id: note.id, kind: 'note' })).status, 409, 'the id is reserved while it is placed');
    assert.strictEqual((await M('POST', `/ccws/api/place/${t}/ack`, {})).status, 409, 'ack before the data');
    assert.strictEqual((await root('POST', `/ccws/api/place/${t}/data`, { sbml: C.encode(note) })).status, 403, 'the ticket is the placer\'s');
    assert.strictEqual((await M('POST', `/ccws/api/place/${t}/data`, { sbml: C.encode(Object.assign({}, note, { kind: 'crate' })) })).status, 409, 'not the object announced');
    r = await M('POST', `/ccws/api/place/${t}/data`, { sbml: C.encode(note) });
    assert.ok(r.data.ready);
    r = await M('POST', `/ccws/api/place/${t}/ack`, {});
    assert.strictEqual(r.status, 201, JSON.stringify(r.data));
    assert.deepStrictEqual([r.data.object.floor, r.data.object.x, r.data.object.note], [2, 400, '안녕']);
    assert.strictEqual((await M('POST', `/ccws/api/place/${t}/ack`, {})).status, 410, 'a ticket is used once');
    r = await M('GET', '/ccws/api/floors/2');
    assert.deepStrictEqual(r.data.objects.map(o => o.id), [note.id]);

    // the placed object is a wspc entry of the floor's workspace (folder ccws), named ob:<id>
    r = await root('GET', `/wspc/api/ws/${ws1}`);
    const ent = r.data.entries.find(e => e.oid === note.id);
    assert.ok(ent && ent.ccws === 'object' && ent.type === 'data' && ent.ext === 'sbml', JSON.stringify(r.data.entries));
    assert.strictEqual(r.data.folders.find(f => f.id === ent.folder).name, 'ccws');
    assert.strictEqual((await root('GET', `/wspc/api/resolve?name=ob:${note.id}`)).data.id, ent.id);
    assert.ok(C.decode((await root('GET', `/wspc/api/ws/${ws1}/entries/${ent.id}`)).data.body).data.text === '안녕', 'readable through wspc');
    assert.strictEqual((await root('POST', `/wspc/api/ws/${ws1}/entries/${ent.id}/approval`, { stamp: 0 })).status, 403, 'wspc does not commit a ccws object');
    assert.strictEqual((await root('POST', `/wspc/api/ws/${ws1}/entries/${ent.id}`, { folder: 'root' })).status, 403, 'nor move it out of the ccws folder');
    assert.strictEqual((await root('POST', `/wspc/api/ws/${ws1}/entries/${ent.id}`, { name: 'renamed' })).status, 200, 'renaming is fine');
    assert.strictEqual((await root('POST', `/wspc/api/ws/${ws1}/entries`, { folder: 'root', type: 'data', ext: 'sbml', name: 'copy', body: C.encode(note) })).status, 201, 'an object document is valid data');

    // atomic saves guarded by the state code
    r = await M('GET', `/ccws/api/objects/${note.id}`);
    const code0 = r.data.code, o1 = C.decode(r.data.sbml);
    assert.ok(/^4-[0-9a-f]{6}$/.test(code0), code0);
    o1.data.text = '고쳤다';
    r = await M('POST', `/ccws/api/objects/${note.id}/state`, { code: code0, sbml: C.encode(o1) });
    assert.strictEqual(r.status, 200); const code1 = r.data.code;
    assert.notStrictEqual(code1, code0);
    r = await root('POST', `/ccws/api/objects/${note.id}/state`, { code: code0, sbml: C.encode(o1) });
    assert.deepStrictEqual([r.status, r.data.code], [409, 'behind'], 'a save from an old state is refused');
    assert.strictEqual((await O('GET', `/ccws/api/objects/${note.id}`)).status, 403);
    const versions = (await root('GET', `/wspc/api/ws/${ws1}/entries/${ent.id}/versions`)).data;
    assert.deepStrictEqual([versions.latest, versions.versions.length], [0, 1], 'no history');

    // picking up: request -> allowed (locked), the server sends the data, ready -> ack (removed)
    r = await M('POST', '/ccws/api/pick', { id: note.id });
    const pt = r.data.ticket;
    assert.strictEqual((await root('POST', '/ccws/api/pick', { id: note.id })).status, 409, 'locked while picked up');
    assert.strictEqual((await M('POST', `/ccws/api/objects/${note.id}/state`, { code: code1, sbml: C.encode(o1) })).status, 409, 'no saves while picked up');
    assert.strictEqual((await M('POST', `/ccws/api/pick/${pt}/ready`, {})).status, 409, 'ready before the data');
    r = await M('GET', `/ccws/api/pick/${pt}`);
    const got = C.decode(r.data.sbml);
    assert.deepStrictEqual([got.data.text, got.floor, got.code], ['고쳤다', undefined, code1], 'the data leaves the map without its place');
    r = await M('POST', `/ccws/api/pick/${pt}/ready`, {});
    assert.ok(r.data.ack);
    assert.strictEqual((await M('GET', '/ccws/api/floors/2')).data.objects.length, 0);
    assert.strictEqual((await root('GET', `/wspc/api/ws/${ws1}/entries/${ent.id}`)).status, 404, 'the entry left with it');

    // the lobby: open to every instance with sync/write; objects kept outside the workspaces
    const lan = { id: C.newId(), kind: 'lantern', data: { lit: true } };
    r = await O('POST', '/ccws/api/place', { floor: 1, x: 300, id: lan.id, kind: 'lantern' });
    await O('POST', `/ccws/api/place/${r.data.ticket}/data`, { sbml: C.encode(lan) });
    assert.strictEqual((await O('POST', `/ccws/api/place/${r.data.ticket}/ack`, {})).status, 201);
    assert.ok(fs.existsSync(path.join(data, 'ccws', 'lobby', lan.id + '.sbml')));
    assert.strictEqual((await root('GET', `/wspc/api/resolve?name=ob:${lan.id}`)).status, 404, 'a lobby object is no wspc entry');
    assert.strictEqual((await M('GET', '/ccws/api/floors/1')).data.objects[0].lit, true);

    // a workspace that is gone takes its floor away; the numbers of the others stay
    assert.strictEqual((await M('DELETE', `/wspc/api/ws/${ws1}`)).status, 403, 'only the owner or the root deletes a workspace');
    assert.strictEqual((await root('DELETE', `/wspc/api/ws/${ws1}`)).status, 200);
    const ws3 = (await root('POST', '/wspc/api/ws', { name: '탑' })).data.id;
    r = await root('GET', '/ccws/api/space');
    assert.deepStrictEqual(r.data.floors.map(f => [f.n, f.ws || null]), [[1, null], [3, ws2], [4, ws3]]);

    // notices: sys/canvas + sys/destructive
    assert.strictEqual((await O('POST', '/ccws/api/notices', { title: 't', text: 'x' })).status, 403);
    r = await root('POST', '/ccws/api/notices', { title: '성채 개방', text: '환영합니다' });
    assert.strictEqual(r.status, 201);
    assert.strictEqual((await O('GET', '/ccws/api/notices')).data[0].title, '성채 개방');
    assert.strictEqual((await O('DELETE', `/ccws/api/notices/${r.data.id}`)).status, 403);
    assert.strictEqual((await root('DELETE', `/ccws/api/notices/${r.data.id}`)).status, 200);

    // mirrors: a channel entered with the mirror's key or a shard's token
    r = await M('POST', '/ccws/api/mirrors', { name: '회의실 거울' });
    const mir = r.data, MB = `/ccws/api/mirrors/${mir.id}`;
    assert.ok(/^c[0-9a-f]{10}$/.test(mir.id) && mir.key);
    assert.strictEqual((await O('POST', `${MB}/join`, { nick: 'o' })).status, 403, 'no invitation');
    assert.strictEqual((await O('POST', `${MB}/shards`, { key: 'wrong' })).status, 403);
    const shard = (await M('POST', `${MB}/shards`, { key: mir.key })).data;
    const jo = (await O('POST', `${MB}/join`, { nick: '손님', token: shard.token })).data;
    assert.strictEqual(jo.role, 'guest');
    const jm = (await M('POST', `${MB}/join`, { nick: '주인', key: mir.key })).data;
    assert.strictEqual(jm.role, 'owner');
    assert.strictEqual((await O('POST', `${MB}/messages`, { ctx: jo.ctx, text: '안녕하세요' })).status, 201);
    assert.strictEqual((await O('POST', `${MB}/messages`, { ctx: jo.ctx, text: 'x', files: [{ name: 'a.txt', text: 'a' }] })).status, 400, 'text only');
    assert.strictEqual((await M('POST', `${MB}/messages`, { ctx: jo.ctx, text: 'x' })).status, 403, 'a context is its instance\'s');
    r = await M('GET', `${MB}?after=0&ctx=${jm.ctx}`);
    assert.deepStrictEqual(r.data.messages.map(m => m.sys || m.text), ['join', 'join', '안녕하세요']);
    assert.strictEqual((await M('POST', `${MB}/doc`, { key: mir.key })).status, 404, 'the channel data stays on the server');
    const chDoc = fs.readFileSync(path.join(data, 'ccws', 'mirrors', `${mir.id}.sbml`), 'utf8');
    assert.ok(chDoc.includes('kind="chat-channel"') && chDoc.includes('안녕하세요'), 'kept in the wspc chat-channel format');
    // a mirror on the map refers to its channel; when the channel is gone it is a broken mirror, which can be destroyed
    const mo = { id: C.newId(), kind: 'mirror', name: '회의실 거울', channel: { id: mir.id, key: mir.key, name: mir.name } };
    const placeIt = async (cl, o, x) => { const p = (await cl('POST', '/ccws/api/place', { floor: 1, x, id: o.id, kind: o.kind })).data; await cl('POST', `/ccws/api/place/${p.ticket}/data`, { sbml: C.encode(o) }); return cl('POST', `/ccws/api/place/${p.ticket}/ack`, {}); };
    assert.strictEqual((await placeIt(M, mo, 700)).status, 201);
    const stored = C.decode(fs.readFileSync(path.join(data, 'ccws', 'lobby', mo.id + '.sbml'), 'utf8'));
    assert.deepStrictEqual(stored.channel, mo.channel, 'only the reference is in the object');
    assert.ok(!/chat-channel/.test(fs.readFileSync(path.join(data, 'ccws', 'lobby', mo.id + '.sbml'), 'utf8')));
    assert.strictEqual((await M('GET', '/ccws/api/floors/1')).data.objects.find(o => o.id === mo.id).broken, false);
    assert.strictEqual((await M('POST', `/ccws/api/objects/${mo.id}/destroy`, {})).status, 403, 'a whole mirror is not destroyed');
    assert.strictEqual((await M('POST', `/ccws/api/objects/${lan.id}/destroy`, {})).status, 403, 'nor any other object');
    assert.deepStrictEqual((await O('POST', '/ccws/api/mirrors/check', { ids: [mir.id, 'c0000000000'] })).data.missing, ['c0000000000']);
    for (const x of ['json', 'sbml']) fs.unlinkSync(path.join(data, 'ccws', 'mirrors', `${mir.id}.${x}`));
    assert.deepStrictEqual((await O('POST', '/ccws/api/mirrors/check', { ids: [mir.id] })).data.missing, [mir.id]);
    assert.strictEqual((await M('POST', `${MB}/join`, { nick: 'x', key: mir.key })).status, 410, 'gone');
    assert.strictEqual((await O('POST', `${MB}/join`, { nick: 'x', token: shard.token })).status, 410, 'its shards lead nowhere');
    assert.strictEqual((await M('POST', '/ccws/api/mirrors', { id: mir.id, key: mir.key, name: 'x' })).status, 201, 'opening a channel never revives an old id');
    assert.ok(!fs.existsSync(path.join(data, 'ccws', 'mirrors', `${mir.id}.json`)));
    assert.strictEqual((await M('GET', '/ccws/api/floors/1')).data.objects.find(o => o.id === mo.id).broken, true, 'shown broken on the map');
    assert.strictEqual((await O('POST', `/ccws/api/objects/${mo.id}/destroy`, {})).status, 200, 'anyone who may change the floor destroys it');
    assert.ok(!(await M('GET', '/ccws/api/floors/1')).data.objects.some(o => o.id === mo.id));
    assert.strictEqual((await M('POST', `/ccws/api/objects/${mo.id}/destroy`, {})).status, 404);

    // sketchboards: pad canvases ob_<id>_<n>, pulled back as canvas documents
    const sid = C.newId();
    r = await M('POST', '/ccws/api/sketch/new', { id: sid, n: 1 });
    assert.deepStrictEqual(r.data, { n: 1, name: 'canvas 1', pad: `ob_${sid}_1` });
    assert.strictEqual((await M('GET', `/api/canvases/ob_${sid}_1`)).status, 200, 'an ordinary pad canvas');
    r = await M('POST', '/ccws/api/sketch/pull', { id: sid, ns: [1, 2] });
    assert.deepStrictEqual(r.data.canvases.map(c => c.n), [1], 'only canvases that exist');
    const cdoc = r.data.canvases[0].doc;
    assert.strictEqual(X.decode(cdoc).kind, 'canvas');
    r = await M('POST', '/ccws/api/sketch/open', { id: sid, canvases: [{ n: 1, doc: cdoc }, { n: 2, doc: '' }] });
    assert.deepStrictEqual(r.data.canvases.map(c => c.pad), [`ob_${sid}_1`, `ob_${sid}_2`]);
    assert.strictEqual((await O('POST', '/ccws/api/sketch/open', { id: sid, canvases: [{ n: 1, doc: '' }] })).status, 409, 'another bag\'s sketchboard copy is not replaced');
    assert.strictEqual((await M('POST', '/ccws/api/sketch/open', { id: sid, canvases: [{ n: 1, doc: 'not a canvas' }] })).status, 400);
    console.log('all ccws tests passed');
  } finally { srv.kill(); await sleep(200); fs.rmSync(data, { recursive: true, force: true }); }
}
main().catch(e => { console.error(e); process.exit(1); });
