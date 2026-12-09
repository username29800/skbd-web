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

  /* ================= text editor component ================= */
  class TextEditor {
    constructor(host, text, opts) {
      this.o = opts || {}; this.readOnly = !!this.o.readOnly;
      this.lines = String(text || '').split('\n');
      this.cursors = [{ l: 0, c: 0, al: null, ac: null, dir: 1, ow: false }];
      this.undoStack = []; this.redoStack = []; this.branches = []; this.ghost = null; this.ac = null;
      const ed = this.el = $('div', 'ed mono');
      this.gut = $('div', 'gut'); this.sc = $('div', 'scroll'); this.ln = $('div', 'lines'); this.ov = $('div');
      this.ime = $('textarea', 'ime'); this.ime.spellcheck = false; this.ime.setAttribute('autocapitalize', 'off');
      this.sc.append(this.ln, this.ov, this.ime); ed.append(this.gut, this.sc); host.append(ed);
      this.measureCtx = document.createElement('canvas').getContext('2d');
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
    xOf(l, c) { this.measureCtx.font = this.font(); return 8 + this.measureCtx.measureText(this.lines[l].slice(0, c)).width; }
    colAt(l, x) {
      const s = this.lines[l]; this.measureCtx.font = this.font();
      let best = 0, bd = Infinity;
      for (let c = 0; c <= s.length; c++) { const d = Math.abs(8 + this.measureCtx.measureText(s.slice(0, c)).width - x); if (d < bd) { bd = d; best = c; } else if (d > bd + 40) break; }
      return best;
    }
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
        if (dl) { const x = this.xOf(k.l, k.c); k.l = Math.max(0, Math.min(this.lines.length - 1, k.l + dl)); k.c = this.colAt(k.l, x); }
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
    addCursorVertical(d) { const p = this.primary, l = p.l + d; if (l < 0 || l >= this.lines.length) return; const n = this.cur(l, this.colAt(l, this.xOf(p.l, p.c))); n.dir = p.dir; n.ow = p.ow; this.cursors.push(n); this.dedupe(); this.render(); }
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
      for (const k of keywordsFor(this.o.ext)) words.set(k, 'keyword');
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
      this.acEl.style.left = this.xOf(p.l, p.c) + 'px'; this.acEl.style.top = (4 + (p.l + 1) * 20) + 'px';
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
      W.toast('snippet overlay: 그대로 입력하면 겹쳐 써지고, Tab = 나머지 완성, Ctrl+O = 덮어쓰기 토글, Esc = 닫기');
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
      if (this.branches.some(x => !(b < x.start || a > x.end))) return W.toast('겹치는 분기 영역이 이미 있습니다');
      const lines = this.lines.slice(a, b + 1);
      this.branches.push({ id: 'b' + Math.random().toString(36).slice(2, 6), start: a, end: b, variants: [lines.slice(), lines.slice()], names: ['original', 'variant 1'], active: 1 });
      this.changed(); W.toast(`lines ${a + 1}-${b + 1}: 분기 생성 (original / variant 1). 사이드 패널에서 전환`);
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
    changed() { this.render(); if (this.o.onChange) this.o.onChange(); }
    render() {
      const g = this.ghost && this.cursors.length === 1 ? this.primary : null, gl = g ? this.ghost.text.split('\n') : null;
      let html = '';
      for (let i = 0; i < this.lines.length; i++) {
        const s = this.lines[i];
        if (g && g.l === i) {
          html += `<div class="ln">${esc(s.slice(0, g.c))}<span class="ghost">${esc(gl[0])}</span>${gl.length > 1 ? '' : esc(s.slice(g.c))}</div>`;
          for (let j = 1; j < gl.length; j++) html += `<div class="ghostline">${esc(gl[j])}${j === gl.length - 1 ? '<span style="font-style:normal;color:#111">' + esc(s.slice(g.c)) + '</span>' : ''}</div>`;
        } else html += `<div class="ln">${esc(s) || ' '}</div>`;
      }
      this.ln.innerHTML = html;
      const extra = gl ? gl.length - 1 : 0;
      this.gut.innerHTML = this.lines.map((_, i) => `<div>${i + 1}</div>`).join('') + '<div></div>'.repeat(extra);
      // overlays: branch bands, selections, carets
      let ov = '';
      for (const b of this.branches) { ov += `<div class="brband" style="top:${4 + b.start * 20}px;height:${(b.end - b.start + 1) * 20}px" title="${esc(b.names[b.active])}"></div>`; }
      for (const k of this.cursors) {
        const s = this.sel(k);
        if (s) {
          const A = this.pos(s[0]), B = this.pos(s[1]);
          for (let l = A.l; l <= B.l; l++) {
            const x1 = l === A.l ? this.xOf(l, A.c) : 8, x2 = l === B.l ? this.xOf(l, B.c) : this.xOf(l, this.lines[l].length) + 6;
            ov += `<div class="selr" style="left:${x1}px;top:${4 + l * 20}px;width:${Math.max(2, x2 - x1)}px"></div>`;
          }
        }
        const gshift = g && k === g ? 0 : 0;
        ov += `<div class="caret${k.dir < 0 ? ' rev' : ''}${k.ow ? ' ow' : ''}${k !== this.primary ? ' sec' : ''}" style="left:${this.xOf(k.l, k.c) + gshift}px;top:${5 + k.l * 20}px"></div>`;
      }
      this.ov.innerHTML = ov;
      const p = this.primary;
      this.ime.style.left = this.xOf(p.l, p.c) + 'px'; this.ime.style.top = (4 + p.l * 20) + 'px';
      // keep the primary caret in view
      const top = 4 + p.l * 20, sc = this.sc;
      if (top < sc.scrollTop) sc.scrollTop = top - 4; else if (top + 24 > sc.scrollTop + sc.clientHeight) sc.scrollTop = top + 24 - sc.clientHeight;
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
        const l = Math.max(0, Math.min(this.lines.length - 1, Math.floor((e.clientY - r.top - 4) / 20)));
        const c = this.colAt(l, e.clientX - r.left);
        this.ghost = null;
        if (e.altKey) { const n = this.cur(l, c); n.dir = this.primary.dir; this.cursors.push(n); }
        else if (e.shiftKey) { const p = this.primary; if (p.al == null) { p.al = p.l; p.ac = p.c; } p.l = l; p.c = c; }
        else { this.cursors = [this.cur(l, c)]; this.cursors[0].dir = 1; const k = this.cursors[0]; k.al = l; k.ac = c; }
        this.closeAc(); this.lastGroup = null; this.render(); this.focus();
        const mv = ev => { const L = Math.max(0, Math.min(this.lines.length - 1, Math.floor((ev.clientY - r.top - 4 + this.sc.scrollTop - this.sc.scrollTop) / 20))); const p = this.primary; p.l = L; p.c = this.colAt(L, ev.clientX - r.left); this.render(); };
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
        if (ctrl && k.toLowerCase() === 'o') { stop(); this.ghost.ow = !this.ghost.ow; W.toast('snippet overlay: ' + (this.ghost.ow ? '덮어쓰기' : '끼워 넣기')); return this.render(); }
      }
      // index-based clipboards: Ctrl+Shift+C store, Ctrl+Shift+1..0 paste
      if (ctrl && shift && k.toLowerCase() === 'c') { stop(); return W.clipPush(this.selectedText()); }
      if (ctrl && shift && /^Digit\d$/.test(e.code)) { stop(); const n = +e.code.slice(5), t = W.clip[(n + 9) % 10]; if (t == null) return W.toast('clipboard ' + n + ' is empty'); return this.apply((c, s, o) => s ? { from: s[0], to: s[1], ins: t, caret: t.length } : { from: o, to: o, ins: t, caret: t.length }, 'edit'); }
      if (ctrl && shift && k.toLowerCase() === 'm') { stop(); return W.apps.templates({ editor: this }); }
      if (ctrl && k.toLowerCase() === 'b') { stop(); return this.branch(); }
      if (ctrl && alt && (k === 'ArrowUp' || k === 'ArrowDown')) { stop(); return this.addCursorVertical(k === 'ArrowUp' ? -1 : 1); }
      if (alt && k.toLowerCase() === 'r') { stop(); const t = ctrl ? this.cursors : [this.primary]; const d = -this.primary.dir; for (const c of t) c.dir = d; W.toast((ctrl ? '모든 커서' : '현재 커서') + ': ' + (d > 0 ? '순방향' : '역방향') + ' 입력'); return this.render(); }
      if (k === 'Insert') { stop(); const t = alt ? [this.primary] : this.cursors; const v = !this.primary.ow; for (const c of t) c.ow = v; W.toast((alt ? '현재 커서' : '모든 커서') + ': ' + (v ? '덮어쓰기' : '삽입')); return this.render(); }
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

  /* ================= small markdown renderer (preview) ================= */
  function markdown(src) {
    const inline = s => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/\*([^*]+)\*/g, '<i>$1</i>')
      .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
    const out = []; let list = null, code = null;
    for (const line of String(src).split('\n')) {
      if (code != null) { if (/^```/.test(line)) { out.push('<pre>' + esc(code.join('\n')) + '</pre>'); code = null; } else code.push(line); continue; }
      if (/^```/.test(line)) { code = []; continue; }
      const h = /^(#{1,6})\s+(.*)$/.exec(line), li = /^\s*[-*]\s+(.*)$/.exec(line);
      if (li) { if (!list) { out.push('<ul>'); list = true; } out.push('<li>' + inline(li[1]) + '</li>'); continue; }
      if (list) { out.push('</ul>'); list = null; }
      if (h) out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`);
      else if (/^>\s?/.test(line)) out.push('<blockquote>' + inline(line.replace(/^>\s?/, '')) + '</blockquote>');
      else if (line.trim()) out.push('<p>' + inline(line) + '</p>');
    }
    if (list) out.push('</ul>'); if (code) out.push('<pre>' + esc(code.join('\n')) + '</pre>');
    return out.join('\n');
  }
  W.markdown = markdown;

  /* ================= canvas entry preview (state .sbml -> picture) ================= */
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

  /* ================= entry / scratch editor window ================= */
  const TEXTUAL = ['text', 'markdown', 'xml', 'data'];
  W.apps.editor = async function (opts) {
    opts = opts || {};
    const meta = opts.eid ? W.entry(opts.eid) : null;
    const title = meta ? `${meta.name}.${meta.ext}` : 'scratch';
    const win = WM.open({ title: (meta ? '' : '✎ ') + title, icon: meta ? iconOf(meta.type) : '✎', width: 860, height: 560 });
    const state = { base: null, meta, ed: null };
    const box = $('div', 'vfill'); win.body.append(box);
    const tb = $('div', 'toolbar'), main = $('div', 'grow'), status = $('div', 'statusbar');
    box.append(tb, main, status);
    const B = (label, fn, title) => { const b = $('button', '', esc(label)); if (title) b.title = title; b.onclick = fn; tb.append(b); return b; };
    const sep = () => tb.append($('span', 'sep'));

    async function load(version) {
      if (!meta) return { body: opts.text || '', stamp: 0, version: 0 };
      const r = await W.wsApi('GET', `/entries/${meta.id}${version != null ? '?version=' + version : ''}`);
      state.meta = r.meta;
      return { body: r.body, stamp: r.meta.stamp, version: r.version, head: r.meta.head, latest: r.meta.latest };
    }
    const dirty = () => state.ed && state.base && state.ed.getText() !== state.base.body;
    const setStatus = () => {
      const m = state.meta, ed = state.ed, p = ed && ed.primary;
      status.innerHTML = [ed ? `Ln ${p.l + 1}, Col ${p.c + 1}` : '', ed ? `${ed.cursors.length} cursor${ed.cursors.length > 1 ? 's' : ''}` : '',
        ed ? (p.dir > 0 ? '→ forward' : '← reverse') + (p.ow ? ' · overwrite' : ' · insert') : '', ed && ed.ghost ? 'snippet overlay ' + (ed.ghost.ow ? '(overwrite)' : '(insert)') : '',
        m ? `version ${m.head}/${m.latest} · stamp ${m.stamp}` : 'not saved (scratch)', dirty() ? '<b>● uncommitted</b>' : ''].filter(Boolean).join(' · ');
    };
    async function commit() {
      if (!meta) return saveScratchAs();
      if (!dirty()) return W.toast('바뀐 내용이 없습니다');
      const msg = await W.ask('커밋', '커밋 메시지 (선택)', '');
      if (msg === null) return;
      try { const r = await W.commit(meta.id, state.base, state.ed.getText(), msg); W.toast(`committed version ${r.version} (+${r.stats.add} −${r.stats.del})`); await reload(); }
      catch (e) { W.toast('커밋 실패: ' + e.message, 5000); }
    }
    async function saveScratchAs() {
      const v = await W.form('엔트리로 저장', [{ name: 'name', label: '이름', value: 'untitled' }, { name: 'ext', label: '확장자', value: 'txt' }, { name: 'folder', label: '폴더', type: 'select', options: W.listing.folders.map(f => ({ value: f.id, label: folderPath(f.id) })) }], '저장');
      if (!v) return;
      try { const type = v.ext === 'md' ? 'markdown' : ['xml', 'html', 'htm', 'svg'].includes(v.ext) ? 'xml' : 'text'; const m = await W.wsApi('POST', '/entries', { folder: v.folder, type, name: v.name, ext: v.ext, body: state.ed.getText() }); await W.refresh(); WM.close(win); W.apps.editor({ eid: m.id }); }
      catch (e) { W.toast(e.message, 5000); }
    }
    async function reload(version) {
      state.base = await load(version);
      if (state.ed) { state.ed.setText(state.base.body, true); state.ed.readOnly = version != null && version !== state.base.head; }
      setStatus();
    }
    const snippetList = () => state.snips || [];
    W.wsApi('GET', '/snippets').then(a => Promise.all([a, W.wsApi('GET', '/snippets?store=' + (W.INST || 'root')).catch(() => [])])).then(([a, b]) => { state.snips = a.concat(b).filter(s => s.type === 'text'); renderSide(); }).catch(() => {});

    state.base = await load();
    const type = meta ? meta.type : 'text';
    if (!meta || TEXTUAL.includes(type)) {
      // text editor + side panel
      const split = $('div', 'hsplit'); main.append(split);
      const edHost = $('div'); edHost.style.cssText = 'flex:1;min-width:0;position:relative';
      const side = $('div', 'side'); split.append(edHost, side);
      const ed = state.ed = new TextEditor(edHost, state.base.body, { ext: meta ? meta.ext : 'txt', snippets: snippetList, onChange: () => { setStatus(); renderSide(); }, onCursor: setStatus, onSave: commit });
      W.editors.add(ed); win.onClose = () => { W.editors.delete(ed); if (dirty() && !confirm('커밋하지 않은 변경이 있습니다. 닫을까요?')) return false; };
      setTimeout(() => ed.focus(), 0);
      B(meta ? '⬆ Commit' : '💾 Save as entry', commit, 'Ctrl+S');
      if (meta) {
        B('⟳ Reload', () => reload()); B('🕘 History', () => W.apps.history(meta.id, reloadFromHistory));
        B('◀ undo', () => headStep(-1), 'undo the last commit (moves the head)'); B('▶ redo', () => headStep(1), 'redo a commit');
        B('⇩ diff', () => location.assign(`/wspc/api/ws/${W.ws}/entries/${meta.id}/diff`), 'share the last change as an .sbml diff');
      }
      sep();
      B('⎇ Branch', () => ed.branch(), 'Ctrl+B: branch the selected lines in place');
      B('✂ Snippet…', async () => { const s = snippetList(); if (!s.length) return W.toast('텍스트 스니펫이 없습니다 (Snippets 앱에서 만들 수 있습니다)'); WM.menu(innerWidth / 2 - 100, innerHeight / 3, s.map(x => ({ label: x.name, fn: () => ed.startGhost(x.text) })), 'snippet overlay'); });
      B('⟨⟩ Template', () => W.apps.templates({ editor: ed }), 'Ctrl+Shift+M');
      B('⇄ Convert', () => W.apps.convert({ text: ed.selectedText() || ed.getText() }));
      B('☁', () => W.apps.cloud({ text: ed.getText() }), 'word cloud of this text');
      B('⬡', () => W.apps.diagram({ text: ed.getText() }), 'diagram / knowledge graph of this text');
      if (meta && (meta.ext === 'md' || meta.ext === 'html' || meta.ext === 'htm')) B('👁 Preview', () => preview(meta.ext));
      sep();
      B('?', () => help());
      function renderSide() {
        side.innerHTML = '';
        side.append($('h4', '', 'branches (in-place diff)'));
        if (!ed.branches.length) side.append($('div', 'item muted', '선택한 줄에서 Ctrl+B'));
        for (const b of ed.branches) {
          const d = $('div', 'pad'); d.style.borderBottom = '1px dotted #ddd';
          d.append($('div', '', `<b>lines ${b.start + 1}–${b.end + 1}</b>`));
          b.variants.forEach((_, k) => { const x = $('button', 'btn', esc(b.names[k])); if (k === b.active) x.style.background = '#cfe0ff'; x.onclick = () => ed.switchVariant(b, k); d.append(x, ' '); });
          const add = $('button', 'btn', '+'); add.title = 'new variant from this one'; add.onclick = () => ed.addVariant(b);
          const drop = $('button', 'btn', 'keep ✓'); drop.title = 'keep the active variant, end the branch'; drop.onclick = () => ed.dropBranch(b);
          d.append(add, ' ', drop); side.append(d);
        }
        side.append($('h4', '', 'clipboards (Ctrl+Shift+N)'));
        W.clip.forEach((c, i) => { const it = $('div', 'item mono', `<b>${(i + 1) % 10}</b> ${esc(c.slice(0, 60))}`); it.onclick = () => { ed.apply((k, s, o) => s ? { from: s[0], to: s[1], ins: c, caret: c.length } : { from: o, to: o, ins: c, caret: c.length }, 'edit'); ed.focus(); }; side.append(it); });
        if (!W.clip.length) side.append($('div', 'item muted', '선택 후 Ctrl+Shift+C'));
        side.append($('h4', '', 'text snippets'));
        for (const s of snippetList()) { const it = $('div', 'item', `✂ ${esc(s.name)} <span class="muted">${esc(s.store)}</span>`); it.onclick = () => ed.startGhost(s.text); side.append(it); }
      }
      W.listeners.push(x => { if (x === 'clip') renderSide(); });
      renderSide();
    } else await viewer(type);
    setStatus();

    async function reloadFromHistory(v) { await reload(v); }
    async function headStep(d) {
      const m = state.meta, to = m.head + d;
      if (to < 0 || to > m.latest) return W.toast(d < 0 ? '더 되돌릴 커밋이 없습니다' : '다시 실행할 커밋이 없습니다');
      if (dirty() && !confirm('커밋하지 않은 변경을 버리고 이동할까요?')) return;
      try { await W.moveHead(m.id, m.stamp, to); await reload(); W.toast(`head → version ${to}`); } catch (e) { W.toast(e.message, 5000); }
    }
    function preview(ext) {
      const pw = WM.open({ title: `preview · ${title}`, icon: '👁', width: 620, height: 520 });
      const upd = () => {
        const t = state.ed.getText();
        if (ext === 'md') pw.body.innerHTML = `<div class="pad">${markdown(t)}</div>`;
        else { pw.body.innerHTML = ''; const f = $('iframe'); f.sandbox = ''; f.style.cssText = 'border:0;width:100%;height:100%'; f.srcdoc = t; pw.body.append(f); }
      };
      upd(); const iv = setInterval(() => { if (!document.body.contains(pw.el)) clearInterval(iv); else upd(); }, 1500);
    }
    function help() {
      const h = WM.open({ title: 'editor keys', icon: '?', width: 520, height: 460 });
      h.body.innerHTML = `<div class="pad"><table class="grid">${[
        ['Alt+click / Ctrl+Alt+↑↓', '커서 추가 (다중 커서)'], ['Ctrl+D', '다음 같은 단어에 커서 추가'], ['Esc', '커서 하나로'],
        ['Alt+R / Ctrl+Alt+R', '현재 커서 / 모든 커서 입력 방향 전환 (순방향 ↔ 역방향)'], ['Insert / Alt+Insert', '모든 커서 / 현재 커서 덮어쓰기 토글'],
        ['Tab · Enter (목록)', '자동완성 선택 (키워드, 문서 안 심볼, 스니펫)'], ['Ctrl+Shift+C', '선택을 클립보드 1번에 (기존 것은 한 칸씩 뒤로)'],
        ['Ctrl+Shift+1…0', '클립보드 n번 붙여넣기'], ['Ctrl+B', '선택한 줄을 제자리 분기 (변형 전환은 사이드 패널)'], ['Ctrl+Shift+M', '마크업 템플릿 변환'],
        ['스니펫 오버레이', '아직 덮어쓰지 않은 부분만 회색으로 보임 · Tab 완성 · Ctrl+O 덮어쓰기/끼워넣기 · Esc 닫기'], ['Ctrl+Z / Ctrl+Y', '편집 되돌리기 (세션 안)'],
        ['◀ undo / ▶ redo', '커밋 단위 되돌리기 / 다시 실행 (head 이동도 커밋)'], ['Ctrl+S', '커밋'],
      ].map(([a, b]) => `<tr><td class="mono">${a}</td><td>${b}</td></tr>`).join('')}</table></div>`;
    }

    /* ---------- viewers for the other entry types ---------- */
    async function viewer(type) {
      const m = state.meta, rawUrl = v => `/wspc/api/ws/${W.ws}/entries/${m.id}/raw${v != null ? '?version=' + v : ''}&t=${m.stamp}`.replace('raw&', 'raw?');
      B('🕘 History', () => W.apps.history(m.id, async v => { await reload(v); render(); }));
      B('◀ undo', () => headStep(-1)); B('▶ redo', () => headStep(1));
      const area = $('div', 'pad'); main.append(area);
      const replaceFile = async (accept) => {
        const v = await W.form('새 파일로 교체', [{ name: 'file', label: '파일', type: 'file', accept }, { name: 'msg', label: '커밋 메시지', value: '' }], '커밋');
        if (!v || !v.file) return;
        const b64 = await fileB64(v.file);
        try { await W.commit(m.id, state.base, b64, v.msg); await reload(); render(); W.toast('committed'); } catch (e) { W.toast(e.message, 5000); }
      };
      const commitBody = async (body, msg) => { try { await W.commit(m.id, state.base, body, msg); await reload(); render(); W.toast('committed'); } catch (e) { W.toast(e.message, 5000); } };
      async function render() {
        area.innerHTML = '';
        if (type === 'image') { const img = $('img'); img.src = rawUrl(); img.style.maxWidth = '100%'; area.append(img); }
        else if (type === 'pdf') { const f = $('iframe'); f.src = rawUrl(); f.style.cssText = 'width:100%;height:calc(100% - 10px);min-height:420px;border:1px solid #ccd'; area.append(f); }
        else if (type === 'comment') {
          const d = JSON.parse(state.base.body), inp = $('input'); inp.value = d.text; inp.style.cssText = 'width:100%;padding:6px;font-size:15px';
          const ok = $('button', 'btn', '커밋'); ok.onclick = () => commitBody(JSON.stringify({ format: 'skbd', version: 1, kind: 'comment', text: inp.value.replace(/[\r\n]+/g, ' ') }), 'comment');
          area.append($('div', 'muted', '코멘트는 한 줄입니다'), inp, $('div', '', '<br>'), ok);
        } else if (type === 'link') {
          const l = SBExchange.parseXML(state.base.body).children.find(c => c.name === 'link').attrs;
          const v = $('div', 'dialog', `<label>이름<input name="t"></label><label>URL<input name="u"></label>`);
          v.querySelector('[name=t]').value = l.name || ''; v.querySelector('[name=u]').value = l.url || '';
          const open = $('button', 'btn', '열기 ↗'); open.onclick = () => window.open(l.url, '_blank', 'noopener');
          const ok = $('button', 'btn', '커밋'); ok.onclick = () => { const t = v.querySelector('[name=t]').value, u = v.querySelector('[name=u]').value; commitBody(`<?xml version="1.0" encoding="UTF-8"?>\n<sbml format="sbml" version="1" kind="link">\n  <link url="${esc(u)}" name="${esc(t)}"/>\n</sbml>\n`, 'link'); };
          area.append(v, open, ' ', ok);
        } else if (type === 'entryref' || type === 'folderref') {
          const r = SBExchange.parseXML(state.base.body).children.find(c => c.name === 'ref').attrs;
          area.append($('div', '', `<p><b>${esc(r.name || '')}</b></p><p class="mono">workspace ${esc(r.workspace || W.ws)} · ${type === 'entryref' ? 'entry ' + esc(r.entry) : 'folder ' + esc(r.folder)}</p>`));
          const go = $('button', 'btn', '대상 열기'); go.onclick = async () => {
            if ((r.workspace || W.ws) !== W.ws) { await W.useWorkspace(r.workspace); }
            if (type === 'entryref') { if (!W.entry(r.entry)) return W.toast('대상 엔트리를 찾을 수 없거나 범위 밖입니다'); W.apps.editor({ eid: r.entry }); }
            else W.apps.explorer({ folder: r.folder });
          };
          area.append(go);
        } else if (type === 'canvas') {
          const cv = $('canvas'); cv.style.cssText = 'max-width:100%;border:1px solid #ccd;background:#fff';
          const info = $('div', 'muted');
          const pad = $('button', 'btn', '✎ 패드에서 편집'), back = $('button', 'btn', '⬆ 패드 상태를 커밋'), fresh = $('button', 'btn', '⟲ 패드 사본 새로 만들기');
          const openPad = async f => { try { const r = await W.wsApi('POST', `/entries/${m.id}/pad`, { fresh: f }); window.open(`${W.INST ? '/' + W.INST : ''}/?canvas=${encodeURIComponent(r.canvas)}`, '_blank'); W.toast(`pad canvas ${r.canvas}: 편집하고 커밋한 뒤, 여기서 "패드 상태를 커밋"`); } catch (e) { W.toast(e.message, 5000); } };
          pad.onclick = () => openPad(false); fresh.onclick = () => openPad(true);
          back.onclick = async () => {
            try {
              const ap = await W.wsApi('POST', `/entries/${m.id}/approval`, { stamp: state.base.stamp });
              const r = await W.wsApi('POST', `/entries/${m.id}/from-pad`, { approval: ap.approval, stamp: state.base.stamp });
              await W.refresh(); await reload(); render(); W.toast(`committed version ${r.version} (+${r.stats.add} −${r.stats.del} lines of .sbml)`);
            } catch (e) { W.toast(e.message, 5000); }
          };
          area.append($('div', 'toolbar', ''), cv, info);
          area.firstChild.append(pad, back, fresh);
          try { const d = await drawCanvasDoc(cv, state.base.body); info.textContent = `${d.canvas.base.size.w}×${d.canvas.base.size.h} · ${d.canvas.base.order.length} segments · state version ${state.meta.head}`; } catch (e) { info.textContent = 'cannot draw: ' + e.message; }
        }
        if (type === 'image') { const b = $('button', 'btn', '이미지 교체…'); b.onclick = () => replaceFile('image/png,image/jpeg,image/webp'); area.append($('div', '', '<br>'), b); }
        if (type === 'pdf') { const b = $('button', 'btn', 'PDF 교체…'); b.onclick = () => replaceFile('application/pdf'); area.prepend(b); }
        setStatus();
      }
      await render();
    }
    return win;
  };
  W.apps.history = async function (eid, onPick) {
    const meta = W.entry(eid);
    const win = WM.open({ title: `history · ${meta ? meta.name : eid}`, icon: '🕘', width: 720, height: 460 });
    const box = $('div', 'vfill'); win.body.append(box);
    const tb = $('div', 'toolbar'), split = $('div', 'grow hsplit'); box.append(tb, split);
    const list = $('div'); list.style.cssText = 'width:52%;overflow:auto;border-right:1px solid #ddd';
    const view = $('pre', 'mono pad'); view.style.cssText = 'flex:1;margin:0;overflow:auto;font-size:12px';
    split.append(list, view);
    let data, picked = null;
    async function load() {
      data = await W.wsApi('GET', `/entries/${eid}/versions`);
      list.innerHTML = `<table class="grid"><tr><th>v</th><th>when</th><th>by</th><th>message</th><th>±</th></tr>${data.versions.slice().reverse().map(v => `<tr data-n="${v.n}" class="${v.n === picked ? 'sel' : ''}"><td>${v.n}${v.n === data.head ? ' ●' : ''}</td><td>${new Date(v.at).toLocaleString()}</td><td>${esc(v.by || '')}</td><td>${esc(v.message || '')}</td><td>${v.stats ? (v.stats.replaced ? 'file' : `+${v.stats.add} −${v.stats.del}`) : ''}</td></tr>`).join('')}</table>`;
    }
    list.onclick = async e => {
      const tr = e.target.closest('tr[data-n]'); if (!tr) return;
      picked = +tr.dataset.n; await load();
      const t = await (await W.wsApi('GET', `/entries/${eid}/diff?from=${Math.max(0, picked - 1)}&to=${picked}`, null, true)).text();
      const d = SBDiff.fromSBML(t);
      view.innerHTML = d.replace != null ? '(binary file replaced)' : d.hunks.map(h => `<span style="color:#888">@@ line ${h.at + 1}</span>\n` + h.del.map(l => `<span style="background:#ffe3e3">- ${esc(l)}</span>`).join('\n') + (h.del.length ? '\n' : '') + h.add.map(l => `<span style="background:#e3ffe8">+ ${esc(l)}</span>`).join('\n')).join('\n') || '(no change)';
    };
    const B = (l, fn) => { const b = $('button', '', esc(l)); b.onclick = fn; tb.append(b); };
    B('이 버전 보기', () => { if (picked == null) return W.toast('버전을 고르세요'); if (onPick) onPick(picked); });
    B('head를 여기로 (커밋 단위 undo/redo)', async () => { if (picked == null) return; try { await W.moveHead(eid, data.stamp, picked); await load(); if (onPick) onPick(); W.toast('head → ' + picked); } catch (e) { W.toast(e.message, 5000); } });
    B('⇩ .sbml diff', () => { if (picked == null) return; location.assign(`/wspc/api/ws/${W.ws}/entries/${eid}/diff?from=${Math.max(0, picked - 1)}&to=${picked}`); });
    B('⟳', load);
    await load();
    return win;
  };

  function iconOf(t) { return { text: '📄', markdown: '📝', xml: '⟨⟩', canvas: '🖌', data: '🗃', pdf: '📕', image: '🖼', entryref: '↪', folderref: '📁↪', link: '🔗', comment: '💬' }[t] || '▢'; }
  function folderPath(fid) { const out = []; for (let f = W.folder(fid), n = 0; f && n < 50; f = f.parent ? W.folder(f.parent) : null, n++) out.unshift(f.name); return out.join(' / '); }
  function fileB64(file) { return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = rej; r.readAsDataURL(file); }); }
  Object.assign(W, { iconOf, folderPath, fileB64 });
})(window);
