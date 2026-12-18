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
 * Names: workspaces, folders and entries are the units that correspond to canvases; besides their ids they have a
 * notation with its own kind prefix: ws:<name>, fd:<name>++<workspace> (+<parent path> when the name repeats) and
 * en:<name.ext>++<workspace>+<folder>+<sub folder>... (folders below the root, joined by '+'). resolveName() maps a
 * notation (or an id) to the unit; role tags (canvas:<notation>) and the API accept it.
 *
 * Permission modes: an entry (or a folder, for everything below it) has one of four modes; "inherit" (the default)
 * takes the nearest folder's, and the root folder is "session".
 *   session        the skbd-session scope and capabilities, as above
 *   wspc-public    opens the chosen permissions (grants) to every instance in the workspace's index
 *   wspc-alwlist   opens the chosen permissions only to the listed instances (allowlist; the creator counts as listed)
 *   wspc-blklist   takes every permission away from the listed instances (blocklist); the others get what the
 *                  enclosing mode gives
 * Grants are capability names: sync/read (read), sync/write (commit), sys/canvas (create inside a folder, rename,
 * move), sys/destructive (delete); default read + write. They add to what the session scope already allows.
 * The workspace owner (the instance that created it) holds every permission everywhere in its workspace and may delete
 * the workspace (DELETE /wspc/api/ws/<ws>); the root instance holds owner rights in every workspace.
 * The creator, the workspace owner, the root (and an instance with sys/destructive covering the unit) set the mode.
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
const CC = require('../shared/ccws.js');
const DK = require('../shared/desktop.js');
const OD = require('../shared/odcs.js');

