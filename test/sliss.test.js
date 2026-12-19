// wspc-sliss (wspc/web/sliss.js) and the server side it uses: node test/sliss.test.js
'use strict';
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const vm = require('vm');
const assert = require('assert');
const I18NENV = require('./i18n-env');

const ROOT = path.join(__dirname, '..');
const PORT = 21000 + Math.floor(Math.random() * 1000);
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
// values made inside the vm context have its own prototypes: compare them as JSON
const eq = (a, b, msg) => assert.strictEqual(JSON.stringify(a), JSON.stringify(b), msg);
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

/** sliss.js outside a browser: its pure helpers, its switch and the way it takes over W.useWorkspace */
function unit() {
  const saved = {}, calls = [];
  const W = {
    apps: {}, listeners: [], data: {},
    async load(k, d) { return k in saved ? saved[k] : d; },
    save(k, v) { saved[k] = v; },
    async useWorkspace(id) { calls.push(id); this.ws = id; },
  };
  const win = { WSPC: W };
  const document = { addEventListener() {} };
  vm.runInNewContext(read('wspc/web/sliss.js'), Object.assign({ window: win, document, WM: { $: () => ({}), esc: s => String(s), wins: [] } }, I18NENV.ctx()));
  const S = W.sliss, _ = S._;
  assert.ok(S && typeof S.form === 'function' && typeof S.explorer === 'function' && typeof S.viewer === 'function', 'the three components');
  assert.strictEqual(typeof W.apps.sliss, 'function', 'the sliss launcher app');
  assert.strictEqual(S.on(), true, 'on by default');

  // the universal viewer never gives HTML or SVG an address in this origin
  const m = (type, ext, more) => Object.assign({ type, ext }, more);
  assert.strictEqual(_.viewKind(m('xml', 'html')), 'html');
  assert.strictEqual(_.viewKind(m('xml', 'htm')), 'html');
  assert.strictEqual(_.viewKind(m('xml', 'svg')), 'svg');
  assert.strictEqual(_.viewKind(m('xml', 'xml')), 'code');
  assert.strictEqual(_.viewKind(m('cloudobj', 'zip')), 'cloud');
  assert.strictEqual(_.viewKind(m('cloudobj', 'pdf')), 'cloud', 'a cloud object is downloaded, never shown');
  assert.strictEqual(_.viewKind(m('image', 'png')), 'image');
  assert.strictEqual(_.viewKind(m('pdf', 'pdf')), 'pdf');
  assert.strictEqual(_.viewKind(m('markdown', 'md')), 'markdown');
  assert.strictEqual(_.viewKind(m('canvas', 'sbml')), 'canvas');
  assert.strictEqual(_.viewKind(m('text', 'txt', { chat: 'channel' })), 'code');
  for (const t of ['link', 'comment']) assert.strictEqual(_.viewKind(m(t, 'sbml')), t);
  for (const t of ['entryref', 'folderref']) assert.strictEqual(_.viewKind(m(t, 'sbml')), 'ref');
  assert.strictEqual(_.viewKind(null), 'none');
  const src = read('wspc/web/sliss.js');
  assert.ok(/setAttribute\('sandbox', ''\)/.test(src) && /\.srcdoc = text/.test(src), 'HTML and SVG: an iframe with an empty sandbox, from srcdoc');
  assert.ok(!/rawUrl\([^)]*\)[^;\n]*(html|svg)/.test(src), 'no raw address for HTML or SVG');

  // outside files
  assert.strictEqual(_.fileKind('a.PDF', ''), 'pdf');
  assert.strictEqual(_.fileKind('x.bin', 'application/pdf'), 'pdf');
  assert.strictEqual(_.fileKind('logo.svg', 'image/svg+xml'), 'svg');
  assert.strictEqual(_.fileKind('photo.jpeg', 'image/jpeg'), 'image');
  assert.strictEqual(_.fileKind('page.html', 'text/html'), 'html');
  assert.strictEqual(_.fileKind('notes.md', ''), 'markdown');
  assert.strictEqual(_.fileKind('data.csv', ''), 'code');
  assert.strictEqual(_.fileKind('log', 'text/plain'), 'code');
  assert.strictEqual(_.fileKind('archive.zip', 'application/zip'), 'text?', 'unknown: decided by reading its start');

  // instant fork formats: the entry's own first; text kinds may change format; others keep theirs
  const f = _.forkFormats(m('text', 'txt'));
  assert.strictEqual(f[0].value, 'text:txt');
  assert.ok(['markdown:md', 'xml:html', 'data:skbd'].every(v => f.some(x => x.value === v)));
  assert.strictEqual(new Set(f.map(x => x.value)).size, f.length, 'no format twice');
  eq(_.forkFormats(m('image', 'png')).map(x => x.value), ['image:png']);
  eq(_.forkFormats(m('text', 'txt', { chat: 'channel' })).map(x => x.value), ['text:txt'], 'a chat channel keeps its format');

  // features: the caller's list (known names only), or the mode's default
  eq([..._.featureSet('open', ['copy', 'bogus', 'preview'])], ['copy', 'preview']);
  eq([..._.featureSet('open')], ['preview']);
  eq([..._.featureSet('save')], ['new']);
  eq([..._.featureSet('open', [])], [], 'nothing turned on');
  const all = _.featureSet('browse');
  for (const x of ['multi', 'open', 'openWith', 'copy', 'paste', 'cut', 'fork', 'move', 'rename', 'history', 'touch', 'download', 'new', 'delete', 'hide', 'perm']) assert.ok(all.has(x), 'browse has ' + x);

  // the ribbon menu: grouped into drop-down menus or each action on its own, as the caller asks; browse groups by
  // default, the pickers do not
  const ids = r => r.map(g => [g.id, g.keys]);
  eq(ids(_.ribbonLayout(['paste', 'open', 'copy', 'perm', 'new'], 'grouped', 'open')),
    [['open', ['open']], ['clip', ['copy', 'paste']], ['make', ['new']], ['perm', ['perm']]], 'grouped: empty groups left out, FEATURES order');
  eq(ids(_.ribbonLayout(['paste', 'open', 'copy'], 'flat', 'browse')), [[null, ['open', 'copy', 'paste']]], 'flat: one row');
  eq(ids(_.ribbonLayout(['new', 'rename'], undefined, 'save')), [[null, ['rename', 'new']]], 'a picker: flat');

  // in-app window resizing: a sliss app filling the launcher's window, or the window of its own that replaces a default app
  const app = { slissApp: true }, other = {};
  assert.strictEqual(_.sizeRule({ hostWin: app }), 'app', 'called through the sliss launcher: resizable from inside');
  assert.strictEqual(_.sizeRule({ hostWin: app, area: 'full' }), 'app');
  assert.strictEqual(_.sizeRule({ hostWin: app, area: 'center' }), 'none', 'a card over the launcher (a form) is not the app');
  assert.strictEqual(_.sizeRule({ own: true, window: true }), 'app', 'a window of its own replacing a default app');
  assert.strictEqual(_.sizeRule({ hostWin: other }), 'none', "embedded for a while in a caller's window: no in-app control");
  assert.strictEqual(_.sizeRule({ own: true }), 'none', 'the small window of its own opened from outside every window');
  assert.strictEqual(_.sizeRule({ embed: true, hostWin: app }), 'none', 'drawn inline');
  assert.strictEqual(_.sizeRule({}), 'none');
  assert.ok(_.SIZE_STEP.smaller < 1 && _.SIZE_STEP.larger > 1 && Math.abs(_.SIZE_STEP.smaller * _.SIZE_STEP.larger - 1) < 1e-9, 'the two steps undo each other');
  assert.ok(/win\.slissApp = true/.test(src) && /if \(o\.window\) own\.slissApp = true/.test(src), 'the launcher window and the default-app window are marked');
  assert.ok(!/holdSize|sizeHeld/.test(src + read('wspc/web/wm.js')) && !/size-held/.test(read('wspc/web/wspc.css')), 'no window size is held any more');
  for (const c of ["head(card, o.icon || '✎', o.title, () => m.cancel(), m.appWin)", "head(card, '👁', title, () => m.cancel(), m.appWin)", "head(card, '🗂', o.title || TITLE[mode], () => m.cancel(), m.appWin)"])
    assert.ok(src.includes(c), 'size buttons in the title row: ' + c.slice(10, 20));
  { // WM.resizeTo: inside the usable area, above the grip's minimum, out of maximised; nothing on a tiled dashboard
    const wm = read('wspc/web/wm.js'), a = wm.indexOf('    canResize(win)'), b = wm.indexOf('    resizeWith(grip, win)');
    const M = vm.runInNewContext('({' + wm.slice(a, b) + '})');
    let tiled = false, changed = 0, resized = 0;
    Object.assign(M, { dashLike: () => tiled, dashFloat: () => false, area: () => ({ x: 0, y: 0, w: 1000, h: 700 }), changed: () => changed++ });
    const cls = new Set(['max']);
    const win = { max: true, onResize: () => resized++, el: { style: { left: '900px', top: '100px' }, classList: { remove: c => cls.delete(c) },
      getBoundingClientRect() { return { left: parseFloat(this.style.left), top: parseFloat(this.style.top), width: 400, height: 300 }; } } };
    assert.strictEqual(M.resizeTo(win, 600, 2000), true);
    assert.ok(!win.max && !cls.has('max'), 'out of maximised');
    assert.strictEqual(win.el.style.width, '600px'); assert.strictEqual(win.el.style.height, '700px', 'no taller than the area');
    assert.strictEqual(win.el.style.left, '400px', 'moved in to fit'); assert.strictEqual(win.el.style.top, '0px');
    M.resizeTo(win, 10, 10); assert.strictEqual(win.el.style.width + win.el.style.height, '220px120px', 'the minimum');
    win.el.style.left = '900px'; M.resizeTo(win, 500, 200, { keepPos: true, quiet: true });
    assert.strictEqual(win.el.style.left, '900px', 'a drag keeps the corner'); assert.strictEqual(win.el.style.width, '220px', 'up to the edge, above the minimum');
    assert.ok(resized === 3 && changed === 2, 'onResize every time, renderChrome only when not quiet');
    tiled = true; assert.strictEqual(M.resizeTo(win, 500, 500), false, 'a tiled dashboard lays out its windows itself');
  }
  assert.strictEqual(_.ribbonLayout(['new'], undefined, 'browse')[0].id, 'make', 'browse: grouped');
  eq(_.ribbonLayout([], 'grouped', 'browse'), [], 'nothing to show');
  const grouped = new Set(_.RIBBON_GROUPS.flatMap(g => g[2]));
  for (const f of S.FEATURES) if (!['multi', 'preview'].includes(f)) assert.ok(grouped.has(f), 'every action has a group: ' + f);

  // hidden items (meta concealed: '1' on entries, true on folders)
  assert.ok(_.isHidden({ concealed: '1' }) && _.isHidden({ concealed: true }));
  assert.ok(!_.isHidden({}) && !_.isHidden({ concealed: '' }) && !_.isHidden(null));

  // the switch is kept per workspace and read again when the workspace changes
  return (async () => {
    saved.sliss = { on: false, theme: 'dark' };
    await W.useWorkspace('w2');
    eq(calls, ['w2'], 'the original useWorkspace still runs');
    assert.strictEqual(S.on(), false); assert.strictEqual(S.settings.theme, 'dark');
    saved.sliss = { theme: 'bogus' };
    await W.useWorkspace('w3');
    assert.strictEqual(S.on(), true); assert.strictEqual(S.settings.theme, 'auto', 'an unknown theme falls back to auto');
    S.set({ on: false }); eq(saved.sliss, { on: false, theme: 'auto' });
    // while sliss is on it is wspc-web's workspace explorer; the default one stays as W.apps.explorerBasic
    {
      const basic = [], W2 = { apps: { explorer(o) { basic.push(o); return 'basic'; } }, listeners: [], async load() { return {}; }, save() {}, async useWorkspace() {} };
      vm.runInNewContext(read('wspc/web/sliss.js'), Object.assign({ window: { WSPC: W2 }, document: { addEventListener() {} }, WM: { $: () => ({}), esc: s => String(s), wins: [] } }, I18NENV.ctx()));
      const got = []; W2.sliss.explorer = o => { got.push(o); return new Promise(() => {}); };
      assert.strictEqual(typeof W2.apps.explorerBasic, 'function', 'the default explorer is kept');
      W2.apps.explorer({ folder: 'f1' });
      eq(got.map(o => [o.mode, o.window, o.folder, o.basicLink]), [['browse', true, 'f1', true]], 'sliss on: the universal subsession explorer in a window of its own');
      const pane = {}; W2.apps.explorer({ embed: pane, onOpen: 'cb' });
      assert.ok(got[1].embed === pane && got[1].window === false && got[1].onOpen === 'cb', 'in an editor pane: embedded there, documents opened there');
      assert.strictEqual(W2.apps.explorer({ basic: true }), 'basic', 'asked for: the default explorer');
      W2.sliss.set({ on: false });
      assert.strictEqual(W2.apps.explorer({ folder: 'f2' }), 'basic', 'sliss off: the default explorer');
      eq(basic.map(o => o.folder || null), [null, 'f2']); assert.strictEqual(got.length, 2);
    }
    console.log('sliss unit: ok');
  })();
}

