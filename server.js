#!/usr/bin/env node
/*
 * sboard output end — node.js server (no dependencies).
 * Stores every canvas, applies committed history, compacts history atomically,
 * keeps the temp buffer (current-state snapshot) and the front buffer shown on the display.
 *
 *   node server.js            PORT=8080  SB_DATA=./data
 *   node server.js --lan      also take connections from other devices on the network (SB_HOST=0.0.0.0, --host <addr>);
 *                             without it the server answers this computer only (127.0.0.1 and ::1)
 *   test overrides: SB_HIST_SIZE, SB_KEEP, SB_MAX_COMPRESS
 */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const core = require('./shared/core.js');
const raster = require('./shared/raster.js');
const exchange = require('./shared/exchange.js');
const makeFeed = require('./shared/feed.js');
require('./shared/ui.js'); // sboard colour themes: normTheme checks custom presets
const SBUI = globalThis.SBUI;
let gas2Api = null; // gas2-mdl, the greeter / authenticator screen (gas2/server.js), mounted below: { gate, page, drop }
const { SBError, STATUS, COMPACT_STEPS } = core;

const ROOT = __dirname;
const DATA = path.resolve(process.env.SB_DATA || path.join(ROOT, 'data'));
const PORT = +process.env.PORT || 8080;
const LIM = Object.assign({}, core.LIMITS);
if (process.env.SB_HIST_SIZE) LIM.HIST_SIZE = +process.env.SB_HIST_SIZE;
if (process.env.SB_KEEP) LIM.KEEP = +process.env.SB_KEEP;
if (process.env.SB_MAX_COMPRESS) LIM.MAX_COMPRESS = +process.env.SB_MAX_COMPRESS;

const CANVAS_DIR = path.join(DATA, 'canvases');
const SNIP_DIR = path.join(DATA, 'snippets');
fs.mkdirSync(CANVAS_DIR, { recursive: true });
fs.mkdirSync(SNIP_DIR, { recursive: true });

const ID_RE = /^[A-Za-z0-9_-]{1,40}(~\d{1,6})?$/;
const SRC_RE = /^[nd][0-9a-f]{16}$/;
const SNIP_RE = /^[A-Za-z0-9 _.-]{1,40}$/;

/* ---------------- fs helpers ---------------- */
function writeAtomic(file, data) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}
function readJSON(file, def) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return def; }
}
function readLines(file) {
  try { return fs.readFileSync(file, 'utf8').split('\n').filter(l => l.trim()); } catch (e) { return []; }
}
function unlinkQuiet(f) { try { fs.unlinkSync(f); } catch (e) { /* gone */ } }

/* ---------------- raster codec ---------------- */
function encodeRaster(r) {
  const raw = Buffer.from(r.data.buffer, r.data.byteOffset, r.data.byteLength);
  return core.blobPack(r.w, r.h, zlib.deflateSync(raw, { level: 6 }));
}
function decodeBlob(bytes) {
  const { w, h } = core.blobHeader(bytes);
  const raw = zlib.inflateSync(Buffer.from(bytes.buffer, bytes.byteOffset + 8, bytes.byteLength - 8));
  if (raw.length !== w * h * 4) throw new SBError('corrupt raster blob');
  return { w, h, data: new Uint8ClampedArray(raw.buffer, raw.byteOffset, raw.length) };
}

/* ---------------- settings / front buffer ---------------- */
const SETTINGS_FILE = path.join(DATA, 'settings.json');
const FRONT_FILE = path.join(DATA, 'front.json');
const CAPS = ['sync/read', 'sync/write', 'sys/segment', 'sys/canvas', 'sys/destructive'];
// instanceCaps = capabilities a new instance starts with (set from the root instance)
const settings = Object.assign({ autoFlip: true, sessionMode: false, instanceCaps: CAPS.filter(c => c !== 'sys/destructive') }, readJSON(SETTINGS_FILE, {}));
const saveSettings = () => writeAtomic(SETTINGS_FILE, JSON.stringify(settings));
/* custom colour-theme presets of the pad and display (shared/ui.js THEMES holds the built-in ones), shared by every
   screen of this server: [{ id, label, mood, accent, alter, secondary, point, creator, created }] */
const THEMES_FILE = path.join(DATA, 'themes.json');
const MAX_THEMES = 64;
const customThemes = (readJSON(THEMES_FILE, { presets: [] }).presets || []).filter(t => {
  try { SBUI.normTheme(t); return /^my-[a-z0-9-]+$/.test(t.id || ''); } catch (e) { return false; }
});
const saveThemes = () => writeAtomic(THEMES_FILE, JSON.stringify({ presets: customThemes }));

/* ---------------- input-end instances ----------------
 * The pad can run as several instances. Each non-root instance has a code (a food word + 4 digits) that is the last
 * part of its URL, e.g. /mango4821. The root instance (the bare base URL) has no code and is the only one whose flips
 * reach the display. Creating, ending and renaming instances is bookkeeping only — never part of a canvas history. */
const INST_FILE = path.join(DATA, 'instances.json');
const INST_RE = /^[a-z]+\d{4}$/;
const FOODS = ['apple', 'apricot', 'bagel', 'banana', 'barley', 'basil', 'bean', 'berry', 'biscuit', 'bread', 'brownie',
  'butter', 'cabbage', 'cake', 'candy', 'carrot', 'cashew', 'celery', 'cheese', 'cherry', 'chestnut', 'chili', 'cocoa',
  'coconut', 'cookie', 'corn', 'cracker', 'cream', 'cucumber', 'cupcake', 'curry', 'date', 'donut', 'dumpling', 'fig',
  'garlic', 'ginger', 'grape', 'guava', 'hazelnut', 'honey', 'jam', 'kale', 'kimchi', 'kiwi', 'leek', 'lemon', 'lentil',
  'lettuce', 'lime', 'lychee', 'mango', 'maple', 'melon', 'mochi', 'muffin', 'mushroom', 'noodle', 'nutmeg', 'oat',
  'olive', 'onion', 'orange', 'papaya', 'pancake', 'pasta', 'peach', 'peanut', 'pear', 'pepper', 'pickle', 'pie',
  'plum', 'popcorn', 'potato', 'pretzel', 'pudding', 'pumpkin', 'radish', 'raisin', 'ramen', 'rice', 'salmon', 'sesame',
  'soup', 'spinach', 'sushi', 'taco', 'tea', 'toast', 'tofu', 'tomato', 'truffle', 'tuna', 'waffle', 'walnut', 'yam', 'yogurt'];
const instances = readJSON(INST_FILE, {}); // code -> { name, created, caps, parent }
for (const code in instances) if (!Array.isArray(instances[code].caps)) instances[code].caps = settings.instanceCaps.slice();
const saveInstances = () => writeAtomic(INST_FILE, JSON.stringify(instances));
function createInstance(parent) {
  for (let i = 0; i < 1000; i++) {
    const code = FOODS[Math.floor(Math.random() * FOODS.length)] + String(Math.floor(Math.random() * 10000)).padStart(4, '0');
    if (instances[code]) continue; // unique among active instances
    instances[code] = { name: '', created: Date.now(), caps: settings.instanceCaps.slice(), parent: parent || null };
    saveInstances();
    return code;
  }
  throw new SBError('no free instance code');
}
/** Resolves the instance a request acts for: null = root; a code must belong to an active instance. */
function instanceOf(body) {
  const code = body && body.instance;
  if (code == null || code === '') return null;
  if (typeof code !== 'string' || !instances[code]) throw new SBError('instance ' + code + ' has ended', 'gone');
  return code;
}
const instInfo = code => ({ code, name: instances[code].name, created: instances[code].created, caps: instances[code].caps.slice(),
  protected: hasPassword(code), parent: parentOf(code), role: roleSpace(code) });

/* ---------------- passwords + sessions ----------------
 * An instance (the root one included, as "root") may have a password. Only a random salt and the scrypt hash of
 * salt+password are stored, one file per instance in data/cred/. Entering the pad (or any API call for it) then needs a
 * session cookie sb_<instance>, issued by POST /api/login. Sessions live in memory: a server restart asks again. */
