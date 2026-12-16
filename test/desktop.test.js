// the modern hub's grid desktops: the layout document (shared/desktop.js) and the server's desktop folder and
// routes (wspc/server.js): node test/desktop.test.js
'use strict';
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const assert = require('assert');
const vm = require('vm');
const DK = require('../shared/desktop.js');
const I18NENV = require('./i18n-env');

const PORT = 22000 + Math.floor(Math.random() * 1000);
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
function client(inst) {
  return async (method, url, body) => {
    const headers = { 'Content-Type': 'application/json' };
    if (inst) headers['X-SB-Instance'] = inst;
    const r = await fetch(BASE + url, { method, headers, body: body ? JSON.stringify(body) : undefined, redirect: 'manual' });
    const ct = r.headers.get('content-type') || '';
    return { status: r.status, data: ct.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()) };
  };
}
const throwsCode = (fn, re) => assert.throws(fn, e => e.code === 'invalid' && re.test(e.message), String(re));

function unit() {
  // the grid a new desktop takes, within the bounds
  assert.deepStrictEqual(DK.gridFor(1320, 660), { cols: 12, rows: 6 });
  assert.deepStrictEqual(DK.gridFor(300, 200), { cols: 4, rows: 3 }, 'a phone gets the smallest grid');
  assert.deepStrictEqual(DK.gridFor(5000, 5000), { cols: 12, rows: 8 });

  const doc = DK.blank('home', 0, { cols: 6, rows: 4 });
  assert.strictEqual(doc.format, 'skbd'); assert.strictEqual(doc.kind, 'wspc-desktop'); assert.strictEqual(doc.app, 'sboard');
  assert.ok(DK.isDesktopDoc(DK.encode(doc)), 'an encoded layout is recognised');
  assert.ok(!DK.isDesktopDoc('{"kind":"canvas"}'));
  const D = doc.desktop;

  // placing: each widget starts at its own size, row by row from the top left
  const clock = DK.place(D, { id: 'c', kind: 'widget', widget: 'clock' }); D.items.push(clock);
  assert.deepStrictEqual([clock.x, clock.y, clock.w, clock.h], [0, 0, 2, 1]);
  const recent = DK.place(D, { id: 'r', kind: 'widget', widget: 'recent' }); D.items.push(recent);
  assert.deepStrictEqual([recent.x, recent.y, recent.w, recent.h], [2, 0, 3, 4]);
  const e1 = DK.place(D, { id: 'e1', kind: 'entry', entry: 'eaaaaaaaaaa' }, { x: 5, y: 3 }); D.items.push(e1);
  assert.deepStrictEqual([e1.x, e1.y, e1.w, e1.h], [5, 3, 1, 1], 'near a cell when given');
  // a memo (3 × 2) no longer fits at its size: it takes its minimum size (2 × 2)
  const memo = DK.place(D, { id: 'm', kind: 'widget', widget: 'memo', opts: { text: 'hi' } }); D.items.push(memo);
  assert.deepStrictEqual([memo.w, memo.h], [2, 2], 'a full desktop gives the minimum size');
  assert.strictEqual(DK.place(D, { id: 'r2', kind: 'widget', widget: 'recent' }), null, 'no room for another 3 × 3');
  DK.check(doc);

  // moving and resizing: inside the grid, the minimum size kept, nothing covered
  assert.ok(DK.canSet(D, e1, { x: 5, y: 2, w: 1, h: 1 }));
  assert.ok(!DK.canSet(D, e1, { x: 4, y: 3, w: 1, h: 1 }), 'the recent list is there');
  assert.ok(!DK.canSet(D, recent, { x: 2, y: 0, w: 2, h: 4 }), 'recent entries keep 3 columns');
  assert.ok(!DK.canSet(D, clock, { x: 0, y: 0, w: 3, h: 1 }), 'the clock would cover the recent list');
  assert.ok(!DK.canSet(D, e1, { x: 6, y: 0, w: 1, h: 1 }), 'outside the grid');

  // the strict checks
  const bad = mut => { const d = JSON.parse(JSON.stringify(doc)); mut(d.desktop, d); return () => DK.check(d); };
  throwsCode(bad((d, x) => { x.kind = 'canvas'; }), /not a wspc desktop/);
  throwsCode(bad((d, x) => { x.version = 2; }), /version/);
  throwsCode(bad(d => { d.cols = 30; }), /grid/);
  throwsCode(bad(d => { d.items[1].id = d.items[0].id; }), /own id/);
  throwsCode(bad(d => { d.items.push({ id: 'z', kind: 'entry', entry: 'eaaaaaaaaaa', x: 0, y: 3, w: 1, h: 1 }); }), /placed once/);
  throwsCode(bad(d => { d.items.push({ id: 'z', kind: 'widget', widget: 'rocket', x: 0, y: 3, w: 1, h: 1 }); }), /unknown widget/);
  throwsCode(bad(d => { d.items[0].x = 1; }), /covers/);
  throwsCode(bad(d => { d.items[0].w = 1; }), /minimum size/);
  throwsCode(bad(d => { d.items[2].x = 6; }), /outside the grid/);
  throwsCode(bad(d => { d.items[3].opts = { text: 'x'.repeat(DK.MEMO_MAX + 1) }; }), /memo/);
  throwsCode(bad(d => { d.items.push({ id: 'q', kind: 'folder', x: 0, y: 3, w: 1, h: 1 }); }), /entry or a widget/);
  throwsCode(() => DK.decode('{oops'), /bad JSON/);
  assert.ok(/^i[0-9a-z]+$/.test(DK.itemId()) && DK.itemId() !== DK.itemId(), 'item ids are fresh');
  console.log('desktop layout document: ok');
}

