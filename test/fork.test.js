// wspc-web fork (copy + paste) and move: node test/fork.test.js
'use strict';
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const vm = require('vm');
const assert = require('assert');
const I18NENV = require('./i18n-env');
const crypto = require('crypto');
const D = require('../shared/diff.js');

const PORT = 21000 + Math.floor(Math.random() * 1000);
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));

function client(inst) {
  return async (method, url, body) => {
    const headers = { 'Content-Type': 'application/json' };
    if (inst) headers['X-SB-Instance'] = inst;
    const r = await fetch(BASE + url, { method, headers, body: body ? JSON.stringify(body) : undefined, redirect: 'manual' });
    const ct = r.headers.get('content-type') || '';
    return { status: r.status, data: ct.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()), headers: r.headers };
  };
}

/** the explorer's paste rules (wspc/web/explorer.js W.exPastePlan), outside a browser */
function pasteUnit() {
  const W = { listeners: [], apps: {} }, win = { WSPC: W, WM: { $: () => ({}), esc: s => s } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'wspc', 'web', 'explorer.js'), 'utf8'), Object.assign({ window: win, WSPC: W, WM: win.WM, self: win }, I18NENV.ctx()));
  const fl = [{ id: 'root', parent: null }, { id: 'a', parent: 'root' }, { id: 'b', parent: 'a' }, { id: 'c', parent: 'root' }];
  const ents = [{ id: 'e1', folder: 'a' }];
  const plan = (clip, to, ws) => JSON.parse(JSON.stringify(W.exPastePlan(clip, to, ws || 'w1', fl, ents))); // objects of the vm context
  assert.deepStrictEqual(plan(null, 'c'), { error: '복사하거나 잘라 낸 항목이 없습니다' });
  assert.deepStrictEqual(plan({ op: 'copy', ws: 'w1', kind: 'e', id: 'e1' }, 'c'), { op: 'fork', kind: 'entry', id: 'e1', from: 'w1', folder: 'c' });
  assert.deepStrictEqual(plan({ op: 'copy', ws: 'w0', kind: 'f', id: 'a' }, 'c'), { op: 'fork', kind: 'folder', id: 'a', from: 'w0', folder: 'c' }, 'a copy crosses workspaces');
  assert.deepStrictEqual(plan({ op: 'cut', ws: 'w1', kind: 'e', id: 'e1' }, 'c'), { op: 'move', kind: 'entry', id: 'e1', folder: 'c' });
  assert.deepStrictEqual(plan({ op: 'cut', ws: 'w1', kind: 'e', id: 'e1' }, 'a'), { error: '이미 이 폴더에 있습니다', same: true });
  assert.deepStrictEqual(plan({ op: 'cut', ws: 'w0', kind: 'e', id: 'e1' }, 'c'), { error: '다른 워크스페이스로는 옮길 수 없습니다. 복사(포크)해 붙여 넣으세요' });
  assert.deepStrictEqual(plan({ op: 'cut', ws: 'w1', kind: 'f', id: 'a' }, 'b'), { error: '폴더를 자기 자신이나 그 아래로 옮기거나 복사할 수 없습니다' });
  assert.deepStrictEqual(plan({ op: 'copy', ws: 'w1', kind: 'f', id: 'a' }, 'a'), { error: '폴더를 자기 자신이나 그 아래로 옮기거나 복사할 수 없습니다' });
  assert.deepStrictEqual(plan({ op: 'cut', ws: 'w1', kind: 'f', id: 'b' }, 'c'), { op: 'move', kind: 'folder', id: 'b', folder: 'c' });
  assert.deepStrictEqual(plan({ op: 'cut', ws: 'w1', kind: 'f', id: 'root' }, 'c'), { error: '루트 폴더는 옮길 수 없습니다' });
  console.log('explorer paste rules: ok');
}

