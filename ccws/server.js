/*
 * ccws-web (cumulative collaborative workspace) — the server side of the 2-D virtual workspace (/ccws, /space).
 *
 * Mounted by wspc/server.js (so it needs --wspc); one ccws space per server, shared by everyone. Most of the work
 * (map, avatar, bag, pockets, the apps) runs in the browser: the server keeps only what is shared —
 *   the map            <data>/ccws/map.sbml (kind ccws-map): floors and their MapObjs (fixed parts). Floor 1 is the
 *                      lobby; every wspc workspace is one floor above it (numbers stay once given).
 *   placed objects     their place (floor, x) and state, as .sbml object documents (shared/ccws.js). On a workspace
 *                      floor an object is a wspc entry of that workspace (folder "ccws", type data, ext sbml,
 *                      meta.ccws = object); in the lobby, which is not a workspace, <data>/ccws/lobby/<id>.sbml.
 *                      No history: a save replaces the state atomically, guarded by the state code (POST
 *                      …/objects/<id>/state { code } -> 409 when another save came first).
 *   notices            <data>/ccws/notices.json — posted by instances with sys/canvas and sys/destructive.
 *   mirror channels    <data>/ccws/mirrors/<cid>.json + .sbml (the wspc chat-channel format); a mirror object only
 *                      refers to one ({ id, key }); entered with the mirror's key or a shard's token (the ccws
 *                      invitation), not through a workspace. A mirror whose channel is gone is a broken mirror:
 *                      it can be destroyed (POST …/objects/<id>/destroy on the map; the bag deletes its own).
 *   sketch canvases    pad canvases ob_<object>_<n> holding a sketchboard's canvases while it is used.
 * Avatars, bags and pockets are never sent here.
 *
 * Floors: entering a workspace floor needs the workspace's instance index (wspc rules); placing, picking up and
 * saving objects need sync/write there (the ccws folder is wspc-public for read + write, so the index is enough
 * unless someone narrows it). The lobby is open to every instance that can enter (sync/read; sync/write to change).
 *
 * Placing (6 steps): POST /place {floor,x,id,kind,size} -> 200 {ticket}  (placement allowed)
 *                    POST /place/<t>/data {sbml}       -> 200 {ready}   (object ready to be placed)
 *                    POST /place/<t>/ack               -> 201 {object}  (placed; the client then removes it from the bag)
 * Picking up (roles swapped): POST /pick {id} -> 200 {ticket} (allowed; the object is locked)
 *                    GET /pick/<t>                     -> 200 {sbml}    (the server sends the data)
 *                    POST /pick/<t>/ready              -> 200 {ack}     (client ready -> removed from the map; client shows it)
 * Tickets live 60 s.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const C = require('../shared/ccws.js');

module.exports = function mountCcws(ctx, wx) {
  const { route, send, readJSONBody, readJSON, writeAtomic, unlinkQuiet, SBError, actorOf, need, DATA, ROOT, query, mayEnter, loginPage, instancePage, instances,
    exchange: X, canvasStateDoc, padCopy, getCanvas } = ctx;
  const bad = (m, code) => new SBError(m, code);
  const now = () => Date.now();
  const who = a => a.inst || 'root';
  const sha = s => crypto.createHash('sha1').update(s).digest('hex');
  const CC = path.join(DATA, 'ccws');
  const LOBBY = path.join(CC, 'lobby'), MIRRORS = path.join(CC, 'mirrors');
  for (const d of [CC, LOBBY, MIRRORS]) fs.mkdirSync(d, { recursive: true });
  const MAP_FILE = path.join(CC, 'map.sbml'), NOTICE_FILE = path.join(CC, 'notices.json');
  const MAX_OBJECT = 48 * 1024 * 1024, MAX_PER_FLOOR = 500, TICKET_MS = 60000;
  const nextCode = (prev, body) => `${(parseInt(prev, 10) || 0) + 1}-${sha(body).slice(0, 6)}`;

  /* ---------------- events (SSE): objects <floor>, notices, map ---------------- */
  const clients = new Set();
  function emit(type, data) { const line = `event: ${type}\ndata: ${JSON.stringify(data || {})}\n\n`; for (const r of clients) { try { r.write(line); } catch (e) { clients.delete(r); } } }

  /* ---------------- the map: floors and MapObjs ---------------- */
  /** the floors, synced with the workspaces (new ones get the next number; deleted ones leave) */
  function floors() {
    let list = [];
    try { list = C.decodeMap(fs.readFileSync(MAP_FILE, 'utf8')); } catch (e) { list = []; }
    let changed = !list.length;
    if (!list.some(f => f.n === 1)) { list.unshift(C.defaultFloor(1)); changed = true; }
    const ws = wx.listWs(), known = new Set(list.filter(f => f.ws).map(f => f.ws));
    const kept = list.filter(f => f.kind === 'lobby' || (f.ws && ws.indexOf(f.ws) >= 0));
    if (kept.length !== list.length) { list = kept; changed = true; }
    const order = ws.map(id => ({ id, w: readJSON(path.join(wx.wsDir(id), 'workspace.json'), {}) || {} })).sort((p, q) => (p.w.created || 0) - (q.w.created || 0) || p.id.localeCompare(q.id));
    for (const { id, w } of order) {
      const f = list.find(x => x.ws === id);
      if (!known.has(id)) { const n = Math.max(1, ...list.map(x => x.n)) + 1; list.push(Object.assign(C.defaultFloor(n, w.name), { ws: id })); changed = true; }
      else if (f && w.name && f.name !== w.name) { f.name = w.name; changed = true; }
    }
    list.sort((p, q) => p.n - q.n);
    if (changed) writeAtomic(MAP_FILE, C.encodeMap(list));
    return list;
  }
  const floorOf = n => { const f = floors().find(x => x.n === (n | 0)); if (!f) throw bad('no such floor: ' + n, 'not-found'); return f; };
  const copyActor = a => Object.assign({}, a, { caps: a.caps.slice(), scope: a.scope.slice() });
  /** the ccws folder of a workspace (created on first use: wspc-public read + write) */
  function ccwsFolder(wsId) {
    const f = wx.folders(wsId).find(x => x.ccws === true);
    return f || wx.makeFolder(wsId, 'ccws', 'root', null, { by: 'root', ccws: true, perm: 'wspc-public', plist: '', pcaps: 'sync/read,sync/write' });
  }
  /** what the actor may do on a floor: { enter, write, w, a } (enter = false when the instance index does not list it) */
  function floorAccess(a, f) {
    if (f.kind === 'lobby') return { enter: a.caps.indexOf('sync/read') >= 0, write: a.caps.indexOf('sync/write') >= 0 };
    const b = copyActor(a);
    let w; try { w = wx.access(b, f.ws); } catch (e) { return { enter: false, write: false }; }
    const fd = ccwsFolder(f.ws), list = wx.folders(f.ws);
    return { enter: wx.mayDo(b, w, list, fd.id, null, 'sync/read'), write: wx.mayDo(b, w, list, fd.id, null, 'sync/write'), w, a: b, folder: fd };
  }
  function needFloor(a, f, write) {
    const acc = floorAccess(a, f);
    if (!acc.enter) throw bad(f.kind === 'lobby' ? `instance ${a.inst} lacks sync/read` : `instance ${a.inst} is not in the instance index of floor ${f.n} (${f.name})`, 'forbidden');
    if (write && !acc.write) throw bad(`instance ${a.inst} cannot change objects on floor ${f.n}`, 'forbidden');
    return acc;
  }

  /* ---------------- placed objects ---------------- */
  const lobbyFile = id => path.join(LOBBY, id + '.sbml');
  /** object id -> { floor, file (lobby) | eid (workspace floor) } */
  let index = null;
  function buildIndex() {
    index = new Map();
    for (const n of fs.readdirSync(LOBBY)) { const m = /^(o[0-9a-f]{10})\.sbml$/.exec(n); if (m) index.set(m[1], { floor: 1, file: lobbyFile(m[1]) }); }
    for (const f of floors()) {
      if (f.kind === 'lobby') continue;
      const fd = wx.folders(f.ws).find(x => x.ccws === true); if (!fd) continue;
      const dir = path.join(wx.folderDir(f.ws, fd.id), 'entries');
      if (!fs.existsSync(dir)) continue;
      for (const eid of fs.readdirSync(dir)) { try { const m = wx.readMeta(path.join(dir, eid)); if (m.ccws === 'object' && C.OID.test(m.oid || '')) index.set(m.oid, { floor: f.n, ws: f.ws, eid }); } catch (e) { /* not an object */ } }
    }
  }
  /** the stored object: { o (decoded), body, loc, e (wspc entry) } — or null */
  function load(id) {
    if (!C.OID.test(id || '')) return null;
    if (!index) buildIndex();
    let loc = index.get(id);
    const read = l => {
      if (!l) return null;
      if (l.file) { if (!fs.existsSync(l.file)) return null; const body = fs.readFileSync(l.file, 'utf8'); return { o: C.decode(body), body, loc: l }; }
      let e; try { e = wx.entryOf(l.eid); } catch (err) { return null; }
      if (e.meta.ccws !== 'object' || e.meta.oid !== id) return null;
      const body = fs.readFileSync(wx.contentFile(e), 'utf8');
      const fl = floors().find(x => x.ws === e.ws);
      return { o: C.decode(body), body, loc: Object.assign({}, l, { floor: fl ? fl.n : l.floor }), e };
    };
    let r = read(loc);
    if (!r) { buildIndex(); loc = index.get(id); r = read(loc); } // moved or deleted through wspc: look again
    return r;
  }
  function onFloor(f) {
    if (!index) buildIndex();
    const out = [];
    for (const [id, l] of index) {
      if (l.floor !== f.n) continue;
      try {
        const r = load(id); if (!r || r.loc.floor !== f.n) continue;
        const s = C.summary(Object.assign(r.o, { floor: f.n }));
        if (s.kind === 'mirror' && r.o.channel && !channelExists(r.o.channel.id)) s.broken = true;
        out.push(s);
      } catch (e) { /* a broken document is skipped */ }
    }
    return out.sort((p, q) => p.x - q.x);
  }
  /** write a placed object (create or replace), atomically; returns its new state code */
  function store(f, acc, o, existing) {
    o.floor = f.n;
    o.code = nextCode(existing ? existing.o.code : o.code, JSON.stringify([o.data, o.text, o.canvases, o.channel, o.x]));
    const body = C.encode(o);
    if (Buffer.byteLength(body) > MAX_OBJECT) throw bad(`an object is at most ${MAX_OBJECT >> 20} MiB`, 'too-large');
    if (f.kind === 'lobby') { writeAtomic(lobbyFile(o.id), body); index.set(o.id, { floor: 1, file: lobbyFile(o.id) }); return o.code; }
    if (existing && existing.e) {
      const e = existing.e;
      writeAtomic(wx.contentFile(e), body); writeAtomic(wx.verFile(e, 0, 'snap'), body);
      Object.assign(e.meta, { size: Buffer.byteLength(body), updated: now(), code: o.code });
      wx.writeMeta(e.dir, e.meta);
      return o.code;
    }
    const sys = { inst: null, caps: [], scope: ['*'] };
    const e = wx.createEntry(acc.w, sys, { folder: acc.folder.id, type: 'data', ext: 'sbml', name: 'ob-' + o.id, body });
    Object.assign(e.meta, { ccws: 'object', oid: o.id, kind: o.kind, code: o.code, by: o.by || 'root' });
    wx.writeMeta(e.dir, e.meta);
    index.set(o.id, { floor: f.n, ws: f.ws, eid: e.meta.id });
    return o.code;
  }
  function unstore(r) {
    if (r.loc.file) unlinkQuiet(r.loc.file); else if (r.e) wx.removeEntry(r.e);
    index.delete(r.o.id);
  }

  /* ---------------- tickets: placing and picking up ---------------- */
  const tickets = new Map(); // id -> { type, by, floor, x, id, kind, stage, at, o }
  const locks = new Map(); // object id -> ticket id (pick-ups in progress, and ids being placed)
  function sweep() {
    const t = now();
    for (const [k, x] of tickets) if (t - x.at > TICKET_MS) { tickets.delete(k); if (locks.get(x.id) === k) locks.delete(x.id); }
  }
  setInterval(sweep, 10000).unref();
  function ticketOf(a, k, type) {
    sweep();
    const x = tickets.get(String(k || ''));
    if (!x || x.type !== type) throw bad(`no such ${type} ticket (it lives ${TICKET_MS / 1000} s)`, 'gone');
    if (x.by !== who(a)) throw bad('the ticket belongs to another instance', 'forbidden');
    return x;
  }
  const newTicket = x => { const k = 't' + crypto.randomBytes(8).toString('hex'); tickets.set(k, Object.assign(x, { at: now() })); locks.set(x.id, k); return k; };

  route('POST', /^\/ccws\/api\/place$/, async (req, res) => {
    const b = await readJSONBody(req), a = actorOf(req, b), f = floorOf(b.floor);
    needFloor(a, f, true);
    const id = String(b.id || ''), x = Number(b.x), size = Number(b.size) || 0;
    if (!C.OID.test(id)) throw bad('object id must be o + 10 hex digits');
    if (!C.KINDS[b.kind]) throw bad('unknown object kind: ' + b.kind);
    if (!(x >= 0 && x <= f.width)) throw bad(`x must be 0-${f.width} on floor ${f.n}`);
    if (size > MAX_OBJECT) throw bad(`an object is at most ${MAX_OBJECT >> 20} MiB`, 'too-large');
    sweep();
    if (locks.has(id) || load(id)) throw bad(`object ${id} is already on the map`, 'conflict');
    if (onFloor(f).length >= MAX_PER_FLOOR) throw bad(`floor ${f.n} holds ${MAX_PER_FLOOR} objects at most`, 'conflict');
    const k = newTicket({ type: 'place', by: who(a), floor: f.n, x: Math.round(x), id, kind: b.kind, stage: 'allowed' });
    send(res, 200, { ticket: k, step: 'placement allowed', floor: f.n, x: Math.round(x), expiresAt: tickets.get(k).at + TICKET_MS });
  });
  route('POST', /^\/ccws\/api\/place\/(t[0-9a-f]{16})\/data$/, async (req, res, m) => {
    const b = await readJSONBody(req), a = actorOf(req, b), t = ticketOf(a, m[1], 'place');
    if (t.stage !== 'allowed') throw bad('the object data was already sent', 'conflict');
    let o; try { o = C.decode(String(b.sbml || '')); } catch (e) { throw bad(e.message); }
    if (o.id !== t.id || o.kind !== t.kind) throw bad('the object is not the one the placement was allowed for', 'conflict');
    o.x = t.x; o.floor = t.floor; o.by = o.by || who(a);
    t.o = o; t.stage = 'ready';
    send(res, 200, { ticket: m[1], step: 'object ready to be placed', ready: true });
  });
  route('POST', /^\/ccws\/api\/place\/(t[0-9a-f]{16})\/ack$/, async (req, res, m) => {
    const b = await readJSONBody(req), a = actorOf(req, b), t = ticketOf(a, m[1], 'place');
    if (t.stage !== 'ready') throw bad('send the object data first', 'conflict');
    const f = floorOf(t.floor), acc = needFloor(a, f, true);
    tickets.delete(m[1]); locks.delete(t.id);
    if (load(t.id)) throw bad(`object ${t.id} is already on the map`, 'conflict');
    store(f, acc, t.o, null);
    emit('objects', { floor: f.n, placed: t.id });
    send(res, 201, { step: 'placed', object: C.summary(t.o) });
  });
  route('POST', /^\/ccws\/api\/pick$/, async (req, res) => {
    const b = await readJSONBody(req), a = actorOf(req, b), r = load(String(b.id || ''));
    if (!r) throw bad('no such object on the map: ' + b.id, 'not-found');
    needFloor(a, floorOf(r.loc.floor), true);
    sweep();
    if (locks.has(r.o.id)) throw bad('someone else is picking this object up', 'conflict');
    const k = newTicket({ type: 'pick', by: who(a), floor: r.loc.floor, x: r.o.x, id: r.o.id, kind: r.o.kind, stage: 'allowed' });
    send(res, 200, { ticket: k, step: 'pick-up allowed', expiresAt: tickets.get(k).at + TICKET_MS });
  });
  route('GET', /^\/ccws\/api\/pick\/(t[0-9a-f]{16})$/, (req, res, m) => {
    const a = actorOf(req, null), t = ticketOf(a, m[1], 'pick'), r = load(t.id);
    if (!r) { tickets.delete(m[1]); locks.delete(t.id); throw bad('the object is gone', 'gone'); }
    const o = Object.assign({}, r.o); delete o.floor; delete o.x;
    t.stage = 'sent'; t.code = r.o.code;
    send(res, 200, { ticket: m[1], step: 'object data', sbml: C.encode(o), code: r.o.code });
  });
  route('POST', /^\/ccws\/api\/pick\/(t[0-9a-f]{16})\/ready$/, async (req, res, m) => {
    const b = await readJSONBody(req), a = actorOf(req, b), t = ticketOf(a, m[1], 'pick');
    if (t.stage !== 'sent') throw bad('take the object data first (GET the ticket)', 'conflict');
    const r = load(t.id);
    tickets.delete(m[1]); locks.delete(t.id);
    if (!r) throw bad('the object is gone', 'gone');
    needFloor(a, floorOf(r.loc.floor), true);
    unstore(r);
    emit('objects', { floor: t.floor, picked: t.id });
    send(res, 200, { step: 'ack: removed from the map', ack: true, id: t.id });
  });

  /* ---------------- object state (placed objects) ---------------- */
  route('GET', /^\/ccws\/api\/objects\/(o[0-9a-f]{10})$/, (req, res, m) => {
    const a = actorOf(req, null), r = load(m[1]);
    if (!r) throw bad('no such object on the map', 'not-found');
    needFloor(a, floorOf(r.loc.floor), false);
    send(res, 200, { sbml: r.body, code: r.o.code, object: C.summary(Object.assign(r.o, { floor: r.loc.floor })), locked: locks.has(m[1]) });
  });
  /** atomic save: { code (the state code the change started from), sbml } -> { code } ; 409 when it moved on */
  route('POST', /^\/ccws\/api\/objects\/(o[0-9a-f]{10})\/state$/, async (req, res, m) => {
    const b = await readJSONBody(req), a = actorOf(req, b), r = load(m[1]);
    if (!r) throw bad('no such object on the map', 'not-found');
    const f = floorOf(r.loc.floor), acc = needFloor(a, f, true);
    if (locks.has(m[1])) throw bad('the object is being picked up', 'conflict');
    if (String(b.code || '') !== r.o.code) { const e = bad(`behind: the object is at state ${r.o.code}`, 'behind'); throw e; }
    let o; try { o = C.decode(String(b.sbml || '')); } catch (e) { throw bad(e.message); }
    if (o.id !== r.o.id || o.kind !== r.o.kind) throw bad('the state is for another object');
    o.x = r.o.x; o.by = r.o.by;
    const code = store(f, acc, o, r);
    emit('objects', { floor: f.n, saved: o.id, code });
    send(res, 200, { code, object: C.summary(o) });
  });

  /** a broken mirror (its channel is gone) is destroyed — taken off the map and deleted; nothing else is */
  route('POST', /^\/ccws\/api\/objects\/(o[0-9a-f]{10})\/destroy$/, async (req, res, m) => {
    const b = await readJSONBody(req), a = actorOf(req, b), r = load(m[1]);
    if (!r) throw bad('no such object on the map', 'not-found');
    needFloor(a, floorOf(r.loc.floor), true);
    if (locks.has(m[1])) throw bad('the object is being picked up', 'conflict');
    if (!(r.o.kind === 'mirror' && (r.o.data.broken || (r.o.channel && !channelExists(r.o.channel.id)))))
      throw bad('only a broken mirror is destroyed (pick other objects up instead)', 'forbidden');
    unstore(r);
    emit('objects', { floor: r.loc.floor, destroyed: m[1] });
    send(res, 200, { ok: true, id: m[1] });
  });

  /* ---------------- space, floors, notices, events ---------------- */
  const noticeCaps = a => !a.inst || (a.caps.indexOf('sys/canvas') >= 0 && a.caps.indexOf('sys/destructive') >= 0);
  route('GET', /^\/ccws\/api\/space$/, (req, res) => {
    const a = actorOf(req, null);
    const out = floors().map(f => { const acc = floorAccess(a, f); return { n: f.n, kind: f.kind, name: f.name, width: f.width, ws: acc.enter ? f.ws : undefined, enter: acc.enter, write: acc.write, mapobjs: f.objs }; });
    send(res, 200, { name: 'ccws', me: { inst: a.inst, caps: a.caps, notices: noticeCaps(a) }, floors: out, limits: { object: MAX_OBJECT, perFloor: MAX_PER_FLOOR, ticket: TICKET_MS } });
  });
  route('GET', /^\/ccws\/api\/floors\/(\d{1,4})$/, (req, res, m) => {
    const a = actorOf(req, null), f = floorOf(+m[1]), acc = needFloor(a, f, false);
    send(res, 200, { n: f.n, name: f.name, write: acc.write, objects: onFloor(f) });
  });
  const notices = () => readJSON(NOTICE_FILE, []) || [];
  route('GET', /^\/ccws\/api\/notices$/, (req, res) => { actorOf(req, null); send(res, 200, notices()); });
  route('POST', /^\/ccws\/api\/notices$/, async (req, res) => {
    const b = await readJSONBody(req), a = actorOf(req, b);
    if (!noticeCaps(a)) throw bad('posting a notice needs sys/canvas and sys/destructive', 'forbidden');
    const title = String(b.title || '').trim(), text = String(b.text || '').trim();
    if (!title || title.length > 80) throw bad('a notice title is 1-80 characters');
    if (text.length > 4000) throw bad('a notice is at most 4000 characters');
    const n = { id: 'n' + crypto.randomBytes(5).toString('hex'), title, text, by: who(a), t: now() };
    writeAtomic(NOTICE_FILE, JSON.stringify([n].concat(notices()).slice(0, 200), null, 1));
    emit('notices', {});
    send(res, 201, n);
  });
  route('DELETE', /^\/ccws\/api\/notices\/(n[0-9a-f]{10})$/, (req, res, m) => {
    const a = actorOf(req, null);
    if (!noticeCaps(a)) throw bad('removing a notice needs sys/canvas and sys/destructive', 'forbidden');
    const list = notices(), left = list.filter(n => n.id !== m[1]);
    if (left.length === list.length) throw bad('no such notice', 'not-found');
    writeAtomic(NOTICE_FILE, JSON.stringify(left, null, 1));
    emit('notices', {});
    send(res, 200, { ok: true });
  });
  route('GET', /^\/ccws\/api\/events$/, (req, res) => {
    actorOf(req, null);
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    res.write('event: hello\ndata: {}\n\n');
    clients.add(res);
    const ping = setInterval(() => res.write(': ping\n\n'), 25000);
    req.on('close', () => { clearInterval(ping); clients.delete(res); });
  });

  /* ---------------- mirrors: chat channels entered by invitation ----------------
   * The channel data is a wspc chat-channel document (same format and message lines as wspc chat), kept here only.
   * The mirror object refers to it ({ id, key }); a shard holds { id, token }. Joining needs one of them. A channel
   * that is gone (410) makes its mirror a broken mirror. */
  const MID = /^c[0-9a-f]{10}$/, CHAT_IDLE = 60000, CHAT_WAIT = 25000, KEEP_MSGS = 5000;
  const mFile = (id, x) => path.join(MIRRORS, `${id}.${x}`);
  const chans = new Map(); // id -> { ctxs: Map(ctx -> { user, nick, seen }), waiters: Set }
  const chanState = id => chans.get(id) || (chans.set(id, { ctxs: new Map(), waiters: new Set() }), chans.get(id));
  const hashKey = k => sha('ccws-mirror:' + String(k || ''));
  function mirrorOf(id) {
    const meta = MID.test(id || '') && readJSON(mFile(id, 'json'), null);
    if (!meta) throw bad('the channel is gone: its mirror is broken', 'gone');
    return meta;
  }
  function channelExists(id) { return MID.test(id || '') && fs.existsSync(mFile(id, 'json')); }
  const mirrorBody = id => fs.readFileSync(mFile(id, 'sbml'), 'utf8');
  /** 'owner' (the mirror's key) | 'guest' (a shard's token) | throws */
  function admit(meta, b) {
    if (b.key && hashKey(b.key) === meta.key) return 'owner';
    if (b.token && meta.tokens.some(t => t.h === hashKey(b.token))) return 'guest';
    throw bad('this channel is entered with its mirror or one of its shards', 'forbidden');
  }
  route('POST', /^\/ccws\/api\/mirrors$/, async (req, res) => {
    const b = await readJSONBody(req), a = actorOf(req, b);
    need(a, 'sync/write');
    const name = String(b.name || '').replace(/\s+/g, ' ').trim() || '거울';
    if (!wx.chat.NICK_RE.test(name)) throw bad('a channel name is 1-24 characters');
    const id = 'c' + crypto.randomBytes(5).toString('hex'), key = crypto.randomBytes(16).toString('hex');
    writeAtomic(mFile(id, 'sbml'), wx.chat.newChannelBody({ name, by: who(a), created: now() }));
    writeAtomic(mFile(id, 'json'), JSON.stringify({ id, name, key: hashKey(key), tokens: [], by: who(a), created: now() }));
    send(res, 201, { id, key, name });
  });
  /** a shard (invitation) of the mirror: { key } -> { token } */
  route('POST', /^\/ccws\/api\/mirrors\/(c[0-9a-f]{10})\/shards$/, async (req, res, m) => {
    const b = await readJSONBody(req); actorOf(req, b);
    const meta = mirrorOf(m[1]);
    if (admit(meta, { key: b.key }) !== 'owner') throw bad('only the mirror makes shards', 'forbidden');
    if (meta.tokens.length >= 200) throw bad('a mirror has at most 200 shards');
    const token = crypto.randomBytes(12).toString('hex');
    meta.tokens.push({ h: hashKey(token), t: now() });
    writeAtomic(mFile(m[1], 'json'), JSON.stringify(meta));
    send(res, 201, { id: m[1], token, name: meta.name });
  });
  /** which of the referenced channels are gone: { ids } -> { missing } (the bag marks those mirrors and shards broken) */
  route('POST', /^\/ccws\/api\/mirrors\/check$/, async (req, res) => {
    const b = await readJSONBody(req); actorOf(req, b);
    const ids = (Array.isArray(b.ids) ? b.ids : []).slice(0, 1000).map(String);
    send(res, 200, { missing: ids.filter(id => !channelExists(id)) });
  });
  function postMsg(id, msg) {
    const meta = mirrorOf(id); let body = mirrorBody(id);
    const p = wx.chat.chatParse(body), seq = (p.msgs.length ? p.msgs[p.msgs.length - 1].seq : 0) + 1;
    body = wx.chat.withMsg(body, Object.assign({ seq, t: now() }, msg));
    if (p.msgs.length >= KEEP_MSGS) { // keep the newest messages
      const q = wx.chat.chatParse(body); let nb = wx.chat.newChannelBody(q.head);
      for (const x of q.msgs.slice(-KEEP_MSGS)) nb = wx.chat.withMsg(nb, x);
      body = nb;
    }
    writeAtomic(mFile(id, 'sbml'), body);
    const c = chanState(id); for (const fn of c.waiters) fn();
    return { meta, seq };
  }
  const online = c => { const t = now(); return [...c.ctxs.entries()].filter(([, x]) => t - x.seen < CHAT_IDLE).map(([ctx, x]) => ({ ctx, nick: x.nick, inst: x.user })); };
  function chatCtx(a, id, ctxId) {
    const x = chanState(id).ctxs.get(String(ctxId || ''));
    if (!x) throw bad('this chat context has ended; use the mirror or shard again', 'gone');
    if (x.user !== who(a)) throw bad('the chat context belongs to another instance', 'forbidden');
    x.seen = now();
    return x;
  }
  route('POST', /^\/ccws\/api\/mirrors\/(c[0-9a-f]{10})\/join$/, async (req, res, m) => {
    const b = await readJSONBody(req), a = actorOf(req, b), meta = mirrorOf(m[1]);
    const role = admit(meta, b), nick = String(b.nick || '').trim();
    if (!wx.chat.NICK_RE.test(nick)) throw bad('a nickname is 1-24 characters, without [ ] : < > or control characters');
    const c = chanState(m[1]), t = now();
    for (const [k, x] of c.ctxs) if (t - x.seen > 10 * CHAT_IDLE) c.ctxs.delete(k);
    const ctxId = wx.chat.issueCtx(who(a));
    c.ctxs.set(ctxId, { user: who(a), nick, seen: t, role });
    const r = postMsg(m[1], { sys: 'join', nick, inst: who(a), ctx: ctxId });
    send(res, 201, { ctx: ctxId, nick, inst: who(a), channel: m[1], seq: r.seq, writable: a.caps.indexOf('sync/write') >= 0, role, name: meta.name });
  });
  route('POST', /^\/ccws\/api\/mirrors\/(c[0-9a-f]{10})\/leave$/, async (req, res, m) => {
    const b = await readJSONBody(req), a = actorOf(req, b), c = chanState(m[1]), x = c.ctxs.get(String(b.ctx || ''));
    if (x && x.user === who(a)) { c.ctxs.delete(String(b.ctx)); try { postMsg(m[1], { sys: 'leave', nick: x.nick, inst: x.user, ctx: String(b.ctx) }); } catch (e) { /* gone */ } }
    send(res, 200, { ok: true });
  });
  route('GET', /^\/ccws\/api\/mirrors\/(c[0-9a-f]{10})$/, async (req, res, m) => {
    const a = actorOf(req, null), q = query(req), id = m[1];
    mirrorOf(id); chatCtx(a, id, q.get('ctx'));
    const c = chanState(id), after = Math.max(0, parseInt(q.get('after'), 10) || 0);
    const pick = () => {
      let p; try { p = wx.chat.chatParse(mirrorBody(id)); } catch (e) { return { gone: true, seq: 0, messages: [], online: [] }; }
      const last = p.msgs.length ? p.msgs[p.msgs.length - 1].seq : 0;
      return { seq: last, hidden: false, votes: 0, messages: p.msgs.filter(x => x.seq > after).slice(after ? -2000 : -100).map(x => Object.assign(x, { files: [] })), online: online(c) };
    };
    const lastSeq = () => { const p = wx.chat.chatParse(mirrorBody(id)); return p.msgs.length ? p.msgs[p.msgs.length - 1].seq : 0; };
    if (lastSeq() > after || q.get('wait') !== '1') return send(res, 200, pick());
    await new Promise(resolve => {
      const done = () => { clearTimeout(timer); c.waiters.delete(done); resolve(); };
      const timer = setTimeout(done, CHAT_WAIT);
      c.waiters.add(done); req.on('close', done);
    });
    if (!res.writableEnded && !res.destroyed) send(res, 200, pick());
  });
  route('POST', /^\/ccws\/api\/mirrors\/(c[0-9a-f]{10})\/messages$/, async (req, res, m) => {
    const b = await readJSONBody(req), a = actorOf(req, b), x = chatCtx(a, m[1], b.ctx);
    need(a, 'sync/write');
    const text = String(b.text || ''), format = b.format === 'markdown' ? 'markdown' : 'text';
    if (!text.trim()) throw bad('empty message');
    if (text.length > 20000) throw bad('a message is at most 20000 characters');
    if ((b.files && b.files.length) || (b.entries && b.entries.length)) throw bad('a mirror channel carries text only');
    const r = postMsg(m[1], { nick: x.nick, inst: x.user, ctx: String(b.ctx), format, text });
    send(res, 201, { seq: r.seq, t: now(), nick: x.nick, inst: x.user, ctx: String(b.ctx), format, text, files: [] });
  });

  /* ---------------- sketchboards: pad canvases ob_<object>_<n> ----------------
   * Opening copies the object's canvases into pad canvases (kept while they still hold what the object holds, so
   * work in progress and other users of the same placed sketchboard are not thrown away); pulling reads them back as
   * canvas documents for the object to store. */
  const copies = new Map(); // pad id -> { sha, by }
  const padId = (id, n) => `ob_${id}_${n | 0}`;
  const padExists = id => fs.existsSync(path.join(DATA, 'canvases', id, 'meta.json'));
  async function sketchTarget(req) {
    const b = await readJSONBody(req), a = actorOf(req, b), id = String(b.id || '');
    if (!C.OID.test(id)) throw bad('object id must be o + 10 hex digits');
    need(a, 'sync/write');
    const r = load(id);
    if (r) { needFloor(a, floorOf(r.loc.floor), true); if (r.o.kind !== 'sketch') throw bad('not a sketchboard'); }
    return { b, a, id, placed: r };
  }
  route('POST', /^\/ccws\/api\/sketch\/open$/, async (req, res) => {
    const { b, a, id, placed } = await sketchTarget(req);
    const list = placed ? (placed.o.canvases || []) : (Array.isArray(b.canvases) ? b.canvases : []);
    if (list.length > 32) throw bad('at most 32 canvases per sketchboard');
    const out = [];
    for (const c of list) {
      const n = c.n | 0; if (n < 1 || n > 999) throw bad('canvas numbers are 1-999');
      const pid = padId(id, n), doc = String(c.doc || ''), h = sha(doc), cur = copies.get(pid);
      if (!(padExists(pid) && cur && cur.sha === h)) {
        if (!placed && cur && cur.by !== who(a) && padExists(pid)) throw bad('this sketchboard is open in another bag', 'conflict');
        try { padCopy(doc || wx.blankCanvasBody(pid, 1600, 1000), a, pid, true); } catch (e) { throw bad(`canvas ${n}: ${e.message}`); }
        copies.set(pid, { sha: h, by: who(a) });
      }
      out.push({ n, name: c.name || `canvas ${n}`, pad: pid });
    }
    send(res, 200, { canvases: out });
  });
  route('POST', /^\/ccws\/api\/sketch\/new$/, async (req, res) => {
    const { b, a, id } = await sketchTarget(req), n = b.n | 0;
    if (n < 1 || n > 999) throw bad('canvas numbers are 1-999');
    const pid = padId(id, n);
    padCopy(wx.blankCanvasBody(pid, b.width, b.height), a, pid, true);
    copies.set(pid, { sha: '', by: who(a) });
    send(res, 201, { n, name: String(b.name || `canvas ${n}`).slice(0, 40), pad: pid });
  });
  route('POST', /^\/ccws\/api\/sketch\/pull$/, async (req, res) => {
    const { b, a, id } = await sketchTarget(req), out = [];
    for (const n of Array.isArray(b.ns) ? b.ns.slice(0, 32) : []) {
      const pid = padId(id, n);
      if (!padExists(pid)) continue;
      const doc = X.encode(canvasStateDoc(getCanvas(pid)), 'sbml');
      copies.set(pid, { sha: sha(doc), by: who(a) });
      out.push({ n: n | 0, doc });
    }
    send(res, 200, { canvases: out });
  });

  /* ---------------- pages and static files ---------------- */
  const WEB = path.join(ROOT, 'ccws', 'web');
  const page = (req, res, code) => {
    if (code && !instances[code]) return ctx.html(res, 404, instancePage(`instance ${code} does not exist or has ended.`));
    if (!mayEnter(req, code)) return ctx.html(res, 401, loginPage(code));
    send(res, 200, fs.readFileSync(path.join(WEB, 'index.html'), 'utf8'), 'text/html; charset=utf-8');
  };
  route('GET', /^\/(?:ccws|space)\/?$/, (req, res) => page(req, res, null));
  route('GET', /^\/([a-z]+\d{4})\/(?:ccws|space)\/?$/, (req, res, m) => page(req, res, m[1]));
  const STATIC = { js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8' };
  route('GET', /^\/ccws\/web\/([a-z-]+)\.(js|css)$/, (req, res, m) => {
    const f = path.join(WEB, `${m[1]}.${m[2]}`);
    if (!fs.existsSync(f)) return send(res, 404, 'not found');
    send(res, 200, fs.readFileSync(f, 'utf8'), STATIC[m[2]]);
  });

  return {
    /** ob:<id> -> the wspc entry of a placed object (workspace floors), for role scopes and the name notation */
    resolve(s) {
      const id = String(s).slice(3), r = load(id);
      if (!r) throw bad('no object is placed as ' + s, 'not-found');
      if (!r.e) throw bad(`${s} lies in the lobby, which is not a workspace`, 'not-found');
      return { id: r.e.meta.id, kind: 'entry', ws: r.e.ws, folder: r.e.fid };
    },
    floors,
    /** a workspace was deleted: its floor (and the objects on it) leave the map */
    workspaceGone() { index = null; floors(); emit('map', {}); },
  };
};