const CRED_DIR = path.join(DATA, 'cred');
fs.mkdirSync(CRED_DIR, { recursive: true });
const credFile = who => path.join(CRED_DIR, who + '.json');
const hasPassword = who => fs.existsSync(credFile(who));
const hashPw = (pw, salt) => crypto.scryptSync(String(pw), salt, 32).toString('hex');
function setPassword(who, pw) {
  dropSessions(who);
  if (pw == null || pw === '') return unlinkQuiet(credFile(who));
  if (typeof pw !== 'string' || pw.length > 200) throw new SBError('bad password');
  const salt = crypto.randomBytes(16).toString('hex');
  writeAtomic(credFile(who), JSON.stringify({ algo: 'scrypt', salt, hash: hashPw(pw, salt) }));
}
function checkPassword(who, pw) {
  const c = readJSON(credFile(who), null);
  if (!c) return true;
  if (typeof pw !== 'string') return false;
  const a = Buffer.from(hashPw(pw, c.salt), 'hex'), b = Buffer.from(c.hash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
/* gas2-mdl login limit (gas2/limit.js): per instance and client address, windows of SB_LOGIN_SPAN ms (default 10 s)
 * counted from the first attempt, two password checks per window; each attempt over that is refused and disables one
 * more following window. A refusal is 429 (code "rate") with retryAfter (ms) and a Retry-After header; a wrong password
 * is 401 with left (attempts left in this window) and, when none are left, retryAfter (ms to the next window). */
const loginLimit = require('./gas2/limit.js').createLimiter({ span: Math.max(100, +process.env.SB_LOGIN_SPAN || 10000), per: 2 });
const clientOf = req => String((req.socket && req.socket.remoteAddress) || '').replace(/^::ffff:/, '');
const rateError = ms => Object.assign(new SBError(`too many password attempts: try again in ${Math.ceil(ms / 1000)} s`, 'rate'), { extra: { retryAfter: ms } });
/** checks a password under the limit: true, or the wrong-password error (401) to throw; a refusal throws 429 */
async function passwordTry(req, who, pw, msg) {
  if (!hasPassword(who)) return true;
  const key = who + '|' + clientOf(req), g = loginLimit.attempt(key);
  if (!g.ok) throw rateError(g.retryAfter);
  if (checkPassword(who, pw)) { loginLimit.success(key); return true; }
  await new Promise(r => setTimeout(r, 400));
  const wait = g.left ? '' : ` (no tries left: try again in ${Math.ceil(g.nextIn / 1000)} s)`;
  return Object.assign(new SBError((msg || 'wrong password') + wait, 'auth'), { extra: g.left ? { left: g.left } : { left: 0, retryAfter: g.nextIn } });
}
/* gas2-mdl: the root instance must have a password. Until it has one, gas2 asks for it (the setup screen) and nothing
 * else answers (403, code "setup"). SB_REQUIRE_ROOT_PW=0 turns this off (tests, a private dev server). */
const rootPwRequired = process.env.SB_REQUIRE_ROOT_PW !== '0';
const setupPending = () => rootPwRequired && !hasPassword('root');
const sessions = new Map(); // token -> instance ("root" or a code)
function dropSessions(who) { for (const [t, w] of sessions) if (w === who) sessions.delete(t); }
function cookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('='); if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}
const loggedIn = (req, who) => sessions.get(cookies(req)['sb_' + who]) === who;
function issueSession(res, who) {
  const token = crypto.randomBytes(24).toString('hex');
  sessions.set(token, who);
  res.setHeader('Set-Cookie', `sb_${who}=${token}; Path=/; HttpOnly; SameSite=Strict`);
}
/** May this browser enter the instance (null = root)? */
const mayEnter = (req, code) => !hasPassword(code || 'root') || loggedIn(req, code || 'root');
/**
 * Display lock: the output end (/display, the front buffer, the event stream) shows what the root instance flipped,
 * so it takes the root password. It is on whenever the root instance has a password and cannot be turned off then;
 * without one there is nothing to check. The display shares the root session cookie (sb_root) with the root pad.
 */
const displayLocked = () => hasPassword('root');
function needDisplay(req) { if (!mayEnter(req, null)) throw new SBError('the display is locked: root instance login required', 'auth'); }

/* ---------------- capabilities ----------------
 *   sync/read        fetch canvases (list, state, rendered PNG, snippets)
 *   sync/write       commit to the output end (plus gc, snippets)
 *   sys/segment      segment create / delete / resize / merge (NEW DUP DEL RSZ MRG SUB entries)
 *   sys/canvas       canvas create / resize (POST /api/canvases, CSZ, migrate)
 *   sys/destructive  canvas delete, ending another instance without its password
 * The root instance has every capability; only it can change instance capabilities, flip the display or change
 * server settings. The caller is named by the X-SB-Instance header (or "instance" in the JSON body); none = root.
 * In session mode an instance's role (capabilities + canvas scope) replaces these capabilities — see below. */
function actorOf(req, body) {
  // the instance: X-SB-Instance, the JSON body's "instance", or ?inst= (plain links, e.g. a download, cannot send a header)
  const code = req.headers['x-sb-instance'] || (body && body.instance) || (/[?&]inst=([a-z]+\d{4})(?:&|$)/.exec(req.url) || [])[1] || null;
  if (!code) {
    if (!mayEnter(req, null)) throw new SBError('root instance: login required', 'auth');
    return { inst: null, caps: CAPS, scope: [ALL] };
  }
  const inst = instanceOf({ instance: code });
  if (!mayEnter(req, inst)) throw new SBError(`instance ${inst}: login required`, 'auth');
  if (sessionOn()) { const r = roleOf(inst); return { inst, caps: r.caps, scope: r.scope }; } // session mode: the role decides
  return { inst, caps: instances[inst].caps, scope: [ALL] };
}
function need(actor, ...caps) {
  for (const cap of caps) if (actor.caps.indexOf(cap) < 0) throw new SBError(`instance ${actor.inst} lacks the ${cap} capability`, 'forbidden');
  return actor;
}
const needRoot = (actor, what) => { if (actor.inst) throw new SBError(`only the root instance can ${what}`, 'forbidden'); return actor; };
const SEG_OPS = new Set(['NEW', 'DUP', 'DEL', 'RSZ', 'MRG', 'SUB', 'CAP']);
/**
 * Capabilities a commit needs: sync/write, plus the ones for every entry it applies or un-applies — new entries and
 * the existing ones the cursor move crosses (undoing a NEW deletes a segment, so it needs sys/segment as well).
 * A canvas resize (the temporary 1x1 segment: NEW + CSZ + DEL on one id) counts as sys/canvas only.
 * A state diff (PAT): sys/canvas when it changes the canvas size, sys/segment when it creates or deletes a segment or
 * changes one's raster or size (moving and z-order alone need neither, like POS and ORD).
 */
function patchCaps(e, state, caps) {
  const pt = core.decodePatch(e.params[0]);
  if (pt.size) caps.add('sys/canvas');
  const segs = state ? state.segs : {};
  if (pt.del.length || Object.keys(pt.set).some(id => { const g = segs[id], n = pt.set[id]; return !g || g.src !== n.src || g.w !== +n.w || g.h !== +n.h; })) caps.add('sys/segment');
}
function commitCaps(m, body) {
  const lines = Array.isArray(body.entries) ? body.entries : [];
  const keep = lines.length ? body.keep : m.length;
  const fresh = core.joinPatches(lines.map(core.parseEntry));
  const after = Math.min(Number.isInteger(body.cursor) ? body.cursor : m.cursor, keep);
  const crossed = [];
  for (let t = Math.min(m.cursor, after); t < Math.max(m.cursor, after) && t < m.length; t++) crossed.push(m.entryAt(t));
  const caps = new Set(['sync/write']);
  for (const list of [fresh, crossed]) {
    const resizeSegs = new Set(list.filter(e => e.op === 'CSZ').map(e => e.seg));
    let st = null; // the state a fresh PAT applies to (a crossed one counts in full)
    for (const e of list) {
      if (e.op === 'PAT') { if (list === fresh && !st && Number.isInteger(keep) && keep >= 0 && keep <= m.length) st = m.stateAt(keep); patchCaps(e, list === fresh ? st : null, caps); if (st) core.applyEntry(st, core.parseEntry(core.formatEntry(e)), { recipes: new Map() }); continue; }
      if (st) { try { core.applyEntry(st, e, { recipes: new Map() }); } catch (x) { st = null; } }
      if (e.op === 'CSZ') caps.add('sys/canvas');
      else if (SEG_OPS.has(e.op) && !resizeSegs.has(e.seg)) caps.add('sys/segment');
    }
  }
  return [...caps];
}

/* ---------------- session mode (skbd-session) ----------------
 * A hierarchical extension the root instance switches on and off (settings.sessionMode). While it is on:
 *  - Role tags replace the capability model. A role is { caps, scope }: capabilities plus the canvases it may touch
 *    ("*" = every canvas; a migrated canvas id~k counts as id). An instance's role lives in its role space
 *    data/cred/role/<code>.json, written when a role is assigned and deleted when the instance ends. No role space
 *    = no capabilities and no canvases. The root instance always holds every capability on every canvas.
 *  - A role is built from source role tags (built-in cap:<capability> / canvas:<id> tags and every saved preset):
 *    commits merge tags into an empty temporary role space (add only), a per-instance override then adds or removes
 *    anything, and the result is masked by the builder's own role before it is saved as
 *    data/cred/role/presets/<builder name>_<role name>.json.
 *  - Hierarchy: the root is every instance's direct parent; an instance may have one more, its effective parent
 *    (instances[code].parent). Only a direct parent assigns a role (masked again by the assigner's role), delegates
 *    a child to another parent, and — holding sys/destructive — creates or ends a child.
 *  - Snippets: each instance has its own store data/snippets/<code|root>/ and sees its own and its direct
 *    children's. The public store is data/snippets/ itself (the normal-mode store); an instance snippet becomes
 *    public by being published with a comment.
 */
const ROLE_DIR = path.join(CRED_DIR, 'role');
const PRESET_DIR = path.join(ROLE_DIR, 'presets');
fs.mkdirSync(PRESET_DIR, { recursive: true });
const ALL = '*';
const sessionOn = () => settings.sessionMode === true;
const canvasKey = id => String(id).replace(/~\d+$/, '');
const emptyRole = () => ({ caps: [], scope: [] });
const ROOT_ROLE = Object.freeze({ caps: CAPS, scope: [ALL] });
function normRole(r) {
  r = r || {};
  const caps = CAPS.filter(c => Array.isArray(r.caps) && r.caps.indexOf(c) >= 0);
  const sc = (Array.isArray(r.scope) ? r.scope : []).filter(s => s === ALL || (typeof s === 'string' && ID_RE.test(s))).map(canvasKey);
  return { caps, scope: sc.indexOf(ALL) >= 0 ? [ALL] : [...new Set(sc)].sort() };
}
const mergeRole = (a, b) => normRole({ caps: a.caps.concat(b.caps), scope: a.scope.concat(b.scope) });
/** Permission masking: drop every capability and canvas the masking role (the builder / assigner) does not hold. */
function maskRole(r, by) {
  const caps = r.caps.filter(c => by.caps.indexOf(c) >= 0);
  let scope;
  if (by.scope.indexOf(ALL) >= 0) scope = r.scope.slice();
  else if (r.scope.indexOf(ALL) >= 0) scope = by.scope.slice();
  else scope = r.scope.filter(s => inScope(by.scope, s));
  return { caps, scope };
}
const inScope = (scope, id) => scope.indexOf(ALL) >= 0 || scope.indexOf(canvasKey(id)) >= 0;
const roleFile = code => path.join(ROLE_DIR, code + '.json');
const roleSpace = code => readJSON(roleFile(code), null);
const roleOf = code => { if (!code) return ROOT_ROLE; const s = roleSpace(code); return s ? normRole(s) : emptyRole(); };

/* role presets + source tags */
const slug = s => String(s || '').normalize('NFC').replace(/[^\p{L}\p{N}-]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 40);
const PRESET_RE = /^[\p{L}\p{N}-]{1,40}_[\p{L}\p{N}-]{1,40}$/u;
const presetFile = id => path.join(PRESET_DIR, id + '.json');
const readPreset = id => (typeof id === 'string' && PRESET_RE.test(id)) ? readJSON(presetFile(id), null) : null;
const listPresets = () => fs.readdirSync(PRESET_DIR).filter(n => n.endsWith('.json'))
  .map(n => readJSON(path.join(PRESET_DIR, n), null)).filter(Boolean).sort((a, b) => a.id < b.id ? -1 : 1);
function tagOf(id) {
  if (typeof id !== 'string') return null;
  if (id.startsWith('cap:')) return CAPS.indexOf(id.slice(4)) >= 0 ? { caps: [id.slice(4)], scope: [] } : null;
  if (id.startsWith('canvas:')) {
    const k = id.slice(7); // canvas:<id>
    return k === ALL || (ID_RE.test(k) && fs.existsSync(path.join(CANVAS_DIR, k, 'meta.json'))) ? { caps: [], scope: [k] } : null;
  }
  const p = readPreset(id);
  return p && normRole(p);
}
/** Source role tags an actor can pick from (canvas tags only for canvases in its own scope). */
function sourceTags(a) {
  const tags = CAPS.map(c => ({ id: 'cap:' + c, kind: 'capability', caps: [c], scope: [] }));
  tags.push({ id: 'canvas:' + ALL, kind: 'canvas', caps: [], scope: [ALL] });
  const seen = new Set();
  for (const c of listCanvases()) {
    const k = canvasKey(c.id);
    if (!seen.has(k) && inScope(a.scope, k)) { seen.add(k); tags.push({ id: 'canvas:' + k, kind: 'canvas', caps: [], scope: [k] }); }
  }
  for (const p of listPresets()) tags.push(Object.assign({ id: p.id, kind: 'preset', creator: p.creator }, normRole(p)));
  return tags;
}
/**
 * body: { commits: [[tagId, ...], ...], override: { add: {caps, scope}, remove: {caps, scope} } }
 * -> { draft (before masking), role (masked by the builder), dropped (what the masking removed) }
 */
function buildRole(a, body) {
  let r = emptyRole();
  for (const commit of Array.isArray(body.commits) ? body.commits : []) {
    for (const id of Array.isArray(commit) ? commit : [commit]) {
      const t = tagOf(id);
      if (!t) throw new SBError('no such role tag: ' + id, 'not-found');
      r = mergeRole(r, t); // add only: a commit never takes anything away
    }
  }
  const o = body.override || {}, rm = o.remove || {};
  r = mergeRole(r, normRole(o.add));
  const rmCaps = Array.isArray(rm.caps) ? rm.caps : [], rmScope = (Array.isArray(rm.scope) ? rm.scope : []).filter(s => typeof s === 'string').map(canvasKey);
  const draft = { caps: r.caps.filter(c => rmCaps.indexOf(c) < 0), scope: r.scope.filter(s => rmScope.indexOf(s) < 0) };
  const role = maskRole(draft, roleOf(a.inst));
  return { draft, role, dropped: { caps: draft.caps.filter(c => role.caps.indexOf(c) < 0), scope: draft.scope.filter(s => role.scope.indexOf(s) < 0) } };
}

/* hierarchy */
const parentOf = code => (instances[code] && instances[code].parent) || null;
const isDirectParent = (who, code) => !!instances[code] && (!who || parentOf(code) === who); // root parents everyone
const childrenOf = who => Object.keys(instances).filter(c => isDirectParent(who, c));
function isAncestor(who, code) {
  for (let p = parentOf(code), n = 0; p && n < 10000; p = parentOf(p), n++) if (p === who) return true;
  return false;
}
function needSession() { if (!sessionOn()) throw new SBError('session mode is off', 'forbidden'); }
function needParent(a, code, what) {
  if (!instances[code]) throw new SBError('no such instance: ' + code, 'gone');
  if (!isDirectParent(a.inst, code)) throw new SBError(`only a direct parent of ${code} can ${what}`, 'forbidden');
}
function needCanvas(a, id) {
  if (!inScope(a.scope, id)) throw new SBError(`canvas ${id} is outside the scope of instance ${a.inst}`, 'forbidden');
  return a;
}
function assignRole(a, code, presetId) {
  needParent(a, code, 'assign its role');
  if (presetId == null || presetId === '') return unlinkQuiet(roleFile(code));
  const p = readPreset(presetId);
  if (!p) throw new SBError('no such role: ' + presetId, 'not-found');
  const role = maskRole(normRole(p), roleOf(a.inst));
  writeAtomic(roleFile(code), JSON.stringify(Object.assign({ preset: p.id }, role, { by: a.inst || 'root', at: Date.now() })));
}
/** A scoped instance that creates a canvas gets it in its own scope and in its ancestors' (role spaces only). */
function grantCanvas(code, id) {
  for (let c = code, n = 0; c && n < 10000; c = parentOf(c), n++) {
    const s = roleSpace(c);
    if (s && !inScope(normRole(s).scope, id)) { s.scope = normRole({ scope: s.scope.concat([canvasKey(id)]) }).scope; writeAtomic(roleFile(c), JSON.stringify(s)); }
  }
}
/** A deleted canvas leaves every role space and preset scope. */
function revokeCanvas(id) {
  const k = canvasKey(id);
  for (const dir of [ROLE_DIR, PRESET_DIR]) for (const n of fs.readdirSync(dir).filter(n => n.endsWith('.json'))) {
    const f = path.join(dir, n), r = readJSON(f, null);
    if (r && Array.isArray(r.scope) && r.scope.indexOf(k) >= 0) { r.scope = r.scope.filter(s => s !== k); writeAtomic(f, JSON.stringify(r)); }
  }
}
let front =readJSON(FRONT_FILE, null) || { seq: 0, canvasId: null };
/** display events (flip, settings, themes, instances), read by long polling: GET /api/events (shared/feed.js) */
const displayFeed = makeFeed();
/** answer the waiting display polls now: they ask again and meet the (new) lock */
function closeStreams() { displayFeed.release(); }
function broadcast(type, data) { displayFeed.emit(type, data); }

/* ---------------- canvases ---------------- */
const canvases = new Map();

class Canvas {
  constructor(id) {
    this.id = id;
    this.dir = path.join(CANVAS_DIR, id);
    this.srcDir = path.join(this.dir, 'sources');
    this.attDir = path.join(this.dir, 'attachments'); // originals of attachment segments, keyed by their preview source
    this.rasterCache = new Map(); // LRU of decoded rasters
    this.pinned = new Set();      // sources uploaded by an in-flight commit (protected from gc)
  }
  f(name) { return path.join(this.dir, name); }
  baseFile(g) { return this.f(`base.${g}.json`); }
  backupFile(g) { return this.f(`backup.${g}.log`); }
  historyFile(g) { return this.f(`history.${g}.log`); }
  srcFile(id) { return path.join(this.srcDir, id + '.bin'); }
  attFile(src) { return path.join(this.attDir, src + '.bin'); }
  attMeta(src) { return readJSON(path.join(this.attDir, src + '.json'), null); }
  /** { previewSourceId: { name, mime, size } } for every stored attachment */
  attachments() {
    const out = {};
    if (!fs.existsSync(this.attDir)) return out;
    for (const n of fs.readdirSync(this.attDir)) {
      if (!n.endsWith('.json')) continue;
      const meta = readJSON(path.join(this.attDir, n), null);
      if (meta) out[n.slice(0, -5)] = Object.assign({ name: meta.name, mime: meta.mime, size: meta.size }, meta.obj ? { obj: meta.obj } : {});
    }
    return out;
  }
  putAttachment(src, meta, bytes) {
    fs.mkdirSync(this.attDir, { recursive: true });
    writeAtomic(this.attFile(src), bytes);
    writeAtomic(path.join(this.attDir, src + '.json'), JSON.stringify(Object.assign({ name: meta.name, mime: meta.mime, size: bytes.length, at: Date.now() }, meta.obj ? { obj: meta.obj } : {})));
  }
  /* virtual segObjs' server copies (vobjs/<vid>.bin + .json): files a pad keeps no card of on the canvas (its card is a
   * virtual segment, local to that pad); unversioned, replaceable in place, read only by downloading them */
  vobjFile(vid) { return path.join(this.dir, 'vobjs', vid + '.bin'); }
  vobjMeta(vid) { return VID_RE.test(vid) ? readJSON(path.join(this.dir, 'vobjs', vid + '.json'), null) : null; }
  vobjs() {
    const d = path.join(this.dir, 'vobjs'), out = [];
    if (!fs.existsSync(d)) return out;
    for (const n of fs.readdirSync(d)) {
      if (!n.endsWith('.json')) continue;
      const meta = readJSON(path.join(d, n), null);
      if (meta && fs.existsSync(path.join(d, n.slice(0, -5) + '.bin'))) out.push(Object.assign({ vid: n.slice(0, -5) }, meta));
    }
    return out.sort((a, b) => a.at - b.at);
  }
  /** the preview sources of this canvas's segObj segments (sealed: they keep their object) */
  objectSources() { const out = new Set(), a = this.attachments(); for (const k in a) if (a[k].obj) out.add(k); return out; }

  load() {
    this.meta = readJSON(this.f('meta.json'), null);
    if (!this.meta) throw new SBError('canvas not found: ' + this.id, 'not-found');
    this.temp = readJSON(this.f('temp.json'), { status: STATUS.NORMAL });
    this.recover();
    this.model = new core.CanvasModel({
      id: this.id, width: this.meta.width, height: this.meta.height,
      compressCount: this.meta.compressCount, version: this.meta.version, limits: LIM,
      base: readJSON(this.baseFile(this.meta.gen), core.emptyState()),
      backup: readLines(this.backupFile(this.meta.gen)),
      history: readLines(this.historyFile(this.meta.gen)),
      cursor: this.meta.cursor,
    });
    this.model.allSources(); // registers derived recipes, validates the timeline
    return this;
  }

  /** Crash recovery: meta.json (the reference) is the single source of truth for which generation is live. */
  recover() {
    const g = this.meta.gen;
    for (const name of fs.readdirSync(this.dir)) {
      const m = /^(base|backup|history)\.(\d+)\.(json|log)$/.exec(name);
      if ((m && +m[2] !== g) || name.endsWith('.tmp')) unlinkQuiet(this.f(name));
    }
    if (this.temp.status >= STATUS.COMPACT) {
      const step = this.temp.status - STATUS.COMPACT;
      console.log(`[${this.id}] recovered interrupted compaction (last step: ${COMPACT_STEPS[step]}), live gen ${g}`);
      this.setStatus(STATUS.COMMITTED);
    }
  }

  setStatus(status, extra) {
    this.temp = Object.assign({}, this.temp, { status, updated: Date.now() }, extra || {});
    writeAtomic(this.f('temp.json'), JSON.stringify(this.temp));
  }
  writeMeta() { writeAtomic(this.f('meta.json'), JSON.stringify(this.meta, null, 1)); }

  /**
   * The current state, apart from the history, as snapshot metadata in the temp buffer (where committed changes are
   * stored, temp.json): every segment's image (its source id), position (top-left) and size (state.segs, with the
   * z-order and the canvas size), the operation performed last (last: the entry before the cursor, { op, seg, params,
   * text } or null at the start) and the status code (status: 0 normal, 1 committed changes in the temp buffer,
   * 10+n compaction step n done).
   */
  saveTemp(status) {
    const m = this.model, st = m.current(), e = m.cursor > 0 ? m.entryAt(m.cursor - 1) : null;
    const last = e ? { op: e.op, seg: e.seg, params: e.op === 'PAT' ? [] : e.params.slice(0, 4), text: core.describeEntry(e).slice(0, 300) } : null;
    this.setStatus(status, { version: m.version, cursor: m.cursor, state: st, last });
  }

  hasSource(id) { return fs.existsSync(this.srcFile(id)); }
  putBlob(id, bytes) { if (!this.hasSource(id)) writeAtomic(this.srcFile(id), bytes); }

  /** Make sure a source exists on disk (computing derived rasters from their recipe). */
  ensureSource(id, model) {
    if (this.hasSource(id)) return;
    model = model || this.model;
    const recipe = model.recipes.get(id);
    if (!recipe) throw new SBError('source missing: ' + id, 'not-found');
    const r = core.computeRecipe(recipe, sid => this.getRaster(sid, model));
    writeAtomic(this.srcFile(id), encodeRaster(r));
    this.cacheRaster(id, r);
  }
  cacheRaster(id, r) {
    this.rasterCache.delete(id); this.rasterCache.set(id, r);
    while (this.rasterCache.size > 48) this.rasterCache.delete(this.rasterCache.keys().next().value);
  }
  getRaster(id, model) {
    const hit = this.rasterCache.get(id);
    if (hit) { this.cacheRaster(id, hit); return hit; }
    this.ensureSource(id, model);
    const r = decodeBlob(new Uint8Array(fs.readFileSync(this.srcFile(id))));
    this.cacheRaster(id, r);
    return r;
  }
  materializeState(state, model) { for (const sid of core.stateSources(state)) this.ensureSource(sid, model); }

  /** Delete sources no longer reachable from base/backup/history. */
  gc() {
    this.lastGc = Date.now();
    const keep = this.model.allSources();
    let removed = 0;
    for (const name of fs.readdirSync(this.srcDir)) {
      const id = name.replace(/\.bin(\.tmp)?$/, '');
      if ((!keep.has(id) && !this.pinned.has(id)) || name.endsWith('.tmp')) { unlinkQuiet(path.join(this.srcDir, name)); removed++; this.rasterCache.delete(id); }
    }
    for (const src of Object.keys(this.attachments())) {
      const meta = this.attMeta(src);
      if (!keep.has(src) && !this.pinned.has(src) && Date.now() - ((meta && meta.at) || 0) > 864e5) {
        unlinkQuiet(this.attFile(src)); unlinkQuiet(path.join(this.attDir, src + '.json')); removed++;
      }
    }
    return removed;
  }

  /**
   * Atomic history compaction of the timeline truncated at t:
   * empty backup -> recent history -> base snapshot -> empty history -> move reference -> delete old buffers.
   */
  compact(t) {
    const m = this.model;
    if (t == null) t = m.length;
    if (m.compressCount >= LIM.MAX_COMPRESS) return this.migrate(t);
    const plan = m.planCompaction(t);
    this.materializeState(plan.base, m);
    const g = this.meta.gen, ng = g + 1, prevStatus = this.temp.status;
    writeAtomic(this.backupFile(ng), '');                       this.setStatus(STATUS.COMPACT + 1);
    writeAtomic(this.backupFile(ng), plan.backup.map(l => l + '\n').join('')); this.setStatus(STATUS.COMPACT + 2);
    writeAtomic(this.baseFile(ng), JSON.stringify(plan.base));  this.setStatus(STATUS.COMPACT + 3);
    writeAtomic(this.historyFile(ng), '');                      this.setStatus(STATUS.COMPACT + 4);
    this.meta = Object.assign({}, this.meta, { gen: ng, compressCount: this.meta.compressCount + 1, cursor: plan.backup.length, commits: remapCommits(this.meta.commits, plan.baseT, t) });
    this.writeMeta();                                           this.setStatus(STATUS.COMPACT + 5);
    unlinkQuiet(this.backupFile(g)); unlinkQuiet(this.historyFile(g)); unlinkQuiet(this.baseFile(g));
    this.setStatus(STATUS.COMPACT + 6);
    this.model = new core.CanvasModel({
      id: this.id, width: this.meta.width, height: this.meta.height, compressCount: this.meta.compressCount,
      version: m.version, limits: LIM, base: plan.base, backup: plan.backup, history: [], cursor: plan.backup.length,
    });
    const removed = this.gc();
    this.setStatus(prevStatus >= STATUS.COMPACT ? STATUS.COMMITTED : prevStatus);
    console.log(`[${this.id}] compacted -> c=${this.meta.compressCount}, backup ${plan.backup.length}, gc ${removed} sources`);
    return this;
  }

  /**
   * Max compaction count reached: clone the latest state into a new canvas.
   * new canvas -> new backup buffer -> compact old history into it -> new history buffer -> count = 0
   */
  migrate(t) {
    const m = this.model;
    const plan = m.planCompaction(t == null ? m.length : t);
    this.materializeState(plan.base, m);
    const rootId = this.id.replace(/~\d+$/, '');
    let k = 1; while (fs.existsSync(path.join(CANVAS_DIR, `${rootId}~${k}`))) k++;
    const nc = new Canvas(`${rootId}~${k}`);
    fs.mkdirSync(nc.srcDir, { recursive: true });                 // 1. new canvas
    writeAtomic(nc.backupFile(0), '');                             // 2. new backup buffer
    writeAtomic(nc.backupFile(0), plan.backup.map(l => l + '\n').join(''));  // 3. compacted history
    writeAtomic(nc.baseFile(0), JSON.stringify(plan.base));
    const tmpModel = new core.CanvasModel({ id: nc.id, limits: LIM, base: plan.base, backup: plan.backup });
    for (const sid of tmpModel.allSources()) {
      if (this.hasSource(sid)) fs.copyFileSync(this.srcFile(sid), nc.srcFile(sid));
      const am = this.attMeta(sid);
      if (am && fs.existsSync(this.attFile(sid))) nc.putAttachment(sid, am, fs.readFileSync(this.attFile(sid)));
    }
    writeAtomic(nc.historyFile(0), '');                            // 4. new history buffer
    nc.meta = { id: nc.id, name: this.meta.name || '', width: this.meta.width, height: this.meta.height, gen: 0, compressCount: 0, // 5. count = 0
      cursor: plan.backup.length, version: m.version, created: Date.now(), migratedFrom: this.id, commits: remapCommits(this.meta.commits, plan.baseT, t == null ? m.length : t),
      ...(this.meta.segObj ? { segObj: Object.assign({}, this.meta.segObj) } : {}) };
    nc.temp = { status: STATUS.NORMAL };
    nc.writeMeta();
    this.meta.migratedTo = nc.id; this.writeMeta();
    nc.load();
    canvases.set(nc.id, nc);
    console.log(`[${this.id}] max compaction count reached, migrated to ${nc.id}`);
    return nc;
  }
}

function getCanvas(id) {
  if (!ID_RE.test(id || '')) throw new SBError('bad canvas id', 'not-found');
  let c = canvases.get(id);
  if (!c) { c = new Canvas(id).load(); canvases.set(id, c); }
  return c;
}
/** name: the canvas name shown to people (core.cleanCanvasName; empty: a random one, core.randomCanvasName) */
/** segObj support: { maxBytes } on a canvas made with it (POST /api/canvases { segObj: true | { maxBytes } }), else none */
const SEGOBJ_DEFAULT = 16 * 1024 * 1024, SEGOBJ_MIN = 1024, SEGOBJ_MAX = 64 * 1024 * 1024;
function segObjLimit(v) {
  const n = Math.round(+v);
  if (!Number.isFinite(n) || n < SEGOBJ_MIN || n > SEGOBJ_MAX) throw new SBError(`the segObj size limit is ${SEGOBJ_MIN} bytes to ${SEGOBJ_MAX >> 20} MiB`);
  return n;
}
function segObjOpt(v) {
  if (v == null || v === false) return null;
  return { maxBytes: v === true ? SEGOBJ_DEFAULT : segObjLimit(v && typeof v === 'object' ? v.maxBytes == null ? SEGOBJ_DEFAULT : v.maxBytes : v) };
}
function createCanvas(id, width, height, name, opts) {
  if (!ID_RE.test(id || '')) throw new SBError('bad canvas id');
  const c = new Canvas(id);
  if (fs.existsSync(c.f('meta.json'))) throw new SBError('canvas exists: ' + id, 'conflict');
  fs.mkdirSync(c.srcDir, { recursive: true });
  writeAtomic(c.baseFile(0), JSON.stringify(core.emptyState()));
  writeAtomic(c.backupFile(0), '');
  writeAtomic(c.historyFile(0), '');
  c.meta = { id, name: core.cleanCanvasName(name) || core.randomCanvasName(), width: clampDim(width, 1600), height: clampDim(height, 1000), gen: 0, compressCount: 0, cursor: 0, version: 0, created: Date.now(), commits: [] };
  const so = segObjOpt(opts && opts.segObj); if (so) c.meta.segObj = so;
  writeAtomic(c.f('temp.json'), JSON.stringify({ status: STATUS.NORMAL }));
  c.writeMeta();
  c.load(); canvases.set(id, c);
  return c;
}
/**
 * The commits of a canvas: meta.commits = [[from, to], ...], the timeline positions each commit's entries span, oldest
 * first (null on a canvas from before they were recorded). The pad goes back by them, a commit at a time, once its own
 * revisions are used up. After the timeline is cut to [lo, hi) and shifted down by lo (compaction, migration,
 * truncation), a commit partly before lo starts at 0 and one partly past hi ends there.
 */
function remapCommits(list, lo, hi) {
  if (!Array.isArray(list)) return null;
  return list.filter(([f, t]) => t > lo && f < hi).map(([f, t]) => [Math.max(0, f - lo), Math.min(t, hi) - lo]);
}
function clampDim(v, d) { v = Math.round(+v || d); return Math.max(core.LIMITS.MIN_CANVAS, Math.min(1e7, v)); } // no upper limit beyond whole-number range
function listCanvases() {
  const out = [];
  for (const name of fs.readdirSync(CANVAS_DIR)) {
    const meta = readJSON(path.join(CANVAS_DIR, name, 'meta.json'), null);
    if (!meta) continue;
    const temp = readJSON(path.join(CANVAS_DIR, name, 'temp.json'), {});
    const size = (temp.state && temp.state.size) || { w: meta.width, h: meta.height }; // temp buffer = latest state
    out.push({ id: meta.id, name: meta.name || '', width: size.w, height: size.h, compressCount: meta.compressCount,
      version: meta.version, created: meta.created, migratedTo: meta.migratedTo || null, status: temp.status || 0, segObj: !!meta.segObj });
  }
  return out.sort((a, b) => (b.created || 0) - (a.created || 0));
}
function modelPayload(c) {
  return Object.assign(c.model.toJSON(), {
    name: c.meta.name || '', status: c.temp.status, migratedTo: c.meta.migratedTo || null, migratedFrom: c.meta.migratedFrom || null, commits: c.meta.commits || null,
    limits: LIM, autoFlip: settings.autoFlip, attachments: c.attachments(), segObj: c.meta.segObj || null,
  });
}

/* ---------------- commit / flip ---------------- */
/**
 * Applies commit steps 3-4 once withApproval (see "commit approvals") accepted the approval id: the new changes as
 * history log entries. The version check stays as a second guard: a client that is behind is refused (409).
 * body: { version, keep, entries:[lines], cursor, ui?, approval }
 *  keep    = timeline length (server coordinates) the client's pending entries start from
 *  cursor  = final cursor in the client's timeline (keep + entries.length = client's end)
 */
function commit(c, body) {
  if (c.meta.migratedTo) throw new SBError('canvas migrated to ' + c.meta.migratedTo, 'conflict');
  const m = c.model;
  const inst = instanceOf(body);
  if (body.version !== m.version) throw new SBError(`version conflict (server ${m.version}, client ${body.version})`, 'conflict');
  const lines = Array.isArray(body.entries) ? body.entries : [];
  const keep = lines.length ? body.keep : m.length;
  if (!Number.isInteger(keep) || keep < 0 || keep > m.length) throw new SBError('bad keep');
  const entries = core.joinPatches(lines.map(core.parseEntry)); // the parts of a state diff (PAT) are one change again

  // the sources the entries use that only the client has (rasters, derived rasters by their recipe), then a dry run on
  // the state the entries start from (also normalises inline rasters)
  const blobs = commitSources(c, body.sources);
  const objs = c.meta.segObj ? c.objectSources() : null;
  core.validateEntries(m.stateAt(keep), entries, {
    recipes: new Map(), onBlob: (id, b) => blobs.set(id, b),
    hasSource: id => blobs.has(id) || c.hasSource(id) || m.recipes.has(id),
    ...(objs && objs.size ? { sealed: src => objs.has(src) } : {}),
  });
  const touched = [c];
  const pin = cv => { for (const [id, b] of blobs) { cv.putBlob(id, b); cv.pinned.add(id); } if (touched.indexOf(cv) < 0) touched.push(cv); };
  pin(c);
  try { c = applyCommit(c, body, keep, entries, pin); } finally { for (const cv of touched) cv.pinned.clear(); }
  // segObj canvases: a segment source GC after a new commit, once 800 ms have passed since the last one
  if (c.meta.segObj && Date.now() - (c.lastGc || 0) >= 800) c.gc();
  pendApply(c, settings.autoFlip && !inst, body.ui || null); // step 5; only the root instance drives the display
  return c;
}
/**
 * A commit's sources (body.sources = { blobs: { id: base64 }, recipes: { id: recipe } }): rasters and derived rasters its
 * NEW lines name by src:<id> that the server may not have (a virtual segment made common, work undone past the last
 * commit). A raster must match its id, a recipe its id; a recipe's inputs must be known or come with it. Derived ones
 * are computed and stored as sources. -> Map id -> bytes (stored, and pinned with the commit's other new rasters)
 */
const MAX_SOURCES = 4096;
function commitSources(c, src) {
  const out = new Map();
  if (src == null) return out;
  if (typeof src !== 'object') throw new SBError('bad sources');
  const blobs = src.blobs || {}, recipes = src.recipes || {}, m = c.model;
  if (Object.keys(blobs).length + Object.keys(recipes).length > MAX_SOURCES) throw new SBError(`a commit carries at most ${MAX_SOURCES} sources`, 'too-large');
  for (const id in blobs) {
    if (typeof blobs[id] !== 'string') throw new SBError('bad raster for ' + id);
    const bytes = core.b64decode(blobs[id]);
    core.blobHeader(bytes);
    if (core.sourceIdForBlob(bytes) !== id) throw new SBError('raster does not match its id ' + id);
    c.putBlob(id, bytes); out.set(id, bytes);
  }
  const clean = {};
  for (const id in recipes) { const r = core.cleanRecipe(recipes[id]); if (core.recipeId(r) !== id) throw new SBError('recipe does not match its id ' + id); clean[id] = r; }
  const known = id => out.has(id) || c.hasSource(id) || m.recipes.has(id);
  const making = new Set();
  const make = id => {
    if (known(id)) return;
    if (making.has(id)) throw new SBError('recipe loop at ' + id);
    making.add(id);
    const r = clean[id];
    for (const i of core.recipeInputs(r)) { if (clean[i]) make(i); else if (!known(i)) throw new SBError('unknown source ' + i, 'missing-source'); }
    const bytes = encodeRaster(core.computeRecipe(r, sid => c.getRaster(sid)));
    c.putBlob(id, bytes); out.set(id, bytes);
  };
  for (const id in clean) make(id);
  return out;
}
function applyCommit(c, body, keep, entries, pin) {
  const m = c.model;

  if (entries.length) {
    // the commits so far (before they were recorded: one history entry each)
    if (!Array.isArray(c.meta.commits)) c.meta.commits = Array.from({ length: m.length }, (_, i) => [i, i + 1]);
    if (keep < m.length) {
      if (keep < m.backup.length) { c = c.compact(keep); pin(c); } // rebase inside the backup buffer
      else { m.truncate(keep); c.meta.commits = remapCommits(c.meta.commits, 0, keep); writeAtomic(c.historyFile(c.meta.gen), m.history.map(e => core.formatEntry(e) + '\n').join('')); }
    }
    // the history buffer holds HIST_SIZE entries (history indices 0..MAX_INDEX): whenever it is full, it is compacted
    // before the next entry goes in, also in the middle of a commit. The commit's span is recorded first, so a compaction
    // (or a migration) moves it with the others; a span cut by a compaction starts at 0 of the new timeline.
    c.model.cursor = c.model.length;
    c.meta.commits = (c.meta.commits || []).concat([[c.model.length, c.model.length]]);
    for (const e of entries) {
      if (c.model.history.length >= LIM.HIST_SIZE) {
        const span = c.meta.commits.pop(), started = span[1] > span[0];
        if (started) c.meta.commits.push(span);
        c = c.compact(); pin(c); // may migrate to a new canvas
        if (!started) c.meta.commits = c.meta.commits.concat([[c.model.length, c.model.length]]);
      }
      c.model.append(e);
      fs.appendFileSync(c.historyFile(c.meta.gen), core.formatEntry(e) + '\n');
      c.meta.commits[c.meta.commits.length - 1][1] = c.model.length;
    }
  }
  const mm = c.model;
  const clientEnd = keep + entries.length;
  const want = Number.isInteger(body.cursor) ? body.cursor : clientEnd;
  mm.cursor = entries.length ? Math.max(0, Math.min(mm.length, mm.length - Math.max(0, clientEnd - want)))
    : Math.max(0, Math.min(mm.length, want));
  mm.version += 1;
  c.meta.cursor = mm.cursor; c.meta.version = mm.version; c.writeMeta();
  c.saveTemp(STATUS.COMMITTED); // step 4: stored on the output end; the derived rasters and the flip wait for step 5
  return c;
}

/* ---------------- final apply (commit step 5) ----------------
 * A commit is stored at once (step 4: history log, version, temp buffer status COMMITTED), so the next client's
 * freshness check and every read already see it. The heavy part waits until the canvas has had no new commit request
 * (approval, commit part or commit) for APPLY_MS (2 s): the state's derived rasters (merges, cuts, captures) are
 * rendered and stored, and a root commit flips the display (auto-flip). A burst of commits is applied once, at its
 * end. An explicit FLIP applies a canvas's pending commits first; sources and renders are made on demand meanwhile.
 * SB_APPLY_MS overrides the delay (0 = apply at once, used by the tests).
 */
const APPLY_MS = process.env.SB_APPLY_MS != null ? Math.max(0, +process.env.SB_APPLY_MS) : 2000;
const pendingApply = new Map(); // canvas id -> { timer, flip, ui }
function pendApply(c, doFlip, ui) {
  const p = pendingApply.get(c.id) || { timer: null, flip: false, ui: null };
  if (doFlip) { p.flip = true; p.ui = ui; }
  pendingApply.set(c.id, p);
  if (!APPLY_MS) return settleApply(c.id);
  armApply(c.id, p);
}
function armApply(id, p) {
  clearTimeout(p.timer);
  p.timer = setTimeout(() => { try { settleApply(id); } catch (e) { console.error(`[${id}] final apply failed: ${e.message}`); } }, APPLY_MS);
}
/** a new commit request restarts the canvas's quiet period */
function touchApply(id) { const p = pendingApply.get(id); if (p && APPLY_MS) armApply(id, p); }
/** Step 5 now: render the derived rasters of the current state, then the deferred auto-flip (unless noFlip). */
function settleApply(id, noFlip) {
  const p = pendingApply.get(id); if (!p) return null;
  clearTimeout(p.timer); pendingApply.delete(id);
  const c = getCanvas(id);
  c.materializeState(c.model.current());
  if (p.flip && !noFlip) flip(c, p.ui);
  return c;
}
function dropApply(id) { const p = pendingApply.get(id); if (p) { clearTimeout(p.timer); pendingApply.delete(id); } }
/** apply everything pending (shutdown) */
function settleAll() { for (const id of Array.from(pendingApply.keys())) { try { settleApply(id); } catch (e) { console.error(`[${id}] final apply failed: ${e.message}`); } } }

/**
 * Canvas resize, recorded in the history: a temporary empty 1x1 segment is created, used as the segment id of the
 * canvas-size entry, then deleted -> NEW tmp / CSZ on tmp / DEL tmp, committed like any other change (undoable,
 * compacted, migrated with the rest). Segments keep their coordinates; ink beyond a shrunk edge is hidden, not lost.
 * body: { version, width, height, ui? }
 */
function resizeEntries(w, h, tmpId) {
  const blank = core.blobPack(1, 1, zlib.deflateSync(Buffer.alloc(4)));
  return [
    core.makeEntry(tmpId, 'NEW', [0, 0, 1, 1, 'b64:' + core.b64encode(blank)]),
    core.makeEntry(tmpId, 'CSZ', [w, h]),
    core.makeEntry(tmpId, 'DEL', []),
  ].map(core.formatEntry);
}
function resizeCanvas(c, body) {
  const dim = (v, name) => {
    if (!Number.isInteger(v) || v < core.LIMITS.MIN_CANVAS || v > 1e7) throw new SBError(`${name} must be an integer of at least ${core.LIMITS.MIN_CANVAS}`);
    return v;
  };
  const w = dim(body.width, 'width'), h = dim(body.height, 'height'), m = c.model;
  const entries = resizeEntries(w, h, core.randomId('z'));
  return commit(c, { version: body.version, keep: m.cursor, entries, cursor: m.cursor + entries.length, ui: body.ui, instance: body.instance });
}

function flip(c, ui, previewCursor) {
  const m = c.model;
  const preview = Number.isInteger(previewCursor) && previewCursor !== m.cursor;
  const state = preview ? m.stateAt(previewCursor) : m.current();
  c.materializeState(state);
  front = {
    seq: (front.seq || 0) + 1, canvasId: c.id, width: state.size.w, height: state.size.h, version: m.version,
    cursor: preview ? previewCursor : m.cursor, length: m.length, preview, state, ui: ui || null, at: Date.now(),
  };
  writeAtomic(FRONT_FILE, JSON.stringify(front));
  if (!preview && c.temp.status === STATUS.COMMITTED) c.setStatus(STATUS.NORMAL);
  broadcast('flip', { seq: front.seq, canvasId: c.id });
  return front;
}

/* ---------------- http ----------------
 * Compression: commits and syncs travel compressed. Request bodies may come with Content-Encoding gzip / deflate / br
 * (the pad and the MCP server gzip JSON bodies of COMPRESS_MIN bytes or more); JSON and text responses of that
 * size are gzipped for clients that send Accept-Encoding: gzip (browsers, fetch). Binary bodies (rasters, PNG, files) are
 * already compressed or streamed and stay as they are.
 */
const COMPRESS_MIN = 1024;
const COMPRESSIBLE = /^(application\/(json|javascript)|text\/|image\/svg)/;
const DECODERS = { gzip: () => zlib.createGunzip(), 'x-gzip': () => zlib.createGunzip(), deflate: () => zlib.createInflate(), br: () => zlib.createBrotliDecompress() };
function send(res, code, body, type) {
  const isBuf = Buffer.isBuffer(body) || body instanceof Uint8Array;
  const data = isBuf || typeof body === 'string' ? body : JSON.stringify(body);
  const ctype = type || (isBuf ? 'application/octet-stream' : typeof body === 'string' ? 'text/plain; charset=utf-8' : 'application/json');
  const out = isBuf ? Buffer.from(data.buffer, data.byteOffset, data.byteLength) : Buffer.from(data, 'utf8');
  const headers = { 'Content-Type': ctype, 'Cache-Control': 'no-store' };
  const req = res.req, gz = req && out.length >= COMPRESS_MIN && COMPRESSIBLE.test(ctype) && req.method !== 'HEAD'
    && /\bgzip\b/i.test(String(req.headers['accept-encoding'] || ''));
  if (!gz) { headers['Content-Length'] = out.length; res.writeHead(code, headers); return res.end(out); }
  zlib.gzip(out, { level: 6 }, (err, z) => {
    if (err) { headers['Content-Length'] = out.length; res.writeHead(code, headers); return res.end(out); }
    Object.assign(headers, { 'Content-Encoding': 'gzip', 'Content-Length': z.length, Vary: 'Accept-Encoding' });
    res.writeHead(code, headers); res.end(z);
  });
}
/** The request body, decoded when it carries a Content-Encoding; limit applies to the decoded size (no zip bombs). */
function readBody(req, limit = 128 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const enc = String(req.headers['content-encoding'] || 'identity').trim().toLowerCase();
    let src = req;
    if (enc !== 'identity') {
      if (!DECODERS[enc]) { req.resume(); return reject(new SBError(`unsupported Content-Encoding: ${enc} (use gzip, deflate or br)`, 'encoding')); }
      src = req.pipe(DECODERS[enc]());
      src.on('error', () => reject(new SBError(`the ${enc} request body is corrupt`)));
    }
    const chunks = []; let n = 0, over = false;
    src.on('data', d => {
      if (over) return;
      n += d.length;
      if (n > limit) { over = true; reject(new SBError('body too large', 'too-large')); req.unpipe(); req.resume(); } else chunks.push(d);
    });
    src.on('end', () => { if (!over) resolve(Buffer.concat(chunks)); });
    req.on('error', reject);
  });
}
async function readJSONBody(req) {
  const b = await readBody(req);
  if (!b.length) return {};
  try { return JSON.parse(b.toString('utf8')); } catch (e) { throw new SBError('bad json'); }
}
function serveFile(res, file, type) {
  fs.readFile(file, (err, data) => {
    if (err) return send(res, 404, 'not found');
    send(res, 200, data.toString('utf8'), type);
  });
}

