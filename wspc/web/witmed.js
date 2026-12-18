/* witmed — windowed-input text mode editor (a component of the sboard solution, part of wspc-web)
 * An upgraded line editor with a full text-mode interface (a grid of character cells, a status line), syntax highlighting
 * (wspc/web/syntax.js: built-in rules, extended by rule files in XML or JSON) and colour themes. Files are the wspc-web
 * text entries (text, markdown, xml, data), named by path ("/folder/name.ext"); saving a file commits its entry.
 *
 * Modal editing:
 *   navigation mode   hjkl / arrows, 0 (first character) and - (last character); w windowed mode, d delete mode,
 *                     m duplicate mode; e line wrapping on / off (display only), r the last navigation again a number
 *                     of times (asked on the status line), u undo, U redo (a diff stack without branches), O open a file
 *                     (its path), N a new file (a scratch buffer), Q quit; t / T colour theme / dark-light, ? keys
 *   windowed mode     a window at the cursor (its top-left corner, or another corner when the screen edge is near), active at once,
 *     active          free input; Ctrl+p/n/f/b/a/e move (previous / next row, forward / back a column, line start / end);
 *                     the escape pattern alone on a line + Enter removes that line and lets the window out to standby;
 *                     completion from the keyword history buffer (words typed in this session + the words within 1 kB
 *                     around the cursor; a word is a run of word characters, see isWordAt): none chosen at first, Tab the previous
 *                     suggestion, Enter the next, Backspace types the chosen one (before Tab / Enter chose one, Backspace
 *                     deletes as usual); Shift+Enter or Mod(Ctrl/Alt/Super)+Enter a new line past it; Esc hides the list
 *     standby         one-stroke keys i a f r b d s l p e c D S O N Q (below); arrows, 0 and - still move the document cursor;
 *                     f (chained search) moves the cursor to what it finds and hides the window until Esc or Shift+F
 *                     (shown again at the cursor), hjkl 0 - moving the cursor meanwhile; it does not wrap around
 *   delete mode       x or d marks / unmarks the current line, Enter deletes the marked lines (one undo step), q / Esc leaves
 *   duplicate mode    r cursor markers (any number), s / d the src / dst marker (one pair, at line starts: the range is
 *                     the lines from one to the other, each line's start a marker, placed again as the range changes);
 *                     w a window (only with a marker) whose i / a put its text at every marker and whose r / b delete
 *                     at every marker (nothing kept in the window; inside the range only, when there is one); the cursor
 *                     only places markers; closing the window comes back here, q goes to navigation mode
 *   A prompt the window needs (K, a snippet name, the settings, the file name, the path) takes the window's top row while
 *   it is asked and gives it back afterwards; in navigation mode a prompt takes the status line.
 * The key button bar, always shown (top of the window, or bottom / right / left; scrolls; at its two ends a page scroll
 * button and a position button) shows the keys of the state: navigation w e r d m u U hjkl0-, delete x d q Enter hjkl0-,
 * duplicate r s d w q hjkl0-, standby i a f r b d s p e c l q n o and a one-shot Shift, the chained search f Shift+F
 * hjkl0-, the active window and a prompt the switch between key code mode (keys typed straight in) and text field mode
 * (a text field at the top: a touch keyboard types there as in any field; Enter puts the line in the window, or answers
 * the prompt), Tab, Enter, Mod+Enter, Backspace, Esc, the arrows, Ctrl+A and Ctrl+E.
 * One cell's geometry comes from an invisible run of 320 characters on the screen, measured again when the window's size
 * changes and at a render 400 ms after the last time.
 * The model (Model) is DOM-free and runs in node (test/witmed.test.js); W.apps.witmed draws it and talks to the server.
 */