async function main() {
  pasteUnit();
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'sboard-fork-'));
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: Object.assign({}, process.env, { PORT, SB_DATA: data, SB_APPLY_MS: '0', SB_WSPC: '1' }), stdio: ['ignore', 'pipe', 'inherit'] });
  await sleep(700);
  const root = client(null);
  try {
    const ws = (await root('POST', '/wspc/api/ws', { name: 'Team' })).data.id, W = `/wspc/api/ws/${ws}`;
    const docs = (await root('POST', `${W}/folders`, { name: 'docs' })).data;
    const sub = (await root('POST', `${W}/folders`, { name: 'notes', parent: docs.id })).data;
    const out = (await root('POST', `${W}/folders`, { name: 'out' })).data;
    const mk = async b => { const x = await root('POST', `${W}/entries`, b); assert.strictEqual(x.status, 201, JSON.stringify(x.data)); return x.data; };
    const plan = await mk({ folder: docs.id, type: 'text', name: 'plan', ext: 'txt', body: 'one' });
    const commit = async (id, next) => {
      const e = (await root('GET', `${W}/entries/${id}`)).data;
      const ap = (await root('POST', `${W}/entries/${id}/approval`, { stamp: e.meta.stamp })).data;
      const r = await root('POST', `${W}/entries/${id}/commit`, { approval: ap.approval, stamp: e.meta.stamp, diff: D.toSBML({ hunks: D.diffText(e.body, next) }) });
      assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    };
    await commit(plan.id, 'one\ntwo'); await commit(plan.id, 'one\ntwo\nthree');
    const fork = b => root('POST', `${W}/fork`, b);

    // an entry: version 0 of the copy is the source's head; the history stays with the source
    let r = await fork({ kind: 'entry', id: plan.id, folder: out.id });
    assert.strictEqual(r.status, 201, JSON.stringify(r.data));
    const c1 = r.data;
    assert.deepStrictEqual([c1.kind, c1.folder, c1.name, c1.ext, c1.head, c1.latest, c1.forkOf, String(c1.forkVer), c1.perm], ['entry', out.id, 'plan', 'txt', 0, 0, plan.id, '2', 'inherit']);
    assert.notStrictEqual(c1.id, plan.id);
    assert.strictEqual((await root('GET', `${W}/entries/${c1.id}`)).data.body, 'one\ntwo\nthree');
    assert.strictEqual((await root('GET', `${W}/entries/${c1.id}/versions`)).status, 200);
    await commit(c1.id, 'changed copy');
    assert.strictEqual((await root('GET', `${W}/entries/${plan.id}`)).data.body, 'one\ntwo\nthree', 'the source does not change with the copy');
    // the head after an undo is what is copied
    const e = (await root('GET', `${W}/entries/${plan.id}`)).data, ap = (await root('POST', `${W}/entries/${plan.id}/approval`, { stamp: e.meta.stamp })).data;
    await root('POST', `${W}/entries/${plan.id}/commit`, { approval: ap.approval, stamp: e.meta.stamp, head: 1 });
    // name clashes: " (2)", " (3)"
    r = await fork({ kind: 'entry', id: plan.id, folder: out.id });
    assert.deepStrictEqual([r.data.name, String(r.data.forkVer)], ['plan (2)', '1']);
    assert.strictEqual((await root('GET', `${W}/entries/${r.data.id}`)).data.body, 'one\ntwo');
    assert.strictEqual((await fork({ kind: 'entry', id: plan.id, folder: out.id })).data.name, 'plan (3)');
    assert.strictEqual((await fork({ kind: 'entry', id: plan.id, folder: docs.id })).data.name, 'plan (2)', 'a copy in the same folder');
    assert.strictEqual((await fork({ kind: 'entry', id: plan.id, folder: out.id, name: 'renamed' })).data.name, 'renamed');
    // a binary entry, and a cloud object (copied as it is)
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), crypto.randomBytes(40)]);
    const img = await mk({ folder: docs.id, type: 'image', name: 'pic', ext: 'png', b64: png.toString('base64') });
    r = await fork({ kind: 'entry', id: img.id, folder: out.id });
    assert.ok((await root('GET', `${W}/entries/${r.data.id}/raw`)).data.equals(png), 'image bytes');
    assert.strictEqual((await root('GET', `${W}/entries/${r.data.id}`)).data.body, png.toString('base64'));
    const blob = crypto.randomBytes(700);
    const cloud = await fetch(`${BASE}${W}/cloud?folder=${docs.id}&name=blob&ext=bin`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: blob }).then(x => x.json());
    r = await fork({ kind: 'entry', id: cloud.id, folder: out.id });
    assert.deepStrictEqual([r.status, r.data.type, r.data.sha256], [201, 'cloudobj', cloud.sha256]);
    assert.ok((await root('GET', `${W}/entries/${r.data.id}/raw`)).data.equals(blob), 'cloud object bytes');
    // permission modes are not copied
    const pub = await mk({ folder: docs.id, type: 'markdown', name: 'open', body: '# o', perm: 'wspc-public' });
    assert.strictEqual((await fork({ kind: 'entry', id: pub.id, folder: out.id })).data.perm, 'inherit');

    // a folder: the tree, with fresh ids; names clash the same way
    assert.strictEqual((await root('POST', `${W}/folders/${sub.id}/perm`, { perm: 'wspc-public' })).status, 200);
    await mk({ folder: sub.id, type: 'text', name: 'deep', body: 'd' });
    r = await fork({ kind: 'folder', id: docs.id, folder: out.id });
    assert.strictEqual(r.status, 201, JSON.stringify(r.data));
    assert.deepStrictEqual([r.data.name, r.data.parent, r.data.folders, r.data.entries, r.data.skipped, r.data.forkOf], ['docs', out.id, 2, 6, 0, docs.id]);
    let L = (await root('GET', W)).data;
    const copyNotes = L.folders.find(f => f.parent === r.data.id);
    assert.deepStrictEqual([copyNotes.name, copyNotes.perm || 'inherit', copyNotes.effective], ['notes', 'inherit', 'session'], 'a folder copy takes the destination\'s mode');
    assert.deepStrictEqual(L.entries.filter(x => x.folder === copyNotes.id).map(x => x.name), ['deep']);
    assert.deepStrictEqual(L.entries.filter(x => x.folder === r.data.id).map(x => `${x.name}.${x.ext}`).sort(), ['blob.bin', 'open.md', 'pic.png', 'plan (2).txt', 'plan.txt'].sort());
    assert.strictEqual((await fork({ kind: 'folder', id: docs.id, folder: out.id })).data.name, 'docs (2)');
    // not into itself or below it; root folder only to another workspace
    assert.strictEqual((await fork({ kind: 'folder', id: docs.id, folder: docs.id })).status, 400);
    assert.match((await fork({ kind: 'folder', id: docs.id, folder: sub.id })).data.error, /into itself/);
    assert.strictEqual((await fork({ kind: 'folder', id: 'root', folder: out.id })).status, 400);
    // the chat folder and chat channels stay with the chat
    const chat = L.folders.find(f => f.chat);
    const ch = (await root('POST', `${W}/chat/channels`, { name: 'talk' })).data;
    assert.strictEqual((await fork({ kind: 'folder', id: chat.id, folder: out.id })).status, 403);
    assert.strictEqual((await fork({ kind: 'entry', id: ch.id, folder: out.id })).status, 403);
    assert.strictEqual((await fork({ kind: 'entry', id: plan.id, folder: chat.id })).status, 403, 'nothing is forked into the chat folder');
    assert.strictEqual((await fork({ kind: 'other', id: plan.id })).status, 400);
    assert.strictEqual((await fork({ kind: 'entry', id: 'enope000000', folder: out.id })).status, 404);

    // across workspaces (a member of both)
    const ws2 = (await root('POST', '/wspc/api/ws', { name: 'Other' })).data.id, W2 = `/wspc/api/ws/${ws2}`;
    r = await root('POST', `${W2}/fork`, { kind: 'entry', id: plan.id, folder: 'ws:Other' });
    assert.deepStrictEqual([r.status, r.data.workspace, r.data.folder], [201, ws2, 'root']);
    r = await root('POST', `${W2}/fork`, { kind: 'folder', id: docs.id, from: ws });
    assert.deepStrictEqual([r.status, r.data.workspace, r.data.entries], [201, ws2, 6]);
    r = await root('POST', `${W2}/fork`, { kind: 'folder', id: 'root', from: ws });
    assert.deepStrictEqual([r.status, r.data.name], [201, 'Team'], 'a whole workspace into a folder of another');
    assert.ok(!(await root('GET', W2)).data.folders.some(f => f.parent === r.data.id && f.name === 'chat'), 'without its chat folder');
    assert.strictEqual((await root('POST', `${W2}/fork`, { kind: 'folder', id: docs.id })).status, 404, 'a folder of another workspace needs from');

    // move still works through the rename / move routes, and refuses cycles
    assert.strictEqual((await root('POST', `${W}/entries/${c1.id}`, { folder: docs.id })).data.folder, docs.id);
    assert.strictEqual((await root('POST', `${W}/folders/${docs.id}`, { parent: sub.id })).status, 400);

    // permissions (session mode): sync/read on the source, sys/canvas on the destination
    const inst = async b => (await root('POST', '/api/instances', b || {})).data.code;
    const own = await inst(), mem = await inst(), Own = client(own), Mem = client(mem);
    const mine = (await Own('POST', '/wspc/api/ws', { name: 'Mine' })).data.id, WM = `/wspc/api/ws/${mine}`;
    const mineE = (await Own('POST', `${WM}/entries`, { type: 'text', name: 'mine', body: 'x' })).data;
    await root('POST', `${W}/members`, { code: own }); await root('POST', `${W}/members`, { code: mem });
    const drop = (await root('POST', `${W}/folders`, { name: 'drop' })).data;
    const role = async (name, tags) => { assert.strictEqual((await root('POST', '/api/roles', { name, commits: [tags] })).status, 201); return 'root_' + name; };
    await root('POST', '/api/settings', { sessionMode: true });
    await root('POST', `/api/instances/${own}/role`, { role: await role('reader', ['cap:sync/read', 'canvas:' + docs.id]) });
    await root('POST', `/api/instances/${mem}/role`, { role: await role('copier', ['cap:sync/read', 'cap:sys/canvas', 'canvas:' + docs.id, 'canvas:' + drop.id]) });
    r = await Own('POST', `${WM}/fork`, { kind: 'entry', id: plan.id });
    assert.strictEqual(r.status, 201, 'read on the source is enough to copy into a workspace it owns: ' + JSON.stringify(r.data));
    assert.strictEqual((await Own('POST', `${W}/fork`, { kind: 'entry', id: mineE.id, folder: docs.id })).status, 403, 'no sys/canvas in Team (its own workspace grants nothing there)');
    const outE = (await root('GET', W)).data.entries.find(x => x.folder === out.id);
    assert.strictEqual((await Own('POST', `${WM}/fork`, { kind: 'entry', id: outE.id })).status, 403, 'owning the destination grants nothing on the source');
    assert.strictEqual((await Own('POST', `${WM}/fork`, { kind: 'folder', id: out.id, from: ws })).status, 403, 'the source folder needs read');
    r = await Mem('POST', `${W}/fork`, { kind: 'entry', id: plan.id, folder: drop.id });
    assert.strictEqual(r.status, 201, JSON.stringify(r.data));
    assert.ok((await Mem('GET', `${W}/entries/${r.data.id}`)).status === 200, 'the copy is in its scope (through drop)');
    assert.strictEqual((await Mem('POST', `${W}/fork`, { kind: 'entry', id: plan.id, folder: out.id })).status, 403, 'no sys/canvas on out');
    // a folder copy leaves out what the actor may not read
    const hidden = (await root('POST', `${W}/entries`, { folder: docs.id, type: 'text', name: 'secret', body: 's', perm: 'wspc-blklist', list: [mem] })).data;
    r = await Mem('POST', `${W}/fork`, { kind: 'folder', id: docs.id, folder: drop.id });
    assert.strictEqual(r.status, 201, JSON.stringify(r.data));
    assert.strictEqual(r.data.skipped, 1);
    const LM = (await root('GET', W)).data;
    assert.ok(!LM.entries.some(x => x.forkOf === hidden.id), 'the blocked entry is not copied');
    // move by a member: sys/canvas on the entry and the destination
    assert.strictEqual((await Mem('POST', `${W}/entries/${plan.id}`, { folder: drop.id })).status, 200);
    assert.strictEqual((await Own('POST', `${W}/entries/${plan.id}`, { folder: docs.id })).status, 403, 'read-only cannot move');
    console.log('all fork tests passed');
  } finally { srv.kill(); await sleep(200); fs.rmSync(data, { recursive: true, force: true }); }
}
main().catch(e => { console.error(e); process.exit(1); });