const routes = [];
const route = (method, re, fn) => routes.push({ method, re, fn });

function padFile() {
  const built = path.join(ROOT, 'public', 'index.html');
  return fs.existsSync(built) ? built : path.join(ROOT, 'client', 'index.src.html');
}
function instancePage(msg, clearCode) {
  const esc = t => String(t).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
  const clear = clearCode ? `<script>try{['cfg','stash'].forEach(k=>localStorage.removeItem('sboard.'+k+'@'+${JSON.stringify(clearCode)}))}catch(e){}</script>` : '';
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>sboard instance</title>` +
    `<body style="font:16px system-ui;background:#1b1e24;color:#e8ebf0;display:grid;place-items:center;height:100vh;margin:0">` +
    `<div style="text-align:center"><p>${esc(msg)}</p><p><a style="color:#8fb3ff" href="/">root pad</a> · <a style="color:#8fb3ff" href="/inst">new instance</a></p></div>${clear}`;
}
function termPage(code) {
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>sboard · end instance</title>` +
    `<body style="font:16px system-ui;background:#1b1e24;color:#e8ebf0;display:grid;place-items:center;height:100vh;margin:0">` +
    `<form id="f" style="text-align:center"><p>end instance ${code}? enter its password.</p>` +
    `<p><input id="pw" type="password" autocomplete="current-password" autofocus style="font:inherit;padding:8px;border-radius:8px;border:1px solid #444;background:#111;color:#eee"> ` +
    `<button style="font:inherit;padding:8px 14px;border-radius:8px;border:0;background:#c92a2a;color:#fff">end</button></p><p id="e" style="color:#ff8787"></p></form>` +
    `<script>f.onsubmit=async ev=>{ev.preventDefault();const r=await fetch('/api/instances/${code}/term',{method:'POST',headers:{'Content-Type':'application/json'},` +
    `body:JSON.stringify({password:pw.value})});if(r.ok)location.reload();else{e.textContent=(await r.json()).error;pw.value=''}}</script>`;
}
const html = (res, code, body) => send(res, code, body, 'text/html; charset=utf-8');
function endInstance(code) {
  delete instances[code];
  for (const c in instances) if (instances[c].parent === code) instances[c].parent = null; // orphans fall back to the root
  saveInstances();
  setPassword(code, null); // drops the cred file and its sessions
  unlinkQuiet(roleFile(code)); // role space is released with the instance
  fs.rmSync(path.join(SNIP_DIR, code), { recursive: true, force: true }); // so is its snippet store
  if (gas2Api) gas2Api.drop(code); // and its greeter settings
  broadcast('instances', { ended: code });
}
route('GET', /^\/$/, (req, res) => { if (gas2Api.gate(req, res, null)) serveFile(res, padFile(), 'text/html; charset=utf-8'); });
route('GET', /^\/inst\/?$/, (req, res) => {
  // session mode: creating is a root action here (a page request names no other instance)
  if (sessionOn() && !mayEnter(req, null)) return html(res, 401, gas2Api.page(null, { purpose: 'create' }));
  const code = createInstance();
  res.writeHead(302, { Location: '/' + code, 'Cache-Control': 'no-store' }); res.end();
});
route('GET', /^\/([a-z]+\d{4})\/?$/, (req, res, m) => {
  if (!instances[m[1]]) return html(res, 404, instancePage(`instance ${m[1]} does not exist or has ended.`));
  if (gas2Api.gate(req, res, m[1])) serveFile(res, padFile(), 'text/html; charset=utf-8');
});
route('GET', /^\/([a-z]+\d{4})\/term\/?$/, (req, res, m) => {
  const code = m[1];
  if (!instances[code]) return html(res, 404, instancePage(`instance ${code} does not exist or has already ended.`, code));
  if (sessionOn()) { // only a direct parent with sys/destructive ends an instance; a page request acts as the root
    if (!mayEnter(req, null)) return html(res, 403, instancePage(`session mode: only a direct parent of ${code} holding sys/destructive can end it.`));
  } else if (hasPassword(code)) return html(res, 401, termPage(code)); // ending a protected instance needs its password
  endInstance(code);
  // the page also drops the ended instance's pad state (config + stash) from this browser
  html(res, 200, instancePage(`instance ${code} ended.`, code));
});
route('GET', /^\/term\/?$/, (req, res) => html(res, 400, instancePage('the root instance cannot be ended.')));