(function (root) {
  'use strict';
  const W = root.WSPC;
  const TEXTUAL = ['text', 'markdown', 'xml', 'data'];
  const DEFAULTS = { w: 40, h: 8, esc: '.' };
  const LIMITS = { wMin: 4, wMax: 240, hMin: 1, hMax: 120 };

  /* ---------- character cells: wide (East Asian, emoji) characters take two, a tab four ---------- */
  const WIDE = /^(?:[ᄀ-ᅟ⌚⌛〈〉⺀-〾ぁ-㏿㐀-䶿一-鿿ꀀ-꓏ꥠ-꥿가-힣豈-﫿︐-︙︰-﹯＀-｠￠-￦]|[\ud83c-\ud83e][\udc00-\udfff]|[\ud840-\ud87f][\udc00-\udfff])$/;
  const TAB = 4;
  const cellW = ch => ch === '\t' ? TAB : WIDE.test(ch) ? 2 : 1;
  const cells = s => { let n = 0; for (const ch of String(s)) n += cellW(ch); return n; };
  /** the UTF-16 index of line s whose cell column is nearest to (not past) cell x */
  function indexAtCell(s, x) { let n = 0, i = 0; for (const ch of s) { const w = cellW(ch); if (n + w > x) break; n += w; i += ch.length; } return i; }
  const nextIdx = (s, i) => i >= s.length ? s.length : i + (/[\ud800-\udbff]/.test(s[i]) && /[\udc00-\udfff]/.test(s[i + 1] || '') ? 2 : 1);
  const prevIdx = (s, i) => i <= 0 ? 0 : i - (/[\udc00-\udfff]/.test(s[i - 1]) && /[\ud800-\udbff]/.test(s[i - 2] || '') ? 2 : 1);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  /* ---------- window settings: "<cols>x<rows> <escape pattern>" ---------- */
  function parseSettings(s, prev) {
    prev = prev || DEFAULTS;
    const m = /^\s*(\d{1,3})\s*[xX×*]\s*(\d{1,3})(?:\s+(\S+))?\s*$/.exec(String(s == null ? '' : s));
    if (!m) return null;
    return { w: clamp(+m[1], LIMITS.wMin, LIMITS.wMax), h: clamp(+m[2], LIMITS.hMin, LIMITS.hMax), esc: m[3] || prev.esc || DEFAULTS.esc };
  }
  const fmtSettings = s => `${s.w}x${s.h} ${s.esc}`;

  /**
   * Where a window of W×H cells goes for the cursor cell (row, col) on a screen of rows×cols cells: its top-left corner
   * on the cursor, or — when there is no room below or to the right — the bottom and/or right corner on it (the side with
   * more room wins when neither fits); clamped to the screen. -> { top, left, corner: 'tl' | 'tr' | 'bl' | 'br' }
   */
  function place(row, col, Wd, Ht, rows, cols) {
    let top = row, left = col, v = 't', h = 'l';
    if (row + Ht > rows && (row - Ht + 1 >= 0 || row > rows - 1 - row)) { top = row - Ht + 1; v = 'b'; }
    if (col + Wd > cols && (col - Wd + 1 >= 0 || col > cols - 1 - col)) { left = col - Wd + 1; h = 'r'; }
    return { top: clamp(top, 0, Math.max(0, rows - Ht)), left: clamp(left, 0, Math.max(0, cols - Wd)), corner: v + h };
  }

  /* ---------- words: a word is a run of the characters that make up words — letters of any script (ASCII A–Z a–z,
     Hangul, kana, CJK, Cyrillic, …) with their combining marks, digits and _ ; everything else (spaces, punctuation,
     symbols) splits them ---------- */
  const WCH = '[\\p{L}\\p{M}\\p{N}_]';
  const WORDS = new RegExp(WCH + '+', 'gu');
  const WORD_END = new RegExp(WCH + '+$', 'u');
  const WORD_ONE = new RegExp('^' + WCH + '$', 'u');
  /** whether the UTF-16 unit at i belongs to a word character (the low half of a pair: its pair) */
  function isWordAt(text, i) {
    if (i < 0 || i >= text.length) return false;
    let c = text.codePointAt(i);
    if (c >= 0xdc00 && c <= 0xdfff && i > 0) c = text.codePointAt(i - 1);
    return WORD_ONE.test(String.fromCodePoint(c));
  }
  /** the word after the one that holds position pos-1 (the next word) -> { from, to } | null */
  function nextToken(text, pos) {
    let i = pos;
    while (i < text.length && isWordAt(text, i)) i++;
    while (i < text.length && !isWordAt(text, i)) i++;
    if (i >= text.length) return null;
    let j = i; while (j < text.length && isWordAt(text, j)) j++;
    return { from: i, to: j };
  }
  /** the first place at or after from where w stands as a whole word (not inside a longer one) -> index | -1 */
  function findWord(text, w, from) {
    for (let i = text.indexOf(w, from); i >= 0; i = text.indexOf(w, i + 1)) if (!isWordAt(text, i - 1) && !isWordAt(text, i + w.length)) return i;
    return -1;
  }

  /* ---------- keyword completion ---------- */
  const WORDS_LAST = new RegExp('(' + WCH + '+)[^\\p{L}\\p{M}\\p{N}_]*$', 'u'); // the last word, and what was typed after it
  const AC_MAX = 8, HIST_MAX = 500, AC_BYTES = 1024, UNDO_MAX = 1000;
  /** UTF-8 bytes of the UTF-16 unit at i (a surrogate pair: 2 + 2) */
  const u8 = (s, i) => { const c = s.charCodeAt(i); return c < 0x80 ? 1 : c < 0x800 ? 2 : c >= 0xd800 && c <= 0xdfff ? 2 : 3; };
  /** the text within n bytes (UTF-8) before and after offset o, without a word cut at either edge */
  function around(text, o, n) {
    let a = o, b = o, k = 0;
    while (a > 0 && k + u8(text, a - 1) <= n) { k += u8(text, a - 1); a--; }
    k = 0;
    while (b < text.length && k + u8(text, b) <= n) { k += u8(text, b); b++; }
    if (a > 0 && isWordAt(text, a - 1)) while (a < b && isWordAt(text, a)) a++;
    if (b < text.length && isWordAt(text, b)) while (b > a && isWordAt(text, b - 1)) b--;
    return text.slice(a, b);
  }
  /** one diff of the undo stack: what changed between a and b as one span -> { o, del, ins } | null (no change) */
  function textDiff(a, b) {
    if (a === b) return null;
    let p = 0; const n = Math.min(a.length, b.length);
    while (p < n && a[p] === b[p]) p++;
    let s = 0;
    while (s < n - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
    return { o: p, del: a.slice(p, a.length - s), ins: b.slice(p, b.length - s) };
  }
  /* ---------- workspace paths: "/" the root folder, "/a/b" a folder, "/a/b/name.ext" an entry ---------- */
  const normPath = p => '/' + String(p == null ? '' : p).split('/').map(s => s.trim()).filter(Boolean).join('/');
  /** a folder's path from the listing's folders ("/" for the root) */
  function folderPathOf(folders, fid) {
    const out = [];
    for (let f = folders.find(x => x.id === fid), n = 0; f && f.id !== 'root' && n < 1000; f = f.parent ? folders.find(x => x.id === f.parent) : null, n++) out.unshift(f.name);
    return '/' + out.join('/');
  }
  const entryPathOf = (folders, e) => normPath(folderPathOf(folders, e.folder) + '/' + e.name + (e.ext ? '.' + e.ext : ''));
  /** the folder at path p -> { id, … } | null */
  function folderByPath(folders, p) { p = normPath(p); return folders.find(f => folderPathOf(folders, f.id) === p) || (p === '/' ? { id: 'root' } : null); }
  /** the entry at path p (of one of types, when given) -> entry | null */
  function entryByPath(listing, p, types) { p = normPath(p); return listing.entries.find(e => (!types || types.includes(e.type)) && entryPathOf(listing.folders, e) === p) || null; }
  /** the session's keyword history (words typed into a window), shared by the witmed windows of the page; latest last */
  const HISTORY = [];
  /** the words of text, most frequent first (ties: first seen first), each at least two characters */
  function wordList(text) {
    const n = new Map();
    for (const m of String(text).matchAll(WORDS)) if (m[0].length > 1) n.set(m[0], (n.get(m[0]) || 0) + 1);
    return [...n.keys()].sort((a, b) => n.get(b) - n.get(a));
  }
  /** the completions of prefix: history words (latest first) then document words, longer than the prefix -> [word] */
  function suggestions(prefix, history, docWords, max) {
    const out = [], seen = new Set(), add = x => { if (x.length > prefix.length && x.startsWith(prefix) && !seen.has(x)) { seen.add(x); out.push(x); } };
    for (let i = history.length - 1; i >= 0 && out.length < (max || AC_MAX); i--) add(history[i]);
    for (const x of docWords) { if (out.length >= (max || AC_MAX)) break; add(x); }
    return out;
  }

  /* ================= the editing model ================= */
  class Model {
    /** o: { name, ext, eid, host, view: { rows, cols, gutter }, settings: { w, h, esc } }
     *  host (all optional, may return promises): snippets() -> [{ name, text, store }], saveSnippet(name, text),
     *  deleteSnippet(snippet), commit(text, message) -> { version }, saveAs(name, ext, text, folderPath) -> { name, ext, eid } | null,
     *  folders() -> [folder path], here() -> the open file's folder path, paths() -> [file path], open(path) -> { text, name, ext, eid } | null,
     *  reset() (a new scratch buffer), quit(), asked() (a prompt is up: draw it), saveSettings(settings), saveWrap(on), theme(), dark(), help();
     *  wrap: lines wrapped on the screen; history: the keyword history array (default: the page's) */
    constructor(text, o) {
      o = o || {};
      this.host = o.host || {};
      this.view = Object.assign({ rows: 24, cols: 80, gutter: 0 }, o.view);
      this.settings = Object.assign({}, DEFAULTS, o.settings);
      this.history = o.history || HISTORY; this.wrap = !!o.wrap; this.noAc = false; this.rev = 0;
      this.load(text, o);
    }
    /** a file's text (o: { name, ext, eid }) in place of what was there: the cursor at the start, navigation mode, no undo */
    load(text, o) {
      o = o || {};
      this.lines = String(text == null ? '' : text).replace(/\r\n?/g, '\n').split('\n');
      this.base = this.getText();
      this.name = o.name || ''; this.ext = o.ext || 'txt'; this.eid = o.eid || null;
      this.cur = { l: 0, c: 0 }; this.wantX = null;
      this.top = 0; this.left = 0;
      this.mode = 'nav'; this.win = null; this.prompt = null; this.menu = null; this.mark = null; this.chain = null;
      this.msg = ''; this.undoStack = []; this.redoStack = []; this.pending = null;
      this.ac = null; this.acOff = false; this.docW = null; this.docWKey = null;
      this.last = null;
      this.del = null; // delete mode: the marked lines (a Set of line numbers)
      this.dup = null; // duplicate mode: { marks: [{ l, c }] cursor markers, src, dst: line numbers | null }
      this.changed();
    }
    /* ---------- text ---------- */
    getText() { return this.lines.join('\n'); }
    dirty() { return this.getText() !== this.base; }
    setText(t) { this.lines = String(t).split('\n'); this.clampCur(); this.changed(); }
    changed() { this.rev++; this.sealUndo(); }
    off(l, c) { let o = 0; for (let i = 0; i < l; i++) o += this.lines[i].length + 1; return o + c; }
    pos(o) { let l = 0; while (l < this.lines.length - 1 && o > this.lines[l].length) { o -= this.lines[l].length + 1; l++; } return { l, c: clamp(o, 0, this.lines[l].length) }; }
    offset() { return this.off(this.cur.l, this.cur.c); }
    clampCur() { this.cur.l = clamp(this.cur.l, 0, this.lines.length - 1); this.cur.c = clamp(this.cur.c, 0, this.lines[this.cur.l].length); }
    /* undo / redo: a diff stack without branches. pushUndo notes the text before an edit; the edit's changed() turns it
       into one diff { o, del, ins, c0, c1 } (the cursor before / after). A new edit clears the redo side. */
    pushUndo() { if (!this.pending) this.pending = { text: this.getText(), l: this.cur.l, c: this.cur.c }; }
    sealUndo() {
      const p = this.pending; if (!p) return;
      this.pending = null;
      const d = textDiff(p.text, this.getText()); if (!d) return;
      d.c0 = { l: p.l, c: p.c }; d.c1 = { l: this.cur.l, c: this.cur.c };
      this.undoStack.push(d); if (this.undoStack.length > UNDO_MAX) this.undoStack.shift();
      this.redoStack = [];
    }
    /** a diff applied forward (redo) or backward (undo) */
    applyDiff(d, back) {
      const t = this.getText(), cut = back ? d.ins : d.del, put = back ? d.del : d.ins;
      this.lines = (t.slice(0, d.o) + put + t.slice(d.o + cut.length)).split('\n');
      this.cur = Object.assign({}, back ? d.c0 : d.c1); this.clampCur(); this.wantX = null;
      this.rev++;
    }
    undo() { this.sealUndo(); const d = this.undoStack.pop(); if (!d) { this.msg = _t('되돌릴 것이 없습니다'); return; } this.applyDiff(d, true); this.redoStack.push(d); }
    redo() { this.sealUndo(); const d = this.redoStack.pop(); if (!d) { this.msg = _t('다시 할 것이 없습니다'); return; } this.applyDiff(d, false); this.undoStack.push(d); }
    /* ---------- the screen: document rows above one status row; the gutter (line numbers) on the left ---------- */
    docRows() { return Math.max(1, this.view.rows - 1); }
    textCols() { return Math.max(1, this.view.cols - this.view.gutter); }
    curCell() { return cells(this.lines[this.cur.l].slice(0, this.cur.c)); }
    /* line wrapping (display only): a line takes as many screen rows as its cells need, broken before the character
       that would not fit; the document, the cursor and hjkl stay on whole lines */
    /** the UTF-16 index each screen row of line l starts at ([0] when not wrapping) */
    wrapStarts(l) {
      const s = this.lines[l], out = [0];
      if (!this.wrap) return out;
      const TC = this.textCols(); let x = 0, i = 0;
      for (const ch of s) { const w = cellW(ch); if (x + w > TC && x > 0) { out.push(i); x = 0; } x += w; i += ch.length; }
      return out;
    }
    rowsOf(l) { return this.wrapStarts(l).length; }
    /** which screen row of its line the cursor is on -> { k, start } */
    curSub() { const st = this.wrapStarts(this.cur.l); let k = st.length - 1; while (k > 0 && st[k] > this.cur.c) k--; return { k, start: st[k] }; }
    scroll() {
      const R = this.docRows(), C = this.textCols(), x = this.curCell();
      if (this.wrap) {
        this.left = 0;
        if (this.cur.l < this.top) { this.top = this.cur.l; return; }
        if (this.cur.l - this.top >= R) this.top = this.cur.l - R + 1; // each line takes a row at least
        let need = this.curSub().k + 1;
        for (let l = this.top; l < this.cur.l; l++) need += this.rowsOf(l);
        while (need > R && this.top < this.cur.l) { need -= this.rowsOf(this.top); this.top++; }
        return;
      }
      if (this.cur.l < this.top) this.top = this.cur.l; else if (this.cur.l >= this.top + R) this.top = this.cur.l - R + 1;
      if (x < this.left) this.left = Math.max(0, x - 4); else if (x >= this.left + C) this.left = x - C + 1 + Math.min(8, C >> 2);
    }
    /** the cursor's cell on the screen (after scrolling it into view) */
    cursorScreen() {
      this.scroll();
      if (!this.wrap) return { row: this.cur.l - this.top, col: this.view.gutter + this.curCell() - this.left };
      const sub = this.curSub(); let row = sub.k;
      for (let l = this.top; l < this.cur.l; l++) row += this.rowsOf(l);
      return { row, col: this.view.gutter + cells(this.lines[this.cur.l].slice(sub.start, this.cur.c)) };
    }
    /** the document rows on the screen, top to bottom -> [{ l, sub, start, end }] (UTF-16 range of line l) */
    visualRows() {
      this.scroll();
      const R = this.docRows(), out = [];
      for (let l = this.top; l < this.lines.length && out.length < R; l++) {
        const st = this.wrapStarts(l), n = this.lines[l].length;
        for (let k = 0; k < st.length && out.length < R; k++) out.push({ l, sub: k, start: st[k], end: k + 1 < st.length ? st[k + 1] : n });
      }
      return out;
    }
    /** the document position at screen row row, screen column x (the gutter included) -> { l, c } | null */
    posAt(row, x) {
      const vr = this.visualRows()[row]; if (!vr) return null;
      const s = this.lines[vr.l], cx = Math.max(0, x - this.view.gutter + (this.wrap ? 0 : this.left));
      let c = vr.start + indexAtCell(s.slice(vr.start, vr.end), cx);
      if (vr.end < s.length && c >= vr.end) c = prevIdx(s, vr.end); // past a wrapped row: its last character
      return { l: vr.l, c };
    }
    toggleWrap() {
      this.wrap = !this.wrap; this.left = 0;
      this.msg = this.wrap ? _t('줄 바꿈 켬') : _t('줄 바꿈 끔');
      if (this.host.saveWrap) this.host.saveWrap(this.wrap);
    }
    /* ---------- navigation (vi-style) ---------- */
    moveH(d) { const s = this.lines[this.cur.l]; this.cur.c = d < 0 ? prevIdx(s, this.cur.c) : nextIdx(s, this.cur.c); this.wantX = null; }
    moveV(d) {
      if (this.wantX == null) this.wantX = this.curCell();
      this.cur.l = clamp(this.cur.l + d, 0, this.lines.length - 1);
      this.cur.c = indexAtCell(this.lines[this.cur.l], this.wantX);
    }
    lineStart() { this.cur.c = 0; this.wantX = null; }
    lineEnd() { this.cur.c = this.lines[this.cur.l].length; this.wantX = null; }
    /** cursor keys shared by navigation mode and the window's standby (hjkl in navigation and while the chained search hides
     *  the window, not in standby: l is a standby key) */
    moveKey(k, vi) {
      if (k === 'ArrowLeft' || (vi && k === 'h')) this.moveH(-1);
      else if (k === 'ArrowRight' || (vi && k === 'l')) this.moveH(1);
      else if (k === 'ArrowDown' || (vi && k === 'j')) this.moveV(1);
      else if (k === 'ArrowUp' || (vi && k === 'k')) this.moveV(-1);
      else if (k === '0' || k === 'Home') this.lineStart();
      else if (k === '-' || k === 'End') this.lineEnd();
      else if (k === 'PageDown' || k === 'PageUp') this.moveV((k === 'PageUp' ? -1 : 1) * Math.max(1, this.docRows() - 1));
      else return false;
      return true;
    }
    /* ---------- the window ---------- */
    winText() { return this.win ? this.win.lines.join('\n') : ''; }
    winEmpty() { return !this.win || (this.win.lines.length === 1 && this.win.lines[0] === ''); }
    setWinText(t) { const w = this.win; w.lines = String(t).split('\n'); w.r = w.lines.length - 1; w.c = w.lines[w.r].length; }
    /** open a window at the cursor in state 'active' or 'standby', holding text */
    openWindow(state, text) {
      const p = this.cursorScreen();
      this.win = { state, lines: [''], r: 0, c: 0, scroll: 0, hs: 0, anchor: p, w: 0, h: 0, pos: null };
      if (text != null) this.setWinText(text);
      this.mode = 'window'; this.mark = null; this.chain = null; this.win.hidden = false;
      this.shape();
    }
    /** size and place the window from the settings and its anchor (the cursor cell it was opened at) */
    shape() {
      const w = this.win, s = this.settings, R = this.docRows(), C = this.view.cols;
      const Wd = Math.min(s.w + 2, C), Ht = Math.min(s.h + 2, R); // a one-cell frame around the content
      w.w = Math.max(1, Wd - 2); w.h = Math.max(1, Ht - 2); w.esc = s.esc;
      w.pos = place(w.anchor.row, w.anchor.col, Wd, Ht, R, C);
    }
    closeWindow() { this.win = null; this.mode = this.dup ? 'dup' : 'nav'; this.menu = null; this.mark = null; this.chain = null; } // a window of duplicate mode goes back to it
    /** keep the window's cursor in its view */
    winScroll() {
      const w = this.win; if (!w) return;
      if (w.r < w.scroll) w.scroll = w.r; else if (w.r >= w.scroll + w.h) w.scroll = w.r - w.h + 1;
      const x = cells(w.lines[w.r].slice(0, w.c));
      if (x < w.hs) w.hs = Math.max(0, x - 2); else if (x >= w.hs + w.w) w.hs = x - w.w + 1;
    }
    /* ---------- keyword completion in the active window ---------- */
    noteWord(x) {
      if (!x || x.length < 2) return;
      const h = this.history, i = h.lastIndexOf(x);
      if (i >= 0) h.splice(i, 1);
      h.push(x); if (h.length > HIST_MAX) h.splice(0, h.length - HIST_MAX);
    }
    noteWords(text) { for (const m of String(text).matchAll(WORDS)) this.noteWord(m[0]); }
    /** the word that ends at the window cursor ('' when the cursor is not right after a word) */
    acPrefix() { const w = this.win, m = WORD_END.exec(w.lines[w.r].slice(0, w.c)); return m ? m[0] : ''; }
    /** the document's words within 1 kB (UTF-8) before and after the document cursor */
    docWords() {
      const o = this.offset(), key = this.rev + ':' + o;
      if (this.docWKey !== key || !this.docW) { this.docW = wordList(around(this.getText(), o, AC_BYTES)); this.docWKey = key; }
      return this.docW;
    }
    /** the suggestion list for the active window -> { prefix, items, i (-1: none chosen) } | null; kept while the cursor stays */
    suggest() {
      const w = this.win;
      if (!w || w.state !== 'active' || this.prompt || this.menu || this.acOff || this.noAc) return (this.ac = null);
      const a = this.ac;
      if (a && a.r === w.r && a.c === w.c && a.line === w.lines[w.r]) return a;
      const prefix = this.acPrefix(), items = prefix ? suggestions(prefix, this.history, this.docWords()) : [];
      return (this.ac = items.length ? { prefix, items, i: -1, r: w.r, c: w.c, line: w.lines[w.r] } : null);
    }
    /** Backspace on a chosen suggestion: the rest of the word typed */
    acAccept() {
      const a = this.ac, x = a.items[a.i];
      this.winInsert(x.slice(a.prefix.length)); this.noteWord(x);
      this.acOff = true; // until the text changes again
    }
    /** a word finished by what was just typed goes into the history */
    noteTyped() { const w = this.win, s = w.lines[w.r].slice(0, w.c); if (WORD_END.test(s)) return; const m = WORDS_LAST.exec(s); if (m) this.noteWord(m[1]); }
    /* ---------- the key button bar ---------- */
    /**
     * The buttons for the state -> [{ key, label, mods? } | { action: 'shift' | 'input', on }]. shift: the bar's one-shot Shift is
     * on (standby: the capitals, e.g. Shift+D, Shift+S, Shift+Q / N / O). The active window and a prompt share the editing
     * keys (Mod+Enter: Ctrl); the snippet menu (not in the spec's list) gets what it needs to finish: ↑ ↓ Enter x Esc.
     */
    barKeys(shift) {
      const K = k => ({ key: k, label: k }), S = (key, label) => ({ key, label });
      const moves = ['h', 'j', 'k', 'l', '0', '-'].map(K);
      const edit = [{ action: 'input' }, S('Tab', 'Tab'), S('Enter', '⏎'), { key: 'Enter', label: 'Mod+⏎', mods: { ctrl: true } }, S('Backspace', '⌫'), S('Escape', 'Esc'),
        S('ArrowLeft', '←'), S('ArrowUp', '↑'), S('ArrowDown', '↓'), S('ArrowRight', '→'), { key: 'a', label: 'Ctrl+A', mods: { ctrl: true } }, { key: 'e', label: 'Ctrl+E', mods: { ctrl: true } }];
      if (this.prompt) return edit;
      if (this.menu) return [S('k', '↑'), S('j', '↓'), S('Enter', '⏎'), K('x'), S('Escape', 'Esc')];
      if (this.mode === 'nav') return ['w', 'e', 'r', 'd', 'm', 'u'].map(K).concat([S('U', 'Shift+U')], moves);
      if (this.mode === 'del') return [K('x'), K('d'), K('q'), S('Enter', '⏎')].concat(moves);
      if (this.mode === 'dup') return ['r', 's', 'd', 'w', 'q'].map(K).concat(moves);
      const w = this.win;
      if (w.state === 'active') return edit;
      if (w.hidden) return [K('f'), S('F', 'Shift+F')].concat(moves);
      return ['i', 'a', 'f', 'r', 'b', 'd', 's', 'p', 'e', 'c', 'l', 'q', 'n', 'o'].map(k => K(shift ? k.toUpperCase() : k)).concat([{ action: 'shift', on: !!shift }]);
    }
    /* ---------- the prompt on the window's top row ---------- */
    /** ask for a line of text -> Promise<string | null> (null: Esc). opts.complete: candidates for Tab */
    ask(label, value, opts) {
      if (this.prompt) this.prompt.resolve(null);
      return new Promise(resolve => {
        const v = value == null ? '' : String(value);
        this.prompt = { label, value: v, caret: v.length, complete: (opts && opts.complete) || null, tab: null, resolve: x => { this.prompt = null; resolve(x); } };
        if (this.host.asked) this.host.asked(); // a prompt asked after an await (a second question, a list from the host) is drawn at once
      });
    }
    promptKey(k, m) {
      const p = this.prompt;
      if (k === 'Enter') { p.resolve(p.value); return true; } // Mod+Enter too
      if (m.ctrl && !m.alt && /^[ae]$/i.test(k)) { p.caret = k.toLowerCase() === 'a' ? 0 : p.value.length; return true; } // Ctrl+A / Ctrl+E: start / end
      if (m.ctrl || m.alt) return false; // paste and the browser's own keys
      if (k !== 'Tab') p.tab = null;
      if (k === 'Enter') { p.resolve(p.value); return true; }
      if (k === 'Escape') { p.resolve(null); return true; }
      if (k === 'Backspace') { if (p.caret > 0) { const a = prevIdx(p.value, p.caret); p.value = p.value.slice(0, a) + p.value.slice(p.caret); p.caret = a; } return true; }
      if (k === 'Delete') { p.value = p.value.slice(0, p.caret) + p.value.slice(nextIdx(p.value, p.caret)); return true; }
      if (k === 'ArrowLeft') { p.caret = prevIdx(p.value, p.caret); return true; }
      if (k === 'ArrowRight') { p.caret = nextIdx(p.value, p.caret); return true; }
      if (k === 'Home') { p.caret = 0; return true; }
      if (k === 'End') { p.caret = p.value.length; return true; }
      if (k === 'Tab') {
        if (p.complete) {
          if (!p.tab) p.tab = { base: p.value, i: -1 };
          const list = p.complete.filter(x => x.startsWith(p.tab.base));
          if (list.length) { p.tab.i = (p.tab.i + 1) % list.length; p.value = list[p.tab.i]; p.caret = p.value.length; }
        }
        return true;
      }
      if (k.length === 1 || (k.length === 2 && /[\ud800-\udbff]/.test(k[0]))) { this.typePrompt(k); return true; }
      return true; // nothing else leaves the prompt
    }
    typePrompt(str) { const p = this.prompt; str = String(str).replace(/[\r\n]+/g, ' '); p.value = p.value.slice(0, p.caret) + str + p.value.slice(p.caret); p.caret += str.length; }
    /* ---------- input ---------- */
    /** is text typed now (letters, IME) taken as text rather than as commands? */
    wantsText() { return !!this.prompt || (!this.menu && !!this.win && this.win.state === 'active'); }
    /** text from the keyboard (IME, paste): into the prompt or the active window */
    type(str) {
      if (!str) return false;
      if (this.prompt) { this.typePrompt(str); return true; }
      if (!this.wantsText()) return false;
      const parts = String(str).replace(/\r\n?/g, '\n').split('\n');
      parts.forEach((s, i) => {
        if (i) this.winNewline();
        const w = this.win, pm = WORD_END.exec(w.lines[w.r].slice(0, w.c)), from = w.c - (pm ? pm[0].length : 0);
        this.winInsert(s);
        this.noteWords(w.lines[w.r].slice(from, w.c).replace(WORD_END, '')); // the words it finished (one still being typed waits)
      });
      return true;
    }
    winInsert(s) { const w = this.win, line = w.lines[w.r]; w.lines[w.r] = line.slice(0, w.c) + s + line.slice(w.c); w.c += s.length; this.acOff = false; }
    winNewline() { const w = this.win, line = w.lines[w.r]; this.noteWords(line.slice(0, w.c)); w.lines.splice(w.r, 1, line.slice(0, w.c), line.slice(w.c)); w.r++; w.c = 0; this.acOff = false; }
    /**
     * One key. k: KeyboardEvent.key ('a', 'Enter', 'ArrowUp' …), m: { ctrl, alt, shift }. -> true when it was taken;
     * a key that needs more input (a prompt, the server) returns a promise that settles when it is done.
     */
    key(k, m) {
      m = m || {};
      if (k !== 'f') this.chain = null;
      if (this.prompt) return this.promptKey(k, m);
      if (this.menu) return this.menuKey(k, m);
      this.msg = '';
      if (this.mode === 'nav') return this.navKey(k, m);
      if (this.mode === 'del') return this.delKey(k, m);
      if (this.mode === 'dup') return this.dupKey(k, m);
      if (this.win.state === 'active') return this.activeKey(k, m);
      return this.standbyKey(k, m);
    }
    navKey(k, m) {
      this.mark = null;
      if (m.ctrl || m.alt) return false;
      if (this.moveKey(k, true)) { this.last = k; return true; } // the last navigation, for r
      switch (k) {
        case 'w': return this.startWindow();
        case 'd': this.mode = 'del'; this.del = new Set(); return true; // delete mode
        case 'm': this.mode = 'dup'; this.dup = { marks: [], src: null, dst: null }; return true; // duplicate mode
        case 'u': this.undo(); return true;
        case 'U': this.redo(); return true;
        case 'e': this.toggleWrap(); return true;
        case 'r': return this.repeatAsk();
        case 'O': return this.openAsk();
        case 'N': return this.newAsk();
        case 'Q': return this.quitAsk();
        case 't': if (this.host.theme) this.host.theme(); return true;
        case 'T': if (this.host.dark) this.host.dark(); return true;
        case '?': if (this.host.help) this.host.help(); return true;
      }
      return false;
    }
    /* ---------- delete mode (d): x or d marks / unmarks the current line, Enter deletes the marked lines ---------- */
    delKey(k, m) {
      if (m.ctrl || m.alt) return false;
      if (this.moveKey(k, true)) return true;
      const D = this.del;
      if (k === 'x' || k === 'd') { const l = this.cur.l; if (D.has(l)) D.delete(l); else D.add(l); return true; }
      if (k === 'Enter') {
        if (!D.size) { this.msg = _t('지울 줄을 x 또는 d로 표시하세요'); return true; }
        const first = Math.min(...D), n = D.size;
        this.pushUndo();
        this.lines = this.lines.filter((_, i) => !D.has(i)); if (!this.lines.length) this.lines = [''];
        this.cur = { l: Math.min(first, this.lines.length - 1), c: 0 }; this.wantX = null; this.changed();
        this.del = null; this.mode = 'nav'; this.msg = _t('{0}줄을 지웠습니다', n);
        return true;
      }
      if (k === 'Escape' || k === 'q') { this.del = null; this.mode = 'nav'; return true; } // leaves without deleting
      this.msg = _t('삭제 모드: x · d 줄 표시 · Enter 표시한 줄 삭제 · hjkl 0 - 이동 · Esc 취소');
      return true;
    }
    /* ---------- duplicate mode (m): cursor markers (r), one src / dst pair at line starts (s, d); w opens a window whose
       edits go to every marker; q back to navigation. The range: the lines from the src line to the dst line, both in. ---------- */
    dupKey(k, m) {
      if (m.ctrl || m.alt) return false;
      if (this.moveKey(k, true)) return true;
      const D = this.dup, c = this.cur;
      switch (k) {
        case 'r': { const i = D.marks.findIndex(p => p.l === c.l && p.c === c.c); if (i >= 0) D.marks.splice(i, 1); else D.marks.push({ l: c.l, c: c.c }); return true; }
        case 's': D.src = c.l; return true;
        case 'd': D.dst = c.l; return true;
        case 'w': return this.startWindow();
        case 'q': this.dup = null; this.mode = 'nav'; return true;
      }
      this.msg = _t('복제 모드: r 커서 마커 · s src · d dst · w 창 (모든 마커에 적용) · q 탐색 모드 · hjkl 0 - 이동');
      return true;
    }
    /** the markers the src-dst range places: the start of every line in it (placed again whenever the range changes) -> [{ l, c }] */
    rangeMarks() {
      const D = this.dup; if (!D || D.src == null || D.dst == null) return [];
      const a = clamp(Math.min(D.src, D.dst), 0, this.lines.length - 1), b = clamp(Math.max(D.src, D.dst), 0, this.lines.length - 1), out = [];
      for (let l = a; l <= b; l++) out.push({ l, c: 0 });
      return out;
    }
    /** where the window's edits go in duplicate mode: the cursor markers and the range's markers (the cursor itself is not one) -> [offset], sorted */
    dupTargets() {
      const D = this.dup, ps = D.marks.concat(this.rangeMarks());
      return [...new Set(ps.map(p => { const l = clamp(p.l, 0, this.lines.length - 1); return this.off(l, clamp(p.c, 0, this.lines[l].length)); }))].sort((a, b) => a - b);
    }
    /** the src-dst range as offsets [from, to) (to: the end of the later line, its line break out) | null when not both set */
    dupRange() {
      const D = this.dup; if (D.src == null || D.dst == null) return null;
      const a = clamp(Math.min(D.src, D.dst), 0, this.lines.length - 1), b = clamp(Math.max(D.src, D.dst), 0, this.lines.length - 1);
      return [this.off(a, 0), this.off(b, this.lines[b].length)];
    }
    /**
     * edits [{ o, del, ins }] (offsets in the text as it is; apart from each other) made at once, one undo step; the cursor,
     * the cursor markers and the src / dst lines follow the text (a marker at an insertion goes after it)
     */
    applyEdits(edits) {
      edits = edits.slice().sort((a, b) => a.o - b.o);
      const map = x => { let d = 0; for (const e of edits) { if (x < e.o) break; if (x < e.o + e.del) return e.o + d; d += e.ins.length - e.del; } return x + d; };
      const D = this.dup, text = this.getText();
      const marks = D ? D.marks.map(p => map(this.off(clamp(p.l, 0, this.lines.length - 1), Math.min(p.c, this.lines[clamp(p.l, 0, this.lines.length - 1)].length)))) : [];
      const sd = D ? [D.src, D.dst].map(l => l == null ? null : map(this.off(clamp(l, 0, this.lines.length - 1), 0))) : [];
      const cur = map(this.offset());
      let out = '', at = 0;
      for (const e of edits) { out += text.slice(at, e.o) + e.ins; at = e.o + e.del; }
      out += text.slice(at);
      this.pushUndo();
      this.lines = out.split('\n');
      this.cur = this.pos(cur); this.wantX = null;
      if (D) {
        const seen = new Set();
        D.marks = marks.map(o => this.pos(o)).filter(p => { const k = p.l + ':' + p.c; if (seen.has(k)) return false; seen.add(k); return true; });
        [D.src, D.dst] = sd.map(o => o == null ? null : this.pos(o).l);
      }
      this.changed();
    }
    /** i / a in a window of duplicate mode: its text at every marker (a: at the end of each marker's line) */
    dupInsert(t, atEnd) {
      const os = [...new Set(this.dupTargets().map(o => { if (!atEnd) return o; const p = this.pos(o); return this.off(p.l, this.lines[p.l].length); }))];
      if (t) this.applyEdits(os.map(o => ({ o, del: 0, ins: t })));
    }
    /**
     * r / b in a window of duplicate mode: at every marker its line (K null) or K characters after it are deleted, not kept
     * in the window; with a src-dst range only the characters inside it go -> how many characters went
     */
    dupCut(K) {
      const R = this.dupRange(), iv = [];
      for (const o of this.dupTargets()) {
        const p = this.pos(o), s = this.lines[p.l];
        let a = K == null ? this.off(p.l, 0) : o, b;
        if (K == null) b = this.off(p.l, s.length); else { let e = p.c; for (let n = 0; n < K && e < s.length; n++) e = nextIdx(s, e); b = this.off(p.l, e); }
        if (R) { a = Math.max(a, R[0]); b = Math.min(b, R[1]); }
        if (b > a) iv.push([a, b]);
      }
      iv.sort((x, y) => x[0] - y[0]);
      const merged = [];
      for (const [a, b] of iv) { const last = merged[merged.length - 1]; if (last && a <= last[1]) last[1] = Math.max(last[1], b); else merged.push([a, b]); }
      if (!merged.length) { this.msg = R ? _t('범위 안에 지울 글자가 없습니다') : _t('지울 글자가 없습니다'); return 0; }
      this.applyEdits(merged.map(([a, b]) => ({ o: a, del: b - a, ins: '' })));
      return merged.reduce((n, [a, b]) => n + b - a, 0);
    }
    /** the screen cell of a document position (no scrolling) -> { row, col } | null when it is not on the screen */
    screenOf(l, c) {
      this.scroll();
      const G = this.view.gutter, s = this.lines[l]; if (s == null) return null;
      c = Math.min(c, s.length);
      if (!this.wrap) { const row = l - this.top, col = G + cells(s.slice(0, c)) - this.left; return row >= 0 && row < this.docRows() && col >= G && col < this.view.cols ? { row, col } : null; }
      const vr = this.visualRows(), i = vr.findIndex((v, j) => v.l === l && (c < v.end || !vr[j + 1] || vr[j + 1].l !== l));
      return i < 0 ? null : { row: i, col: G + cells(s.slice(vr[i].start, c)) };
    }
    /** r: the last navigation move (hjkl, arrows, 0, -, Home, End, PageUp/Down) again, n times (n asked on the status line) */
    async repeatAsk() {
      const k = this.last;
      if (!k) { this.msg = _t('반복할 이동이 없습니다'); return true; }
      const v = await this.ask(_t('반복 횟수'), '1');
      if (v == null) return true;
      const n = parseInt(v, 10);
      if (!(n > 0)) { this.msg = _t('횟수는 1 이상의 정수입니다'); return true; }
      for (let i = 0, N = Math.min(n, 10000); i < N; i++) this.moveKey(k, true);
      return true;
    }
    /** w: a window opens at the cursor, active at once (its size and escape pattern: the settings, c in standby changes them).
     *  In duplicate mode only with a marker to apply it to. */
    startWindow() {
      if (this.dup && !this.dupTargets().length) { this.msg = _t('마커가 없어 창을 열 수 없습니다 (r 커서 마커 · s · d 범위)'); return true; }
      this.openWindow('active');
      return true;
    }
    /* ---------- files: Shift+O open (a path), Shift+N a new scratch buffer, Shift+Q quit ---------- */
    /** unsaved changes: ask before they go -> whether to go on */
    async dropOk(q) { if (!this.dirty()) return true; const v = await this.ask(q, ''); return v != null && /^y/i.test(v.trim()); }
    async openAsk() {
      const list = this.host.paths ? (await this.host.paths()) || [] : [];
      const v = await this.ask(_t('열 파일 경로 (Tab 완성)'), '', { complete: list });
      if (v == null || !v.trim()) return true;
      if (!await this.dropOk(_t('저장하지 않은 변경을 버릴까요? (y)'))) return true;
      try {
        const r = this.host.open ? await this.host.open(normPath(v)) : null;
        if (!r) { this.msg = _t('파일이 없습니다: {0}', normPath(v)); return true; }
        this.load(r.text, r); this.msg = _t('열었습니다: {0}', this.fullName());
      } catch (e) { this.msg = e.message; }
      return true;
    }
    async newAsk() {
      if (!await this.dropOk(_t('저장하지 않은 변경을 버릴까요? (y)'))) return true;
      if (this.host.reset) this.host.reset();
      this.load('', {}); this.msg = _t('새 파일 (스크래치 버퍼)');
      return true;
    }
    async quitAsk() {
      if (!await this.dropOk(_t('저장하지 않은 변경이 있습니다. 종료할까요? (y)'))) return true;
      this.closed = true; if (this.host.quit) this.host.quit();
      return true;
    }
    applySettings(s) { this.settings = s; if (this.host.saveSettings) this.host.saveSettings(s); if (this.win) { this.shape(); this.winScroll(); } }
    activeKey(k, m) {
      const w = this.win, line = () => w.lines[w.r];
      if (k === 'Enter' && (m.ctrl || m.alt || m.meta)) { this.ac = null; return this.activeEnter(); } // Mod+Enter: a new line past the suggestions
      if (m.ctrl && !m.alt) { // Emacs / Bash-style movement
        const c = k.toLowerCase();
        if (c === 'p') { if (w.r > 0) { w.r--; w.c = Math.min(w.c, line().length); } return true; }
        if (c === 'n') { if (w.r < w.lines.length - 1) { w.r++; w.c = Math.min(w.c, line().length); } return true; }
        if (c === 'f') { w.c = nextIdx(line(), w.c); return true; }
        if (c === 'b') { w.c = prevIdx(line(), w.c); return true; }
        if (c === 'a') { w.c = 0; return true; }
        if (c === 'e') { w.c = line().length; return true; }
        return false;
      }
      if (m.alt) return false;
      const ac = this.suggest();
      if (ac && line() !== w.esc && !(k === 'Enter' && m.shift)) { // the suggestion list: Tab previous, Enter next, Backspace types the chosen one, Esc hides it; Shift+Enter is Enter without it
        if (k === 'Tab') { ac.i = ac.i <= 0 ? ac.items.length - 1 : ac.i - 1; return true; }
        if (k === 'Enter') { ac.i = (ac.i + 1) % ac.items.length; return true; }
        if (k === 'Backspace' && ac.i >= 0) { this.acAccept(); return true; }
        if (k === 'Escape') { this.acOff = true; this.ac = null; return true; }
      }
      this.ac = null;
      switch (k) {
        case 'Enter': return this.activeEnter();
        case 'Backspace':
          if (w.c > 0) { const a = prevIdx(line(), w.c); w.lines[w.r] = line().slice(0, a) + line().slice(w.c); w.c = a; }
          else if (w.r > 0) { const p = w.lines[w.r - 1]; w.lines.splice(w.r - 1, 2, p + line()); w.r--; w.c = p.length; }
          this.acOff = false; return true;
        case 'Delete':
          if (w.c < line().length) w.lines[w.r] = line().slice(0, w.c) + line().slice(nextIdx(line(), w.c));
          else if (w.r < w.lines.length - 1) w.lines.splice(w.r, 2, line() + w.lines[w.r + 1]);
          return true;
        case 'ArrowLeft': w.c = prevIdx(line(), w.c); return true;
        case 'ArrowRight': w.c = nextIdx(line(), w.c); return true;
        case 'ArrowUp': if (w.r > 0) { w.r--; w.c = Math.min(w.c, line().length); } return true;
        case 'ArrowDown': if (w.r < w.lines.length - 1) { w.r++; w.c = Math.min(w.c, line().length); } return true;
        case 'Home': w.c = 0; return true;
        case 'End': w.c = line().length; return true;
        case 'Tab': this.winInsert('  '); return true;
        case 'Escape': this.msg = _t('대기 상태로: 빈 줄에 {0} 입력 후 Enter', w.esc); return true;
      }
      if (k.length === 1 || (k.length === 2 && /[\ud800-\udbff]/.test(k[0]))) { this.winInsert(k); this.noteTyped(); return true; }
      return false;
    }
    /** Enter in the active window: the escape pattern alone on its line -> the line goes and the window goes to standby; else a new line */
    activeEnter() {
      const w = this.win;
      if (w.lines[w.r] === w.esc) {
        w.lines.splice(w.r, 1); if (!w.lines.length) w.lines = [''];
        w.r = Math.min(w.r, w.lines.length - 1); w.c = w.lines[w.r].length; w.state = 'standby';
        this.noteWords(this.winText());
        return true;
      }
      this.winNewline(); return true;
    }
    standbyKey(k, m) {
      if (k !== 'f') this.mark = null;
      if (m.ctrl || m.alt) return false;
      if (this.moveKey(k, !!this.win.hidden)) return true; // hidden: hjkl too
      if (this.win.hidden) { // the chained search hides the window: f goes on, Esc or Shift+F shows it again
        if (k === 'f') { this.findChain(); return true; }
        if (k === 'Escape' || k === 'F') { const w = this.win; w.hidden = false; this.chain = null; w.anchor = this.cursorScreen(); this.shape(); return true; } // shown again at the cursor as it is now
        this.msg = _t('검색 중 (창 숨김): f 다음 · hjkl 0 - 이동 · Esc 또는 Shift+F 창 다시 보기');
        return true;
      }
      switch (k) {
        case 'i': this.insertWindow(false); return true;
        case 'a': this.insertWindow(true); return true;
        case 'f': this.findChain(); return true;
        case 'r': this.takeLine(); return true;
        case 'b': return this.takeChars();
        case 'd': this.discard(); return true;
        case 's': return this.saveSnippet();
        case 'l': return this.useSnippet(true);
        case 'p': return this.useSnippet(false);
        case 'e': { const w = this.win; w.state = 'active'; w.r = w.lines.length - 1; w.c = w.lines[w.r].length; this.acOff = true; return true; }
        case 'c': return this.configure();
        case 'D': return this.snippetMenu();
        case 'S': return this.save();
        case 'O': return this.openAsk();
        case 'N': return this.newAsk();
        case 'Q': return this.quitAsk();
        case 'q': case 'n': case 'o': this.msg = _t('Shift+Q 종료 · Shift+N 새 파일 · Shift+O 파일 열기 (버튼 바: Shift 다음 q · n · o)'); return true;
        case 'Escape': this.msg = _t('대기 상태: i a f r b d s l p e c · Shift+D Shift+S Shift+O Shift+N Shift+Q'); return true;
      }
      return false;
    }
    /** i: the window's text at the cursor; a: at the end of the line. The window closes (navigation mode). */
    insertWindow(atEnd) {
      const t = this.winText();
      if (this.dup) { this.dupInsert(t, atEnd); this.closeWindow(); return; } // duplicate mode: at every marker, back to it
      this.putText(t, atEnd);
      this.closeWindow();
    }
    /** text at the cursor (atEnd: at the end of the line); the cursor after it */
    putText(t, atEnd) {
      this.pushUndo();
      if (atEnd) this.cur.c = this.lines[this.cur.l].length;
      const o = this.offset(), text = this.getText();
      this.lines = (text.slice(0, o) + t + text.slice(o)).split('\n');
      this.cur = this.pos(o + t.length); this.changed();
    }
    /** r: the current line added after the window's text (a line of its own); an empty line stays in its place */
    takeLine() {
      if (this.dup) { this.dupCut(null); return; } // duplicate mode: the lines' characters (in the range) go, the window keeps nothing
      const line = this.cutLine();
      if (this.winEmpty()) this.setWinText(line); else this.setWinText(this.winText() + '\n' + line);
    }
    /** the current line emptied -> what it held */
    cutLine() { const l = this.cur.l, line = this.lines[l]; this.pushUndo(); this.lines[l] = ''; this.cur.c = 0; this.changed(); return line; }
    /** K characters after the cursor removed -> them ('' when there are none) */
    cutChars(K) {
      const s = this.lines[this.cur.l]; let e = this.cur.c;
      for (let n = 0; n < K && e < s.length; n++) e = nextIdx(s, e);
      const part = s.slice(this.cur.c, e);
      if (!part) return '';
      this.pushUndo();
      this.lines[this.cur.l] = s.slice(0, this.cur.c) + s.slice(e); this.changed();
      return part;
    }
    /** an empty current line deleted (not the last line of the document) -> whether it was */
    dropEmptyLine() {
      if (this.lines[this.cur.l] !== '' || this.lines.length < 2) return false;
      this.pushUndo(); this.lines.splice(this.cur.l, 1); this.clampCur(); this.changed();
      return true;
    }
    /** b: K characters after the cursor into the window (at the end of what it holds); K is asked on the window's top row */
    async takeChars() {
      const v = await this.ask(_t('옮길 글자 수 K'), '1');
      if (v == null) return true;
      const K = parseInt(v, 10);
      if (!(K > 0)) { this.msg = _t('K는 1 이상의 정수입니다'); return true; }
      if (this.dup) { this.dupCut(K); return true; }
      const part = this.cutChars(K);
      if (!part) { this.msg = _t('커서 뒤에 글자가 없습니다'); return true; }
      this.setWinText(this.winText() + part);
      return true;
    }
    /** d: the window and what it holds go; on an empty line the line itself goes too */
    discard() {
      if (!this.dup) this.dropEmptyLine(); // duplicate mode: the window goes, nothing else
      this.closeWindow();
    }
    /**
     * f: chained keyword search. The window's first word is looked for from the cursor; pressed again, the word right
     * after the one just found is shown when it is the window's next word, else the first word is looked for after it.
     */
    findChain() {
      this.win.hidden = true;
      const words = this.winText().match(WORDS);
      if (!words) { this.msg = _t('창에 찾을 단어가 없습니다'); return; }
      const text = this.getText(), st = this.chain;
      let hit = null;
      if (st) {
        const nx = nextToken(text, st.to);
        if (st.k + 1 < words.length && nx && text.slice(nx.from, nx.to) === words[st.k + 1]) hit = { k: st.k + 1, from: nx.from, to: nx.to };
      }
      if (!hit) {
        const i = findWord(text, words[0], st ? st.to : this.offset());
        if (i >= 0) hit = { k: 0, from: i, to: i + words[0].length };
      }
      if (!hit) { this.msg = _t('"{0}"을(를) 더 찾지 못했습니다', words[0]); this.mark = st ? { from: st.from, to: st.to } : null; return; }
      this.chain = hit; this.mark = { from: hit.from, to: hit.to };
      this.cur = this.pos(hit.from); this.wantX = null;
    }
    /* ---------- snippets ---------- */
    async snippetList() { try { return (await (this.host.snippets ? this.host.snippets() : [])) || []; } catch (e) { this.msg = e.message; return []; } }
    async saveSnippet() {
      const name = await this.ask(_t('스니펫 이름'), '');
      if (name == null || !name.trim()) return true;
      try { if (this.host.saveSnippet) await this.host.saveSnippet(name.trim(), this.winText()); this.msg = _t('스니펫 "{0}"을(를) 저장했습니다', name.trim()); }
      catch (e) { this.msg = e.message; }
      return true;
    }
    /** l: the window's text replaced by a snippet; p: a snippet added at its end */
    async useSnippet(replace) {
      const list = await this.snippetList();
      const name = await this.ask(replace ? _t('창을 대체할 스니펫 (Tab 완성)') : _t('덧붙일 스니펫 (Tab 완성)'), '', { complete: list.map(s => s.name) });
      if (name == null || !name.trim()) return true;
      const s = list.find(x => x.name === name.trim());
      if (!s) { this.msg = _t('스니펫 "{0}"이(가) 없습니다', name.trim()); return true; }
      this.setWinText(replace ? s.text : this.winText() + s.text);
      return true;
    }
    /** D: the snippet menu (look at a snippet or delete it) inside the window */
    async snippetMenu() { this.menu = { items: await this.snippetList(), i: 0, view: null }; return true; }
    menuKey(k, m) {
      const mn = this.menu;
      if (m.ctrl || m.alt) return false;
      if (mn.view) { mn.view = null; return true; } // any key closes the view
      if (k === 'Escape' || k === 'q') { this.menu = null; return true; }
      if (!mn.items.length) return true;
      if (k === 'ArrowDown' || k === 'j') { mn.i = (mn.i + 1) % mn.items.length; return true; }
      if (k === 'ArrowUp' || k === 'k') { mn.i = (mn.i + mn.items.length - 1) % mn.items.length; return true; }
      if (k === 'Enter' || k === 'v') { mn.view = mn.items[mn.i]; return true; }
      if (k === 'x' || k === 'Delete') return this.menuDelete();
      return true;
    }
    async menuDelete() {
      const mn = this.menu, s = mn.items[mn.i];
      const v = await this.ask(_t('스니펫 "{0}"을(를) 지울까요? (y)', s.name), '');
      if (v == null || !/^y/i.test(v.trim())) return true;
      try { if (this.host.deleteSnippet) await this.host.deleteSnippet(s); mn.items = await this.snippetList(); mn.i = Math.min(mn.i, Math.max(0, mn.items.length - 1)); this.msg = _t('스니펫 "{0}"을(를) 지웠습니다', s.name); }
      catch (e) { this.msg = e.message; }
      return true;
    }
    /** c: the window's size and escape pattern again */
    async configure() {
      const v = await this.ask(_t('창 크기와 이스케이프 패턴 (가로x세로 패턴)'), fmtSettings(this.settings));
      if (v == null) return true;
      const s = parseSettings(v, this.settings);
      if (!s) this.msg = _t('설정 형식: 40x8 .'); else this.applySettings(s);
      return true;
    }
    /* ---------- saving ---------- */
    fullName() { return this.name ? `${this.name}.${this.ext}` : ''; }
    /**
     * S: the file name (no path) is asked, filled in with the opened file's. The same name saves the file (a commit of
     * the wspc entry); another name asks for the path (a folder, no name; Tab completes) and saves a new file there.
     */
    async save() {
      const v = await this.ask(_t('파일 이름'), this.fullName());
      if (v == null) return true;
      const nm = v.trim(); if (!nm) return true;
      const text = this.getText();
      if (this.eid && (nm === this.fullName() || nm === this.name)) {
        if (text === this.base) { this.msg = _t('바뀐 내용이 없습니다'); return true; }
        try { const r = await this.host.commit(text, 'witmed: ' + this.fullName()); this.base = text; this.msg = _t('저장했습니다: {0} (version {1})', this.fullName(), r && r.version != null ? r.version : '?'); }
        catch (e) { this.msg = (_t('저장 실패') + ': ') + e.message; }
        return true;
      }
      const dot = nm.lastIndexOf('.'), name = dot > 0 ? nm.slice(0, dot) : nm, ext = dot > 0 ? nm.slice(dot + 1).toLowerCase() : this.ext;
      const dirs = this.host.folders ? (await this.host.folders()) || [] : [];
      const dir = await this.ask(_t('저장할 경로 (Tab 완성)'), this.host.here ? this.host.here() : '/', { complete: dirs });
      if (dir == null) return true;
      try {
        const r = this.host.saveAs ? await this.host.saveAs(name, ext, text, normPath(dir)) : null;
        if (!r) return true;
        this.name = r.name; this.ext = r.ext; this.eid = r.eid; this.base = text;
        this.msg = _t('저장했습니다: {0}', this.fullName());
      } catch (e) { this.msg = (_t('저장 실패') + ': ') + e.message; }
      return true;
    }
  }

  /** which entry type a new entry of extension ext is (as the editor's "save as entry") */
  const typeForExt = ext => ext === 'md' || ext === 'markdown' ? 'markdown' : ['xml', 'html', 'htm', 'svg'].includes(ext) ? 'xml' : ['skbd', 'sbml'].includes(ext) ? 'data' : 'text';

  /** where the key button bar goes: the position buttons at its two ends step through this circular list */
  const BAR_POS = ['top', 'bottom', 'right', 'left'];
  const nextBarPos = pos => BAR_POS[(BAR_POS.indexOf(pos) + 1) % BAR_POS.length]; // an unknown position: top

  W.Witmed = { Model, place, parseSettings, fmtSettings, cells, indexAtCell, nextToken, findWord, isWordAt, typeForExt, wordList, suggestions, around, textDiff, normPath, folderPathOf, entryPathOf, folderByPath, entryByPath, BAR_POS, nextBarPos, DEFAULTS, TEXTUAL };

  /* ================= the window (browser only) ================= */
  /** split highlighted html (flat spans of escaped text) into [{ cls, text }] */
  function segments(html) {
    const un = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
    const out = [];
    for (const m of html.matchAll(/<span class="tk-([a-z]+)">([\s\S]*?)<\/span>|([^<]+)/g)) out.push(m[3] != null ? { cls: '', text: un(m[3]) } : { cls: 'tk-' + m[1], text: un(m[2]) });
    return out;
  }
  /** cells [from, from + n) of a line's segments as html on the cell grid (wide and other non-ASCII characters in boxes) */
  function cellHtml(segs, from, n, mark) {
    const esc = WM.esc;
    let x = 0, out = '', run = '', runCls = null, off = 0;
    const flush = () => { if (run) out += runCls ? `<span class="${runCls}">${esc(run)}</span>` : esc(run); run = ''; };
    for (const sg of segs) {
      for (const ch of sg.text) {
        const w = cellW(ch), o = off; off += ch.length;
        if (x + w <= from) { x += w; continue; }
        if (x >= from + n) { flush(); return out; }
        const cls = (sg.cls + (mark && o >= mark[0] && o < mark[1] ? ' wm-mark' : '')).trim();
        if (x < from || x + w > from + n) { flush(); out += ' '.repeat(Math.min(x + w, from + n) - Math.max(x, from)); x += w; continue; } // a wide character cut at an edge
        if (ch === '\t') { if (cls !== runCls) flush(); runCls = cls; run += ' '.repeat(TAB); x += w; continue; }
        if (ch.charCodeAt(0) < 128) { if (cls !== runCls) flush(); runCls = cls; run += ch; x += w; continue; }
        flush(); out += `<span class="wm-c${cls ? ' ' + cls : ''}" style="width:calc(${w} * var(--cw))">${esc(ch)}</span>`; x += w;
      }
    }
    flush(); return out;
  }

  W.apps.witmed = async function (opts) {
    opts = opts || {};
    const { $, esc } = WM;
    if (W.Syntax.ws !== W.ws) { await W.Syntax.load(); W.Syntax.ws = W.ws; }
    const touchUI = !!(root.matchMedia && root.matchMedia('(pointer: coarse)').matches); // a touch screen: the bar and the text field first
    const prefs = Object.assign({ theme: 'sb:sboard', dark: true, wrap: false, barPos: 'top', field: touchUI }, DEFAULTS, await W.load('witmed', {}));
    const savePrefs = () => W.save('witmed', prefs);
    // which entry: given, or picked (wspc-sliss first); none -> an empty scratch buffer
    let eid = opts.eid || null;
    if (!eid && !opts.scratch) {
      const filter = e => TEXTUAL.includes(e.type);
      if (W.sliss && W.sliss.on()) { const m = await W.sliss.explorer({ mode: 'open', title: _t('witmed: 열 텍스트 엔트리'), filter, features: ['preview', 'new'] }); eid = m ? m.id : null; }
      else { const v = await W.form(_t('witmed: 열 텍스트 엔트리'), [{ name: 'eid', label: _t('엔트리 (비우면 새 문서)'), type: 'entry', types: TEXTUAL }], _t('열기')); eid = v && v.eid ? v.eid : null; }
    }
    let meta = eid ? W.entry(eid) : null;
    if (meta && !TEXTUAL.includes(meta.type)) { W.toast(_t('witmed는 텍스트 엔트리만 엽니다')); meta = null; }
    let base = { body: '', stamp: 0, version: 0 };
    if (meta) { const r = await W.wsApi('GET', `/entries/${meta.id}`); meta = r.meta; base = { body: r.body, stamp: r.meta.stamp, version: r.version }; }

    const win = WM.open({ title: 'witmed', icon: '⌨', width: 900, height: 560 });
    const box = $('div', 'witmed mono'), screen = $('div', 'wm-screen'), ime = $('textarea', 'wm-ime');
    const bar = $('div', 'wm-bar'), barHead = $('div', 'wm-end'), barKeysEl = $('div', 'wm-keys'), barTail = $('div', 'wm-end');
    ime.spellcheck = false; ime.setAttribute('autocapitalize', 'off'); ime.setAttribute('aria-label', 'witmed'); ime.rows = 1;
    bar.setAttribute('role', 'toolbar'); bar.setAttribute('aria-label', _t('키바인딩'));
    bar.append(barHead, barKeysEl, barTail);
    box.append(bar, screen, ime); win.body.append(box);
    box.tabIndex = -1;
    let quitting = false; // Shift+Q has asked about unsaved changes already

    let lang = W.Syntax.forExt(meta ? meta.ext : 'txt');
    const host = {
      async snippets() {
        const me = W.INST || 'root';
        const [a, b] = await Promise.all([W.wsApi('GET', '/snippets').catch(() => []), W.wsApi('GET', '/snippets?store=' + me).catch(() => [])]);
        return a.concat(b).filter(s => s.type === 'text');
      },
      saveSnippet: (name, text) => W.wsApi('POST', '/snippets', { name, store: W.INST || 'root', text }),
      deleteSnippet: s => W.wsApi('DELETE', `/snippets/${encodeURIComponent(s.name)}?store=${encodeURIComponent(s.store)}`),
      async commit(text, message) {
        const r = await W.commit(meta.id, base, text, message);
        const d = await W.wsApi('GET', `/entries/${meta.id}`); meta = d.meta; base = { body: d.body, stamp: d.meta.stamp, version: d.version };
        return r;
      },
      /** a new file named name.ext in the folder at path dir */
      async saveAs(name, ext, text, dir) {
        const f = folderByPath(W.listing.folders, dir);
        if (!f) throw new Error(_t('폴더가 없습니다: {0}', dir));
        const ex = String(ext || 'txt').toLowerCase().replace(/^\./, '');
        const m = await W.wsApi('POST', '/entries', { folder: f.id, type: typeForExt(ex), name, ext: ex, body: text });
        await W.refresh();
        const d = await W.wsApi('GET', `/entries/${m.id}`); meta = d.meta; base = { body: d.body, stamp: d.meta.stamp, version: d.version };
        lang = W.Syntax.forExt(meta.ext); hl = null;
        return { name: meta.name, ext: meta.ext, eid: meta.id };
      },
      folders: () => W.listing.folders.filter(f => f.inScope !== false).map(f => folderPathOf(W.listing.folders, f.id)),
      here: () => folderPathOf(W.listing.folders, meta ? meta.folder : 'root'),
      paths: () => W.listing.entries.filter(e => TEXTUAL.includes(e.type)).map(e => entryPathOf(W.listing.folders, e)),
      async open(p) {
        const e = entryByPath(W.listing, p, TEXTUAL); if (!e) return null;
        const r = await W.wsApi('GET', `/entries/${e.id}`); meta = r.meta; base = { body: r.body, stamp: r.meta.stamp, version: r.version };
        lang = W.Syntax.forExt(meta.ext); hl = null;
        return { text: r.body, name: meta.name, ext: meta.ext, eid: meta.id };
      },
      reset() { meta = null; base = { body: '', stamp: 0, version: 0 }; lang = W.Syntax.forExt('txt'); hl = null; },
      quit() { quitting = true; WM.close(win); },
      asked() { if (box.isConnected) { render(); focusFor(true); } },
      saveSettings(s) { Object.assign(prefs, s); savePrefs(); },
      saveWrap(on) { prefs.wrap = on; savePrefs(); },
      theme: () => themeMenu(),
      dark: () => { prefs.dark = !prefs.dark; savePrefs(); applyTheme(); render(); },
      help: () => help(),
    };
    const model = new Model(base.body, { name: meta ? meta.name : '', ext: meta ? meta.ext : 'txt', eid: meta ? meta.id : null, host, wrap: prefs.wrap, settings: { w: prefs.w, h: prefs.h, esc: prefs.esc } });

    /* ---------- theme ---------- */
    function applyTheme() {
      const v = W.Syntax.themeVars(prefs.theme, prefs.dark);
      for (const k in v) box.style.setProperty(k, v[k]);
      box.classList.toggle('dark', !!prefs.dark);
    }
    async function loadSboardThemes() { if (!root.SBUI) return; try { const r = await fetch('/api/themes'); if (r.ok) SBUI.setCustomThemes((await r.json()).presets); } catch (e) { /* built-in presets only */ } }
    async function themeMenu() {
      await loadSboardThemes();
      const r = box.getBoundingClientRect(), items = [], set = k => { prefs.theme = k; savePrefs(); applyTheme(); render(); };
      const sb = W.Syntax.sboardKey(prefs.theme);
      if (root.SBUI) for (const g of SBUI.themeGroups()) {
        if (!g.themes.length) continue;
        items.push({ label: `— ${_t(g.ko)} —`, fn: () => themeMenu() });
        for (const k of g.themes) items.push({ label: `${sb === k ? '●' : '○'} ${SBUI.THEMES[k].label}${SBUI.THEMES[k].custom ? ' ✎' : ''}`, fn: () => set(W.Syntax.SB_PREFIX + k) });
      }
      const T = W.Syntax.THEMES;
      items.push('-');
      for (const k of Object.keys(T).filter(x => !T[x].host)) items.push({ label: `${prefs.theme === k ? '●' : '○'} ${T[k].label}`, fn: () => set(k) });
      items.push('-', { label: prefs.dark ? ('☀ ' + _t('라이트 모드로')) : ('◐ ' + _t('다크 모드로')), fn: () => host.dark() });
      WM.menu(r.left + 20, r.top + 20, items, _t('색 테마'));
    }
    applyTheme();
    if (W.Syntax.sboardKey(prefs.theme) == null && String(prefs.theme).startsWith(W.Syntax.SB_PREFIX)) loadSboardThemes().then(() => { applyTheme(); render(); });

    /* ---------- cell metrics ---------- */
    let cw = 8, lh = 18, measuredAt = -Infinity, remeasure = true;
    const PROBE_N = 320, REMEASURE_MS = 400;
    /**
     * One cell's geometry (--cw, --lh) from an invisible run of PROBE_N characters laid out on the screen itself: the same
     * font as the rows (a canvas may resolve the font list, e.g. ui-monospace, to another font) and the same advance
     * rounding, so the cursor keeps to the characters. Done again when the window's size changes (remeasure) and at a
     * render more than REMEASURE_MS after the last time.
     */
    function measureCell() {
      const probe = document.createElement('span');
      probe.textContent = 'M'.repeat(PROBE_N); probe.className = 'wm-probe'; probe.setAttribute('aria-hidden', 'true');
      probe.style.cssText = 'position:absolute;display:inline-block;visibility:hidden;white-space:pre;left:0;top:0'; // inline-block: its height is the line height
      screen.appendChild(probe);
      const sr = screen.getBoundingClientRect(), ow = screen.offsetWidth, unscale = sr.width && Math.abs(ow - sr.width) > 2 ? ow / sr.width : 1; // a window still scaling in (CSS transform); offsetWidth is whole pixels, so only a real scale counts
      const pr = probe.getBoundingClientRect();
      probe.remove();
      cw = pr.width * unscale / PROBE_N || 8;
      lh = pr.height * unscale || parseFloat(getComputedStyle(screen).lineHeight) || 18;
      box.style.setProperty('--cw', cw + 'px'); box.style.setProperty('--lh', lh + 'px');
      measuredAt = Date.now(); remeasure = false;
    }
    function measure() {
      if (remeasure || Date.now() - measuredAt > REMEASURE_MS) measureCell();
      const r = screen.getBoundingClientRect(); // below the bar and the text field
      model.view.rows = Math.max(4, Math.floor(r.height / lh));
      model.view.cols = Math.max(20, Math.floor(r.width / cw));
      model.view.gutter = Math.max(4, String(model.lines.length).length + 2);
    }

    /* ---------- highlighting: one state per line, recomputed when the text changes ---------- */
    let hl = null, hlRev = -1;
    function lineSegs(l) {
      if (hlRev !== model.rev || !hl) { hl = []; hlRev = model.rev; }
      if (!lang) return [{ cls: '', text: model.lines[l] }];
      for (let i = hl.length; i <= l; i++) { const r = W.Syntax.highlight(lang, model.lines[i], i ? hl[i - 1].state : null); hl.push({ segs: segments(r.html), state: r.state }); }
      return hl[l].segs;
    }

    /* ---------- drawing ---------- */
    const pad = (s, n) => { s = String(s); const c = cells(s); return c >= n ? s : s + ' '.repeat(n - c); };
    function render() {
      layout();
      measure();
      const m = model, R = m.docRows(), C = m.view.cols, G = m.view.gutter, TC = m.textCols();
      m.scroll(); m.winScroll();
      const markOff = m.mark ? [m.mark.from, m.mark.to] : null;
      let html = '';
      const vrows = m.visualRows();
      const dRange = m.dup && m.dup.src != null && m.dup.dst != null ? [Math.min(m.dup.src, m.dup.dst), Math.max(m.dup.src, m.dup.dst)] : null;
      for (let r = 0; r < R; r++) {
        const vr = vrows[r];
        if (!vr) { html += `<div class="wm-row"><span class="wm-gut">${pad('~', G)}</span></div>`; continue; }
        const l = vr.l, s = m.lines[l];
        const lineOff = m.off(l, 0), mk = markOff && markOff[1] > lineOff && markOff[0] <= lineOff + s.length ? [markOff[0] - lineOff, markOff[1] - lineOff] : null;
        const gut = vr.sub ? pad(' '.repeat(G - 2) + '↪', G) : pad(String(l + 1).padStart(G - 1), G); // a wrapped row: ↪ in the gutter
        const body = m.wrap ? cellHtml(lineSegs(l), cells(s.slice(0, vr.start)), cells(s.slice(vr.start, vr.end)), mk) : cellHtml(lineSegs(l), m.left, TC, mk);
        const rng = m.dup && dRange && l >= dRange[0] && l <= dRange[1];
        html += `<div class="wm-row${l === m.cur.l ? ' cur' : ''}${m.del && m.del.has(l) ? ' wm-del' : ''}${rng ? ' wm-rng' : ''}"><span class="wm-gut">${gut}</span>${body}</div>`;
      }
      // the status line: mode, entry, position, message
      const modeName = m.mode === 'nav' ? _t('탐색') : m.mode === 'del' ? _t('삭제') : m.mode === 'dup' ? _t('복제') : (m.dup ? _t('복제') + ' · ' : '') + (m.win.state === 'active' ? _t('창 · 입력') : m.win.hidden ? _t('창 · 검색') : _t('창 · 대기'));
      const tally = m.mode === 'del' ? ' │ ' + _t('표시 {0}줄', m.del.size) : m.dup ? ' │ ' + _t('마커 {0}', m.dup.marks.length + m.rangeMarks().length) + (m.dup.src != null ? ' · src ' + (m.dup.src + 1) : '') + (m.dup.dst != null ? ' · dst ' + (m.dup.dst + 1) : '') : '';
      const name = m.fullName() || _t('새 문서');
      const left = ` ${modeName} │ ${name}${m.dirty() ? ' ●' : ''} │ ${_t('Ln {0}, Col {1}', m.cur.l + 1, m.cur.c + 1)} │ ${lang ? lang.name : _t('plain text')} │ ${W.Syntax.themeLabel(prefs.theme)}${m.wrap ? ' │ ↩ ' + _t('줄 바꿈') : ''}${tally} `;
      const acl = m.suggest();
      const hint = m.msg || (acl ? _t('자동완성: Tab 이전 · Enter 다음 · Backspace 입력 · Shift/Mod+Enter 줄바꿈 · Esc 닫기') : m.mode === 'nav' ? _t('hjkl 0 - 이동 · w 창 · d 삭제 모드 · m 복제 모드 · u 되돌리기 · Shift+U 다시 하기 · e 줄 바꿈 · r 이동 반복 · Shift+O 열기 · Shift+N 새 파일 · Shift+Q 종료 · ? 도움말')
        : m.mode === 'del' ? _t('삭제 모드: x · d 줄 표시 · Enter 표시한 줄 삭제 · hjkl 0 - 이동 · Esc 취소')
        : m.mode === 'dup' ? _t('복제 모드: r 커서 마커 · s src · d dst · w 창 (모든 마커에 적용) · q 탐색 모드 · hjkl 0 - 이동') : m.win.state === 'active' ? _t('Ctrl+p/n/f/b/a/e 이동 · 빈 줄에 {0} + Enter = 대기', m.win.esc) : m.win.hidden ? _t('검색 중 (창 숨김): f 다음 · hjkl 0 - 이동 · Esc 또는 Shift+F 창 다시 보기') : _t('i a f r b d s l p e c · Shift+D 스니펫 · Shift+S 저장 · Shift+O 열기 · Shift+N 새 파일 · Shift+Q 종료'));
      const navAsk = m.prompt && !m.win ? ' ' + m.prompt.label + ': ' : null; // a prompt in navigation mode (r: the count) takes the status line
      html += navAsk != null ? `<div class="wm-row wm-status wm-nprompt">${esc(navAsk)}${cellHtml([{ cls: '', text: m.prompt.value }], 0, Math.max(1, C - cells(navAsk)), null)}</div>`
        : `<div class="wm-row wm-status"><span class="wm-mode wm-${m.mode === 'window' ? m.win.state : m.mode}">${esc(left)}</span><span class="wm-msg">${esc(' ' + hint)}</span></div>`;
      // duplicate mode's markers: cursor markers on their cells, src / dst in the gutter's last column
      if (m.dup) {
        for (const p of m.dup.marks.concat(m.rangeMarks().map(x => Object.assign(x, { rng: true })))) { const q = m.screenOf(p.l, p.c); if (q) html += `<div class="wm-mk${p.rng ? ' rng' : ''}" style="left:calc(${q.col} * var(--cw));top:calc(${q.row} * var(--lh));width:calc(${cellW(Array.from(m.lines[p.l] ? m.lines[p.l].slice(p.c) : '')[0] || ' ')} * var(--cw))"></div>`; }
        const sd = m.dup.src != null && m.dup.src === m.dup.dst ? [[m.dup.src, '⇕']] : [[m.dup.src, 's'], [m.dup.dst, 'd']];
        for (const [l, t] of sd) { if (l == null) continue; const q = m.screenOf(l, 0); if (q) html += `<div class="wm-sd" style="left:calc(${G - 1} * var(--cw));top:calc(${q.row} * var(--lh))">${t}</div>`; }
      }
      // the window: a frame of cells, its content, its top-row prompt
      let caret = null;
      if (m.win && !m.win.hidden) {
        const w = m.win, p = w.pos, ox = p.left, oy = p.top;
        const title = ` witmed · ${w.state === 'active' ? _t('입력') : _t('대기')} `;
        let body = '';
        if (m.menu) {
          const mn = m.menu;
          if (mn.view) { const ls = mn.view.text.split('\n'); for (let i = 0; i < w.h; i++) body += `<div class="wm-wrow">${esc(ls[i] != null ? ls[i] : '')}</div>`; }
          else {
            const vis = Math.max(1, w.h - 1), first = Math.max(0, mn.i - vis + 1), rows = [`${_t('스니펫')} (${mn.items.length}) · ↑↓ · Enter ${_t('보기')} · x ${_t('지우기')} · Esc`];
            for (const s of mn.items.slice(first, first + vis)) rows.push(`${mn.items.indexOf(s) === mn.i ? '▶' : ' '} ${s.name} [${s.store}] ${s.text.split('\n')[0]}`);
            if (!mn.items.length) rows.push(_t('스니펫이 없습니다'));
            rows.forEach((t, i) => { body += `<div class="wm-wrow${i && first + i - 1 === mn.i ? ' sel' : ''}">${esc(t)}</div>`; });
          }
        } else {
          for (let i = 0; i < w.h; i++) { const l = w.scroll + i; body += `<div class="wm-wrow">${l < w.lines.length ? cellHtml([{ cls: '', text: w.lines[l] }], w.hs, w.w, null) : ''}</div>`; }
        }
        let prompt = '';
        if (m.prompt) {
          const v = cells(m.prompt.value), room = Math.max(4, w.w - Math.min(v + 1, Math.max(8, w.w >> 1)));
          let label = m.prompt.label + ': ';
          if (cells(label) > room) label = m.prompt.label.slice(0, indexAtCell(m.prompt.label, room - 3)) + '…: '; // the value keeps its room
          prompt = `<div class="wm-prompt">${esc(label)}${cellHtml([{ cls: '', text: m.prompt.value }], 0, Math.max(1, w.w - cells(label)), null)}</div>`;
          caret = { x: ox + 1 + Math.min(w.w - 1, cells(label) + cells(m.prompt.value.slice(0, m.prompt.caret))), y: oy + 1 };
        } else if (w.state === 'active' && !m.menu) caret = { x: ox + 1 + cells(w.lines[w.r].slice(0, w.c)) - w.hs, y: oy + 1 + w.r - w.scroll };
        html += `<div class="wm-win wm-${w.state} wm-${p.corner}" style="left:calc(${ox} * var(--cw));top:calc(${oy} * var(--lh));width:calc(${w.w + 2} * var(--cw));height:calc(${w.h + 2} * var(--lh))"><div class="wm-title">${esc(title)}</div><div class="wm-body">${body}</div>${prompt}</div>`;
        // the suggestion list: under the word being typed (above it when there is no room), the chosen one marked
        if (acl && caret) {
          const n = acl.items.length, wd = Math.min(C, Math.max(...acl.items.map(cells)) + 2);
          const x = clamp(caret.x - cells(acl.prefix) - 1, 0, Math.max(0, C - wd)), y = caret.y + 1 + n <= R ? caret.y + 1 : Math.max(0, caret.y - n);
          html += `<div class="wm-ac" style="left:calc(${x} * var(--cw));top:calc(${y} * var(--lh));width:calc(${wd} * var(--cw))">${acl.items.map((t, i) => `<div class="wm-wrow${i === acl.i ? ' sel' : ''}"> ${cellHtml([{ cls: '', text: t }], 0, wd - 2, null)} </div>`).join('')}</div>`;
        }
      }
      if (navAsk != null) caret = { x: Math.min(C - 1, cells(navAsk) + cells(m.prompt.value.slice(0, m.prompt.caret))), y: R };
      if (!caret) { const s = m.cursorScreen(); caret = { x: s.col, y: s.row, block: true, w: cellW(Array.from(m.lines[m.cur.l].slice(m.cur.c))[0] || ' ') }; }
      html += `<div class="wm-caret${caret.block ? ' block' : ''}" style="left:calc(${caret.x} * var(--cw));top:calc(${caret.y} * var(--lh));${caret.block ? `width:calc(${caret.w} * var(--cw))` : ''}"></div>`;
      screen.innerHTML = html;
      if (fieldOn()) { ime.style.left = ''; ime.style.top = ''; }
      else { ime.style.left = `calc(${caret.x} * var(--cw) + var(--left, 0px) + 2px)`; ime.style.top = `calc(${caret.y} * var(--lh) + var(--top, 0px) + 2px)`; }
      WM.setTitle(win, `⌨ witmed · ${name}${m.dirty() ? ' ●' : ''}`);
    }
    /* ---------- the key button bar (always shown; top, bottom, right or left), the text field mode ---------- */
    let shift = false, barItems = [], barSig = '', fieldTarget = null;
    /** the active window or a prompt takes text from the text field at the top (text field mode) */
    const fieldOn = () => !!prefs.field && !model.menu && (!!model.prompt || (!!model.win && model.win.state === 'active'));
    const standbyBar = () => !!model.win && model.win.state === 'standby' && !model.win.hidden && !model.prompt && !model.menu;
    function layout() {
      if (!standbyBar()) shift = false;
      model.noAc = !!prefs.field; // in text field mode the touch keyboard's own suggestions do the completing
      const pos = BAR_POS.includes(prefs.barPos) ? prefs.barPos : 'top', side = pos === 'left' || pos === 'right';
      bar.dataset.pos = pos;
      {
        barItems = model.barKeys(shift);
        const mode = prefs.field ? '✎' : '⌨'; // on a side bar the input mode switch shows its icon only (the name is its title)
        const lab = it => it.action === 'shift' ? 'Shift' : it.action === 'input' ? (side ? mode : mode + ' ' + (prefs.field ? _t('텍스트 필드 모드') : _t('키 코드 모드'))) + ' ⇄' : it.label;
        const sig = JSON.stringify(barItems.map(lab)) + shift + prefs.field + pos;
        if (sig !== barSig) {
          barSig = sig;
          const nx = nextBarPos(pos), posBtn = `<button type="button" class="wm-b wm-pos" data-a="pos" title="${esc(POS_TITLE[nx]())}">${POS_ICON[nx]}</button>`;
          const pg = d => `<button type="button" class="wm-b wm-pg" data-a="pg" data-d="${d}" title="${esc(d < 0 ? _t('버튼 바 앞 페이지') : _t('버튼 바 다음 페이지'))}">${side ? (d < 0 ? '⇞' : '⇟') : (d < 0 ? '«' : '»')}</button>`;
          barHead.innerHTML = posBtn + pg(-1); barTail.innerHTML = pg(1) + posBtn; // both ends: page scroll and position
          barKeysEl.innerHTML = barItems.map((it, i) => `<button type="button" class="wm-b${it.action ? ' wm-' + it.action : ''}${it.on ? ' on' : ''}" data-i="${i}"${it.action === 'input' ? ` title="${esc((prefs.field ? _t('텍스트 필드 모드') : _t('키 코드 모드')) + ' — ' + _t('키 코드 모드: 키를 바로 받음 · 텍스트 필드 모드: 위의 텍스트 필드에 입력하고 Enter로 창에 넣음'))}"` : ''}>${esc(lab(it))}</button>`).join('');
        }
      }
      const fo = fieldOn();
      ime.classList.toggle('wm-field', fo);
      ime.placeholder = fo ? (model.prompt ? model.prompt.label : _t('텍스트 입력 · Enter = 창에 넣고 줄바꿈 · 빈 칸에서 ⌫ = 창의 앞 글자 지우기')) : '';
      // what the field holds: a prompt's value (kept the same both ways), or the window's line being typed
      const target = fo ? (model.prompt || 'win') : null;
      if (target !== fieldTarget) { if (target && target !== 'win') ime.value = target.value; else if (fieldTarget && fieldTarget !== 'win') ime.value = ''; fieldTarget = target; }
      if (fo && model.prompt) {
        const p = model.prompt;
        if (ime.value !== p.value) ime.value = p.value;
        if (document.activeElement === ime && (ime.selectionStart !== p.caret || ime.selectionEnd !== p.caret)) ime.setSelectionRange(p.caret, p.caret);
      }
      // the document screen and the text field keep clear of the bar, wherever it is
      const bh = !side ? bar.offsetHeight : 0, bw = side ? bar.offsetWidth : 0;
      const px = (k, v) => box.style.setProperty(k, v + 'px');
      px('--top', (pos === 'top' ? bh : 0) + (fo ? FIELD_H : 0)); px('--ftop', pos === 'top' ? bh : 0);
      px('--bot', pos === 'bottom' ? bh : 0); px('--left', pos === 'left' ? bw : 0); px('--right', pos === 'right' ? bw : 0);
    }
    const FIELD_H = 34;
    const POS_ICON = { top: '▲', bottom: '▼', right: '▶', left: '◀' };
    const POS_TITLE = { top: () => _t('버튼 바를 위로'), bottom: () => _t('버튼 바를 아래로'), right: () => _t('버튼 바를 오른쪽으로'), left: () => _t('버튼 바를 왼쪽으로') };
    /** the text field's line into the window */
    function flushField() { if (model.prompt) return; const v = ime.value; if (!v) return; ime.value = ''; model.type(v); }
    /** a bar key that edits the window's line while it is in the field (⌫ ← → Ctrl+A Ctrl+E) -> whether it did */
    function fieldEdit(it) {
      const v = ime.value, c = !!(it.mods && it.mods.ctrl); let a = ime.selectionStart, b = ime.selectionEnd;
      if (it.key === 'Backspace' && !c) { if (a === b) a = prevIdx(v, a); ime.value = v.slice(0, a) + v.slice(b); ime.setSelectionRange(a, a); return true; }
      if (it.key === 'ArrowLeft') { const x = a === b ? prevIdx(v, a) : a; ime.setSelectionRange(x, x); return true; }
      if (it.key === 'ArrowRight') { const x = a === b ? nextIdx(v, b) : b; ime.setSelectionRange(x, x); return true; }
      if (c && it.key === 'a') { ime.setSelectionRange(0, 0); return true; }
      if (c && it.key === 'e') { ime.setSelectionRange(v.length, v.length); return true; }
      return false;
    }
    /** the keyboard where text is wanted; on a touch screen none elsewhere (the touch keyboard would cover the screen) */
    function focusFor(pending) {
      if (model.wantsText() || pending) ime.focus({ preventScroll: true });
      else if (touchUI) ime.blur();
    }
    bar.addEventListener('click', e => {
      const b = e.target.closest('.wm-b');
      if (b && b.dataset.a === 'pos') { prefs.barPos = nextBarPos(prefs.barPos); savePrefs(); render(); return; } // top -> bottom -> right -> left -> top
      if (b && b.dataset.a === 'pg') { // a page of the keys back or on
        const d = +b.dataset.d, side = bar.dataset.pos === 'left' || bar.dataset.pos === 'right', page = Math.max(40, (side ? barKeysEl.clientHeight : barKeysEl.clientWidth) - 40);
        barKeysEl.scrollBy(side ? { top: d * page, behavior: 'smooth' } : { left: d * page, behavior: 'smooth' }); return;
      }
      const it = b && barItems[+b.dataset.i]; if (!it) return;
      if (it.action === 'shift') { shift = !shift; render(); return; }
      if (it.action === 'input') { flushField(); prefs.field = !prefs.field; savePrefs(); render(); focusFor(); return; }
      shift = false;
      if (fieldOn()) {
        if (model.prompt) { model.prompt.value = ime.value; model.prompt.caret = ime.selectionStart; } // the prompt does the key; the field follows it
        else if (ime.value && fieldEdit(it)) { focusFor(); return; } // with text in the field: ⌫ ← → Ctrl+A Ctrl+E edit it
        else flushField(); // other keys (and any key past an empty field): the field's line into the window first
      }
      const r = model.key(it.key, it.mods || {}), pending = r && typeof r.then === 'function';
      run(r); focusFor(pending); // in the tap: a touch keyboard opens only for a focus given there
    });
    function help() {
      const h = WM.open({ title: _t('witmed 키'), icon: '?', width: 620, height: 560 });
      h.body.innerHTML = `<div class="pad"><table class="grid">${[
        [_t('탐색 모드'), 'h j k l · ← ↓ ↑ → · 0 · -', _t('왼쪽, 아래, 위, 오른쪽, 첫 글자, 끝 글자')],
        ['', 'w', _t('창 모드: 커서 자리에 창을 열고 바로 입력 (크기와 이스케이프 패턴은 대기 상태의 c)')],
        ['', 'd', _t('삭제 모드: x 또는 d로 지울 줄을 표시하고 Enter로 한꺼번에 삭제 (q · Esc 취소, hjkl 0 - 이동)')],
        ['', 'm', _t('복제 모드: 여러 곳을 한 번에 편집')],
        ['', 'e', _t('줄 바꿈 켜고 끄기 (화면에서만)')],
        ['', 'r', _t('마지막 이동을 반복 (상태 줄에서 횟수를 물음)')],
        ['', 'u · Shift+U', _t('되돌리기 · 다시 하기 (분기 없는 diff 스택)')],
        ['', 'Shift+O · Shift+N · Shift+Q', _t('파일 열기 (경로, Tab 완성) · 새 파일 (스크래치 버퍼) · 에디터 종료')],
        ['', 't · Shift+T · ?', _t('색 테마 · 다크/라이트 · 이 도움말')],
        [_t('복제 모드'), 'r', _t('커서 자리에 커서 마커 놓기 / 걷기 (여러 개)')],
        ['', 's · d', _t('src 마커 · dst 마커 (한 쌍, 줄 맨 앞): src 줄부터 dst 줄까지가 범위이고, 범위 안 모든 줄의 맨 앞에 마커가 놓임 (범위를 바꾸면 다시 놓임)')],
        ['', 'w', _t('창 모드 (마커가 있을 때만): 창의 i · a는 모든 마커에 넣고, r · b는 모든 마커에서 지움 (창에 담지 않고, 범위가 있으면 범위 안의 글자만)')],
        ['', 'q', _t('탐색 모드로 (창을 닫아도 복제 모드는 남음)')],
        [_t('창 · 입력'), 'Ctrl+p n f b a e', _t('이전 행, 다음 행, 다음 열, 이전 열, 줄 처음, 줄 끝 (방향키도 됨)')],
        ['', _t('빈 줄에 이스케이프 패턴 + Enter'), _t('그 줄을 지우고 대기 상태로')],
        ['', 'Tab · Enter · Backspace · Shift/Mod+Enter · Esc', _t('자동완성 (이 세션에서 입력한 단어 + 커서 앞뒤 1kB의 단어, 단어는 공백으로 나눔): 이전 항목 · 다음 항목 · 고른 항목 입력 · 자동완성을 무시하고 줄바꿈 · 목록 닫기')],
        [_t('창 · 대기'), 'i · a', _t('창 내용을 커서 자리에 / 줄 끝에 넣고 탐색 모드로')], ['', 'f · Esc · Shift+F', _t('키워드 연쇄 검색 (창을 숨기고 커서를 찾은 단어로, 그동안 hjkl 0 - 이동, 끝에서 처음으로 돌아가지 않음) · 지금 커서 자리에 창 다시 보기')],
        ['', 'r · b', _t('현재 줄을 창 내용 뒤로 (빈 줄이 남음) · 커서 뒤 K글자를 창 내용 뒤로')], ['', 'd', _t('창 버리기 (빈 줄에서는 그 줄도 삭제) 후 탐색 모드로')],
        ['', 's · l · p', _t('스니펫으로 저장 · 스니펫으로 대체 · 스니펫 덧붙이기')], ['', 'e · c', _t('다시 입력 상태로 · 창 크기와 이스케이프 패턴 재설정')],
        ['', 'Shift+D · Shift+S', _t('스니펫 메뉴 (보기, 지우기) · 저장 (같은 이름이면 그 파일에, 다른 이름이면 경로를 물어 새 파일로)')],
        ['', 'Shift+O · Shift+N · Shift+Q', _t('파일 열기 · 새 파일 · 에디터 종료 (버튼 바: Shift 다음 o · n · q)')],
        ['', '← → ↑ ↓ · 0 · -', _t('대기 상태에서도 문서 커서 이동')],
      ].map(([a, b, c]) => `<tr><td>${esc(a)}</td><td class="mono">${esc(b)}</td><td>${esc(c)}</td></tr>`).join('')}</table></div>`;
    }

    /* ---------- input: commands on keydown, text (IME, paste) through the hidden textarea ---------- */
    let composing = false;
    const refocus = () => {
      if (!box.isConnected || document.querySelector('.sliss-ex, .win form.dialog')) return;
      if (touchUI && !model.wantsText()) { if (document.activeElement === ime) ime.blur(); return; }
      if (!box.contains(document.activeElement)) ime.focus({ preventScroll: true });
    };
    /** typed text (key code mode, a prompt); a line break in it is Enter (a touch keyboard may send Enter only so) */
    const feedText = v => { let r; String(v).replace(/\r\n?/g, '\n').split('\n').forEach((p, i) => { if (i) r = model.key('Enter', {}); if (p) model.type(p); }); return r; };
    // a key that waited for a prompt, the server or a dialog (wspc-sliss) draws again and takes the keyboard back
    const run = r => { render(); if (r && typeof r.then === 'function') r.then(() => { render(); refocus(); }, e => { model.msg = e.message; render(); refocus(); }); };
    ime.addEventListener('compositionstart', () => { composing = true; ime.classList.add('composing'); });
    ime.addEventListener('compositionend', () => { composing = false; ime.classList.remove('composing'); if (fieldOn()) return; const v = ime.value; ime.value = ''; if (v) run(feedText(v)); });
    ime.addEventListener('input', () => {
      if (fieldOn() && model.prompt) { // a prompt in text field mode: the field is its value; a line break (Enter sent as text) answers it
        const p = model.prompt, v = ime.value, nl = v.search(/[\r\n]/);
        p.value = nl < 0 ? v : v.slice(0, nl); p.caret = Math.min(ime.selectionStart, p.value.length);
        if (nl >= 0) { run(model.key('Enter', {})); focusFor(); return; }
        render(); return;
      }
      if (fieldOn()) { // text field mode: the line stays in the field; a line break (Enter sent as text) puts it in
        if (!/[\r\n]/.test(ime.value)) return;
        const parts = ime.value.replace(/\r\n?/g, '\n').split('\n'), rest = parts.pop();
        let r; for (const p of parts) { if (p) model.type(p); r = model.key('Enter', { shift: true }); }
        ime.value = fieldOn() ? rest : ''; if (rest && !fieldOn()) model.type(rest);
        run(r); focusFor(); return;
      }
      if (composing) return;
      const v = ime.value; ime.value = ''; if (v) run(feedText(v));
    });
    ime.addEventListener('paste', e => { e.preventDefault(); const t = e.clipboardData.getData('text/plain'); if (t && model.type(t)) render(); });
    ime.addEventListener('keydown', e => {
      if (composing || e.isComposing) return;
      let k = e.key;
      const mods = { ctrl: e.ctrlKey || e.metaKey, alt: e.altKey, shift: e.shiftKey };
      if (fieldOn() && model.prompt) { // a prompt in text field mode: the field edits the value; Enter, Esc, Tab and Ctrl keys go to the prompt
        if (!(k === 'Enter' || k === 'Escape' || k === 'Tab' || mods.ctrl || mods.alt)) return;
        model.prompt.value = ime.value; model.prompt.caret = ime.selectionStart;
        const r = model.key(k, mods); if (r === false) return;
        e.preventDefault(); e.stopPropagation(); run(r); focusFor(); return;
      }
      if (fieldOn()) { // text field mode: the field edits its line; Enter puts it in the window, keys past an empty field go to the window
        const empty = ime.value === '';
        if (k === 'Enter') { e.preventDefault(); flushField(); run(model.key('Enter', { shift: true })); focusFor(); return; }
        if (!mods.ctrl && !mods.alt && (k.length === 1 || k === 'Process' || k === 'Unidentified' || e.keyCode === 229)) return;
        if (!empty && !mods.ctrl && /^(Backspace|Delete|ArrowLeft|ArrowRight|Home|End)$/.test(k)) return;
        flushField();
        const r = model.key(k, mods); if (r === false) return;
        e.preventDefault(); e.stopPropagation(); run(r); focusFor(); return;
      }
      if (model.wantsText() && !mods.ctrl && !mods.alt && (k.length === 1 || k === 'Process' || e.keyCode === 229)) return; // text: the input event
      if (e.keyCode === 229 || k === 'Process' || (k.length === 1 && !/[\x20-\x7e]/.test(k))) { // a command typed with another keyboard layout (e.g. Hangul): the key's place
        const c = /^Key([A-Z])$/.exec(e.code); if (c) k = mods.shift ? c[1] : c[1].toLowerCase(); else if (e.code === 'Digit0') k = '0'; else if (e.code === 'Minus') k = '-';
        ime.value = '';
      }
      if (mods.shift && /^[a-z]$/.test(k)) k = k.toUpperCase(); // Shift+letter is the capital (Shift+D, Shift+S, Shift+T) whatever the layout said
      const r = model.key(k, mods);
      if (r === false) return;
      e.preventDefault(); e.stopPropagation();
      run(r);
    });
    box.addEventListener('mousedown', e => {
      if (e.target.closest('.wm-bar')) { e.preventDefault(); return; } // buttons keep the keyboard where it is
      if (e.target === ime && fieldOn()) return; // the text field places its own caret
      e.preventDefault(); if (!touchUI || model.wantsText()) ime.focus({ preventScroll: true });
      if (model.prompt || model.menu || (model.win && model.win.state === 'active')) return;
      const r = screen.getBoundingClientRect(), row = Math.floor((e.clientY - r.top) / lh), x = Math.floor((e.clientX - r.left) / cw);
      if (row < 0 || row >= model.docRows()) return;
      if (model.win && e.target.closest('.wm-win')) return;
      const p = model.posAt(row, x); if (!p) return;
      model.cur.l = p.l; model.cur.c = p.c; model.wantX = null; model.mark = null; model.chain = null;
      render();
    });
    if (typeof ResizeObserver === 'function') { const ro = new ResizeObserver(() => { remeasure = true; if (box.isConnected) render(); }); ro.observe(box); } // a new window size: the cell measured again
    win.onClose = () => { if (!quitting && model.dirty() && !confirm(_t('witmed: 저장하지 않은 변경이 있습니다. 닫을까요?'))) return false; };
    render();
    if (!touchUI) setTimeout(() => ime.focus({ preventScroll: true }), 0); // on a touch screen the keyboard waits for a tap
    win.witmed = model;
    return win;
  };
})(typeof window !== 'undefined' ? window : globalThis);
