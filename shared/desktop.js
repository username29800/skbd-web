/*
 * The modern dashboard hub's grid desktops (wspc-web) — the layout document and the grid rules, shared by the server
 * (it checks every layout it stores) and the browser (wspc/web/griddesk.js lays the desktop out with them).
 *
 * A workspace keeps its desktops in its desktop folder (a folder named "desktop" under the root folder, marked
 * desktop: true). Each desktop is one entry of that folder whose content is a layout document in the skbd format
 * (meta.desktop = 'layout'); the entries placed on a desktop are stored in that folder too.
 *
 *   { format: 'skbd', version: 1, kind: 'wspc-desktop', app: 'sboard', savedAt,
 *     desktop: { name, order, cols, rows,
 *                items: [ { id, kind: 'entry', entry, from?, x, y, w, h }
 *                         { id, kind: 'widget', widget, opts?, x, y, w, h } ] } }
 *
 *   cols × rows  the grid (COLS × ROWS bounds); x, y, w, h are in cells, the item inside the grid, no two items overlap
 *   entry        the placed entry's id; from = the folder it came from (taken back there when it leaves the desktop)
 *   widget       one of WIDGETS; each kind has a minimum size (min: [w, h]) and a size it starts with (size)
 *   opts         the widget's settings: memo { text } (at most MEMO_MAX characters), app { app } (a launcher's short name)
 *
 * The flat dashboard's widget desktops use the same document in the folder desktop/flat/ (a folder "flat" in the
 * desktop folder, marked desktop: 'flat'): widgets only — check(doc, { widgetsOnly: true }) refuses entry items.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SBDesk = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const KIND = 'wspc-desktop', VERSION = 1;
  const COLS = [4, 24], ROWS = [3, 16];
  const MEMO_MAX = 4000, NAME_MAX = 120, ITEMS_MAX = 400;
  /** widget kinds: the smallest size (cells) and the size a new one takes */
  const WIDGETS = {
    clock: { min: [2, 1], size: [2, 1] },   // the time and the date
    memo: { min: [2, 2], size: [3, 2] },    // a note kept in the layout
    status: { min: [2, 2], size: [3, 2] },  // the workspace: entries, folders, members, open windows
    recent: { min: [3, 3], size: [3, 4] },  // the entries changed last
    app: { min: [1, 1], size: [1, 1] },     // an app's launcher
    companion: { min: [2, 3], size: [3, 4] }, // the odcs-web companion (odcs/web/ui.js, widget mode)
  };
  const ENTRY = { min: [1, 1], size: [1, 1] };

  const fail = msg => { const e = new Error(msg); e.code = 'invalid'; return e; };
  const isObj = o => o && typeof o === 'object' && !Array.isArray(o);
  const isInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
  const minOf = it => (it.kind === 'widget' ? (WIDGETS[it.widget] || ENTRY) : ENTRY).min;
  const sizeOf = it => (it.kind === 'widget' ? (WIDGETS[it.widget] || ENTRY) : ENTRY).size;

  /** the grid a new desktop takes on a screen of this size (px): about 110 px a cell */
  function gridFor(width, height) {
    const c = Math.round((width || 1200) / 110), r = Math.round((height || 640) / 110);
    return { cols: Math.max(COLS[0], Math.min(12, c)), rows: Math.max(ROWS[0], Math.min(8, r)) };
  }
  function blank(name, order, grid) {
    const g = grid || gridFor();
    return { format: 'skbd', version: VERSION, kind: KIND, app: 'sboard', savedAt: Date.now(),
      desktop: { name: String(name || 'desktop'), order: order | 0, cols: g.cols, rows: g.rows, items: [] } };
  }
  const isDesktopDoc = text => typeof text === 'string' && /^\s*\{/.test(text) && /"kind"\s*:\s*"wspc-desktop"/.test(text);

  const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  /** does rectangle r fit the grid without covering any item (but the one whose id is skip)? */
  function fits(d, r, skip) {
    if (!isInt(r.x, 0, d.cols - 1) || !isInt(r.y, 0, d.rows - 1) || !isInt(r.w, 1, d.cols) || !isInt(r.h, 1, d.rows)) return false;
    if (r.x + r.w > d.cols || r.y + r.h > d.rows) return false;
    return !d.items.some(it => it.id !== skip && overlap(it, r));
  }
  /** the first free place for a w × h item, row by row from the top left (or near x, y when given); null when full */
  function freeSpot(d, w, h, near) {
    const spots = [];
    for (let y = 0; y + h <= d.rows; y++) for (let x = 0; x + w <= d.cols; x++) if (fits(d, { x, y, w, h })) spots.push({ x, y });
    if (!spots.length) return null;
    if (near) spots.sort((a, b) => (Math.abs(a.x - near.x) + Math.abs(a.y - near.y)) - (Math.abs(b.x - near.x) + Math.abs(b.y - near.y)));
    return spots[0];
  }
  /** a free place for the item, at its starting size or, if the desktop is too full, down to its minimum size */
  function place(d, it, near) {
    const s = sizeOf(it), m = minOf(it);
    for (let h = s[1]; h >= m[1]; h--) for (let w = s[0]; w >= m[0]; w--) {
      const p = freeSpot(d, w, h, near);
      if (p) return Object.assign(it, p, { w, h });
    }
    return null;
  }
  /** can the item move or be resized to r (in the grid, its minimum size kept, nothing covered)? */
  function canSet(d, it, r) { const m = minOf(it); return r.w >= m[0] && r.h >= m[1] && fits(d, r, it.id); }

  /** check a layout document (throws with code 'invalid'); returns the document. opts.widgetsOnly: no entry items
   *  (the flat dashboard's desktops) */
  function check(doc, opts) {
    const widgetsOnly = !!(opts && opts.widgetsOnly);
    if (!isObj(doc) || doc.format !== 'skbd' || doc.kind !== KIND) throw fail('not a wspc desktop document');
    if (doc.version !== VERSION) throw fail(`unsupported desktop document version ${doc.version}`);
    const d = doc.desktop;
    if (!isObj(d)) throw fail('the desktop document has no desktop');
    if (typeof d.name !== 'string' || !d.name.trim() || d.name.length > NAME_MAX) throw fail('a desktop has a name of 1-120 characters');
    if (!Number.isInteger(d.order)) throw fail('a desktop has a whole number order');
    if (!isInt(d.cols, COLS[0], COLS[1]) || !isInt(d.rows, ROWS[0], ROWS[1])) throw fail(`a desktop grid is ${COLS[0]}-${COLS[1]} columns by ${ROWS[0]}-${ROWS[1]} rows`);
    if (!Array.isArray(d.items) || d.items.length > ITEMS_MAX) throw fail(`a desktop holds a list of at most ${ITEMS_MAX} items`);
    const ids = new Set(), seen = [], entries = new Set();
    for (const it of d.items) {
      if (!isObj(it) || typeof it.id !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(it.id) || ids.has(it.id)) throw fail('every item has its own id');
      ids.add(it.id);
      if (it.kind === 'entry') {
        if (widgetsOnly) throw fail('only widgets go on this desktop');
        if (typeof it.entry !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(it.entry)) throw fail('an entry item names its entry');
        if (entries.has(it.entry)) throw fail('an entry is placed once on a desktop');
        entries.add(it.entry);
        if (it.from != null && (typeof it.from !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(it.from))) throw fail('bad folder for an entry item');
      } else if (it.kind === 'widget') {
        if (!WIDGETS[it.widget]) throw fail('unknown widget: ' + it.widget);
        if (it.opts != null && !isObj(it.opts)) throw fail('widget settings are an object');
        const o = it.opts || {};
        if (o.text != null && (typeof o.text !== 'string' || o.text.length > MEMO_MAX)) throw fail(`a memo holds at most ${MEMO_MAX} characters`);
        if (o.app != null && (typeof o.app !== 'string' || o.app.length > 40)) throw fail('bad app for an app widget');
      } else throw fail('an item is an entry or a widget');
      const m = minOf(it);
      if (!isInt(it.x, 0, d.cols - 1) || !isInt(it.y, 0, d.rows - 1) || !isInt(it.w, m[0], d.cols) || !isInt(it.h, m[1], d.rows) || it.x + it.w > d.cols || it.y + it.h > d.rows)
        throw fail(`item ${it.id} is outside the grid or smaller than its minimum size (${m[0]}×${m[1]})`);
      if (seen.some(o => overlap(o, it))) throw fail(`item ${it.id} covers another item`);
      seen.push(it);
    }
    return doc;
  }
  function decode(text, opts) {
    let doc;
    try { doc = JSON.parse(String(text || '').replace(/^﻿/, '')); } catch (e) { throw fail('not a valid desktop document (bad JSON)'); }
    return check(doc, opts);
  }
  const encode = (doc, opts) => JSON.stringify(check(doc, opts), null, 1);
  let seq = 0;
  const itemId = () => 'i' + Date.now().toString(36) + (seq++).toString(36) + Math.random().toString(36).slice(2, 5);

  return { KIND, VERSION, COLS, ROWS, MEMO_MAX, WIDGETS, ENTRY, gridFor, blank, isDesktopDoc, fits, freeSpot, place, canSet, minOf, sizeOf, check, decode, encode, itemId, overlap };
});