route('POST', /^\/api\/login$/, async (req, res) => {
  const b = await readJSONBody(req), code = b.instance || null;
  if (code && !instances[code]) throw new SBError('no such instance: ' + code, 'gone');
  const who = code || 'root', ok = await passwordTry(req, who, b.password);
  if (ok !== true) throw ok;
  if (hasPassword(who)) issueSession(res, who);
  send(res, 200, { ok: true, instance: code });
});
route('GET', /^\/api\/whoami$/, (req, res) => {
  const a = actorOf(req, null);
  send(res, 200, Object.assign({ allCaps: CAPS, instanceCaps: settings.instanceCaps, rootProtected: hasPassword('root'), rootPasswordRequired: rootPwRequired },
    a.inst ? instInfo(a.inst) : { code: null, protected: hasPassword('root'), parent: null, role: null },
    { caps: a.caps.slice(), scope: a.scope.slice(), sessionMode: sessionOn(), children: sessionOn() ? childrenOf(a.inst) : [] }));
});
/** Session mode: full details only for the caller and its direct children; the rest is code / name / parent. */
const listInfo = a => code => !sessionOn() || code === a.inst || isDirectParent(a.inst, code) ? instInfo(code)
  : { code, name: instances[code].name, parent: parentOf(code) };
route('GET', /^\/api\/instances$/, (req, res) => { const a = actorOf(req, null); send(res, 200, Object.keys(instances).map(listInfo(a))); });
/** create an instance: body { parent?, role?, name? }. Session mode: an instance needs sys/destructive and creates its own child. */
route('POST', /^\/api\/instances$/, async (req, res) => {
  const b = await readJSONBody(req), a = actorOf(req, b);
  let parent = null;
  if (sessionOn()) {
    if (a.inst) {
      need(a, 'sys/destructive');
      if (b.parent && b.parent !== a.inst) throw new SBError('an instance can only create its own direct children', 'forbidden');
      parent = a.inst;
    } else if (b.parent) {
      if (!instances[b.parent]) throw new SBError('no such instance: ' + b.parent, 'gone');
      parent = b.parent;
    }
  } else needRoot(a, 'create instances through the API (use /inst)');
  const code = createInstance(parent);
  if (typeof b.name === 'string') { instances[code].name = b.name.trim().slice(0, 40); saveInstances(); }
  if (b.role && sessionOn()) assignRole(a, code, b.role);
  send(res, 201, instInfo(code));
});
route('GET', /^\/api\/instances\/([^/]+)$/, (req, res, m) => {
  const code = m[1];
  if (!INST_RE.test(code) || !instances[code]) throw new SBError('no such instance: ' + code, 'gone');
  send(res, 200, listInfo(actorOf(req, null))(code));
});
/** rename (the instance itself or root) */
route('POST', /^\/api\/instances\/([a-z]+\d{4})$/, async (req, res, m) => {
  const code = m[1], b = await readJSONBody(req), a = actorOf(req, null);
  if (!instances[code]) throw new SBError('no such instance: ' + code, 'gone');
  if (a.inst && a.inst !== code) throw new SBError('an instance can only rename itself', 'forbidden');
  if (typeof b.name === 'string') instances[code].name = b.name.trim().slice(0, 40);
  saveInstances();
  send(res, 200, instInfo(code));
});
/** capabilities: root only. body { caps: [...] } */
route('POST', /^\/api\/instances\/([a-z]+\d{4})\/caps$/, async (req, res, m) => {
  const code = m[1], b = await readJSONBody(req);
  needRoot(actorOf(req, null), 'change capabilities');
  if (!instances[code]) throw new SBError('no such instance: ' + code, 'gone');
  if (!Array.isArray(b.caps) || b.caps.some(c => CAPS.indexOf(c) < 0)) throw new SBError('caps must be a subset of ' + CAPS.join(', '));
  instances[code].caps = CAPS.filter(c => b.caps.indexOf(c) >= 0);
  saveInstances();
  send(res, 200, instInfo(code));
});
/** password: set (string) or clear (null / ""). For an instance: itself or root; "root": root only. */
route('POST', /^\/api\/instances\/([a-z]+\d{4}|root)\/password$/, async (req, res, m) => {
  const who = m[1], b = await readJSONBody(req), a = actorOf(req, null);
  if (who === 'root') {
    needRoot(a, 'set the root password');
    if (rootPwRequired && (b.password == null || b.password === '')) throw new SBError('the root password can be changed but not removed', 'forbidden');
  }
  else {
    if (!instances[who]) throw new SBError('no such instance: ' + who, 'gone');
    if (a.inst && a.inst !== who) throw new SBError('an instance can only set its own password', 'forbidden');
  }
  setPassword(who, b.password);
  if (who === 'root') closeStreams(); // open displays reconnect and meet the (new) lock
  // the caller keeps its way in when it protected itself
  if (hasPassword(who) && (a.inst || 'root') === who) issueSession(res, who);
  send(res, 200, who === 'root' ? { code: null, protected: hasPassword('root') } : instInfo(who));
});
/** end an instance: its password, or a caller with sys/destructive (force), or no password set. */
route('POST', /^\/api\/instances\/([a-z]+\d{4})\/term$/, async (req, res, m) => {
  const code = m[1], b = await readJSONBody(req);
  if (!instances[code]) throw new SBError('no such instance: ' + code, 'gone');
  if (sessionOn()) { // session mode: a direct parent holding sys/destructive, nobody else (passwords do not count)
    const a = actorOf(req, null);
    needParent(a, code, 'end it');
    need(a, 'sys/destructive');
    endInstance(code);
    return send(res, 200, { ok: true, ended: code });
  }
  let tried = null;
  if (hasPassword(code) && typeof b.password === 'string') tried = await passwordTry(req, code, b.password, 'wrong password (forcing it needs sys/destructive)');
  let ok = !hasPassword(code) || tried === true;
  if (!ok && b.force === true) { // force: only for a caller holding sys/destructive (the term page never forces)
    let a = null; try { a = actorOf(req, null); } catch (e) { /* not a usable caller */ }
    ok = !!a && a.caps.indexOf('sys/destructive') >= 0;
  }
  if (!ok) {
    if (tried) throw tried; // the wrong-password error (the limit has already waited)
    await new Promise(r => setTimeout(r, 400)); throw new SBError('wrong password (forcing it needs sys/destructive)', 'auth');
  }
  endInstance(code);
  send(res, 200, { ok: true, ended: code });
});
/** session mode: assign a role preset (masked by the assigner's role) or clear it. body { role: presetId | null } */
route('POST', /^\/api\/instances\/([a-z]+\d{4})\/role$/, async (req, res, m) => {
  const b = await readJSONBody(req); needSession();
  assignRole(actorOf(req, null), m[1], b.role);
  send(res, 200, instInfo(m[1]));
});
/** session mode: delegate a direct child to another effective parent. body { parent: code | null (the root alone) } */
route('POST', /^\/api\/instances\/([a-z]+\d{4})\/parent$/, async (req, res, m) => {
  const code = m[1], b = await readJSONBody(req); needSession();
  needParent(actorOf(req, null), code, 'delegate it');
  const to = b.parent || null;
  if (to && !instances[to]) throw new SBError('no such instance: ' + to, 'gone');
  if (to === code || (to && isAncestor(code, to))) throw new SBError('an instance cannot be placed under itself or its own descendant');
  instances[code].parent = to; saveInstances();
  send(res, 200, instInfo(code));
});
route('GET', /^\/api\/roles$/, (req, res) => { needSession(); send(res, 200, sourceTags(actorOf(req, null))); });
route('POST', /^\/api\/roles\/preview$/, async (req, res) => {
  const b = await readJSONBody(req); needSession();
  send(res, 200, buildRole(actorOf(req, b), b));
});
/** build + save a role preset: body { name, commits, override } -> data/cred/role/presets/<builder name>_<name>.json */
route('POST', /^\/api\/roles$/, async (req, res) => {
  const b = await readJSONBody(req); needSession();
  const a = actorOf(req, b), name = slug(b.name);
  if (!name) throw new SBError('role name needed (letters, digits, -)');
  const creator = a.inst || 'root', id = slug(a.inst ? instances[a.inst].name || a.inst : 'root') + '_' + name;
  const old = readPreset(id);
  if (old && old.creator !== creator && a.inst) throw new SBError(`role ${id} belongs to ${old.creator}`, 'conflict');
  const built = buildRole(a, b);
  const preset = Object.assign({ id, name, creator }, built.role, { created: Date.now() });
  writeAtomic(presetFile(id), JSON.stringify(preset));
  send(res, 201, Object.assign({ dropped: built.dropped }, preset));
});
/** delete a preset (its creator or the root). Roles already assigned from it stay as they are. */
route('DELETE', /^\/api\/roles\/([^/]+)$/, (req, res, m) => {
  needSession();
  const a = actorOf(req, null), id = decodeURIComponent(m[1]), p = readPreset(id);
  if (!p) throw new SBError('no such role: ' + id, 'not-found');
  if (a.inst && p.creator !== a.inst) throw new SBError('only its creator or the root can delete ' + id, 'forbidden');
  unlinkQuiet(presetFile(id));
  send(res, 200, { ok: true });
});
/* ---------------- about pages (public, no login) ----------------
 * about/*.html served at clean paths. Their links between each other use the file names (so the files also work when
 * opened straight from disk); they are rewritten to the clean paths here. The file-name URLs redirect to them.
 */
