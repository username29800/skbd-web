/*
 * wspc-web (workspace-core) — personal and team workspaces on top of the skbd-session permission system.
 *
 * Switched on when the server starts (`node server.js --wspc` or SB_WSPC=1); changing it needs a restart.
 * Mounted by server.js, which passes its helpers in `ctx` (routing, actors and roles, the canvas bridge).
 *
 * Layout under <data>/wspc/:
 *   <ws>/workspace.json                  { id, name, owner, created }
 *   <ws>/index.json                      instance index: { members: { <code|root>: { added, by } } }
 *   <ws>/folders/<fid>/folder.json       { id, name, parent }          (folder "root" always exists)
 *   <ws>/folders/<fid>/entries/<eid>/    content.<ext> + meta.skbd | meta.sbml + versions/<n>.sbml (+ <n>.snap)
 *   <ws>/snippets/<name>.sbml            public snippet store
 *   <ws>/instances/<code|root>/          instance store: snippets/<name>.sbml, data/<key>.json
 *
 * Permissions: the actor (instance + role in session mode, capabilities otherwise) must be in the workspace's
 * instance index (the root always is). A role's scope (canvas:<id> tags) may name an entry, a folder or a workspace:
 * a folder covers its entries and every folder below it, a workspace covers all of it. Reading needs sync/read and
 * the entry in scope; committing sync/write; creating entries and folders, renaming and moving sys/canvas with the
 * folders involved in scope (a scoped creator gets a new entry in its scope unless a folder already covers it);
 * deleting sys/destructive. Folders outside the scope are listed only as the path to something inside it
 * (inScope: false). The index is managed by the root, the workspace owner, or a member that is the direct parent
 * of the instance in question.
 *
 * Commits: approval ids exactly as on canvases (POST .../approval -> openSyncCurrent queue -> only validSyncHead
 * commits, 1 minute timeout), carrying a diff (.sbml, shared/diff.js) against the version the client started from.
 * There are no revisions: every commit is one version; history, undo and redo move the head between commits.
 * Canvas entries keep the canvas *state* as an .sbml document; versions are diffs of that document.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

module.exports = function mountWspc(ctx) {
  const { route, send, html, readJSONBody, readJSON, writeAtomic, unlinkQuiet, SBError, actorOf, need, inScope, sessionOn,
    grantScope, revokeScope, isDirectParent, instances, DATA, ROOT, query, mayEnter, loginPage, instancePage, exchange: X, diff: D,
    canvasStateDoc, padCopy, getCanvas, segmentDoc, APPROVAL_MS } = ctx;

  const WS_DIR = path.join(DATA, 'wspc');
  fs.mkdirSync(WS_DIR, { recursive: true });
  const ID = /^[A-Za-z0-9_-]{1,40}$/;
  const NAME_RE = /^[^\\/\x00-\x1f]{1,120}$/;
  const SNIP = /^[\p{L}\p{N} _.-]{1,60}$/u;
  const MAX_BODY = 16 * 1024 * 1024;
  const SNAP_EVERY = 16;
  const rid = p => p + crypto.randomBytes(5).toString('hex');
  const now = () => Date.now();
  const who = a => a.inst || 'root';
  const bad = (m, code) => new SBError(m, code);

  /* ---------------- entry types ---------------- */
  const IMAGE_MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };
  const TYPES = {
    text: { label: 'plain text', meta: 'skbd', exts: null, def: 'txt' },
    markdown: { label: 'markdown', meta: 'skbd', exts: ['md'], def: 'md' },
    xml: { label: 'XML / HTML', meta: 'sbml', exts: ['xml', 'html', 'htm', 'svg'], def: 'xml' },
    canvas: { label: 'skbd-session canvas', meta: 'sbml', exts: ['sbml'], def: 'sbml' },
    data: { label: 'skbd-session data', meta: null, exts: ['skbd', 'sbml'], def: 'skbd' },
    pdf: { label: 'PDF document', meta: 'skbd', exts: ['pdf'], def: 'pdf', binary: true },
    image: { label: 'image', meta: 'skbd', exts: ['png', 'jpg', 'jpeg', 'webp'], def: 'png', binary: true },
    entryref: { label: 'named entry reference', meta: 'sbml', exts: ['sbml'], def: 'sbml' },
    folderref: { label: 'named folder reference', meta: 'sbml', exts: ['sbml'], def: 'sbml' },
    link: { label: 'named web link', meta: 'sbml', exts: ['sbml'], def: 'sbml' },
    comment: { label: 'comment', meta: 'skbd', exts: ['skbd'], def: 'skbd' },
  };
  const metaFormat = (type, ext) => TYPES[type].meta || (ext === 'sbml' ? 'sbml' : 'skbd');
  const mimeOf = (type, ext) => type === 'pdf' ? 'application/pdf' : type === 'image' ? IMAGE_MIME[ext]
    : ext === 'html' || ext === 'htm' ? 'text/html; charset=utf-8' : ext === 'md' ? 'text/markdown; charset=utf-8'
      : ext === 'skbd' ? 'application/json' : ext === 'sbml' || ext === 'xml' || ext === 'svg' ? 'application/xml' : 'text/plain; charset=utf-8';
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const attrs = o => Object.keys(o).filter(k => o[k] != null && o[k] !== '' && typeof o[k] !== 'object').map(k => ` ${k}="${esc(o[k])}"`).join('');
  const sbmlDoc = (kind, inner) => `<?xml version="1.0" encoding="UTF-8"?>\n<sbml format="sbml" version="1" kind="${kind}">\n${inner}\n</sbml>\n`;

  /** Body of a generated entry (references, links, comments) from its fields. */
  function generatedBody(type, f) {
    if (type === 'entryref') return sbmlDoc('entry-ref', `  <ref${attrs({ workspace: f.workspace, entry: f.entry, name: f.title })}/>`);
    if (type === 'folderref') return sbmlDoc('folder-ref', `  <ref${attrs({ workspace: f.workspace, folder: f.target, name: f.title })}/>`); // "folder" in a create request is where the entry goes
    if (type === 'link') return sbmlDoc('link', `  <link${attrs({ url: f.url, name: f.title })}/>`);
    if (type === 'comment') return JSON.stringify({ format: 'skbd', version: 1, kind: 'comment', text: String(f.text || '') });
    return null;
  }
  function blankCanvasBody(id, w, h) {
    const size = { w: Math.max(64, Math.min(8192, w | 0 || 1600)), h: Math.max(64, Math.min(8192, h | 0 || 1000)) };
    return X.encode({ format: 'skbd', version: 1, kind: 'canvas', app: 'sboard', exportedAt: new Date().toISOString(),
      canvas: { id, width: size.w, height: size.h, compressCount: 0, version: 0, cursor: 0, base: { size, order: [], segs: {} }, backup: [], history: [] },
      sources: {} }, 'sbml');
  }
  /** Throws when a body does not fit its entry type. */
  function validate(type, ext, body) {
    if (typeof body !== 'string') throw bad('body must be a string');
    if (body.length > MAX_BODY) throw bad('entry body over 16 MiB');
    const T = TYPES[type];
    const sbml = kind => { const r = X.parseXML(body); if (r.name !== 'sbml' || r.attrs.kind !== kind) throw bad(`not an .sbml ${kind} document`); return r; };
    try {
      if (T.binary) {
        if (!/^[A-Za-z0-9+/]*={0,2}$/.test(body)) throw bad('binary bodies are base64');
        const want = type === 'pdf' ? 'application/pdf' : IMAGE_MIME[ext];
        if (X.sniff(Buffer.from(body, 'base64')) !== want) throw bad(`content is not ${want}`);
      } else if (type === 'comment') {
        const d = JSON.parse(body);
        if (!d || d.kind !== 'comment' || typeof d.text !== 'string') throw bad('a comment is { kind: "comment", text }');
        if (/[\r\n]/.test(d.text) || d.text.length > 500) throw bad('a comment is one line of at most 500 characters');
      } else if (type === 'canvas') { if (X.decode(body).kind !== 'canvas') throw bad('not a canvas document'); }
      else if (type === 'data') X.decode(body);
      else if (type === 'entryref') { const r = sbml('entry-ref').children.find(c => c.name === 'ref'); if (!r || !r.attrs.entry) throw bad('an entry reference names an entry'); }
      else if (type === 'folderref') { const r = sbml('folder-ref').children.find(c => c.name === 'ref'); if (!r || !r.attrs.folder) throw bad('a folder reference names a folder'); }
      else if (type === 'link') { const l = sbml('link').children.find(c => c.name === 'link'); if (!l || !/^https?:\/\//i.test(l.attrs.url || '')) throw bad('a link needs an http(s) url'); }
    } catch (e) { throw e instanceof SBError ? e : bad(`invalid ${TYPES[type].label}: ${e.message}`); }
  }

  /* ---------------- storage ---------------- */
  const wsDir = ws => path.join(WS_DIR, ws);
  const folderDir = (ws, fid) => path.join(wsDir(ws), 'folders', fid);
  function loadWs(ws) {
    if (!ID.test(ws || '')) throw bad('bad workspace id', 'not-found');
    const w = readJSON(path.join(wsDir(ws), 'workspace.json'), null);
    if (!w) throw bad('no such workspace: ' + ws, 'not-found');
    w.index = readJSON(path.join(wsDir(ws), 'index.json'), { members: {} });
    for (const code of Object.keys(w.index.members)) if (code !== 'root' && !instances[code]) delete w.index.members[code]; // ended instances
    return w;
  }
  const saveIndex = (ws, idx) => writeAtomic(path.join(wsDir(ws), 'index.json'), JSON.stringify(idx, null, 1));
  const listWs = () => fs.readdirSync(WS_DIR).filter(n => ID.test(n) && fs.existsSync(path.join(WS_DIR, n, 'workspace.json')));
  const isMember = (w, a) => !a.inst || !!w.index.members[a.inst];
  function access(a, ws) { const w = loadWs(ws); if (!isMember(w, a)) throw bad(`instance ${a.inst} is not in the instance index of workspace ${ws}`, 'forbidden'); return w; }

  const folders = ws => { const d = path.join(wsDir(ws), 'folders'); return fs.existsSync(d) ? fs.readdirSync(d).map(f => readJSON(path.join(d, f, 'folder.json'), null)).filter(Boolean) : []; };
  function folderOf(ws, fid) { const f = ID.test(fid || '') && readJSON(path.join(folderDir(ws, fid), 'folder.json'), null); if (!f) throw bad('no such folder: ' + fid, 'not-found'); return f; }
  function makeFolder(ws, name, parent, id) {
    const f = { id: id || rid('f'), name, parent: parent || null, created: now() };
    fs.mkdirSync(path.join(folderDir(ws, f.id), 'entries'), { recursive: true });
    writeAtomic(path.join(folderDir(ws, f.id), 'folder.json'), JSON.stringify(f));
    return f;
  }

  /* entry lookup: eid -> { ws, fid } across workspaces (entry ids are unique, so role scopes can name them) */
  let where = null;
  function scanEntries() {
    where = new Map();
    for (const ws of listWs()) for (const f of folders(ws)) {
      const d = path.join(folderDir(ws, f.id), 'entries');
      if (fs.existsSync(d)) for (const eid of fs.readdirSync(d)) where.set(eid, { ws, fid: f.id });
    }
  }
  const locate = eid => { if (!where) scanEntries(); return where.get(eid) || null; };
  const entryDir = (ws, fid, eid) => path.join(folderDir(ws, fid), 'entries', eid);
  function readMeta(dir) {
    if (fs.existsSync(path.join(dir, 'meta.skbd'))) return JSON.parse(fs.readFileSync(path.join(dir, 'meta.skbd'), 'utf8')).entry;
    const r = X.parseXML(fs.readFileSync(path.join(dir, 'meta.sbml'), 'utf8')), e = r.children.find(c => c.name === 'entry');
    const m = Object.assign({}, e.attrs);
    for (const k of ['created', 'updated', 'stamp', 'latest', 'head', 'size']) if (m[k] != null) m[k] = Number(m[k]);
    return m;
  }
  function writeMeta(dir, m) {
    const fmt = metaFormat(m.type, m.ext);
    if (fmt === 'skbd') writeAtomic(path.join(dir, 'meta.skbd'), JSON.stringify({ format: 'skbd', version: 1, kind: 'wspc-entry', entry: m }, null, 1));
    else writeAtomic(path.join(dir, 'meta.sbml'), sbmlDoc('wspc-entry', `  <entry${attrs(m)}/>`));
  }
  function entryOf(eid) {
    const loc = locate(eid);
    if (!loc) throw bad('no such entry: ' + eid, 'not-found');
    const dir = entryDir(loc.ws, loc.fid, eid);
    if (!fs.existsSync(dir)) { where = null; throw bad('no such entry: ' + eid, 'not-found'); }
    return { ws: loc.ws, fid: loc.fid, dir, meta: readMeta(dir) };
  }
  /* ---------- scope units: entry, folder (covers everything below it), workspace (covers all of it) ---------- */
  /** the folder and its ancestors, below the root folder (whose unit is the workspace) */
  function chainOf(list, fid) {
    const out = [];
    for (let f = list.find(x => x.id === fid), n = 0; f && n < 1000; f = f.parent ? list.find(x => x.id === f.parent) : null, n++) if (f.id !== 'root') out.push(f.id);
    return out;
  }
  /** is (workspace, folder[, entry]) covered by the scope? list = the workspace's folders */
  const unitIn = (scope, ws, list, fid, eid) => scope.indexOf('*') >= 0 || scope.indexOf(ws) >= 0 || (eid != null && scope.indexOf(eid) >= 0) || chainOf(list, fid).some(id => scope.indexOf(id) >= 0);
  function needFolder(a, w, list, fid, what) {
    if (!unitIn(a.scope, w.id, list, fid)) throw bad(`folder ${fid === 'root' ? w.name + ' (root)' : fid} is outside the scope of instance ${a.inst}: cannot ${what}`, 'forbidden');
  }
  /** a folder id anywhere -> { ws, list } */
  function folderHome(fid) {
    if (!/^f[0-9a-f]{10}$/.test(fid)) return null;
    for (const ws of listWs()) { const list = folders(ws); if (list.some(f => f.id === fid)) return { ws, list }; }
    return null;
  }
  /** is the unit id (entry, folder, workspace) inside the scope through a folder or workspace that contains it? */
  function within(scope, id) {
    if (scope.indexOf('*') >= 0 || scope.indexOf(id) >= 0) return true;
    const e = locate(id);
    if (e) return unitIn(scope, e.ws, folders(e.ws), e.fid);
    const f = folderHome(id);
    return !!f && unitIn(scope, f.ws, f.list, id);
  }
  const contentFile = e => path.join(e.dir, 'content.' + e.meta.ext);
  const headBody = e => TYPES[e.meta.type].binary ? fs.readFileSync(contentFile(e)).toString('base64') : fs.readFileSync(contentFile(e), 'utf8');
  const writeContent = (e, body) => fs.writeFileSync(contentFile(e), TYPES[e.meta.type].binary ? Buffer.from(body, 'base64') : body);
  const verFile = (e, n, x) => path.join(e.dir, 'versions', `${n}.${x}`);
  /** The body at commit version n: the nearest snapshot below it plus the diffs after it. */
  function bodyAt(e, n) {
    if (!Number.isInteger(n) || n < 0 || n > e.meta.latest) throw bad(`version must be 0-${e.meta.latest}`);
    if (n === e.meta.head) return headBody(e);
    let k = n - (n % SNAP_EVERY);
    while (k > 0 && !fs.existsSync(verFile(e, k, 'snap'))) k -= SNAP_EVERY;
    let body = fs.readFileSync(verFile(e, k, 'snap'), 'utf8');
    for (let i = k + 1; i <= n; i++) {
      const d = D.fromSBML(fs.readFileSync(verFile(e, i, 'sbml'), 'utf8'));
      body = d.replace != null ? d.replace : D.applyText(body, d.hunks);
    }
    return body;
  }
  const publicMeta = e => Object.assign({ workspace: e.ws, folder: e.fid, mime: mimeOf(e.meta.type, e.meta.ext) }, e.meta);

  function createEntry(w, a, b) {
    const T = TYPES[b.type];
    if (!T) throw bad('type must be one of ' + Object.keys(TYPES).join(', '));
    const f = folderOf(w.id, b.folder || 'root');
    const name = String(b.name || '').trim();
    if (!NAME_RE.test(name)) throw bad('bad entry name');
    let ext = String(b.ext || T.def).toLowerCase().replace(/^\./, '');
    if (!/^[a-z0-9]{1,10}$/.test(ext) || (T.exts && T.exts.indexOf(ext) < 0)) throw bad(`${T.label} extension must be ${T.exts ? T.exts.join(' / ') : 'letters and digits'}`);
    const eid = rid('e');
    let body = generatedBody(b.type, b);
    if (body == null) {
      if (b.type === 'canvas' && b.body == null) body = b.fromCanvas ? X.encode(canvasStateDoc(getCanvas(String(b.fromCanvas))), 'sbml') : blankCanvasBody(eid, b.width, b.height);
      else body = T.binary ? String(b.b64 || '') : String(b.body == null ? '' : b.body);
    }
    validate(b.type, ext, body);
    const dir = entryDir(w.id, f.id, eid);
    fs.mkdirSync(path.join(dir, 'versions'), { recursive: true });
    const meta = { id: eid, name, type: b.type, ext, created: now(), updated: now(), by: who(a), stamp: 0, latest: 0, head: 0, size: 0 };
    const e = { ws: w.id, fid: f.id, dir, meta };
    writeContent(e, body);
    fs.writeFileSync(verFile(e, 0, 'snap'), body);
    meta.size = fs.statSync(contentFile(e)).size;
    writeMeta(dir, meta);
    if (!where) scanEntries(); where.set(eid, { ws: w.id, fid: f.id });
    if (sessionOn() && a.inst && !unitIn(a.scope, w.id, folders(w.id), f.id)) grantScope(a.inst, eid); // a covering folder makes it unnecessary
    return e;
  }

  /* ---------------- approvals (same rules as canvas commits) ---------------- */
  const queues = new Map(); // eid -> openSyncCurrent
  const openSyncCurrent = eid => queues.get(eid) || (queues.set(eid, []), queues.get(eid));
  function validSyncHead(e) {
    const q = openSyncCurrent(e.meta.id), t = now();
    for (let i = q.length - 1; i >= 0; i--) if (t - q[i].at >= APPROVAL_MS || q[i].stamp !== e.meta.stamp) q.splice(i, 1);
    return q[0] || null;
  }
  function issueApproval(e, stamp, a) {
    if (stamp !== e.meta.stamp) throw bad(`behind: the entry is at stamp ${e.meta.stamp}, the client ${stamp} — reload it first`, 'behind');
    validSyncHead(e);
    const t = now(), ap = { id: `${t}-${crypto.randomBytes(9).toString('base64url')}`, at: t, stamp, inst: a.inst || null };
    openSyncCurrent(e.meta.id).push(ap);
    return ap;
  }
  function withApproval(e, a, approval, apply) {
    const q = openSyncCurrent(e.meta.id), head = validSyncHead(e);
    if (typeof approval !== 'string' || !approval) throw bad('a commit needs an approval id: POST .../approval first', 'approval');
    if (!head || head.id !== approval || head.inst !== (a.inst || null)) {
      const k = q.findIndex(x => x.id === approval);
      if (k >= 0) q.splice(k, 1);
      throw bad(k >= 0 ? 'commit refused: another commit holds the current approval (validSyncHead)' : 'commit refused: approval unknown or timed out', 'approval');
    }
    q.shift();
    return apply();
  }
  /** Commit: a new version from a diff (or a whole new body), or a head move (history / undo / redo). */
  function commitEntry(e, a, b) {
    const m = e.meta, T = TYPES[m.type];
    if (b.stamp !== m.stamp) throw bad(`behind: the entry is at stamp ${m.stamp}`, 'behind');
    if (b.head != null) {
      const n = b.head;
      const body = bodyAt(e, n);
      writeContent(e, body);
      Object.assign(m, { head: n, stamp: m.stamp + 1, updated: now(), size: fs.statSync(contentFile(e)).size });
      writeMeta(e.dir, m);
      return { moved: n };
    }
    const cur = headBody(e);
    let next, rec;
    if (b.replace != null) { next = String(b.replace); rec = T.binary ? { replace: next } : { hunks: D.diffText(cur, next) }; }
    else if (typeof b.diff === 'string') {
      const d = D.fromSBML(b.diff);
      try { next = d.replace != null ? d.replace : D.applyText(cur, d.hunks); } catch (err) { throw bad(err.message, 'behind'); }
      rec = d.replace != null ? { replace: d.replace } : { hunks: d.hunks };
    } else throw bad('send diff (.sbml) or replace');
    if (T.binary && rec.hunks) throw bad('binary entries change by replace');
    validate(m.type, m.ext, next);
    if (next === cur) throw bad('nothing changed');
    for (let n = m.head + 1; n <= m.latest; n++) { unlinkQuiet(verFile(e, n, 'sbml')); unlinkQuiet(verFile(e, n, 'snap')); } // a new commit after undo drops the redo tail
    const n = m.head + 1;
    fs.writeFileSync(verFile(e, n, 'sbml'), D.toSBML(Object.assign({ entry: m.id, from: m.head, to: n, at: now(), by: who(a), message: String(b.message || '').slice(0, 300) }, rec)));
    if (n % SNAP_EVERY === 0) fs.writeFileSync(verFile(e, n, 'snap'), next);
    writeContent(e, next);
    Object.assign(m, { head: n, latest: n, stamp: m.stamp + 1, updated: now(), size: fs.statSync(contentFile(e)).size });
    writeMeta(e.dir, m);
    return { version: n, stats: rec.hunks ? D.stats(rec.hunks) : { replaced: true } };
  }

  /* ---------------- snippets and instance data ---------------- */
  const storeDir = (w, st) => st === 'public' ? path.join(wsDir(w.id), 'snippets') : path.join(wsDir(w.id), 'instances', st, 'snippets');
  function storeOf(a, st) {
    st = st || 'public';
    if (st === 'public' || st === who(a) || !a.inst) return st;
    throw bad('an instance store belongs to its instance', 'forbidden');
  }
  function snippetInfo(file, name, st) {
    const r = X.parseXML(fs.readFileSync(file, 'utf8')), s = r.children.find(c => c.name === 'snippet') || { attrs: {} };
    const t = r.children.find(c => c.name === 'text');
    return { name, store: st, type: t ? 'text' : 'raster', comment: s.attrs.comment || '', text: t ? t.text : undefined, size: fs.statSync(file).size };
  }
  const dataFile = (w, a, key) => path.join(wsDir(w.id), 'instances', who(a), 'data', key + '.json');

  /* ---------------- routes ---------------- */
  const wsRoute = (method, sub, fn) => route(method, new RegExp('^\\/wspc\\/api\\/ws\\/([A-Za-z0-9_-]{1,40})' + sub + '$'), fn);
  const eRoute = (method, sub, fn) => wsRoute(method, '\\/entries\\/([A-Za-z0-9_-]{1,40})' + sub, async (req, res, m) => {
    const b = method === 'GET' || method === 'DELETE' ? {} : await readJSONBody(req);
    const a = actorOf(req, b), w = access(a, m[1]), e = entryOf(m[2]);
    if (e.ws !== w.id) throw bad('no such entry in this workspace', 'not-found');
    if (!unitIn(a.scope, w.id, folders(w.id), e.fid, e.meta.id)) throw bad(`entry ${e.meta.id} is outside the scope of instance ${a.inst}`, 'forbidden');
    return fn(req, res, { a, w, e, b, m });
  });

  route('GET', /^\/wspc\/api\/info$/, (req, res) => {
    const a = actorOf(req, null);
    send(res, 200, { enabled: true, me: { inst: a.inst, caps: a.caps, scope: a.scope, session: sessionOn() }, types: Object.keys(TYPES).map(t => Object.assign({ type: t }, TYPES[t])), approvalMs: APPROVAL_MS });
  });
  route('GET', /^\/wspc\/api\/ws$/, (req, res) => {
    const a = actorOf(req, null);
    send(res, 200, listWs().map(id => { try { return loadWs(id); } catch (e) { return null; } }).filter(w => w && isMember(w, a))
      .map(w => ({ id: w.id, name: w.name, owner: w.owner, members: Object.keys(w.index.members).length })));
  });
  route('POST', /^\/wspc\/api\/ws$/, async (req, res) => {
    const b = await readJSONBody(req), a = need(actorOf(req, b), 'sys/canvas');
    const name = String(b.name || '').trim();
    if (!NAME_RE.test(name)) throw bad('bad workspace name');
    const id = rid('w');
    fs.mkdirSync(wsDir(id), { recursive: true });
    writeAtomic(path.join(wsDir(id), 'workspace.json'), JSON.stringify({ id, name, owner: who(a), created: now() }));
    saveIndex(id, { members: { [who(a)]: { added: now(), by: who(a) } } });
    makeFolder(id, name, null, 'root');
    fs.mkdirSync(path.join(wsDir(id), 'snippets'), { recursive: true });
    send(res, 201, { id, name, owner: who(a) });
  });
  wsRoute('GET', '', (req, res, m) => {
    const a = need(actorOf(req, null), 'sync/read'), w = access(a, m[1]), list = folders(w.id);
    const entries = [], shown = new Set(['root']);
    for (const f of list) {
      const d = path.join(folderDir(w.id, f.id), 'entries');
      if (fs.existsSync(d)) for (const eid of fs.readdirSync(d)) {
        if (!unitIn(a.scope, w.id, list, f.id, eid)) continue;
        try { entries.push(Object.assign({ folder: f.id }, readMeta(path.join(d, eid)))); chainOf(list, f.id).forEach(x => shown.add(x)); } catch (e) { /* half-written entry */ }
      }
    }
    // folders: those in scope, plus the path down to anything in scope (shown with inScope: false)
    for (const f of list) if (unitIn(a.scope, w.id, list, f.id)) chainOf(list, f.id).forEach(x => shown.add(x));
    const out = list.filter(f => shown.has(f.id)).map(f => Object.assign({ inScope: unitIn(a.scope, w.id, list, f.id) }, f));
    send(res, 200, { id: w.id, name: w.name, owner: w.owner, members: w.index.members, folders: out, entries, inScope: unitIn(a.scope, w.id, list, 'root') });
  });
  /** instance index: root, the owner, or a member that is the direct parent of the instance */
  function manageIndex(a, w, code) {
    if (!a.inst || a.inst === w.owner) return;
    if (isMember(w, a) && isDirectParent(a.inst, code)) return;
    throw bad('only the root, the workspace owner or a member that is the direct parent of ' + code + ' manages its membership', 'forbidden');
  }
  wsRoute('POST', '\\/members', async (req, res, m) => {
    const b = await readJSONBody(req), a = actorOf(req, b), w = loadWs(m[1]), code = String(b.code || '');
    if (!instances[code]) throw bad('no such instance: ' + code, 'gone');
    manageIndex(a, w, code);
    w.index.members[code] = { added: now(), by: who(a) }; saveIndex(w.id, w.index);
    send(res, 200, { members: w.index.members });
  });
  wsRoute('DELETE', '\\/members\\/([a-z]+\\d{4})', (req, res, m) => {
    const a = actorOf(req, null), w = loadWs(m[1]);
    manageIndex(a, w, m[2]);
    delete w.index.members[m[2]]; saveIndex(w.id, w.index);
    send(res, 200, { members: w.index.members });
  });
  wsRoute('POST', '\\/folders', async (req, res, m) => {
    const b = await readJSONBody(req), a = need(actorOf(req, b), 'sys/canvas'), w = access(a, m[1]);
    const name = String(b.name || '').trim(); if (!NAME_RE.test(name)) throw bad('bad folder name');
    folderOf(w.id, b.parent || 'root');
    needFolder(a, w, folders(w.id), b.parent || 'root', 'create a folder in it');
    send(res, 201, makeFolder(w.id, name, b.parent || 'root'));
  });
  wsRoute('POST', '\\/folders\\/([A-Za-z0-9_-]{1,40})', async (req, res, m) => {
    const b = await readJSONBody(req), a = need(actorOf(req, b), 'sys/canvas'), w = access(a, m[1]), f = folderOf(w.id, m[2]);
    const list = folders(w.id);
    needFolder(a, w, list, f.id, 'rename or move it');
    if (b.parent != null) needFolder(a, w, list, b.parent, 'move a folder into it');
    if (b.name != null) { const n = String(b.name).trim(); if (!NAME_RE.test(n)) throw bad('bad folder name'); f.name = n; }
    if (b.parent != null && f.id !== 'root') {
      for (let p = b.parent, k = 0; p; p = folderOf(w.id, p).parent, k++) if (p === f.id || k > 1000) throw bad('a folder cannot move into itself');
      f.parent = b.parent;
    }
    writeAtomic(path.join(folderDir(w.id, f.id), 'folder.json'), JSON.stringify(f));
    send(res, 200, f);
  });
  wsRoute('DELETE', '\\/folders\\/([A-Za-z0-9_-]{1,40})', (req, res, m) => {
    const a = need(actorOf(req, null), 'sys/destructive'), w = access(a, m[1]), f = folderOf(w.id, m[2]);
    if (f.id === 'root') throw bad('the root folder stays');
    needFolder(a, w, folders(w.id), f.id, 'delete it');
    if (folders(w.id).some(x => x.parent === f.id) || fs.readdirSync(path.join(folderDir(w.id, f.id), 'entries')).length) throw bad('the folder is not empty');
    fs.rmSync(folderDir(w.id, f.id), { recursive: true, force: true });
    revokeScope(f.id);
    send(res, 200, { ok: true });
  });
  wsRoute('POST', '\\/entries', async (req, res, m) => {
    const b = await readJSONBody(req), a = need(actorOf(req, b), 'sys/canvas'), w = access(a, m[1]);
    needFolder(a, w, folders(w.id), b.folder || 'root', 'create an entry in it');
    send(res, 201, publicMeta(createEntry(w, a, b)));
  });
  eRoute('GET', '', (req, res, { a, e }) => {
    need(a, 'sync/read');
    const q = query(req), n = q.has('version') ? parseInt(q.get('version'), 10) : e.meta.head;
    send(res, 200, { meta: publicMeta(e), version: n, body: bodyAt(e, n) });
  });
  eRoute('GET', '\\/raw', (req, res, { a, e }) => {
    need(a, 'sync/read');
    const q = query(req), n = q.has('version') ? parseInt(q.get('version'), 10) : e.meta.head, body = bodyAt(e, n);
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(e.meta.name + '.' + e.meta.ext)}`);
    send(res, 200, TYPES[e.meta.type].binary ? Buffer.from(body, 'base64') : Buffer.from(body, 'utf8'), mimeOf(e.meta.type, e.meta.ext));
  });
  eRoute('POST', '', (req, res, { a, w, e, b }) => { // rename / move
    need(a, 'sys/canvas');
    if (b.name != null) { const n = String(b.name).trim(); if (!NAME_RE.test(n)) throw bad('bad entry name'); e.meta.name = n; e.meta.updated = now(); writeMeta(e.dir, e.meta); }
    if (b.folder != null && b.folder !== e.fid) {
      const f = folderOf(w.id, b.folder), to = entryDir(w.id, f.id, e.meta.id);
      needFolder(a, w, folders(w.id), f.id, 'move an entry into it');
      fs.renameSync(e.dir, to); where.set(e.meta.id, { ws: w.id, fid: f.id });
    }
    send(res, 200, publicMeta(entryOf(e.meta.id)));
  });
  eRoute('DELETE', '', (req, res, { a, e }) => {
    need(a, 'sys/destructive');
    fs.rmSync(e.dir, { recursive: true, force: true }); where.delete(e.meta.id); queues.delete(e.meta.id);
    revokeScope(e.meta.id);
    send(res, 200, { ok: true });
  });
  eRoute('GET', '\\/versions', (req, res, { a, e }) => {
    need(a, 'sync/read');
    const out = [{ n: 0, at: e.meta.created, by: e.meta.by, message: 'created' }];
    for (let n = 1; n <= e.meta.latest; n++) {
      const d = D.fromSBML(fs.readFileSync(verFile(e, n, 'sbml'), 'utf8'));
      out.push({ n, at: d.at, by: d.by, message: d.message, stats: d.hunks ? D.stats(d.hunks) : { replaced: true } });
    }
    send(res, 200, { head: e.meta.head, latest: e.meta.latest, stamp: e.meta.stamp, versions: out });
  });
  /** .sbml diff between two versions (default: previous -> head) — how changes are shared */
  eRoute('GET', '\\/diff', (req, res, { a, e }) => {
    need(a, 'sync/read');
    const q = query(req), to = q.has('to') ? parseInt(q.get('to'), 10) : e.meta.head, from = q.has('from') ? parseInt(q.get('from'), 10) : Math.max(0, to - 1);
    const A = bodyAt(e, from), B = bodyAt(e, to);
    const doc = D.toSBML(Object.assign({ entry: e.meta.id, from, to, at: now(), by: who(a) }, TYPES[e.meta.type].binary ? { replace: B } : { hunks: D.diffText(A, B) }));
    res.setHeader('Content-Disposition', `attachment; filename="${e.meta.id}_v${from}-v${to}.sbml"`);
    send(res, 200, doc, 'application/xml; charset=utf-8');
  });
  eRoute('POST', '\\/approval', (req, res, { a, e, b }) => {
    need(a, 'sync/write');
    const ap = issueApproval(e, b.stamp, a);
    send(res, 200, { approval: ap.id, expiresAt: ap.at + APPROVAL_MS, queue: openSyncCurrent(e.meta.id).length, stamp: e.meta.stamp });
  });
  eRoute('POST', '\\/commit', (req, res, { a, e, b }) => {
    const r = withApproval(e, a, b.approval, () => { need(a, 'sync/write'); return commitEntry(e, a, b); });
    send(res, 200, Object.assign({ meta: publicMeta(e) }, r));
  });
  /** canvas entries: open the committed state as a pad canvas (w_<entry>), and commit the pad's state back */
  eRoute('POST', '\\/pad', (req, res, { a, e, b }) => {
    need(a, 'sync/write', 'sys/canvas');
    if (e.meta.type !== 'canvas') throw bad('only canvas entries open in the pad');
    send(res, 200, { canvas: padCopy(headBody(e), a, 'w_' + e.meta.id, !!b.fresh) });
  });
  eRoute('POST', '\\/from-pad', (req, res, { a, e, b }) => {
    if (e.meta.type !== 'canvas') throw bad('only canvas entries take a pad state');
    const r = withApproval(e, a, b.approval, () => {
      need(a, 'sync/write');
      const body = X.encode(canvasStateDoc(getCanvas('w_' + e.meta.id)), 'sbml');
      return commitEntry(e, a, { stamp: b.stamp, replace: body, message: b.message || 'from the pad' });
    });
    send(res, 200, Object.assign({ meta: publicMeta(e) }, r));
  });

  wsRoute('GET', '\\/snippets', (req, res, m) => {
    const a = need(actorOf(req, null), 'sync/read'), w = access(a, m[1]), st = storeOf(a, query(req).get('store')), d = storeDir(w, st);
    send(res, 200, fs.existsSync(d) ? fs.readdirSync(d).filter(n => n.endsWith('.sbml')).map(n => snippetInfo(path.join(d, n), n.slice(0, -5), st)) : []);
  });
  wsRoute('GET', '\\/snippets\\/([^/]+)', (req, res, m) => {
    const a = need(actorOf(req, null), 'sync/read'), w = access(a, m[1]), st = storeOf(a, query(req).get('store')), name = decodeURIComponent(m[2]);
    const f = path.join(storeDir(w, st), name + '.sbml');
    if (!SNIP.test(name) || !fs.existsSync(f)) throw bad('no such snippet', 'not-found');
    send(res, 200, fs.readFileSync(f, 'utf8'), 'application/xml; charset=utf-8');
  });
  /** body { name, store?, comment?, text } (text snippet) | { name, store?, fromCanvas, seg } (a pad segment) | { name, store?, sbml } */
  wsRoute('POST', '\\/snippets', async (req, res, m) => {
    const b = await readJSONBody(req), a = need(actorOf(req, b), 'sync/write'), w = access(a, m[1]), st = storeOf(a, b.store), name = String(b.name || '').trim();
    if (!SNIP.test(name)) throw bad('bad snippet name');
    let doc;
    if (typeof b.text === 'string') doc = sbmlDoc('snippet', `  <snippet${attrs({ name, type: 'text', comment: b.comment, by: who(a) })}/>\n  <text>${esc(b.text)}</text>`);
    else if (b.fromCanvas && b.seg) {
      const sd = segmentDoc(getCanvas(String(b.fromCanvas)), String(b.seg));
      doc = X.encode({ format: 'skbd', version: 1, kind: 'snippet', app: 'sboard', exportedAt: new Date().toISOString(), snippet: { name, store: st, comment: b.comment, by: who(a) }, raster: sd.raster }, 'sbml');
    } else if (typeof b.sbml === 'string') { if (X.decode(b.sbml).kind !== 'snippet') throw bad('not a snippet document'); doc = b.sbml; }
    else throw bad('give text, fromCanvas + seg, or sbml');
    fs.mkdirSync(storeDir(w, st), { recursive: true });
    writeAtomic(path.join(storeDir(w, st), name + '.sbml'), doc);
    send(res, 201, snippetInfo(path.join(storeDir(w, st), name + '.sbml'), name, st));
  });
  wsRoute('DELETE', '\\/snippets\\/([^/]+)', (req, res, m) => {
    const a = need(actorOf(req, null), 'sync/write'), w = access(a, m[1]), st = storeOf(a, query(req).get('store')), name = decodeURIComponent(m[2]);
    if (!SNIP.test(name)) throw bad('bad snippet name');
    unlinkQuiet(path.join(storeDir(w, st), name + '.sbml'));
    send(res, 200, { ok: true });
  });
  /** instance store: small JSON documents per instance (clipboards, OCR weights, templates, desktop settings) */
  wsRoute('GET', '\\/me\\/([a-z][a-z0-9-]{0,30})', (req, res, m) => {
    const a = actorOf(req, null), w = access(a, m[1]);
    send(res, 200, { key: m[2], value: readJSON(dataFile(w, a, m[2]), null) });
  });
  wsRoute('POST', '\\/me\\/([a-z][a-z0-9-]{0,30})', async (req, res, m) => {
    const raw = await readJSONBody(req), a = actorOf(req, raw), w = access(a, m[1]);
    const s = JSON.stringify(raw.value === undefined ? null : raw.value);
    if (s.length > 4 * 1024 * 1024) throw bad('instance data over 4 MiB');
    fs.mkdirSync(path.dirname(dataFile(w, a, m[2])), { recursive: true });
    writeAtomic(dataFile(w, a, m[2]), s);
    send(res, 200, { ok: true, size: s.length });
  });

  /* ---------------- workspace chat ----------------
   * One channel per workspace, open to every member of its instance index. Every time a client enters the channel it
   * gets a fresh random context id; the same user (instance, or "root") never gets the same context id twice within
   * 24 hours: issued ids stay in the oldCtxId buffer (<data>/wspc/chat-ctx.json, user -> [[id, issuedAt]]) for 24 h
   * and new ids are drawn until one is not in it. Messages carry nick, instance and context id; clients show them as
   * [nick-instance:ctx]. A message has text (plain or markdown) and up to 5 embedded files: text, markdown, sbml,
   * skbd or an image. Log: <ws>/chat/log.jsonl (the last CHAT_KEEP lines are kept in memory), files: <ws>/chat/files/.
   * Clients read by long polling (GET .../chat?after=<seq>&wait=1, answered when something arrives or after 25 s).
   */
  const CHAT_KEEP = 500, CTX_TTL = 24 * 3600 * 1000, CHAT_WAIT = 25000, CHAT_IDLE = 60000;
  const CHAT_KINDS = { txt: 'text', text: 'text', md: 'markdown', markdown: 'markdown', sbml: 'sbml', skbd: 'skbd', png: 'image', jpg: 'image', jpeg: 'image', webp: 'image', gif: 'image' };
  const CHAT_MIME = { text: 'text/plain; charset=utf-8', markdown: 'text/plain; charset=utf-8', sbml: 'text/plain; charset=utf-8', skbd: 'text/plain; charset=utf-8',
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' };
  const NICK_RE = /^[^\x00-\x1f\[\]:<>]{1,24}$/u;
  const CTX_FILE = path.join(WS_DIR, 'chat-ctx.json');
  const chats = new Map();
  let oldCtx = null;
  const chatDir = ws => path.join(wsDir(ws), 'chat');
  function chatOf(ws) {
    let c = chats.get(ws);
    if (c) return c;
    c = { seq: 0, msgs: [], waiters: new Set(), ctxs: new Map() };
    const log = path.join(chatDir(ws), 'log.jsonl');
    if (fs.existsSync(log)) {
      const lines = fs.readFileSync(log, 'utf8').split('\n').filter(Boolean);
      for (const l of lines.slice(-CHAT_KEEP)) try { c.msgs.push(JSON.parse(l)); } catch (e) { /* torn last line */ }
      c.seq = c.msgs.length ? c.msgs[c.msgs.length - 1].seq : 0;
    }
    chats.set(ws, c);
    return c;
  }
  /** a context id that this user has not been given in the last 24 hours */
  function issueCtx(user) {
    if (!oldCtx) oldCtx = readJSON(CTX_FILE, {}) || {};
    const t = now();
    for (const u of Object.keys(oldCtx)) { oldCtx[u] = oldCtx[u].filter(x => t - x[1] < CTX_TTL); if (!oldCtx[u].length) delete oldCtx[u]; }
    const used = new Set((oldCtx[user] || []).map(x => x[0]));
    let id;
    do id = crypto.randomBytes(3).toString('hex'); while (used.has(id));
    (oldCtx[user] = oldCtx[user] || []).push([id, t]);
    writeAtomic(CTX_FILE, JSON.stringify(oldCtx));
    return id;
  }
  function chatPost(ws, c, m) {
    m.seq = ++c.seq; m.t = now();
    c.msgs.push(m); if (c.msgs.length > CHAT_KEEP) c.msgs.splice(0, c.msgs.length - CHAT_KEEP);
    fs.mkdirSync(chatDir(ws), { recursive: true });
    fs.appendFileSync(path.join(chatDir(ws), 'log.jsonl'), JSON.stringify(m) + '\n');
    for (const w of c.waiters) w();
    return m;
  }
  const online = c => { const t = now(); return [...c.ctxs.entries()].filter(([, x]) => t - x.seen < CHAT_IDLE).map(([id, x]) => ({ ctx: id, nick: x.nick, inst: x.user })); };
  function chatCtx(a, c, id) {
    const x = c.ctxs.get(String(id || ''));
    if (!x) throw bad('this chat context has ended; enter the channel again', 'gone');
    if (x.user !== who(a)) throw bad('the chat context belongs to another instance', 'forbidden');
    x.seen = now();
    return x;
  }
  wsRoute('POST', '\\/chat\\/join', async (req, res, m) => {
    const b = await readJSONBody(req), a = need(actorOf(req, b), 'sync/read'), w = access(a, m[1]), c = chatOf(w.id);
    const nick = String(b.nick || '').trim();
    if (!NICK_RE.test(nick)) throw bad('a nickname is 1-24 characters, without [ ] : < > or control characters');
    const t = now();
    for (const [id, x] of c.ctxs) if (t - x.seen > 10 * CHAT_IDLE) c.ctxs.delete(id); // contexts abandoned without leaving
    const ctx = issueCtx(who(a));
    c.ctxs.set(ctx, { user: who(a), nick, joined: t, seen: t });
    chatPost(w.id, c, { sys: 'join', nick, inst: who(a), ctx });
    send(res, 201, { ctx, nick, inst: who(a), seq: c.seq });
  });
  wsRoute('POST', '\\/chat\\/leave', async (req, res, m) => {
    const b = await readJSONBody(req), a = actorOf(req, b), w = access(a, m[1]), c = chatOf(w.id);
    const x = c.ctxs.get(String(b.ctx || ''));
    if (x && x.user === who(a)) { c.ctxs.delete(String(b.ctx)); chatPost(w.id, c, { sys: 'leave', nick: x.nick, inst: x.user, ctx: String(b.ctx) }); }
    send(res, 200, { ok: true });
  });
  wsRoute('GET', '\\/chat', async (req, res, m) => {
    const a = need(actorOf(req, null), 'sync/read'), w = access(a, m[1]), c = chatOf(w.id), q = query(req);
    const after = Math.max(0, parseInt(q.get('after'), 10) || 0), ctx = q.get('ctx');
    if (ctx) chatCtx(a, c, ctx);
    const pick = () => ({ seq: c.seq, messages: c.msgs.filter(x => x.seq > after).slice(-(after ? CHAT_KEEP : 100)), online: online(c) });
    if (c.seq > after || q.get('wait') !== '1') return send(res, 200, pick());
    await new Promise(resolve => {
      const done = () => { clearTimeout(timer); c.waiters.delete(done); resolve(); };
      const timer = setTimeout(done, CHAT_WAIT);
      c.waiters.add(done); req.on('close', done);
    });
    if (!res.writableEnded && !res.destroyed) send(res, 200, pick());
  });
  wsRoute('POST', '\\/chat\\/messages', async (req, res, m) => {
    const b = await readJSONBody(req), a = need(actorOf(req, b), 'sync/read'), w = access(a, m[1]), c = chatOf(w.id), x = chatCtx(a, c, b.ctx);
    const text = String(b.text || ''), format = b.format === 'markdown' ? 'markdown' : 'text';
    if (text.length > 20000) throw bad('a message is at most 20000 characters');
    const list = Array.isArray(b.files) ? b.files : [];
    if (list.length > 5) throw bad('at most 5 files per message');
    if (!text.trim() && !list.length) throw bad('empty message');
    const files = [];
    for (const f of list) {
      const name = String(f.name || '').trim(), ext = (/\.([A-Za-z0-9]+)$/.exec(name) || [])[1], kind = ext && CHAT_KINDS[ext.toLowerCase()];
      if (!NAME_RE.test(name) || !kind) throw bad(`cannot embed ${name || 'a file without a name'}: text, markdown, sbml, skbd or an image (png, jpg, webp, gif)`);
      const bytes = kind === 'image' ? Buffer.from(String(f.b64 || ''), 'base64') : Buffer.from(String(f.text || ''), 'utf8');
      if (!bytes.length) throw bad(name + ' is empty');
      if (bytes.length > 4 * 1024 * 1024) throw bad(name + ' is over 4 MiB');
      if (kind === 'skbd') { try { JSON.parse(bytes.toString('utf8')); } catch (e) { throw bad(name + ' is not a JSON (skbd) document'); } }
      if (kind === 'sbml') { try { X.parseXML(bytes.toString('utf8')); } catch (e) { throw bad(name + ' is not an XML (sbml) document: ' + e.message); } }
      const id = rid('f'), e2 = ext.toLowerCase();
      fs.mkdirSync(path.join(chatDir(w.id), 'files'), { recursive: true });
      fs.writeFileSync(path.join(chatDir(w.id), 'files', `${id}.${e2}`), bytes);
      files.push({ id, name, kind, ext: e2, size: bytes.length });
    }
    send(res, 201, chatPost(w.id, c, { nick: x.nick, inst: x.user, ctx: String(b.ctx), format, text, files }));
  });
  wsRoute('GET', '\\/chat\\/files\\/([a-z0-9]{1,40})\\.([a-z0-9]{1,8})', (req, res, m) => {
    const a = need(actorOf(req, null), 'sync/read'), w = access(a, m[1]), f = path.join(chatDir(w.id), 'files', `${m[2]}.${m[3]}`);
    if (!CHAT_KINDS[m[3]] || !fs.existsSync(f)) throw bad('no such chat file', 'not-found');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    send(res, 200, fs.readFileSync(f), CHAT_MIME[m[3]] || CHAT_MIME[CHAT_KINDS[m[3]]]);
  });

  /* ---------------- pages and static files ---------------- */
  const WEB = path.join(ROOT, 'wspc', 'web');
  const page = (req, res, code) => {
    if (code && !instances[code]) return html(res, 404, instancePage(`instance ${code} does not exist or has ended.`));
    if (!mayEnter(req, code)) return html(res, 401, loginPage(code));
    send(res, 200, fs.readFileSync(path.join(WEB, 'index.html'), 'utf8'), 'text/html; charset=utf-8');
  };
  route('GET', /^\/wspc\/?$/, (req, res) => page(req, res, null));
  route('GET', /^\/([a-z]+\d{4})\/wspc\/?$/, (req, res, m) => page(req, res, m[1]));
  const STATIC = { js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8' };
  route('GET', /^\/wspc\/web\/([a-z-]+)\.(js|css)$/, (req, res, m) => {
    const f = path.join(WEB, `${m[1]}.${m[2]}`);
    if (!fs.existsSync(f)) return send(res, 404, 'not found');
    send(res, 200, fs.readFileSync(f, 'utf8'), STATIC[m[2]]);
  });
  route('GET', /^\/wspc\/calc\.js$/, (req, res) => send(res, 200, fs.readFileSync(path.join(ROOT, 'client', 'calc.js'), 'utf8'), STATIC.js));

  return {
    /** is k a scope unit (entry, folder, workspace)? */
    unitExists: k => !!locate(k) || !!folderHome(k) || listWs().indexOf(k) >= 0,
    /** role tags for the scope units: [{ id, kind, label }] */
    units: () => {
      if (!where) scanEntries();
      const out = [];
      for (const ws of listWs()) {
        const w = readJSON(path.join(wsDir(ws), 'workspace.json'), {}), list = folders(ws);
        out.push({ id: ws, kind: 'workspace', label: w.name });
        for (const f of list) if (f.id !== 'root') out.push({ id: f.id, kind: 'folder', label: `${w.name}/${chainOf(list, f.id).reverse().map(x => list.find(y => y.id === x).name).join('/')}` });
      }
      for (const [eid, loc] of where) out.push({ id: eid, kind: 'entry', label: '' });
      return out;
    },
    within,
  };
};
