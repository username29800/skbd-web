// wspc-web (workspace-core) server: node test/wspc.test.js
'use strict';
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const zlib = require('zlib');
const assert = require('assert');
const core = require('../shared/core.js');
const D = require('../shared/diff.js');
const X = require('../shared/exchange.js');

const PORT = 20000 + Math.floor(Math.random() * 1000);
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function start(env, data) {
  const p = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: Object.assign({}, process.env, { PORT, SB_DATA: data }, env), stdio: ['ignore', 'pipe', 'inherit'] });
  await sleep(700);
  return p;
}
function client(inst) {
  return async (method, url, body) => {
    const headers = { 'Content-Type': 'application/json' };
    if (inst) headers['X-SB-Instance'] = inst;
    const r = await fetch(BASE + url, { method, headers, body: body ? JSON.stringify(body) : undefined, redirect: 'manual' });
    const ct = r.headers.get('content-type') || '';
    return { status: r.status, data: ct.includes('json') ? await r.json() : await r.text(), headers: r.headers };
  };
}

/** the editor's syntax highlighter (wspc/web/syntax.js) on the built-in rule files, outside a browser */
function syntaxUnit() {
  const vm = require('vm'), win = { WSPC: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'wspc', 'web', 'syntax.js'), 'utf8'), { window: win });
  const S = win.WSPC.Syntax; S.rebuild();
  const toks = (ext, lines) => { const lang = S.forExt(ext); let st = null; return lines.map(l => { const r = S.highlight(lang, l, st); st = r.state; return [...r.html.matchAll(/<span class="tk-(\w+)">([^<]*)<\/span>/g)].map(m => m[1] + ':' + m[2]); }); };
  assert.deepStrictEqual(toks('js', ['if (a) f(1); /* c', 'still */ "s"']), [['keyword:if', 'function:f', 'number:1', 'comment:/* c'], ['comment:still */', 'string:"s"']]);
  assert.deepStrictEqual(toks('json', ['{"k": true}']), [['punctuation:{', 'attr:"k"', 'punctuation::', 'constant:true', 'punctuation:}']]);
  assert.deepStrictEqual(toks('sql', ['SELECT x FROM t -- n']), [['keyword:SELECT', 'keyword:FROM', 'comment:-- n']], 'ignoreCase keywords');
  assert.deepStrictEqual(toks('md', ['# T', '```', 'code', '```', 'a `b`']), [['heading:# T'], ['string:```'], ['string:code'], ['string:```'], ['string:`b`']]);
  assert.deepStrictEqual(toks('py', ['def f(): return None  # x']), [['keyword:def', 'function:f', 'keyword:return', 'constant:None', 'comment:# x']]);
  assert.ok(S.highlight(S.forExt('html'), '<a href="x">&amp;</a>', null).html.includes('<span class="tk-attr">href</span>'));
  assert.throws(() => S.compile({ name: 'x', rules: [{ token: 'bogus', pattern: 'a' }] }), /token must be one of/);
  assert.throws(() => S.compile({ name: 'x', rules: [{ token: 'string', pattern: '(' }] }), /rules\[0\]\.pattern/);
  assert.strictEqual(S.highlight(null, '<b>', null).html, '&lt;b&gt;', 'plain text is escaped');
  assert.strictEqual(Object.keys(S.THEMES).length, 5);
  console.log('wspc syntax: ok');
}

