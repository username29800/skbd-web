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
    // (events by long polling, shared/feed.js: an instance's poll waits and is answered by the notice)
    let ev = (await O('GET', '/ccws/api/events')).data;
    assert.deepStrictEqual([ev.reset, ev.events], [true, []], 'the first poll is a reset');
    const evWait = O('GET', `/ccws/api/events?after=${ev.seq}&epoch=${ev.epoch}&wait=1`), evT0 = Date.now();
    await sleep(100);
    assert.strictEqual((await O('POST', '/ccws/api/notices', { title: 't', text: 'x' })).status, 403);
    r = await root('POST', '/ccws/api/notices', { title: '성채 개방', text: '환영합니다' });
    assert.strictEqual(r.status, 201);
    ev = (await evWait).data;
    assert.ok(Date.now() - evT0 < 3000, 'answered on the notice');
    assert.deepStrictEqual(ev.events.map(e => e.type), ['notices']);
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

    // workspace floors: boards, the vault, the shop, the deck, throws
    const ws4 = (await root('POST', '/wspc/api/ws', { name: '공방' })).data.id;
    await root('POST', `/wspc/api/ws/${ws4}/members`, { code: member });
    r = await M('GET', '/ccws/api/space');
    const f2 = r.data.floors.find(f => f.ws === ws4), FN = f2.n;
    for (const k of ['quest', 'bounty', 'memo', 'image', 'vault', 'shop']) assert.ok(f2.mapobjs.some(o => o.kind === k), 'the floor has a ' + k);
    assert.ok(!r.data.floors[0].mapobjs.some(o => o.kind === 'quest'), 'the lobby has no workspace boards');
    assert.strictEqual((await M('GET', '/ccws/api/floors/1/boards/quest')).status, 404, 'boards are on workspace floors');
    assert.strictEqual((await O('GET', `/ccws/api/floors/${FN}/boards/quest`)).status, 403, 'only those who enter the floor');
    const QB = `/ccws/api/floors/${FN}/boards/quest`;
    const qa = (await M('POST', QB, { op: 'add', name: '보고서', phases: 2, priority: 2 })).data.item;
    const qb = (await M('POST', QB, { op: 'add', name: '긴급', phases: 3, priority: 5 })).data.item;
    assert.strictEqual((await M('POST', QB, { op: 'add', name: 'x', phases: 0 })).status, 400);
    r = await M('GET', QB);
    assert.deepStrictEqual(r.data.items.map(q => q.name), ['긴급', '보고서'], 'priority, high first');
    assert.strictEqual((await M('POST', QB, { op: 'complete', id: qa.id })).status, 400, 'not at full progress');
    assert.strictEqual((await M('POST', QB, { op: 'delete', id: qa.id })).status, 400, 'an active quest is not deleted');
    r = await M('POST', QB, { op: 'progress', id: qa.id, done: 2 });
    assert.deepStrictEqual([r.data.item.done, r.data.item.phases], [2, 2]);
    assert.strictEqual((await M('POST', QB, { op: 'pause', id: qa.id })).status, 400, 'a full quest is completed, not paused');
    assert.strictEqual((await M('POST', QB, { op: 'complete', id: qa.id })).data.item.state, 'completed');
    assert.strictEqual((await M('POST', QB, { op: 'pause', id: qb.id })).data.item.state, 'paused');
    assert.strictEqual((await M('POST', QB, { op: 'resume', id: qb.id })).data.item.state, 'active');
    assert.strictEqual((await M('POST', QB, { op: 'stop', id: qb.id })).data.item.state, 'stopped');
    for (const q of [qa, qb]) assert.strictEqual((await M('POST', QB, { op: 'delete', id: q.id })).status, 200);
    let tree = (await root('GET', `/wspc/api/ws/${ws4}`)).data;
    const qe = tree.entries.find(e => e.name === 'quest-board');
    assert.ok(qe && qe.ext === 'sbml' && qe.ccws === 'board' && qe.board === 'quest', 'the quest board is an .sbml entry of the workspace');
    assert.ok(C.isBoardDoc((await root('GET', `/wspc/api/ws/${ws4}/entries/${qe.id}/raw`)).data), 'kind ccws-board');
    assert.strictEqual((await root('POST', `/wspc/api/ws/${ws4}/entries/${qe.id}/approval`, { stamp: 0 })).status, 403, 'wspc does not commit a board');

    // bounty board: the author, its direct parent, the owner manage an issue; completing pays the reward into the vault
    await root('POST', '/api/settings', { sessionMode: true }); // parents are given in session mode (and stay)
    const child = (await root('POST', '/api/instances', { parent: member })).data.code;
    await root('POST', '/api/settings', { sessionMode: false });
    const other = await inst();
    for (const c of [child, other]) await root('POST', `/wspc/api/ws/${ws4}/members`, { code: c });
    const K = client(child), Q = client(other), BB = `/ccws/api/floors/${FN}/boards/bounty`;
    const spec = (await root('POST', `/wspc/api/ws/${ws4}/entries`, { type: 'markdown', name: 'spec', body: '# 명세' })).data;
    r = await K('POST', BB, { op: 'add', type: 'bug', title: '버그', body: '**굵게**', reward: 100, attach: [{ type: 'entry', entry: spec.id }] });
    assert.strictEqual(r.status, 201);
    const iss = r.data.item;
    assert.deepStrictEqual([iss.by, iss.state, iss.reward, iss.attach.map(x => [x.type, x.name, x.ext])], [child, 'open', 100, [['entry', 'spec', 'md']]]);
    assert.strictEqual((await K('POST', BB, { op: 'add', type: 'nope', title: 'x' })).status, 400);
    assert.strictEqual((await K('POST', BB, { op: 'add', type: 'add', title: 'x', attach: [{ type: 'entry', entry: spec.id }, { type: 'object', sbml: C.encode(note) }] })).status, 400, 'one kind of attachment');
    r = await K('POST', BB, { op: 'add', type: 'add', title: '도구 첨부', reward: 0, attach: [{ type: 'object', sbml: C.encode(note) }] });
    assert.strictEqual(C.decode(r.data.item.attach[0].sbml).kind, 'note', 'a tool object is kept inside the issue');
    r = await Q('GET', BB);
    assert.deepStrictEqual(r.data.items.map(x => x.title), ['도구 첨부', '버그'], 'newest first');
    assert.deepStrictEqual(r.data.items.map(x => x.mine), [false, false]);
    assert.strictEqual((await Q('POST', BB, { op: 'done', id: iss.id })).status, 403, 'not the author or its parent');
    assert.strictEqual((await M('GET', BB)).data.items.find(x => x.id === iss.id).mine, true, 'the direct parent manages it');
    // editing: the author and its direct parent (and the owner); the author and the time of writing stay
    r = await K('POST', BB, { op: 'edit', id: iss.id, title: '버그 (재현됨)', body: '## 재현\n1. 단계' });
    assert.deepStrictEqual([r.status, r.data.item.title, r.data.item.body, r.data.item.by, r.data.item.t, r.data.item.editedBy], [200, '버그 (재현됨)', '## 재현\n1. 단계', child, iss.t, child]);
    assert.deepStrictEqual(r.data.item.attach, iss.attach, 'fields not given stay');
    r = await M('POST', BB, { op: 'edit', id: iss.id, type: 'review', reward: 120, attach: [] });
    assert.deepStrictEqual([r.data.item.type, r.data.item.reward, r.data.item.attach, r.data.item.editedBy], ['review', 120, [], member]);
    assert.strictEqual((await Q('POST', BB, { op: 'edit', id: iss.id, title: 'x' })).status, 403, 'not for others');
    assert.strictEqual((await K('POST', BB, { op: 'edit', id: iss.id, type: 'nope' })).status, 400);
    assert.strictEqual((await K('POST', BB, { op: 'edit', id: iss.id })).status, 400, 'something to change');
    r = await K('POST', BB, { op: 'edit', id: iss.id, reward: 100, attach: [{ type: 'entry', entry: spec.id }] });
    assert.deepStrictEqual(r.data.item.attach.map(x => x.name), ['spec']);
    assert.strictEqual(C.decodeBoard(C.encodeBoard('bounty', [r.data.item])).items[0].editedBy, child, 'kept in the board document');
    assert.strictEqual((await M('POST', BB, { op: 'pause', id: iss.id })).data.item.state, 'paused');
    assert.strictEqual((await K('POST', BB, { op: 'resume', id: iss.id })).data.item.state, 'open');
    r = await M('POST', BB, { op: 'done', id: iss.id });
    assert.deepStrictEqual([r.data.item.state, r.data.item.closedBy], ['done', member]);
    assert.strictEqual((await M('POST', BB, { op: 'done', id: iss.id })).status, 400, 'once');
    assert.strictEqual((await K('POST', BB, { op: 'edit', id: iss.id, reward: 999 })).status, 409, 'a paid reward does not change');
    assert.strictEqual((await K('POST', BB, { op: 'edit', id: iss.id, reward: 100, title: '버그 (고침)' })).data.item.title, '버그 (고침)', 'the rest still can');
    r = await Q('GET', `/ccws/api/floors/${FN}/vault`);
    assert.strictEqual(r.data.gold, 100, 'the reward went into the floor vault');
    assert.deepStrictEqual([r.data.ledger[0].amount, r.data.ledger[0].by], [100, child]);
    tree = (await root('GET', `/wspc/api/ws/${ws4}`)).data;
    const ve = tree.entries.find(e => e.ccws === 'vault');
    assert.ok(ve && ve.ext === 'skbd', 'the vault is an .skbd entry');
    const vraw = (await root('GET', `/wspc/api/ws/${ws4}/entries/${ve.id}/raw`)).data;
    assert.strictEqual(C.decodeVault(typeof vraw === 'string' ? vraw : JSON.stringify(vraw)).gold, 100);
    assert.strictEqual((await K('POST', BB, { op: 'delete', id: iss.id })).status, 200, 'the author deletes');

    // memo and image boards: anonymous; deleted with sys/destructive or by the owner
    const MEMO = `/ccws/api/floors/${FN}/boards/memo`, IB = `/ccws/api/floors/${FN}/boards/image`;
    r = await Q('POST', MEMO, { op: 'add', text: '익명 메모' });
    const memo = r.data.item;
    assert.ok(memo.by === undefined && !JSON.stringify((await root('GET', MEMO)).data).includes(other), 'no author is kept');
    const qmod = (await Q('GET', MEMO)).data.moderate, qcaps = (await root('GET', `/api/instances/${other}`)).data.caps || [];
    assert.strictEqual(qmod, qcaps.indexOf('sys/destructive') >= 0);
    assert.strictEqual((await Q('POST', MEMO, { op: 'delete', id: memo.id })).status, qmod ? 200 : 403);
    if (!qmod) assert.strictEqual((await root('POST', MEMO, { op: 'delete', id: memo.id })).status, 200, 'the owner (root) deletes');
    const R = require('../shared/raster.js'), png = Buffer.from(R.encodePNG(R.blank(2, 2), require('zlib').deflateSync)).toString('base64');
    assert.strictEqual((await Q('POST', IB, { op: 'add', title: '그림', mime: 'image/jpeg', data: png })).status, 400, 'the bytes must match the type');
    r = await Q('POST', IB, { op: 'add', title: '그림', mime: 'image/png', data: png });
    assert.strictEqual(r.status, 201);
    r = await Q('GET', IB);
    assert.deepStrictEqual([r.data.items[0].title, r.data.items[0].data, r.data.items[0].by], ['그림', png, undefined]);
    assert.strictEqual(r.data.imageMax, (await root('GET', '/wspc/api/info')).data.cloudMin, 'the image limit is the cloud object minimum');
    // the limit is read at upload time: a smaller cloud object minimum refuses the same image
    const pngLen = Buffer.from(png, 'base64').length;
    assert.strictEqual((await root('POST', '/wspc/api/settings', { cloudMin: pngLen })).status, 200);
    r = await Q('POST', IB, { op: 'add', title: '큰 그림', mime: 'image/png', data: png });
    assert.ok(r.status === 413 && /smaller than the cloud object minimum \(\d+ bytes/.test(r.data.error), JSON.stringify(r));
    assert.strictEqual((await Q('GET', IB)).data.imageMax, pngLen);
    await root('POST', '/wspc/api/settings', { cloudMin: pngLen + 1 });
    assert.strictEqual((await Q('POST', IB, { op: 'add', title: '딱 맞는 그림', mime: 'image/png', data: png })).status, 201, 'one byte smaller is fine');
    await root('POST', '/wspc/api/settings', { cloudMin: 8 * 1024 * 1024 });

    // the shop: pays from the vault; the floor extension adds a deck and a ladder; decorations and special objects
    const SH = `/ccws/api/floors/${FN}/shop`;
    assert.strictEqual((await M('POST', SH, { item: 'expand' })).status, 409, '100 gold is not enough');
    const big = (await M('POST', BB, { op: 'add', type: 'milestone', title: '큰일', reward: 1000 })).data.item;
    await M('POST', BB, { op: 'done', id: big.id });
    assert.strictEqual((await O('POST', SH, { item: 'plant', x: 600 })).status, 403, 'not a member of the floor');
    assert.strictEqual((await M('POST', '/ccws/api/place', { floor: FN, x: 600, level: 1, id: C.newId(), kind: 'note' })).status, 400, 'no deck yet');
    r = await M('POST', SH, { item: 'expand' });
    assert.deepStrictEqual([r.data.deck, r.data.gold], [1, 800]);
    assert.strictEqual((await M('POST', SH, { item: 'expand' })).status, 409, 'once');
    r = await M('GET', '/ccws/api/space');
    const f2b = r.data.floors.find(f => f.n === FN);
    assert.strictEqual(f2b.deck, 1);
    assert.ok(f2b.mapobjs.some(o => o.kind === 'ladder'), 'a ladder next to the elevator');
    r = await M('POST', SH, { item: 'painting', x: 700, level: 1, color: 'blue' });
    assert.deepStrictEqual([r.data.mapobj.kind, r.data.mapobj.level, r.data.mapobj.color, r.data.gold], ['painting', 1, 'blue', 760]);
    assert.ok(fs.readFileSync(path.join(data, 'ccws', 'map.sbml'), 'utf8').includes('kind="painting"'), 'decorations are MapObjs');
    // decorations move (only their place in the map); fixed parts do not
    const pid = r.data.mapobj.id, MV = id => `/ccws/api/floors/${FN}/mapobjs/${id}/move`;
    r = await M('POST', MV(pid), { x: 900, level: 0 });
    assert.deepStrictEqual([r.status, r.data.mapobj.x, r.data.mapobj.level], [200, 900, undefined]);
    r = await M('GET', '/ccws/api/space');
    assert.deepStrictEqual(r.data.floors.find(f => f.n === FN).mapobjs.filter(o => o.id === pid).map(o => [o.x, o.level || 0, o.color]), [[900, 0, 'blue']]);
    assert.strictEqual((await M('POST', MV(pid), { x: 640, level: 1 })).data.mapobj.level, 1, 'onto the deck');
    assert.strictEqual((await M('POST', MV(pid), { x: 5 })).status, 400, 'inside the floor');
    assert.strictEqual((await O('POST', MV(pid), { x: 700 })).status, 403, 'not for those who cannot enter');
    assert.strictEqual((await M('POST', MV('nope'), { x: 700 })).status, 404);
    const fixed = f2b.mapobjs.find(o => o.kind === 'quest').id;
    assert.strictEqual((await M('POST', MV(fixed), { x: 700 })).status, 403, 'a board is a fixed part');
    assert.strictEqual((await M('POST', MV(`m${FN}-ladder`), { x: 700 })).status, 403, 'so is the ladder');
    r = await M('POST', SH, { item: 'lantern', color: 'purple', shape: 'star' });
    const lant = C.decode(r.data.object);
    assert.deepStrictEqual([lant.kind, lant.data.color, lant.data.shape], ['lantern', 'purple', 'star']);
    r = await M('POST', SH, { item: 'ball', color: 'green' });
    const ballO = C.decode(r.data.object);
    assert.strictEqual(ballO.kind, 'ball');
    assert.strictEqual((await M('POST', SH, { item: 'nope' })).status, 404);

    // a throw: the server works out the landing and records the flight; lying on the deck (level 1)
    assert.strictEqual((await M('POST', '/ccws/api/place', { floor: FN, x: 500, id: note.id, kind: 'crate', throw: { x0: 500, y0: 12, vx: 150, vy: 170 } })).status, 400, 'only throwables are thrown');
    r = await M('POST', '/ccws/api/place', { floor: FN, x: 0, level: 1, id: ballO.id, kind: 'ball', size: 10, throw: { x0: 500, y0: 12, vx: 150, vy: 170 } });
    assert.strictEqual(r.status, 200);
    const land = Math.round(C.flight({ x0: 500, y0: 12, vx: 150, vy: 170 }).x1);
    assert.strictEqual(r.data.x, land, 'the server decides where it lands');
    await M('POST', `/ccws/api/place/${r.data.ticket}/data`, { sbml: C.encode(ballO) });
    r = await M('POST', `/ccws/api/place/${r.data.ticket}/ack`, {});
    assert.deepStrictEqual([r.data.thrown.x0, r.data.thrown.x1, r.data.thrown.formula, typeof r.data.thrown.t], [500, land, C.THROW_FORMULA, 'number']);
    r = await M('GET', `/ccws/api/floors/${FN}`);
    assert.ok(r.data.throws.some(x => x.id === ballO.id) && typeof r.data.now === 'number', 'recent throws come with the floor');
    assert.deepStrictEqual([r.data.objects.find(o => o.id === ballO.id).level, r.data.objects.find(o => o.id === ballO.id).x], [1, land]);
    assert.ok(JSON.parse(fs.readFileSync(path.join(data, 'ccws', 'throws.json'), 'utf8'))[0].id === ballO.id, 'kept with the server\'s ccws data');
    console.log('all ccws tests passed');
  } finally { srv.kill(); await sleep(200); fs.rmSync(data, { recursive: true, force: true }); }
}
main().catch(e => { console.error(e); process.exit(1); });