/** the apps use sliss first, and keep their defaults */
function wiring() {
  const html = read('wspc/web/index.html');
  assert.ok(html.indexOf('/wspc/web/sliss.js') > html.indexOf('/wspc/web/explorer.js') && html.indexOf('/wspc/web/sliss.js') < html.indexOf('WSPC.boot()'), 'sliss.js loads after the apps and before boot');
  assert.ok(!read('ccws/web/index.html').includes('sliss.js'), 'ccws-web keeps its own defaults');
  const app = read('wspc/web/app.js');
  assert.ok(/form\(title, fields, okLabel, width\) \{\s*if \(W\.sliss && W\.sliss\.on\(\)\) return W\.sliss\.form/.test(app), 'W.form: sliss first');
  assert.ok(/formBasic\(title, fields, okLabel, width\)/.test(app), 'the default form stays');
  assert.ok(/launch\('🧩', _t\('sliss launcher'\), 'sliss'/.test(app), 'the sliss launcher');
  const ed = read('wspc/web/editor.js');
  assert.ok(/function openDialog\(\) \{\s*\/\/[^\n]*\n\s*if \(W\.sliss && W\.sliss\.on\(\)\) return W\.sliss\.explorer\(\{ host: win, mode: 'open'/.test(ed), 'editor open: sliss first');
  assert.ok(/W\.sliss\.explorer\(\{ host: win, mode: 'save'/.test(ed), 'editor fork: sliss first');
  assert.ok(/W\.sliss\.viewer\(\{ embed: box/.test(ed), 'editor image / PDF: the universal viewer');
  assert.ok(/W\.sliss\.explorer\(\{ mode: 'save'/.test(read('wspc/web/tools.js')), 'export to an entry: sliss first');
  assert.ok(/W\.sliss\.explorer\(\{ host: e, mode: 'open', multi: true/.test(read('wspc/web/apps.js')), 'chat: entries picked in sliss');
  const ex = read('wspc/web/explorer.js');
  assert.ok(/W\.createEntry = async function/.test(ex) && /W\.uploadFile = async function/.test(ex), 'the explorer shares making and uploading');
  assert.ok(/name: 'entry', label: _t\('대상 엔트리'\), type: 'entry'/.test(ex) && /name: 'target', label: _t\('대상 폴더'\), type: 'folder'/.test(ex), 'references pick with the entry / folder fields');
  // folders open in the explorer: a › button on each folder row, a double tap timed by hand (touch screens send no dblclick),
  // the footer's 📂 button when one folder is selected, → / Enter; ⬆, the path and ← / Backspace go back up
  const sl = read('wspc/web/sliss.js');
  assert.ok(/r\.kind === 'f' \? `<button type="button" class="sliss-enter"/.test(sl), 'folder rows: a › button that opens the folder');
  assert.ok(/WM\.menu\(r\.left, r\.bottom \+ 2, g\.keys\.map\(k => \(\{ label: labelOf\(k\)/.test(sl) && /b\.classList\.add\('sliss-dd'\)/.test(sl), 'a grouped ribbon: one drop-down menu per group');
  assert.ok(/e\.target\.closest\('\.sliss-enter'\)\) \{ e\.stopPropagation\(\); return act\(tr\)/.test(sl), 'the › button opens');
  assert.ok(/lastTap\.k === k && t - lastTap\.t < 450\) return act\(tr\)/.test(sl), 'a second tap on the same row opens it');
  assert.ok(/const enter = selFolder \? btn\('📂 ' \+ _t\('폴더 열기'\), \(\) => go\(selFolder\)/.test(sl), 'the footer opens a selected folder');
  assert.ok(/k === 'ArrowRight' && trs\[cur\] && trs\[cur\]\.dataset\.k === 'f'/.test(sl) && /k === 'ArrowLeft'/.test(sl), '→ opens a folder, ← goes up');
  assert.ok(/if \(s\.kind === 'f'\) return go\(s\.id\)/.test(sl), 'activating a folder goes inside');
  assert.ok(/function refreshSel\(\)/.test(sl) && !/refreshSel\(\);[^\n]*\n\s*render\(\);\s*\n\s*\}\s*\n\s*function activate/.test(sl), 'selecting keeps the rows, so a double click lands on one row');
  console.log('sliss wiring: ok');
}

async function server() {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'sboard-sliss-'));
  const srv = spawn(process.execPath, [path.join(ROOT, 'server.js')], { env: Object.assign({}, process.env, { PORT, SB_DATA: data, SB_APPLY_MS: '0', SB_WSPC: '1' }), stdio: ['ignore', 'pipe', 'inherit'] });
  await sleep(700);
  const req = async (method, url, body) => {
    const r = await fetch(BASE + url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const ct = r.headers.get('content-type') || '';
    return { status: r.status, data: ct.includes('json') ? await r.json() : await r.text() };
  };
  try {
    assert.strictEqual((await req('GET', '/wspc/web/sliss.js')).status, 200, 'sliss.js is served');
    const ws = (await req('POST', '/wspc/api/ws', { name: 'S' })).data.id, W = `/wspc/api/ws/${ws}`;
    const dir = (await req('POST', `${W}/folders`, { name: 'docs' })).data;
    const txt = (await req('POST', `${W}/entries`, { folder: dir.id, type: 'text', name: 'plan', ext: 'txt', body: 'x' })).data; // .skbd meta
    const page = (await req('POST', `${W}/entries`, { folder: dir.id, type: 'xml', name: 'page', ext: 'html', body: '<p>x</p>' })).data; // .sbml meta
    const list = async () => (await req('GET', W)).data;
    const ent = async id => (await list()).entries.find(e => e.id === id);

    // touch: the modified time becomes now; nothing else changes
    const before = await ent(txt.id);
    await sleep(30);
    let r = await req('POST', `${W}/entries/${txt.id}`, { touch: true });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    const after = await ent(txt.id);
    assert.ok(after.updated > before.updated, 'mtime moved');
    assert.strictEqual(after.head, before.head); assert.strictEqual(after.stamp, before.stamp, 'no new version');
    assert.strictEqual((await req('GET', `${W}/entries/${txt.id}`)).data.body, 'x');

    // hide and show entries, in both metadata formats
    for (const e of [txt, page]) {
      assert.strictEqual((await req('POST', `${W}/entries/${e.id}`, { hidden: true })).status, 200);
      assert.strictEqual((await ent(e.id)).concealed, '1', 'listed with concealed');
      assert.strictEqual((await req('GET', `${W}/entries/${e.id}`)).status, 200, 'hidden is display only: still readable');
      assert.strictEqual((await req('POST', `${W}/entries/${e.id}`, { hidden: false })).status, 200);
      assert.ok(!(await ent(e.id)).concealed, 'shown again');
    }
    // folders
    assert.strictEqual((await req('POST', `${W}/folders/${dir.id}`, { hidden: true })).status, 200);
    assert.strictEqual((await list()).folders.find(f => f.id === dir.id).concealed, true);
    assert.strictEqual((await req('POST', `${W}/folders/${dir.id}`, { hidden: false })).status, 200);
    assert.ok(!(await list()).folders.find(f => f.id === dir.id).concealed);
    assert.strictEqual((await req('POST', `${W}/folders/root`, { hidden: true })).status, 403, 'the root folder is never hidden');
    // a fork (the instant fork's same-format path) is independent and not hidden
    await req('POST', `${W}/entries/${txt.id}`, { hidden: true });
    const fk = await req('POST', `${W}/fork`, { kind: 'entry', id: txt.id, from: ws, folder: 'root', name: 'plan-copy' });
    assert.strictEqual(fk.status, 201, JSON.stringify(fk.data));
    const copy = await ent(fk.data.id);
    assert.strictEqual(copy.name, 'plan-copy'); assert.ok(!copy.concealed);
    console.log('sliss server: ok');
  } finally { srv.kill(); await sleep(200); fs.rmSync(data, { recursive: true, force: true }); }
}

(async () => { await unit(); wiring(); await server(); console.log('sliss: all ok'); })().catch(e => { console.error(e); process.exit(1); });