const ABOUT = { '': 'index.html', manual: 'user-manual.html', recommend: 'use-cases.html' };
const ABOUT_PATH = Object.fromEntries(Object.entries(ABOUT).map(([k, f]) => [f, '/about' + (k ? '/' + k : '')]));
route('GET', /^\/about(?:\/(manual|recommend))?\/?$/, (req, res, m) => {
  fs.readFile(path.join(ROOT, 'about', ABOUT[m[1] || '']), 'utf8', (err, page) => {
    if (err) return send(res, 404, 'not found');
    html(res, 200, page.replace(/(href=")(index\.html|user-manual\.html|use-cases\.html)(#[^"]*)?"/g, (x, h, f, hash) => `${h}${ABOUT_PATH[f]}${hash || ''}"`)
      .replace(/((?:href|src)=")((?:img\/[a-z0-9-]+\.webp)|sboard-theme\.(?:css|js))"/g, (x, h, f) => `${h}/about/${f}"`)); // shared assets: absolute at the clean paths
  });
});
route('GET', /^\/about\/(index\.html|user-manual\.html|use-cases\.html)$/, (req, res, m) => {
  res.writeHead(301, { Location: ABOUT_PATH[m[1]] }); res.end();
});
/** the about pages' colour scheme (sboard-theme.css / .js) and screenshots (img/*.webp; regenerate with about/make-shots.js) */
const ABOUT_TYPES = { css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', webp: 'image/webp' };
route('GET', /^\/about\/(sboard-theme\.(css|js)|img\/[a-z0-9-]+\.(webp))$/, (req, res, m) => {
  fs.readFile(path.join(ROOT, 'about', m[1]), (err, data) => {
    if (err) return send(res, 404, 'not found');
    res.writeHead(200, { 'Content-Type': ABOUT_TYPES[m[2] || m[3]], 'Content-Length': data.length, 'Cache-Control': 'public, max-age=3600' });
    res.end(data);
  });
});
route('GET', /^\/display\/?$/, (req, res) => mayEnter(req, null) ? serveFile(res, path.join(ROOT, 'display', 'display.html'), 'text/html; charset=utf-8')
  : html(res, 401, gas2Api.page(null, { purpose: 'display' })));
route('GET', /^\/shared\/(core|ui|raster|exchange|shapes|witmed|syntax|i18n|i18n-pad|i18n-witmed|i18n-gas2)\.js$/, (req, res, m) => serveFile(res, path.join(ROOT, 'shared', m[1] + '.js'), 'text/javascript; charset=utf-8'));

route('GET', /^\/api\/info$/, (req, res) => send(res, 200, { name: 'sboard', limits: LIM, settings, displayLocked: displayLocked(),
  front: mayEnter(req, null) ? { seq: front.seq, canvasId: front.canvasId } : null }));
route('GET', /^\/api\/settings$/, (req, res) => send(res, 200, settings));
route('POST', /^\/api\/settings$/, async (req, res) => {
  const b = await readJSONBody(req);
  needRoot(actorOf(req, null), 'change server settings');
  if (typeof b.autoFlip === 'boolean') settings.autoFlip = b.autoFlip;
  if (typeof b.sessionMode === 'boolean') settings.sessionMode = b.sessionMode;
  if (Array.isArray(b.instanceCaps)) {
    if (b.instanceCaps.some(c => CAPS.indexOf(c) < 0)) throw new SBError('instanceCaps must be a subset of ' + CAPS.join(', '));
    settings.instanceCaps = CAPS.filter(c => b.instanceCaps.indexOf(c) >= 0);
  }
  saveSettings();
  broadcast('settings', settings);
  send(res, 200, settings);
});

/* colour-theme presets: the moods and effects, and the custom presets (the built-in ones ship in shared/ui.js) */
const themeList = () => ({ moods: SBUI.MOODS, alters: Object.keys(SBUI.ALTERS), presets: customThemes });
route('GET', /^\/api\/themes$/, (req, res) => send(res, 200, themeList()));
/** create a custom preset { label, mood, accent, alter, secondary, point }; any screen that may enter can */
route('POST', /^\/api\/themes$/, async (req, res) => {
  const b = await readJSONBody(req), a = actorOf(req, b);
  let t;
  try { t = SBUI.normTheme(b); } catch (e) { throw new SBError(e.message); }
  if (customThemes.length >= MAX_THEMES) throw new SBError(`at most ${MAX_THEMES} custom theme presets`, 'conflict');
  const id = 'my-' + Date.now().toString(36) + '-' + crypto.randomBytes(2).toString('hex');
  const p = Object.assign({ id }, t, { creator: a.inst || null, created: Date.now() });
  customThemes.push(p); saveThemes();
  broadcast('themes', themeList());
  send(res, 201, p);
});
/** delete a custom preset (its creator or the root); the built-in presets stay */
route('DELETE', /^\/api\/themes\/([^/]+)$/, (req, res, m) => {
  const a = actorOf(req, null), id = decodeURIComponent(m[1]), k = customThemes.findIndex(t => t.id === id);
  if (k < 0) throw new SBError(SBUI.THEMES[id] && SBUI.THEMES[id].builtin ? `${id} is a built-in theme preset` : 'no such theme preset: ' + id, SBUI.THEMES[id] ? 'forbidden' : 'not-found');
  if (a.inst && customThemes[k].creator !== a.inst) throw new SBError('only its creator or the root can delete ' + id, 'forbidden');
  customThemes.splice(k, 1); saveThemes();
  broadcast('themes', themeList());
  send(res, 200, { ok: true });
});

route('GET', /^\/api\/canvases$/, (req, res) => {
  const a = need(actorOf(req, null), 'sync/read');
  send(res, 200, listCanvases().filter(c => inScope(a.scope, c.id)));
});
route('POST', /^\/api\/canvases$/, async (req, res) => {
  const b = await readJSONBody(req);
  const a = need(actorOf(req, b), 'sys/canvas');
  const id = b.id || ('c' + new Date().toISOString().replace(/\D/g, '').slice(2, 14));
  // set the name, or leave it out (or random: true) for a random one
  if (b.name != null && !b.random && !core.cleanCanvasName(b.name)) throw new SBError('bad canvas name');
  const c = createCanvas(id, b.width, b.height, b.random ? '' : b.name, { segObj: b.segObj });
  if (sessionOn() && a.inst) grantCanvas(a.inst, c.id);
  send(res, 201, modelPayload(c));
});
const canvasFor = (a, m) => { const id = decodeURIComponent(m[1]); needCanvas(a, id); return getCanvas(id); };
route('GET', /^\/api\/canvases\/([^/]+)$/, (req, res, m) => send(res, 200, modelPayload(canvasFor(need(actorOf(req, null), 'sync/read'), m))));
/**
 * Freshness status without an approval: the canvas head a client compares with its own (the pad's FLIP uses it to
 * decide between fetching and flipping). A commit's own freshness check is POST .../approval (step 1), which also
 * issues the approval id.
 */
route('GET', /^\/api\/canvases\/([^/]+)\/head$/, (req, res, m) => {
  const c = canvasFor(need(actorOf(req, null), 'sync/read'), m), mm = c.model;
  send(res, 200, { id: c.id, version: mm.version, length: mm.length, cursor: mm.cursor, migratedTo: c.meta.migratedTo || null });
});
/** Rename: { name } (one line, at most core.NAME_MAX characters), or { random: true } for a random name. */
route('POST', /^\/api\/canvases\/([^/]+)\/rename$/, async (req, res, m) => {
  const b = await readJSONBody(req);
  const c = canvasFor(need(actorOf(req, b), 'sys/canvas'), m);
  const name = b.random ? core.randomCanvasName() : core.cleanCanvasName(b.name);
  if (!name) throw new SBError('bad canvas name');
  c.meta.name = name; c.writeMeta();
  send(res, 200, { ok: true, id: c.id, name });
});
route('DELETE', /^\/api\/canvases\/([^/]+)$/, (req, res, m) => {
  const c = canvasFor(need(actorOf(req, null), 'sys/destructive'), m);
  dropApply(c.id);
  canvases.delete(c.id);
  fs.rmSync(c.dir, { recursive: true, force: true });
  if (!listCanvases().some(x => canvasKey(x.id) === canvasKey(c.id))) revokeCanvas(c.id);
  if (front.canvasId === c.id) { front = { seq: (front.seq || 0) + 1, canvasId: null }; writeAtomic(FRONT_FILE, JSON.stringify(front)); broadcast('flip', { seq: front.seq }); }
  send(res, 200, { ok: true });
});
/* ---------------- commit approvals ----------------
 * Every commit attempt:
 *  1. The client checks its freshness: POST /api/canvases/<id>/approval { version }. If it is up to date, the server
 *     issues an approval id "<timestamp>-<random>" and appends it to the canvas's openSyncCurrent queue.
 *     An approval not used within APPROVAL_MS (1 minute) times out and is dropped.
 *     The current (first) element of the queue is reached through validSyncHead(c) — a function, since the current
 *     element changes as approvals are used up or time out.
 *  2. A client that is not up to date gets 409 "behind" and no approval: it fetches first (the pad: FLIP).
 *  3. The client sends its new changes as history log entries together with its approval id (POST .../commit or .../resize).
 *  4. If the approval id is validSyncHead, the changes are applied, the element is removed from the queue and the
 *     next one becomes current. Otherwise the commit is refused (409 "approval"), and the refused approval is
 *     removed from the queue as well.
 * Approvals are bound to the version they were issued for and to the instance that asked; after a commit the
 * remaining ones are stale (their clients are behind now) and are dropped when validSyncHead is next evaluated.
 *
 * The pad and the MCP server send a commit's entries in one request (step 3: compressed together with the approval id).
 * Batched transfer, kept for pads from before (they sent COMMIT_BATCH (24) entries at a time, in a wait - compress -
 * send loop):
 *  3a. Every batch but the last: POST .../commit/part { approval, part: n (0, 1, ...), entries (1-24 lines) }, gzipped.
 *      The server stages the lines on the approval (which must be validSyncHead and this instance's) and answers
 *      { received, staged }; the client waits for that answer before compressing and sending the next batch. Each part
 *      restarts the approval's timeout, so a long upload keeps its turn while other clients' approvals wait behind it.
 *  3b. The last batch goes to POST .../commit with staged: <number of parts sent>; the staged lines and the last batch
 *      are applied as ONE commit (one version, one history step, all or nothing). A refused or timed-out approval drops
 *      what was staged on it: the client starts over with a new approval.
 * A commit without "staged" carries all its entries in one request (the pad and the MCP server now).
 */
const COMMIT_BATCH = 24, MAX_PARTS = 4096;
const APPROVAL_MS = +process.env.SB_APPROVAL_MS || 60000;
const openSyncCurrent = c => c.openSyncCurrent || (c.openSyncCurrent = []);
function validSyncHead(c) {
  const q = openSyncCurrent(c), now = Date.now(), v = c.model.version;
  for (let i = q.length - 1; i >= 0; i--) if (now - q[i].at >= APPROVAL_MS || q[i].version !== v) q.splice(i, 1);
  return q[0] || null;
}
function issueApproval(c, version, inst) {
  const m = c.model;
  if (c.meta.migratedTo) throw new SBError(`behind: the canvas continued as ${c.meta.migratedTo}`, 'behind');
  if (version !== m.version) throw new SBError(`behind: the server has version ${m.version}, the client ${version} — fetch first (FLIP)`, 'behind');
  validSyncHead(c);
  const now = Date.now();
  const ap = { id: `${now}-${crypto.randomBytes(9).toString('base64url')}`, at: now, version, inst: inst || null };
  openSyncCurrent(c).push(ap);
  return ap;
}
/** Step 4: run apply() only for the approval that is validSyncHead (and belongs to this instance); it is used up either way. */
function withApproval(c, a, approval, apply) {
  const q = openSyncCurrent(c), head = validSyncHead(c);
  if (typeof approval !== 'string' || !approval) throw new SBError('a commit needs an approval id: POST /api/canvases/<id>/approval first', 'approval');
  if (!head || head.id !== approval || head.inst !== (a.inst || null)) {
    const k = q.findIndex(x => x.id === approval);
    if (k >= 0) q.splice(k, 1);
    throw new SBError(k >= 0 ? 'commit refused: another commit holds the current approval (validSyncHead) — request a new one'
      : `commit refused: approval unknown or timed out (over ${APPROVAL_MS / 1000} s)`, 'approval');
  }
  q.shift(); // the next element becomes current
  return apply();
}
route('POST', /^\/api\/canvases\/([^/]+)\/approval$/, async (req, res, m) => {
  const b = await readJSONBody(req);
  const a = need(actorOf(req, b), 'sync/write'), c = canvasFor(a, m);
  touchApply(c.id);
  const ap = issueApproval(c, b.version, a.inst);
  send(res, 200, { approval: ap.id, expiresAt: ap.at + APPROVAL_MS, queue: openSyncCurrent(c).length,
    head: { id: c.id, version: c.model.version, length: c.model.length, cursor: c.model.cursor } });
});
/** The approval a batched commit stages on: validSyncHead, issued to this instance (not used up here). */
function stagingApproval(c, a, approval) {
  const head = validSyncHead(c);
  if (!head || typeof approval !== 'string' || head.id !== approval || head.inst !== (a.inst || null))
    throw new SBError(`commit refused: approval unknown, timed out (over ${APPROVAL_MS / 1000} s) or not current (validSyncHead) — request a new one`, 'approval');
  return head;
}
const batchOf = (b, what) => {
  const lines = Array.isArray(b.entries) ? b.entries : [];
  if (lines.length > COMMIT_BATCH || !lines.every(l => typeof l === 'string')) throw new SBError(`${what}: up to ${COMMIT_BATCH} entry lines per batch`);
  return lines;
};
route('POST', /^\/api\/canvases\/([^/]+)\/commit\/part$/, async (req, res, m) => {
  const b = await readJSONBody(req);
  const a = need(actorOf(req, b), 'sync/write'), c = canvasFor(a, m), ap = stagingApproval(c, a, b.approval);
  touchApply(c.id);
  const lines = batchOf(b, 'commit part');
  if (!lines.length) throw new SBError('commit part: no entries');
  const staged = ap.staged || (ap.staged = { parts: 0, lines: [] });
  if (b.part !== staged.parts) throw new SBError(`commit part ${b.part} out of order: part ${staged.parts} is next`);
  if (staged.parts >= MAX_PARTS) throw new SBError(`a commit has at most ${MAX_PARTS} parts`, 'too-large');
  for (const l of lines) core.parseEntry(l); // a bad line is refused now, not after the whole upload
  staged.parts++; staged.lines.push(...lines);
  ap.at = Date.now(); // keeps the turn while the upload goes on
  send(res, 200, { received: b.part, staged: staged.parts, lines: staged.lines.length, expiresAt: ap.at + APPROVAL_MS });
});
route('POST', /^\/api\/canvases\/([^/]+)\/commit$/, async (req, res, m) => {
  const b = await readJSONBody(req);
  const a = actorOf(req, b), c0 = canvasFor(a, m);
  touchApply(c0.id);
  if (b.staged) { // the last batch of a batched commit: the staged lines come first
    const ap = stagingApproval(c0, a, b.approval), st = ap.staged || { parts: 0, lines: [] };
    if (st.parts !== b.staged) throw new SBError(`batched commit: ${b.staged} part(s) announced, ${st.parts} staged`);
    b.entries = st.lines.concat(batchOf(b, 'the last batch'));
  }
  // capability checks run after the approval is matched, so a refused attempt uses its approval up too
  const c = withApproval(c0, a, b.approval, () => { need(a, ...commitCaps(c0.model, b)); return commit(c0, Object.assign({}, b, { instance: a.inst })); });
  send(res, 200, modelPayload(c));
});
route('POST', /^\/api\/canvases\/([^/]+)\/resize$/, async (req, res, m) => {
  const b = await readJSONBody(req);
  const a = actorOf(req, b), c0 = canvasFor(a, m);
  send(res, 200, modelPayload(withApproval(c0, a, b.approval, () => { need(a, 'sync/write', 'sys/canvas'); return resizeCanvas(c0, Object.assign({}, b, { instance: a.inst })); })));
});
route('POST', /^\/api\/canvases\/([^/]+)\/gc$/, (req, res, m) => {
  const c = canvasFor(need(actorOf(req, null), 'sync/write'), m);
  send(res, 200, { removed: c.gc() });
});
route('POST', /^\/api\/canvases\/([^/]+)\/migrate$/, (req, res, m) => {
  // manual "continue on a new canvas" from the latest state
  const c = canvasFor(need(actorOf(req, null), 'sys/canvas'), m);
  send(res, 200, modelPayload(c.migrate(c.model.cursor)));
});
/**
 * PNG of a canvas state (for LLM tools and previews).
 *   ?cursor=N (default: current)  &max=1568 (longest edge, px)  &grid=100 (canvas px, 0 = off)  &boxes=1 (numbered segment boxes)
 */
route('GET', /^\/api\/canvases\/([^/]+)\/render\.png$/, (req, res, m) => {
  const c = canvasFor(need(actorOf(req, null), 'sync/read'), m), mm = c.model;
  const q = new URL(req.url, 'http://x').searchParams;
  const cursor = q.has('cursor') ? Math.max(0, Math.min(mm.length, parseInt(q.get('cursor'), 10) || 0)) : mm.cursor;
  const state = mm.stateAt(cursor);
  c.materializeState(state);
  const { w: cw, h: ch } = state.size;
  const ink = raster.composeState(core, state, cw, ch, sid => c.getRaster(sid), null);
  const max = Math.max(64, Math.min(core.LIMITS.RENDER_MAX, parseInt(q.get('max'), 10) || 1568));
  const scale = Math.min(1, max / Math.max(cw, ch));
  const boxes = q.get('boxes') === '1' ? state.order.map((id, k) => Object.assign({ n: k + 1 }, state.segs[id])) : [];
  const img = raster.annotate(raster.scaleRaster(ink, scale), { scale, grid: Math.max(0, parseInt(q.get('grid'), 10) || 0), boxes });
  res.setHeader('X-SB-Version', String(mm.version));
  res.setHeader('X-SB-Cursor', String(cursor));
  res.setHeader('X-SB-Scale', String(scale));
  res.setHeader('Access-Control-Expose-Headers', 'X-SB-Version, X-SB-Cursor, X-SB-Scale');
  send(res, 200, raster.encodePNG(img, b => zlib.deflateSync(b, { level: 6 })), 'image/png');
});
route('GET', /^\/api\/canvases\/([^/]+)\/src\/([^/]+)$/, (req, res, m) => {
  const c = canvasFor(need(actorOf(req, null), 'sync/read'), m);
  const id = m[2];
  if (!SRC_RE.test(id)) throw new SBError('bad source id', 'not-found');
  c.ensureSource(id);
  send(res, 200, fs.readFileSync(c.srcFile(id)));
});

route('POST', /^\/api\/flip$/, async (req, res) => {
  const b = await readJSONBody(req);
  needRoot(actorOf(req, b), 'flip the display');
  if (b.ended && !b.canvasId) { front = Object.assign({}, front, { seq: front.seq + 1, ui: Object.assign({}, front.ui, { ended: true }) }); broadcast('flip', { seq: front.seq }); return send(res, 200, front); }
  const id = b.canvasId || front.canvasId;
  if (!id) throw new SBError('no canvas to flip');
  settleApply(id, true); // pending commits of this canvas are applied first; this flip replaces their auto-flip
  const c = getCanvas(id);
  send(res, 200, flip(c, b.ui || null, b.previewCursor));
});
route('GET', /^\/api\/display$/, (req, res) => { needDisplay(req); send(res, 200, front); });
/** display events by long polling: ?after=<seq>&epoch=<epoch>&wait=1 (a reset answer carries hello {seq, settings}) */
route('GET', /^\/api\/events$/, (req, res) => {
  needDisplay(req);
  return displayFeed.poll(req, res, send, () => ({ seq: front.seq, settings }));
});

/* ---------------- snippets ----------------
 * Normal mode: one store, data/snippets/. Session mode: every instance has data/snippets/<code|root>/ and sees its own
 * store and its direct children's; data/snippets/ itself is the public store (shared with normal mode), filled by
 * publishing an instance snippet together with a comment (<name>.json next to <name>.bin).
 * Stores are named by ?store= (GET / DELETE) or "store" (POST body): an instance code, "root" or "public".
 */
const PUBLIC = 'public';
const ownStore = a => a.inst || 'root';
const storeDir = st => st === PUBLIC ? SNIP_DIR : path.join(SNIP_DIR, st);
const visibleStores = a => sessionOn() ? [ownStore(a)].concat(childrenOf(a.inst), [PUBLIC]) : [PUBLIC];
function storeFor(a, st) {
  st = st || (sessionOn() ? ownStore(a) : PUBLIC);
  if (visibleStores(a).indexOf(st) < 0) throw new SBError(`snippet store ${st} is not visible to this instance`, 'forbidden');
  return st;
}
const snipName = m => { const name = decodeURIComponent(m[1]); if (!SNIP_RE.test(name)) throw new SBError('bad snippet name', 'not-found'); return name; };
function listStore(st) {
  const dir = storeDir(st);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(n => n.endsWith('.bin')).map(n => {
    const b = fs.readFileSync(path.join(dir, n));
    const hd = core.blobHeader(new Uint8Array(b.buffer, b.byteOffset, b.length));
    const item = { name: n.slice(0, -4), w: hd.w, h: hd.h, store: st };
    const meta = st === PUBLIC ? readJSON(path.join(dir, n.slice(0, -4) + '.json'), null) : null;
    return meta ? Object.assign(item, { comment: meta.comment || '', by: meta.by || null }) : item;
  });
}
const query = req => new URL(req.url, 'http://x').searchParams;
route('GET', /^\/api\/snippets$/, (req, res) => {
  const a = need(actorOf(req, null), 'sync/read');
  send(res, 200, [].concat(...visibleStores(a).map(listStore)));
});
route('GET', /^\/api\/snippets\/([^/]+)$/, (req, res, m) => {
  const name = snipName(m), a = need(actorOf(req, null), 'sync/read');
  const f = path.join(storeDir(storeFor(a, query(req).get('store'))), name + '.bin');
  if (!fs.existsSync(f)) throw new SBError('no such snippet', 'not-found');
  send(res, 200, fs.readFileSync(f));
});
/** save into the caller's own store (session mode) or the single store (normal mode) */
route('POST', /^\/api\/snippets\/([^/]+)$/, async (req, res, m) => {
  const name = snipName(m), b = await readJSONBody(req);
  const a = need(actorOf(req, b), 'sync/write');
  const st = storeFor(a, b.store);
  if (sessionOn() && st !== ownStore(a)) throw new SBError(st === PUBLIC ? 'public snippets are made by publishing an instance snippet' : 'an instance saves only into its own snippet store', 'forbidden');
  let bytes;
  if (b.b64) { bytes = core.b64decode(b.b64); core.blobHeader(bytes); }
  else if (b.canvasId && b.seg) {
    needCanvas(a, b.canvasId);
    const c = getCanvas(b.canvasId);
    const g = c.model.current().segs[b.seg];
    if (!g) throw new SBError('segment not found in committed state: ' + b.seg);
    c.ensureSource(g.src);
    bytes = fs.readFileSync(c.srcFile(g.src));
  } else throw new SBError('need b64 or canvasId+seg');
  fs.mkdirSync(storeDir(st), { recursive: true });
  writeAtomic(path.join(storeDir(st), name + '.bin'), bytes);
  send(res, 201, { ok: true, name, store: st });
});
/** session mode: publish a snippet of the caller's store or a direct child's. body { store?, comment?, as? } */
route('POST', /^\/api\/snippets\/([^/]+)\/publish$/, async (req, res, m) => {
  const name = snipName(m), b = await readJSONBody(req); needSession();
  const a = need(actorOf(req, b), 'sync/write');
  const st = storeFor(a, b.store);
  if (st === PUBLIC) throw new SBError('that snippet is public already');
  const as = b.as == null || b.as === '' ? name : String(b.as);
  if (!SNIP_RE.test(as)) throw new SBError('bad public snippet name');
  const src = path.join(storeDir(st), name + '.bin');
  if (!fs.existsSync(src)) throw new SBError('no such snippet', 'not-found');
  const old = readJSON(path.join(SNIP_DIR, as + '.json'), null), by = ownStore(a);
  if (fs.existsSync(path.join(SNIP_DIR, as + '.bin')) && a.inst && (!old || old.by !== by)) throw new SBError(`public snippet ${as} exists (published by ${old ? old.by : 'normal mode'})`, 'conflict');
  writeAtomic(path.join(SNIP_DIR, as + '.bin'), fs.readFileSync(src));
  writeAtomic(path.join(SNIP_DIR, as + '.json'), JSON.stringify({ comment: String(b.comment || '').slice(0, 500), by, from: st, at: Date.now() }));
  send(res, 201, { ok: true, name: as, store: PUBLIC });
});
/** delete: normal mode any (sync/write); session mode the own store, or a public snippet the caller published (root: any) */
route('DELETE', /^\/api\/snippets\/([^/]+)$/, (req, res, m) => {
  const name = snipName(m), a = need(actorOf(req, null), 'sync/write');
  const st = storeFor(a, query(req).get('store'));
  if (sessionOn() && st !== ownStore(a)) {
    const meta = readJSON(path.join(SNIP_DIR, name + '.json'), null);
    if (st !== PUBLIC || (a.inst && (!meta || meta.by !== a.inst))) throw new SBError('this snippet is not yours to delete', 'forbidden');
  }
  unlinkQuiet(path.join(storeDir(st), name + '.bin'));
  if (st === PUBLIC) unlinkQuiet(path.join(SNIP_DIR, name + '.json'));
  send(res, 200, { ok: true });
});

/* ---------------- exchange: export / import (.skbd JSON, .sbml XML) and attachments ----------------
 * Export: canvases, segments (committed state) and snippets, as .skbd or .sbml (shared/exchange.js). The image
 * formats (png, jpeg, webp, pdf) are rendered by the pad from the same data.
 * Import: only the sboard formats — a canvas document becomes a new canvas; a snippet or segment document becomes a
 * snippet. Images and PDF come in only as attachment segments: the pad posts the original file together with the
 * preview raster it drew (POST .../attachments), then commits that raster as an ordinary NEW segment. The original is
 * kept per canvas under the preview's source id, so it follows the segment through POS / DUP / undo; MRG / SUB / RSZ
 * give the segment a derived source, i.e. turn it into plain ink.
 */
const ATT_MAX = 32 * 1024 * 1024;
const exportName = (base, fmt) => String(base).replace(/[^\w.~-]+/g, '_').slice(0, 60) + '.' + fmt;
function sendFile(res, name, bytes, type) {
  res.setHeader('Content-Disposition', `attachment; filename="${name.replace(/[^\x20-\x7e]|"/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`);
  res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
  send(res, 200, typeof bytes === 'string' ? Buffer.from(bytes, 'utf8') : bytes, type);
}
const docFormat = req => { const f = query(req).get('format') || 'skbd'; if (exchange.DOC_FORMATS.indexOf(f) < 0) throw new SBError('format must be skbd or sbml (images are rendered by the pad)'); return f; };
const b64file = f => core.b64encode(new Uint8Array(fs.readFileSync(f)));
const docHead = kind => ({ format: 'skbd', version: exchange.VERSION, kind, app: 'sboard', exportedAt: new Date().toISOString() });
function attachmentOf(c, src) {
  const meta = c.attMeta(src);
  return meta && fs.existsSync(c.attFile(src)) ? Object.assign({ name: meta.name, mime: meta.mime, size: meta.size, data: b64file(c.attFile(src)) }, meta.obj ? { obj: meta.obj } : {}) : null;
}

/**
 * A canvas export (.skbd / .sbml). First the canvas's source GC (the unreferenced-source clean up), then the sources:
 * those the timeline needs, and the source of every segment there is now (the committed state's common segments and its
 * default segment, derived ones materialised too), indexed by kind in the segmentSources metadata. Virtual segments
 * live only on the pad, which adds them to its own export (client/app.js exportCanvas).
 */
function canvasDoc(c) {
  c.gc();
  const m = c.model, sources = {}, attachments = {};
  const put = sid => {
    if (sources[sid]) return;
    if (!c.hasSource(sid)) throw new SBError('source missing on disk: ' + sid);
    sources[sid] = b64file(c.srcFile(sid));
  };
  for (const sid of m.allSources()) {
    // derived sources are recomputed from the history on import, unless nothing in it can (base snapshot)
    if (sid[0] === 'n' || !m.recipes.has(sid)) put(sid);
    const att = attachmentOf(c, sid); if (att) attachments[sid] = att;
  }
  const st = m.current(), segmentSources = { common: {}, default: {}, virtual: {} };
  c.materializeState(st);
  for (const id of st.order) {
    const sid = st.segs[id].src;
    put(sid);
    segmentSources[id === 'default' ? 'default' : 'common'][id] = sid;
  }
  const j = m.toJSON();
  return Object.assign(docHead('canvas'), {
    canvas: { id: c.id, name: c.meta.name || undefined, width: j.width, height: j.height, compressCount: j.compressCount, version: j.version, cursor: j.cursor,
      created: c.meta.created, migratedFrom: c.meta.migratedFrom || undefined, segObjMax: c.meta.segObj ? c.meta.segObj.maxBytes : undefined,
      base: { size: m.base.size, order: m.base.order.slice(), segs: m.base.segs }, backup: j.backup, history: j.history,
      commits: Array.isArray(c.meta.commits) ? c.meta.commits.map(s => s.join('-')).join(' ') : undefined }, // the history commit buffer's spans
    segmentSources, sources, attachments,
  });
}
function segmentDoc(c, segId) {
  const g = c.model.current().segs[segId];
  if (!g) throw new SBError(`segment ${segId} is not in the committed state of ${c.id} (commit first)`, 'not-found');
  c.ensureSource(g.src);
  const doc = Object.assign(docHead('segment'), { segment: { id: segId, canvas: c.id, x: g.x, y: g.y, w: g.w, h: g.h, src: g.src }, raster: b64file(c.srcFile(g.src)) });
  const att = attachmentOf(c, g.src); if (att) doc.attachments = { [g.src]: att };
  return doc;
}

/** A decoded raster blob, or a 400 that names what was wrong. */
function checkBlob(b64, what) {
  let bytes;
  try { bytes = core.b64decode(b64); decodeBlob(bytes); } catch (e) { throw new SBError(`${what}: not a valid raster (${e.message})`); }
  return bytes;
}
function freeCanvasId(want) {
  const base = canvasKey(want).slice(0, 34);
  if (!ID_RE.test(base)) throw new SBError('bad canvas id: ' + want);
  let id = base, k = 2;
  while (fs.existsSync(path.join(CANVAS_DIR, id))) id = `${base}_${k++}`;
  return id;
}
function importCanvas(doc, a, wantId) {
  const d = doc.canvas, blobs = new Map();
  for (const sid in doc.sources) {
    if (!SRC_RE.test(sid)) throw new SBError('bad source id: ' + sid);
    const bytes = checkBlob(doc.sources[sid], 'source ' + sid);
    if (sid[0] === 'n' && core.sourceIdForBlob(bytes) !== sid) throw new SBError(`source ${sid} does not match its content`);
    blobs.set(sid, bytes);
  }
  const size = d.base.size || {};
  const width = clampDim(size.w || d.width, 1600), height = clampDim(size.h || d.height, 1000);
  const base = { segs: d.base.segs, order: d.base.order, size: { w: width, h: height } };
  // the history commit buffer's spans ("from-to from-to ..."); none: one history entry per commit
  let commits = null;
  if (d.commits != null && d.commits !== '') {
    const tl = (d.backup || []).length + (d.history || []).length;
    commits = (Array.isArray(d.commits) ? d.commits : String(d.commits).trim().split(/\s+/).map(s => s.split('-'))).map(s => s.map(Number));
    let prev = 0;
    for (const s of commits) { if (s.length !== 2 || !Number.isInteger(s[0]) || !Number.isInteger(s[1]) || s[0] < prev || s[1] <= s[0] || s[1] > tl) throw new SBError('bad commit spans'); prev = s[1]; }
  }
  if ((d.history || []).length > LIM.HIST_SIZE) throw new SBError('history longer than this server keeps');
  let model;
  try {
    model = new core.CanvasModel({ id: 'import', compressCount: d.compressCount | 0, limits: LIM, base, backup: d.backup, history: d.history, cursor: d.cursor });
    const seen = new Set(), int = v => Number.isInteger(v) && Math.abs(v) <= 1e7, dim = v => Number.isInteger(v) && v >= 1 && v <= 1e7;
    for (const id of base.order) {
      const g = base.segs[id];
      if (seen.has(id) || !/^[A-Za-z0-9_-]{1,32}$/.test(id) || !g || !SRC_RE.test(g.src) || !int(g.x) || !int(g.y) || !dim(g.w) || !dim(g.h)) throw new SBError('bad base segment ' + id);
      seen.add(id);
    }
    if (Object.keys(base.segs).length !== seen.size) throw new SBError('base segments and their order do not match');
    for (const sid of model.allSources()) if (!blobs.has(sid) && !model.recipes.has(sid)) throw new SBError('the file lacks source ' + sid);
  } catch (e) { throw e instanceof SBError ? e : new SBError('bad canvas data: ' + e.message); }
  // only what the timeline needs is kept: the other segment sources of the file's metadata (a derived one the history
  // recomputes, a virtual segment's) are not written; a GC would remove them anyway
  const need = model.allSources();
  for (const sid of [...blobs.keys()]) if (!need.has(sid) || (sid[0] !== 'n' && model.recipes.has(sid))) blobs.delete(sid);
  const c = new Canvas(freeCanvasId(wantId || d.id));
  fs.mkdirSync(c.srcDir, { recursive: true });
  try {
    for (const [sid, bytes] of blobs) writeAtomic(c.srcFile(sid), bytes);
    for (const src in doc.attachments || {}) {
      const at = doc.attachments[src], bytes = core.b64decode(at.data);
      const fits = at.obj ? exchange.objectType(bytes, at.mime) === at.mime : exchange.sniff(bytes) === at.mime;
      if (!SRC_RE.test(src) || !fits) throw new SBError('attachment does not match its type: ' + (at.name || src));
      c.putAttachment(src, { name: String(at.name || 'attachment.' + (exchange.EXT[at.mime] || exchange.OBJ_EXT[at.mime])).slice(0, 200), mime: at.mime, obj: at.obj }, bytes);
    }
    writeAtomic(c.baseFile(0), JSON.stringify(model.base));
    writeAtomic(c.backupFile(0), model.backup.map(e => core.formatEntry(e) + '\n').join(''));
    writeAtomic(c.historyFile(0), model.history.map(e => core.formatEntry(e) + '\n').join(''));
    writeAtomic(c.f('temp.json'), JSON.stringify({ status: STATUS.NORMAL }));
    c.meta = { id: c.id, width, height, gen: 0, compressCount: model.compressCount, cursor: model.cursor, version: 0, created: Date.now(),
      name: core.cleanCanvasName(d.name) || core.randomCanvasName(), importedFrom: { id: String(d.id || ''), exportedAt: String(doc.exportedAt || ''), format: doc.format }, commits,
      ...(d.segObjMax != null || Object.values(doc.attachments || {}).some(a => a && a.obj) ? { segObj: { maxBytes: d.segObjMax != null ? segObjLimit(d.segObjMax) : SEGOBJ_DEFAULT } } : {}) };
    c.writeMeta();
    c.load();
    c.materializeState(c.model.current());
  } catch (e) {
    fs.rmSync(c.dir, { recursive: true, force: true });
    throw e instanceof SBError ? e : new SBError('bad canvas data: ' + e.message);
  }
  canvases.set(c.id, c);
  if (sessionOn() && a.inst) grantCanvas(a.inst, c.id);
  return c;
}
function importSnippet(doc, a, wantName, store) {
  const bytes = checkBlob(doc.raster, doc.kind);
  const st = storeFor(a, store);
  if (sessionOn() && st !== ownStore(a)) throw new SBError('an instance imports snippets only into its own store', 'forbidden');
  const from = doc.kind === 'snippet' ? doc.snippet.name : doc.segment.id;
  let base = String(wantName || from || 'imported').replace(/[^A-Za-z0-9 _.-]+/g, '_').slice(0, 34) || 'imported';
  let name = base, k = 2;
  while (fs.existsSync(path.join(storeDir(st), name + '.bin'))) name = `${base}_${k++}`;
  fs.mkdirSync(storeDir(st), { recursive: true });
  writeAtomic(path.join(storeDir(st), name + '.bin'), bytes);
  return { name, store: st };
}

route('GET', /^\/api\/canvases\/([^/]+)\/export$/, (req, res, m) => {
  const c = canvasFor(need(actorOf(req, null), 'sync/read'), m), f = docFormat(req);
  sendFile(res, exportName(c.id, f), exchange.encode(canvasDoc(c), f), exchange.MIME[f] + '; charset=utf-8');
});
route('GET', /^\/api\/canvases\/([^/]+)\/segments\/([^/]+)\/export$/, (req, res, m) => {
  const c = canvasFor(need(actorOf(req, null), 'sync/read'), m), seg = decodeURIComponent(m[2]), f = docFormat(req);
  sendFile(res, exportName(`${c.id}_${seg}`, f), exchange.encode(segmentDoc(c, seg), f), exchange.MIME[f] + '; charset=utf-8');
});
route('GET', /^\/api\/snippets\/([^/]+)\/export$/, (req, res, m) => {
  const name = snipName(m), a = need(actorOf(req, null), 'sync/read'), f = docFormat(req);
  const st = storeFor(a, query(req).get('store')), file = path.join(storeDir(st), name + '.bin');
  if (!fs.existsSync(file)) throw new SBError('no such snippet', 'not-found');
  const meta = st === PUBLIC ? readJSON(path.join(SNIP_DIR, name + '.json'), null) : null;
  const doc = Object.assign(docHead('snippet'), { snippet: { name, store: st, comment: meta ? meta.comment : undefined, by: meta ? meta.by : undefined }, raster: b64file(file) });
  sendFile(res, exportName(name, f), exchange.encode(doc, f), exchange.MIME[f] + '; charset=utf-8');
});
/**
 * Import an .skbd / .sbml file. body { data: file text, target?: 'canvas' | 'snippet', id?: new canvas id, name?: snippet name, store? }
 * target defaults to the document kind (segment documents always become snippets).
 */
route('POST', /^\/api\/import$/, async (req, res) => {
  const b = await readJSONBody(req);
  let doc;
  try { doc = exchange.decode(b.data); } catch (e) { throw new SBError(e.message); }
  if (doc.kind === 'client') throw new SBError('a client data file is opened in the pad (settings → data storage), not imported');
  const target = b.target || (doc.kind === 'canvas' ? 'canvas' : 'snippet');
  if (target === 'canvas') {
    if (doc.kind !== 'canvas') throw new SBError(`a ${doc.kind} file imports as a snippet, not a canvas`);
    const a = need(actorOf(req, b), 'sys/canvas');
    const c = importCanvas(doc, a, b.id);
    return send(res, 201, { kind: 'canvas', id: c.id, from: doc.canvas.id, format: doc.format, segments: Object.keys(c.model.current().segs).length });
  }
  if (target !== 'snippet') throw new SBError('target must be canvas or snippet');
  if (doc.kind === 'canvas') throw new SBError('a canvas file imports as a canvas (export a segment or snippet to import it as a snippet)');
  const a = need(actorOf(req, b), 'sync/write');
  send(res, 201, Object.assign({ kind: 'snippet', from: doc.kind, format: doc.format }, importSnippet(doc, a, b.name, b.store)));
});
/** Attachment original for a preview raster the pad is about to commit. body { src, name, mime, b64 } */
route('POST', /^\/api\/canvases\/([^/]+)\/attachments$/, async (req, res, m) => {
  const b = await readJSONBody(req);
  const c = canvasFor(need(actorOf(req, b), 'sync/write'), m);
  if (!SRC_RE.test(b.src || '') || b.src[0] !== 'n') throw new SBError('src must be the source id of the preview raster');
  if (exchange.ATTACH_MIMES.indexOf(b.mime) < 0) throw new SBError('attachments are png, jpeg, webp or pdf');
  const bytes = core.b64decode(String(b.b64 || ''));
  if (!bytes.length || bytes.length > ATT_MAX) throw new SBError(`attachment must be 1 byte to ${ATT_MAX >> 20} MiB`);
  if (exchange.sniff(bytes) !== b.mime) throw new SBError('file content is not ' + b.mime);
  const name = String(b.name || '').replace(/[\\/\x00-\x1f]+/g, '_').slice(0, 200) || 'attachment.' + exchange.EXT[b.mime];
  c.putAttachment(b.src, { name, mime: b.mime }, Buffer.from(bytes));
  send(res, 201, { src: b.src, name, mime: b.mime, size: bytes.length });
});
route('GET', /^\/api\/canvases\/([^/]+)\/attachments\/([^/]+)$/, (req, res, m) => {
  const c = canvasFor(need(actorOf(req, null), 'sync/read'), m), src = m[2], meta = SRC_RE.test(src) ? c.attMeta(src) : null;
  if (!meta || !fs.existsSync(c.attFile(src))) throw new SBError('no such attachment', 'not-found');
  res.setHeader('X-Content-Type-Options', 'nosniff'); // always a download, never shown as a page of this site
  sendFile(res, meta.name, fs.readFileSync(c.attFile(src)), meta.mime);
});

/* ---------------- segObj (segment objects) ----------------
 * A segObj segment keeps a file in a segment's place. The segment shows a card the pad draws (a square with the kind's
 * icon and the file name); the file is kept with the card's source id, like an attachment's original, marked obj (its
 * kind). Only canvases made with segObj support take them, each at most the canvas's limit. A commit may not merge,
 * subtract, capture or resize a segObj segment (core: ctx.sealed). Formats: images (png, jpeg, bmp, gif, webp), audio
 * (mp3, wav, opus, ogg, wma, midi, aac, m4a), video (mp4, mov, mkv, avi, webm), text (plain, markdown, xml) and pdf. */
/** a segObj file for a card the pad is about to commit. body { src, name, mime, b64 } */
route('POST', /^\/api\/canvases\/([^/]+)\/objects$/, async (req, res, m) => {
  const b = await readJSONBody(req);
  const c = canvasFor(need(actorOf(req, b), 'sync/write'), m);
  if (!c.meta.segObj) throw new SBError('this canvas has no segObj support (make a canvas with it)', 'forbidden');
  if (!SRC_RE.test(b.src || '') || b.src[0] !== 'n') throw new SBError('src must be the source id of the card raster');
  if (!exchange.OBJ_TYPES[b.mime]) throw new SBError('segObj formats: ' + exchange.OBJ_MIMES.join(', ') + ' (any other file can be a virtual segObj)');
  const bytes = core.b64decode(String(b.b64 || ''));
  if (!bytes.length) throw new SBError('the file is empty');
  if (bytes.length > c.meta.segObj.maxBytes) throw new SBError(`the file is over this canvas's segObj limit (${c.meta.segObj.maxBytes} bytes)`, 'too-large');
  if (exchange.objectType(bytes, b.mime) !== b.mime) throw new SBError('file content is not ' + b.mime);
  // a card shows one file: the same card again is fine only with the same file
  if (c.attMeta(b.src) && fs.existsSync(c.attFile(b.src)) && !Buffer.from(bytes).equals(fs.readFileSync(c.attFile(b.src)))) throw new SBError('this card already shows another file', 'conflict');
  const name = String(b.name || '').replace(/[\\/\x00-\x1f]+/g, '_').slice(0, 200) || 'object.' + exchange.OBJ_EXT[b.mime];
  c.putAttachment(b.src, { name, mime: b.mime, obj: exchange.OBJ_TYPES[b.mime] }, Buffer.from(bytes));
  send(res, 201, { src: b.src, name, mime: b.mime, size: bytes.length, obj: exchange.OBJ_TYPES[b.mime] });
});
/* ---------------- virtual segObj: the server copy ----------------
 * A file in no segObj format, or over the canvas's segObj limit, can only be a virtual segObj: a card on the pad's
 * virtual layer (never committed, kept on that pad) that points at a file. The file may stay on that pad only (a local
 * file it links), or be kept here so other pads can get it: unversioned (a replacement takes the old file's place, its
 * rev counts up), never shown by the server, only downloaded. The body is the raw file (no JSON, no Content-Encoding),
 * its name in X-SB-Name (URI-encoded); at most SB_VOBJ_MAX bytes (default 512 MiB). */
const VID_RE = /^v[a-z0-9]{12}$/;
const VOBJ_MAX = (() => { const n = Number(process.env.SB_VOBJ_MAX); return Number.isFinite(n) && n >= 1024 ? Math.floor(n) : 512 * 1048576; })();
const vobjName = req => { let n = ''; try { n = decodeURIComponent(String(req.headers['x-sb-name'] || '')); } catch (e) { /* as sent */ } return n.replace(/[\\/\x00-\x1f]+/g, '_').slice(0, 200) || 'file'; };
/** the request body into a file, streamed (never whole in memory) -> { size, hash, head } (hash: core.hashBytes) */
function receiveFile(req, file, limit) {
  return new Promise((resolve, reject) => {
    const enc = String(req.headers['content-encoding'] || 'identity').trim().toLowerCase();
    if (enc !== 'identity') { req.resume(); return reject(new SBError('send the file as it is (no Content-Encoding)', 'encoding')); }
    const len = Number(req.headers['content-length']);
    if (len > limit) { req.resume(); return reject(new SBError(`a virtual segObj is at most ${limit} bytes`, 'too-large')); }
    const part = file + '.part', out = fs.createWriteStream(part), h = core.hasher(), heads = [];
    let n = 0, failed = false, head = 0;
    const fail = e => { if (failed) return; failed = true; req.unpipe(out); out.destroy(); unlinkQuiet(part); req.resume(); reject(e); };
    req.on('data', d => {
      n += d.length;
      if (n > limit) return fail(new SBError(`a virtual segObj is at most ${limit} bytes`, 'too-large'));
      h.update(d); if (head < 64) { heads.push(d.subarray(0, 64 - head)); head += Math.min(d.length, 64 - head); }
    });
    req.on('error', fail); out.on('error', fail);
    out.on('finish', () => {
      if (failed) return;
      if (!n) { unlinkQuiet(part); return reject(new SBError('the file is empty')); }
      fs.renameSync(part, file);
      resolve({ size: n, hash: h.digest(), head: new Uint8Array(Buffer.concat(heads)) });
    });
    req.pipe(out);
  });
}
/** a file's type for the list: a segObj type when its first bytes or its name say so, else what the client says */
function vobjMime(head, name, claimed) {
  const s = exchange.sniff(head) || (exchange.media(head) || [])[0];
  if (s) { const n = exchange.mimeByName(name); return n && exchange.OBJ_TYPES[n] === exchange.OBJ_TYPES[s] ? n : s; }
  const c = String(claimed || '').split(';')[0].trim().toLowerCase();
  return exchange.mimeByName(name) || (/^[a-z]+\/[a-z0-9.+-]{1,80}$/.test(c) && c !== 'application/octet-stream' ? c : 'application/octet-stream');
}
async function storeVobj(req, c, vid, rev) {
  const d = path.join(c.dir, 'vobjs'); fs.mkdirSync(d, { recursive: true });
  const name = vobjName(req), r = await receiveFile(req, c.vobjFile(vid), VOBJ_MAX);
  const meta = { name, mime: vobjMime(r.head, name, req.headers['content-type']), size: r.size, hash: r.hash, rev, at: Date.now() };
  writeAtomic(path.join(d, vid + '.json'), JSON.stringify(meta));
  return Object.assign({ vid, canvas: c.id }, meta);
}
const vobjOf = (c, m) => { const meta = c.vobjMeta(m[2]); if (!meta || !fs.existsSync(c.vobjFile(m[2]))) throw new SBError('no such virtual segObj', 'not-found'); return meta; };
route('GET', /^\/api\/canvases\/([^/]+)\/vobjs$/, (req, res, m) => {
  const c = canvasFor(need(actorOf(req, null), 'sync/read'), m);
  send(res, 200, { canvas: c.id, max: VOBJ_MAX, items: c.vobjs().map(v => Object.assign({ canvas: c.id }, v)) });
});
/** a new server copy (raw body): only on a canvas with segObj support */
route('POST', /^\/api\/canvases\/([^/]+)\/vobjs$/, async (req, res, m) => {
  const c = canvasFor(need(actorOf(req, null), 'sync/write'), m);
  if (!c.meta.segObj) { req.resume(); throw new SBError('this canvas has no segObj support (make a canvas with it)', 'forbidden'); }
  send(res, 201, await storeVobj(req, c, 'v' + crypto.randomBytes(6).toString('hex'), 1));
});
/** a replacement in place (raw body): same vid, rev + 1, the old file is gone */
route('POST', /^\/api\/canvases\/([^/]+)\/vobjs\/([^/]+)$/, async (req, res, m) => {
  const c = canvasFor(need(actorOf(req, null), 'sync/write'), m);
  let old; try { old = vobjOf(c, m); } catch (e) { req.resume(); throw e; }
  send(res, 200, await storeVobj(req, c, m[2], (old.rev | 0) + 1));
});
route('GET', /^\/api\/canvases\/([^/]+)\/vobjs\/([^/]+)$/, (req, res, m) => {
  const c = canvasFor(need(actorOf(req, null), 'sync/read'), m), meta = vobjOf(c, m), file = c.vobjFile(m[2]);
  res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': fs.statSync(file).size, 'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff', 'Access-Control-Expose-Headers': 'Content-Disposition, X-SB-Rev, X-SB-Hash',
    'X-SB-Rev': String(meta.rev | 0), 'X-SB-Hash': String(meta.hash || ''),
    'Content-Disposition': `attachment; filename="${meta.name.replace(/[^\x20-\x7e]|"/g, '_')}"; filename*=UTF-8''${encodeURIComponent(meta.name)}` });
  fs.createReadStream(file).pipe(res);
});
route('DELETE', /^\/api\/canvases\/([^/]+)\/vobjs\/([^/]+)$/, (req, res, m) => {
  const c = canvasFor(need(actorOf(req, null), 'sys/segment'), m); vobjOf(c, m);
  unlinkQuiet(c.vobjFile(m[2])); unlinkQuiet(path.join(c.dir, 'vobjs', m[2] + '.json'));
  send(res, 200, { ok: true });
});
/** the segObj size limit of a canvas with segObj support. body { maxBytes } (sys/canvas) */
route('POST', /^\/api\/canvases\/([^/]+)\/segobj$/, async (req, res, m) => {
  const b = await readJSONBody(req);
  const c = canvasFor(need(actorOf(req, b), 'sys/canvas'), m);
  if (!c.meta.segObj) throw new SBError('segObj support is chosen when a canvas is made', 'forbidden');
  c.meta.segObj = { maxBytes: segObjLimit(b.maxBytes) }; c.writeMeta();
  send(res, 200, { id: c.id, segObj: c.meta.segObj });
});

