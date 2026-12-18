/*
 * sboard virtual segments — segments that behave like any other on the pad but are never committed (annotations).
 *
 *   They live in the working state with the other segments, and their rasters are kept in the same source buffer
 *   (the pad's source cache). The virtual segment index buffer holds their references (ids). The index is the only
 *   thing that tells them apart from common segments.
 *
 *   The commit sends the working state stripped of them (strip). Each kind of segment keeps to its own world:
 *     - an operation may not mix virtual and common segments (check);
 *     - a segment an operation creates joins the world of the segments it uses; one made from nothing (new ink, a
 *       new segment, text, ...) is virtual while a virtual segment is selected;
 *     - the default segment is never virtual, and virtual segments never merge into it on their own.
 *   A virtual segment can be turned into a common one: it is then part of the next commit.
 *
 * Pure data helpers (no DOM): used by client/app.js and the tests.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SBVirtual = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DEFAULT = 'default';
  const has = (v, id) => v.has(id);

  /** A copy of the state without the virtual segments (what a commit sends). */
  function strip(state, v) {
    const segs = {};
    for (const id in state.segs) if (!has(v, id)) { const g = state.segs[id]; segs[id] = { src: g.src, x: g.x, y: g.y, w: g.w, h: g.h }; }
    const out = { segs, order: state.order.filter(id => !has(v, id)) };
    if (state.size) out.size = { w: state.size.w, h: state.size.h };
    return out;
  }
  /** A copy of state with the virtual segments of from put back on top, in from's order (a fetch keeps them). */
  function carry(state, from, v) {
    const segs = {};
    for (const id in state.segs) { const g = state.segs[id]; segs[id] = { src: g.src, x: g.x, y: g.y, w: g.w, h: g.h }; }
    const out = { segs, order: state.order.slice() };
    if (state.size) out.size = { w: state.size.w, h: state.size.h };
    if (from) for (const id of from.order) {
      if (!has(v, id) || segs[id] || !from.segs[id]) continue;
      const g = from.segs[id]; segs[id] = { src: g.src, x: g.x, y: g.y, w: g.w, h: g.h }; out.order.push(id);
    }
    return out;
  }
  /** The ids an entry names: its segment and the segment ids among its parameters. */
  const named = e => [e.seg].concat((e.params || []).filter(p => typeof p === 'string'));

  /**
   * Checks a batch of entries made on state, one entry at a time.
   * virtualCtx: a virtual segment is selected (segments made from nothing are virtual).
   * -> { ok: true, added: [ids that become virtual] } | { ok: false, id } (an entry that mixes the two kinds)
   */
  function check(state, entries, v, virtualCtx) {
    const kind = new Map(); // id -> true (virtual) | false (common)
    for (const id in state.segs) kind.set(id, has(v, id));
    const added = [];
    for (const e of entries) {
      const ids = named(e).filter(id => kind.has(id)), ks = new Set(ids.map(id => kind.get(id)));
      if (ks.size > 1) return { ok: false, id: e.seg };
      if (!kind.has(e.seg)) { // the entry makes this segment
        const virt = e.seg !== DEFAULT && (has(v, e.seg) || (ks.size ? ks.has(true) : !!virtualCtx)); // the index names it: a replay
        kind.set(e.seg, virt);
        if (virt && added.indexOf(e.seg) < 0) added.push(e.seg);
      }
    }
    return { ok: true, added };
  }
  /** Pre-merge steps [[target, ids]] kept to one kind each: segments of the other kind are not merged in. */
  function sameKind(steps, v) {
    return steps.map(([t, ids]) => [t, ids.filter(id => has(v, id) === (t !== DEFAULT && has(v, t)))]).filter(([, ids]) => ids.length);
  }
  /** The segments that go with a segment turned common: itself and those waiting in its pre-merge buffer (nested). */
  function closure(buffers, id) {
    const out = [], todo = [id];
    while (todo.length) {
      const k = todo.pop(); if (out.indexOf(k) >= 0) continue;
      out.push(k); for (const c of (buffers && buffers[k]) || []) todo.push(c);
    }
    return out;
  }
  /** The index from storage: the ids that are strings. */
  const normalize = raw => new Set(Array.isArray(raw) ? raw.filter(x => typeof x === 'string') : []);

  return { DEFAULT, strip, carry, check, sameKind, closure, normalize };
});
