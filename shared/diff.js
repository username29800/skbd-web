/*
 * sboard line diff — shared by the wspc server (commits are stored as diffs) and the wspc web app (it sends its
 * changes as a diff against the version it started from).
 *
 *   diffLines(a, b)          -> hunks [{ at, del: [old lines], add: [new lines] }]   (at = index in a; Myers O(ND))
 *   applyHunks(a, hunks)     -> b      (throws when a deleted line does not match: the diff was made on another base)
 *   invertHunks(hunks)       -> hunks that turn b back into a
 *   diffText(a, b) / applyText(a, hunks)    the same on strings split at "\n"
 *   toSBML(diff) / fromSBML(xml)            a diff as an .sbml document:
 *     <sbml format="sbml" version="1" kind="diff" entry=".." from="2" to="3" at=".." by=".." message="..">
 *       <hunk at="4"><del>old line</del><add>new line</add></hunk> ...
 *       <replace encoding="base64">...</replace>        (binary bodies: the whole new body)
 *     </sbml>
 *   stats(hunks) -> { add, del }
 *   merge3(base, mine, theirs) -> { chunks, conflicts, lines }   three-way merge of line arrays (merge3Text on strings):
 *     chunks are { ok: [lines] } (unchanged, or changed on one side only, or the same change on both) and
 *     { conflict: { base, mine, theirs } } (both sides changed overlapping or touching lines differently);
 *     lines = the merged result when conflicts === 0
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./exchange.js'));
  else root.SBDiff = factory(root.SBExchange);
})(typeof self !== 'undefined' ? self : this, function (X) {
  'use strict';

  const fail = msg => { const e = new Error(msg); e.code = 'invalid'; return e; };
  const split = s => String(s).split('\n');

  /** Myers' shortest edit script, returned as hunks of consecutive deletions / insertions. */
  function diffLines(a, b) {
    let s = 0;
    while (s < a.length && s < b.length && a[s] === b[s]) s++;
    let ea = a.length, eb = b.length;
    while (ea > s && eb > s && a[ea - 1] === b[eb - 1]) { ea--; eb--; }
    const A = a.slice(s, ea), B = b.slice(s, eb), N = A.length, M = B.length;
    if (!N && !M) return [];
    if (!N || !M) return [{ at: s, del: A, add: B }];
    const max = N + M, off = max, v = new Int32Array(2 * max + 2), trace = [];
    let found = false;
    for (let d = 0; d <= max && !found; d++) {
      trace.push(v.slice());
      for (let k = -d; k <= d; k += 2) {
        let x = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? v[off + k + 1] : v[off + k - 1] + 1;
        let y = x - k;
        while (x < N && y < M && A[x] === B[y]) { x++; y++; }
        v[off + k] = x;
        if (x >= N && y >= M) { found = true; break; }
      }
      if (d > 20000) return [{ at: s, del: A, add: B }]; // pathological input: one big replacement
    }
    // backtrack into single-line operations, then group them
    const ops = []; let x = N, y = M;
    for (let d = trace.length - 1; d >= 0 && (x > 0 || y > 0); d--) {
      const vv = trace[d], k = x - y;
      const prevK = k === -d || (k !== d && vv[off + k - 1] < vv[off + k + 1]) ? k + 1 : k - 1;
      const px = vv[off + prevK], py = px - prevK;
      while (x > px && y > py) { x--; y--; }
      if (d > 0) { if (x === px) ops.push({ t: 'add', i: x, line: B[y - 1] }), y--; else ops.push({ t: 'del', i: x - 1, line: A[x - 1] }), x--; }
    }
    ops.reverse();
    const hunks = [];
    for (const o of ops) {
      const at = s + o.i, last = hunks[hunks.length - 1];
      const end = last ? last.at + last.del.length : -1;
      if (o.t === 'del') {
        if (last && end === at) last.del.push(o.line); else hunks.push({ at, del: [o.line], add: [] });
      } else {
        if (last && end === at) last.add.push(o.line); else hunks.push({ at, del: [], add: [o.line] });
      }
    }
    return hunks;
  }
  function applyHunks(a, hunks) {
    const out = []; let i = 0;
    for (const h of hunks) {
      if (h.at < i || h.at > a.length) throw fail('diff does not fit this version (hunk at line ' + (h.at + 1) + ')');
      while (i < h.at) out.push(a[i++]);
      for (const d of h.del) { if (a[i] !== d) throw fail('diff does not fit this version (line ' + (i + 1) + ' differs)'); i++; }
      for (const l of h.add) out.push(l);
    }
    while (i < a.length) out.push(a[i++]);
    return out;
  }
  function invertHunks(hunks) {
    let shift = 0;
    return hunks.map(h => { const r = { at: h.at + shift, del: h.add.slice(), add: h.del.slice() }; shift += h.add.length - h.del.length; return r; });
  }
  const diffText = (a, b) => diffLines(split(a), split(b));
  const applyText = (a, hunks) => applyHunks(split(a), hunks).join('\n');
  const stats = hunks => hunks.reduce((s, h) => ({ add: s.add + h.add.length, del: s.del + h.del.length }), { add: 0, del: 0 });

  /** Three-way merge: the changes base -> mine and base -> theirs, taken together. Changes that overlap or touch (share a
   *  boundary, or insert at the same place) form one region; a region changed by one side, or the same way by both, is
   *  merged; otherwise it is a conflict carrying the three versions of the region. */
  function merge3(base, mine, theirs) {
    const side = (b, x, who) => diffLines(b, x).map(h => ({ s: h.at, e: h.at + h.del.length, add: h.add, who }));
    const all = side(base, mine, 'm').concat(side(base, theirs, 't')).sort((p, q) => p.s - q.s || p.e - q.e);
    const chunks = [], push = ls => { if (!ls.length) return; const last = chunks[chunks.length - 1]; if (last && last.ok) last.ok.push(...ls); else chunks.push({ ok: ls.slice() }); };
    let pos = 0, conflicts = 0;
    for (let i = 0; i < all.length;) {
      const g = [all[i]]; let s = all[i].s, e = all[i].e; i++;
      while (i < all.length && all[i].s <= e) { g.push(all[i]); e = Math.max(e, all[i].e); i++; }
      push(base.slice(pos, s)); pos = e;
      const build = who => { const out = []; let p = s; for (const h of g.filter(x => x.who === who)) { out.push(...base.slice(p, h.s), ...h.add); p = h.e; } out.push(...base.slice(p, e)); return out; };
      const m = build('m'), t = build('t'), hasM = g.some(x => x.who === 'm'), hasT = g.some(x => x.who === 't');
      if (!hasT || (hasM && m.join('\n') === t.join('\n') && m.length === t.length)) push(m);
      else if (!hasM) push(t);
      else { chunks.push({ conflict: { base: base.slice(s, e), mine: m, theirs: t } }); conflicts++; }
    }
    push(base.slice(pos));
    return { chunks, conflicts, lines: conflicts ? null : [].concat(...chunks.map(c => c.ok)) };
  }
  const merge3Text = (base, mine, theirs) => merge3(split(base), split(mine), split(theirs));

  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/\r/g, '&#13;').replace(/\t/g, '&#9;');
  const attrs = o => Object.keys(o).filter(k => o[k] != null && o[k] !== '').map(k => ` ${k}="${esc(o[k])}"`).join('');
  /** diff = { entry, from, to, at, by, message, hunks } or { ..., replace: base64 } */
  function toSBML(d) {
    const head = attrs({ format: 'sbml', version: 1, kind: 'diff', entry: d.entry, from: d.from, to: d.to, at: d.at, by: d.by, message: d.message });
    const body = d.replace != null ? [`  <replace encoding="base64">${d.replace}</replace>`]
      : d.hunks.map(h => `  <hunk at="${h.at}">` + h.del.map(l => `<del>${esc(l)}</del>`).join('') + h.add.map(l => `<add>${esc(l)}</add>`).join('') + '</hunk>');
    return `<?xml version="1.0" encoding="UTF-8"?>\n<sbml${head}>\n${body.join('\n')}${body.length ? '\n' : ''}</sbml>\n`;
  }
  function fromSBML(text) {
    const r = X.parseXML(String(text));
    if (r.name !== 'sbml' || r.attrs.kind !== 'diff') throw fail('not an .sbml diff');
    const a = r.attrs, d = { entry: a.entry, from: +a.from, to: +a.to, at: a.at ? +a.at : null, by: a.by || null, message: a.message || '' };
    const rep = r.children.find(c => c.name === 'replace');
    if (rep) { d.replace = rep.text.replace(/\s+/g, ''); return d; }
    d.hunks = r.children.filter(c => c.name === 'hunk').map(h => {
      const at = Number(h.attrs.at);
      if (!Number.isInteger(at) || at < 0) throw fail('bad hunk position');
      return { at, del: h.children.filter(c => c.name === 'del').map(c => c.text), add: h.children.filter(c => c.name === 'add').map(c => c.text) };
    });
    for (let k = 1; k < d.hunks.length; k++) if (d.hunks[k].at < d.hunks[k - 1].at + d.hunks[k - 1].del.length) throw fail('overlapping hunks');
    return d;
  }

  return { diffLines, applyHunks, invertHunks, diffText, applyText, stats, merge3, merge3Text, toSBML, fromSBML };
});