/* gas2-mdl: the greeter / authenticator screen, the entry point of every instance */
const themeDef = k => {
  if (SBUI.THEMES[k] && SBUI.THEMES[k].builtin) return { id: k, builtin: true };
  const c = customThemes.find(t => t.id === k);
  return c ? Object.assign({ custom: true }, c) : null;
};
gas2Api = require('./gas2/server.js')({ route, send, html, readJSONBody, readJSON, writeAtomic, unlinkQuiet, SBError, actorOf, DATA, ROOT, instances,
  hasPassword, mayEnter, themeDef, themes: () => customThemes, setupPending, setRootPassword: (res, pw) => { setPassword('root', pw); issueSession(res, 'root'); } });

const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Content-Encoding, X-SB-Instance, X-SB-Name');
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  const pathname = decodeURI(new URL(req.url, 'http://x').pathname);
  if (setupPending() && gas2Api.setupGate(req, res, pathname)) return; // no root password yet: only gas2 answers
  for (const r of routes) {
    if (r.method !== req.method) continue;
    const m = r.re.exec(pathname);
    if (!m) continue;
    try { await r.fn(req, res, m); }
    catch (e) {
      const code = e.code === 'not-found' ? 404 : e.code === 'conflict' || e.code === 'behind' || e.code === 'approval' || e.code === 'asleep' ? 409 : e.code === 'gone' ? 410 : e.code === 'forbidden' ? 403 : e.code === 'auth' ? 401 : e.code === 'rate' ? 429 : e.code === 'too-large' ? 413 : e.code === 'encoding' ? 415 : e instanceof SBError ? 400 : 500;
      if (code === 500) console.error(e);
      if (res.headersSent) return;
      if (e.extra && e.extra.retryAfter > 0) res.setHeader('Retry-After', String(Math.ceil(e.extra.retryAfter / 1000)));
      send(res, code, Object.assign({ error: e.message, code: e.code || 'error' }, e.extra || {}));
    }
    return;
  }
  send(res, 404, { error: 'no route' });
});