module.exports = function mountWspc(ctx) {
  const { route, send, html, readJSONBody, readJSON, writeAtomic, unlinkQuiet, SBError, actorOf, need, inScope, sessionOn,
    grantScope, revokeScope, isDirectParent, instances, DATA, ROOT, query, instancePage, exchange: X, diff: D,
    canvasStateDoc, padCopy, getCanvas, segmentDoc, APPROVAL_MS } = ctx;

  const WS_DIR = path.join(DATA, 'wspc');
  fs.mkdirSync(WS_DIR, { recursive: true });
  const ID = /^[A-Za-z0-9_-]{1,40}$/;
  const NAME_RE = /^[^\\/\x00-\x1f]{1,120}$/;
  const EXT_RE = /^[a-z0-9_+\-~!#$%&'()=@^\[\]{};,]{1,16}$/; // "any extension in the ASCII range" that is safe in a file name
  const PERMS = ['inherit', 'session', 'wspc-public', 'wspc-alwlist', 'wspc-blklist'];
  const INST_RE = /^[a-z]+\d{4}$/;
  const GRANTABLE = ['sync/read', 'sync/write', 'sys/canvas', 'sys/destructive']; // what a public / allowlist mode can open
  const DEF_GRANT = ['sync/read', 'sync/write'];
  const ALL_CAPS = ['sync/read', 'sync/write', 'sys/segment', 'sys/canvas', 'sys/destructive'];
  const grantList = v => (Array.isArray(v) ? v : String(v || '').split(/[\s,]+/)).filter(c => GRANTABLE.indexOf(c) >= 0);
  const permList = v => (Array.isArray(v) ? v : String(v || '').split(/[\s,]+/)).map(x => String(x).trim()).filter(x => INST_RE.test(x));
  const SNIP = /^[\p{L}\p{N} _.-]{1,60}$/u;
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
    cloudobj: { label: 'cloud object (download only)', meta: 'skbd', exts: null, def: 'bin', binary: true, cloud: true },
  };
  /* Every type but cloudobj has no size limit (uploads stream to disk: POST …/upload; the JSON routes are bounded by the
   * request size only). Cloud objects: files kept as they are — anything without an entry type, or a large file of a
   * supported type when the uploader picks it. Uploaded raw (POST …/upload?as=cloud or …/cloud, streamed to disk),
   * never opened, read, versioned or committed inside the workspace — only downloaded (GET …/entries/<eid>/raw, as an
   * attachment). Renaming, moving, deleting and permission modes work as for any entry.
   * Sizes: cloudMin (where the choice between a regular entry and a cloud object starts for supported formats) and
   * cloudMax (the largest cloud object; beyond it only regular entries, with sys/destructive) — see uploadPlan(). Only
   * the root instance sets them (POST /wspc/api/settings, stored in <data>/wspc/settings.json); SB_CLOUD_MIN /
   * SB_CLOUD_MAX give the defaults (8 MiB / 4 GiB). */
  const SETTINGS_FILE = path.join(WS_DIR, 'settings.json');
  const CLOUD_LIMIT = 1024 ** 4; // 1 TiB: the largest cloudMax accepted
  const cloudDefaults = () => { const min = Math.max(1, parseInt(process.env.SB_CLOUD_MIN, 10) || 8 * 1024 * 1024); return { cloudMin: min, cloudMax: Math.max(min, parseInt(process.env.SB_CLOUD_MAX, 10) || 4 * 1024 ** 3) }; };
  const wsSettings = () => Object.assign(cloudDefaults(), readJSON(SETTINGS_FILE, {}) || {});
  const metaFormat = (type, ext) => TYPES[type].meta || (ext === 'sbml' ? 'sbml' : 'skbd');
  const mimeOf = (type, ext) => type === 'cloudobj' ? 'application/octet-stream' : type === 'pdf' ? 'application/pdf' : type === 'image' ? IMAGE_MIME[ext]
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
    const size = { w: Math.max(64, Math.min(1e7, w | 0 || 1600)), h: Math.max(64, Math.min(1e7, h | 0 || 1000)) }; // no upper limit beyond whole-number range
    return X.encode({ format: 'skbd', version: 1, kind: 'canvas', app: 'sboard', exportedAt: new Date().toISOString(),
      canvas: { id, width: size.w, height: size.h, compressCount: 0, version: 0, cursor: 0, base: { size, order: [], segs: {} }, backup: [], history: [] },
      sources: {} }, 'sbml');
  }
  /** Throws when a body does not fit its entry type. */
  function validate(type, ext, body) {
    if (typeof body !== 'string') throw bad('body must be a string');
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
      else if (type === 'data') { if (isChatDoc(body)) chatParse(body); else if (CC.isObjectDoc(body)) CC.decode(body); else if (CC.isBoardDoc(body)) CC.decodeBoard(body); else if (CC.isVaultDoc(body)) CC.decodeVault(body); else if (DK.isDesktopDoc(body)) DK.decode(body); else if (OD.isCompanionDoc(body)) OD.decode(body); else if (OD.isChatDoc(body)) OD.decodeChat(body); else X.decode(body); }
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
  const isMember = (w, a) => !a.inst || a.inst === w.owner || !!w.index.members[a.inst];
  /** the workspace, for a member; its owner — and the root, in every workspace — holds every permission everywhere in it
   *  (marked a.wsOwner) */
  function access(a, ws) {
    const w = loadWs(ws);
    if (!isMember(w, a)) throw bad(`instance ${a.inst} is not in the instance index of workspace ${ws}`, 'forbidden');
    if (!a.inst || a.inst === w.owner) { a.wsOwner = true; a.caps = ALL_CAPS.slice(); a.scope = ['*']; }
    return w;
  }
  const accessNeed = (a, ws, ...caps) => { const w = access(a, ws); need(a, ...caps); return w; };

  const folders = ws => { const d = path.join(wsDir(ws), 'folders'); return fs.existsSync(d) ? fs.readdirSync(d).map(f => readJSON(path.join(d, f, 'folder.json'), null)).filter(Boolean) : []; };
  function folderOf(ws, fid) { const f = ID.test(fid || '') && readJSON(path.join(folderDir(ws, fid), 'folder.json'), null); if (!f) throw bad('no such folder: ' + fid, 'not-found'); return f; }
  function makeFolder(ws, name, parent, id, extra) {
    const f = Object.assign({ id: id || rid('f'), name, parent: parent || null, created: now() }, extra || {});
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
  /* ---------- permission modes ----------
   * Each entry (and each folder, for what is below it) has a mode; "inherit" takes the nearest folder's, the root folder
   * is session. Public and allowlist modes open a chosen set of permissions (grants, capability names):
   *   sync/read = read · sync/write = commit · sys/canvas = create inside (folders), rename and move · sys/destructive = delete
   * on top of what the session scope already gives. A blocklist takes every permission away from the listed instances;
   * everyone else gets what the enclosing mode gives. The workspace owner holds every permission everywhere in it. */
  /** the explicit modes that bear on a unit, nearest first, down to the first session mode */
  function permChain(list, fid, meta) {
    const out = [], grants = v => v == null || v === '' ? DEF_GRANT.slice() : v === 'none' ? [] : grantList(v);
    if (meta && meta.perm && meta.perm !== 'inherit') out.push({ mode: meta.perm, list: permList(meta.plist), caps: grants(meta.pcaps), owner: meta.by, from: meta.id });
    for (let f = list.find(x => x.id === fid), n = 0; f && n < 1000 && !(out.length && out[out.length - 1].mode === 'session'); f = f.parent ? list.find(x => x.id === f.parent) : null, n++)
      if (f.perm && f.perm !== 'inherit') out.push({ mode: f.perm, list: permList(f.plist), caps: grants(f.pcaps), owner: f.by, from: f.id });
    return out;
  }
  /** the mode that applies first (for display): { mode, list, caps, from } */
  const effPerm = (list, fid, meta) => permChain(list, fid, meta)[0] || { mode: 'session', list: [], caps: [], from: null };
  /** may the actor use capability cap on this entry (meta) or, with meta = null, this folder? */
  function mayDo(a, w, list, fid, meta, cap) {
    if (!a.inst || a.wsOwner) return true; // the root, and the workspace owner inside its workspace
    const sessionOK = unitIn(a.scope, w.id, list, fid, meta ? meta.id : null) && a.caps.indexOf(cap) >= 0;
    for (const p of permChain(list, fid, meta)) {
      if (p.mode === 'wspc-blklist') { if (p.list.indexOf(a.inst) >= 0) return false; continue; } // unlisted: the enclosing mode decides
      if (p.mode === 'session') return sessionOK;
      if (p.mode === 'wspc-public') return sessionOK || p.caps.indexOf(cap) >= 0;
      if (p.mode === 'wspc-alwlist') return sessionOK || ((p.list.indexOf(a.inst) >= 0 || p.owner === a.inst) && p.caps.indexOf(cap) >= 0);
    }
    return sessionOK;
  }
  /** read (write = commit) access to an entry, or (meta = null) a folder */
  const canUse = (a, w, list, fid, meta, write) => mayDo(a, w, list, fid, meta, write ? 'sync/write' : 'sync/read');
  /** what the actor may do there: the capability names it holds for the unit */
  const canList = (a, w, list, fid, meta) => GRANTABLE.filter(c => mayDo(a, w, list, fid, meta, c));
  /** a mode other than session lets the actor read */
  const openTo = (a, w, list, fid, meta) => effPerm(list, fid, meta).mode !== 'session' && canUse(a, w, list, fid, meta, false);
  function mayFolder(a, w, list, fid, cap, what) {
    if (!mayDo(a, w, list, fid, null, cap)) throw bad(`folder ${fid === 'root' ? w.name + ' (root)' : fid} is outside the scope of instance ${a.inst} (and its permission mode does not grant ${cap}): cannot ${what}`, 'forbidden');
  }
  function mayEntry(a, w, list, e, cap, what) {
    if (!mayDo(a, w, list, e.fid, e.meta, cap)) throw bad(`entry ${e.meta.id} is outside the scope of instance ${a.inst} (and its permission mode does not grant ${cap}): cannot ${what}`, 'forbidden');
  }
  /** who sets a unit's mode: the root, the workspace owner, its creator, or sys/destructive covering it */
  function mayGovern(a, w, list, fid, by, eid) {
    if (!a.inst || a.wsOwner || a.inst === by) return;
    if (a.caps.indexOf('sys/destructive') >= 0 && unitIn(a.scope, w.id, list, fid, eid)) return;
    throw bad('only the creator, the workspace owner, the root (or sys/destructive covering it) sets the permission mode', 'forbidden');
  }
  const permOut = (list, fid, meta) => {
    const p = effPerm(list, fid, meta), own = meta || list.find(f => f.id === fid) || {};
    return { perm: own.perm || 'inherit', effective: p.mode, list: p.list, caps: p.mode === 'session' || p.mode === 'wspc-blklist' ? [] : p.caps, from: p.from };
  };
  /** store a mode on a unit object (entry meta or folder): perm, plist, pcaps ("none" = no grants) */
  function putPerm(o, perm, list, caps) {
    if (PERMS.indexOf(perm) < 0) throw bad('perm must be ' + PERMS.join(' / '));
    o.perm = perm; o.plist = permList(list).join(',');
    const g = caps == null ? DEF_GRANT : grantList(caps);
    o.pcaps = g.length ? g.join(',') : 'none';
  }

  /* ---------- name notation: ws:<name>, fd:<name>++<ws>[+<parent path>], en:<name.ext>++<ws>[+<folder path>] ---------- */
  const pathNames = (list, fid) => chainOf(list, fid).reverse().map(id => list.find(f => f.id === id).name);
  const wsName = ws => (readJSON(path.join(wsDir(ws), 'workspace.json'), {}) || {}).name || ws;
  function folderNotation(wname, list, f) {
    if (f.id === 'root') return 'ws:' + wname;
    const short = `fd:${f.name}++${wname}`, parents = pathNames(list, f.parent || 'root');
    return list.filter(x => x.id !== 'root' && x.name === f.name).length > 1 ? short + (parents.length ? '+' + parents.join('+') : '+') : short;
  }
  const entryNotation = (wname, list, fid, m) => { const p = pathNames(list, fid); return `en:${m.name}.${m.ext}++${wname}${p.length ? '+' + p.join('+') : ''}`; };
  /** every accepted spelling -> [{ id, kind, ws }] (ambiguous spellings keep all their units) */
  function nameIndex() {
    if (!where) scanEntries();
    const idx = new Map(), add = (k, u) => { if (!idx.has(k)) idx.set(k, []); if (!idx.get(k).some(x => x.id === u.id)) idx.get(k).push(u); };
    for (const ws of listWs()) {
      const wname = wsName(ws), list = folders(ws);
      add('ws:' + wname, { id: ws, kind: 'workspace', ws });
      for (const f of list) if (f.id !== 'root') {
        const parents = pathNames(list, f.parent || 'root'), u = { id: f.id, kind: 'folder', ws };
        add(`fd:${f.name}++${wname}`, u); add(`fd:${f.name}++${wname}` + (parents.length ? '+' + parents.join('+') : '+'), u);
      }
      for (const f of list) {
        const d = path.join(folderDir(ws, f.id), 'entries');
        if (fs.existsSync(d)) for (const eid of fs.readdirSync(d)) {
          let m; try { m = readMeta(path.join(d, eid)); } catch (e) { continue; }
          const p = pathNames(list, f.id), tail = `++${wname}${p.length ? '+' + p.join('+') : ''}`, u = { id: eid, kind: 'entry', ws, folder: f.id };
          add(`en:${m.name}.${m.ext}${tail}`, u); add(`en:${m.name}${tail}`, u);
        }
      }
    }
    return idx;
  }
  /** a notation or an id -> { id, kind, ws } ; throws when unknown or ambiguous */
  function resolveName(s) {
    s = String(s || '').trim();
    if (/^ob:/.test(s)) { if (!ccwsApi) throw bad('no ccws object is named ' + s, 'not-found'); return ccwsApi.resolve(s); } // ccws objects (ob:<id>)
    if (!/^(ws|fd|en):/.test(s)) {
      if (locate(s)) return { id: s, kind: 'entry', ws: locate(s).ws, folder: locate(s).fid };
      const f = folderHome(s); if (f) return { id: s, kind: 'folder', ws: f.ws };
      if (listWs().indexOf(s) >= 0) return { id: s, kind: 'workspace', ws: s };
      throw bad('no such unit: ' + s, 'not-found');
    }
    const hit = nameIndex().get(s) || [];
    if (!hit.length) throw bad('no unit is named ' + s, 'not-found');
    if (hit.length > 1) throw bad(`${s} is ambiguous (${hit.map(u => u.id).join(', ')}); add the folder path, or use the id`, 'conflict');
    return hit[0];
  }
  const contentFile = e => path.join(e.dir, 'content.' + e.meta.ext);
  const writeContent = (e, body) => fs.writeFileSync(contentFile(e), TYPES[e.meta.type].binary ? Buffer.from(body, 'base64') : body);
  const verFile = (e, n, x) => path.join(e.dir, 'versions', `${n}.${x}`);
  const bodySize = (e, body) => TYPES[e.meta.type].binary ? Buffer.from(body, 'base64').length : Buffer.byteLength(body);

  /* ---------------- final apply (commit step 5) ----------------
   * A commit is recorded at once (step 4: its version file and the meta — head, stamp — so freshness checks, history
   * and reads see it), and its new body is held here (staged). content.<ext> is written once the entry has had no new
   * commit request (approval or commit) for APPLY_MS (2 s), so a burst of commits (a busy chat channel, quick saves)
   * writes the file once. meta.applied = the version content.<ext> holds while a body is staged; a server stopped
   * before the write is repaired from the version log on the next read. SB_APPLY_MS overrides the delay (0 = at once).
   */
  const APPLY_MS = process.env.SB_APPLY_MS != null ? Math.max(0, +process.env.SB_APPLY_MS) : 2000;
  const staged = new Map(); // eid -> { body, timer }
  function headBody(e) {
    const p = staged.get(e.meta.id);
    if (p) return p.body;
    if (e.meta.applied != null && e.meta.applied !== e.meta.head) { // stopped before the final apply: rebuild it
      const body = replay(e, e.meta.head);
      writeContent(e, body); delete e.meta.applied; writeMeta(e.dir, e.meta);
      return body;
    }
    return TYPES[e.meta.type].binary ? fs.readFileSync(contentFile(e)).toString('base64') : fs.readFileSync(contentFile(e), 'utf8');
  }
  /** step 4 for the body: hold it (the meta written by the caller records the version); call before changing meta.head */
  function stageBody(e, body) {
    const id = e.meta.id;
    if (!staged.has(id)) e.meta.applied = e.meta.head; // what content.<ext> holds until the final apply
    const p = staged.get(id) || { body: null, timer: null };
    p.body = body; staged.set(id, p);
    e.meta.size = bodySize(e, body);
  }
  function armEntry(id) {
    const p = staged.get(id); if (!p) return;
    clearTimeout(p.timer);
    if (!APPLY_MS) return settleEntry(id);
    p.timer = setTimeout(() => { try { settleEntry(id); } catch (err) { console.error(`[wspc ${id}] final apply failed: ${err.message}`); } }, APPLY_MS);
  }
  /** a new commit request restarts the entry's quiet period */
  const touchEntry = id => { if (staged.has(id) && APPLY_MS) armEntry(id); };
  /** step 5 now: write the staged body to content.<ext>; returns the fresh entry (or null when nothing was staged) */
  function settleEntry(id) {
    const p = staged.get(id); if (!p) return null;
    clearTimeout(p.timer); staged.delete(id);
    let e; try { e = entryOf(id); } catch (err) { return null; } // deleted meanwhile
    writeContent(e, p.body);
    delete e.meta.applied; e.meta.size = fs.statSync(contentFile(e)).size;
    writeMeta(e.dir, e.meta);
    return e;
  }
  const dropEntry = id => { const p = staged.get(id); if (p) { clearTimeout(p.timer); staged.delete(id); } };

  /** The body at commit version n: the nearest snapshot below it plus the diffs after it. */
  function bodyAt(e, n) {
    if (!Number.isInteger(n) || n < 0 || n > e.meta.latest) throw bad(`version must be 0-${e.meta.latest}`);
    if (n === e.meta.head) return headBody(e);
    return replay(e, n);
  }
  function replay(e, n) {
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
    if (T.cloud) throw bad('cloud objects are uploaded as raw bytes: POST /wspc/api/ws/<ws>/cloud?folder=&name=&ext=');
    const f = folderOf(w.id, b.folder || 'root');
    const name = String(b.name || '').trim();
    if (!NAME_RE.test(name)) throw bad('bad entry name');
    let ext = String(b.ext || T.def).toLowerCase().replace(/^\./, '');
    if (!EXT_RE.test(ext) || (T.exts && T.exts.indexOf(ext) < 0)) throw bad(`${T.label} extension must be ${T.exts ? T.exts.join(' / ') : 'ASCII letters, digits or _ + - ~ ! # $ % & \' ( ) = @ ^ [ ] { } ; , (1-16)'}`);
    const eid = rid('e');
    let body = generatedBody(b.type, b);
    if (body == null) {
      if (b.type === 'canvas' && b.body == null) body = b.fromCanvas ? X.encode(canvasStateDoc(getCanvas(String(b.fromCanvas))), 'sbml') : blankCanvasBody(eid, b.width, b.height);
      else body = T.binary ? String(b.b64 || '') : String(b.body == null ? '' : b.body);
    }
    validate(b.type, ext, body);
    const dir = entryDir(w.id, f.id, eid);
    fs.mkdirSync(path.join(dir, 'versions'), { recursive: true });
    const meta = { id: eid, name, type: b.type, ext, created: now(), updated: now(), by: who(a), stamp: 0, latest: 0, head: 0, size: 0, perm: 'inherit' };
    if (b.perm != null) putPerm(meta, b.perm, b.list, b.caps);
    if (b.chat) meta.chat = 'channel';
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
      stageBody(e, body);
      Object.assign(m, { head: n, stamp: m.stamp + 1, updated: now() });
      writeMeta(e.dir, m); armEntry(m.id);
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
    stageBody(e, next); // step 4: recorded (version file + meta); content.<ext> follows in step 5
    Object.assign(m, { head: n, latest: n, stamp: m.stamp + 1, updated: now() });
    writeMeta(e.dir, m); armEntry(m.id);
    return { version: n, stats: rec.hunks ? D.stats(rec.hunks) : { replaced: true } };
  }

  /* ---------------- snippets and instance data ---------------- */
  const storeDir = (w, st) => st === 'public' ? path.join(wsDir(w.id), 'snippets') : path.join(wsDir(w.id), 'instances', st, 'snippets');
  function storeOf(a, st) {
    st = st || 'public';
    if (st === 'public' || st === who(a) || !a.inst || a.wsOwner) return st;
    throw bad('an instance store belongs to its instance', 'forbidden');
  }
  function snippetInfo(file, name, st) {
    const r = X.parseXML(fs.readFileSync(file, 'utf8')), s = r.children.find(c => c.name === 'snippet') || { attrs: {} };
    const t = r.children.find(c => c.name === 'text');
    return { name, store: st, type: t ? 'text' : 'raster', comment: s.attrs.comment || '', text: t ? t.text : undefined, size: fs.statSync(file).size };
  }
  const dataFile = (w, a, key) => path.join(wsDir(w.id), 'instances', who(a), 'data', key + '.json');

  function removeEntry(e) {
    fs.rmSync(e.dir, { recursive: true, force: true }); where.delete(e.meta.id); queues.delete(e.meta.id);
    revokeScope(e.meta.id);
  }
  function setEntryPerm(e, perm, list, flist, caps) {
    putPerm(e.meta, perm, list, caps); e.meta.updated = now();
    writeMeta(e.dir, e.meta);
    return permOut(flist || folders(e.ws), e.fid, e.meta);
  }
  /** the notation of a unit id */
  function notationOf(id) {
    const e = locate(id);
    if (e) { const list = folders(e.ws); return entryNotation(wsName(e.ws), list, e.fid, readMeta(entryDir(e.ws, e.fid, id))); }
    const f = folderHome(id);
    if (f) return folderNotation(wsName(f.ws), f.list, f.list.find(x => x.id === id));
    return listWs().indexOf(id) >= 0 ? 'ws:' + wsName(id) : null;
  }

  /* ---------------- routes ---------------- */
  const wsRoute = (method, sub, fn) => route(method, new RegExp('^\\/wspc\\/api\\/ws\\/([A-Za-z0-9_-]{1,40})' + sub + '$'), fn);
  /** entry routes; mode = 'read' | 'write' (the permission mode decides) | 'struct' (session scope) | 'commit' (checked after the approval) | 'govern' */
  const eRoute = (method, sub, fn, mode) => wsRoute(method, '\\/entries\\/([A-Za-z0-9_-]{1,40})' + sub, async (req, res, m) => {
    const b = method === 'GET' || method === 'DELETE' ? {} : await readJSONBody(req);
    const a = actorOf(req, b), w = access(a, m[1]), e = entryOf(m[2]), list = folders(w.id);
    if (e.ws !== w.id) throw bad('no such entry in this workspace', 'not-found');
    if (TYPES[e.meta.type].cloud && !(sub === '\\/raw' || sub === '\\/perm' || (sub === '' && method !== 'GET')))
      throw bad(`${e.meta.name}.${e.meta.ext} is a cloud object: it cannot be opened, read or committed inside the workspace — download it (GET …/entries/${e.meta.id}/raw)`, 'cloud');
    mode = mode || 'read'; // 'struct' routes check their own capability with mayEntry
    if ((mode === 'read' || mode === 'write') && !canUse(a, w, list, e.fid, e.meta, mode === 'write')) throw bad(`entry ${e.meta.id} is not open to instance ${a.inst} (${effPerm(list, e.fid, e.meta).mode})`, 'forbidden');
    if (e.meta.ccws && (/approval|commit|pad/.test(sub) || (sub === '' && method === 'POST' && b.folder != null && b.folder !== e.fid)))
      throw bad(`${e.meta.name} is a ccws ${e.meta.ccws === 'object' ? 'object' : e.meta.ccws === 'vault' ? 'vault' : 'board'}: ccws-web saves it (atomic saves, no history) and it stays in the ccws folder`, 'forbidden');
    if (e.meta.odcs && (/approval|commit|pad/.test(sub) || (sub === '' && method === 'POST' && b.folder != null && b.folder !== e.fid)))
      throw bad(`${e.meta.name} belongs to odcs-web (the desktop companion): it saves it (atomic saves, no history) and it stays in the odcs folder`, 'forbidden');
    if (e.meta.odcs && a.inst && !a.wsOwner && a.inst !== e.meta.odcsBy) throw bad(`${e.meta.name} is the companion of instance ${e.meta.odcsBy}: only it (and the workspace owner) can open it`, 'forbidden');
    if (e.meta.desktop === 'layout' && (/approval|commit|pad/.test(sub) || (sub === '' && method === 'POST' && b.folder != null && b.folder !== e.fid)))
      throw bad(`${e.meta.name} is a desktop layout of the modern dashboard: the hub saves it (POST …/desktops/${e.meta.id}; atomic saves, no history) and it stays in the desktop folder`, 'forbidden');
    if (e.meta.chat === 'channel' && e.meta.pw === '1' && a.inst && !a.wsOwner && a.inst !== e.meta.by && mode !== 'struct' && mode !== 'govern') throw bad('a password-protected channel is read and written through the chat (join with the password)', 'forbidden');
    const mayCommit = () => { if (!canUse(a, w, folders(w.id), e.fid, e.meta, true)) throw bad(`entry ${e.meta.id} is not open to instance ${a.inst} for commits`, 'forbidden'); };
    return fn(req, res, { a, w, e, b, m, list, mayCommit });
  });

  /** name notation -> unit (the actor must be a member of its workspace) */
  route('GET', /^\/wspc\/api\/resolve$/, (req, res) => {
    const a = actorOf(req, null), u = resolveName(query(req).get('name'));
    access(a, u.ws);
    send(res, 200, Object.assign({ notation: notationOf(u.id) }, u));
  });
  route('GET', /^\/wspc\/api\/info$/, (req, res) => {
    const a = actorOf(req, null);
    send(res, 200, { enabled: true, me: { inst: a.inst, caps: a.caps, scope: a.scope, session: sessionOn() }, types: Object.keys(TYPES).map(t => Object.assign({ type: t }, TYPES[t])), approvalMs: APPROVAL_MS, cloudMin: wsSettings().cloudMin, cloudMax: wsSettings().cloudMax });
  });
  /** wspc-wide settings: the cloud object size limits (bytes). Anyone reads them; only the root instance changes them. */
  route('GET', /^\/wspc\/api\/settings$/, (req, res) => { actorOf(req, null); send(res, 200, wsSettings()); });
  route('POST', /^\/wspc\/api\/settings$/, async (req, res) => {
    const b = await readJSONBody(req), a = actorOf(req, b);
    if (a.inst) throw bad('only the root instance changes the wspc settings', 'forbidden');
    const cur = wsSettings(), next = Object.assign({}, cur);
    for (const k of ['cloudMin', 'cloudMax']) if (b[k] != null) {
      const v = Number(b[k]);
      if (!Number.isInteger(v) || v < 1 || v > CLOUD_LIMIT) throw bad(`${k} must be a whole number of bytes, 1 - ${CLOUD_LIMIT}`);
      next[k] = v;
    }
    if (next.cloudMin > next.cloudMax) throw bad('cloudMin cannot be larger than cloudMax');
    writeAtomic(SETTINGS_FILE, JSON.stringify({ cloudMin: next.cloudMin, cloudMax: next.cloudMax }));
    send(res, 200, next);
  });
  route('GET', /^\/wspc\/api\/ws$/, (req, res) => {
    const a = actorOf(req, null);
    send(res, 200, listWs().map(id => { try { return loadWs(id); } catch (e) { return null; } }).filter(w => w && isMember(w, a))
      .map(w => ({ id: w.id, name: w.name, owner: w.owner, members: Object.keys(w.index.members).length, mayDelete: !a.inst || a.inst === w.owner })));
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
    const a = actorOf(req, null), w = access(a, m[1]);
    ensureChatFolder(w);
    const list = folders(w.id), entries = [], shown = new Set(['root']);
    for (const f of list) {
      const d = path.join(folderDir(w.id, f.id), 'entries');
      if (fs.existsSync(d)) for (const eid of fs.readdirSync(d)) {
        let meta; try { meta = readMeta(path.join(d, eid)); } catch (e) { continue; } // half-written entry
        if (!canUse(a, w, list, f.id, meta, false) || (meta.chat === 'channel' && meta.hidden === '1' && !isAdmin(a))) continue;
        if (meta.odcs && a.inst && !a.wsOwner && meta.odcsBy !== a.inst) continue; // another instance's companion
        const p = effPerm(list, f.id, meta);
        entries.push(Object.assign({ folder: f.id, notation: entryNotation(w.name, list, f.id, meta), effective: p.mode, writable: canUse(a, w, list, f.id, meta, true), can: canList(a, w, list, f.id, meta) }, meta));
        chainOf(list, f.id).forEach(x => shown.add(x));
      }
    }
    // folders: those in scope or open by their mode, plus the path down to anything visible (shown with inScope: false)
    for (const f of list) if (unitIn(a.scope, w.id, list, f.id) || openTo(a, w, list, f.id, null)) chainOf(list, f.id).forEach(x => shown.add(x));
    const out = list.filter(f => shown.has(f.id)).map(f => Object.assign({ inScope: unitIn(a.scope, w.id, list, f.id), open: openTo(a, w, list, f.id, null), effective: effPerm(list, f.id, null).mode, can: canList(a, w, list, f.id, null), notation: folderNotation(w.name, list, f) }, f));
    send(res, 200, { id: w.id, name: w.name, owner: w.owner, mine: !!a.wsOwner, mayDelete: !!a.wsOwner, notation: 'ws:' + w.name, members: w.index.members, folders: out, entries, inScope: unitIn(a.scope, w.id, list, 'root') });
  });
  /** delete a whole workspace (owner or root): its folders, entries, versions, chat channels, snippet and instance stores
   *  go; role scopes naming any of its units lose them; its ccws floor leaves the map. Cannot be undone. */
  wsRoute('DELETE', '', (req, res, m) => {
    const a = actorOf(req, null), w = access(a, m[1]);
    if (!a.wsOwner) throw bad(`only the owner of ${w.name} (${w.owner}) or the root deletes the workspace`, 'forbidden');
    if (!where) scanEntries();
    const units = [w.id].concat(folders(w.id).filter(f => f.id !== 'root').map(f => f.id));
    let n = 0;
    for (const [eid, loc] of [...where]) {
      if (loc.ws !== w.id) continue;
      dropEntry(eid); queues.delete(eid); where.delete(eid); units.push(eid); n++;
      if (chans.has(eid)) { chatChanged(eid); chans.delete(eid); }
    }
    fs.rmSync(wsDir(w.id), { recursive: true, force: true });
    for (const id of units) revokeScope(id);
    if (ccwsApi) ccwsApi.workspaceGone(w.id);
    send(res, 200, { ok: true, id: w.id, name: w.name, entries: n });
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
    const b = await readJSONBody(req), a = actorOf(req, b), w = access(a, m[1]);
    const name = String(b.name || '').trim(); if (!NAME_RE.test(name)) throw bad('bad folder name');
    folderOf(w.id, b.parent || 'root');
    mayFolder(a, w, folders(w.id), b.parent || 'root', 'sys/canvas', 'create a folder in it');
    send(res, 201, makeFolder(w.id, name, b.parent || 'root', null, { by: who(a) }));
  });
  wsRoute('POST', '\\/folders\\/([A-Za-z0-9_-]{1,40})', async (req, res, m) => {
    const b = await readJSONBody(req), a = actorOf(req, b), w = access(a, m[1]), f = folderOf(w.id, m[2]);
    const list = folders(w.id);
    mayFolder(a, w, list, f.id, 'sys/canvas', 'rename or move it');
    if (f.desktop && ((b.name != null && String(b.name).trim() !== f.name) || (b.parent != null && b.parent !== f.parent))) throw bad(f.desktop === 'flat' ? 'desktop/flat keeps its name and place: the flat dashboard keeps its widget desktops there' : 'the desktop folder keeps its name and place: the modern dashboard keeps its desktops there', 'forbidden');
    if (b.parent != null) mayFolder(a, w, list, b.parent, 'sys/canvas', 'move a folder into it');
    if (b.name != null) { const n = String(b.name).trim(); if (!NAME_RE.test(n)) throw bad('bad folder name'); f.name = n; }
    if (b.parent != null && f.id !== 'root') {
      for (let p = b.parent, k = 0; p; p = folderOf(w.id, p).parent, k++) if (p === f.id || k > 1000) throw bad('a folder cannot move into itself');
      f.parent = b.parent;
    }
    if (b.hidden != null) { // wspc-sliss: hidden from the explorers until hidden items are shown
      if (f.id === 'root' || f.desktop) throw bad('the root and desktop folders cannot be hidden', 'forbidden');
      if (b.hidden) f.concealed = true; else delete f.concealed;
    }
    writeAtomic(path.join(folderDir(w.id, f.id), 'folder.json'), JSON.stringify(f));
    send(res, 200, f);
  });
  /** folder permission mode: { perm, list } (creator, workspace owner, root, or sys/destructive covering it) */
  wsRoute('POST', '\\/folders\\/([A-Za-z0-9_-]{1,40})\\/perm', async (req, res, m) => {
    const b = await readJSONBody(req), a = actorOf(req, b), w = access(a, m[1]), f = folderOf(w.id, m[2]), list = folders(w.id);
    mayGovern(a, w, list, f.id, f.by, null);
    if (f.id === 'root' && b.perm !== 'session' && b.perm !== 'inherit') throw bad('the root folder stays in session mode; set a mode on a folder below it');
    putPerm(f, b.perm, b.list, b.caps);
    writeAtomic(path.join(folderDir(w.id, f.id), 'folder.json'), JSON.stringify(f));
    send(res, 200, Object.assign({ id: f.id }, permOut(folders(w.id), f.id, null)));
  });
  wsRoute('DELETE', '\\/folders\\/([A-Za-z0-9_-]{1,40})', (req, res, m) => {
    const a = actorOf(req, null), w = access(a, m[1]), f = folderOf(w.id, m[2]);
    if (f.id === 'root') throw bad('the root folder stays');
    mayFolder(a, w, folders(w.id), f.id, 'sys/destructive', 'delete it');
    if (folders(w.id).some(x => x.parent === f.id) || fs.readdirSync(path.join(folderDir(w.id, f.id), 'entries')).length) throw bad('the folder is not empty');
    fs.rmSync(folderDir(w.id, f.id), { recursive: true, force: true });
    revokeScope(f.id);
    send(res, 200, { ok: true });
  });
  wsRoute('POST', '\\/entries', async (req, res, m) => {
    const b = await readJSONBody(req), a = actorOf(req, b), w = access(a, m[1]), list = folders(w.id);
    if (b.folder && /^(fd|ws):/.test(b.folder)) b.folder = resolveName(b.folder).id === w.id ? 'root' : resolveName(b.folder).id;
    mayFolder(a, w, list, b.folder || 'root', 'sys/canvas', 'create an entry in it'); // scope + sys/canvas, or a mode that grants it
    delete b.chat;
    send(res, 201, publicMeta(createEntry(w, a, b)));
  });
  /* ---------------- fork (copy + paste) ----------------
   * POST ws/<dest ws>/fork { kind: 'entry' | 'folder', id, from?, folder, name? }
   *   id      the entry or folder to copy; from = its workspace (default: the destination workspace; needed for a folder
   *           of another workspace, entry ids are unique anyway)
   *   folder  the destination folder (id, fd: / ws: notation; default the root folder); name = the copy's name
   * An entry fork is a new entry whose version 0 is the source's current (head) body; the history stays with the source,
   * and the copy records forkOf (source entry id) and forkVer (its head). A folder fork copies the folder and everything
   * below it that the actor may read, each entry forked the same way; entries it may not read, chat channels and ccws
   * entries are left out (counted in "skipped"), and the chat/ and ccws folders are never copied. Copies start in the
   * "inherit" permission mode, so the destination's mode applies. A name already used in the destination folder gets
   * " (2)", " (3)", ... Permissions: sync/read on every source unit (read on the source folder, as for its entries) and
   * sys/canvas on the destination folder, as for creating there. Works across workspaces for a member of both. A folder
   * is not forked into itself or below itself.
   */
  /** "name", "name (2)", "name (3)", ... : the first one that is not in taken (keys built by key(name)) */
  function freeName(name, taken, key) {
    if (!taken.has(key(name))) return name;
    for (let n = 2; ; n++) {
      const tail = ` (${n})`, cand = name.slice(0, 120 - tail.length) + tail;
      if (!taken.has(key(cand))) return cand;
    }
  }
  const entryNames = (ws, fid) => {
    const d = path.join(folderDir(ws, fid), 'entries'), out = new Set();
    if (fs.existsSync(d)) for (const eid of fs.readdirSync(d)) { try { const m = readMeta(path.join(d, eid)); out.add(`${m.name}.${m.ext}`); } catch (e) { /* half-written */ } }
    return out;
  };
  /** why an entry is not forked (or null): chat channels and ccws entries belong to their apps */
  const unforkable = m => m.chat === 'channel' ? 'a chat channel is not forked' : m.ccws ? 'a ccws entry stays in the ccws folder' : m.desktop === 'layout' ? 'a desktop layout stays in the desktop folder' : m.odcs ? 'a companion entry stays in the odcs folder' : null;
  /** copy entry src (entryOf) into folder fid of workspace w: version 0 = the source's head body */
  function forkEntry(w, a, src, fid, name) {
    const fresh = settleEntry(src.meta.id); if (fresh) src = fresh; // content.<ext> now holds the head
    if (src.meta.applied != null && src.meta.applied !== src.meta.head) headBody(src); // repairs content.<ext> after a stop
    const m = src.meta, T = TYPES[m.type], eid = rid('e'), dir = entryDir(w.id, fid, eid);
    const meta = { id: eid, name, type: m.type, ext: m.ext, created: now(), updated: now(), by: who(a), stamp: 0, latest: 0, head: 0, size: 0, perm: 'inherit', forkOf: m.id, forkVer: m.head };
    if (m.sha256) meta.sha256 = m.sha256;
    const e = { ws: w.id, fid, dir, meta };
    fs.mkdirSync(dir, { recursive: true });
    try {
      fs.copyFileSync(contentFile(src), contentFile(e));
      if (!T.cloud) {
        fs.mkdirSync(path.join(dir, 'versions'), { recursive: true });
        if (T.binary) b64File(contentFile(e), verFile(e, 0, 'snap')); else fs.copyFileSync(contentFile(e), verFile(e, 0, 'snap'));
      }
      meta.size = fs.statSync(contentFile(e)).size;
      writeMeta(dir, meta);
    } catch (err) { fs.rmSync(dir, { recursive: true, force: true }); throw err; }
    if (!where) scanEntries(); where.set(eid, { ws: w.id, fid });
    return e;
  }
  /** what of folder f (in list) the actor may copy: { f, entries: [entryOf], subs: [plan] }, or null for nothing */
  function forkPlan(a, w, list, f, depth, skipped) {
    if (depth > 200 || f.chat || f.ccws || f.odcs) return null;
    const entries = [], d = path.join(folderDir(w.id, f.id), 'entries');
    if (fs.existsSync(d)) for (const eid of fs.readdirSync(d)) {
      let e; try { e = entryOf(eid); } catch (err) { continue; }
      if (unforkable(e.meta) || !canUse(a, w, list, f.id, e.meta, false)) { skipped.n++; continue; }
      entries.push(e);
    }
    const subs = list.filter(x => x.parent === f.id && x.id !== f.id).sort((x, y) => x.name.localeCompare(y.name)).map(x => forkPlan(a, w, list, x, depth + 1, skipped)).filter(Boolean);
    return entries.length || subs.length || canUse(a, w, list, f.id, null, false) ? { f, entries, subs } : null;
  }
  function forkTree(w, a, plan, parent, name, count) {
    const nf = makeFolder(w.id, name, parent, null, { by: who(a), forkOf: plan.f.id });
    count.folders++;
    const taken = new Set(), names = new Set();
    for (const e of plan.entries) {
      const n = freeName(e.meta.name, taken, x => `${x}.${e.meta.ext}`); taken.add(`${n}.${e.meta.ext}`);
      forkEntry(w, a, e, nf.id, n); count.entries++;
    }
    for (const s of plan.subs) { const n = freeName(s.f.name, names, x => x); names.add(n); forkTree(w, a, s, nf.id, n, count); }
    return nf;
  }
  wsRoute('POST', '\\/fork', async (req, res, m) => {
    const b = await readJSONBody(req), a0 = actorOf(req, b);
    // access() gives a workspace owner every permission in its workspace on the actor object: one copy per workspace
    const copy = () => Object.assign({}, a0, { caps: a0.caps.slice(), scope: a0.scope.slice() });
    const a = copy(), w = access(a, m[1]);
    let dest = b.folder || 'root';
    if (/^(fd|ws):/.test(dest)) { const u = resolveName(dest); if (u.ws !== w.id) throw bad('the destination folder is in another workspace: fork through that workspace', 'forbidden'); dest = u.kind === 'workspace' ? 'root' : u.id; }
    const df = folderOf(w.id, dest), dlist = folders(w.id);
    mayFolder(a, w, dlist, df.id, 'sys/canvas', 'fork into it');
    if (df.chat || df.ccws || df.odcs) throw bad(`the ${df.chat ? 'chat' : df.ccws ? 'ccws' : 'odcs'} folder belongs to its app: fork somewhere else`, 'forbidden');
    const custom = b.name != null ? String(b.name).trim() : null;
    if (custom != null && !NAME_RE.test(custom)) throw bad('bad name');
    if (b.kind === 'entry') {
      const src = entryOf(String(b.id || ''));
      const sa = src.ws === w.id ? a : copy(), sw = src.ws === w.id ? w : access(sa, src.ws);
      if (b.from && b.from !== src.ws) throw bad('no such entry in workspace ' + b.from, 'not-found');
      if (!canUse(sa, sw, folders(sw.id), src.fid, src.meta, false))
        throw bad(`entry ${src.meta.id} is not open to instance ${a0.inst} for reading: cannot fork it`, 'forbidden');
      const why = unforkable(src.meta); if (why) throw bad(why, 'forbidden');
      const name = freeName(custom || src.meta.name, entryNames(w.id, df.id), x => `${x}.${src.meta.ext}`);
      const e = forkEntry(w, a, src, df.id, name);
      if (sessionOn() && a.inst && !a.wsOwner && !unitIn(a.scope, w.id, folders(w.id), df.id)) grantScope(a.inst, e.meta.id); // as createEntry
      return send(res, 201, Object.assign({ kind: 'entry', skipped: 0 }, publicMeta(e)));
    }
    if (b.kind !== 'folder') throw bad('kind must be entry or folder');
    const from = b.from || w.id, sa = from === w.id ? a : copy(), sw = from === w.id ? w : access(sa, from);
    const slist = folders(sw.id), sf = folderOf(sw.id, String(b.id || ''));
    if (!canUse(sa, sw, slist, sf.id, null, false)) throw bad(`folder ${sf.id} is not open to instance ${a0.inst} for reading: cannot fork it`, 'forbidden');
    if (sf.chat || sf.ccws || sf.odcs) throw bad(`the ${sf.chat ? 'chat' : sf.ccws ? 'ccws' : 'odcs'} folder belongs to its app and is not forked`, 'forbidden');
    if (sw.id === w.id) for (let p = df.id, k = 0; p; p = (dlist.find(x => x.id === p) || {}).parent, k++) if (p === sf.id || k > 1000) throw bad('a folder cannot be forked into itself or a folder below it');
    const skipped = { n: 0 }, plan = forkPlan(sa, sw, slist, sf, 0, skipped) || { f: sf, entries: [], subs: [] };
    const sibs = new Set(dlist.filter(x => x.parent === df.id).map(x => x.name));
    const name = freeName(custom || (sf.id === 'root' ? sw.name : sf.name), sibs, x => x), count = { folders: 0, entries: 0 };
    const nf = forkTree(w, a, plan, df.id, name, count);
    if (sessionOn() && a.inst && !a.wsOwner && !unitIn(a.scope, w.id, folders(w.id), nf.id)) grantScope(a.inst, nf.id); // the copy covers what is below it
    send(res, 201, Object.assign({ kind: 'folder', workspace: w.id, folders: count.folders, entries: count.entries, skipped: skipped.n }, nf));
  });
  /* ---------------- file uploads: the entry type of a file, and where it may go ----------------
   * A file of a supported format (every type but cloudobj) becomes a regular entry of any size; anything else is a
   * cloud object. The cloud sizes (cloudMin / cloudMax, set by the root instance) decide the rest:
   *   unsupported format                         -> always a cloud object (refused above cloudMax: no form can hold it)
   *   supported, smaller than cloudMin           -> a regular entry
   *   supported, cloudMin .. cloudMax            -> the uploader chooses: a regular entry or a cloud object (?as=)
   *   supported, larger than cloudMax            -> a regular entry, only with the sys/destructive capability
   * POST …/classify answers this from the name, the size and the first bytes (before a long upload); POST …/upload
   * takes the raw file (streamed to disk) and applies the same rules to what actually arrived.
   */
  const HEAD_BYTES = 8192;
  /** is the start of a file UTF-8 text? (no control bytes but tab, line breaks, form feed and escape; a sequence cut
   *  at the end of the head is fine) */
  function utf8Head(head, whole) {
    for (const c of head) if (c < 32 && c !== 9 && c !== 10 && c !== 11 && c !== 12 && c !== 13 && c !== 27 || c === 127) return false;
    const dec = new TextDecoder('utf-8', { fatal: true });
    for (let cut = 0; cut <= (whole ? 0 : 3) && cut < head.length + 1; cut++) { try { dec.decode(head.subarray(0, head.length - cut)); return true; } catch (e) { /* try a shorter head */ } }
    return false;
  }
  /** the entry type for a file (its extension and first bytes), or null when no entry type fits it */
  function fileType(ext, head, whole) {
    ext = String(ext || '').toLowerCase();
    const sniffed = X.sniff(head);
    if (ext === 'pdf') return sniffed === 'application/pdf' ? 'pdf' : null;
    if (IMAGE_MIME[ext]) return sniffed === IMAGE_MIME[ext] ? 'image' : null;
    if (!utf8Head(head, whole)) return null; // binary content without a binary entry type
    const t = head.toString('utf8');
    if (ext === 'md') return 'markdown';
    if (TYPES.xml.exts.indexOf(ext) >= 0) return 'xml';
    if (ext === 'sbml') {
      const k = (/<sbml\b[^>]*\bkind="([^"]*)"/.exec(t) || [])[1];
      return k === 'canvas' ? 'canvas' : k === 'entry-ref' ? 'entryref' : k === 'folder-ref' ? 'folderref' : k === 'link' ? 'link' : 'data';
    }
    if (ext === 'skbd') return whole && /"kind"\s*:\s*"comment"/.test(t) ? 'comment' : 'data';
    return EXT_RE.test(ext) ? 'text' : null; // plain text: .txt or any extension in the ASCII range
  }
  const hasCap = (a, c) => !a.inst || a.caps.indexOf(c) >= 0;
  /** what may happen to a file of this type and size: { decision: entry | cloud | choose | destructive | refuse, reason, code } */
  function uploadPlan(a, type, size) {
    const { cloudMin, cloudMax } = wsSettings();
    if (!type) return size > cloudMax
      ? { decision: 'refuse', code: 'too-large', reason: `no entry type fits this file, and a cloud object is at most ${cloudMax} bytes (set by the root instance)` }
      : { decision: 'cloud', reason: 'no entry type fits this file: it is stored as a cloud object (download only)' };
    if (size < cloudMin) return { decision: 'entry', reason: `a ${TYPES[type].label} smaller than the cloud object minimum (${cloudMin} bytes)` };
    if (size <= cloudMax) return { decision: 'choose', reason: `a ${TYPES[type].label} of the cloud object size (${cloudMin}-${cloudMax} bytes): a regular entry or a cloud object` };
    return hasCap(a, 'sys/destructive')
      ? { decision: 'destructive', reason: `over the cloud object maximum (${cloudMax} bytes): stored as a regular ${TYPES[type].label} (sys/destructive)` }
      : { decision: 'refuse', code: 'forbidden', reason: `over the cloud object maximum (${cloudMax} bytes): a regular entry this large needs the sys/destructive capability` };
  }
  /** "name.ext" -> [name, ext] ("" when there is none) */
  const splitName = n => { const s = String(n || ''), d = s.lastIndexOf('.'); return d > 0 ? [s.slice(0, d), s.slice(d + 1).toLowerCase()] : [s, '']; };
  const uploadFolder = (a, w, folder) => {
    folder = folder || 'root';
    if (/^(fd|ws):/.test(folder)) { const u = resolveName(folder); folder = u.id === w.id ? 'root' : u.id; }
    const f = folderOf(w.id, folder);
    mayFolder(a, w, folders(w.id), f.id, 'sys/canvas', 'upload into it');
    return f;
  };
  /** before an upload: { type, label, decision, reason, ext, cloudMin, cloudMax } for { name (with the extension), size, head (base64 of the first bytes) } */
  wsRoute('POST', '\\/classify', async (req, res, m) => {
    const b = await readJSONBody(req), a = actorOf(req, b), w = access(a, m[1]);
    if (b.folder) uploadFolder(a, w, b.folder);
    const size = Number(b.size);
    if (!(size >= 0)) throw bad('size (bytes) is required');
    const head = Buffer.from(String(b.head || ''), 'base64').subarray(0, HEAD_BYTES), whole = head.length >= size;
    let [, ext] = splitName(b.name);
    const type = fileType(ext || 'txt', head, whole); // no extension: plain text (.txt) when it reads as text
    if (!ext) ext = type ? 'txt' : 'bin';
    const p = uploadPlan(a, type, size), { cloudMin, cloudMax } = wsSettings();
    send(res, 200, { type, label: type ? TYPES[type].label : TYPES.cloudobj.label, ext, decision: p.decision, reason: p.reason, cloudMin, cloudMax });
  });
  /** the raw file as the request body (streamed to disk): ?folder=<id | fd:…>&name=&ext=&as=entry|cloud&perm=&list=&caps=
   *  (/cloud is the same with as=cloud) */
  async function rawUpload(req, res, m, forced) {
    const a = actorOf(req, null), w = access(a, m[1]), q = query(req), f = uploadFolder(a, w, q.get('folder'));
    const name = String(q.get('name') || '').trim();
    let ext = String(q.get('ext') || '').toLowerCase().replace(/^\./, '');
    if (!NAME_RE.test(name)) throw bad('bad entry name');
    if (ext && !EXT_RE.test(ext)) throw bad('the extension must be ASCII letters, digits or _ + - ~ ! # $ % & \' ( ) = @ ^ [ ] { } ; , (1-16)');
    const as = forced || q.get('as') || '';
    if (as && as !== 'entry' && as !== 'cloud') throw bad('as must be entry or cloud');
    const perm = q.get('perm');
    if (perm != null && PERMS.indexOf(perm) < 0) throw bad('perm must be ' + PERMS.join(' / '));
    const { cloudMax } = wsSettings(), destructive = hasCap(a, 'sys/destructive');
    // the largest file that can go anywhere: a cloud object up to cloudMax, a regular entry of any size with sys/destructive
    const limit = as === 'cloud' || !destructive ? cloudMax : Infinity;
    const tooBig = () => as === 'entry' ? bad(`over the cloud object maximum (${cloudMax} bytes): a regular entry this large needs the sys/destructive capability`, 'forbidden')
      : bad(`a cloud object is at most ${cloudMax} bytes (set by the root instance)`, 'too-large');
    const declared = parseInt(req.headers['content-length'], 10);
    if (declared > limit) throw tooBig();
    const eid = rid('e'), dir = entryDir(w.id, f.id, eid), tmp = path.join(dir, 'upload.part');
    fs.mkdirSync(dir, { recursive: true });
    const hash = crypto.createHash('sha256');
    let size = 0, e;
    try {
      await new Promise((resolve, reject) => {
        const out = fs.createWriteStream(tmp);
        req.on('data', d => {
          size += d.length; hash.update(d);
          if (size > limit) { req.unpipe(out); out.destroy(); req.destroy(); reject(tooBig()); }
        });
        req.on('error', reject); out.on('error', reject); out.on('finish', resolve);
        req.pipe(out);
      });
      const fd = fs.openSync(tmp, 'r'), head = Buffer.alloc(Math.min(HEAD_BYTES, size));
      try { fs.readSync(fd, head, 0, head.length, 0); } finally { fs.closeSync(fd); }
      const whole = size <= HEAD_BYTES;
      const type = fileType(ext || 'txt', head, whole);
      if (!ext) ext = type ? 'txt' : 'bin';
      const p = uploadPlan(a, type, size);
      let final;
      if (p.decision === 'refuse') throw bad(p.reason, p.code);
      else if (p.decision === 'cloud') { if (as === 'entry') throw bad(`${name}.${ext}: no entry type fits this file — it can only be stored as a cloud object`); final = 'cloud'; }
      else if (p.decision === 'entry') { if (as === 'cloud') throw bad(`${name}.${ext} is a ${TYPES[type].label} smaller than the cloud object minimum (${wsSettings().cloudMin} bytes): it is stored as a regular entry`); final = 'entry'; }
      else if (p.decision === 'choose') { if (!as) throw bad(`${name}.${ext}: ${p.reason} — choose with ?as=entry or ?as=cloud`, 'conflict'); final = as; }
      else { if (as === 'cloud') throw tooBig(); final = 'entry'; }
      e = final === 'cloud' ? cloudFromFile(w, a, f, eid, dir, tmp, name, ext, size, hash.digest('hex'))
        : entryFromFile(w, a, f, eid, dir, tmp, type, name, ext);
    } catch (err) { fs.rmSync(dir, { recursive: true, force: true }); throw err; }
    if (perm) { putPerm(e.meta, perm, q.get('list'), q.has('caps') ? q.get('caps') : null); writeMeta(dir, e.meta); }
    if (!where) scanEntries(); where.set(eid, { ws: w.id, fid: f.id });
    if (sessionOn() && a.inst && !unitIn(a.scope, w.id, folders(w.id), f.id)) grantScope(a.inst, eid);
    send(res, 201, publicMeta(e));
  }
  function cloudFromFile(w, a, f, eid, dir, tmp, name, ext, size, sha256) {
    fs.renameSync(tmp, path.join(dir, 'content.' + ext));
    const meta = { id: eid, name, type: 'cloudobj', ext, created: now(), updated: now(), by: who(a), stamp: 0, latest: 0, head: 0, size, sha256, perm: 'inherit' };
    writeMeta(dir, meta);
    return { ws: w.id, fid: f.id, dir, meta };
  }
  /** a regular entry from an uploaded file: no size limit (binary bodies never pass through a string) */
  function entryFromFile(w, a, f, eid, dir, tmp, type, name, ext) {
    const T = TYPES[type];
    if (T.exts && T.exts.indexOf(ext) < 0) throw bad(`${T.label} extension must be ${T.exts.join(' / ')}`);
    const meta = { id: eid, name, type, ext, created: now(), updated: now(), by: who(a), stamp: 0, latest: 0, head: 0, size: 0, perm: 'inherit' };
    const e = { ws: w.id, fid: f.id, dir, meta };
    fs.mkdirSync(path.join(dir, 'versions'), { recursive: true });
    if (T.binary) { fs.renameSync(tmp, contentFile(e)); b64File(contentFile(e), verFile(e, 0, 'snap')); }
    else {
      let body;
      try { body = fs.readFileSync(tmp, 'utf8'); } catch (err) { throw bad(`${name}.${ext} is too large to read as text here (${err.message}); upload it as a cloud object`, 'too-large'); }
      validate(type, ext, body);
      fs.renameSync(tmp, contentFile(e)); fs.writeFileSync(verFile(e, 0, 'snap'), body);
    }
    meta.size = fs.statSync(contentFile(e)).size;
    writeMeta(dir, meta);
    return e;
  }
  /** base64 of a file into another, a few MiB at a time (whole 3-byte groups, so the pieces join) */
  function b64File(src, dst) {
    const fin = fs.openSync(src, 'r'), out = fs.openSync(dst, 'w'), buf = Buffer.alloc(3 * 1024 * 1024);
    try {
      for (;;) {
        let n = 0, r;
        while (n < buf.length && (r = fs.readSync(fin, buf, n, buf.length - n, null)) > 0) n += r;
        if (!n) break;
        fs.writeSync(out, buf.toString('base64', 0, n));
        if (n < buf.length) break;
      }
    } finally { fs.closeSync(fin); fs.closeSync(out); }
  }
  wsRoute('POST', '\\/upload', (req, res, m) => rawUpload(req, res, m, null));
  /** cloud object upload: the raw file as the request body, ?folder=<id | fd:…>&name=&ext=&perm=&list=&caps= (as=cloud) */
  wsRoute('POST', '\\/cloud', (req, res, m) => rawUpload(req, res, m, 'cloud'));
  eRoute('GET', '', (req, res, { a, e }) => {
    const q = query(req), n = q.has('version') ? parseInt(q.get('version'), 10) : e.meta.head;
    send(res, 200, { meta: publicMeta(e), version: n, body: bodyAt(e, n) });
  });
  eRoute('GET', '\\/raw', (req, res, { a, e }) => {
    if (TYPES[e.meta.type].cloud) { // streamed, always as a download
      const file = contentFile(e), size = fs.statSync(file).size;
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': size, 'X-Content-Type-Options': 'nosniff',
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(e.meta.name + '.' + e.meta.ext)}` });
      return new Promise((resolve, reject) => fs.createReadStream(file).on('error', reject).on('end', resolve).pipe(res));
    }
    const q = query(req), n = q.has('version') ? parseInt(q.get('version'), 10) : e.meta.head;
    if (n === e.meta.head && !staged.has(e.meta.id) && (e.meta.applied == null || e.meta.applied === e.meta.head)) { // the file on disk: streamed (any size)
      const file = contentFile(e), size = fs.statSync(file).size;
      res.writeHead(200, { 'Content-Type': mimeOf(e.meta.type, e.meta.ext), 'Content-Length': size, 'X-Content-Type-Options': 'nosniff',
        'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(e.meta.name + '.' + e.meta.ext)}` });
      return new Promise((resolve, reject) => fs.createReadStream(file).on('error', reject).on('end', resolve).pipe(res));
    }
    const body = bodyAt(e, n);
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(e.meta.name + '.' + e.meta.ext)}`);
    send(res, 200, TYPES[e.meta.type].binary ? Buffer.from(body, 'base64') : Buffer.from(body, 'utf8'), mimeOf(e.meta.type, e.meta.ext));
  });
  // rename / move; wspc-sliss also sends { touch: true } (mtime = now) and { hidden: bool } (meta concealed: the explorers
  // leave the entry out until hidden items are shown — a matter of display, not of permission)
  eRoute('POST', '', (req, res, { a, w, e, b, list }) => {
    mayEntry(a, w, list, e, 'sys/canvas', 'rename or move it');
    const fresh = settleEntry(e.meta.id); if (fresh) e.meta = fresh.meta; // the staged body is written before the entry moves
    let changed = false;
    if (b.name != null) { const n = String(b.name).trim(); if (!NAME_RE.test(n)) throw bad('bad entry name'); e.meta.name = n; e.meta.updated = now(); changed = true; }
    if (b.touch === true) { e.meta.updated = now(); changed = true; }
    if (b.hidden != null) { if (b.hidden) e.meta.concealed = '1'; else delete e.meta.concealed; changed = true; }
    if (changed) writeMeta(e.dir, e.meta);
    if (b.folder != null && b.folder !== e.fid) {
      const f = folderOf(w.id, b.folder), to = entryDir(w.id, f.id, e.meta.id);
      mayFolder(a, w, folders(w.id), f.id, 'sys/canvas', 'move an entry into it');
      fs.renameSync(e.dir, to); where.set(e.meta.id, { ws: w.id, fid: f.id });
    }
    send(res, 200, publicMeta(entryOf(e.meta.id)));
  }, 'struct');
  eRoute('DELETE', '', (req, res, { a, w, e, list }) => {
    mayEntry(a, w, list, e, 'sys/destructive', 'delete it');
    dropEntry(e.meta.id);
    removeEntry(e);
    send(res, 200, { ok: true });
  }, 'struct');
  /** permission mode: { perm: inherit | session | wspc-public | wspc-alwlist | wspc-blklist, list: [codes] } */
  eRoute('GET', '\\/perm', (req, res, { e, list }) => send(res, 200, Object.assign({ id: e.meta.id, by: e.meta.by }, permOut(list, e.fid, e.meta))));
  eRoute('POST', '\\/perm', (req, res, { a, w, e, b, list }) => {
    mayGovern(a, w, list, e.fid, e.meta.by, e.meta.id);
    send(res, 200, Object.assign({ id: e.meta.id }, setEntryPerm(e, b.perm, b.list, list, b.caps)));
  }, 'govern');
  eRoute('GET', '\\/versions', (req, res, { a, e }) => {
    const out = [{ n: 0, at: e.meta.created, by: e.meta.by, message: 'created' }];
    for (let n = 1; n <= e.meta.latest; n++) {
      const d = D.fromSBML(fs.readFileSync(verFile(e, n, 'sbml'), 'utf8'));
      out.push({ n, at: d.at, by: d.by, message: d.message, stats: d.hunks ? D.stats(d.hunks) : { replaced: true } });
    }
    send(res, 200, { head: e.meta.head, latest: e.meta.latest, stamp: e.meta.stamp, versions: out });
  });
  /** .sbml diff between two versions (default: previous -> head) — how changes are shared */
  eRoute('GET', '\\/diff', (req, res, { a, e }) => {
    const q = query(req), to = q.has('to') ? parseInt(q.get('to'), 10) : e.meta.head, from = q.has('from') ? parseInt(q.get('from'), 10) : Math.max(0, to - 1);
    const A = bodyAt(e, from), B = bodyAt(e, to);
    const doc = D.toSBML(Object.assign({ entry: e.meta.id, from, to, at: now(), by: who(a) }, TYPES[e.meta.type].binary ? { replace: B } : { hunks: D.diffText(A, B) }));
    res.setHeader('Content-Disposition', `attachment; filename="${e.meta.id}_v${from}-v${to}.sbml"`);
    send(res, 200, doc, 'application/xml; charset=utf-8');
  });
  eRoute('POST', '\\/approval', (req, res, { a, e, b }) => {
    touchEntry(e.meta.id);
    const ap = issueApproval(e, b.stamp, a);
    send(res, 200, { approval: ap.id, expiresAt: ap.at + APPROVAL_MS, queue: openSyncCurrent(e.meta.id).length, stamp: e.meta.stamp });
  }, 'write');
  eRoute('POST', '\\/commit', (req, res, { a, e, b, mayCommit }) => {
    const r = withApproval(e, a, b.approval, () => { mayCommit(); return commitEntry(e, a, b); });
    if (e.meta.chat === 'channel') chatChanged(e.meta.id);
    send(res, 200, Object.assign({ meta: publicMeta(e) }, r));
  }, 'commit');
  /** canvas entries: open the committed state as a pad canvas (w_<entry>), and commit the pad's state back */
  eRoute('POST', '\\/pad', (req, res, { a, e, b }) => {
    need(a, 'sys/canvas');
    if (e.meta.type !== 'canvas') throw bad('only canvas entries open in the pad');
    send(res, 200, { canvas: padCopy(headBody(e), a, 'w_' + e.meta.id, !!b.fresh) });
  }, 'write');
  eRoute('POST', '\\/from-pad', (req, res, { a, e, b, mayCommit }) => {
    if (e.meta.type !== 'canvas') throw bad('only canvas entries take a pad state');
    const r = withApproval(e, a, b.approval, () => {
      mayCommit();
      const body = X.encode(canvasStateDoc(getCanvas('w_' + e.meta.id)), 'sbml');
      return commitEntry(e, a, { stamp: b.stamp, replace: body, message: b.message || 'from the pad' });
    });
    send(res, 200, Object.assign({ meta: publicMeta(e) }, r));
  }, 'commit');

  wsRoute('GET', '\\/snippets', (req, res, m) => {
    const a = actorOf(req, null), w = accessNeed(a, m[1], 'sync/read'), st = storeOf(a, query(req).get('store')), d = storeDir(w, st);
    send(res, 200, fs.existsSync(d) ? fs.readdirSync(d).filter(n => n.endsWith('.sbml')).map(n => snippetInfo(path.join(d, n), n.slice(0, -5), st)) : []);
  });
  wsRoute('GET', '\\/snippets\\/([^/]+)', (req, res, m) => {
    const a = actorOf(req, null), w = accessNeed(a, m[1], 'sync/read'), st = storeOf(a, query(req).get('store')), name = decodeURIComponent(m[2]);
    const f = path.join(storeDir(w, st), name + '.sbml');
    if (!SNIP.test(name) || !fs.existsSync(f)) throw bad('no such snippet', 'not-found');
    send(res, 200, fs.readFileSync(f, 'utf8'), 'application/xml; charset=utf-8');
  });
  /** body { name, store?, comment?, text } (text snippet) | { name, store?, fromCanvas, seg } (a pad segment) | { name, store?, sbml } */
  wsRoute('POST', '\\/snippets', async (req, res, m) => {
    const b = await readJSONBody(req), a = actorOf(req, b), w = accessNeed(a, m[1], 'sync/write'), st = storeOf(a, b.store), name = String(b.name || '').trim();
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
    const a = actorOf(req, null), w = accessNeed(a, m[1], 'sync/write'), st = storeOf(a, query(req).get('store')), name = decodeURIComponent(m[2]);
    if (!SNIP.test(name)) throw bad('bad snippet name');
    unlinkQuiet(path.join(storeDir(w, st), name + '.sbml'));
    send(res, 200, { ok: true });
  });
  /** instance store: small JSON documents per instance (clipboards, templates, desktop settings) */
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

  /* ---------------- workspace chat: channels ----------------
   * A workspace has any number of channels; any member may open one. A channel is a skbd-session data entry
   * (<name>.sbml, kind "chat-channel"): a <channel> header line, then one <m> line per message. Sending a message is a
   * commit of that entry (approval -> validSyncHead -> a new version whose diff is the appended line), so history,
   * diff and undo work as for any entry.
   *   - A channel may be linked to a folder: its entry lives there, uploaded files become entries in that folder, and
   *     an embedded entry from inside the folder is referenced as is, one from outside gets a named entry reference in
   *     the folder. Unlinked channels live in the root's chat/ folder, which is wspc-public by default.
   *   - Protection: the channel entry's permission mode (allowlist / blocklist, set by the instance that opened it,
   *     whatever its context id) and an optional password (salted scrypt in the header). Uploaded files take the
   *     channel's mode.
   *   - Hiding: the current participants (contexts seen in the last minute) vote; more than half hides the channel
   *     (open or hidden, only sys/destructive deletes it for good). The root and sys/destructive see hidden channels.
   *   - Every entry into a channel gets a fresh random context id; the same user (instance, or "root") never gets the
   *     same id twice within 24 hours (oldCtxId buffer <data>/wspc/chat-ctx.json, user -> [[id, issuedAt]]).
   *     Messages show [nick-instance:ctx].
   *   - Embedded entries need read access: a participant without it gets the file as { denied: true } and cannot fetch it.
   * Clients read by long polling (GET .../chat/<channel>?after=<seq>&wait=1, answered on news or after 25 s).
   */
  const CTX_TTL = 24 * 3600 * 1000, CHAT_WAIT = 25000, CHAT_IDLE = 60000;
  const CHAT_KINDS = { txt: 'text', text: 'text', md: 'markdown', markdown: 'markdown', sbml: 'sbml', skbd: 'skbd', png: 'image', jpg: 'image', jpeg: 'image', webp: 'image' };
  const NICK_RE = /^[^\x00-\x1f\[\]:<>]{1,24}$/u;
  const CTX_FILE = path.join(WS_DIR, 'chat-ctx.json');
  const chans = new Map(); // channel entry id -> { ctxs: Map(ctx -> { user, nick, joined, seen }), waiters: Set, votes: Set, cache }
  let oldCtx = null;
  const chanState = cid => chans.get(cid) || (chans.set(cid, { ctxs: new Map(), waiters: new Set(), votes: new Set(), cache: null }), chans.get(cid));
  const chatChanged = cid => { const c = chans.get(cid); if (c) { c.cache = null; for (const fn of c.waiters) fn(); } };
  const isAdmin = a => !a.inst || a.wsOwner || a.caps.indexOf('sys/destructive') >= 0;
  const isChatDoc = body => /^\s*(<\?xml[^>]*\?>\s*)?<sbml[^>]*\bkind="chat-channel"/.test(body);
  const escLine = s => esc(s).replace(/\r/g, '&#13;').replace(/\n/g, '&#10;');
  function chatParse(body) {
    const r = X.parseXML(body);
    if (r.name !== 'sbml' || r.attrs.kind !== 'chat-channel') throw bad('not a chat channel document');
    const h = r.children.find(c => c.name === 'channel');
    if (!h || !h.attrs.name) throw bad('a chat channel document starts with <channel name=…/>');
    const msgs = r.children.filter(c => c.name === 'm').map(n => {
      const t = n.children.find(c => c.name === 't');
      return { seq: +n.attrs.seq || 0, t: +n.attrs.t || 0, sys: n.attrs.sys || undefined, nick: n.attrs.nick, inst: n.attrs.inst, ctx: n.attrs.ctx, format: n.attrs.format || 'text',
        text: t ? t.text : '', files: n.children.filter(c => c.name === 'f').map(f => ({ entry: f.attrs.entry, name: f.attrs.name, kind: f.attrs.kind, ref: f.attrs.ref || undefined, up: f.attrs.up === '1', size: +f.attrs.size || 0 })) };
    });
    return { head: h.attrs, msgs };
  }
  const headLine = h => `  <channel${attrs(h)}/>`;
  function msgLine(m) {
    const inner = (m.text ? `<t>${escLine(m.text)}</t>` : '') + (m.files || []).map(f => `<f${attrs({ entry: f.entry, name: f.name, kind: f.kind, ref: f.ref, up: f.up ? '1' : null, size: f.size })}/>`).join('');
    const at = attrs({ seq: m.seq, t: m.t, sys: m.sys, nick: m.nick, inst: m.inst, ctx: m.ctx, format: m.sys ? null : m.format });
    return inner ? `  <m${at}>${inner}</m>` : `  <m${at}/>`;
  }
  const newChannelBody = h => sbmlDoc('chat-channel', headLine(h));
  const withHead = (body, h) => body.replace(/^ {2}<channel\b[^\n]*\/>$/m, headLine(h));
  const withMsg = (body, m) => body.replace(/<\/sbml>\s*$/, msgLine(m) + '\n</sbml>\n');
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
  /** the root's chat/ folder (wspc-public unless someone changed it) */
  function ensureChatFolder(w) {
    const list = folders(w.id), f = list.find(x => x.chat === true);
    if (f) return f;
    const nf = makeFolder(w.id, 'chat', 'root', null, { by: 'root', chat: true, perm: 'wspc-public', plist: '', pcaps: DEF_GRANT.join(',') });
    migrateOldChat(w, nf);
    return nf;
  }
  /** the earlier single-channel log (<ws>/chat/log.jsonl) becomes the channel "general" */
  function migrateOldChat(w, folder) {
    const log = path.join(wsDir(w.id), 'chat', 'log.jsonl');
    if (!fs.existsSync(log)) return;
    let body = newChannelBody({ name: 'general', by: 'root', created: now() });
    for (const l of fs.readFileSync(log, 'utf8').split('\n').filter(Boolean)) {
      let m; try { m = JSON.parse(l); } catch (e) { continue; }
      const files = (m.files || []).map(f => `[${f.name}]`).join(' ');
      body = withMsg(body, { seq: m.seq, t: m.t, sys: m.sys, nick: m.nick, inst: m.inst, ctx: m.ctx, format: m.format, text: (m.text || '') + (files ? (m.text ? '\n' : '') + files : '') });
    }
    createEntry(w, { inst: null, scope: ['*'], caps: [] }, { folder: folder.id, type: 'data', ext: 'sbml', name: 'general', body, chat: true });
    fs.renameSync(log, log + '.migrated');
  }
  function channels(w) {
    const list = folders(w.id), out = [];
    for (const f of list) {
      const d = path.join(folderDir(w.id, f.id), 'entries');
      if (fs.existsSync(d)) for (const eid of fs.readdirSync(d)) { let m; try { m = readMeta(path.join(d, eid)); } catch (e) { continue; } if (m.chat === 'channel') out.push({ e: { ws: w.id, fid: f.id, dir: path.join(d, eid), meta: m }, list }); }
    }
    return out;
  }
  function channelOf(a, w, cid, write) {
    const e = entryOf(cid);
    if (e.ws !== w.id || e.meta.chat !== 'channel') throw bad('no such channel', 'not-found');
    const list = folders(w.id);
    if (e.meta.hidden === '1' && !isAdmin(a)) throw bad('this channel is hidden', 'gone');
    if (!canUse(a, w, list, e.fid, e.meta, !!write)) throw bad('this channel is not open to instance ' + a.inst, 'forbidden');
    return { e, list };
  }
  function parsed(e) {
    const c = chanState(e.meta.id);
    if (!c.cache || c.cache.stamp !== e.meta.stamp) c.cache = Object.assign({ stamp: e.meta.stamp }, chatParse(headBody(e)));
    return c.cache;
  }
  function chanInfo(a, w, e, list) {
    const p = parsed(e), c = chanState(e.meta.id), h = p.head;
    return { id: e.meta.id, name: h.name, by: h.by, created: +h.created || e.meta.created, folder: e.fid, linked: h.folder ? true : false, hidden: e.meta.hidden === '1', password: !!h.pwhash,
      notation: entryNotation(w.name, list, e.fid, e.meta), perm: permOut(list, e.fid, e.meta), messages: p.msgs.length, online: online(c).length, writable: canUse(a, w, list, e.fid, e.meta, true) };
  }
  /** a system commit of the channel entry: approval first, retried while another commit holds validSyncHead */
  async function chanCommit(cid, a, edit, message) {
    for (let k = 0; k < 6; k++) {
      const e = entryOf(cid), cur = headBody(e), next = edit(cur, chatParse(cur), e);
      if (next == null) return { e, skipped: true };
      const ap = issueApproval(e, e.meta.stamp, a);
      try { const r = withApproval(e, a, ap.id, () => commitEntry(e, a, { stamp: e.meta.stamp, replace: next, message })); chatChanged(cid); return Object.assign({ e }, r); }
      catch (err) { if (err.code !== 'approval' && err.code !== 'behind') throw err; await new Promise(r => setTimeout(r, 60 * (k + 1))); }
    }
    throw bad('the channel is busy (another commit holds its turn); try again', 'conflict');
  }
  const post = (cid, a, m) => chanCommit(cid, a, (cur, p) => withMsg(cur, Object.assign({ seq: (p.msgs.length ? p.msgs[p.msgs.length - 1].seq : 0) + 1, t: now() }, m)), m.sys ? m.sys : 'message');
  const online = c => { const t = now(); return [...c.ctxs.entries()].filter(([, x]) => t - x.seen < CHAT_IDLE).map(([id, x]) => ({ ctx: id, nick: x.nick, inst: x.user })); };
  function chatCtx(a, c, id) {
    const x = c.ctxs.get(String(id || ''));
    if (!x) throw bad('this chat context has ended; enter the channel again', 'gone');
    if (x.user !== who(a)) throw bad('the chat context belongs to another instance', 'forbidden');
    x.seen = now();
    return x;
  }
  const pwHash = (pw, salt) => crypto.scryptSync(String(pw), salt, 32).toString('hex');
  /** what a viewer may see of a message's files: entries it cannot read are { denied: true, kind } only */
  function viewFiles(a, w, files) {
    return (files || []).map(f => {
      let ok = false;
      try { const t = entryOf(f.entry); ok = t.ws === w.id && canUse(a, w, folders(w.id), t.fid, t.meta, false) && !(t.meta.chat === 'channel'); } catch (e) { ok = false; }
      return ok ? f : { denied: true, kind: f.kind };
    });
  }
  const view = (a, w, m) => (m.files && m.files.length ? Object.assign({}, m, { files: viewFiles(a, w, m.files) }) : m);
  const chanMine = (a, e, h) => !a.inst || a.wsOwner || a.inst === (h.by || e.meta.by);

  wsRoute('GET', '\\/chat\\/channels', (req, res, m) => {
    const a = actorOf(req, null), w = access(a, m[1]);
    ensureChatFolder(w);
    send(res, 200, channels(w).filter(({ e, list }) => (e.meta.hidden !== '1' || isAdmin(a)) && canUse(a, w, list, e.fid, e.meta, false)).map(({ e, list }) => chanInfo(a, w, e, list)));
  });
  /** open a channel: { name, folder?: id | fd:… (linked), password?, perm?, list? } — any member */
  wsRoute('POST', '\\/chat\\/channels', async (req, res, m) => {
    const b = await readJSONBody(req), a = actorOf(req, b), w = access(a, m[1]), name = String(b.name || '').trim();
    if (!NAME_RE.test(name) || name.length > 60) throw bad('a channel name is 1-60 characters without / \\ or control characters');
    const chat = ensureChatFolder(w), list = folders(w.id);
    let fid = chat.id, linked = null;
    if (b.folder) {
      fid = /^(fd|ws):/.test(b.folder) ? resolveName(b.folder).id : String(b.folder);
      if (fid === w.id) fid = 'root';
      folderOf(w.id, fid);
      if (!mayDo(a, w, list, fid, null, 'sys/canvas') && !mayDo(a, w, list, fid, null, 'sync/write')) throw bad('the folder is not open to instance ' + a.inst + ' for a channel', 'forbidden');
      linked = fid;
    }
    if (channels(w).some(x => x.e.fid === fid && x.e.meta.name === name)) throw bad(`a channel named ${name} already exists there`, 'conflict');
    const h = { name, by: who(a), created: now(), folder: linked };
    if (b.password) { h.pwsalt = crypto.randomBytes(12).toString('hex'); h.pwhash = pwHash(b.password, h.pwsalt); }
    const body = { folder: fid, type: 'data', ext: 'sbml', name, body: newChannelBody(h), chat: true };
    if (b.perm) { body.perm = b.perm; body.list = b.list; body.caps = b.caps; }
    const e = createEntry(w, a, body);
    if (h.pwhash) { e.meta.pw = '1'; writeMeta(e.dir, e.meta); }
    send(res, 201, chanInfo(a, w, e, folders(w.id)));
  });
  const cRoute = (method, sub, fn) => wsRoute(method, '\\/chat\\/(e[0-9a-f]{10})' + sub, async (req, res, m) => {
    const b = method === 'GET' || method === 'DELETE' ? {} : await readJSONBody(req), a = actorOf(req, b), w = access(a, m[1]);
    return fn(req, res, { a, w, b, cid: m[2], q: query(req) });
  });
  cRoute('POST', '\\/join', async (req, res, { a, w, b, cid }) => {
    const { e } = channelOf(a, w, cid, false), h = parsed(e).head, c = chanState(cid);
    const nick = String(b.nick || '').trim();
    if (!NICK_RE.test(nick)) throw bad('a nickname is 1-24 characters, without [ ] : < > or control characters');
    if (h.pwhash && !chanMine(a, e, h) && pwHash(b.password || '', h.pwsalt) !== h.pwhash) throw bad('wrong channel password', 'forbidden');
    const t = now();
    for (const [id, x] of c.ctxs) if (t - x.seen > 10 * CHAT_IDLE) c.ctxs.delete(id); // contexts abandoned without leaving
    const ctx = issueCtx(who(a));
    c.ctxs.set(ctx, { user: who(a), nick, joined: t, seen: t });
    const r = await post(cid, a, { sys: 'join', nick, inst: who(a), ctx });
    send(res, 201, { ctx, nick, inst: who(a), channel: cid, seq: chatParse(headBody(r.e)).msgs.slice(-1)[0].seq, writable: canUse(a, w, folders(w.id), e.fid, e.meta, true) });
  });
  cRoute('POST', '\\/leave', async (req, res, { a, b, cid }) => {
    const c = chanState(cid), x = c.ctxs.get(String(b.ctx || ''));
    if (x && x.user === who(a)) { c.ctxs.delete(String(b.ctx)); c.votes.delete(String(b.ctx)); try { await post(cid, a, { sys: 'leave', nick: x.nick, inst: x.user, ctx: String(b.ctx) }); } catch (e) { /* channel gone */ } }
    send(res, 200, { ok: true });
  });
  cRoute('GET', '', async (req, res, { a, w, cid, q }) => {
    let { e } = channelOf(a, w, cid, false);
    const c = chanState(cid), after = Math.max(0, parseInt(q.get('after'), 10) || 0), ctx = q.get('ctx');
    if (ctx) chatCtx(a, c, ctx);
    const h0 = parsed(e).head;
    if (h0.pwhash && !chanMine(a, e, h0) && !ctx) throw bad('join the password-protected channel first (ctx)', 'forbidden');
    const pick = () => {
      let cur; try { cur = entryOf(cid); } catch (err) { return { gone: true, seq: 0, messages: [], online: [] }; }
      const p = parsed(cur), last = p.msgs.length ? p.msgs[p.msgs.length - 1].seq : 0;
      return { seq: last, hidden: cur.meta.hidden === '1', votes: c.votes.size, messages: p.msgs.filter(x => x.seq > after).slice(after ? -2000 : -100).map(x => view(a, w, x)), online: online(c), info: chanInfo(a, w, cur, folders(w.id)) };
    };
    const lastSeq = () => { const p = parsed(e); return p.msgs.length ? p.msgs[p.msgs.length - 1].seq : 0; };
    if (lastSeq() > after || q.get('wait') !== '1') return send(res, 200, pick());
    await new Promise(resolve => {
      const done = () => { clearTimeout(timer); c.waiters.delete(done); resolve(); };
      const timer = setTimeout(done, CHAT_WAIT);
      c.waiters.add(done); req.on('close', done);
    });
    if (!res.writableEnded && !res.destroyed) send(res, 200, pick());
  });
  /** { ctx, text, format, files: [{ name, text | b64 }], entries: [eid | en:…] } — a commit of the channel entry */
  cRoute('POST', '\\/messages', async (req, res, { a, w, b, cid }) => {
    const { e, list } = channelOf(a, w, cid, true), c = chanState(cid), x = chatCtx(a, c, b.ctx), h = parsed(e).head;
    const text = String(b.text || ''), format = b.format === 'markdown' ? 'markdown' : 'text';
    if (text.length > 20000) throw bad('a message is at most 20000 characters');
    const ups = Array.isArray(b.files) ? b.files : [], embeds = Array.isArray(b.entries) ? b.entries : [];
    if (ups.length + embeds.length > 5) throw bad('at most 5 files per message');
    if (!text.trim() && !ups.length && !embeds.length) throw bad('empty message');
    const F = e.fid, inside = fid => F === 'root' || fid === F || chainOf(list, fid).indexOf(F) >= 0;
    const chanPerm = e.meta.perm && e.meta.perm !== 'inherit' ? { perm: e.meta.perm, list: permList(e.meta.plist), caps: e.meta.pcaps === 'none' ? [] : e.meta.pcaps ? grantList(e.meta.pcaps) : undefined } : {};
    const sys = { inst: null, scope: ['*'], caps: [] }, files = [], made = [];
    // check everything before creating anything
    const plan = ups.map(f => {
      const name = String(f.name || '').trim(), ext = ((/\.([A-Za-z0-9]+)$/.exec(name) || [])[1] || '').toLowerCase(), kind = CHAT_KINDS[ext];
      if (!NAME_RE.test(name) || !kind) throw bad(`cannot embed ${name || 'a file without a name'}: text, markdown, sbml, skbd or an image (png, jpg, webp)`);
      const body = kind === 'image' ? String(f.b64 || '') : String(f.text || '');
      if (!body.length) throw bad(name + ' is empty');
      if (body.length > 6 * 1024 * 1024) throw bad(name + ' is over 4 MiB');
      const type = kind === 'image' ? 'image' : kind === 'markdown' ? 'markdown' : kind === 'text' ? 'text' : 'data';
      const eext = type === 'text' ? 'txt' : ext;
      validate(type, eext, body);
      return { name, kind, type, ext: eext, body, base: name.replace(/\.[^.]+$/, '') || name };
    });
    const refs = embeds.map(id => {
      const t = entryOf(/^(en):/.test(String(id)) ? resolveName(id).id : String(id));
      if (t.ws !== w.id || !canUse(a, w, list, t.fid, t.meta, false)) throw bad('you cannot embed an entry you cannot read: ' + id, 'forbidden');
      if (t.meta.chat === 'channel') throw bad('a channel cannot be embedded');
      return t;
    });
    for (const p of plan) { const ne = createEntry(w, Object.assign({}, sys, { inst: a.inst }), Object.assign({ folder: F, type: p.type, ext: p.ext, name: p.base, body: p.type === 'image' ? undefined : p.body, b64: p.type === 'image' ? p.body : undefined }, chanPerm)); made.push(ne.meta.id); files.push({ entry: ne.meta.id, name: p.name, kind: p.kind, up: true, size: ne.meta.size }); }
    for (const t of refs) {
      const kind = t.meta.type === 'cloudobj' ? 'cloud' : t.meta.type === 'image' ? 'image' : t.meta.type === 'markdown' ? 'markdown' : t.meta.type === 'text' ? 'text' : (t.meta.type === 'data' || t.meta.type === 'canvas') ? (t.meta.ext === 'skbd' ? 'skbd' : 'sbml') : 'entry';
      const f = { entry: t.meta.id, name: `${t.meta.name}.${t.meta.ext}`, kind, size: t.meta.size };
      if (!inside(t.fid)) { const r = createEntry(w, Object.assign({}, sys, { inst: a.inst }), Object.assign({ folder: F, type: 'entryref', name: t.meta.name, workspace: w.id, entry: t.meta.id, title: t.meta.name }, chanPerm)); f.ref = r.meta.id; made.push(r.meta.id); }
      files.push(f);
    }
    try {
      const r = await post(cid, a, { nick: x.nick, inst: x.user, ctx: String(b.ctx), format, text, files });
      const last = chatParse(headBody(r.e)).msgs.slice(-1)[0];
      send(res, 201, view(a, w, last));
    } catch (err) { for (const id of made) try { removeEntry(entryOf(id)); } catch (e2) { /* already gone */ } throw err; }
  });
  /** hide vote from a participant; more than half of the current participants hides the channel */
  cRoute('POST', '\\/hide', async (req, res, { a, w, b, cid }) => {
    const { e } = channelOf(a, w, cid, false), c = chanState(cid), x = chatCtx(a, c, b.ctx);
    c.votes.add(String(b.ctx));
    const here = online(c).map(o => o.ctx), votes = here.filter(id => c.votes.has(id)).length;
    let hidden = false;
    if (votes * 2 > here.length) {
      await post(cid, a, { sys: 'hidden', nick: x.nick, inst: x.user, ctx: String(b.ctx) });
      const cur = entryOf(cid); cur.meta.hidden = '1'; writeMeta(cur.dir, cur.meta); c.votes.clear(); chatChanged(cid); hidden = true;
    } else chatChanged(cid);
    send(res, 200, { votes, participants: here.length, needed: Math.floor(here.length / 2) + 1, hidden });
    void e;
  });
  cRoute('POST', '\\/unhide', (req, res, { a, w, cid }) => {
    if (!isAdmin(a)) throw bad('only the root or sys/destructive brings a hidden channel back', 'forbidden');
    const { e } = channelOf(a, w, cid, false);
    e.meta.hidden = ''; writeMeta(e.dir, e.meta); chatChanged(cid);
    send(res, 200, { ok: true });
  });
  /** delete for good (open or hidden): sys/destructive only */
  cRoute('DELETE', '', (req, res, { a, w, cid }) => {
    need(a, 'sys/destructive');
    const e = entryOf(cid);
    if (e.ws !== w.id || e.meta.chat !== 'channel') throw bad('no such channel', 'not-found');
    removeEntry(e); chatChanged(cid); chans.delete(cid);
    send(res, 200, { ok: true });
  });
  /** allowlist / blocklist through the channel entry's permission mode; the opening instance (any context) or the root */
  cRoute('POST', '\\/perm', (req, res, { a, w, b, cid }) => {
    const e = entryOf(cid);
    if (e.ws !== w.id || e.meta.chat !== 'channel') throw bad('no such channel', 'not-found');
    const h = parsed(e).head;
    if (!chanMine(a, e, h)) throw bad('only the instance that opened the channel (or the root) sets its lists', 'forbidden');
    const list = folders(w.id), out = setEntryPerm(e, b.perm, b.list, list, b.caps);
    // files uploaded to the channel follow its mode
    for (const m2 of parsed(e).msgs) for (const f of m2.files || []) if (f.up || f.ref) { try { const t = entryOf(f.ref || f.entry); if (t.fid === e.fid || f.up) setEntryPerm(t, b.perm, b.list, list, b.caps); } catch (err) { /* removed */ } }
    chatChanged(cid);
    send(res, 200, out);
  });
  /** { password | null } — the opening instance or the root */
  cRoute('POST', '\\/password', async (req, res, { a, w, b, cid }) => {
    const e = entryOf(cid);
    if (e.ws !== w.id || e.meta.chat !== 'channel') throw bad('no such channel', 'not-found');
    if (!chanMine(a, e, parsed(e).head)) throw bad('only the instance that opened the channel (or the root) sets its password', 'forbidden');
    await chanCommit(cid, a, (cur, p) => {
      const h = Object.assign({}, p.head); delete h.pwsalt; delete h.pwhash;
      if (b.password) { h.pwsalt = crypto.randomBytes(12).toString('hex'); h.pwhash = pwHash(b.password, h.pwsalt); }
      return withHead(cur, h);
    }, b.password ? 'password set' : 'password removed');
    const cur = entryOf(cid); cur.meta.pw = b.password ? '1' : ''; writeMeta(cur.dir, cur.meta);
    send(res, 200, { password: !!b.password });
  });

  /* ---------------- the modern dashboard hub's grid desktops (shared/desktop.js) ----------------
   * The desktop folder: a folder named "desktop" under the root folder, marked desktop: true (made when the first
   * desktop is; a root-level folder of that name already there is taken as it). Each desktop is one entry of it —
   * type data, .skbd, meta.desktop = 'layout' — holding the layout document. Layouts are written atomically and keep
   * no history (like the ccws vault); approval, commit, pad and moving them out are refused (eRoute). The entries
   * placed on a desktop are ordinary entries of the same folder, moved or forked there by the hub.
   *   GET  ws/<ws>/desktops            { folder: { id, mayCreate } | null, desktops: [{ id, name, writable, doc }] }
   *   POST ws/<ws>/desktops { name, cols?, rows? }   a new desktop (and the folder, the first time)
   *   POST ws/<ws>/desktops/<eid> { doc, base?, name? }   save a layout; base = the savedAt it was read at (409 when it
   *                                    changed since); name renames the desktop (entry and document)
   * Deleting a desktop is deleting its entry (DELETE ws/<ws>/entries/<eid>, sys/destructive).
   * The flat dashboard's widget desktops: the same layouts in desktop/flat/ — a folder "flat" in the desktop folder,
   * marked desktop: 'flat' (made with the first one; both keep their name and place) — holding widgets only
   * (DK.check widgetsOnly). Ask for them with ?space=flat (GET) or space: 'flat' (POST …/desktops); saving a layout
   * there checks it widgets-only. */
  const desktopFolder = w => folders(w.id).find(f => f.desktop === true) || null;
  const flatFolder = w => { const d = desktopFolder(w); return d ? folders(w.id).find(f => f.parent === d.id && (f.desktop === 'flat' || (f.name === 'flat' && !f.desktop))) || null : null; };
  function ensureFlatFolder(w, a) {
    const d = ensureDesktopFolder(w, a), have = flatFolder(w);
    if (have) { if (have.desktop !== 'flat') { have.desktop = 'flat'; writeAtomic(path.join(folderDir(w.id, have.id), 'folder.json'), JSON.stringify(have)); } return have; }
    mayFolder(a, w, folders(w.id), d.id, 'sys/canvas', 'create the flat dashboard\'s folder in it');
    return makeFolder(w.id, 'flat', d.id, null, { by: who(a), desktop: 'flat' });
  }
  const isFlat = b => b && b.space === 'flat';
  function ensureDesktopFolder(w, a) {
    const have = desktopFolder(w);
    if (have) return have;
    const list = folders(w.id);
    mayFolder(a, w, list, 'root', 'sys/canvas', 'create the desktop folder in it');
    const named = list.find(f => f.parent === 'root' && f.name === 'desktop' && !f.chat && !f.ccws && !f.odcs);
    if (named) { named.desktop = true; writeAtomic(path.join(folderDir(w.id, named.id), 'folder.json'), JSON.stringify(named)); return named; }
    return makeFolder(w.id, 'desktop', 'root', null, { by: who(a), desktop: true });
  }
  /** the layouts of the desktop folder that the actor may read, in their order */
  function desktopsOf(a, w, f) {
    const flat = f.desktop === 'flat';
    const list = folders(w.id), dir = path.join(folderDir(w.id, f.id), 'entries'), out = [];
    if (!fs.existsSync(dir)) return out;
    for (const eid of fs.readdirSync(dir)) {
      let meta; try { meta = readMeta(path.join(dir, eid)); } catch (e) { continue; }
      if (meta.desktop !== 'layout' || !canUse(a, w, list, f.id, meta, false)) continue;
      let doc; try { doc = DK.decode(fs.readFileSync(path.join(dir, eid, 'content.' + meta.ext), 'utf8'), { widgetsOnly: flat }); } catch (e) { continue; } // a broken file is left to the explorer
      out.push({ id: eid, name: meta.name, created: meta.created, writable: canUse(a, w, list, f.id, meta, true), doc });
    }
    return out.sort((x, y) => (x.doc.desktop.order - y.doc.desktop.order) || (x.created - y.created));
  }
  const MAX_LAYOUT = 2 * 1024 * 1024;
  function writeLayout(e, doc, flat) {
    const body = DK.encode(doc, { widgetsOnly: !!flat });
    if (Buffer.byteLength(body) > MAX_LAYOUT) throw bad('a desktop layout holds at most 2 MiB', 'too-large');
    writeAtomic(contentFile(e), body); writeAtomic(verFile(e, 0, 'snap'), body);
    Object.assign(e.meta, { size: Buffer.byteLength(body), updated: now() }); writeMeta(e.dir, e.meta);
  }
  wsRoute('GET', '\\/desktops', (req, res, m) => {
    const a = actorOf(req, null), w = access(a, m[1]), flat = /[?&]space=flat(&|$)/.test(req.url || ''), list = folders(w.id);
    const f = flat ? flatFolder(w) : desktopFolder(w);
    if (!f) { const up = flat && desktopFolder(w); return send(res, 200, { folder: null, mayCreate: mayDo(a, w, list, up ? up.id : 'root', null, 'sys/canvas'), desktops: [] }); }
    send(res, 200, { folder: { id: f.id, name: f.name }, mayCreate: mayDo(a, w, list, f.id, null, 'sys/canvas'), desktops: desktopsOf(a, w, f) });
  });
  wsRoute('POST', '\\/desktops', async (req, res, m) => {
    const b = await readJSONBody(req), a = actorOf(req, b), w = access(a, m[1]);
    const f = isFlat(b) ? ensureFlatFolder(w, a) : ensureDesktopFolder(w, a);
    mayFolder(a, w, folders(w.id), f.id, 'sys/canvas', 'add a desktop to it');
    const have = desktopsOf(a, w, f), taken = entryNames(w.id, f.id);
    const name = String(b.name || '').trim() || `desktop ${have.length + 1}`;
    if (!NAME_RE.test(name) || name.length > 120) throw bad('bad desktop name');
    const grid = DK.gridFor();
    if (b.cols != null) grid.cols = b.cols;
    if (b.rows != null) grid.rows = b.rows;
    const doc = DK.blank(name, have.reduce((o, d) => Math.max(o, d.doc.desktop.order + 1), 0), grid);
    const e = createEntry(w, a, { folder: f.id, type: 'data', ext: 'skbd', name: freeName(name, taken, n => `${n}.skbd`), body: DK.encode(doc, { widgetsOnly: isFlat(b) }) });
    e.meta.desktop = 'layout'; writeMeta(e.dir, e.meta);
    send(res, 201, { folder: { id: f.id, name: f.name }, desktop: { id: e.meta.id, name: e.meta.name, created: e.meta.created, writable: true, doc } });
  });
  wsRoute('POST', '\\/desktops\\/(e[0-9a-f]{10})', async (req, res, m) => {
    const b = await readJSONBody(req), a = actorOf(req, b), w = access(a, m[1]), e = entryOf(m[2]), list = folders(w.id);
    if (e.ws !== w.id || e.meta.desktop !== 'layout') throw bad('no such desktop in this workspace', 'not-found');
    if (!canUse(a, w, list, e.fid, e.meta, true)) throw bad(`desktop ${e.meta.name} is not open to instance ${a.inst} for changes`, 'forbidden');
    const home = list.find(f => f.id === e.fid), flat = !!home && home.desktop === 'flat'; // the flat dashboard's: widgets only
    const cur = DK.decode(fs.readFileSync(contentFile(e), 'utf8'));
    if (b.base != null && b.base !== cur.savedAt) throw bad(`behind: desktop ${e.meta.name} was saved since (${cur.savedAt})`, 'behind');
    const doc = b.doc != null ? b.doc : cur;
    if (b.name != null) {
      const n = String(b.name).trim();
      if (!NAME_RE.test(n) || n.length > 120) throw bad('bad desktop name');
      mayEntry(a, w, list, e, 'sys/canvas', 'rename it');
      e.meta.name = n;
      if (doc && doc.desktop) doc.desktop.name = n;
    }
    try { DK.check(doc, { widgetsOnly: flat }); } catch (err) { throw bad('invalid desktop: ' + err.message); }
    doc.savedAt = Math.max(now(), (cur.savedAt || 0) + 1); // always moves on, so a base read before this save is behind
    writeLayout(e, doc, flat);
    send(res, 200, { id: e.meta.id, name: e.meta.name, savedAt: doc.savedAt });
  });

  /* ---------------- pages and static files ---------------- */
  const WEB = path.join(ROOT, 'wspc', 'web');
  const page = (req, res, code) => {
    if (code && !instances[code]) return html(res, 404, instancePage(`instance ${code} does not exist or has ended.`));
    if (!ctx.gate(req, res, code)) return; // gas2-mdl: the logon / start screen when it is due
    let body = fs.readFileSync(path.join(WEB, 'index.html'), 'utf8');
    if (code) body = body.replace('href="/wspc/manifest.webmanifest"', `href="/${code}/wspc/manifest.webmanifest"`); // each instance is its own app
    send(res, 200, body, 'text/html; charset=utf-8');
  };
  route('GET', /^\/wspc\/?$/, (req, res) => page(req, res, null));
  route('GET', /^\/([a-z]+\d{4})\/wspc\/?$/, (req, res, m) => page(req, res, m[1]));

  /* ---------------- installable app (PWA): manifest, service worker, icons ----------------
   * Per page (/wspc, /<code>/wspc): its own manifest (id, start_url and scope = the page) and service worker (sw.js
   * next to it, allowed the page's scope), so the root and each instance install as separate apps. They hold nothing
   * private and browsers fetch the manifest without cookies, so they are served without a login, like the scripts. */
  const PWA_THEME = '#2c4f8c', PWA_BG = '#142644';
  const pwaManifest = code => {
    const base = (code ? '/' + code : '') + '/wspc';
    return {
      id: base, name: code ? `wspc-web · ${code}` : 'wspc-web', short_name: code ? `wspc ${code}` : 'wspc',
      description: 'sboard 워크스페이스 (wspc-web)', lang: 'ko', dir: 'ltr',
      start_url: base, scope: base, display: 'standalone', orientation: 'any',
      background_color: PWA_BG, theme_color: PWA_THEME,
      icons: [
        { src: '/wspc/web/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: '/wspc/web/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
        { src: '/wspc/web/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      ],
    };
  };
  const pwaRoutes = (re, codeOf) => {
    route('GET', new RegExp(re + 'manifest\\.webmanifest$'), (req, res, m) => {
      const code = codeOf(m);
      if (code && !instances[code]) return send(res, 404, 'not found');
      send(res, 200, JSON.stringify(pwaManifest(code)), 'application/manifest+json; charset=utf-8');
    });
    route('GET', new RegExp(re + 'sw\\.js$'), (req, res, m) => {
      const code = codeOf(m);
      if (code && !instances[code]) return send(res, 404, 'not found');
      res.setHeader('Service-Worker-Allowed', (code ? '/' + code : '') + '/wspc');
      send(res, 200, fs.readFileSync(path.join(WEB, 'sw.js'), 'utf8'), 'text/javascript; charset=utf-8');
    });
  };
  pwaRoutes('^\\/wspc\\/', () => null);
  pwaRoutes('^\\/([a-z]+\\d{4})\\/wspc\\/', m => m[1]);
  route('GET', /^\/wspc\/web\/icons\/([a-z0-9-]+)\.png$/, (req, res, m) => {
    const f = path.join(WEB, 'icons', m[1] + '.png');
    if (!fs.existsSync(f)) return send(res, 404, 'not found');
    const data = fs.readFileSync(f);
    res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': data.length, 'Cache-Control': 'public, max-age=86400', 'X-Content-Type-Options': 'nosniff' });
    res.end(data);
  });
  // the flat dashboard's picture themes: food (tools/make-food.js, wspc/web/food/<name>.png) and scenes — the garden and
  // the palaces (tools/make-scenes.js, wspc/web/scene/<name>.png)
  route('GET', /^\/wspc\/web\/(food|scene)\/([a-z0-9-]+)\.png$/, (req, res, m) => {
    const f = path.join(WEB, m[1], m[2] + '.png');
    if (!fs.existsSync(f)) return send(res, 404, 'not found');
    const data = fs.readFileSync(f);
    res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': data.length, 'Cache-Control': 'public, max-age=86400', 'X-Content-Type-Options': 'nosniff' });
    res.end(data);
  });
  const STATIC = { js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8' };
  route('GET', /^\/wspc\/web\/([a-z-]+)\.(js|css)$/, (req, res, m) => {
    const f = path.join(WEB, `${m[1]}.${m[2]}`);
    if (!fs.existsSync(f)) return send(res, 404, 'not found');
    send(res, 200, fs.readFileSync(f, 'utf8'), STATIC[m[2]]);
  });
  route('GET', /^\/wspc\/calc\.js$/, (req, res) => send(res, 200, fs.readFileSync(path.join(ROOT, 'client', 'calc.js'), 'utf8'), STATIC.js));

  /* ---------------- ccws-web: the 2-D virtual workspace on top of these workspaces (ccws/server.js) ---------------- */
  const ccwsApi = require('../ccws/server.js')(ctx, {
    listWs, loadWs, access, folders, makeFolder, folderDir, wsDir, readMeta, writeMeta, createEntry, entryOf, removeEntry, mayDo,
    contentFile, verFile, blankCanvasBody, chat: { chatParse, withMsg, newChannelBody, issueCtx, NICK_RE },
    cloudSettings: () => wsSettings(), // { cloudMin, cloudMax } as the root has set them now
  });

  /* ---------------- odcs-web: the desktop companion (odcs/server.js) ---------------- */
  require('../odcs/server.js')(ctx, { access, folders, makeFolder, folderDir, readMeta, writeMeta, createEntry, entryOf, contentFile, verFile });

  return {
    /** write every staged body now (server shutdown) */
    flush: () => { for (const id of Array.from(staged.keys())) { try { settleEntry(id); } catch (err) { console.error(`[wspc ${id}] final apply failed: ${err.message}`); } } },
    /** is k a scope unit (entry, folder, workspace)? */
    unitExists: k => !!locate(k) || !!folderHome(k) || listWs().indexOf(k) >= 0,
    /** a notation (ws: / fd: / en:) or id -> unit id (throws when unknown or ambiguous) */
    resolve: k => resolveName(k).id,
    /** role tags for the scope units: [{ id, kind, label }] */
    units: () => {
      if (!where) scanEntries();
      const out = [];
      for (const ws of listWs()) {
        const w = readJSON(path.join(wsDir(ws), 'workspace.json'), {}), list = folders(ws);
        out.push({ id: ws, kind: 'workspace', label: 'ws:' + w.name });
        for (const f of list) if (f.id !== 'root') out.push({ id: f.id, kind: 'folder', label: folderNotation(w.name, list, f) });
      }
      for (const [eid] of where) { let label = ''; try { label = notationOf(eid); } catch (e) { /* gone */ } out.push({ id: eid, kind: 'entry', label }); }
      return out;
    },
    within,
  };
};
