/*
 * sboard core — shared by the output server (node.js) and the input client (browser).
 *
 * History entry format (one line per change):
 *     <compressCount>:<historyIndex> = <segmentId>+<OP>:<p1>,<p2>,...
 *
 *   NEW  seg = new segment id     x,y,w,h,<raster>    raster = b64:<blob> (wire) | src:<sourceId> (stored)
 *   DEL  seg = target             (none)
 *   RSZ  seg = target             w,h                 top-left anchored, destructive on shrink
 *   POS  seg = target             x,y                 top-left
 *   DUP  seg = new segment id     fromSeg,x,y         shares the source of fromSeg
 *   MRG  seg = target             other1,other2,...   others are composited into target and their refs removed
 *   SUB  seg = target             other1,other2,...   others' alpha is cut out of target, their refs removed
 *   CAP  seg = new segment id     mask,src1,src2,...  capture: the sources composited (z-order) and kept only where the
 *                                                    mask has ink (alpha x mask alpha), as a new segment on the mask's
 *                                                    box, on top; mask and sources stay unchanged
 *   ORD  seg = target             top | bottom | below,<other>   z-order move (content and position unchanged)
 *   PAT  seg = "patch" (a label)  <patch>             a canvas state diff (see "state diffs" below): segments set /
 *                                                    deleted, z-order, canvas size, the recipes of the derived rasters it
 *                                                    uses and (wire only) its new rasters. The pad commits its local
 *                                                    revisions as ONE PAT: the diffs since the last commit, summed.
 *
 * Raster blob: [u32le width][u32le height][zlib-deflate(RGBA bytes)]
 *
 * State (reference buffer): { segs: { id: {src,x,y,w,h} }, order: [id, ...] }   (order = z, bottom first)
 * Sources (source buffer) are immutable and keyed by id:
 *   n<hash>  content-hashed NEW rasters
 *   d<hash>  derived rasters (RSZ/MRG/SUB) — the id is a hash of the recipe, so both ends agree on it
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SBCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const LIMITS = Object.freeze({ HIST_SIZE: 1024, MAX_INDEX: 1023, MAX_COMPRESS: 65535, KEEP: 32, RENDER_MAX: 8192, MIN_CANVAS: 64 });
  // HIST_SIZE: how many history log entries the history buffer holds (indices 0..MAX_INDEX) before a compaction; KEEP:
  // how many of the latest entries a compaction keeps in the backup buffer.
  // Canvas and segment sizes have no upper limit (only whole numbers within toInt's range); RENDER_MAX caps the longest
  // side of a rendered image (render.png ?max=, exports), not the canvas.
  const STATUS = Object.freeze({
    NORMAL: 0,
    COMMITTED: 1, // temp buffer holds committed changes that were not flipped yet
    COMPACT: 10,  // 10 + n : compaction step n completed (1..6)
  });
  const COMPACT_STEPS = ['-', 'backup-created', 'recent-history-saved', 'base-snapshot-saved',
    'history-created', 'reference-moved', 'old-buffers-deleted'];
  const OPS = ['NEW', 'DEL', 'RSZ', 'POS', 'DUP', 'MRG', 'SUB', 'CSZ', 'CAP', 'ORD', 'PAT'];

  class SBError extends Error {
    constructor(msg, code) { super(msg); this.code = code || 'invalid'; }
  }

  /* ---------------- hashing / encoding ---------------- */
  const te = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
  function hashBytes(u8) {
    let h1 = 0x811c9dc5 | 0, h2 = 0x9747b28c | 0;
    for (let i = 0; i < u8.length; i++) {
      const b = u8[i];
      h1 = Math.imul(h1 ^ b, 16777619);
      h2 = Math.imul(h2 ^ b, 0x5bd1e995); h2 ^= h2 >>> 15;
    }
    h1 = Math.imul(h1 ^ (u8.length & 0xffff), 16777619);
    return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
  }
  function hashStr(s) { return hashBytes(te.encode(s)); }

  function b64encode(u8) {
    if (typeof Buffer !== 'undefined') return Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength).toString('base64');
    let s = '';
    for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function b64decode(s) {
    if (typeof Buffer !== 'undefined') { const b = Buffer.from(s, 'base64'); return new Uint8Array(b.buffer, b.byteOffset, b.byteLength); }
    const bin = atob(s); const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return u8;
  }
  function blobHeader(u8) {
    if (!u8 || u8.length < 8) throw new SBError('raster blob too short');
    const dv = new DataView(u8.buffer, u8.byteOffset, 8);
    return { w: dv.getUint32(0, true), h: dv.getUint32(4, true) };
  }
  function blobPack(w, h, deflated) {
    const out = new Uint8Array(8 + deflated.length);
    const dv = new DataView(out.buffer); dv.setUint32(0, w, true); dv.setUint32(4, h, true);
    out.set(deflated, 8);
    return out;
  }
  function sourceIdForBlob(u8) { return 'n' + hashBytes(u8); }

  /* ---------------- entries ---------------- */
  const ENTRY_RE = /^(\d+):(\d+) = ([A-Za-z0-9_-]{1,32})\+([A-Z]{3}):(.*)$/;
  function parseEntry(line) {
    const m = ENTRY_RE.exec(String(line).trim());
    if (!m) throw new SBError('malformed entry: ' + String(line).slice(0, 80));
    if (OPS.indexOf(m[4]) < 0) throw new SBError('unknown op ' + m[4]);
    return { c: +m[1], i: +m[2], seg: m[3], op: m[4], params: m[5] === '' ? [] : m[5].split(',') };
  }
  function formatEntry(e) { return e.c + ':' + e.i + ' = ' + e.seg + '+' + e.op + ':' + e.params.join(','); }
  function makeEntry(seg, op, params) { return { c: 0, i: 0, seg, op, params: params.map(String) }; }
  function describeEntry(e) {
    const p = e.params;
    switch (e.op) {
      case 'NEW': return `create ${e.seg} @${p[0]},${p[1]} ${p[2]}x${p[3]}`;
      case 'DEL': return `remove ${e.seg}`;
      case 'RSZ': return `resize ${e.seg} -> ${p[0]}x${p[1]}`;
      case 'CSZ': return `canvas size -> ${p[0]}x${p[1]} (recorded on ${e.seg})`;
      case 'POS': return `move ${e.seg} -> ${p[0]},${p[1]}`;
      case 'DUP': return `duplicate ${p[0]} -> ${e.seg}`;
      case 'MRG': return `merge ${p.join('+')} into ${e.seg}`;
      case 'SUB': return `subtract ${p.join('+')} from ${e.seg}`;
      case 'CAP': return `capture ${p.slice(1).join('+')} inside ${p[0]} -> ${e.seg}`;
      case 'ORD': return p[0] === 'below' ? `put ${e.seg} below ${p[1]}` : `put ${e.seg} on ${p[0]}`;
      case 'PAT': { try { return describePatch(decodePatch(p[0])); } catch (x) { return 'patch (unreadable)'; } }
    }
    return e.op;
  }

  /* ---------------- state ---------------- */
  /** State = segment reference buffer { segs, order } + canvas size { w, h } (the size is part of the history: CSZ). */
  function emptyState(w, h) { const s = { segs: {}, order: [] }; if (w && h) s.size = { w, h }; return s; }
  function cloneState(s) {
    const segs = {};
    for (const k in s.segs) { const v = s.segs[k]; segs[k] = { src: v.src, x: v.x, y: v.y, w: v.w, h: v.h }; }
    const out = { segs, order: s.order.slice() };
    if (s.size) out.size = { w: s.size.w, h: s.size.h };
    return out;
  }
  function stateSources(s) { const out = new Set(); for (const k in s.segs) out.add(s.segs[k].src); return out; }
  function segmentAt(s, x, y) {
    for (let i = s.order.length - 1; i >= 0; i--) {
      const g = s.segs[s.order[i]];
      if (x >= g.x && y >= g.y && x < g.x + g.w && y < g.y + g.h) return s.order[i];
    }
    return null;
  }
  function segmentsIntersecting(s, r) {
    return s.order.filter(id => {
      const g = s.segs[id];
      return g.x < r.x + r.w && g.y < r.y + r.h && r.x < g.x + g.w && r.y < g.y + g.h;
    });
  }

  function toInt(v, name) {
    const n = Number(v);
    if (!Number.isInteger(n) || Math.abs(n) > 1e7) throw new SBError('bad ' + name + ': ' + v);
    return n;
  }
  function toDim(v, name) {
    const n = toInt(v, name);
    if (n < 1) throw new SBError(name + ' out of range: ' + v);
    return n;
  }

  /**
   * Apply one entry to a state (mutates it). Metadata only: raster work is described as a recipe.
   * ctx.recipes : Map(derivedId -> recipe)
   * ctx.onBlob(id, bytes) : called for inline b64 rasters; the entry is normalised to src:<id>
   * ctx.hasSource(id) : optional check for src: tokens
   */
  function applyEntry(S, e, ctx) {
    const p = e.params, id = e.seg;
    const need = sid => { const g = S.segs[sid]; if (!g) throw new SBError('segment not found: ' + sid); return g; };
    const others = () => {
      if (!p.length) throw new SBError(e.op + ' needs at least one argument segment');
      const seen = new Set();
      for (const o of p) { if (o === id || seen.has(o)) throw new SBError('bad argument segment ' + o); seen.add(o); need(o); }
      return p.slice();
    };
    const drop = list => { for (const o of list) delete S.segs[o]; S.order = S.order.filter(o => list.indexOf(o) < 0); };
    switch (e.op) {
      case 'NEW': {
        if (S.segs[id]) throw new SBError('segment exists: ' + id);
        if (p.length !== 5) throw new SBError('NEW needs x,y,w,h,raster');
        const x = toInt(p[0], 'x'), y = toInt(p[1], 'y'), w = toDim(p[2], 'w'), h = toDim(p[3], 'h');
        let src;
        if (p[4].startsWith('b64:')) {
          const bytes = b64decode(p[4].slice(4));
          const hd = blobHeader(bytes);
          if (hd.w !== w || hd.h !== h) throw new SBError('raster size mismatch');
          src = sourceIdForBlob(bytes);
          if (ctx && ctx.onBlob) ctx.onBlob(src, bytes);
          p[4] = 'src:' + src;
        } else if (p[4].startsWith('src:')) {
          src = p[4].slice(4);
          if (ctx && ctx.hasSource && !ctx.hasSource(src)) throw new SBError('unknown source ' + src, 'missing-source');
        } else throw new SBError('bad raster token');
        S.segs[id] = { src, x, y, w, h }; S.order.push(id);
        break;
      }
      case 'DEL': need(id); if (p.length) throw new SBError('DEL takes no params'); drop([id]); break;
      case 'RSZ': {
        const g = need(id); if (p.length !== 2) throw new SBError('RSZ needs w,h');
        const w = toDim(p[0], 'w'), h = toDim(p[1], 'h');
        if (w === g.w && h === g.h) break;
        const r = { op: 'RSZ', src: g.src, fw: g.w, fh: g.h, w, h }, did = recipeId(r);
        ctx.recipes.set(did, r);
        g.src = did; g.w = w; g.h = h;
        break;
      }
      case 'CSZ': {
        // canvas resize, recorded on a temporary 1x1 segment (NEW tmp -> CSZ on tmp -> DEL tmp)
        need(id); if (p.length !== 2) throw new SBError('CSZ needs w,h');
        const w = toDim(p[0], 'w'), h = toDim(p[1], 'h');
        if (w < LIMITS.MIN_CANVAS || h < LIMITS.MIN_CANVAS) throw new SBError(`canvas size must be at least ${LIMITS.MIN_CANVAS}`);
        S.size = { w, h };
        break;
      }
      case 'POS': {
        const g = need(id); if (p.length !== 2) throw new SBError('POS needs x,y');
        g.x = toInt(p[0], 'x'); g.y = toInt(p[1], 'y');
        break;
      }
      case 'DUP': {
        if (S.segs[id]) throw new SBError('segment exists: ' + id);
        if (p.length !== 3) throw new SBError('DUP needs fromSeg,x,y');
        const f = need(p[0]);
        S.segs[id] = { src: f.src, x: toInt(p[1], 'x'), y: toInt(p[2], 'y'), w: f.w, h: f.h };
        S.order.push(id);
        break;
      }
      case 'MRG': {
        const t = need(id), os = others();
        const parts = [id].concat(os).sort((a, b) => S.order.indexOf(a) - S.order.indexOf(b));
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const sid of parts) { const g = S.segs[sid]; x0 = Math.min(x0, g.x); y0 = Math.min(y0, g.y); x1 = Math.max(x1, g.x + g.w); y1 = Math.max(y1, g.y + g.h); }
        const W = x1 - x0, H = y1 - y0;
        const layers = parts.map(sid => { const g = S.segs[sid]; return { src: g.src, dx: g.x - x0, dy: g.y - y0 }; });
        const r = { op: 'MRG', w: W, h: H, layers }, did = recipeId(r);
        ctx.recipes.set(did, r);
        t.src = did; t.x = x0; t.y = y0; t.w = W; t.h = H;
        drop(os);
        break;
      }
      case 'SUB': {
        const t = need(id), os = others();
        const cutters = os.map(sid => { const g = S.segs[sid]; return { src: g.src, dx: g.x - t.x, dy: g.y - t.y }; });
        const r = { op: 'SUB', src: t.src, w: t.w, h: t.h, cutters }, did = recipeId(r);
        ctx.recipes.set(did, r);
        t.src = did;
        drop(os);
        break;
      }
      case 'CAP': {
        if (S.segs[id]) throw new SBError('segment exists: ' + id);
        if (p.length < 2) throw new SBError('CAP needs mask,src1,...');
        const seen = new Set();
        for (const o of p) { if (seen.has(o)) throw new SBError('bad argument segment ' + o); seen.add(o); need(o); }
        const m = S.segs[p[0]];
        const srcs = p.slice(1).sort((a, b) => S.order.indexOf(a) - S.order.indexOf(b));
        const layers = srcs.map(sid => { const g = S.segs[sid]; return { src: g.src, dx: g.x - m.x, dy: g.y - m.y }; });
        const r = { op: 'CAP', mask: m.src, w: m.w, h: m.h, layers }, did = recipeId(r);
        ctx.recipes.set(did, r);
        S.segs[id] = { src: did, x: m.x, y: m.y, w: m.w, h: m.h }; S.order.push(id);
        break;
      }
      case 'ORD': {
        need(id);
        const rest = S.order.filter(o => o !== id);
        if (p.length === 1 && p[0] === 'top') S.order = rest.concat([id]);
        else if (p.length === 1 && p[0] === 'bottom') S.order = [id].concat(rest);
        else if (p.length === 2 && p[0] === 'below') {
          if (p[1] === id) throw new SBError('ORD below itself');
          need(p[1]);
          const k = rest.indexOf(p[1]);
          S.order = rest.slice(0, k).concat([id], rest.slice(k));
        } else throw new SBError('ORD needs top, bottom or below,<segment>');
        break;
      }
      case 'PAT': {
        if (p.length !== 1) throw new SBError('PAT needs one patch');
        const pt = decodePatch(p[0]);
        if (pt.part) throw new SBError('PAT part ' + (pt.part[0] + 1) + '/' + pt.part[1] + ' was not joined with the others');
        patchSources(pt, ctx);
        if (pt.blobs) { delete pt.blobs; p[0] = encodePatch(pt); } // the rasters are stored as sources; the entry keeps the rest
        applyPatch(S, pt);
        break;
      }
      default: throw new SBError('unknown op ' + e.op);
    }
    return S;
  }

  /* ---------------- derived raster ids ----------------
   * A derived source id is a hash of its recipe, so the client and the server name it alike and a recipe sent with a
   * PAT can be checked against the id it claims. */
  const SRC_ID = /^[nd][0-9a-f]{16}$/;
  const lay = ls => ls.map(l => `${l.src}@${l.dx},${l.dy}`).join(';');
  function recipeKey(r) {
    switch (r && r.op) {
      case 'RSZ': return `RSZ|${r.src}|${r.fw}x${r.fh}|${r.w}x${r.h}`;
      case 'MRG': return `MRG|${r.w}x${r.h}|${lay(r.layers)}`;
      case 'SUB': return `SUB|${r.src}|${r.w}x${r.h}|${lay(r.cutters)}`;
      case 'CAP': return `CAP|${r.mask}|${r.w}x${r.h}|${lay(r.layers)}`;
    }
    throw new SBError('bad recipe');
  }
  const recipeId = r => 'd' + hashStr(recipeKey(r));
  /** a recipe from a patch: its fields checked (ids, whole numbers, sizes) -> a clean copy */
  function cleanRecipe(r) {
    if (!r || typeof r !== 'object') throw new SBError('bad recipe');
    const sid = v => { if (typeof v !== 'string' || !SRC_ID.test(v)) throw new SBError('bad source id in a recipe: ' + v); return v; };
    const layers = ls => { if (!Array.isArray(ls) || !ls.length || ls.length > 4096) throw new SBError('bad recipe layers'); return ls.map(l => ({ src: sid(l && l.src), dx: toInt(l.dx, 'dx'), dy: toInt(l.dy, 'dy') })); };
    const w = toDim(r.w, 'w'), h = toDim(r.h, 'h');
    switch (r.op) {
      case 'RSZ': return { op: 'RSZ', src: sid(r.src), fw: toDim(r.fw, 'fw'), fh: toDim(r.fh, 'fh'), w, h };
      case 'MRG': return { op: 'MRG', w, h, layers: layers(r.layers) };
      case 'SUB': return { op: 'SUB', src: sid(r.src), w, h, cutters: layers(r.cutters) };
      case 'CAP': return { op: 'CAP', mask: sid(r.mask), w, h, layers: layers(r.layers) };
    }
    throw new SBError('bad recipe op ' + (r && r.op));
  }

  /* ---------------- state diffs (PAT) and the pad's revisions ----------------
   * patch = { set: { id: {src,x,y,w,h} }, del: [id], order?: [id...] (the whole z-order, when it changed),
   *           size?: {w,h}, recipes?: { derivedId: recipe }, blobs?: { sourceId: Uint8Array } (wire only),
   *           part?: [k, n] (one of n parts of one patch, up to PATCH_PART items each) }
   * Applying it: deleted segments go, set ones are created or replaced, then the order (a given order must name every
   * segment; without one, new segments go on top in the order they are set), then the size. */
  const PATCH_PART = 24;
  function stateDiff(a, b) {
    const set = {}, del = [];
    for (const id in b.segs) {
      const x = a.segs[id], y = b.segs[id];
      if (!x || x.src !== y.src || x.x !== y.x || x.y !== y.y || x.w !== y.w || x.h !== y.h) set[id] = { src: y.src, x: y.x, y: y.y, w: y.w, h: y.h };
    }
    for (const id in a.segs) if (!b.segs[id]) del.push(id);
    const out = { set, del };
    if (a.order.join('\n') !== b.order.join('\n')) out.order = b.order.slice();
    const za = a.size, zb = b.size;
    if (zb && (!za || za.w !== zb.w || za.h !== zb.h)) out.size = { w: zb.w, h: zb.h };
    return Object.keys(set).length || del.length || out.order || out.size ? out : null;
  }
  /** the raster of the temporary 1x1 segment a canvas resize is recorded on: [1][1][zlib-deflate of 4 zero bytes] */
  const BLANK_1x1 = () => blobPack(1, 1, Uint8Array.from([120, 156, 99, 96, 96, 96, 0, 0, 0, 4, 0, 1]));
  /**
   * History log entries that take state a to state b (a state diff written as operation lines, for a commit whose
   * revisions cannot be replayed as they were: work undone past the last commit, a whole state set at once, ...):
   * the canvas size (a temporary 1x1 segment: NEW + CSZ + DEL), deleted segments (DEL), new ones (NEW with src:<id>),
   * ones whose raster or size changed (DEL + NEW under the same id), moved ones (POS), then the z-order (ORD top for
   * every segment from the first place it differs). -> [entry]
   */
  function stateLines(a, b) {
    const out = [], st = cloneState(a), E = (seg, op, params) => { const e = makeEntry(seg, op, params); applyEntry(st, e, { recipes: new Map() }); out.push(e); };
    const za = a.size, zb = b.size;
    if (zb && (!za || za.w !== zb.w || za.h !== zb.h)) {
      let tmp = 'csz'; for (let k = 1; st.segs[tmp] || b.segs[tmp]; k++) tmp = 'csz' + k;
      E(tmp, 'NEW', [0, 0, 1, 1, 'b64:' + b64encode(BLANK_1x1())]);
      out[out.length - 1].params[4] = 'b64:' + b64encode(BLANK_1x1()); // applyEntry wrote src:<id> into it
      E(tmp, 'CSZ', [zb.w, zb.h]); E(tmp, 'DEL', []);
    }
    for (const id of a.order) if (!b.segs[id]) E(id, 'DEL', []);
    for (const id of b.order) {
      const x = st.segs[id], y = b.segs[id];
      if (x && (x.src !== y.src || x.w !== y.w || x.h !== y.h)) E(id, 'DEL', []);
      if (!st.segs[id]) E(id, 'NEW', [y.x, y.y, y.w, y.h, 'src:' + y.src]);
      else if (x.x !== y.x || x.y !== y.y) E(id, 'POS', [y.x, y.y]);
    }
    let k = 0; while (k < b.order.length && st.order[k] === b.order[k]) k++;
    if (st.order.length !== b.order.length || k < b.order.length) for (const id of b.order.slice(k)) E(id, 'ORD', ['top']);
    return out;
  }
  /**
   * The entries a commit sends from the committed state base to target: the entries of the revisions since the last
   * commit (oldest first), without those that name a segment skip(id) holds (the pad's virtual segments), when replayed
   * on base they lead to target; otherwise (no revisions to replay, entries missing, work undone past the last commit)
   * the state diff written as entries (stateLines). -> { entries, replayed }
   */
  function commitEntries(base, revEntries, target, skip) {
    if (revEntries) {
      const es = revEntries.filter(e => !(skip && [e.seg].concat(e.params).some(skip))).map(e => parseEntry(formatEntry(e)));
      try { if (!stateDiff(validateEntries(base, es, { recipes: new Map() }), target)) return { entries: es, replayed: true }; } catch (x) { /* written from the diff */ }
    }
    return { entries: stateLines(base, target), replayed: false };
  }
  /** Applies a patch to a state (mutates it). loose: onto a state that moved on (a rebase): a missing segment to delete
   *  is skipped and a given order keeps the segments it does not name, on top. */
  function applyPatch(S, pt, loose) {
    for (const id of pt.del || []) {
      if (!S.segs[id]) { if (loose) continue; throw new SBError('segment not found: ' + id); }
      delete S.segs[id];
    }
    const added = [];
    for (const id in pt.set || {}) {
      const g = pt.set[id];
      if (!/^[A-Za-z0-9_-]{1,32}$/.test(id)) throw new SBError('bad segment id ' + id);
      if (!S.segs[id]) added.push(id);
      S.segs[id] = { src: g.src, x: toInt(g.x, 'x'), y: toInt(g.y, 'y'), w: toDim(g.w, 'w'), h: toDim(g.h, 'h') };
    }
    const gone = new Set(pt.del || []);
    if (pt.order) {
      const want = pt.order.filter(id => S.segs[id]);
      if (!loose) {
        const keys = Object.keys(S.segs);
        if (want.length !== pt.order.length || new Set(want).size !== want.length || want.length !== keys.length) throw new SBError('PAT order must name every segment once');
        S.order = want;
      } else {
        const named = new Set(want), rest = S.order.filter(id => !gone.has(id) && S.segs[id] && !named.has(id)).concat(added.filter(id => !named.has(id)));
        S.order = Array.from(new Set(want)).concat(rest.filter((id, k) => rest.indexOf(id) === k));
      }
    } else S.order = S.order.filter(id => !gone.has(id) && S.segs[id]).concat(added.filter(id => S.order.indexOf(id) < 0));
    if (pt.size) {
      const w = toDim(pt.size.w, 'w'), h = toDim(pt.size.h, 'h');
      if (w < LIMITS.MIN_CANVAS || h < LIMITS.MIN_CANVAS) throw new SBError(`canvas size must be at least ${LIMITS.MIN_CANVAS}`);
      S.size = { w, h };
    }
    return S;
  }
  /** a patch's rasters and recipes registered (ctx.onBlob, ctx.recipes) and every source it uses checked when the
   *  context can tell (ctx.hasSource): a set segment's source and a recipe's inputs must be known or come with it */
  function patchSources(pt, ctx) {
    const recipes = (ctx && ctx.recipes) || new Map(), dims = new Map();
    for (const id in pt.blobs || {}) {
      const bytes = pt.blobs[id];
      if (sourceIdForBlob(bytes) !== id) throw new SBError('raster does not match its id ' + id);
      dims.set(id, blobHeader(bytes));
      if (ctx && ctx.onBlob) ctx.onBlob(id, bytes);
    }
    for (const id in pt.recipes || {}) {
      const r = pt.recipes[id] = cleanRecipe(pt.recipes[id]);
      if (recipeId(r) !== id) throw new SBError('recipe does not match its id ' + id);
      recipes.set(id, r); dims.set(id, { w: r.w, h: r.h });
    }
    const known = id => dims.has(id) || recipes.has(id) || !ctx || !ctx.hasSource || ctx.hasSource(id);
    for (const id in pt.recipes || {}) for (const i of recipeInputs(pt.recipes[id])) if (!known(i)) throw new SBError('unknown source ' + i, 'missing-source');
    for (const sid in pt.set || {}) {
      const g = pt.set[sid];
      if (!g || typeof g.src !== 'string' || !SRC_ID.test(g.src)) throw new SBError('bad source for ' + sid);
      if (!known(g.src)) throw new SBError('unknown source ' + g.src, 'missing-source');
      const d = dims.get(g.src) || (recipes.get(g.src) && { w: recipes.get(g.src).w, h: recipes.get(g.src).h });
      if (d && (d.w !== +g.w || d.h !== +g.h)) throw new SBError('raster size mismatch for ' + sid);
    }
  }
  /** a patch as the PAT parameter: compact JSON, percent-encoded (no commas); blobs as base64 */
  function encodePatch(pt) {
    const j = {};
    const s = pt.set || {}; if (Object.keys(s).length) { j.s = {}; for (const id in s) { const g = s[id]; j.s[id] = [g.src, g.x, g.y, g.w, g.h]; } }
    if (pt.del && pt.del.length) j.d = pt.del;
    if (pt.order) j.o = pt.order;
    if (pt.size) j.z = [pt.size.w, pt.size.h];
    if (pt.recipes && Object.keys(pt.recipes).length) j.r = pt.recipes;
    if (pt.blobs && Object.keys(pt.blobs).length) { j.b = {}; for (const id in pt.blobs) j.b[id] = b64encode(pt.blobs[id]); }
    if (pt.part) j.p = pt.part;
    return encodeURIComponent(JSON.stringify(j));
  }
  function decodePatch(tok) {
    let j;
    try { j = JSON.parse(decodeURIComponent(tok)); } catch (e) { throw new SBError('bad PAT patch'); }
    if (!j || typeof j !== 'object' || Array.isArray(j)) throw new SBError('bad PAT patch');
    const pt = { set: {}, del: [] };
    for (const id in j.s || {}) { const v = j.s[id]; if (!Array.isArray(v) || v.length !== 5) throw new SBError('bad PAT segment ' + id); pt.set[id] = { src: v[0], x: v[1], y: v[2], w: v[3], h: v[4] }; }
    if (j.d) { if (!Array.isArray(j.d) || !j.d.every(x => typeof x === 'string')) throw new SBError('bad PAT del'); pt.del = j.d; }
    if (j.o) { if (!Array.isArray(j.o) || !j.o.every(x => typeof x === 'string')) throw new SBError('bad PAT order'); pt.order = j.o; }
    if (j.z) { if (!Array.isArray(j.z) || j.z.length !== 2) throw new SBError('bad PAT size'); pt.size = { w: j.z[0], h: j.z[1] }; }
    if (j.r) pt.recipes = j.r;
    if (j.b) { pt.blobs = {}; for (const id in j.b) pt.blobs[id] = b64decode(String(j.b[id])); }
    if (j.p) { if (!Array.isArray(j.p) || !Number.isInteger(j.p[0]) || !Number.isInteger(j.p[1]) || j.p[0] < 0 || j.p[0] >= j.p[1]) throw new SBError('bad PAT part'); pt.part = j.p; }
    return pt;
  }
  function describePatch(pt) {
    const out = [], set = Object.keys(pt.set || {});
    if (set.length) out.push('set ' + set.join('+'));
    if (pt.del && pt.del.length) out.push('remove ' + pt.del.join('+'));
    if (pt.order) out.push('order');
    if (pt.size) out.push(`canvas size -> ${pt.size.w}x${pt.size.h}`);
    return 'patch: ' + (out.join(', ') || 'nothing');
  }
  /** One patch -> its parts of up to n items (a segment set or deleted, a recipe, a raster, the order, the size: one item
   *  each), every part marked [k, of]. One part needs no mark. */
  function splitPatch(pt, n) {
    n = n || PATCH_PART;
    const items = [];
    for (const id in pt.set || {}) items.push(q => { q.set[id] = pt.set[id]; });
    for (const id of pt.del || []) items.push(q => { q.del.push(id); });
    for (const id in pt.recipes || {}) items.push(q => { (q.recipes = q.recipes || {})[id] = pt.recipes[id]; });
    for (const id in pt.blobs || {}) items.push(q => { (q.blobs = q.blobs || {})[id] = pt.blobs[id]; });
    if (pt.order) items.push(q => { q.order = pt.order; });
    if (pt.size) items.push(q => { q.size = pt.size; });
    const parts = [];
    for (let i = 0; i < Math.max(1, items.length); i += n) { const q = { set: {}, del: [] }; for (const f of items.slice(i, i + n)) f(q); parts.push(q); }
    if (parts.length > 1) parts.forEach((q, k) => { q.part = [k, parts.length]; });
    return parts;
  }
  /** Parts of one patch back together: consecutive PAT entries marked [0..n-1, n] become one PAT entry (the first one's
   *  labels). Other entries pass through. An incomplete or interleaved run is refused. */
  function joinPatches(entries) {
    const out = [];
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      if (e.op !== 'PAT') { out.push(e); continue; }
      const pt = decodePatch(e.params[0]);
      if (!pt.part) { out.push(e); continue; }
      const n = pt.part[1], all = { set: {}, del: [] };
      for (let k = 0; k < n; k++) {
        const f = entries[i + k], q = f && f.op === 'PAT' ? decodePatch(f.params[0]) : null;
        if (!q || !q.part || q.part[0] !== k || q.part[1] !== n) throw new SBError(`PAT parts: part ${k + 1} of ${n} is missing or out of order`);
        Object.assign(all.set, q.set); all.del.push(...q.del);
        if (q.recipes) all.recipes = Object.assign(all.recipes || {}, q.recipes);
        if (q.blobs) all.blobs = Object.assign(all.blobs || {}, q.blobs);
        if (q.order) all.order = q.order;
        if (q.size) all.size = q.size;
      }
      out.push(Object.assign({}, e, { params: [encodePatch(all)] }));
      i += n - 1;
    }
    return out;
  }

  /**
   * The pad's local revisions: a diff stack of two stacks under one index (Docs/SpecSummary.md, "diff stack").
   *   stRevPst  the revisions the last commit was made of. Empty after a fetch from the server (the output end): the pad
   *             has no revisions of a commit it did not make.
   *   stRevCur  the revisions made since the last commit; those above the index are the redo side.
   * A revision is { fwd, back, entries }: the state diff both ways, and the history log entries that made it, kept
   * beside it for the revision count, the temp buffer and replaying the work onto a canvas that moved on.
   * The unified index (index) counts the revisions applied, stRevPst first: undo applies back and moves it down, redo
   * applies fwd and moves it up, a new change cuts off everything above it (no branches). So the work goes back
   * revision by revision (each change) through the current changes and the one commit before them, and no further.
   * Before that it goes back by commit (each commit's changes summed): undoCommit() puts one commit, as one revision
   * { fwd, back, entries: [], commit: [from, to] }, under the stacks (stCommit, oldest first; the index covers it too,
   * so it can be redone) and undoes it. bottom is the timeline position of the state at index 0 (where the next
   * commit back starts), basePos that of the committed state.
   * since is the path from the committed state to the working state: the revisions on the way, an undone one as its
   * inverse, a step right after its own reverse cancelling out. A commit sums it, oldest first, into ONE patch
   * (summed()); once committed, that path is the new stRevPst, and stRevCur and stCommit start empty.
   * floor: changes that are never committed (the pad's virtual segments) stay at the bottom of the stack as one patch
   * from the committed state; they are rebased at every commit (rebaseFloor): taken out of the commit's revisions and
   * summed again from the new committed state. Undo does not go below the floor. Revisions apply loosely (a floor
   * segment a revision does not name keeps its place).
   */
  const invRev = r => r.inv || (r.inv = { fwd: r.back, back: r.fwd, entries: [], inv: r, commit: r.commit });
  /** the timeline position one commit before pos: the start of the commit that ends at or spans pos. commits: the
   *  server's [[from, to], ...] (null for a timeline from before commits were recorded: one history entry at a time).
   *  -> position, or null at the start of the timeline */
  function commitBefore(commits, pos) {
    if (!(pos > 0)) return null;
    if (!Array.isArray(commits)) return pos - 1;
    for (let k = commits.length - 1; k >= 0; k--) { const c = commits[k]; if (c[0] < pos && pos <= c[1]) return c[0]; }
    let below = 0; for (const c of commits) if (c[1] < pos && c[1] > below) below = c[1]; // between commits: the last one's end
    return below;
  }
  class Revisions {
    constructor(state, max, pos) { this.max = max || 1000; this.reset(state, pos); }
    /** the committed state is new and not this pad's commit (loaded, fetched; at timeline position pos): no revisions */
    reset(state, pos) {
      this.base = cloneState(state); this.work = cloneState(state); this.stCommit = []; this.stRevPst = []; this.stRevCur = []; this.floor = null;
      this.index = 0; this.since = []; this.cut = false; this.basePos = this.bottom = pos == null ? null : pos;
    }
    /** how many revisions the stacks hold */
    get length() { return this.stCommit.length + this.stRevPst.length + this.stRevCur.length; }
    /** the revision at a unified index (0: the oldest; stCommit, then stRevPst, then stRevCur) */
    at(i) {
      const c = this.stCommit.length, p = c + this.stRevPst.length;
      return i < c ? this.stCommit[i] : i < p ? this.stRevPst[i - c] : this.stRevCur[i - p];
    }
    /** the unified index of the committed state (the top of stRevPst), or null once a change cut it off */
    get mark() { return this.cut ? null : this.stCommit.length + this.stRevPst.length; }
    walk(step) { const last = this.since[this.since.length - 1]; if (last && last.inv === step) this.since.pop(); else this.since.push(step); }
    /** a new local state (made by entries): one revision -> it, or null when nothing changed */
    push(next, entries) {
      const fwd = stateDiff(this.work, next); if (!fwd) return null;
      const rev = { fwd, back: stateDiff(next, this.work), entries: entries || [] }, c = this.stCommit.length, p = c + this.stRevPst.length;
      if (this.index < p) { // below the committed state: it is cut off
        if (this.index < c) { this.stCommit.length = this.index; this.stRevPst = []; } else this.stRevPst.length = this.index - c;
        this.stRevCur = []; this.cut = true;
      } else this.stRevCur.length = this.index - p; // the redo side goes
      this.stRevCur.push(rev); this.index++; this.walk(rev); this.work = cloneState(next);
      while (this.length > this.max) { // the oldest go first
        if (this.stCommit.length) this.bottom = this.stCommit.shift().commit[1];
        else if (this.stRevPst.length) { this.stRevPst.shift(); this.bottom = null; }
        else { this.stRevCur.shift(); this.cut = true; this.bottom = null; }
        this.index--;
      }
      return rev;
    }
    canUndo() { return this.index > 0; }
    canRedo() { return this.index < this.length; }
    /** revisions left to undo / redo */
    get undoLeft() { return this.index; }
    get redoLeft() { return this.length - this.index; }
    /** every revision is undone: further back only by commit (undoCommit) */
    commitOnly() { return this.index === 0; }
    undoStep() { if (!this.canUndo()) return null; const r = this.at(--this.index); applyPatch(this.work, r.back, true); this.walk(invRev(r)); return r; }
    redoStep() { if (!this.canRedo()) return null; const r = this.at(this.index++); applyPatch(this.work, r.fwd, true); this.walk(r); return r; }
    /**
     * Back one commit, at index 0: state is the timeline's state at position to (the bottom) minus the commit [from, to],
     * i.e. the state at from. Its changes summed are one revision under the stacks, undone at once -> it, or null.
     */
    undoCommit(from, to, state) {
      if (this.index !== 0 || this.bottom == null || to !== this.bottom) return null;
      const fwd = stateDiff(state, this.work), back = stateDiff(this.work, state);
      this.bottom = from;
      if (!fwd) return { fwd: null, back: null, entries: [], commit: [from, to] }; // a commit that changed nothing here
      const r = { fwd, back, entries: [], commit: [from, to] };
      this.stCommit.unshift(r); this.index = 1;
      return this.undoStep();
    }
    pending() { return this.since.length > 0; }
    /** the path since the last commit added up, oldest first -> one patch | null */
    summed() { const F = this.floorState(), S = cloneState(F); for (const r of this.since) applyPatch(S, r.fwd, true); return stateDiff(F, S); }
    /** the committed state with the floor on it (where the work starts after a commit) */
    floorState() { const S = cloneState(this.base); if (this.floor) applyPatch(S, this.floor, true); return S; }
    /** no revisions yet (just loaded): state is the committed state plus the floor, the work starts there */
    layFloor(state) { this.floor = stateDiff(this.base, state); this.work = cloneState(state); }
    /**
     * After committed(): the segments keep(id) names (never committed) go to the floor. The committed state is the work
     * without them, the floor the patch that puts them back, and the commit's revisions (stRevPst) lose their changes
     * to them: a revision that only changed them is dropped.
     */
    rebaseFloor(keep) {
      const b = cloneState(this.work);
      for (const id of b.order) if (keep(id)) delete b.segs[id];
      b.order = b.order.filter(id => b.segs[id]);
      this.base = b; this.floor = stateDiff(b, this.work);
      const strip = pt => {
        const set = {}; for (const id in pt.set || {}) if (!keep(id)) set[id] = pt.set[id];
        const out = { set, del: (pt.del || []).filter(id => !keep(id)) };
        if (pt.order) out.order = pt.order.filter(id => !keep(id));
        if (pt.size) out.size = pt.size;
        return out;
      };
      const touched = pt => Object.keys(pt.set || {}).some(keep) || (pt.del || []).some(keep);
      const empty = pt => !Object.keys(pt.set).length && !pt.del.length && !pt.size;
      const out = [];
      for (const r of this.stRevPst) {
        const fwd = strip(r.fwd), back = strip(r.back);
        const virt = touched(r.fwd) || touched(r.back) || (r.entries.length > 0 && r.entries.every(e => keep(e.seg)));
        if (virt && empty(fwd) && empty(back)) continue;
        const n = Object.assign({}, r, { fwd, back }); delete n.inv; out.push(n);
      }
      this.stRevPst = out; this.index = this.stCommit.length + out.length;
    }
    /** the work is committed (now at timeline position pos, the commit made from position from): it is the new base,
     *  the path to it the new stRevPst (the commit's revisions), stRevCur and stCommit empty */
    committed(pos, from) {
      this.base = cloneState(this.work); this.stRevPst = this.since; this.stRevCur = []; this.stCommit = [];
      this.index = this.stRevPst.length; this.since = []; this.cut = false;
      this.basePos = pos == null ? null : pos; this.bottom = from == null ? null : from;
    }
    /** the revisions made since the last commit, oldest first, when the work is still ahead of it -> [rev] | null */
    chain() { const m = this.mark; return m != null && this.index >= m ? this.stRevCur.slice(0, this.index - m) : null; }
    /** drop the uncommitted work: back to the committed state (the last commit's revisions stay, unless cut off) */
    discard() {
      if (this.cut) { this.stCommit = []; this.stRevPst = []; this.cut = false; this.bottom = this.basePos; }
      this.stRevCur = []; this.index = this.stCommit.length + this.stRevPst.length; this.since = []; this.work = this.floorState();
    }
  }

  /* ---------------- rasters (RGBA, straight alpha) ---------------- */
  function blankRaster(w, h) { return { w, h, data: new Uint8ClampedArray(w * h * 4) }; }
  function copyRaster(r) { return { w: r.w, h: r.h, data: new Uint8ClampedArray(r.data) }; }
  function blitCopy(dst, src, dx, dy) {
    const x0 = Math.max(0, dx), y0 = Math.max(0, dy), x1 = Math.min(dst.w, dx + src.w), y1 = Math.min(dst.h, dy + src.h);
    for (let y = y0; y < y1; y++) {
      const so = ((y - dy) * src.w + (x0 - dx)) * 4, n = (x1 - x0) * 4;
      if (n > 0) dst.data.set(src.data.subarray(so, so + n), (y * dst.w + x0) * 4);
    }
  }
  function blitOver(dst, src, dx, dy) {
    const x0 = Math.max(0, dx), y0 = Math.max(0, dy), x1 = Math.min(dst.w, dx + src.w), y1 = Math.min(dst.h, dy + src.h);
    const d = dst.data, s = src.data;
    for (let y = y0; y < y1; y++) {
      let si = ((y - dy) * src.w + (x0 - dx)) * 4, di = (y * dst.w + x0) * 4;
      for (let x = x0; x < x1; x++, si += 4, di += 4) {
        const sa = s[si + 3];
        if (sa === 0) continue;
        if (sa === 255) { d[di] = s[si]; d[di + 1] = s[si + 1]; d[di + 2] = s[si + 2]; d[di + 3] = 255; continue; }
        const a = sa / 255, da = d[di + 3] / 255, oa = a + da * (1 - a);
        const k = da * (1 - a);
        d[di] = (s[si] * a + d[di] * k) / oa;
        d[di + 1] = (s[si + 1] * a + d[di + 1] * k) / oa;
        d[di + 2] = (s[si + 2] * a + d[di + 2] * k) / oa;
        d[di + 3] = oa * 255;
      }
    }
  }
  function cutOut(dst, src, dx, dy) {
    const x0 = Math.max(0, dx), y0 = Math.max(0, dy), x1 = Math.min(dst.w, dx + src.w), y1 = Math.min(dst.h, dy + src.h);
    const d = dst.data, s = src.data;
    for (let y = y0; y < y1; y++) {
      let si = ((y - dy) * src.w + (x0 - dx)) * 4 + 3, di = (y * dst.w + x0) * 4 + 3;
      for (let x = x0; x < x1; x++, si += 4, di += 4) {
        const sa = s[si];
        if (sa) d[di] = d[di] * (255 - sa) / 255;
      }
    }
  }
  /** Compute a derived raster. get(srcId) must return a raster synchronously. */
  function computeRecipe(r, get) {
    switch (r.op) {
      case 'RSZ': { const out = blankRaster(r.w, r.h); blitCopy(out, get(r.src), 0, 0); return out; }
      case 'MRG': { const out = blankRaster(r.w, r.h); for (const l of r.layers) blitOver(out, get(l.src), l.dx, l.dy); return out; }
      case 'SUB': { const out = copyRaster(get(r.src)); for (const c of r.cutters) cutOut(out, get(c.src), c.dx, c.dy); return out; }
      case 'CAP': {
        const out = blankRaster(r.w, r.h), m = get(r.mask).data, d = out.data;
        for (const l of r.layers) blitOver(out, get(l.src), l.dx, l.dy);
        for (let i = 3; i < d.length; i += 4) d[i] = d[i] * m[i] / 255;
        return out;
      }
    }
    throw new SBError('bad recipe');
  }
  function recipeInputs(r) {
    if (r.op === 'MRG') return r.layers.map(l => l.src);
    if (r.op === 'SUB') return [r.src].concat(r.cutters.map(c => c.src));
    if (r.op === 'CAP') return [r.mask].concat(r.layers.map(l => l.src));
    return [r.src];
  }

  /* ---------------- canvas model (base + backup + history + cursor) ---------------- */
  const CHECKPOINT = 64;
  class CanvasModel {
    /**
     * o: { id, width, height, compressCount, version, base, backup:[lines], history:[lines], cursor, limits }
     * timeline = backup ++ history ; cursor = number of timeline entries applied (0..length)
     */
    constructor(o) {
      this.id = o.id;
      // o.width/height: size of a base snapshot written before sizes were part of the state (fallback only)
      const w0 = o.width || 1600, h0 = o.height || 1000;
      this.compressCount = o.compressCount || 0;
      this.version = o.version || 0;
      this.limits = Object.assign({}, LIMITS, o.limits || {});
      this.base = o.base ? cloneState(o.base) : emptyState();
      if (!this.base.size) this.base.size = { w: w0, h: h0 };
      this._rev = 0; this._sizeMemo = null;
      this.backup = (o.backup || []).map(l => typeof l === 'string' ? parseEntry(l) : l);
      this.history = (o.history || []).map(l => typeof l === 'string' ? parseEntry(l) : l);
      this.cursor = o.cursor == null ? this.length : Math.max(0, Math.min(o.cursor, this.length));
      this.recipes = o.recipes || new Map();
      this.ctx = { recipes: this.recipes, onBlob: o.onBlob || null, hasSource: null };
      this._cache = new Map();
    }
    get length() { return this.backup.length + this.history.length; }
    entryAt(t) { return t < this.backup.length ? this.backup[t] : this.history[t - this.backup.length]; }
    timelineLines() { return this.backup.concat(this.history).map(formatEntry); }
    invalidateFrom(t) { this._rev++; for (const k of Array.from(this._cache.keys())) if (k > t) this._cache.delete(k); }
    /** Canvas size at timeline position t (CSZ entries change it). */
    sizeAt(t) { return this.stateAt(t).size; }
    /** Current canvas size (at the cursor), memoised until the timeline or cursor changes. */
    get size() {
      const key = this.cursor + ':' + this.length + ':' + this._rev;
      if (!this._sizeMemo || this._sizeMemo.key !== key) this._sizeMemo = { key, size: this.sizeAt(this.cursor) };
      return this._sizeMemo.size;
    }
    get width() { return this.size.w; }
    get height() { return this.size.h; }
    stateAt(t) {
      t = Math.max(0, Math.min(t, this.length));
      let k = Math.floor(t / CHECKPOINT) * CHECKPOINT;
      while (k > 0 && !this._cache.has(k)) k -= CHECKPOINT;
      if (!this._cache.has(k)) { this._cache.set(0, cloneState(this.base)); k = 0; }
      const S = cloneState(this._cache.get(k));
      for (let j = k; j < t; j++) {
        applyEntry(S, this.entryAt(j), this.ctx);
        if ((j + 1) % CHECKPOINT === 0 && !this._cache.has(j + 1)) this._cache.set(j + 1, cloneState(S));
      }
      return S;
    }
    current() { return this.stateAt(this.cursor); }
    /** Replays the whole timeline once: registers recipes and returns every source id reachable from base..end. */
    allSources() {
      const S = cloneState(this.base), set = stateSources(S);
      for (let j = 0; j < this.length; j++) {
        applyEntry(S, this.entryAt(j), this.ctx);
        for (const k in S.segs) set.add(S.segs[k].src);
      }
      return set;
    }
    /** Drop entries at timeline positions >= t (only inside the history buffer). */
    truncate(t) {
      if (t < this.backup.length) throw new SBError('cannot truncate into backup buffer', 'needs-rebase');
      if (t >= this.length) return;
      this.history.length = t - this.backup.length;
      this.cursor = Math.min(this.cursor, t);
      this.invalidateFrom(t);
    }
    /** Append at the end (caller handles compaction). Labels the entry. */
    append(e, allowOverflow) {
      if (!allowOverflow && this.history.length >= this.limits.HIST_SIZE) throw new SBError('history buffer full', 'full');
      e.c = this.compressCount; e.i = this.history.length;
      this.history.push(e); this._rev++;
      return e;
    }
    /**
     * What the base/backup would be after compacting the timeline truncated at t: the backup keeps the last KEEP history
     * entries, the base snapshot is the state before them.
     */
    planCompaction(t) {
      t = t == null ? this.length : t;
      const baseT = t - Math.min(this.limits.KEEP, t);
      const base = this.stateAt(baseT);
      const backup = [];
      for (let j = baseT; j < t; j++) backup.push(formatEntry(this.entryAt(j)));
      return { base, backup, baseT };
    }
    toJSON() {
      return {
        id: this.id, width: this.width, height: this.height, compressCount: this.compressCount, version: this.version,
        cursor: this.cursor, base: this.base, backup: this.backup.map(formatEntry), history: this.history.map(formatEntry),
      };
    }
  }

  /** Dry-run: validate entries on top of a state. Returns the resulting state. */
  function validateEntries(state, entries, ctx) {
    const S = cloneState(state);
    for (const e of entries) applyEntry(S, e, ctx);
    return S;
  }

  /* ---------------- canvas names ----------------
   * A canvas has an id (its folder, fixed) and a name shown to people: set by hand, or random — a place in the United
   * States or Europe + an expression of the time of day + 3 random digits, e.g. "Lisbon Twilight 042". */
  const NAME_PLACES = [
    'Boston', 'Denver', 'Seattle', 'Austin', 'Portland', 'Savannah', 'Santa Fe', 'Nashville', 'Chicago', 'Phoenix', 'Monterey', 'Aspen',
    'Brooklyn', 'Malibu', 'Sedona', 'Yosemite', 'Juneau', 'Honolulu', 'Memphis', 'Tahoe',
    'Lisbon', 'Porto', 'Seville', 'Barcelona', 'Bordeaux', 'Lyon', 'Florence', 'Verona', 'Vienna', 'Prague', 'Krakow', 'Budapest',
    'Bruges', 'Utrecht', 'Hamburg', 'Bergen', 'Oslo', 'Helsinki', 'Tallinn', 'Dublin', 'Edinburgh', 'Bath', 'Zurich', 'Salzburg',
    'Ljubljana', 'Dubrovnik', 'Santorini', 'Valletta', 'Reykjavik', 'Copenhagen',
  ];
  const NAME_TIMES = [
    'Dawn', 'Daybreak', 'Sunrise', 'Morning', 'Late Morning', 'Noon', 'Midday', 'Afternoon', 'Golden Hour', 'Sunset', 'Dusk',
    'Twilight', 'Blue Hour', 'Evening', 'Nightfall', 'Night', 'Midnight', 'Small Hours',
  ];
  /** A random canvas name. rnd: () => [0, 1) (Math.random by default) */
  function randomCanvasName(rnd) {
    const r = typeof rnd === 'function' ? rnd : Math.random, pick = a => a[Math.min(a.length - 1, Math.floor(r() * a.length))];
    return `${pick(NAME_PLACES)} ${pick(NAME_TIMES)} ${String(Math.min(999, Math.floor(r() * 1000))).padStart(3, '0')}`;
  }
  const NAME_MAX = 60;
  /** A name as stored: one line, no control characters, spaces collapsed, at most NAME_MAX characters ('' = none). */
  function cleanCanvasName(s) {
    return Array.from(String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()).slice(0, NAME_MAX).join('').trim();
  }
  function randomId(prefix) {
    let s = '';
    const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
    for (let i = 0; i < 7; i++) s += chars[Math.floor(Math.random() * chars.length)];
    return (prefix || 's') + s;
  }

  return {
    LIMITS, STATUS, COMPACT_STEPS, OPS, SBError,
    hashBytes, hashStr, b64encode, b64decode, blobHeader, blobPack, sourceIdForBlob,
    parseEntry, formatEntry, makeEntry, describeEntry,
    emptyState, cloneState, stateSources, segmentAt, segmentsIntersecting, applyEntry, validateEntries,
    blankRaster, copyRaster, blitCopy, blitOver, cutOut, computeRecipe, recipeInputs,
    CanvasModel, randomId, randomCanvasName, cleanCanvasName, NAME_PLACES, NAME_TIMES, NAME_MAX,
    recipeKey, recipeId, cleanRecipe, PATCH_PART, stateDiff, stateLines, commitEntries, applyPatch, patchSources, encodePatch, decodePatch, describePatch, splitPatch, joinPatches, Revisions, commitBefore,
  };
});