/**
 * Where the server listens (security default): null = this computer only (127.0.0.1, plus ::1 where there is IPv6).
 * Other devices on the network (a pad on a tablet, the display on another PC) need --lan (= SB_HOST=0.0.0.0, every
 * interface) or --host <address>. SB_HOST takes an address too, or "lan"; "localhost" / "loopback" mean the default.
 */
function listenHost(argv, env) {
  let h = env.SB_HOST || '';
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--lan') h = '0.0.0.0';
    else if (argv[i] === '--host' && argv[i + 1]) h = argv[++i];
    else if (argv[i].startsWith('--host=')) h = argv[i].slice(7);
  }
  h = String(h).trim();
  if (!h || h === 'localhost' || h === 'loopback' || h === '127.0.0.1') return null;
  return h === 'lan' ? '0.0.0.0' : h;
}
/** the addresses other devices can use to reach a server listening on every interface (IPv4, not loopback) */
function lanAddresses() {
  const out = [];
  for (const list of Object.values(require('os').networkInterfaces())) for (const a of list || []) if (a.family === 'IPv4' || a.family === 4) if (!a.internal) out.push(a.address);
  return out;
}

if (require.main === module) {
  const host = listenHost(process.argv.slice(2), process.env);
  const ready = () => {
    const shown = host === null ? 'localhost' : host === '0.0.0.0' || host === '::' ? 'localhost' : host.includes(':') ? `[${host}]` : host;
    console.log(`sboard output end on http://${shown}:${PORT}`);
    console.log(`  input pad : http://${shown}:${PORT}/        display : http://${shown}:${PORT}/display`);
    if (host === null) console.log('  network   : this computer only. For other devices: npm run start:lan (or --lan, SB_HOST=0.0.0.0)');
    else if (host === '0.0.0.0' || host === '::') {
      const lan = lanAddresses();
      console.log(`  network   : every interface${lan.length ? ' — other devices use ' + lan.map(a => `http://${a}:${PORT}/`).join('  ') : ''}`);
    } else console.log(`  network   : ${host} only`);
    if (setupPending()) console.log(`  root      : no root password yet — set it now at http://${shown}:${PORT}/gas2 (the first visitor sets it)`);
    console.log(`  data      : ${DATA}   limits: hist ${LIM.HIST_SIZE}, keep ${LIM.KEEP}, max compress ${LIM.MAX_COMPRESS}`);
  };
  if (host === null) {
    server.listen(PORT, '127.0.0.1', ready);
    // the same server on the IPv6 loopback too (some clients resolve localhost to ::1); none there: IPv4 only
    const v6 = http.createServer(server.listeners('request')[0]);
    v6.on('error', () => { /* no IPv6 loopback, or the port is taken there */ });
    v6.listen(PORT, '::1');
  } else server.listen(PORT, host, ready);
  // Ctrl+C / stop: commits still in their quiet period get their final apply first (step 5)
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => {
    settleAll();
    process.exit(0);
  });
}
module.exports = { server, commit, flip, settleApply, settleAll, getCanvas, createCanvas, settings, instances, createInstance, CAPS, listenHost };
