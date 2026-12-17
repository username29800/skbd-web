/* wspc-web editor: a multi-cursor text editor (bidirectional input, per-cursor overwrite, keyword autocomplete,
 * snippet overlay, index-based clipboards, in-place branched diffs, markup templates) and the entry windows that
 * open, view and commit every entry type. */
(function (root) {
  'use strict';
  const W = root.WSPC, { $, esc } = WM;
  const WORD = /[\p{L}\p{N}_$-]/u;
  const KEYWORDS = {
    md: ['# ', '## ', '### ', '- [ ] ', '```', '**', '> ', '| --- |', '![alt](url)', '[text](url)'],
    html: ['html', 'head', 'body', 'div', 'span', 'section', 'article', 'header', 'footer', 'main', 'nav', 'table', 'thead', 'tbody', 'tr', 'td', 'th', 'ul', 'ol', 'li', 'a', 'img', 'p', 'h1', 'h2', 'h3', 'strong', 'em', 'code', 'pre', 'script', 'style', 'class', 'href', 'src', 'alt', 'title', 'button', 'input', 'form', 'label', 'select', 'option', 'textarea'],
    xml: ['xml', 'version', 'encoding', 'sbml', 'format', 'kind', 'entry', 'ref', 'link', 'name', 'url'],
    code: ['function', 'return', 'const', 'let', 'var', 'if', 'else', 'for', 'while', 'switch', 'case', 'break', 'continue', 'class', 'new', 'this', 'import', 'export', 'default', 'async', 'await', 'try', 'catch', 'finally', 'throw', 'typeof', 'instanceof', 'null', 'undefined', 'true', 'false'],
  };
  const keywordsFor = ext => ext === 'md' ? KEYWORDS.md : ext === 'html' || ext === 'htm' ? KEYWORDS.html : ext === 'xml' || ext === 'svg' || ext === 'sbml' ? KEYWORDS.xml : ['txt', 'skbd'].includes(ext) ? [] : KEYWORDS.code;

  /* ---------- line wrapping (pure: measured by width(text) in px) ----------
   * wrapLine: where the visual rows of one line start (columns, [0] when it fits). A row ends after its last space
   * when it has one (a long word breaks anywhere); spaces that do not fit hang at the end of the row.
   * breakHtml: a highlighted line (flat spans of escaped text) with a newline before each of those columns. */
  function wrapLine(s, width, avail) {
    const starts = [0];
    if (!(avail > 0) || width(s) <= avail) return starts;
    let a = 0;
    while (a < s.length && width(s.slice(a)) > avail) {
      let lo = a + 1, hi = s.length; // the longest piece from a that fits (one character at least)
      while (lo < hi) { const m = (lo + hi + 1) >> 1; if (width(s.slice(a, m)) <= avail) lo = m; else hi = m - 1; }
      let e = lo;
      if (e < s.length && /\s/.test(s[e])) { while (e < s.length && /\s/.test(s[e])) e++; } // hanging spaces
      else { const sp = Math.max(s.lastIndexOf(' ', e - 1), s.lastIndexOf('\t', e - 1)); if (sp > a && sp + 1 < e && /\S/.test(s.slice(a, sp))) e = sp + 1; }
      if (e < s.length && /[\udc00-\udfff]/.test(s[e])) e += e > a + 1 ? -1 : 1; // not between the halves of a surrogate pair
      if (e >= s.length) break;
      starts.push(e); a = e;
    }
    return starts;
  }
  function breakHtml(html, cols) {
    if (!cols.length) return html;
    let out = '', n = 0, k = 0, i = 0;
    while (i < html.length) {
      if (html[i] === '<') { const j = html.indexOf('>', i); out += html.slice(i, j + 1); i = j + 1; continue; }
      if (k < cols.length && n === cols[k]) { out += '\n'; k++; continue; }
      let len = 1;
      if (html[i] === '&') { const j = html.indexOf(';', i); if (j > i && j - i < 10) len = j - i + 1; } // an entity is one character
      out += html.slice(i, i + len); i += len; n++;
    }
    return out;
  }
  W.wrapLine = wrapLine; W.breakHtml = breakHtml;

  /* ================= text editor component ================= */
  class TextEditor {
    constructor(host, text, opts) {
      this.o = opts || {}; this.readOnly = !!this.o.readOnly; this.wrap = !!this.o.wrap;
      this.lines = String(text || '').split('\n');
      this.cursors = [{ l: 0, c: 0, al: null, ac: null, dir: 1, ow: false }];
      this.undoStack = []; this.redoStack = []; this.branches = []; this.ghost = null; this.ac = null;
      const ed = this.el = $('div', 'ed mono');
      this.gut = $('div', 'gut'); this.sc = $('div', 'scroll'); this.ln = $('div', 'lines'); this.ov = $('div');
      this.ime = $('textarea', 'ime'); this.ime.spellcheck = false; this.ime.setAttribute('autocapitalize', 'off');
      this.sc.append(this.ln, this.ov, this.ime); ed.append(this.gut, this.sc); host.append(ed);
      this.measureCtx = document.createElement('canvas').getContext('2d');
      ed.classList.toggle('wrap', this.wrap);
      // wrapped rows follow the pane's width: lay out again when it changes (window resize, pane divider, side panel)
      if (typeof ResizeObserver === 'function') {
        let queued = false;
        this.ro = new ResizeObserver(() => { if (!this.wrap || queued) return; queued = true; requestAnimationFrame(() => { queued = false; if (this.wrap && this.sc.clientWidth !== this.laidW && this.el.isConnected) this.render(); }); });
        this.ro.observe(this.sc);
      }
      this.bind(); this.render();
    }
    /* ---------- text <-> positions ---------- */
    getText() { return this.lines.join('\n'); }
    setText(t, keepCursor) { this.lines = String(t).split('\n'); if (!keepCursor) this.cursors = [this.cur(0, 0)]; this.clamp(); this.render(); }
    cur(l, c) { return { l, c, al: null, ac: null, dir: 1, ow: false }; }
    get primary() { return this.cursors[this.cursors.length - 1]; }
    off(l, c) { let o = 0; for (let i = 0; i < l; i++) o += this.lines[i].length + 1; return o + c; }
    pos(o) { let l = 0; while (l < this.lines.length - 1 && o > this.lines[l].length) { o -= this.lines[l].length + 1; l++; } return { l, c: Math.min(o, this.lines[l].length) }; }
    clamp() { for (const k of this.cursors) { k.l = Math.max(0, Math.min(this.lines.length - 1, k.l)); k.c = Math.max(0, Math.min(this.lines[k.l].length, k.c)); } }
    sel(k) { // [start, end] offsets of a cursor's selection, or null
      if (k.al == null) return null;
      const a = this.off(k.al, k.ac), b = this.off(k.l, k.c);
      return a === b ? null : [Math.min(a, b), Math.max(a, b)];
    }
    selectedText() { const t = this.getText(); return this.cursors.map(k => { const s = this.sel(k); return s ? t.slice(s[0], s[1]) : ''; }).filter(Boolean).join('\n'); }
    font() { return getComputedStyle(this.ln).font; }
    /* ---------- visual rows: one per line, or several when line wrapping is on and a line is wider than the pane ---------- */
    setWrap(on) { this.wrap = !!on; this.el.classList.toggle('wrap', this.wrap); this.wkey = null; this.render(); }
    layout() {
      const n = this.lines.length, g = this.ghost && this.cursors.length === 1 ? this.primary.l : -1; // a snippet overlay's line stays one row
      let avail = 0;
      if (this.wrap) {
        avail = this.sc.clientWidth - 20; // the lines' padding and room for the caret
        const font = this.font(), key = avail + '|' + font;
        if (key !== this.wkey || !this.wcache || this.wcache.size > 20000) { this.wkey = key; this.wcache = new Map(); }
        this.measureCtx.font = font;
      }
      const width = t => this.measureCtx.measureText(t).width;
      this.segs = new Array(n); this.rowStart = new Array(n + 1);
      let r = 0;
      for (let i = 0; i < n; i++) {
        const s = this.lines[i];
        let st = [0];
        if (avail > 40 && i !== g && s.length) { st = this.wcache.get(s); if (!st) { st = wrapLine(s, width, avail); this.wcache.set(s, st); } }
        this.segs[i] = st; this.rowStart[i] = r; r += st.length;
      }
      this.rowStart[n] = r; this.laidOut = this.lines; this.laidW = this.sc.clientWidth;
    }
    /** the columns where line l's rows start */
    seg(l) { if (this.laidOut !== this.lines || !this.segs) this.layout(); return this.segs[l] || [0]; }
    /** which of line l's rows holds column c (a column at a row break begins the next row) */
    segAt(l, c) { const st = this.seg(l); let k = st.length - 1; while (k > 0 && st[k] > c) k--; return k; }
    rowOf(l, c) { this.seg(l); return this.rowStart[l] + this.segAt(l, c); }
    rows() { this.seg(0); return this.rowStart[this.lines.length]; }
    /** visual row r -> line l and its row k */
    rowLine(r) { this.seg(0); let lo = 0, hi = this.lines.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (this.rowStart[m] <= r) lo = m; else hi = m - 1; } return { l: lo, k: Math.max(0, Math.min(r - this.rowStart[lo], this.segs[lo].length - 1)) }; }
    yOf(l, c) { return 4 + this.rowOf(l, c) * 20; }
    xOf(l, c) { const a = this.seg(l)[this.segAt(l, c)]; this.measureCtx.font = this.font(); return 8 + this.measureCtx.measureText(this.lines[l].slice(a, c)).width; }
    /** the column of line l nearest to x on its row k */
    colAt(l, x, k) {
      const s = this.lines[l], st = this.seg(l); k = Math.max(0, Math.min(st.length - 1, k || 0));
      const a = st[k], b = k + 1 < st.length ? st[k + 1] - 1 : s.length; // a wrapped row's last place is before its break
      this.measureCtx.font = this.font();
      let best = a, bd = Infinity;
      for (let c = a; c <= b; c++) { const d = Math.abs(8 + this.measureCtx.measureText(s.slice(a, c)).width - x); if (d < bd) { bd = d; best = c; } else if (d > bd + 40) break; }
      return best;
    }
    /** a point in the lines box -> { l, c } */
    hit(y, x) { const p = this.rowLine(Math.max(0, Math.min(this.rows() - 1, Math.floor((y - 4) / 20)))); return { l: p.l, c: this.colAt(p.l, x, p.k) }; }
    /* ---------- edits (all cursors at once, as offset edits applied in order) ---------- */
    snapshot() { return { text: this.getText(), cursors: this.cursors.map(k => Object.assign({}, k)), branches: JSON.stringify(this.branches) }; }
    pushUndo() { this.undoStack.push(this.snapshot()); if (this.undoStack.length > 300) this.undoStack.shift(); this.redoStack = []; }
    restore(s) { this.lines = s.text.split('\n'); this.cursors = s.cursors; this.branches = JSON.parse(s.branches); this.clamp(); this.changed(); }
    undo() { if (!this.undoStack.length) return; this.redoStack.push(this.snapshot()); this.restore(this.undoStack.pop()); }
    redo() { if (!this.redoStack.length) return; this.undoStack.push(this.snapshot()); this.restore(this.redoStack.pop()); }
    /** ops(k, text) -> { from, to, ins, caret } in offsets of the current text, one per cursor (or null) */
    apply(opFor, group) {
      if (this.readOnly) return;
      if (group !== 'type' || this.lastGroup !== 'type') this.pushUndo();
      this.lastGroup = group;
      let text = this.getText(), shift = 0;
      const order = this.cursors.map((k, i) => ({ k, i, o: this.off(k.l, k.c), s: this.sel(k) })).sort((a, b) => (a.s ? a.s[0] : a.o) - (b.s ? b.s[0] : b.o));
      const res = [];
      for (const it of order) {
        const op = opFor(it.k, it.s, it.o, text, shift);
        if (!op) { res.push({ i: it.i, o: it.o + shift }); continue; }
        const from = op.from + shift, to = op.to + shift;
        const lineAt = text.slice(0, from).split('\n').length - 1;
        const removed = text.slice(from, to), dl = (op.ins.match(/\n/g) || []).length - (removed.match(/\n/g) || []).length;
        text = text.slice(0, from) + op.ins + text.slice(to);
        for (const b of this.branches) { if (b.start > lineAt) { b.start += dl; b.end += dl; } else if (lineAt <= b.end) b.end = Math.max(b.start, b.end + dl); }
        res.push({ i: it.i, o: from + op.caret });
        shift += op.ins.length - (to - from);
      }
      this.lines = text.split('\n');
      for (const r of res) { const k = this.cursors[r.i], p = this.pos(r.o); k.l = p.l; k.c = p.c; k.al = k.ac = null; }
      this.dedupe(); this.changed();
    }
    dedupe() { const seen = new Set(); this.cursors = this.cursors.filter(k => { const key = k.l + ':' + k.c; if (seen.has(key)) return false; seen.add(key); return true; }); if (!this.cursors.length) this.cursors = [this.cur(0, 0)]; }
    /** typing: forward cursors advance, reverse cursors stay at the start of what they typed; overwrite replaces as many characters */
    type(str) {
      if (this.ghost && this.cursors.length === 1 && this.ghostType(str)) return;
      this.apply((k, s, o, text) => {
        if (s) return { from: s[0], to: s[1], ins: str, caret: k.dir > 0 ? str.length : 0 };
        if (k.ow && str !== '\n') {
          if (k.dir > 0) { const lineEnd = text.indexOf('\n', o) < 0 ? text.length : text.indexOf('\n', o); return { from: o, to: Math.min(lineEnd, o + str.length), ins: str, caret: str.length }; }
          const lineStart = text.lastIndexOf('\n', o - 1) + 1; const from = Math.max(lineStart, o - str.length);
          return { from, to: o, ins: str, caret: 0 };
        }
        return { from: o, to: o, ins: str, caret: k.dir > 0 ? str.length : 0 };
      }, str.length === 1 && str !== '\n' ? 'type' : 'edit');
      this.autocomplete();
    }
    newline() {
      const p = this.primary, indent = (this.lines[p.l].match(/^\s*/) || [''])[0];
      if (this.ghost && this.ghost.text[0] === '\n') { this.ghostType('\n'); return; }
      this.type('\n' + indent);
    }
    /** delete: backward for forward cursors, forward for reverse cursors (the direction they came from) */
    del(forward) {
      this.apply((k, s, o, text) => {
        if (s) return { from: s[0], to: s[1], ins: '', caret: 0 };
        const fwd = k.dir > 0 ? forward : !forward;
        if (fwd) return o < text.length ? { from: o, to: o + 1, ins: '', caret: 0 } : null;
        return o > 0 ? { from: o - 1, to: o, ins: '', caret: 0 } : null;
      }, 'edit');
    }
    /* ---------- cursor movement ---------- */
    move(dl, dc, shift, word) {
      this.ghost = null; // moving away ends a snippet overlay
      for (const k of this.cursors) {
        if (shift && k.al == null) { k.al = k.l; k.ac = k.c; }
        if (!shift) { const s = this.sel(k); if (s && (dl || dc)) { const p = this.pos(dc < 0 || dl < 0 ? s[0] : s[1]); k.l = p.l; k.c = p.c; k.al = k.ac = null; continue; } k.al = k.ac = null; }
        if (dl) { const x = this.xOf(k.l, k.c), q = this.rowLine(Math.max(0, Math.min(this.rows() - 1, this.rowOf(k.l, k.c) + dl))); k.l = q.l; k.c = this.colAt(q.l, x, q.k); } // by visual rows
        if (dc) {
          let o = this.off(k.l, k.c); const t = this.getText();
          if (word) { if (dc < 0) { o--; while (o > 0 && !WORD.test(t[o])) o--; while (o > 0 && WORD.test(t[o - 1])) o--; } else { while (o < t.length && !WORD.test(t[o])) o++; while (o < t.length && WORD.test(t[o])) o++; } }
          else o += dc;
          const p = this.pos(Math.max(0, Math.min(t.length, o))); k.l = p.l; k.c = p.c;
        }
      }
      this.lastGroup = null; this.closeAc(); this.dedupe(); this.render();
    }
    home(end, shift) { this.ghost = null; for (const k of this.cursors) { if (shift && k.al == null) { k.al = k.l; k.ac = k.c; } if (!shift) k.al = k.ac = null; const ind = this.lines[k.l].match(/^\s*/)[0].length; k.c = end ? this.lines[k.l].length : (k.c === ind ? 0 : ind); } this.render(); }
    addCursorVertical(d) { const p = this.primary, r = this.rowOf(p.l, p.c) + d; if (r < 0 || r >= this.rows()) return; const q = this.rowLine(r), n = this.cur(q.l, this.colAt(q.l, this.xOf(p.l, p.c), q.k)); n.dir = p.dir; n.ow = p.ow; this.cursors.push(n); this.dedupe(); this.render(); }
    addNextOccurrence() {
      const p = this.primary, t = this.getText(); let s = this.sel(p);
      if (!s) { let a = this.off(p.l, p.c), b = a; while (a > 0 && WORD.test(t[a - 1])) a--; while (b < t.length && WORD.test(t[b])) b++; if (a === b) return; const A = this.pos(a), B = this.pos(b); p.al = A.l; p.ac = A.c; p.l = B.l; p.c = B.c; this.render(); return; }
      const word = t.slice(s[0], s[1]); let i = t.indexOf(word, s[1]); if (i < 0) i = t.indexOf(word);
      if (i < 0 || this.cursors.some(k => { const q = this.sel(k); return q && q[0] === i; })) return;
      const A = this.pos(i), B = this.pos(i + word.length); const n = this.cur(B.l, B.c); n.al = A.l; n.ac = A.c; this.cursors.push(n); this.render();
    }
    /* ---------- autocomplete (keywords of the language, words of the document, snippet names) ---------- */
    wordBefore() { const p = this.primary, s = this.lines[p.l].slice(0, p.c); const m = s.match(/[\p{L}\p{N}_$-]+$/u); return m ? m[0] : ''; }
    autocomplete() {
      if (this.cursors.length > 1 || this.ghost) return this.closeAc();
      const w = this.wordBefore();
      if (w.length < 2) return this.closeAc();
      const words = new Map();
      for (const k of (this.o.lang ? this.o.lang.words : keywordsFor(this.o.ext))) words.set(k, 'keyword'); // the rule file's keywords
      for (const m of this.getText().matchAll(/[\p{L}_$][\p{L}\p{N}_$-]{2,}/gu)) if (!words.has(m[0])) words.set(m[0], 'symbol');
      for (const s of (this.o.snippets ? this.o.snippets() : [])) words.set(s.name, 'snippet');
      const lw = w.toLowerCase();
      const list = [...words].filter(([k]) => k !== w && k.toLowerCase().startsWith(lw)).sort((a, b) => (a[1] === 'snippet') - (b[1] === 'snippet') || a[0].length - b[0].length).slice(0, 12);
      if (!list.length) return this.closeAc();
      this.ac = { word: w, list, i: 0 }; this.renderAc();
    }
    renderAc() {
      if (!this.acEl) { this.acEl = $('div', 'ac'); this.sc.append(this.acEl); }
      const a = this.ac, p = this.primary;
      this.acEl.innerHTML = a.list.map(([k, kind], i) => `<div class="${i === a.i ? 'on' : ''}" data-i="${i}">${esc(k)}<small>${kind}</small></div>`).join('');
      this.acEl.style.left = this.xOf(p.l, p.c) + 'px'; this.acEl.style.top = (this.yOf(p.l, p.c) + 20) + 'px';
      this.acEl.onmousedown = e => { const d = e.target.closest('[data-i]'); if (d) { e.preventDefault(); this.ac.i = +d.dataset.i; this.acceptAc(); } };
    }
    closeAc() { this.ac = null; if (this.acEl) { this.acEl.remove(); this.acEl = null; } }
    acceptAc() {
      const [k, kind] = this.ac.list[this.ac.i], w = this.ac.word; this.closeAc();
      if (kind === 'snippet') { this.apply((cur, s, o) => ({ from: o - w.length, to: o, ins: '', caret: 0 }), 'edit'); const sn = this.o.snippets().find(s => s.name === k); if (sn) this.startGhost(sn.text); return; }
      this.type(k.slice(w.length)); this.closeAc();
    }
    /* ---------- snippet overlay: only the part not yet typed over is shown; Tab completes, Ctrl+O toggles overwrite ---------- */
    startGhost(text) {
      text = String(text).replace(/\$\{\d+:([^}]*)\}/g, '$1').replace(/\$\d+/g, '');
      this.cursors = [this.primary]; this.ghost = { text, ow: true }; this.render(); this.focus();
      W.toast(_t('snippet overlay: 그대로 입력하면 겹쳐 써지고, Tab = 나머지 완성, Ctrl+O = 덮어쓰기 토글, Esc = 닫기'));
    }
    ghostType(ch) {
      const g = this.ghost;
      if (ch.length !== 1) return false;
      if (g.text[0] === ch || g.ow) {
        g.text = g.text.slice(1);
        this.apply((k, s, o) => ({ from: o, to: o, ins: ch, caret: 1 }), 'type');
      } else this.apply((k, s, o) => ({ from: o, to: o, ins: ch, caret: 1 }), 'type');
      if (!g.text.length) this.ghost = null;
      this.render(); return true;
    }
    ghostAccept() { const rest = this.ghost.text; this.ghost = null; this.apply((k, s, o) => ({ from: o, to: o, ins: rest, caret: rest.length }), 'edit'); }
    /* ---------- in-place branched diffs (session only) ---------- */
    branch() {
      const p = this.primary, s = this.sel(p);
      let a = p.l, b = p.l; if (s) { a = this.pos(s[0]).l; b = this.pos(s[1]).l; }
      if (this.branches.some(x => !(b < x.start || a > x.end))) return W.toast(_t('겹치는 분기 영역이 이미 있습니다'));
      const lines = this.lines.slice(a, b + 1);
      this.branches.push({ id: 'b' + Math.random().toString(36).slice(2, 6), start: a, end: b, variants: [lines.slice(), lines.slice()], names: ['original', 'variant 1'], active: 1 });
      this.changed(); W.toast(_t('lines {0}-{1}: 분기 생성 (original / variant 1). 사이드 패널에서 전환', a + 1, b + 1));
    }
    storeActive(b) { b.variants[b.active] = this.lines.slice(b.start, b.end + 1); }
    switchVariant(b, k) {
      this.pushUndo(); this.storeActive(b);
      const v = b.variants[k]; this.lines.splice(b.start, b.end - b.start + 1, ...v);
      const dl = v.length - (b.end - b.start + 1);
      for (const o of this.branches) if (o !== b && o.start > b.end) { o.start += dl; o.end += dl; }
      b.end = b.start + v.length - 1; b.active = k; this.clamp(); this.changed();
    }
    addVariant(b) { this.storeActive(b); b.variants.push(b.variants[b.active].slice()); b.names.push('variant ' + (b.variants.length - 1)); this.switchVariant(b, b.variants.length - 1); }
    dropBranch(b) { this.branches = this.branches.filter(x => x !== b); this.changed(); }
    /* ---------- rendering ---------- */
    setLang(lang) { this.o.lang = lang; this.render(); }
    changed() { this.render(); if (this.o.onChange) this.o.onChange(); }
    render() {
      const g = this.ghost && this.cursors.length === 1 ? this.primary : null, gl = g ? this.ghost.text.split('\n') : null;
      this.layout();
      let html = '', st = null;
      const lang = this.o.lang, HL = W.Syntax && W.Syntax.highlight, curL = this.primary.l, segs = this.segs;
      for (let i = 0; i < this.lines.length; i++) {
        const s = this.lines[i];
        let hl = null;
        if (lang && HL) { hl = HL(lang, s, st); st = hl.state; } // syntax highlighting: the open multi-line span carries on
        if (g && g.l === i) {
          html += `<div class="ln">${esc(s.slice(0, g.c))}<span class="ghost">${esc(gl[0])}</span>${gl.length > 1 ? '' : esc(s.slice(g.c))}</div>`;
          for (let j = 1; j < gl.length; j++) html += `<div class="ghostline">${esc(gl[j])}${j === gl.length - 1 ? '<span style="font-style:normal;color:#111">' + esc(s.slice(g.c)) + '</span>' : ''}</div>`;
        } else html += `<div class="ln${i === curL ? ' cur' : ''}">${breakHtml(hl ? hl.html : esc(s), segs[i].slice(1)) || ' '}</div>`; // wrapped: a newline starts each further row
      }
      this.ln.innerHTML = html;
      const extra = gl ? gl.length - 1 : 0;
      this.gut.innerHTML = segs.map((x, i) => `<div${x.length > 1 ? ` style="height:${x.length * 20}px"` : ''}>${i + 1}</div>`).join('') + '<div></div>'.repeat(extra);
      // overlays: branch bands, selections, carets
      const top = l => 4 + this.rowStart[l] * 20, w = (l, a, b) => this.measureCtx.measureText(this.lines[l].slice(a, b)).width;
      let ov = '';
      for (const b of this.branches) { ov += `<div class="brband${b.merge ? ' merge' : ''}" style="top:${top(b.start)}px;height:${(this.rowStart[Math.min(b.end + 1, this.lines.length)] - this.rowStart[b.start]) * 20}px" title="${esc(b.names[b.active])}"></div>`; }
      this.measureCtx.font = this.font();
      for (const k of this.cursors) {
        const s = this.sel(k);
        if (s) {
          const A = this.pos(s[0]), B = this.pos(s[1]);
          for (let l = A.l; l <= B.l; l++) {
            const from = l === A.l ? A.c : 0, to = l === B.l ? B.c : this.lines[l].length, rs = segs[l];
            for (let j = 0; j < rs.length; j++) { // one band per visual row the selection touches
              const a = rs[j], last = j === rs.length - 1, e = last ? this.lines[l].length : rs[j + 1];
              if (to < a || (!last && from >= e) || (j > 0 && to === a && l === B.l)) continue;
              const lo = Math.max(from, a), hi = Math.min(to, e);
              const x1 = 8 + w(l, a, lo), x2 = 8 + w(l, a, hi) + (last && l !== B.l ? 6 : 0);
              ov += `<div class="selr" style="left:${x1}px;top:${4 + (this.rowStart[l] + j) * 20}px;width:${Math.max(2, x2 - x1)}px"></div>`;
            }
          }
        }
        ov += `<div class="caret${k.dir < 0 ? ' rev' : ''}${k.ow ? ' ow' : ''}${k !== this.primary ? ' sec' : ''}" style="left:${this.xOf(k.l, k.c)}px;top:${this.yOf(k.l, k.c) + 1}px"></div>`;
      }
      this.ov.innerHTML = ov;
      const p = this.primary, py = this.yOf(p.l, p.c);
      this.ime.style.left = this.xOf(p.l, p.c) + 'px'; this.ime.style.top = py + 'px';
      // keep the primary caret in view
      const sc = this.sc;
      if (py < sc.scrollTop) sc.scrollTop = py - 4; else if (py + 24 > sc.scrollTop + sc.clientHeight) sc.scrollTop = py + 24 - sc.clientHeight;
      this.gut.style.transform = `translateY(${-sc.scrollTop}px)`;
      if (this.o.onCursor) this.o.onCursor();
    }
    focus() { this.ime.focus({ preventScroll: true }); W.activeEditor = this; }
    /* ---------- input ---------- */
    bind() {
      const ime = this.ime, ed = this.el;
      this.sc.addEventListener('scroll', () => { this.gut.style.transform = `translateY(${-this.sc.scrollTop}px)`; });
      this.sc.addEventListener('mousedown', e => {
        if (e.target.closest('.ac')) return;
        e.preventDefault();
        const r = this.ln.getBoundingClientRect();
        const { l, c } = this.hit(e.clientY - r.top, e.clientX - r.left);
        this.ghost = null;
        if (e.altKey) { const n = this.cur(l, c); n.dir = this.primary.dir; this.cursors.push(n); }
        else if (e.shiftKey) { const p = this.primary; if (p.al == null) { p.al = p.l; p.ac = p.c; } p.l = l; p.c = c; }
        else { this.cursors = [this.cur(l, c)]; this.cursors[0].dir = 1; const k = this.cursors[0]; k.al = l; k.ac = c; }
        this.closeAc(); this.lastGroup = null; this.render(); this.focus();
        const mv = ev => { const q = this.hit(ev.clientY - r.top, ev.clientX - r.left), p = this.primary; p.l = q.l; p.c = q.c; this.render(); };
        const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); };
        addEventListener('mousemove', mv); addEventListener('mouseup', up);
      });
      ime.addEventListener('focus', () => { W.activeEditor = this; });
      ime.addEventListener('compositionstart', () => { ime.classList.add('composing'); this.composing = true; });
      ime.addEventListener('compositionend', () => { ime.classList.remove('composing'); this.composing = false; const v = ime.value; ime.value = ''; if (v) { for (const ch of v) this.type(ch); } });
      ime.addEventListener('input', () => { if (this.composing) return; const v = ime.value; ime.value = ''; if (!v) return; if (v.length === 1) this.type(v); else this.type(v); });
      ime.addEventListener('copy', e => { e.preventDefault(); e.clipboardData.setData('text/plain', this.selectedText()); });
      ime.addEventListener('cut', e => { e.preventDefault(); e.clipboardData.setData('text/plain', this.selectedText()); this.del(false); });
      ime.addEventListener('paste', e => {
        e.preventDefault(); const t = e.clipboardData.getData('text/plain'); if (!t) return;
        const parts = t.split('\n');
        if (this.cursors.length > 1 && parts.length === this.cursors.length) { const order = this.cursors.map((k, i) => ({ i, o: this.off(k.l, k.c) })).sort((a, b) => a.o - b.o); const map = new Map(order.map((x, j) => [x.i, parts[j]])); let n = 0; this.apply((k, s, o) => { const ins = map.get(this.cursors.indexOf(k)); n++; return s ? { from: s[0], to: s[1], ins, caret: ins.length } : { from: o, to: o, ins, caret: ins.length }; }, 'edit'); }
        else this.apply((k, s, o) => s ? { from: s[0], to: s[1], ins: t, caret: t.length } : { from: o, to: o, ins: t, caret: t.length }, 'edit');
      });
      ime.addEventListener('keydown', e => this.key(e));
      ed.addEventListener('mousedown', () => this.focus());
    }
    key(e) {
      if (this.composing || e.isComposing || e.keyCode === 229) return;
      const k = e.key, ctrl = e.ctrlKey || e.metaKey, shift = e.shiftKey, alt = e.altKey, stop = () => { e.preventDefault(); e.stopPropagation(); };
      if (this.ac) {
        if (k === 'ArrowDown') { stop(); this.ac.i = (this.ac.i + 1) % this.ac.list.length; return this.renderAc(); }
        if (k === 'ArrowUp') { stop(); this.ac.i = (this.ac.i + this.ac.list.length - 1) % this.ac.list.length; return this.renderAc(); }
        if (k === 'Tab' || k === 'Enter') { stop(); return this.acceptAc(); }
        if (k === 'Escape') { stop(); return this.closeAc(); }
      }
      if (this.ghost) {
        if (k === 'Tab') { stop(); return this.ghostAccept(); }
        if (k === 'Escape') { stop(); this.ghost = null; return this.render(); }
        if (ctrl && k.toLowerCase() === 'o') { stop(); this.ghost.ow = !this.ghost.ow; W.toast((_t('snippet overlay') + ': ') + (this.ghost.ow ? _t('덮어쓰기') : _t('끼워 넣기'))); return this.render(); }
      }
      // index-based clipboards: Ctrl+Shift+C store, Ctrl+Shift+1..0 paste
      if (ctrl && shift && k.toLowerCase() === 'c') { stop(); return W.clipPush(this.selectedText()); }
      if (ctrl && shift && /^Digit\d$/.test(e.code)) { stop(); const n = +e.code.slice(5), t = W.clip[(n + 9) % 10]; if (t == null) return W.toast(_t('clipboard {0} is empty', n)); return this.apply((c, s, o) => s ? { from: s[0], to: s[1], ins: t, caret: t.length } : { from: o, to: o, ins: t, caret: t.length }, 'edit'); }
      if (ctrl && shift && k.toLowerCase() === 'm') { stop(); return W.apps.templates({ editor: this }); }
      if (ctrl && k.toLowerCase() === 'b') { stop(); return this.branch(); }
      if (ctrl && alt && (k === 'ArrowUp' || k === 'ArrowDown')) { stop(); return this.addCursorVertical(k === 'ArrowUp' ? -1 : 1); }
      if (alt && k.toLowerCase() === 'r') { stop(); const t = ctrl ? this.cursors : [this.primary]; const d = -this.primary.dir; for (const c of t) c.dir = d; W.toast((ctrl ? _t('모든 커서') : _t('현재 커서')) + ': ' + (d > 0 ? _t('순방향') : _t('역방향')) + (' ' + _t('입력'))); return this.render(); }
      if (k === 'Insert') { stop(); const t = alt ? [this.primary] : this.cursors; const v = !this.primary.ow; for (const c of t) c.ow = v; W.toast((alt ? _t('현재 커서') : _t('모든 커서')) + ': ' + (v ? _t('덮어쓰기') : _t('삽입'))); return this.render(); }
      if (alt && !ctrl && !shift && e.code === 'KeyZ') { stop(); if (this.o.onWrap) this.o.onWrap(); else this.setWrap(!this.wrap); return; } // line wrapping
      if (ctrl && k.toLowerCase() === 'd') { stop(); return this.addNextOccurrence(); }
      if (ctrl && k.toLowerCase() === 'a') { stop(); const L = this.lines.length - 1; this.cursors = [Object.assign(this.cur(L, this.lines[L].length), { al: 0, ac: 0 })]; return this.render(); }
      if (ctrl && k.toLowerCase() === 'z') { stop(); return shift ? this.redo() : this.undo(); }
      if (ctrl && k.toLowerCase() === 'y') { stop(); return this.redo(); }
      if (ctrl && k.toLowerCase() === 's') { stop(); if (this.o.onSave) this.o.onSave(); return; }
      if (k === 'Escape') { stop(); this.cursors = [this.primary]; this.primary.al = this.primary.ac = null; return this.render(); }
      if (k === 'ArrowLeft' || k === 'ArrowRight') { stop(); return this.move(0, k === 'ArrowLeft' ? -1 : 1, shift, ctrl); }
      if (k === 'ArrowUp' || k === 'ArrowDown') { stop(); return this.move(k === 'ArrowUp' ? -1 : 1, 0, shift); }
      if (k === 'PageUp' || k === 'PageDown') { stop(); return this.move((k === 'PageUp' ? -1 : 1) * Math.max(1, Math.floor(this.sc.clientHeight / 20) - 1), 0, shift); }
      if (k === 'Home' || k === 'End') { stop(); return this.home(k === 'End', shift); }
      if (this.readOnly) return;
      if (k === 'Backspace') { stop(); return this.del(false); }
      if (k === 'Delete') { stop(); return this.del(true); }
      if (k === 'Enter') { stop(); return this.newline(); }
      if (k === 'Tab') { stop(); return this.type('  '); }
    }
  }
  W.TextEditor = TextEditor;

  /* ================= small markdown renderer (preview) =================
   * Blocks: ``` fenced code, # headings, --- / *** / ___ rules, > quotes (grouped, nested), | tables | (header row +
   * |---|:-:| alignment row), - / * / + and 1. lists (- [ ] / - [x] tasks), paragraphs (lines joined).
   * Inline: `code` (kept as it is), **bold** / __bold__, *italic*, ~~strike~~, [text](http… link). */
  function mdInline(s) {
    return String(s).split(/(`+[^`]*?`+)/).map((part, k) => {
      if (k % 2) return '<code>' + esc(part.replace(/^`+|`+$/g, '')) + '</code>'; // code spans: no formatting inside
      return esc(part).replace(/\*\*([^*]+?)\*\*/g, '<b>$1</b>').replace(/__([^_]+?)__/g, '<b>$1</b>')
        .replace(/~~([^~]+?)~~/g, '<s>$1</s>').replace(/(^|[^*])\*([^*\s][^*]*?)\*/g, '$1<i>$2</i>')
        .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
    }).join('');
  }
  const MD_RULE = /^ {0,3}([-*_])(\s*\1){2,}\s*$/, MD_ROW = /^\s*\|.*\|\s*$/, MD_SEP = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
  const mdCells = line => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(c => c.trim().replace(/\\\|/g, '|'));
  function markdown(src) {
    const lines = String(src == null ? '' : src).replace(/\r\n?/g, '\n').split('\n'), out = [];
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (/^\s*```/.test(line)) { // fenced code
        const lang = line.trim().slice(3).trim(), body = [];
        for (i++; i < lines.length && !/^\s*```\s*$/.test(lines[i]); i++) body.push(lines[i]);
        i++;
        out.push(`<pre class="md-code"${lang ? ` data-lang="${esc(lang)}"` : ''}><code>${esc(body.join('\n'))}</code></pre>`);
        continue;
      }
      if (!line.trim()) { i++; continue; }
      const h = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
      if (h) { out.push(`<h${h[1].length}>${mdInline(h[2])}</h${h[1].length}>`); i++; continue; }
      if (MD_RULE.test(line)) { out.push('<hr>'); i++; continue; }
      if (/^\s*>/.test(line)) { // a quote: the following > lines, rendered as markdown again
        const body = [];
        for (; i < lines.length && /^\s*>/.test(lines[i]); i++) body.push(lines[i].replace(/^\s*>\s?/, ''));
        out.push('<blockquote>' + markdown(body.join('\n')) + '</blockquote>');
        continue;
      }
      if (MD_ROW.test(line) && i + 1 < lines.length && MD_SEP.test(lines[i + 1])) { // a table
        const head = mdCells(line), align = mdCells(lines[i + 1]).map(c => /^:-+:$/.test(c) ? 'center' : /-:$/.test(c) ? 'right' : /^:-/.test(c) ? 'left' : '');
        const td = (tag, c, k) => `<${tag}${align[k] ? ` style="text-align:${align[k]}"` : ''}>${mdInline(c)}</${tag}>`;
        const rows = [];
        for (i += 2; i < lines.length && MD_ROW.test(lines[i]); i++) { const c = mdCells(lines[i]); rows.push('<tr>' + head.map((x, k) => td('td', c[k] || '', k)).join('') + '</tr>'); }
        out.push(`<table class="md-table"><thead><tr>${head.map((c, k) => td('th', c, k)).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>`);
        continue;
      }
      const item = /^\s*([-*+]|\d{1,9}[.)])\s+(.*)$/;
      if (item.test(line)) { // a list: bullets or numbers (the first item decides), tasks with [ ] / [x]
        const ordered = /^\s*\d/.test(line), start = ordered ? parseInt(line, 10) : 1, lis = [];
        for (; i < lines.length; i++) {
          const m = item.exec(lines[i]);
          if (m && /^\d/.test(m[1]) === ordered) { lis.push(m[2]); continue; }
          if (m) break; // the other kind of list starts
          if (lines[i].trim() && /^\s{2,}/.test(lines[i]) && lis.length) { lis[lis.length - 1] += ' ' + lines[i].trim(); continue; } // continued item
          break;
        }
        const li = t => { const task = /^\[([ xX])\]\s+(.*)$/.exec(t); return task ? `<li class="task"><input type="checkbox" disabled${task[1] !== ' ' ? ' checked' : ''}> ${mdInline(task[2])}</li>` : `<li>${mdInline(t)}</li>`; };
        out.push(ordered ? `<ol${start !== 1 ? ` start="${start}"` : ''}>${lis.map(li).join('')}</ol>` : `<ul>${lis.map(li).join('')}</ul>`);
        continue;
      }
      const para = [];
      for (; i < lines.length && lines[i].trim() && !/^\s*(```|>|#{1,6}\s)/.test(lines[i]) && !MD_RULE.test(lines[i]) && !item.test(lines[i]) && !(MD_ROW.test(lines[i]) && MD_SEP.test(lines[i + 1] || '')); i++) para.push(mdInline(lines[i].trim()));
      if (!para.length) { para.push(mdInline(line.trim())); i++; } // always move on
      out.push('<p>' + para.join('<br>') + '</p>');
    }
    return out.join('\n');
  }
  W.markdown = markdown;

  /* ================= canvas entry preview (state .sbml -> picture) ================= */
  W.drawCanvasDoc = (cv, body) => drawCanvasDoc(cv, body); // also used by the universal viewer (sliss.js)
  async function drawCanvasDoc(cv, body) {
    const d = SBExchange.decode(body), c = d.canvas, g = cv.getContext('2d');
    const s = Math.min(1, 900 / c.base.size.w);
    cv.width = Math.round(c.base.size.w * s); cv.height = Math.round(c.base.size.h * s);
    g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); g.scale(s, s);
    for (const id of c.base.order) {
      const sg = c.base.segs[id], b64 = d.sources[sg.src]; if (!b64) continue;
      const r = await SBUI.decodeBlob(SBCore.b64decode(b64));
      g.drawImage(SBUI.canvasFromRaster(r), sg.x, sg.y);
    }
    return d;
  }

  /* ================= editor window: split panes holding documents, the workspace explorer and tools =================
   * A pane holds one of: a document (an entry, or an unsaved scratch text), the workspace explorer, or a tool
   * (calculator, word cloud, diagram, conversion, templates, clipboards, snippets, document preview).
   * Panes split right or down and are resized by dragging the divider. The toolbar acts on the active pane's
   * document (or the last document used). Preferences (theme, dark mode, side panel) live in the instance store.
   */
  const TEXTUAL = ['text', 'markdown', 'xml', 'data'];
  const FORKABLE = TEXTUAL.concat(['canvas', 'pdf', 'image']);
  const EMBEDS = { explorer: ('🗂 ' + _t('workspace explorer')), calc: ('∑ ' + _t('calculator & graph')), cloud: ('☁ ' + _t('word cloud')), diagram: ('⬡ ' + _t('diagram & knowledge graph')), convert: ('⇄ ' + _t('data conversion')), templates: ('⟨⟩ ' + _t('markup templates')), clipboard: ('📋 ' + _t('clipboards')), snippets: ('✂ ' + _t('snippets')), pad: ('🖊 ' + _t('sboard pad')), browser: ('🌐 ' + _t('web browser')), chat: ('💬 ' + _t('workspace chat')), preview: ('👁 ' + _t('document preview')) };
  async function ensureSyntax() { if (W.Syntax.ws !== W.ws) { await W.Syntax.load(); W.Syntax.ws = W.ws; } }

  W.apps.editor = async function (opts) {
    opts = opts || {};
    await ensureSyntax();
    /* opts.bound = { name, ext, text, save(text) -> Promise, theme?, icon? }: one text entry bound to something else
       (ccws-web: a textpad object holds exactly one) — no workspace entries, no new / open / fork / split, Ctrl+S saves
       it through save(); the colour theme is fixed to bound.theme (light / dark still switch). opts.store: where the
       editor preferences live (default: the instance data) */
    const S = opts.store || W, bound = opts.bound || null;
    const prefs = Object.assign({ theme: 'paper', dark: false, side: false, wrap: false }, await S.load('editor', {}));
    if (bound) prefs.theme = bound.theme || 'ccws';
    const savePrefs = () => S.save('editor', prefs);
    const win = WM.open({ title: _t('text editor'), icon: bound ? bound.icon || '📜' : '✎', width: 980, height: 600 });
    const root = $('div', 'vfill edwin'); win.body.append(root);
    const tb = $('div', 'toolbar ribbon'), area = $('div', 'grow edarea'), status = $('div', 'statusbar');
    root.append(tb, area, status);
    let layout = null, active = null, lastDoc = null;
    const docs = () => leaves(layout).filter(l => l.content && l.content.kind === 'doc').map(l => l.content);

    /* ---------- theme ---------- */
    function applyTheme() {
      const v = W.Syntax.themeVars(prefs.theme, prefs.dark);
      for (const k in v) root.style.setProperty(k, v[k]);
      root.classList.toggle('dark', !!prefs.dark);
    }
    applyTheme();
    /** custom sboard presets live on the server: load them before showing or applying an sboard theme */
    async function loadSboardThemes() {
      if (!window.SBUI) return;
      try { const r = await fetch('/api/themes'); if (r.ok) SBUI.setCustomThemes((await r.json()).presets); } catch (e) { /* offline: built-in presets only */ }
    }
    if (String(prefs.theme).startsWith(W.Syntax.SB_PREFIX + 'my-')) loadSboardThemes().then(() => { applyTheme(); updateUI(); });

    /* ---------- layout tree ---------- */
    function newLeaf() {
      const l = { kind: 'leaf', el: $('div', 'edpane'), head: $('div', 'edpane-head'), body: $('div', 'edpane-body'), content: null };
      l.el.append(l.head, l.body);
      l.el.addEventListener('pointerdown', () => activate(l), true);
      return l;
    }
    function leaves(n) { return !n ? [] : n.kind === 'leaf' ? [n] : leaves(n.a).concat(leaves(n.b)); }
    function parentOf(n, x) { if (!n || n.kind === 'leaf') return null; if (n.a === x || n.b === x) return n; return parentOf(n.a, x) || parentOf(n.b, x); }
    function split(l, dir) {
      const nl = newLeaf(), p = parentOf(layout, l), s = { kind: 'split', dir, a: l, b: nl, ratio: 0.5 };
      if (!p) layout = s; else if (p.a === l) p.a = s; else p.b = s;
      render(); return nl;
    }
    function closeLeaf(l) {
      const c = l.content;
      if (c && c.kind === 'doc' && c.dirty() && !confirm(_t('"{0}"에 커밋하지 않은 변경이 있습니다. 닫을까요?', c.title()))) return;
      if (c && c.destroy) c.destroy();
      const p = parentOf(layout, l);
      if (!p) { l.content = null; l.body.innerHTML = ''; setHead(l); return newDoc(l, { scratch: true }); }
      const other = p.a === l ? p.b : p.a, gp = parentOf(layout, p);
      if (!gp) layout = other; else if (gp.a === p) gp.a = other; else gp.b = other;
      if (active === l) active = leaves(layout)[0];
      if (lastDoc && lastDoc.leaf === l) lastDoc = docs()[0] || null;
      render();
    }
    function build(n) {
      if (n.kind === 'leaf') { const cell = $('div', 'edcell'); cell.append(n.el); return cell; }
      const box = $('div', 'edsplit ' + n.dir), a = build(n.a), b = build(n.b), dv = $('div', 'eddiv');
      a.style.flex = `${n.ratio} 1 0`; b.style.flex = `${1 - n.ratio} 1 0`;
      dv.addEventListener('pointerdown', e => {
        const r = box.getBoundingClientRect(); try { dv.setPointerCapture(e.pointerId); } catch (err) { /* gone */ } e.preventDefault();
        const mv = ev => { n.ratio = Math.max(0.12, Math.min(0.88, n.dir === 'h' ? (ev.clientX - r.left) / r.width : (ev.clientY - r.top) / r.height)); a.style.flex = `${n.ratio} 1 0`; b.style.flex = `${1 - n.ratio} 1 0`; };
        const up = () => { dv.removeEventListener('pointermove', mv); dv.removeEventListener('pointerup', up); for (const d of docs()) if (d.ed) d.ed.render(); };
        dv.addEventListener('pointermove', mv); dv.addEventListener('pointerup', up);
      });
      box.append(a, dv, b);
      const cell = $('div', 'edcell'); cell.style.flex = '1'; cell.append(box); return cell;
    }
    function render() {
      area.innerHTML = ''; const top = build(layout); top.style.flex = '1'; area.append(top);
      for (const l of leaves(layout)) { l.el.classList.toggle('act', l === active); setHead(l); }
      for (const d of docs()) if (d.ed) d.ed.render();
      updateUI();
    }
    function activate(l) {
      if (active === l) return;
      active = l; if (l.content && l.content.kind === 'doc') lastDoc = l.content;
      for (const x of leaves(layout)) x.el.classList.toggle('act', x === active);
      updateUI();
    }
    function setHead(l) {
      const c = l.content;
      const label = !c ? '' : c.kind === 'doc' ? `${c.icon()} ${esc(c.title())}${c.dirty() ? ' ●' : ''} <span class="muted">${esc(c.langName())}</span>` : esc(EMBEDS[c.name] || c.name);
      l.head.innerHTML = `<span class="t">${label}</span>`;
      if (c && c.bound) return; // the bound entry's pane stays
      const x = $('button', '', '✕'); x.title = _t('close this pane'); x.onclick = e => { e.stopPropagation(); closeLeaf(l); }; l.head.append(x);
    }
    /** where a document opens: the given / active pane when it holds nothing unsaved, else a new pane to its right */
    function target(l) {
      l = l || active;
      const c = l.content;
      if (!c || (c.kind === 'doc' && !c.dirty() && !(c.isScratch && c.ed && c.ed.getText()))) return l;
      if (c.kind !== 'doc') { const d = lastDoc && leaves(layout).includes(lastDoc.leaf) ? lastDoc.leaf : null; if (d && !d.content.dirty()) return d; }
      return split(l, 'h');
    }
    async function place(o, l) {
      const ent = o.eid && W.entry(o.eid);
      if (ent && ent.type === 'cloudobj') return W.download(ent.id); // cloud objects are download-only
      const open = o.eid && docs().find(d => d.meta && d.meta.id === o.eid); // already open: go there
      if (open) { activate(open.leaf); if (open.ed) open.ed.focus(); return; }
      const t = target(l); if (t.content && t.content.destroy) t.content.destroy(); await newDoc(t, o); activate(t);
    }
    function embed(name, l) {
      const t = l || split(active, 'h');
      if (t.content && t.content.destroy) t.content.destroy();
      t.body.innerHTML = '';
      const c = { kind: 'embed', name, destroy: null };
      t.content = c;
      if (name === 'explorer') W.apps.explorer({ embed: t.body, onOpen: eid => place({ eid }, lastDoc && leaves(layout).includes(lastDoc.leaf) ? lastDoc.leaf : t) });
      else if (name === 'preview') c.destroy = previewInto(t.body, lastDoc);
      else W.apps[name]({ embed: t.body });
      setHead(t); activate(t); updateUI();
    }
    function previewInto(host, d) {
      if (!d || !d.ed) { host.innerHTML = `<div class="pad muted">${_t('미리 볼 문서가 없습니다 (마크다운·HTML 문서를 먼저 여세요)')}</div>`; return null; }
      let last = null;
      const upd = () => {
        const t = d.ed.getText(); if (t === last) return; last = t;
        const ext = d.ext();
        if (ext === 'md' || ext === 'markdown') host.innerHTML = `<div class="pad md">${markdown(t)}</div>`;
        else if (/^(html?|svg)$/.test(ext)) { host.innerHTML = ''; const f = $('iframe'); f.sandbox = ''; f.style.cssText = 'border:0;width:100%;height:100%;background:#fff'; f.srcdoc = t; host.append(f); }
        else host.innerHTML = `<pre class="pad mono" style="white-space:pre-wrap">${esc(t)}</pre>`;
      };
      upd(); const iv = setInterval(() => { if (!document.body.contains(host)) clearInterval(iv); else upd(); }, 1000);
      return () => clearInterval(iv);
    }

    /* ---------- documents ---------- */
    async function newDoc(l, o) {
      l.body.innerHTML = '';
      const d = { kind: 'doc', leaf: l, meta: o.eid ? W.entry(o.eid) : null, isScratch: !o.eid && !o.bound, bound: o.bound || null, base: null, ed: null, lang: null, side: null, snips: [], view: null };
      l.content = d;
      d.title = () => d.meta ? `${d.meta.name}.${d.meta.ext}` : d.bound ? `${d.bound.name}.${d.bound.ext}` : (d.scratchName || 'untitled');
      d.ext = () => d.meta ? d.meta.ext : d.bound ? d.bound.ext : (d.scratchExt || 'txt');
      d.icon = () => d.meta ? iconOf(d.meta.type) : d.bound ? d.bound.icon || '📜' : '✎';
      d.dirty = () => !!(d.ed && d.base && d.ed.getText() !== d.base.body && !d.ed.readOnly);
      d.langName = () => d.ed ? (d.lang ? d.lang.name : _t('plain text')) : (d.meta ? d.meta.type : '');
      d.load = async version => {
        if (!d.meta) return { body: d.bound ? d.bound.text : o.text || '', stamp: 0, version: 0 };
        const r = await W.wsApi('GET', `/entries/${d.meta.id}${version != null ? '?version=' + version : ''}`);
        d.meta = r.meta;
        return { body: r.body, stamp: r.meta.stamp, version: r.version, head: r.meta.head, latest: r.meta.latest };
      };
      d.reload = async version => {
        d.base = await d.load(version);
        if (d.ed) { d.ed.setText(d.base.body, true); d.ed.readOnly = version != null && version !== d.base.head; }
        else if (d.view) await d.view();
        setHead(l); updateUI();
      };
      d.setLang = lang => { d.lang = lang; if (d.ed) d.ed.setLang(lang); if (d.bound) { prefs.lang = lang ? lang.name : ''; savePrefs(); } setHead(l); updateUI(); };
      d.base = await d.load();
      if (o.ext) d.scratchExt = o.ext;
      const type = d.meta ? d.meta.type : 'text';
      if (!d.meta || TEXTUAL.includes(type)) {
        const box = $('div', 'hsplit'), host = $('div'); host.style.cssText = 'flex:1;min-width:0;position:relative';
        d.side = $('div', 'side'); d.side.style.display = prefs.side ? '' : 'none';
        box.append(host, d.side); l.body.append(box);
        d.lang = d.bound && prefs.lang != null ? (prefs.lang && W.Syntax.byName(prefs.lang)) || null : W.Syntax.forExt(d.ext()); // a bound entry keeps the language picked for it
        d.ed = new TextEditor(host, d.base.body, { ext: d.ext(), lang: d.lang, wrap: !!prefs.wrap, onWrap: toggleWrap, snippets: () => d.snips, onChange: () => { setHead(l); updateUI(); renderSide(d); }, onCursor: () => { if (active === l || lastDoc === d) updateStatus(); }, onSave: () => commit(d) });
        d.ed.ime.addEventListener('focus', () => { activate(l); lastDoc = d; });
        W.editors.add(d.ed);
        d.destroy = () => W.editors.delete(d.ed);
        (d.bound ? Promise.resolve([[], []]) : Promise.all([W.wsApi('GET', '/snippets').catch(() => []), W.wsApi('GET', '/snippets?store=' + (W.INST || 'root')).catch(() => [])])).then(([a, b]) => { d.snips = a.concat(b).filter(s => s.type === 'text'); renderSide(d); });
        renderSide(d);
        setTimeout(() => d.ed.focus(), 0);
      } else await viewer(d, type);
      lastDoc = d; setHead(l); updateUI();
      return d;
    }
    function renderSide(d) {
      const side = d.side, ed = d.ed; if (!side || !ed) return;
      side.innerHTML = '';
      side.append($('h4', '', _t('branches (in-place diff)')));
      if (!ed.branches.length) side.append($('div', 'item muted', _t('선택한 줄에서 Ctrl+B')));
      for (const b of ed.branches) {
        const box = $('div', 'pad'); box.style.borderBottom = '1px dotted rgba(128,128,128,.4)';
        box.append($('div', '', `<b>${_t('lines {0}–{1}', b.start + 1, b.end + 1)}</b>`));
        if (b.merge) box.append($('div', 'muted', _t('동시 수정: 남길 변형을 고르고 keep ✓ — 고친 뒤 저장')));
        b.variants.forEach((_, k) => { const x = $('button', 'btn', esc(b.names[k])); if (k === b.active) x.style.outline = '2px solid #4b7bd8'; x.onclick = () => { ed.switchVariant(b, k); renderSide(d); }; box.append(x, ' '); });
        const add = $('button', 'btn', '+'); add.onclick = () => ed.addVariant(b);
        const keep = $('button', 'btn', _t('keep') + ' ✓'); keep.onclick = () => ed.dropBranch(b);
        box.append(add, ' ', keep); side.append(box);
      }
      side.append($('h4', '', _t('clipboards (Ctrl+Shift+N)')));
      W.clip.forEach((c, i) => { const it = $('div', 'item mono', `<b>${(i + 1) % 10}</b> ${esc(c.slice(0, 60))}`); it.onclick = () => { ed.apply((k, s, o) => s ? { from: s[0], to: s[1], ins: c, caret: c.length } : { from: o, to: o, ins: c, caret: c.length }, 'edit'); ed.focus(); }; side.append(it); });
      if (!W.clip.length) side.append($('div', 'item muted', _t('선택 후 Ctrl+Shift+C')));
      side.append($('h4', '', _t('text snippets')));
      for (const s of d.snips) { const it = $('div', 'item', `✂ ${esc(s.name)} <span class="muted">${esc(s.store)}</span>`); it.onclick = () => ed.startGhost(s.text); side.append(it); }
    }
    const clipListener = x => { if (x === 'clip') for (const d of docs()) renderSide(d); };
    W.listeners.push(clipListener);

    async function commit(d) {
      d = d || doc(); if (!d) return;
      if (d.bound) return saveBound(d);
      if (!d.meta) return fork(d);
      if (!d.dirty()) return W.toast(_t('바뀐 내용이 없습니다'));
      const msg = await W.ask(_t('커밋'), _t('커밋 메시지 (선택)'), ''); if (msg === null) return;
      try { const r = await W.commit(d.meta.id, d.base, d.ed.getText(), msg); W.toast(_t('committed version {0} (+{1} −{2})', r.version, r.stats.add, r.stats.del)); await d.reload(); }
      catch (e) { W.toast((_t('커밋 실패') + ': ') + e.message, 5000); }
    }
    /* Saving a bound entry. bound.save(text) may answer with what happened on the other side:
         { saved }                          the text now kept (default: the text sent)
         { saved, text, message }           merged with someone else's changes: the editor shows `text`
         { saved, text, branches, message } concurrent changes that overlap: nothing was saved; `text` holds the merged
                                            document and `branches` its conflicting regions as in-place branches (merge:
                                            true, one variant per side), shown in the side panel until each is kept */
    async function saveBound(d) {
      const ed = d.ed, open = ed.branches.filter(b => b.merge);
      if (open.length && !confirm(_t('동시 수정으로 생긴 분기가 {0}곳 남아 있습니다. 지금 보이는 변형으로 저장할까요?', open.length))) return;
      const t = ed.getText();
      let r;
      try { r = await d.bound.save(t); } catch (e) { W.toast((_t('저장 실패') + ': ') + e.message, 5000); return; }
      r = r && typeof r === 'object' ? r : {};
      const saved = r.saved != null ? r.saved : t;
      if (r.text != null && r.text !== t) ed.setText(r.text, true);
      ed.branches = ed.branches.filter(b => !b.merge).concat(r.branches || []);
      if (r.branches && r.branches.length && d.side) d.side.style.display = '';
      d.bound.text = saved; d.base = { body: saved, stamp: 0, version: 0 };
      ed.render(); renderSide(d); setHead(d.leaf); updateUI();
      W.toast(r.message || _t('저장했습니다'), r.branches && r.branches.length ? 7000 : 3200);
    }
    async function headStep(d, step) {
      if (!d || !d.meta) return W.toast(_t('엔트리 문서가 아닙니다'));
      const m = d.meta, to = m.head + step;
      if (to < 0 || to > m.latest) return W.toast(step < 0 ? _t('더 되돌릴 커밋이 없습니다') : _t('다시 실행할 커밋이 없습니다'));
      if (d.dirty() && !confirm(_t('커밋하지 않은 변경을 버리고 이동할까요?'))) return;
      try { await W.moveHead(m.id, m.stamp, to); await d.reload(); W.toast(_t('head → version {0}', to)); } catch (e) { W.toast(e.message, 5000); }
    }
    /**
     * Fork: save the document as another entry (its current text, uncommitted changes included) and keep working
     * on that entry in this pane. A scratch document forks into its first entry ("save as").
     */
    async function fork(d) {
      d = d || doc(); if (!d) return;
      const type = d.meta ? d.meta.type : null;
      if (type && !FORKABLE.includes(type)) return W.toast(_t('{0} 엔트리는 포크할 수 없습니다', type));
      const here = d.meta ? d.meta.folder : (W.listing.folders.find(f => f.inScope !== false) || { id: 'root' }).id;
      // wspc-sliss first: the universal subsession explorer picks the folder and the name over this window
      const v = W.sliss && W.sliss.on()
        ? await W.sliss.explorer({ host: win, mode: 'save', title: d.meta ? _t('포크: {0}', d.title()) : _t('엔트리로 저장'), folder: here, name: d.meta ? `${d.meta.name}-fork` : (d.scratchName || 'untitled'), ext: d.meta ? false : d.ext() })
        : await W.form(d.meta ? _t('포크: {0}', d.title()) : _t('엔트리로 저장'), [
        { name: 'name', label: _t('새 이름'), value: d.meta ? `${d.meta.name}-fork` : (d.scratchName || 'untitled') },
        ...(d.meta ? [] : [{ name: 'ext', label: _t('확장자'), value: d.ext() }]),
        { name: 'folder', label: _t('폴더'), type: 'select', options: W.listing.folders.filter(f => f.inScope !== false).map(f => ({ value: f.id, label: folderPath(f.id) || '/' })), value: here },
      ], d.meta ? _t('포크하고 이어서 작업') : _t('저장'));
      if (!v) return;
      const ext = d.meta ? d.meta.ext : String(v.ext || 'txt').toLowerCase();
      const t = type || (ext === 'md' ? 'markdown' : ['xml', 'html', 'htm', 'svg'].includes(ext) ? 'xml' : ['skbd', 'sbml'].includes(ext) ? 'data' : 'text');
      const body = { folder: v.folder, type: t, name: v.name, ext };
      if (t === 'pdf' || t === 'image') body.b64 = d.base.body; else body.body = d.ed ? d.ed.getText() : d.base.body;
      try {
        const m = await W.wsApi('POST', '/entries', body); await W.refresh();
        const wasDirty = d.dirty();
        if (d.destroy) d.destroy();
        await newDoc(d.leaf, { eid: m.id }); activate(d.leaf);
        W.toast(_t('{0}: {1}.{2}{3} — 이제 이 엔트리에서 작업합니다', d.meta ? _t('포크했습니다') : _t('저장했습니다'), m.name, m.ext, wasDirty ? (' (' + _t('커밋하지 않았던 변경도 담겼습니다') + ')') : ''));
      } catch (e) { W.toast(e.message, 5000); }
    }
    function openDialog() {
      // wspc-sliss first: the universal subsession explorer, embedded in this window, picks the entry
      if (W.sliss && W.sliss.on()) return W.sliss.explorer({ host: win, mode: 'open', title: _t('엔트리 열기'), filter: e => e.type !== 'cloudobj', features: ['preview', 'new'] }).then(m => { if (m) place({ eid: m.id }); });
      const ow = WM.open({ title: _t('엔트리 열기'), icon: '📂', width: 520, height: 460 });
      ow.body.innerHTML = `<div class="vfill"><div class="toolbar"><input data-f placeholder="${_t('이름·경로 검색')}" style="flex:1"></div><div class="grow" data-l></div></div>`;
      const f = ow.body.querySelector('[data-f]'), list = ow.body.querySelector('[data-l]');
      const rows = () => W.listing.entries.filter(e => e.type !== 'cloudobj').map(e => ({ e, path: `${folderPath(e.folder)}/${e.name}.${e.ext}` })).sort((a, b) => a.path.localeCompare(b.path));
      const draw = () => {
        const q = f.value.trim().toLowerCase(), r = rows().filter(x => !q || x.path.toLowerCase().includes(q));
        list.innerHTML = `<table class="grid">${r.map(x => `<tr data-id="${x.e.id}"><td>${iconOf(x.e.type)}</td><td>${esc(x.path)}</td><td class="muted">${x.e.type} · v${x.e.head}</td></tr>`).join('')}</table>` + (r.length ? '' : `<div class="pad muted">${_t('없습니다')}</div>`);
      };
      const pick = id => { WM.close(ow); place({ eid: id }); };
      list.ondblclick = e => { const tr = e.target.closest('tr[data-id]'); if (tr) pick(tr.dataset.id); };
      list.onclick = e => { list.querySelectorAll('tr.sel').forEach(x => x.classList.remove('sel')); const tr = e.target.closest('tr[data-id]'); if (tr) tr.classList.add('sel'); };
      f.oninput = draw; f.onkeydown = e => { if (e.key === 'Enter') { const tr = list.querySelector('tr.sel') || list.querySelector('tr[data-id]'); if (tr) pick(tr.dataset.id); } };
      draw(); setTimeout(() => f.focus(), 0);
    }

    /* ---------- toolbar and status ---------- */
    const doc = () => (active && active.content && active.content.kind === 'doc') ? active.content : (lastDoc && leaves(layout).includes(lastDoc.leaf) ? lastDoc : null);
    const btns = {};
    // the modern dashboard's ribbon menus (wm.js rbBuild): each button's group and its label there
    const RIBBON = {
      new: [_t('파일'), ('📄 ' + _t('새로 만들기'))], open: [_t('파일'), ('📂 ' + _t('열기') + '…')], fork: [_t('파일'), ('⑂ ' + _t('포크') + '…')], commit: [_t('파일'), ('⬆ ' + _t('커밋 (Ctrl+S)'))], reload: [_t('파일'), ('⟳ ' + _t('다시 불러오기'))], diff: [_t('파일'), ('⇩ ' + _t('마지막 변경 diff 받기'))],
      history: [_t('기록'), ('🕘 ' + _t('변경 이력'))], undo: [_t('기록'), ('◀ ' + _t('커밋 되돌리기'))], redo: [_t('기록'), ('▶ ' + _t('커밋 다시 실행'))],
      split: [_t('창'), ('◫ ' + _t('분할') + '…')], embed: [_t('창'), ('⚒ ' + _t('새 칸에 넣기') + '…')],
      lang: [_t('보기'), (_t('문법 강조') + '…')], theme: [_t('보기'), ('🎨 ' + _t('색 테마') + '…')], dark: [_t('보기')], side: [_t('보기'), ('≡ ' + _t('사이드 패널'))], wrap: [_t('보기'), ('↩ ' + _t('줄 바꿈') + ' (Alt+Z)')],
      branch: [_t('편집'), ('⎇ ' + _t('줄 분기 (Ctrl+B)'))], snippet: [_t('편집'), ('✂ ' + _t('스니펫 오버레이') + '…')], tpl: [_t('편집'), ('⟨⟩ ' + _t('마크업 템플릿 (Ctrl+Shift+M)'))], help: [_t('편집'), ('? ' + _t('편집기 단축키'))],
    };
    const B = (key, label, fn, title) => {
      const b = $('button', '', esc(label)); if (title) b.title = title; b.onclick = e => fn(e); tb.append(b); btns[key] = b;
      const r = RIBBON[key]; if (r) { b.dataset.rg = r[0]; if (r[1]) b.dataset.rl = r[1]; }
      return b;
    };
    const sep = () => tb.append($('span', 'sep'));
    const menuAt = (e, items, title) => { const r = e.currentTarget.getBoundingClientRect(); WM.menu(r.left, r.bottom + 2, items, title); };
    B('new', ('📄 ' + _t('새로 만들기')), () => place({ scratch: true }), _t('new scratch document'));
    B('open', ('📂 ' + _t('열기') + '…'), openDialog, _t('open an entry'));
    B('fork', ('⑂ ' + _t('포크') + '…'), () => fork(), _t('save as another entry and keep working on it'));
    B('commit', ('⬆ ' + _t('커밋')), () => commit(), 'Ctrl+S');
    B('reload', '⟳', () => { const d = doc(); if (d && d.meta) d.reload(); }, 'reload');
    B('history', '🕘', () => { const d = doc(); if (d && d.meta) W.apps.history(d.meta.id, v => d.reload(v)); }, 'history');
    B('undo', '◀', () => headStep(doc(), -1), _t('undo a commit')); B('redo', '▶', () => headStep(doc(), 1), _t('redo a commit'));
    B('diff', '⇩ ' + _t('diff'), () => { const d = doc(); if (d && d.meta) location.assign(`/wspc/api/ws/${W.ws}/entries/${d.meta.id}/diff`); }, _t('the last change as an .sbml diff'));
    sep();
    B('split', ('◫ ' + _t('분할') + ' ▾'), e => menuAt(e, [{ label: ('⇥ ' + _t('오른쪽으로 나누기')), fn: () => { const n = split(active, 'h'); newDoc(n, { scratch: true }).then(() => activate(n)); } }, { label: ('⤓ ' + _t('아래로 나누기')), fn: () => { const n = split(active, 'v'); newDoc(n, { scratch: true }).then(() => activate(n)); } }], 'split'));
    B('embed', ('⚒ ' + _t('넣기') + ' ▾'), e => menuAt(e, Object.keys(EMBEDS).map(k => ({ label: EMBEDS[k], fn: () => embed(k) })), _t('새 pane에 넣기')), _t('embed the explorer or a tool in a new pane'));
    sep();
    B('lang', (_t('문법') + ' ▾'), e => { const d = doc(); if (!d || !d.ed) return W.toast(_t('텍스트 문서가 아닙니다')); menuAt(e, [{ label: (d.lang ? '○' : '●') + (' ' + _t('plain text')), fn: () => d.setLang(null) }].concat(W.Syntax.langs.map(l => ({ label: `${d.lang === l ? '●' : '○'} ${l.name}${l.user ? (' (' + _t('my rules') + ')') : ''}`, fn: () => d.setLang(l) })), bound ? [] : ['-', { label: ('⚙ ' + _t('문법 규칙 파일') + '…'), fn: () => W.apps.syntax({ onChange: () => { for (const x of docs()) if (x.ed) x.setLang(x.lang ? W.Syntax.byName(x.lang.name) : W.Syntax.forExt(x.ext())); } }) }]), _t('문법 강조')); });
    const setEdTheme = k => { prefs.theme = k; savePrefs(); applyTheme(); updateUI(); };
    const modeItem = () => ({ label: prefs.dark ? ('☀ ' + _t('라이트 모드로')) : ('◐ ' + _t('다크 모드로')), fn: () => { prefs.dark = !prefs.dark; savePrefs(); applyTheme(); updateUI(); } });
    B('theme', ('🎨 ' + _t('테마') + ' ▾'), ev => {
      const at = ev.currentTarget.getBoundingClientRect(), e = { currentTarget: { getBoundingClientRect: () => at } }; // kept for the sboard submenu
      const T = W.Syntax.THEMES, item = k => ({ label: `${prefs.theme === k ? '●' : '○'} ${T[k].label}`, fn: () => setEdTheme(k) });
      const keys = Object.keys(T).filter(k => !T[k].host), sb = W.Syntax.sboardKey(prefs.theme); // the basic themes, the code-editor / IDE colour schemes, then (opt-in) sboard's
      menuAt(e, keys.filter(k => !T[k].ide).map(item).concat(['-'], keys.filter(k => T[k].ide).map(item),
        window.SBUI ? ['-', { label: (_t('{0} 🖍 sboard 색 테마{1}', sb ? '●' : '○', sb ? ' · ' + SBUI.THEMES[sb].label : '') + ' ▸'), fn: () => sboardMenu(e) }] : [],
        ['-', modeItem()]), _t('색 테마'));
    });
    /** sboard colour themes for the editor (opt-in): the presets by mood, built-in and custom (✎) */
    async function sboardMenu(e) {
      await loadSboardThemes();
      const sb = W.Syntax.sboardKey(prefs.theme), items = [];
      for (const g of SBUI.themeGroups()) {
        if (!g.themes.length) continue;
        items.push({ label: `— ${_t(g.ko)} —`, fn: () => sboardMenu(e) });
        for (const k of g.themes) items.push({ label: `${sb === k ? '●' : '○'} ${SBUI.THEMES[k].label}${SBUI.THEMES[k].custom ? ' ✎' : ''}`, fn: () => setEdTheme(W.Syntax.SB_PREFIX + k) });
      }
      menuAt(e, items.concat(['-'], sb ? [{ label: ('↩ ' + _t('편집기 기본 테마로 (Paper)')), fn: () => setEdTheme('paper') }] : [], [modeItem()]), _t('sboard 색 테마 (편집기)'));
    }
    B('dark', '◐', () => { prefs.dark = !prefs.dark; savePrefs(); applyTheme(); updateUI(); }, _t('dark / light mode'));
    B('side', '≡', () => { prefs.side = !prefs.side; savePrefs(); for (const d of docs()) if (d.side) d.side.style.display = prefs.side ? '' : 'none'; updateUI(); }, _t('side panel: branches, clipboards, snippets'));
    /** line wrapping: long lines fold at the pane's edge (display only, the text keeps its lines); one setting for every document */
    function toggleWrap() { prefs.wrap = !prefs.wrap; savePrefs(); for (const d of docs()) if (d.ed) d.ed.setWrap(prefs.wrap); updateUI(); const d = doc(); if (d && d.ed) d.ed.focus(); }
    B('wrap', '↩', toggleWrap, _t('줄 바꿈: 긴 줄을 창 너비에서 접어 보이기 (Alt+Z)'));
    sep();
    B('branch', '⎇', () => { const d = doc(); if (d && d.ed) d.ed.branch(); }, _t('Ctrl+B: branch the selected lines in place'));
    B('snippet', '✂', e => { const d = doc(); if (!d || !d.ed) return; if (!d.snips.length) return W.toast(_t('텍스트 스니펫이 없습니다')); menuAt(e, d.snips.map(x => ({ label: x.name, fn: () => d.ed.startGhost(x.text) })), _t('snippet overlay')); }, _t('snippet overlay'));
    B('tpl', '⟨⟩', () => { const d = doc(); if (d && d.ed) W.apps.templates({ editor: d.ed }); }, _t('Ctrl+Shift+M: markup template'));
    B('help', '?', help);
    function updateUI() {
      const d = doc(), isEntry = !!(d && d.meta), text = !!(d && d.ed);
      for (const k of ['reload', 'history', 'undo', 'redo', 'diff']) btns[k].disabled = !isEntry;
      for (const k of ['branch', 'snippet', 'tpl', 'lang']) btns[k].disabled = !text;
      btns.commit.disabled = !d || (!!d.meta && !text) ; btns.fork.disabled = !d;
      btns.dark.textContent = prefs.dark ? '☀' : '◐'; btns.dark.title = prefs.dark ? _t('light mode') : _t('dark mode'); btns.dark.dataset.rl = prefs.dark ? ('☀ ' + _t('라이트 모드로')) : ('◐ ' + _t('다크 모드로'));
      btns.side.classList.toggle('on', !!prefs.side); btns.wrap.classList.toggle('on', !!prefs.wrap);
      btns.lang.textContent = text ? `${d.lang ? d.lang.name : _t('plain text')} ▾` : (_t('문법') + ' ▾'); btns.lang.dataset.rl = text ? (_t('문법 강조: {0}', d.lang ? d.lang.name : _t('plain text')) + '…') : (_t('문법 강조') + '…');
      WM.setTitle(win, d ? `${bound ? '' : '✎ '}${d.title()}${d.dirty() ? ' ●' : ''}` : _t('text editor'));
      updateStatus();
    }
    function updateStatus() {
      const d = doc(); if (!d) { status.textContent = ''; return; }
      const ed = d.ed, p = ed && ed.primary, m = d.meta;
      status.innerHTML = [ed ? _t('Ln {0}, Col {1}', p.l + 1, p.c + 1) : '', ed ? (ed.cursors.length > 1 ? _t('{0} cursors', ed.cursors.length) : _t('1 cursor')) : '',
        ed ? (p.dir > 0 ? '→ ' + _t('forward') : '← ' + _t('reverse')) + ' · ' + (p.ow ? _t('overwrite') : _t('insert')) : '', ed && ed.ghost ? _t('snippet overlay') + ' (' + (ed.ghost.ow ? _t('overwrite') : _t('insert')) + ')' : '',
        m ? _t('version {0}/{1} · stamp {2}', m.head, m.latest, m.stamp) : d.bound ? _t('bound text entry') : _t('scratch (not saved)'), W.Syntax.themeLabel(prefs.theme) + ' ' + (prefs.dark ? _t('dark') : _t('light')), d.dirty() ? `<b>● ${_t('uncommitted')}</b>` : ''].filter(Boolean).join(' · ');
    }
    function help() {
      const h = WM.open({ title: _t('editor keys'), icon: '?', width: 560, height: 520 });
      h.body.innerHTML = `<div class="pad"><table class="grid">${[
        ['📄 / 📂 / ⑂', _t('새 문서 / 엔트리 열기 / 다른 엔트리로 포크 (다른 이름으로 저장하고 그 엔트리에서 계속)')], [('◫ ' + _t('분할 · ⚒ 넣기')), _t('pane 나누기 / 새 pane에 탐색기·도구 넣기 · pane 경계를 끌어 크기 조절')],
        [(_t('문법') + ' ▾ · 🎨 · ◐'), _t('문법 강조 규칙 / 색 테마 / 다크·라이트 모드')], ['↩ · Alt+Z', _t('줄 바꿈 켜고 끄기 (긴 줄을 창 너비에서 접어 보임, 설정에 기억)')],
        ['Alt+click / Ctrl+Alt+↑↓', _t('커서 추가 (다중 커서)')], ['Ctrl+D', _t('다음 같은 단어에 커서 추가')], ['Esc', _t('커서 하나로')],
        ['Alt+R / Ctrl+Alt+R', _t('현재 커서 / 모든 커서 입력 방향 전환 (순방향 ↔ 역방향)')], ['Insert / Alt+Insert', _t('모든 커서 / 현재 커서 덮어쓰기 토글')],
        [_t('Tab · Enter (목록)'), _t('자동완성 선택 (규칙 파일의 키워드, 문서 안 심볼, 스니펫)')], ['Ctrl+Shift+C / Ctrl+Shift+1…0', _t('클립보드 저장 / n번 붙여넣기')],
        ['Ctrl+B', _t('선택한 줄을 제자리 분기 (≡ 사이드 패널에서 변형 전환)')], ['Ctrl+Shift+M', _t('마크업 템플릿 변환')],
        [_t('스니펫 오버레이'), _t('아직 덮어쓰지 않은 부분만 보임 · Tab 완성 · Ctrl+O 덮어쓰기/끼워넣기 · Esc 닫기')], ['Ctrl+Z / Ctrl+Y', _t('편집 되돌리기 (세션 안)')],
        ['◀ / ▶', _t('커밋 단위 되돌리기 / 다시 실행')], ['Ctrl+S', _t('커밋 (새 문서는 엔트리로 저장)')],
      ].map(([a, b]) => `<tr><td class="mono">${a}</td><td>${b}</td></tr>`).join('')}</table></div>`;
    }

    /* ---------- viewers for the other entry types (inside a document pane) ---------- */
    async function viewer(d, type) {
      const l = d.leaf, area = $('div', 'pad'); l.body.append(area);
      const rawUrl = () => W.rawUrl(d.meta.id, 't=' + d.meta.stamp);
      const commitBody = async (body, msg) => { try { await W.commit(d.meta.id, d.base, body, msg); await d.reload(); W.toast(_t('committed')); } catch (e) { W.toast(e.message, 5000); } };
      const replaceFile = async accept => {
        const v = await W.form(_t('새 파일로 교체'), [{ name: 'file', label: _t('파일'), type: 'file', accept }, { name: 'msg', label: _t('커밋 메시지'), value: '' }], _t('커밋'));
        if (v && v.file) commitBody(await fileB64(v.file), v.msg);
      };
      d.view = async () => {
        area.innerHTML = '';
        if ((type === 'image' || type === 'pdf') && W.sliss && W.sliss.on()) { // wspc-sliss first: the universal viewer, inline in this pane
          const b = $('button', 'btn', (type === 'image' ? _t('이미지 교체') : _t('PDF 교체')) + '…'); b.onclick = () => replaceFile(type === 'image' ? 'image/png,image/jpeg,image/webp' : 'application/pdf');
          const box = $('div'); box.style.cssText = 'height:calc(100% - 40px);min-height:360px'; area.append(b, box);
          W.sliss.viewer({ embed: box, eid: d.meta.id, features: ['download'] });
        }
        else if (type === 'image') { const img = $('img'); img.src = rawUrl(); img.style.maxWidth = '100%'; const b = $('button', 'btn', (_t('이미지 교체') + '…')); b.onclick = () => replaceFile('image/png,image/jpeg,image/webp'); area.append(b, $('div', '', '<br>'), img); }
        else if (type === 'pdf') { const f = $('iframe'); f.src = rawUrl(); f.style.cssText = 'width:100%;height:calc(100% - 40px);min-height:360px;border:1px solid #ccd'; const b = $('button', 'btn', (_t('PDF 교체') + '…')); b.onclick = () => replaceFile('application/pdf'); area.append(b, f); }
        else if (type === 'comment') {
          const c = JSON.parse(d.base.body), inp = $('input'); inp.value = c.text; inp.style.cssText = 'width:100%;padding:6px;font-size:15px';
          const ok = $('button', 'btn', _t('커밋')); ok.onclick = () => commitBody(JSON.stringify({ format: 'skbd', version: 1, kind: 'comment', text: inp.value.replace(/[\r\n]+/g, ' ') }), 'comment');
          area.append($('div', 'muted', _t('코멘트는 한 줄입니다')), inp, $('div', '', '<br>'), ok);
        } else if (type === 'link') {
          const lk = SBExchange.parseXML(d.base.body).children.find(c => c.name === 'link').attrs;
          const v = $('div', 'dialog', `<label>${_t('이름')}<input name="t"></label><label>URL<input name="u"></label>`);
          v.querySelector('[name=t]').value = lk.name || ''; v.querySelector('[name=u]').value = lk.url || '';
          const open = $('button', 'btn', (_t('열기') + ' ↗')); open.onclick = () => window.open(lk.url, '_blank', 'noopener');
          const ok = $('button', 'btn', _t('커밋')); ok.onclick = () => { const t = v.querySelector('[name=t]').value, u = v.querySelector('[name=u]').value; commitBody(`<?xml version="1.0" encoding="UTF-8"?>\n<sbml format="sbml" version="1" kind="link">\n  <link url="${esc(u)}" name="${esc(t)}"/>\n</sbml>\n`, 'link'); };
          area.append(v, open, ' ', ok);
        } else if (type === 'entryref' || type === 'folderref') {
          const r = SBExchange.parseXML(d.base.body).children.find(c => c.name === 'ref').attrs;
          area.append($('div', '', `<p><b>${esc(r.name || '')}</b></p><p class="mono">${_t('workspace {0}', esc(r.workspace || W.ws))} · ${type === 'entryref' ? _t('entry {0}', esc(r.entry)) : _t('folder {0}', esc(r.folder))}</p>`));
          const go = $('button', 'btn', _t('대상 열기')); go.onclick = async () => {
            if ((r.workspace || W.ws) !== W.ws) await W.useWorkspace(r.workspace);
            if (type === 'entryref') { if (!W.entry(r.entry)) return W.toast(_t('대상 엔트리를 찾을 수 없거나 범위 밖입니다')); place({ eid: r.entry }, split(l, 'h')); }
            else W.apps.explorer({ folder: r.folder });
          };
          area.append(go);
        } else if (type === 'canvas') {
          const cv = $('canvas'); cv.style.cssText = 'max-width:100%;border:1px solid #ccd;background:#fff';
          const info = $('div', 'muted'), bar = $('div', 'toolbar');
          const pad = $('button', 'btn', ('✎ ' + _t('패드에서 편집'))), back = $('button', 'btn', ('⬆ ' + _t('패드 상태를 커밋'))), fresh = $('button', 'btn', ('⟲ ' + _t('패드 사본 새로 만들기')));
          const openPad = async f => { try { const r = await W.wsApi('POST', `/entries/${d.meta.id}/pad`, { fresh: f }); window.open(`${W.INST ? '/' + W.INST : ''}/?canvas=${encodeURIComponent(r.canvas)}`, '_blank'); W.toast(_t('pad canvas {0}: 편집하고 커밋한 뒤, 여기서 "패드 상태를 커밋"', r.canvas)); } catch (e) { W.toast(e.message, 5000); } };
          pad.onclick = () => openPad(false); fresh.onclick = () => openPad(true);
          back.onclick = async () => {
            try {
              const ap = await W.wsApi('POST', `/entries/${d.meta.id}/approval`, { stamp: d.base.stamp });
              const r = await W.wsApi('POST', `/entries/${d.meta.id}/from-pad`, { approval: ap.approval, stamp: d.base.stamp }, false, true);
              await W.refresh(); await d.reload(); W.toast(_t('committed version {0} (+{1} −{2} lines of .sbml)', r.version, r.stats.add, r.stats.del));
            } catch (e) { W.toast(e.message, 5000); }
          };
          bar.append(pad, back, fresh); area.append(bar, cv, info);
          try { const doc2 = await drawCanvasDoc(cv, d.base.body); info.textContent = _t('{0}×{1} · {2} segments · state version {3}', doc2.canvas.base.size.w, doc2.canvas.base.size.h, doc2.canvas.base.order.length, d.meta.head); } catch (e) { info.textContent = (_t('cannot draw') + ': ') + e.message; }
        }
        updateUI();
      };
      await d.view();
    }

    /* ---------- start ---------- */
    layout = newLeaf(); active = layout;
    render();
    await newDoc(layout, opts.eid ? { eid: opts.eid } : bound ? { bound } : { scratch: true, text: opts.text, ext: opts.ext });
    if (bound) { // one entry: only what works on it
      for (const k of ['new', 'open', 'fork', 'reload', 'history', 'undo', 'redo', 'diff', 'split', 'embed', 'theme', 'snippet']) btns[k].hidden = true;
      btns.commit.textContent = ('💾 ' + _t('저장')); btns.commit.title = _t('Ctrl+S: save the text into the object');
      for (const s of tb.querySelectorAll('.sep')) s.hidden = true;
    }
    render();
    win.onClose = () => {
      const dirty = docs().filter(d => d.dirty());
      if (dirty.length && !confirm(_t('커밋하지 않은 문서가 {0}개 있습니다 ({1}). 닫을까요?', dirty.length, dirty.map(d => d.title()).join(', ')))) return false;
      for (const l of leaves(layout)) if (l.content && l.content.destroy) l.content.destroy();
      W.listeners = W.listeners.filter(x => x !== clipListener);
    };
    win.editorApi = { place, embed, split: dir => split(active, dir), docs, fork, commit, active: () => active, prefs };
    return win;
  };

  /* ---------- syntax rule files (built-in + the instance's own, XML or JSON) ---------- */
  W.apps.syntax = async function (opts) {
    opts = opts || {};
    await ensureSyntax();
    const win = WM.open({ title: _t('문법 규칙 파일'), icon: '⚙', width: 640, height: 520 });
    const changed = () => { render(); if (opts.onChange) opts.onChange(); };
    function render() {
      win.body.innerHTML = `<div class="pad">
        <p class="muted">${_t('규칙 파일은 XML 또는 JSON입니다')}. XML: <code>&lt;syntax name extensions ignoreCase&gt;</code> ${_t('안에')} <code>&lt;rule token pattern/&gt;</code> <code>&lt;multiline token begin end/&gt;</code> <code>&lt;keywords token&gt;</code>. JSON: <code>name</code>, <code>extensions</code>, <code>rules</code>(${_t('token + 정규식 pattern')}), <code>multiline</code>(begin/end), <code>keywords</code>(${_t('token → 단어 목록')}), <code>ignoreCase</code>. ${_t('내장 규칙을 열어 보고 고쳐서 내 규칙으로 등록할 수 있습니다. 같은 이름의 내 규칙은 내장 규칙을 대신합니다.')}</p>
        <table class="grid"><tr><th>${_t('name')}</th><th>${_t('extensions')}</th><th>${_t('source')}</th><th></th></tr>${W.Syntax.langs.map((l, i) => `<tr><td>${esc(l.name)}</td><td class="mono">${esc(l.exts.join(' '))}</td><td>${l.user ? _t('my rules') : _t('built-in')}</td><td><button class="btn" data-xml="${i}">${_t('XML 열기')}</button> <button class="btn" data-view="${i}">${_t('JSON 열기')}</button>${l.user ? ` <button class="btn" data-del="${i}">${_t('삭제')}</button>` : ''}</td></tr>`).join('')}</table>
        <p><button class="btn" data-paste>+ ${_t('XML · JSON 붙여넣기')}</button> <button class="btn" data-file>+ ${_t('파일에서')}…</button> <button class="btn" data-entry>+ ${_t('엔트리에서')}…</button> <button class="btn" data-cur>+ ${_t('지금 편집 중인 문서를 규칙으로')}</button></p>
        <p class="muted">${_t('토큰: {0}', W.Syntax.TOKENS.join(', '))}</p></div>`;
    }
    const addText = txt => { try { const spec = W.Syntax.parseRuleFile(txt); W.Syntax.add(spec); W.toast(_t('규칙 "{0}" 등록', spec.name)); changed(); } catch (e) { W.toast((_t('규칙 파일 오류') + ': ') + e.message, 6000); } };
    win.body.onclick = async e => {
      const x = e.target.closest('[data-xml]'); if (x) { const l = W.Syntax.langs[+x.dataset.xml]; return W.apps.editor({ text: W.Syntax.toXml(l.spec), ext: 'xml' }); }
      const v = e.target.closest('[data-view]'); if (v) { const l = W.Syntax.langs[+v.dataset.view]; return W.apps.editor({ text: JSON.stringify(l.spec, null, 2), ext: 'json' }); }
      const del = e.target.closest('[data-del]'); if (del) { const l = W.Syntax.langs[+del.dataset.del]; if (confirm(_t('내 규칙 "{0}"을(를) 지울까요?', l.name))) { W.Syntax.remove(l.name); changed(); } return; }
      if (e.target.closest('[data-paste]')) { const r = await W.form(_t('규칙 파일 붙여넣기'), [{ name: 'json', label: 'XML · JSON', type: 'textarea', rows: 12 }], _t('등록')); if (r && r.json) addText(r.json); return; }
      if (e.target.closest('[data-file]')) { const inp = $('input'); inp.type = 'file'; inp.accept = '.xml,.json,application/json,application/xml,text/xml'; inp.onchange = async () => addText(await inp.files[0].text()); inp.click(); return; }
      if (e.target.closest('[data-entry]')) {
        const r = await W.form(_t('엔트리의 JSON을 규칙으로'), [{ name: 'eid', label: _t('엔트리'), type: 'select', options: W.listing.entries.filter(x => TEXTUAL.includes(x.type)).map(x => ({ value: x.id, label: `${folderPath(x.folder)}/${x.name}.${x.ext}` })) }], _t('등록'));
        if (r && r.eid) addText((await W.wsApi('GET', `/entries/${r.eid}`)).body); return;
      }
      if (e.target.closest('[data-cur]')) { const ed = W.activeEditor; if (!ed) return W.toast(_t('편집 중인 문서가 없습니다')); addText(ed.getText()); }
    };
    render();
    return win;
  };
  W.apps.history = async function (eid, onPick) {
    const meta = W.entry(eid);
    const win = WM.open({ title: _t('history · {0}', meta ? meta.name : eid), icon: '🕘', width: 720, height: 460 });
    const box = $('div', 'vfill'); win.body.append(box);
    const tb = $('div', 'toolbar ribbon'), split = $('div', 'grow hsplit'); box.append(tb, split);
    const list = $('div'); list.style.cssText = 'width:52%;overflow:auto;border-right:1px solid #ddd';
    const view = $('pre', 'mono pad'); view.style.cssText = 'flex:1;margin:0;overflow:auto;font-size:12px';
    split.append(list, view);
    let data, picked = null;
    async function load() {
      data = await W.wsApi('GET', `/entries/${eid}/versions`);
      list.innerHTML = `<table class="grid"><tr><th>v</th><th>${_t('when')}</th><th>${_t('by')}</th><th>${_t('message')}</th><th>±</th></tr>${data.versions.slice().reverse().map(v => `<tr data-n="${v.n}" class="${v.n === picked ? 'sel' : ''}"><td>${v.n}${v.n === data.head ? ' ●' : ''}</td><td>${new Date(v.at).toLocaleString()}</td><td>${esc(v.by || '')}</td><td>${esc(v.message || '')}</td><td>${v.stats ? (v.stats.replaced ? _t('file') : `+${v.stats.add} −${v.stats.del}`) : ''}</td></tr>`).join('')}</table>`;
    }
    list.onclick = async e => {
      const tr = e.target.closest('tr[data-n]'); if (!tr) return;
      picked = +tr.dataset.n; await load();
      const t = await (await W.wsApi('GET', `/entries/${eid}/diff?from=${Math.max(0, picked - 1)}&to=${picked}`, null, true)).text();
      const d = SBDiff.fromSBML(t);
      view.innerHTML = d.replace != null ? ('(' + _t('binary file replaced') + ')') : d.hunks.map(h => `<span style="color:#888">@@ ${_t('line {0}', h.at + 1)}</span>\n` + h.del.map(l => `<span style="background:#ffe3e3">- ${esc(l)}</span>`).join('\n') + (h.del.length ? '\n' : '') + h.add.map(l => `<span style="background:#e3ffe8">+ ${esc(l)}</span>`).join('\n')).join('\n') || ('(' + _t('no change') + ')');
    };
    const B = (l, fn) => { const b = $('button', '', esc(l)); b.onclick = fn; b.dataset.rg = _t('버전'); tb.append(b); return b; }; // one ribbon group (wm.js rbBuild)
    B(_t('이 버전 보기'), () => { if (picked == null) return W.toast(_t('버전을 고르세요')); if (onPick) onPick(picked); });
    B(_t('head를 여기로 (커밋 단위 undo/redo)'), async () => { if (picked == null) return; try { await W.moveHead(eid, data.stamp, picked); await load(); if (onPick) onPick(); W.toast(_t('head → version {0}', picked)); } catch (e) { W.toast(e.message, 5000); } });
    B(('⇩ .' + _t('sbml diff')), () => { if (picked == null) return; location.assign(`/wspc/api/ws/${W.ws}/entries/${eid}/diff?from=${Math.max(0, picked - 1)}&to=${picked}`); });
    B('⟳', load).dataset.rl = ('⟳ ' + _t('다시 불러오기'));
    await load();
    return win;
  };

  function iconOf(t) { return { text: '📄', markdown: '📝', xml: '⟨⟩', canvas: '🖌', data: '🗃', pdf: '📕', image: '🖼', entryref: '↪', folderref: '📁↪', link: '🔗', comment: '💬', cloudobj: '☁' }[t] || '▢'; }
  function folderPath(fid) { const out = []; for (let f = W.folder(fid), n = 0; f && n < 50; f = f.parent ? W.folder(f.parent) : null, n++) out.unshift(f.name); return out.join(' / '); }
  function fileB64(file) { return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = rej; r.readAsDataURL(file); }); }
  Object.assign(W, { iconOf, folderPath, fileB64 });
})(window);
