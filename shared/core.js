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

  const LIMITS = Object.freeze({ HIST_SIZE: 1024, MAX_INDEX: 1023, MAX_COMPRESS: 65535, KEEP: 32, MAX_DIM: 8192, MIN_CANVAS: 64 });
  const STATUS = Object.freeze({
    NORMAL: 0,
    COMMITTED: 1, // temp buffer holds committed changes that were not flipped yet
    COMPACT: 10,  // 10 + n : compaction step n completed (1..6)
  });
  const COMPACT_STEPS = ['-', 'backup-created', 'recent-history-saved', 'base-snapshot-saved',
    'history-created', 'reference-moved', 'old-buffers-deleted'];
  const OPS = ['NEW', 'DEL', 'RSZ', 'POS', 'DUP', 'MRG', 'SUB', 'CSZ', 'CAP', 'ORD'];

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
    if (n < 1 || n > LIMITS.MAX_DIM) throw new SBError(name + ' out of range: ' + v);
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
        const did = 'd' + hashStr(`RSZ|${g.src}|${g.w}x${g.h}|${w}x${h}`);
        ctx.recipes.set(did, { op: 'RSZ', src: g.src, w, h });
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
        if (W > LIMITS.MAX_DIM || H > LIMITS.MAX_DIM) throw new SBError('merged segment too large');
        const layers = parts.map(sid => { const g = S.segs[sid]; return { src: g.src, dx: g.x - x0, dy: g.y - y0 }; });
        const did = 'd' + hashStr('MRG|' + W + 'x' + H + '|' + layers.map(l => `${l.src}@${l.dx},${l.dy}`).join(';'));
        ctx.recipes.set(did, { op: 'MRG', w: W, h: H, layers });
        t.src = did; t.x = x0; t.y = y0; t.w = W; t.h = H;
        drop(os);
        break;
      }
      case 'SUB': {
        const t = need(id), os = others();
        const cutters = os.map(sid => { const g = S.segs[sid]; return { src: g.src, dx: g.x - t.x, dy: g.y - t.y }; });
        const did = 'd' + hashStr(`SUB|${t.src}|${t.w}x${t.h}|` + cutters.map(l => `${l.src}@${l.dx},${l.dy}`).join(';'));
        ctx.recipes.set(did, { op: 'SUB', src: t.src, w: t.w, h: t.h, cutters });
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
        const did = 'd' + hashStr(`CAP|${m.src}|${m.w}x${m.h}|` + layers.map(l => `${l.src}@${l.dx},${l.dy}`).join(';'));
        ctx.recipes.set(did, { op: 'CAP', mask: m.src, w: m.w, h: m.h, layers });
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
      default: throw new SBError('unknown op ' + e.op);
    }
    return S;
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
    /** What the base/backup would be after compacting the timeline truncated at t. */
    planCompaction(t) {
      t = t == null ? this.length : t;
      const keep = Math.min(this.limits.KEEP, t), baseT = t - keep;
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
    CanvasModel, randomId,
  };
});