async function server() {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'sboard-desktop-'));
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: Object.assign({}, process.env, { PORT, SB_DATA: data, SB_APPLY_MS: '0', SB_WSPC: '1' }), stdio: ['ignore', 'pipe', 'inherit'] });
  await sleep(700);
  const root = client(null);
  try {
    const ws = (await root('POST', '/wspc/api/ws', { name: 'Team' })).data.id, W = `/wspc/api/ws/${ws}`;
    // no desktop yet: no folder, and the root may make one
    let r = await root('GET', `${W}/desktops`);
    assert.deepStrictEqual(r.data, { folder: null, mayCreate: true, desktops: [] });
    assert.ok(!(await root('GET', W)).data.folders.some(f => f.desktop), 'reading makes no folder');

    // the first desktop makes the desktop folder under the root folder
    r = await root('POST', `${W}/desktops`, { cols: 8, rows: 5 });
    assert.strictEqual(r.status, 201, JSON.stringify(r.data));
    const folder = r.data.folder, d1 = r.data.desktop;
    assert.strictEqual(folder.name, 'desktop');
    assert.strictEqual(d1.name, 'desktop 1'); assert.deepStrictEqual([d1.doc.desktop.cols, d1.doc.desktop.rows], [8, 5]);
    let L = (await root('GET', W)).data;
    const f = L.folders.find(x => x.id === folder.id);
    assert.ok(f && f.desktop === true && f.parent === 'root', 'a root-level folder marked desktop');
    const e = L.entries.find(x => x.id === d1.id);
    assert.ok(e && e.folder === folder.id && e.type === 'data' && e.ext === 'skbd' && e.desktop === 'layout', 'the layout is an .skbd data entry of that folder');
    r = await root('GET', `${W}/entries/${d1.id}/raw`);
    const rawText = Buffer.isBuffer(r.data) ? r.data.toString('utf8') : JSON.stringify(r.data);
    assert.strictEqual(r.status, 200); assert.ok(DK.isDesktopDoc(rawText) && DK.decode(rawText).format === 'skbd', 'the file is the skbd layout document');
    const d2 = (await root('POST', `${W}/desktops`, { name: 'work' })).data.desktop;
    assert.strictEqual(d2.doc.desktop.order, 1, 'a new desktop comes last');
    assert.strictEqual((await root('GET', W)).data.folders.filter(x => x.desktop).length, 1, 'one desktop folder');

    // saving a layout: an entry of the folder and widgets; base = the savedAt it was read at
    const note = (await root('POST', `${W}/entries`, { folder: folder.id, type: 'text', name: 'todo', body: 'milk' })).data;
    const doc = d1.doc;
    doc.desktop.items.push({ id: 'n1', kind: 'entry', entry: note.id, x: 0, y: 0, w: 2, h: 2 }, { id: 'c1', kind: 'widget', widget: 'clock', x: 2, y: 0, w: 2, h: 1 },
      { id: 'm1', kind: 'widget', widget: 'memo', opts: { text: '안녕' }, x: 4, y: 0, w: 2, h: 2 });
    r = await root('POST', `${W}/desktops/${d1.id}`, { doc, base: doc.savedAt });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    assert.ok(r.data.savedAt > doc.savedAt, 'savedAt moves on');
    const stale = doc.savedAt;
    doc.savedAt = r.data.savedAt;
    r = await root('POST', `${W}/desktops/${d1.id}`, { doc, base: stale });
    assert.strictEqual(r.status, 409, 'a save from an older read is behind');
    let list = (await root('GET', `${W}/desktops`)).data.desktops;
    assert.deepStrictEqual(list.map(d => d.name), ['desktop 1', 'work'], 'in their order');
    assert.strictEqual(list[0].doc.desktop.items.find(i => i.id === 'm1').opts.text, '안녕', 'the memo is kept in the layout');
    assert.ok(list.every(d => d.writable));

    // a broken layout is refused: overlap, too small, unknown widget
    const bad = JSON.parse(JSON.stringify(doc)); bad.desktop.items[1].x = 1;
    r = await root('POST', `${W}/desktops/${d1.id}`, { doc: bad });
    assert.strictEqual(r.status, 400); assert.ok(/covers/.test(r.data.error), r.data.error);
    bad.desktop.items[1].x = 2; bad.desktop.items[2].h = 1;
    assert.strictEqual((await root('POST', `${W}/desktops/${d1.id}`, { doc: bad })).status, 400, 'a memo is at least 2 × 2');
    assert.strictEqual((await root('POST', `${W}/entries`, { folder: folder.id, type: 'data', ext: 'skbd', name: 'x', body: JSON.stringify(Object.assign(DK.blank('x', 0), { desktop: { name: 'x', order: 0, cols: 99, rows: 3, items: [] } })) })).status, 400, 'an entry written as a desktop document is checked too');

    // renaming: the entry and the document
    r = await root('POST', `${W}/desktops/${d2.id}`, { name: 'projects' });
    assert.strictEqual(r.status, 200); assert.strictEqual(r.data.name, 'projects');
    list = (await root('GET', `${W}/desktops`)).data.desktops;
    assert.strictEqual(list[1].name, 'projects'); assert.strictEqual(list[1].doc.desktop.name, 'projects');

    // a layout is saved only through the hub: no commits, no moving out, no fork; the folder keeps its name and place
    assert.strictEqual((await root('POST', `${W}/entries/${d1.id}/approval`, { stamp: 0 })).status, 403);
    assert.strictEqual((await root('POST', `${W}/entries/${d1.id}`, { folder: 'root' })).status, 403, 'a layout stays in the desktop folder');
    r = await root('POST', `${W}/fork`, { kind: 'entry', id: d1.id, folder: 'root' });
    assert.ok(r.status >= 400 && /desktop layout/.test(r.data.error), 'a layout is not forked: ' + JSON.stringify(r.data));
    assert.strictEqual((await root('POST', `${W}/folders/${folder.id}`, { name: 'stuff' })).status, 403, 'the folder keeps its name');
    const other = (await root('POST', `${W}/folders`, { name: 'docs' })).data;
    assert.strictEqual((await root('POST', `${W}/folders/${folder.id}`, { parent: other.id })).status, 403, '... and its place');
    // entries placed on a desktop move freely (taking one off the desktop moves it back)
    assert.strictEqual((await root('POST', `${W}/entries/${note.id}`, { folder: other.id })).data.folder, other.id);
    assert.strictEqual((await root('POST', `${W}/entries/${note.id}`, { folder: folder.id })).data.folder, folder.id);
    // a desktop that is not one: 404
    assert.strictEqual((await root('POST', `${W}/desktops/${note.id}`, { name: 'x' })).status, 404);

    // permissions (session mode): a reader sees the desktops read-only and makes none; sys/canvas makes and saves
    const inst = async () => (await root('POST', '/api/instances', {})).data.code;
    const rd = await inst(), ed = await inst(), Rd = client(rd), Ed = client(ed);
    await root('POST', `${W}/members`, { code: rd }); await root('POST', `${W}/members`, { code: ed });
    const role = async (name, tags) => { assert.strictEqual((await root('POST', '/api/roles', { name, commits: [tags] })).status, 201); return 'root_' + name; };
    await root('POST', '/api/settings', { sessionMode: true });
    await root('POST', `/api/instances/${rd}/role`, { role: await role('deskreader', ['cap:sync/read', 'canvas:' + folder.id]) });
    await root('POST', `/api/instances/${ed}/role`, { role: await role('deskeditor', ['cap:sync/read', 'cap:sync/write', 'cap:sys/canvas', 'canvas:' + folder.id]) });
    r = await Rd('GET', `${W}/desktops`);
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.data.mayCreate, false); assert.strictEqual(r.data.desktops.length, 2);
    assert.ok(r.data.desktops.every(d => !d.writable), 'read only for a reader');
    assert.strictEqual((await Rd('POST', `${W}/desktops`, {})).status, 403);
    assert.strictEqual((await Rd('POST', `${W}/desktops/${d1.id}`, { doc })).status, 403);
    r = await Ed('GET', `${W}/desktops`);
    assert.ok(r.data.mayCreate && r.data.desktops.every(d => d.writable));
    r = await Ed('POST', `${W}/desktops`, {});
    assert.strictEqual(r.status, 201, JSON.stringify(r.data));
    assert.strictEqual(r.data.desktop.name, 'desktop 3');

    // deleting a desktop is deleting its entry
    assert.strictEqual((await root('DELETE', `${W}/entries/${d2.id}`)).status, 200);
    assert.deepStrictEqual((await root('GET', `${W}/desktops`)).data.desktops.map(d => d.name), ['desktop 1', 'desktop 3']);

    // a root-level folder already named "desktop" becomes the desktop folder
    const ws2 = (await root('POST', '/wspc/api/ws', { name: 'Two' })).data.id, W2 = `/wspc/api/ws/${ws2}`;
    const mine = (await root('POST', `${W2}/folders`, { name: 'desktop' })).data;
    r = await root('POST', `${W2}/desktops`, {});
    assert.strictEqual(r.data.folder.id, mine.id, 'the folder that was there is taken');

    // the flat dashboard's widget desktops: desktop/flat/ (space: 'flat'), widgets only
    const ws3 = (await root('POST', '/wspc/api/ws', { name: 'Three' })).data.id, W3 = `/wspc/api/ws/${ws3}`;
    r = await root('GET', `${W3}/desktops?space=flat`);
    assert.ok(r.status === 200 && r.data.folder === null && r.data.mayCreate === true && r.data.desktops.length === 0, 'no flat desktops at first: ' + JSON.stringify(r.data));
    r = await root('POST', `${W3}/desktops`, { space: 'flat', cols: 6, rows: 4 });
    assert.strictEqual(r.status, 201, JSON.stringify(r.data));
    const fl = r.data.desktop, flatF = r.data.folder;
    const L3 = (await root('GET', `${W3}`)).data;
    const deskF = L3.folders.find(f => f.parent === 'root' && f.name === 'desktop'), flatRow = L3.folders.find(f => f.id === flatF.id);
    assert.ok(deskF && flatRow && flatRow.name === 'flat' && flatRow.parent === deskF.id, 'the layouts live in desktop/flat/: ' + JSON.stringify(L3.folders));
    assert.strictEqual(L3.entries.find(e => e.id === fl.id).folder, flatF.id, 'the first flat desktop is an entry of desktop/flat/');
    assert.strictEqual((await root('GET', `${W3}/desktops`)).data.desktops.length, 0, 'the modern dashboard\'s desktops are not the flat ones');
    assert.strictEqual((await root('GET', `${W3}/desktops?space=flat`)).data.desktops.length, 1);
    let fdoc = JSON.parse(JSON.stringify(fl.doc));
    fdoc.desktop.items.push({ id: 'w1', kind: 'widget', widget: 'clock', x: 0, y: 0, w: 2, h: 1 }, { id: 'w2', kind: 'widget', widget: 'memo', opts: { text: 'hi' }, x: 2, y: 0, w: 3, h: 2 });
    r = await root('POST', `${W3}/desktops/${fl.id}`, { doc: fdoc, base: fdoc.savedAt });
    assert.strictEqual(r.status, 200, 'widgets go on a flat desktop: ' + JSON.stringify(r.data));
    fdoc.savedAt = r.data.savedAt;
    const withEntry = JSON.parse(JSON.stringify(fdoc)); withEntry.desktop.items.push({ id: 'e1', kind: 'entry', entry: fl.id, x: 0, y: 3, w: 1, h: 1 });
    r = await root('POST', `${W3}/desktops/${fl.id}`, { doc: withEntry });
    assert.ok(r.status === 400 && /only widgets/.test(r.data.error || r.data.message || JSON.stringify(r.data)), 'but no entries: ' + JSON.stringify(r.data));
    assert.deepStrictEqual((await root('GET', `${W3}/desktops?space=flat`)).data.desktops[0].doc.desktop.items.map(i => i.widget), ['clock', 'memo'], 'the widgets were kept');
    r = await root('POST', `${W3}/folders/${flatF.id}`, { name: 'other' });
    assert.strictEqual(r.status, 403, 'desktop/flat keeps its name');
    r = await root('POST', `${W3}/desktops`, { space: 'flat' });
    assert.strictEqual(r.data.folder.id, flatF.id, 'a second flat desktop goes in the same folder');
    console.log('desktop folder and routes: ok');
  } finally { srv.kill(); await sleep(200); fs.rmSync(data, { recursive: true, force: true }); }
}

