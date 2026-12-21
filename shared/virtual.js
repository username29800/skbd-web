/*
 * sboard virtual segments — segments that behave like any other on the pad but are never committed (annotations).
 *
 *   They are a local layer of their own over the canvas (Layer, spec 6b): an overlay snapshot plus a local history log
 *   of the operations made on them since, with its own undo / redo. The log is never sent: a commit has the canvas's
 *   own segments only. When the canvas's history is compacted (or the layer's log is full), the log is folded into the
 *   overlay snapshot, apart from the canvas's snapshot, so they never become common. Their rasters are kept in the
 *   pad's source cache with the others. The pad shows the layer on top of the canvas (overlay).
 *
 *   Each kind of segment keeps to its own world:
 *     - an operation may not mix virtual and common segments (check);
 *     - a segment an operation creates joins the world of the segments it uses; one made from nothing (new ink, a
 *       new segment, text, ...) is virtual while a virtual segment is selected;
 *     - the default segment is never virtual, and virtual segments never merge into it on their own.
 *   A virtual segment can be turned into a common one: it leaves the layer and is part of the next commit.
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

  const clone = st => {
    const segs = {};
    for (const id of st.order) { const g = st.segs[id]; if (g) segs[id] = { src: g.src, x: g.x, y: g.y, w: g.w, h: g.h }; }
    return { segs, order: st.order.filter(id => segs[id]) };
  };
  /** The canvas's state with the layer's segments on top (what the pad shows and works on). */
  function overlay(main, layer) {
    if (!layer.order.length) return main;
    const segs = Object.assign({}, main.segs), order = main.order.slice();
    for (const id of layer.order) if (!segs[id]) { segs[id] = layer.segs[id]; order.push(id); }
    const out = { segs, order };
    if (main.size) out.size = main.size;
    return out;
  }
  /**
   * The virtual layer. snap: the overlay snapshot ({segs, order}); steps: the local history log since, one step per
   * operation ({ entries }, entries = history log entries); cursor: how many steps are applied (undo / redo move it,
   * without branches: a new step drops the undone ones). validate(state, entries) -> the state after them (throws when
   * they do not apply). max: the log holds at most this many entries; past it the log is folded.
   * rev counts every change (for memos).
   */
  class Layer {
    constructor(validate, snap, max) { this.validate = validate; this.max = max || 1024; this.rev = 0; this.reset(snap); }
    reset(snap) { this.snap = clone(snap || { segs: {}, order: [] }); this.steps = []; this.cursor = 0; this.state = clone(this.snap); this.rev++; }
    has(id) { return !!this.state.segs[id]; }
    get ids() { return this.state.order; }
    /** nothing in it and nothing to undo or redo */
    get empty() { return !this.state.order.length && !this.steps.length && !this.snap.order.length; }
    /** entries in the log */
    get lines() { let n = 0; for (const s of this.steps) n += s.entries.length; return n; }
    canUndo() { return this.cursor > 0; }
    canRedo() { return this.cursor < this.steps.length; }
    /** a new step (next: the state the entries made from this.state) -> it */
    push(next, entries, extra) {
      this.steps.length = this.cursor;
      const step = Object.assign({ entries }, extra || {});
      this.steps.push(step); this.cursor++; this.state = clone(next); this.rev++;
      if (this.lines > this.max) this.fold();
      return step;
    }
    replay() { return this.stateAt(this.cursor); }
    /** the layer's state after its first c steps (0 = the overlay snapshot) */
    stateAt(c) { let st = clone(this.snap); for (let k = 0; k < Math.min(c, this.steps.length); k++) st = this.validate(st, this.steps[k].entries); return clone(st); }
    /** the cursor straight to step c (the history explorer's "set here" on the layer's log); keeps the steps after it */
    moveTo(c) { c = Math.max(0, Math.min(this.steps.length, c | 0)); if (c === this.cursor) return; this.cursor = c; this.state = this.replay(); this.rev++; }
    undo() { if (!this.canUndo()) return null; this.cursor--; this.state = this.replay(); this.rev++; return this.steps[this.cursor]; }
    redo() { if (!this.canRedo()) return null; const step = this.steps[this.cursor]; this.state = clone(this.validate(this.state, step.entries)); this.cursor++; this.rev++; return step; }
    /** the log up to the cursor into the overlay snapshot (the undone steps go) */
    fold() { this.snap = clone(this.state); this.steps = []; this.cursor = 0; this.rev++; }
    /** for the temp buffer: { snap, steps: [[entry]], cursor } (entries as they are; the caller writes them out) */
    toJSON() { return { snap: clone(this.snap), steps: this.steps.map(s => s.entries), cursor: this.cursor }; }
    /** back from toJSON (entries already parsed); a step that no longer applies ends the log there -> this */
    load(d) {
      this.reset(d && d.snap && Array.isArray(d.snap.order) ? d.snap : null);
      let st = clone(this.snap);
      for (const es of (d && Array.isArray(d.steps) ? d.steps : [])) {
        try { st = this.validate(st, es); this.steps.push({ entries: es }); } catch (e) { break; }
      }
      this.cursor = Math.max(0, Math.min(this.steps.length, d && Number.isInteger(d.cursor) ? d.cursor : this.steps.length));
      this.state = this.replay(); this.rev++;
      return this;
    }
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

  return { DEFAULT, overlay, Layer, check, sameKind, closure, normalize };
});
