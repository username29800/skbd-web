/*
 * sboard pre-merge buffers — the pad's record of new segments that wait to be merged at commit.
 *
 *   buffer = { <target>: [segmentId, ...], ... }
 *
 *   target "default"  the pre-merge-default buffer: ink made while nothing is selected. The default segment is selected
 *                     automatically; it may not exist yet (the commit creates it before the merge).
 *   any other target  ink made while a segment is selected: the new segment is select-added (it joins the selection)
 *                     and waits here to be merged into the selection's first segment, the target.
 *
 * At commit every buffer goes into its target as ONE MRG per target (a target that is itself waiting in another
 * buffer is merged first, so nothing is left behind), and the buffers are emptied. An operation on a target merges
 * its buffer first, so it acts on everything the target shows — unless the operation names one of the waiting
 * segments itself (the user is working on them directly: merge, remove, capture, z-order of the selection, ...).
 * Pure data helpers (no DOM): used by client/app.js and the tests.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SBPreMerge = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DEFAULT = 'default';
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

  /** A buffer from storage: the older stash kept the pre-merge-default buffer alone, as an array. */
  function normalize(raw) {
    const out = Object.create(null);
    if (Array.isArray(raw)) { if (raw.length) out[DEFAULT] = raw.filter(x => typeof x === 'string'); return out; }
    if (raw && typeof raw === 'object') {
      for (const k of Object.keys(raw)) {
        const ids = Array.isArray(raw[k]) ? raw[k].filter(x => typeof x === 'string') : [];
        if (ids.length) out[k] = ids;
      }
    }
    return out;
  }

  /** Records a new segment as waiting to be merged into target. */
  function add(buf, target, id) {
    if (!own(buf, target)) buf[target] = [];
    if (buf[target].indexOf(id) < 0) buf[target].push(id);
    return buf;
  }

  /**
   * The buffer as it applies to a state: segments that still exist, each once, never a target of itself or the default
   * segment; targets that still exist (the default segment may not exist yet). An undo, a clear or a replay may have
   * removed some; the stored buffer is left as it is, so a redo brings them back.
   */
  function live(buf, st) {
    const out = Object.create(null), seen = new Set();
    for (const t of Object.keys(buf || {})) {
      if (t !== DEFAULT && !st.segs[t]) continue;
      const ids = (buf[t] || []).filter(id => id !== t && id !== DEFAULT && st.segs[id] && !seen.has(id) && seen.add(id));
      if (ids.length) out[t] = ids;
    }
    return out;
  }

  /** Everything waiting to merge into target, transitively (a waiting segment may have its own buffer). */
  function closure(lv, target) {
    const out = [], seen = new Set([target]);
    const walk = t => { for (const id of lv[t] || []) if (!seen.has(id)) { seen.add(id); out.push(id); walk(id); } };
    walk(target);
    return out;
  }

  /**
   * The merges for the given targets (all buffers when targets is omitted), as [target, ids] in the order to apply:
   * a waiting segment's own buffer goes before the merge that consumes it.
   */
  function plan(lv, targets) {
    const order = [], done = new Set();
    const visit = t => {
      if (done.has(t) || !lv[t]) return;
      done.add(t);
      for (const id of lv[t]) visit(id);
      order.push([t, lv[t].slice()]);
    };
    for (const t of targets || Object.keys(lv)) visit(t);
    return order;
  }

  const names = (e, id) => e.seg === id || e.params.some(p => p === id);
  /**
   * Targets whose buffer has to be merged before these entries apply: the entries name the target, and none of them
   * names a segment still waiting for it.
   */
  function touched(lv, entries) {
    return Object.keys(lv).filter(t => entries.some(e => names(e, t)) &&
      !closure(lv, t).some(id => entries.some(e => names(e, id))));
  }

  /** Drops the merged targets from the stored buffer. */
  function drop(buf, merged) {
    for (const [t] of merged) delete buf[t];
    return buf;
  }

  function count(lv) { let n = 0; for (const t of Object.keys(lv)) n += lv[t].length; return n; }

  /**
   * The selection as it is drawn. A new segment select-added automatically (it waits in a buffer) stays selected and is
   * merged at commit, but its selection mark is shown only while the select add tool is chosen explicitly (showAll).
   * The first selected segment is always shown: it is the target, or the user picked it directly.
   */
  function shownSel(sel, lv, showAll) {
    if (showAll) return sel.slice();
    const waiting = new Set();
    for (const t of Object.keys(lv || {})) for (const id of lv[t]) waiting.add(id);
    return sel.filter((id, k) => k === 0 || !waiting.has(id));
  }

  return { DEFAULT, normalize, add, live, closure, plan, touched, drop, count, shownSel };
});