// the browser side (wspc/web/griddesk.js) in a small stand-in DOM: drawing, placing loose entries, saving with the
// base it read, the first desktop made on the first visit (and not from the settings panel), a save that is behind
async function browser() {
  class El {
    constructor(tag) { this.tagName = tag.toUpperCase(); this.cls = []; this.children = []; this.parentNode = null; this.html = ''; this.hidden = false; this.dataset = {}; this.attrs = {}; this.listeners = {};
      this.style = { setProperty: (k, v) => { this.style[k] = String(v); } }; this.classList = { add: (...c) => c.forEach(x => this.cls.includes(x) || this.cls.push(x)), remove: (...c) => { this.cls = this.cls.filter(x => !c.includes(x)); }, contains: c => this.cls.includes(c), toggle: (c, on) => { on ? this.classList.add(c) : this.classList.remove(c); } }; }
    set className(v) { this.cls = String(v).split(/\s+/).filter(Boolean); } get className() { return this.cls.join(' '); }
    set innerHTML(v) { this.html = String(v); this.children = []; } get innerHTML() { return this.html; }
    set textContent(v) { this.html = String(v); this.children = []; } get textContent() { return this.html + this.children.map(c => c.textContent).join(''); }
    append(...xs) { for (const x of xs) { if (typeof x === 'string') { this.html += x; continue; } x.parentNode = this; this.children.push(x); } }
    all() { return this.children.flatMap(c => [c, ...c.all()]); }
    querySelectorAll(sel) { const c = sel.replace(/^\./, '').split('.'); return this.all().filter(e => c.every(x => e.cls.includes(x))); }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || new El('div'); } // a detached stand-in for markup set as text
    setAttribute(k, v) { this.attrs[k] = String(v); } getAttribute(k) { return this.attrs[k]; }
    addEventListener(t, f) { (this.listeners[t] = this.listeners[t] || []).push(f); }
    contains(o) { for (let x = o; x; x = x.parentNode) if (x === this) return true; return false; }
    matches() { return false; } focus() {} get isConnected() { return true; }
  }
  const calls = [], listing = {
    name: 'Team', members: {}, folders: [{ id: 'root', name: 'Team' }, { id: 'fdesk', name: 'desktop', desktop: true, parent: 'root' }],
    entries: [{ id: 'e000000000a', name: 'desktop 1', ext: 'skbd', type: 'data', folder: 'fdesk', desktop: 'layout' },
      { id: 'e00000000b1', name: 'todo', ext: 'txt', type: 'text', folder: 'fdesk', updated: 5 },
      { id: 'e00000000c1', name: 'elsewhere', ext: 'txt', type: 'text', folder: 'root' }] };
  let desktops = [{ id: 'e000000000a', name: 'desktop 1', writable: true, doc: DK.blank('desktop 1', 0, { cols: 6, rows: 4 }) }], behindOnce = false;
  const api = async (method, sub, body) => {
    calls.push([method, sub, body && JSON.parse(JSON.stringify(body))]);
    if (method === 'GET' && sub === '/desktops') return { folder: desktops.length || calls.some(c => c[0] === 'POST' && c[1] === '/desktops') ? { id: 'fdesk', name: 'desktop' } : null, mayCreate: true, desktops: JSON.parse(JSON.stringify(desktops)) };
    if (method === 'POST' && sub === '/desktops') { const d = { id: 'e000000000f', name: 'desktop 1', writable: true, doc: DK.blank('desktop 1', 0, { cols: body.cols, rows: body.rows }) }; desktops.push(d); return { folder: { id: 'fdesk', name: 'desktop' }, desktop: JSON.parse(JSON.stringify(d)) }; }
    const m = /^\/desktops\/(e[0-9a-f]+)$/.exec(sub);
    if (method === 'POST' && m) {
      if (behindOnce) { behindOnce = false; const e = new Error('behind'); e.code = 'behind'; throw e; }
      DK.check(body.doc); const d = desktops.find(x => x.id === m[1]); d.doc = JSON.parse(JSON.stringify(body.doc)); d.doc.savedAt = body.base + 1; return { savedAt: d.doc.savedAt };
    }
    throw new Error('unexpected ' + method + ' ' + sub);
  };
  const toasts = [];
  const W = { ws: 'w1', listing, listeners: [], wsApi: api, entry: id => listing.entries.find(e => e.id === id), folder: id => listing.folders.find(f => f.id === id),
    refresh: async () => {}, toast: t => toasts.push(t), iconOf: () => '📄', rawUrl: id => '/raw/' + id, text: async () => '', can: () => true, folderPath: () => '/', openEntry: async () => {} };
  const doc = { activeElement: null, createElement: t => new El(t), body: new El('body') };
  const WM = { $: (tag, cls, html) => { const e = new El(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }, esc: s => String(s), hooks: {}, launchers: [{ key: 'calc', icon: '∑', label: 'Calculator', fn() {} }],
    area: () => ({ x: 0, y: 64, w: 1280, h: 650 }), renderChrome() {}, hub: 'modern', moArea: 'desk', menu() {} };
  const ctx = Object.assign({ WSPC: W, WM, SBDesk: DK, document: doc, addEventListener() {}, setInterval: () => 0, setTimeout, clearTimeout, console, Date, Math, JSON, Object, Array, String, Promise, Error }, I18NENV.ctx());
  ctx.window = ctx; ctx.self = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'wspc', 'web', 'griddesk.js'), 'utf8'), ctx, { filename: 'griddesk.js' });
  assert.ok(typeof WM.hooks.deskShow === 'function' && W.grid, 'griddesk.js sets the hook and W.grid');
  assert.ok(typeof WM.hooks.fdDeskShow === 'function' && W.flatGrid && W.flatGrid !== W.grid, 'and the flat dashboard\'s widget desktops, a second set (W.flatGrid)');

  const el = new El('div');
  await WM.hooks.deskShow(el);
  const grid = el.querySelectorAll('.gd-grid')[0];
  assert.ok(grid, 'the grid is drawn');
  assert.strictEqual(grid.style['--gc'], '6'); assert.strictEqual(grid.style['--gr'], '4');
  const items = grid.querySelectorAll('.gd-item');
  assert.strictEqual(items.length, 1, 'the loose entry of the desktop folder is placed');
  assert.ok(items[0].cls.includes('entry') && items[0].style.gridColumn === '1 / span 1', 'at the top left');
  assert.ok(!listing.entries.some(e => e.folder === 'root' && grid.querySelectorAll('.gd-item').some(i => i.title && i.title.startsWith(e.name))), 'entries of other folders stay off');
  assert.strictEqual(el.querySelectorAll('.gd-dot').length, 2, 'the pager: one dot and +');
  await sleep(600);
  let saves = calls.filter(c => c[0] === 'POST' && /^\/desktops\/e/.test(c[1]));
  assert.strictEqual(saves.length, 1, 'one save');
  assert.strictEqual(saves[0][2].base, desktops[0].doc.savedAt - 1, 'saved with the savedAt it read as base');
  assert.deepStrictEqual(saves[0][2].doc.desktop.items.map(i => i.entry), ['e00000000b1']);

  // a save that another place overtook: the desktop is read again, and the user is told
  behindOnce = true;
  const d = W.grid.current();
  const it = { id: DK.itemId(), kind: 'widget', widget: 'clock' }; DK.place(d.doc.desktop, it); d.doc.desktop.items.push(it);
  W.grid.draw();
  assert.strictEqual(el.querySelectorAll('.gd-item').length, 2, 'the clock is drawn');
  const n0 = calls.filter(c => c[0] === 'GET').length;
  // an edit: the memo widget's input saves through the same path
  const memo = { id: DK.itemId(), kind: 'widget', widget: 'memo', opts: { text: '' } }; DK.place(d.doc.desktop, memo); d.doc.desktop.items.push(memo); W.grid.draw();
  const ta = el.querySelectorAll('.gd-memo')[0]; ta.value = 'buy milk'; ta.oninput();
  await sleep(700);
  assert.ok(toasts.some(t => /다시 불러왔어요/.test(t)), 'told that the desktop was read again');
  assert.ok(calls.filter(c => c[0] === 'GET').length > n0, 'read again from the server');

  // a workspace with no desktop: the first visit makes one; the settings panel's read does not
  desktops = []; calls.length = 0;
  W.ws = 'w2'; listing.entries = [];
  await W.grid.load();
  assert.ok(!calls.some(c => c[0] === 'POST'), 'a plain read makes no desktop');
  assert.strictEqual(W.grid.list().length, 0);
  W.ws = 'w3';
  await WM.hooks.deskShow(el);
  const made = calls.find(c => c[0] === 'POST' && c[1] === '/desktops');
  assert.ok(made, 'the first visit makes a desktop');
  assert.deepStrictEqual([made[2].cols, made[2].rows], [11, 6], 'its grid suits the screen');
  assert.strictEqual(W.grid.list().length, 1);
  console.log('grid desktop (browser side): ok');
}

(async () => { unit(); await browser(); await server(); console.log('all desktop tests passed'); })().catch(e => { console.error(e); process.exit(1); });