async function main() {
  syntaxUnit();
  // switched off: no wspc routes, and the server says so
  let data = fs.mkdtempSync(path.join(os.tmpdir(), 'sboard-wspc-'));
  let srv = await start({}, data);
  const root = client(null);
  try {
    assert.strictEqual((await root('GET', '/api/info')).data.wspc, false);
    assert.strictEqual((await root('GET', '/wspc')).status, 404, 'off: no page');
    assert.strictEqual((await root('GET', '/wspc/api/ws')).status, 404, 'off: no api');
  } finally { srv.kill(); await sleep(200); fs.rmSync(data, { recursive: true, force: true }); }

  data = fs.mkdtempSync(path.join(os.tmpdir(), 'sboard-wspc-'));
  srv = await start({ SB_WSPC: '1', SB_APPROVAL_MS: '2000' }, data);
  try {
    assert.strictEqual((await root('GET', '/api/info')).data.wspc, true);
    let r = await root('GET', '/wspc');
    assert.strictEqual(r.status, 200); assert.ok(r.data.includes('wspc'), 'desktop page');
    for (const f of ['app', 'wm', 'explorer', 'editor', 'tools', 'syntax', 'apps']) assert.strictEqual((await root('GET', `/wspc/web/${f}.js`)).status, 200, f + '.js');
    assert.strictEqual((await root('GET', '/shared/diff.js')).status, 200);
    const info = (await root('GET', '/wspc/api/info')).data;
    assert.deepStrictEqual(info.types.map(t => t.type), ['text', 'markdown', 'xml', 'canvas', 'data', 'pdf', 'image', 'entryref', 'folderref', 'link', 'comment']);

    // workspace -> folders -> entries
    const ws = (await root('POST', '/wspc/api/ws', { name: 'Team' })).data.id;
    const W = `/wspc/api/ws/${ws}`;
    const docs = (await root('POST', `${W}/folders`, { name: 'docs' })).data;
    assert.strictEqual(docs.parent, 'root');
    const sub = (await root('POST', `${W}/folders`, { name: 'notes', parent: docs.id })).data;
    assert.strictEqual((await root('POST', `${W}/folders/${docs.id}`, { parent: sub.id })).status, 400, 'no folder cycles');
    const mk = async (b, want) => { const x = await root('POST', `${W}/entries`, b); assert.strictEqual(x.status, want || 201, JSON.stringify(x.data)); return x.data; };
    const txt = await mk({ folder: docs.id, type: 'text', name: 'plan', ext: 'txt', body: 'one\ntwo\nthree' });
    assert.ok(fs.existsSync(path.join(data, 'wspc', ws, 'folders', docs.id, 'entries', txt.id, 'content.txt')));
    assert.ok(fs.existsSync(path.join(data, 'wspc', ws, 'folders', docs.id, 'entries', txt.id, 'meta.skbd')), 'text: .skbd metadata');
    const md = await mk({ folder: docs.id, type: 'markdown', name: 'readme', body: '# hi' });
    const xml = await mk({ type: 'xml', name: 'page', ext: 'html', body: '<p>hi</p>' });
    assert.ok(fs.existsSync(path.join(data, 'wspc', ws, 'folders', 'root', 'entries', xml.id, 'meta.sbml')), 'xml / html: .sbml metadata');
    await mk({ type: 'text', name: 'cfg', ext: 'ini', body: 'a=1' });
    await mk({ type: 'markdown', name: 'bad', ext: 'txt', body: '' }, 400);
    await mk({ type: 'comment', name: 'c', text: 'two\nlines' }, 400);
    const com = await mk({ type: 'comment', name: 'note', text: 'remember the release' });
    await mk({ type: 'link', name: 'site', url: 'ftp://x' }, 400);
    const link = await mk({ type: 'link', name: 'site', url: 'https://example.com', title: 'Example' });
    const eref = await mk({ type: 'entryref', name: 'see plan', workspace: ws, entry: txt.id, title: 'plan' });
    const fref = await mk({ type: 'folderref', name: 'notes', workspace: ws, target: sub.id });
    assert.strictEqual(fref.folder, 'root', 'a folder reference is created where asked, not in its target');
    assert.ok((await root('GET', `${W}/entries/${fref.id}`)).data.body.includes(`folder="${sub.id}"`));
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), Buffer.alloc(20)]);
    await mk({ type: 'image', name: 'pic', ext: 'png', b64: Buffer.from('nope').toString('base64') }, 400);
    const img = await mk({ type: 'image', name: 'pic', ext: 'png', b64: png.toString('base64') });
    const pdf = await mk({ type: 'pdf', name: 'doc', b64: Buffer.from('%PDF-1.4\n%%EOF\n').toString('base64') });
    let listing = (await root('GET', W)).data;
    assert.strictEqual(listing.entries.length, 10);
    assert.strictEqual(listing.folders.length, 3);
    r = await root('GET', `${W}/entries/${img.id}/raw`);
    assert.strictEqual(r.headers.get('content-type'), 'image/png');
    assert.strictEqual((await root('GET', `${W}/entries/${eref.id}`)).data.body.includes(`entry="${txt.id}"`), true);
    assert.ok((await root('GET', `${W}/entries/${link.id}`)).data.meta.ext === 'sbml');

    // commits: approval -> diff (.sbml) -> validSyncHead
    const E = `${W}/entries/${txt.id}`;
    const get = async (id, v) => (await root('GET', `${W}/entries/${id}${v != null ? '?version=' + v : ''}`)).data;
    const commit = async (id, next, msg, extra) => {
      const cur = await get(id);
      const ap = (await root('POST', `${W}/entries/${id}/approval`, { stamp: cur.meta.stamp })).data;
      const diff = D.toSBML({ entry: id, from: cur.version, to: cur.version + 1, hunks: D.diffText(cur.body, next) });
      return root('POST', `${W}/entries/${id}/commit`, Object.assign({ approval: ap.approval, stamp: cur.meta.stamp, diff, message: msg }, extra));
    };
    r = await commit(txt.id, 'one\nTWO\nthree\nfour', 'edit');
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    assert.deepStrictEqual([r.data.version, r.data.stats], [1, { add: 2, del: 1 }]);
    assert.strictEqual(fs.readFileSync(path.join(data, 'wspc', ws, 'folders', docs.id, 'entries', txt.id, 'content.txt'), 'utf8'), 'one\nTWO\nthree\nfour');
    let e = await get(txt.id);
    r = await root('POST', `${E}/commit`, { stamp: e.meta.stamp, diff: '' });
    assert.deepStrictEqual([r.status, r.data.code], [409, 'approval'], 'a commit needs an approval');
    r = await root('POST', `${E}/approval`, { stamp: e.meta.stamp - 1 });
    assert.deepStrictEqual([r.status, r.data.code], [409, 'behind']);
    const a1 = (await root('POST', `${E}/approval`, { stamp: e.meta.stamp })).data, a2 = (await root('POST', `${E}/approval`, { stamp: e.meta.stamp })).data;
    const d2 = D.toSBML({ hunks: D.diffText(e.body, e.body + '\nfive') });
    r = await root('POST', `${E}/commit`, { approval: a2.approval, stamp: e.meta.stamp, diff: d2 });
    assert.match(r.data.error, /another commit holds/, 'only validSyncHead commits');
    r = await root('POST', `${E}/commit`, { approval: a1.approval, stamp: e.meta.stamp, diff: D.toSBML({ hunks: [{ at: 0, del: ['zzz'], add: ['x'] }] }) });
    assert.deepStrictEqual([r.status, r.data.code], [409, 'behind'], 'a diff made on another base is refused');
    for (let k = 0; k < 18; k++) assert.strictEqual((await commit(txt.id, (await get(txt.id)).body + '\nline ' + k, 'k' + k)).status, 200);
    e = await get(txt.id);
    assert.strictEqual(e.version, 19);
    assert.ok(fs.existsSync(path.join(data, 'wspc', ws, 'folders', docs.id, 'entries', txt.id, 'versions', '16.snap')), 'snapshot every 16 versions');
    assert.strictEqual((await get(txt.id, 1)).body, 'one\nTWO\nthree\nfour', 'any version can be read');
    assert.strictEqual((await get(txt.id, 17)).body.split('\n').pop(), 'line 15');
    let vs = (await root('GET', `${E}/versions`)).data;
    assert.deepStrictEqual([vs.head, vs.latest, vs.versions.length, vs.versions[1].message], [19, 19, 20, 'edit']);
    r = await root('GET', `${E}/diff?from=0&to=1`);
    assert.ok(r.headers.get('content-disposition').includes('.sbml'));
    assert.strictEqual(D.applyText('one\ntwo\nthree', D.fromSBML(r.data).hunks), 'one\nTWO\nthree\nfour', 'shared .sbml diff applies');
    // undo / redo by commit (head moves need an approval too), then a new commit drops the redo tail
    const move = async (id, head) => { const c = await get(id); const ap = (await root('POST', `${W}/entries/${id}/approval`, { stamp: c.meta.stamp })).data; return root('POST', `${W}/entries/${id}/commit`, { approval: ap.approval, stamp: c.meta.stamp, head }); };
    assert.strictEqual((await move(txt.id, 1)).data.moved, 1);
    assert.strictEqual((await get(txt.id)).body, 'one\nTWO\nthree\nfour');
    assert.strictEqual((await move(txt.id, 3)).status, 200, 'redo');
    r = await commit(txt.id, 'fresh start', 'branch');
    assert.strictEqual(r.data.version, 4);
    vs = (await root('GET', `${E}/versions`)).data;
    assert.deepStrictEqual([vs.head, vs.latest], [4, 4], 'the redo tail is gone');
    // binary: replace only; comments stay one line
    r = await commit(img.id, 'x');
    assert.strictEqual(r.status, 400);
    let ie = await get(img.id), ap = (await root('POST', `${W}/entries/${img.id}/approval`, { stamp: ie.meta.stamp })).data;
    const png2 = Buffer.concat([png, Buffer.alloc(4, 7)]).toString('base64');
    r = await root('POST', `${W}/entries/${img.id}/commit`, { approval: ap.approval, stamp: ie.meta.stamp, replace: png2 });
    assert.deepStrictEqual([r.status, r.data.stats], [200, { replaced: true }]);
    assert.strictEqual((await get(img.id, 0)).body, png.toString('base64'), 'old picture kept');
    r = await commit(com.id, JSON.stringify({ format: 'skbd', version: 1, kind: 'comment', text: 'a\nb' }));
    assert.strictEqual(r.status, 400);
    // approval timeout
    e = await get(md.id);
    const late = (await root('POST', `${W}/entries/${md.id}/approval`, { stamp: e.meta.stamp })).data;
    await sleep(2100);
    r = await root('POST', `${W}/entries/${md.id}/commit`, { approval: late.approval, stamp: e.meta.stamp, diff: D.toSBML({ hunks: D.diffText(e.body, '# hello') }) });
    assert.match(r.data.error, /timed out/);

    // canvas entries: state as .sbml, edited in the pad, committed back as a diff of the document
    const cv = await mk({ type: 'canvas', name: 'board', width: 300, height: 200 });
    let body = (await get(cv.id)).body;
    assert.strictEqual(X.decode(body).canvas.width, 300);
    r = await root('POST', `${W}/entries/${cv.id}/pad`, {});
    const padId = r.data.canvas;
    assert.strictEqual(padId, 'w_' + cv.id);
    assert.strictEqual((await root('POST', `${W}/entries/${cv.id}/pad`, {})).data.canvas, padId, 'reused');
    const red = core.b64encode(core.blobPack(4, 4, zlib.deflateSync(Buffer.alloc(64, 200))));
    const head = (await root('GET', `/api/canvases/${padId}/head`)).data;
    const pap = (await root('POST', `/api/canvases/${padId}/approval`, { version: head.version })).data;
    r = await root('POST', `/api/canvases/${padId}/commit`, { version: head.version, keep: head.length, cursor: head.length + 1, entries: [core.formatEntry(core.makeEntry('dot', 'NEW', [5, 5, 4, 4, 'b64:' + red]))], approval: pap.approval });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    e = await get(cv.id);
    ap = (await root('POST', `${W}/entries/${cv.id}/approval`, { stamp: e.meta.stamp })).data;
    r = await root('POST', `${W}/entries/${cv.id}/from-pad`, { approval: ap.approval, stamp: e.meta.stamp });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    const st = X.decode((await get(cv.id)).body);
    assert.deepStrictEqual([st.canvas.base.order, st.canvas.history.length], [['dot'], 0], 'the entry keeps the state, not the revisions');
    r = await root('GET', `${W}/entries/${cv.id}/diff`);
    assert.ok(/<add>[^<]*&lt;seg id=&quot;dot&quot;/.test(r.data), 'the version diff shows the new segment');

    // snippets: public and instance stores, .sbml (text, or a pad segment)
    r = await root('POST', `${W}/snippets`, { name: 'greet', text: 'Hello, ${1:name}!' });
    assert.deepStrictEqual([r.status, r.data.type], [201, 'text']);
    r = await root('POST', `${W}/snippets`, { name: 'dot', fromCanvas: padId, seg: 'dot', store: 'root' });
    assert.strictEqual(r.data.type, 'raster');
    assert.strictEqual(X.decode((await root('GET', `${W}/snippets/dot?store=root`)).data).kind, 'snippet');
    assert.deepStrictEqual((await root('GET', `${W}/snippets`)).data.map(s => s.name), ['greet']);
    // instance data
    assert.strictEqual((await root('POST', `${W}/me/notes`, { value: { w: [1, 2] } })).status, 200);
    assert.deepStrictEqual((await root('GET', `${W}/me/notes`)).data.value, { w: [1, 2] });

    // permissions: instance index + session roles (entries, folders and workspaces are the scope units)
    await root('POST', '/api/settings', { sessionMode: true });
    const inst = async (body) => (await root('POST', '/api/instances', body || {})).data.code;
    const lead = await inst(), member = await inst({ parent: lead }), outsider = await inst();
    const L = client(lead), M = client(member), O = client(outsider);
    assert.strictEqual((await O('GET', W)).status, 403, 'not in the instance index');
    assert.strictEqual((await root('GET', `/${outsider}/wspc`)).status, 200, 'instance desktop page');
    assert.strictEqual((await root('GET', '/zzzz9999/wspc')).status, 404, 'no such instance');
    assert.strictEqual((await L('POST', `${W}/members`, { code: member })).status, 403, 'a non-member cannot add');
    assert.strictEqual((await root('POST', `${W}/members`, { code: lead })).status, 200);
    r = await root('GET', '/api/roles');
    assert.ok(r.data.some(t => t.id === 'canvas:' + txt.id && t.kind === 'entry'), 'entries are role tags');
    assert.strictEqual((await root('POST', '/api/roles', { name: 'writer', commits: [['cap:sync/read', 'cap:sync/write', 'cap:sys/canvas', 'canvas:' + txt.id]] })).status, 201);
    await root('POST', `/api/instances/${lead}/role`, { role: 'root_writer' });
    assert.strictEqual((await L('POST', `${W}/members`, { code: member })).status, 200, 'a member adds its direct child');
    await root('POST', `/api/instances/${member}/role`, { role: 'root_writer' });
    listing = (await M('GET', W)).data;
    assert.deepStrictEqual(listing.entries.map(x => x.id), [txt.id], 'only entries in the role scope');
    assert.strictEqual((await M('GET', `${W}/entries/${md.id}`)).status, 403);
    e = (await M('GET', E)).data;
    ap = (await M('POST', `${E}/approval`, { stamp: e.meta.stamp })).data;
    r = await root('POST', `${E}/commit`, { approval: ap.approval, stamp: e.meta.stamp, diff: D.toSBML({ hunks: D.diffText(e.body, 'by root') }) });
    assert.match(r.data.error || '', /another commit holds|unknown/, 'an approval belongs to its instance');
    ap = (await M('POST', `${E}/approval`, { stamp: e.meta.stamp })).data;
    r = await M('POST', `${E}/commit`, { approval: ap.approval, stamp: e.meta.stamp, diff: D.toSBML({ hunks: D.diffText(e.body, 'by member') }) });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    r = await M('POST', `${W}/entries`, { type: 'markdown', name: 'mine', body: 'x' });
    assert.strictEqual(r.status, 403, 'creating needs the folder in scope'); assert.match(r.data.error, /outside the scope/);
    assert.strictEqual((await M('GET', `${W}/me/notes`)).data.value, null, 'instance stores are separate');
    assert.strictEqual((await M('GET', `${W}/snippets?store=root`)).status, 403);

    // folders and workspaces are scope units too: a folder covers its entries and every folder below it
    r = await root('GET', '/api/roles');
    assert.ok(r.data.some(t => t.id === 'canvas:' + docs.id && t.kind === 'folder' && t.label === 'Team/docs'), 'folders are role tags');
    assert.ok(r.data.some(t => t.id === 'canvas:' + sub.id && t.kind === 'folder' && t.label === 'Team/docs/notes'));
    assert.ok(r.data.some(t => t.id === 'canvas:' + ws && t.kind === 'workspace'), 'workspaces are role tags');
    const role = async (name, tags) => { assert.strictEqual((await root('POST', '/api/roles', { name, commits: [['cap:sync/read', 'cap:sync/write', 'cap:sys/canvas', 'cap:sys/destructive'].concat(tags)] })).status, 201); return 'root_' + name; };
    await root('POST', `/api/instances/${member}/role`, { role: await role('docs', ['canvas:' + docs.id]) });
    listing = (await M('GET', W)).data;
    assert.deepStrictEqual(listing.entries.map(x => x.id).sort(), [txt.id, md.id].sort(), 'the entries of docs (and below)');
    assert.deepStrictEqual(listing.folders.map(f => `${f.id}:${f.inScope}`).sort(), [`${docs.id}:true`, `${sub.id}:true`, 'root:false'].sort(), 'root only as the path to docs');
    assert.strictEqual(listing.inScope, false);
    const inSub = (await M('POST', `${W}/entries`, { folder: sub.id, type: 'text', name: 'deep', body: 'y' })).data;
    assert.ok(inSub.id, 'creates below a folder in scope');
    assert.ok(!(await M('GET', '/api/whoami')).data.scope.includes(inSub.id), 'no entry tag needed: the folder covers it');
    assert.strictEqual((await M('GET', `${W}/entries/${inSub.id}`)).status, 200);
    assert.strictEqual((await M('GET', `${W}/entries/${link.id}`)).status, 403, 'root folder entries are outside');
    assert.strictEqual((await M('POST', `${W}/entries/${inSub.id}`, { folder: 'root' })).status, 403, 'cannot move out of the scope');
    assert.strictEqual((await M('POST', `${W}/folders`, { name: 'x' })).status, 403, 'no new folders outside the scope');
    const f2 = (await M('POST', `${W}/folders`, { name: 'drafts', parent: docs.id })).data;
    assert.strictEqual((await M('POST', `${W}/folders/${f2.id}`, { name: 'drafts2' })).status, 200);
    assert.strictEqual((await M('POST', `${W}/folders/${docs.id}`, { parent: 'root' })).status, 403, 'moving into an outside folder is refused');
    // masking: an assigner holding a folder passes on what is inside it, not what is outside
    await root('POST', `/api/instances/${lead}/role`, { role: 'root_docs' });
    r = await L('POST', '/api/roles/preview', { commits: [['canvas:' + txt.id, 'canvas:' + sub.id, 'canvas:' + link.id]] });
    assert.deepStrictEqual([r.data.role.scope.sort(), r.data.dropped.scope], [[sub.id, txt.id].sort(), [link.id]]);
    // the workspace covers all of it
    await root('POST', `/api/instances/${member}/role`, { role: await role('team', ['canvas:' + ws]) });
    assert.strictEqual((await M('GET', W)).data.entries.length, (await root('GET', W)).data.entries.length);
    assert.ok((await M('GET', W)).data.folders.every(f => f.inScope));
    // deleting a folder takes it out of every scope (role spaces and presets)
    await role('drafts', ['canvas:' + f2.id]);
    assert.strictEqual((await root('DELETE', `${W}/folders/${f2.id}`)).status, 200);
    assert.ok(!(await root('GET', '/api/roles')).data.find(t => t.id === 'root_drafts').scope.includes(f2.id), 'a deleted folder leaves the presets');
    assert.strictEqual((await M('DELETE', `${W}/entries/${inSub.id}`)).status, 200);
    assert.ok(!(await M('GET', '/api/whoami')).data.scope.includes(inSub.id));
    assert.strictEqual((await root('DELETE', `${W}/folders/${docs.id}`)).status, 400, 'non-empty folder stays');

    // workspace chat: one channel per workspace, a fresh context id on every entry, never repeated for a user within 24 h
    const C = `${W}/chat`, ctxFile = path.join(data, 'wspc', 'chat-ctx.json');
    fs.writeFileSync(ctxFile, JSON.stringify({ root: [['aaaaaa', Date.now() - 25 * 3600 * 1000]], [member]: [['bbbbbb', Date.now() - 3600 * 1000]] }));
    assert.strictEqual((await O('POST', `${C}/join`, { nick: 'x' })).status, 403, 'only members of the instance index');
    assert.strictEqual((await root('POST', `${C}/join`, { nick: 'a[b]' })).status, 400, 'no brackets in a nickname');
    const j1 = (await root('POST', `${C}/join`, { nick: 'boss' })).data, j2 = (await root('POST', `${C}/join`, { nick: 'boss' })).data;
    assert.ok(/^[0-9a-f]{6}$/.test(j1.ctx) && j1.ctx !== j2.ctx && j1.inst === 'root', 'every entry gets its own context id');
    const jm = (await M('POST', `${C}/join`, { nick: 'kim' })).data;
    assert.strictEqual(jm.inst, member);
    let buf = JSON.parse(fs.readFileSync(ctxFile, 'utf8'));
    assert.deepStrictEqual(buf.root.map(x => x[0]), [j1.ctx, j2.ctx], 'oldCtxId: ids older than 24 h are dropped');
    assert.deepStrictEqual(buf[member].map(x => x[0]), ['bbbbbb', jm.ctx], 'oldCtxId: recent ids are kept per user');
    assert.ok(buf.root.every(x => typeof x[1] === 'number'), 'with their timestamps');
    const many = new Set(); for (let k = 0; k < 30; k++) many.add((await root('POST', `${C}/join`, { nick: 'n' + k })).data.ctx);
    assert.strictEqual(many.size, 30);
    assert.strictEqual((await M('POST', `${C}/messages`, { ctx: j1.ctx, text: 'hi' })).status, 403, 'a context belongs to its instance');
    assert.strictEqual((await root('POST', `${C}/messages`, { ctx: 'zzzzzz', text: 'hi' })).status, 410, 'unknown context');
    const before = (await M('GET', `${C}?after=0`)).data.seq;
    const waiting = M('GET', `${C}?after=${before}&wait=1&ctx=${jm.ctx}`);
    await sleep(150);
    r = await root('POST', `${C}/messages`, { ctx: j1.ctx, text: '**hello** team', format: 'markdown', files: [
      { name: 'notes.md', text: '# notes' }, { name: 'shot.png', b64: png.toString('base64') },
      { name: 'doc.sbml', text: '<?xml version="1.0"?><sbml format="sbml" version="1"/>' }, { name: 'st.skbd', text: '{"format":"skbd"}' }] });
    assert.strictEqual(r.status, 201, JSON.stringify(r.data));
    const got = (await waiting).data;
    assert.strictEqual(got.messages.length, 1, 'the long poll answers with the new message');
    const msg = got.messages[0];
    assert.deepStrictEqual([msg.nick, msg.inst, msg.ctx, msg.format, msg.files.map(f => f.kind)], ['boss', 'root', j1.ctx, 'markdown', ['markdown', 'image', 'sbml', 'skbd']]);
    assert.ok(got.online.some(o => o.ctx === jm.ctx && o.nick === 'kim'));
    r = await M('GET', `${C}/files/${msg.files[1].id}.png`);
    assert.strictEqual(r.headers.get('content-type'), 'image/png');
    r = await M('GET', `${C}/files/${msg.files[0].id}.md`);
    assert.strictEqual(r.data, '# notes'); assert.ok(r.headers.get('content-type').startsWith('text/plain'), 'text files are served as plain text');
    assert.strictEqual((await O('GET', `${C}/files/${msg.files[0].id}.md`)).status, 403);
    for (const bad of [[{ name: 'x.exe', text: 'a' }], [{ name: 'x.skbd', text: 'not json' }], [{ name: 'x.sbml', text: '<a' }], [{ name: 'e.md', text: '' }], Array(6).fill({ name: 'a.txt', text: 'a' })])
      assert.strictEqual((await root('POST', `${C}/messages`, { ctx: j1.ctx, text: 'f', files: bad })).status, 400, JSON.stringify(bad[0]));
    assert.strictEqual((await M('POST', `${C}/leave`, { ctx: jm.ctx })).status, 200);
    assert.strictEqual((await M('POST', `${C}/messages`, { ctx: jm.ctx, text: 'gone?' })).status, 410, 'a context ends when it leaves');
    const log = (await root('GET', `${C}?after=0`)).data.messages;
    assert.deepStrictEqual(log.slice(-2).map(m => m.sys || 'msg'), ['msg', 'leave']);
    assert.ok(fs.readFileSync(path.join(data, 'wspc', ws, 'chat', 'log.jsonl'), 'utf8').includes('**hello** team'), 'the channel log is kept');
    console.log('all wspc tests passed');
  } finally { srv.kill(); await sleep(200); fs.rmSync(data, { recursive: true, force: true }); }
}
main().catch(e => { console.error(e); process.exit(1); });
