#!/usr/bin/env node
/*
 * sboard output end — node.js server (no dependencies).
 * Stores every canvas, applies committed history, compacts history atomically,
 * keeps the temp buffer (current-state snapshot) and the front buffer shown on the display.
 *
 *   node server.js            PORT=8080  SB_DATA=./data
 *   test overrides: SB_HIST_SIZE, SB_KEEP, SB_MAX_COMPRESS
 */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const core = require('./shared/core.js');
const raster = require('./shared/raster.js');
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
const settings = Object.assign({ autoFlip: true }, readJSON(SETTINGS_FILE, {}));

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
const instances = readJSON(INST_FILE, {}); // code -> { name, created }
const saveInstances = () => writeAtomic(INST_FILE, JSON.stringify(instances));
function createInstance() {
  for (let i = 0; i < 1000; i++) {
    const code = FOODS[Math.floor(Math.random() * FOODS.length)] + String(Math.floor(Math.random() * 10000)).padStart(4, '0');
    if (instances[code]) continue; // unique among active instances
    instances[code] = { name: '', created: Date.now() };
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
let front = readJSON(FRONT_FILE, null) || { seq: 0, canvasId: null };
const sseClients = new Set();
function broadcast(type, data) {
  const msg = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of sseClients) { try { res.write(msg); } catch (e) { sseClients.delete(res); } }
}

/* ---------------- canvases ---------------- */
const canvases = new Map();

class Canvas {
  constructor(id) {
    this.id = id;
    this.dir = path.join(CANVAS_DIR, id);
    this.srcDir = path.join(this.dir, 'sources');
    this.rasterCache = new Map(); // LRU of decoded rasters
    this.pinned = new Set();      // sources uploaded by an in-flight commit (protected from gc)
  }
  f(name) { return path.join(this.dir, name); }
  baseFile(g) { return this.f(`base.${g}.json`); }
  backupFile(g) { return this.f(`backup.${g}.log`); }
  historyFile(g) { return this.f(`history.${g}.log`); }
  srcFile(id) { return path.join(this.srcDir, id + '.bin'); }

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

  /** Snapshot of the current state into the temp buffer. */
  saveTemp(status) {
    const st = this.model.current();
    this.setStatus(status, { version: this.model.version, cursor: this.model.cursor, state: st });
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
    const keep = this.model.allSources();
    let removed = 0;
    for (const name of fs.readdirSync(this.srcDir)) {
      const id = name.replace(/\.bin(\.tmp)?$/, '');
      if ((!keep.has(id) && !this.pinned.has(id)) || name.endsWith('.tmp')) { unlinkQuiet(path.join(this.srcDir, name)); removed++; this.rasterCache.delete(id); }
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
    this.meta = Object.assign({}, this.meta, { gen: ng, compressCount: this.meta.compressCount + 1, cursor: plan.backup.length });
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
    }
    writeAtomic(nc.historyFile(0), '');                            // 4. new history buffer
    nc.meta = { id: nc.id, width: this.meta.width, height: this.meta.height, gen: 0, compressCount: 0, // 5. count = 0
      cursor: plan.backup.length, version: m.version, created: Date.now(), migratedFrom: this.id };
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
function createCanvas(id, width, height) {
  if (!ID_RE.test(id || '')) throw new SBError('bad canvas id');
  const c = new Canvas(id);
  if (fs.existsSync(c.f('meta.json'))) throw new SBError('canvas exists: ' + id, 'conflict');
  fs.mkdirSync(c.srcDir, { recursive: true });
  writeAtomic(c.baseFile(0), JSON.stringify(core.emptyState()));
  writeAtomic(c.backupFile(0), '');
  writeAtomic(c.historyFile(0), '');
  c.meta = { id, width: clampDim(width, 1600), height: clampDim(height, 1000), gen: 0, compressCount: 0, cursor: 0, version: 0, created: Date.now() };
  writeAtomic(c.f('temp.json'), JSON.stringify({ status: STATUS.NORMAL }));
  c.writeMeta();
  c.load(); canvases.set(id, c);
  return c;
}
function clampDim(v, d) { v = Math.round(+v || d); return Math.max(64, Math.min(core.LIMITS.MAX_DIM, v)); }
function listCanvases() {
  const out = [];
  for (const name of fs.readdirSync(CANVAS_DIR)) {
    const meta = readJSON(path.join(CANVAS_DIR, name, 'meta.json'), null);
    if (!meta) continue;
    const temp = readJSON(path.join(CANVAS_DIR, name, 'temp.json'), {});
    const size = (temp.state && temp.state.size) || { w: meta.width, h: meta.height }; // temp buffer = latest state
    out.push({ id: meta.id, width: size.w, height: size.h, compressCount: meta.compressCount,
      version: meta.version, created: meta.created, migratedTo: meta.migratedTo || null, status: temp.status || 0 });
  }
  return out.sort((a, b) => (b.created || 0) - (a.created || 0));
}
function modelPayload(c) {
  return Object.assign(c.model.toJSON(), {
    status: c.temp.status, migratedTo: c.meta.migratedTo || null, migratedFrom: c.meta.migratedFrom || null,
    limits: LIM, autoFlip: settings.autoFlip,
  });
}

/* ---------------- commit / flip ---------------- */
/**
 * body: { version, keep, entries:[lines], cursor, ui? }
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
  const entries = lines.map(core.parseEntry);

  // dry run on the state the entries start from (also normalises inline rasters)
  const blobs = new Map();
  core.validateEntries(m.stateAt(keep), entries, {
    recipes: new Map(), onBlob: (id, b) => blobs.set(id, b),
    hasSource: id => blobs.has(id) || c.hasSource(id) || m.recipes.has(id),
  });
  const touched = [c];
  const pin = cv => { for (const [id, b] of blobs) { cv.putBlob(id, b); cv.pinned.add(id); } if (touched.indexOf(cv) < 0) touched.push(cv); };
  pin(c);
  try { c = applyCommit(c, body, keep, entries, pin); } finally { for (const cv of touched) cv.pinned.clear(); }
  if (settings.autoFlip && !inst) flip(c, body.ui || null); // only the root instance drives the display
  return c;
}
function applyCommit(c, body, keep, entries, pin) {
  const m = c.model;

  if (entries.length) {
    if (keep < m.length) {
      if (keep < m.backup.length) { c = c.compact(keep); pin(c); } // rebase inside the backup buffer
      else { m.truncate(keep); writeAtomic(c.historyFile(c.meta.gen), m.history.map(e => core.formatEntry(e) + '\n').join('')); }
    }
    c.model.cursor = c.model.length;
    for (const e of entries) {
      if (c.model.history.length >= LIM.HIST_SIZE) { c = c.compact(); pin(c); } // may migrate to a new canvas
      c.model.append(e);
      fs.appendFileSync(c.historyFile(c.meta.gen), core.formatEntry(e) + '\n');
    }
  }
  const mm = c.model;
  const clientEnd = keep + entries.length;
  const want = Number.isInteger(body.cursor) ? body.cursor : clientEnd;
  mm.cursor = entries.length ? Math.max(0, Math.min(mm.length, mm.length - Math.max(0, clientEnd - want)))
    : Math.max(0, Math.min(mm.length, want));
  mm.version += 1;
  c.meta.cursor = mm.cursor; c.meta.version = mm.version; c.writeMeta();
  c.materializeState(mm.current());
  c.saveTemp(STATUS.COMMITTED);
  return c;
}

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
    if (!Number.isInteger(v) || v < core.LIMITS.MIN_CANVAS || v > core.LIMITS.MAX_DIM) throw new SBError(`${name} must be an integer ${core.LIMITS.MIN_CANVAS}-${core.LIMITS.MAX_DIM}`);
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

/* ---------------- http ---------------- */
function send(res, code, body, type) {
  const isBuf = Buffer.isBuffer(body) || body instanceof Uint8Array;
  const data = isBuf || typeof body === 'string' ? body : JSON.stringify(body);
  res.writeHead(code, {
    'Content-Type': type || (isBuf ? 'application/octet-stream' : typeof body === 'string' ? 'text/plain; charset=utf-8' : 'application/json'),
    'Cache-Control': 'no-store',
  });
  res.end(isBuf ? Buffer.from(data.buffer, data.byteOffset, data.byteLength) : data);
}
function readBody(req, limit = 128 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = []; let n = 0;
    req.on('data', d => { n += d.length; if (n > limit) { reject(new SBError('body too large')); req.destroy(); } else chunks.push(d); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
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
route('GET', /^\/$/, (req, res) => serveFile(res, padFile(), 'text/html; charset=utf-8'));
route('GET', /^\/inst\/?$/, (req, res) => {
  const code = createInstance();
  res.writeHead(302, { Location: '/' + code, 'Cache-Control': 'no-store' }); res.end();
});
route('GET', /^\/([a-z]+\d{4})\/?$/, (req, res, m) => {
  if (!instances[m[1]]) return send(res, 404, instancePage(`instance ${m[1]} does not exist or has ended.`), 'text/html; charset=utf-8');
  serveFile(res, padFile(), 'text/html; charset=utf-8');
});
route('GET', /^\/([a-z]+\d{4})\/term\/?$/, (req, res, m) => {
  const code = m[1], was = !!instances[code];
  if (was) { delete instances[code]; saveInstances(); broadcast('instances', { ended: code }); }
  // the page also drops the ended instance's pad state (config + stash) from this browser
  send(res, was ? 200 : 404, instancePage(was ? `instance ${code} ended.` : `instance ${code} does not exist or has already ended.`, code), 'text/html; charset=utf-8');
});
route('GET', /^\/term\/?$/, (req, res) => send(res, 400, instancePage('the root instance cannot be ended.'), 'text/html; charset=utf-8'));
route('GET', /^\/api\/instances$/, (req, res) => send(res, 200, Object.keys(instances).map(code => Object.assign({ code }, instances[code]))));
route('GET', /^\/api\/instances\/([^/]+)$/, (req, res, m) => {
  const code = m[1];
  if (!INST_RE.test(code) || !instances[code]) throw new SBError('no such instance: ' + code, 'gone');
  send(res, 200, Object.assign({ code }, instances[code]));
});
route('POST', /^\/api\/instances\/([^/]+)$/, async (req, res, m) => {
  const code = m[1], b = await readJSONBody(req);
  if (!instances[code]) throw new SBError('no such instance: ' + code, 'gone');
  if (typeof b.name === 'string') instances[code].name = b.name.trim().slice(0, 40);
  saveInstances();
  send(res, 200, Object.assign({ code }, instances[code]));
});
route('GET', /^\/display\/?$/, (req, res) => serveFile(res, path.join(ROOT, 'display', 'display.html'), 'text/html; charset=utf-8'));
route('GET', /^\/shared\/(core|ui|raster)\.js$/, (req, res, m) => serveFile(res, path.join(ROOT, 'shared', m[1] + '.js'), 'text/javascript; charset=utf-8'));

route('GET', /^\/api\/info$/, (req, res) => send(res, 200, { name: 'sboard', limits: LIM, settings, front: { seq: front.seq, canvasId: front.canvasId } }));
route('GET', /^\/api\/settings$/, (req, res) => send(res, 200, settings));
route('POST', /^\/api\/settings$/, async (req, res) => {
  const b = await readJSONBody(req);
  if (typeof b.autoFlip === 'boolean') settings.autoFlip = b.autoFlip;
  writeAtomic(SETTINGS_FILE, JSON.stringify(settings));
  broadcast('settings', settings);
  send(res, 200, settings);
});

route('GET', /^\/api\/canvases$/, (req, res) => send(res, 200, listCanvases()));
route('POST', /^\/api\/canvases$/, async (req, res) => {
  const b = await readJSONBody(req);
  const id = b.id || ('c' + new Date().toISOString().replace(/\D/g, '').slice(2, 14));
  send(res, 201, modelPayload(createCanvas(id, b.width, b.height)));
});
route('GET', /^\/api\/canvases\/([^/]+)$/, (req, res, m) => send(res, 200, modelPayload(getCanvas(decodeURIComponent(m[1])))));
route('DELETE', /^\/api\/canvases\/([^/]+)$/, (req, res, m) => {
  const c = getCanvas(decodeURIComponent(m[1]));
  canvases.delete(c.id);
  fs.rmSync(c.dir, { recursive: true, force: true });
  if (front.canvasId === c.id) { front = { seq: (front.seq || 0) + 1, canvasId: null }; writeAtomic(FRONT_FILE, JSON.stringify(front)); broadcast('flip', { seq: front.seq }); }
  send(res, 200, { ok: true });
});
route('POST', /^\/api\/canvases\/([^/]+)\/commit$/, async (req, res, m) => {
  const b = await readJSONBody(req);
  const c = commit(getCanvas(decodeURIComponent(m[1])), b);
  send(res, 200, modelPayload(c));
});
route('POST', /^\/api\/canvases\/([^/]+)\/resize$/, async (req, res, m) => {
  const b = await readJSONBody(req);
  send(res, 200, modelPayload(resizeCanvas(getCanvas(decodeURIComponent(m[1])), b)));
});
route('POST', /^\/api\/canvases\/([^/]+)\/gc$/, (req, res, m) => {
  const c = getCanvas(decodeURIComponent(m[1]));
  send(res, 200, { removed: c.gc() });
});
route('POST', /^\/api\/canvases\/([^/]+)\/migrate$/, (req, res, m) => {
  // manual "continue on a new canvas" from the latest state
  const c = getCanvas(decodeURIComponent(m[1]));
  send(res, 200, modelPayload(c.migrate(c.model.cursor)));
});
/**
 * PNG of a canvas state (for LLM tools and previews).
 *   ?cursor=N (default: current)  &max=1568 (longest edge, px)  &grid=100 (canvas px, 0 = off)  &boxes=1 (numbered segment boxes)
 */
route('GET', /^\/api\/canvases\/([^/]+)\/render\.png$/, (req, res, m) => {
  const c = getCanvas(decodeURIComponent(m[1])), mm = c.model;
  const q = new URL(req.url, 'http://x').searchParams;
  const cursor = q.has('cursor') ? Math.max(0, Math.min(mm.length, parseInt(q.get('cursor'), 10) || 0)) : mm.cursor;
  const state = mm.stateAt(cursor);
  c.materializeState(state);
  const { w: cw, h: ch } = state.size;
  const ink = raster.composeState(core, state, cw, ch, sid => c.getRaster(sid), null);
  const max = Math.max(64, Math.min(core.LIMITS.MAX_DIM, parseInt(q.get('max'), 10) || 1568));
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
  const c = getCanvas(decodeURIComponent(m[1]));
  const id = m[2];
  if (!SRC_RE.test(id)) throw new SBError('bad source id', 'not-found');
  c.ensureSource(id);
  send(res, 200, fs.readFileSync(c.srcFile(id)));
});

route('POST', /^\/api\/flip$/, async (req, res) => {
  const b = await readJSONBody(req);
  if (b.ended && !b.canvasId && !b.instance) { front = Object.assign({}, front, { seq: front.seq + 1, ui: Object.assign({}, front.ui, { ended: true }) }); broadcast('flip', { seq: front.seq }); return send(res, 200, front); }
  if (instanceOf(b)) throw new SBError('only the root instance flips the display', 'forbidden');
  const id = b.canvasId || front.canvasId;
  if (!id) throw new SBError('no canvas to flip');
  const c = getCanvas(id);
  send(res, 200, flip(c, b.ui || null, b.previewCursor));
});
route('GET', /^\/api\/display$/, (req, res) => send(res, 200, front));
route('GET', /^\/api\/events$/, (req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
  res.write(`event: hello\ndata: ${JSON.stringify({ seq: front.seq, settings })}\n\n`);
  sseClients.add(res);
  const ping = setInterval(() => res.write(': ping\n\n'), 25000);
  req.on('close', () => { clearInterval(ping); sseClients.delete(res); });
});

route('GET', /^\/api\/snippets$/, (req, res) => {
  const list = fs.readdirSync(SNIP_DIR).filter(n => n.endsWith('.bin')).map(n => {
    const b = fs.readFileSync(path.join(SNIP_DIR, n));
    const hd = core.blobHeader(new Uint8Array(b.buffer, b.byteOffset, b.length));
    return { name: n.slice(0, -4), w: hd.w, h: hd.h };
  });
  send(res, 200, list);
});
route('GET', /^\/api\/snippets\/([^/]+)$/, (req, res, m) => {
  const name = decodeURIComponent(m[1]);
  if (!SNIP_RE.test(name)) throw new SBError('bad snippet name', 'not-found');
  const f = path.join(SNIP_DIR, name + '.bin');
  if (!fs.existsSync(f)) throw new SBError('no such snippet', 'not-found');
  send(res, 200, fs.readFileSync(f));
});
route('POST', /^\/api\/snippets\/([^/]+)$/, async (req, res, m) => {
  const name = decodeURIComponent(m[1]);
  if (!SNIP_RE.test(name)) throw new SBError('bad snippet name');
  const b = await readJSONBody(req);
  let bytes;
  if (b.b64) { bytes = core.b64decode(b.b64); core.blobHeader(bytes); }
  else if (b.canvasId && b.seg) {
    const c = getCanvas(b.canvasId);
    const g = c.model.current().segs[b.seg];
    if (!g) throw new SBError('segment not found in committed state: ' + b.seg);
    c.ensureSource(g.src);
    bytes = fs.readFileSync(c.srcFile(g.src));
  } else throw new SBError('need b64 or canvasId+seg');
  writeAtomic(path.join(SNIP_DIR, name + '.bin'), bytes);
  send(res, 201, { ok: true, name });
});
route('DELETE', /^\/api\/snippets\/([^/]+)$/, (req, res, m) => {
  const name = decodeURIComponent(m[1]);
  if (!SNIP_RE.test(name)) throw new SBError('bad snippet name');
  unlinkQuiet(path.join(SNIP_DIR, name + '.bin'));
  send(res, 200, { ok: true });
});

const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  const pathname = decodeURI(new URL(req.url, 'http://x').pathname);
  for (const r of routes) {
    if (r.method !== req.method) continue;
    const m = r.re.exec(pathname);
    if (!m) continue;
    try { await r.fn(req, res, m); }
    catch (e) {
      const code = e.code === 'not-found' ? 404 : e.code === 'conflict' ? 409 : e.code === 'gone' ? 410 : e.code === 'forbidden' ? 403 : e instanceof SBError ? 400 : 500;
      if (code === 500) console.error(e);
      if (!res.headersSent) send(res, code, { error: e.message, code: e.code || 'error' });
    }
    return;
  }
  send(res, 404, { error: 'no route' });
});

if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`sboard output end on http://localhost:${PORT}`);
    console.log(`  input pad : http://localhost:${PORT}/        display : http://localhost:${PORT}/display`);
    console.log(`  data      : ${DATA}   limits: hist ${LIM.HIST_SIZE}, keep ${LIM.KEEP}, max compress ${LIM.MAX_COMPRESS}`);
  });
}
module.exports = { server, commit, flip, getCanvas, createCanvas, settings, instances, createInstance };
