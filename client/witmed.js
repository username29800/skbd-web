/*
 * sboard pad — witmed's window: the text mode editor (shared/witmed.js, SBWitmed) drawn on a screen of the pad
 * (spec 4a). The model does the editing; this file draws it on a grid of character cells, takes the keys and the
 * text, and is the model's host: the files, the snippets and the settings.
 *
 * Inline window: the window (w in navigation mode) opens under the cursor's line and pushes the lines below it down;
 * two rows at first (a row of text and its status row), a row more with each line break, never fewer; its last row is
 * its status row (lines · characters · row:column), which a prompt the window needs takes while it is asked.
 *
 * A text segObj (opts.doc) opens in witmed as its document: Shift+S with the same name saves it back to the segObj
 * (the pad writes a new file and card for the same segment; doc.save). Otherwise the files are the pad's own: kept
 * with its settings (the client data storage model, client/store.js: the browser's data or the .sbml file), per
 * instance. A path is "/folder/name.ext"; Shift+O opens one (Tab completes), Shift+S saves (the same name: that file;
 * another name: asks for the folder, a new pad file). Snippets (s, l, p, Shift+D) are the pad's text snippets, kept
 * the same way, and so are the instance's own syntax rule files (data.rules, SBSyntax.load / add / remove).
 *
 *   const ed = SBWitmedUI.open({ el, load(): data, save(data), padTheme(): { name, dark }, help(), onClose(),
 *                                doc?: { name, ext, text, save(text) -> Promise<{ version }> } })
 *   ed.close()   ed.model   ed.render()
 * Browser only: window.SBWitmedUI.
 */
(function (root) {
  'use strict';
  const W = root.SBWitmed, SX = root.SBSyntax;
  if (!W) return;
  const { Model, cells, indexAtCell, normPath, BAR_POS, nextBarPos, DEFAULTS } = W;
  const _t = root._t || (s => s);
  const TAB = 4;
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const cellW = ch => cells(ch);
  const nextIdx = (s, i) => i >= s.length ? s.length : i + (/[\ud800-\udbff]/.test(s[i]) && /[\udc00-\udfff]/.test(s[i + 1] || '') ? 2 : 1);
  const prevIdx = (s, i) => i <= 0 ? 0 : i - (/[\udc00-\udfff]/.test(s[i - 1]) && /[\ud800-\udbff]/.test(s[i - 2] || '') ? 2 : 1);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  /** split highlighted html (flat spans of escaped text) into [{ cls, text }] */
  function segments(html) {
    const un = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
    const out = [];
    for (const m of html.matchAll(/<span class="tk-([a-z]+)">([\s\S]*?)<\/span>|([^<]+)/g)) out.push(m[3] != null ? { cls: '', text: un(m[3]) } : { cls: 'tk-' + m[1], text: un(m[2]) });
    return out;
  }
  /** cells [from, from + n) of a line's segments as html on the cell grid (wide and other non-ASCII characters in boxes) */
  function cellHtml(segs, from, n, mark) {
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
  const padTo = (s, n) => { s = String(s); const c = cells(s); return c >= n ? s : s + ' '.repeat(n - c); };
  const typeOfExt = ext => String(ext || 'txt').toLowerCase().replace(/^\./, '') || 'txt';
  /** a path's folder ("/" for the root) */
  const folderOf = p => { const i = normPath(p).lastIndexOf('/'); return i <= 0 ? '/' : normPath(p).slice(0, i); };
  const splitName = p => { const b = normPath(p).split('/').pop(), d = b.lastIndexOf('.'); return d > 0 ? { name: b.slice(0, d), ext: b.slice(d + 1) } : { name: b, ext: 'txt' }; };

  /* ---------------- the pad's data for witmed: { prefs, files: { path: { text, v, at } }, snippets: [{ name, text }], rules: [rule file] } ---------------- */
  function cleanData(d) {
    d = d && typeof d === 'object' ? d : {};
    const files = {};
    if (d.files && typeof d.files === 'object') for (const p in d.files) { const f = d.files[p]; if (f && typeof f.text === 'string') files[normPath(p)] = { text: f.text, v: +f.v || 1, at: f.at || null }; }
    const snippets = Array.isArray(d.snippets) ? d.snippets.filter(s => s && typeof s.name === 'string' && typeof s.text === 'string').map(s => ({ name: s.name, text: s.text })) : [];
    const rules = Array.isArray(d.rules) ? d.rules.filter(r => r && typeof r === 'object' && typeof r.name === 'string') : [];
    return { prefs: Object.assign({}, d.prefs), files, snippets, rules };
  }
  /** the instance's own syntax rule files into the highlighter (kept with witmed's data when they change) */
  function useRules(data, keep) {
    if (!SX) return;
    SX.load(data.rules);
    SX.onSave = list => { data.rules = list.slice(); keep(); };
  }

  function open(o) {
    const el = o.el, data = cleanData(o.load ? o.load() : null);
    const keep = () => { if (o.save) o.save(data); };
    const touchUI = !!(root.matchMedia && root.matchMedia('(pointer: coarse)').matches); // a touch screen: the text field first
    const prefs = Object.assign({ theme: null, dark: true, wrap: false, barPos: 'top', field: touchUI, last: null }, DEFAULTS, data.prefs);
    const savePrefs = () => { data.prefs = prefs; keep(); };
    useRules(data, keep);
    const doc = o.doc && typeof o.doc.text === 'string' ? o.doc : null; // a text segObj, open as the document
    const DOC = '\u0000segObj'; // the open file's path while the document is the segObj (no pad file has it)

    el.innerHTML = '';
    const $ = (tag, cls) => { const e = document.createElement(tag); if (cls) e.className = cls; return e; };
    const box = $('div', 'witmed'), screen = $('div', 'wm-screen'), ime = $('textarea', 'wm-ime');
    const bar = $('div', 'wm-bar'), barHead = $('div', 'wm-end'), barKeysEl = $('div', 'wm-keys'), barTail = $('div', 'wm-end');
    ime.spellcheck = false; ime.setAttribute('autocapitalize', 'off'); ime.setAttribute('autocomplete', 'off'); ime.setAttribute('aria-label', 'witmed'); ime.rows = 1;
    bar.setAttribute('role', 'toolbar'); bar.setAttribute('aria-label', _t('키바인딩'));
    bar.append(barHead, barKeysEl, barTail);
    box.append(bar, screen, ime); el.append(box);
    box.tabIndex = -1;
    el.hidden = false;

    /* ---------- the host: the pad's files and snippets ---------- */
    let path = null; // the open file's path (null: a scratch buffer)
    let lang = SX ? SX.forExt('txt') : null, hl = null;
    const setLang = ext => { lang = SX ? SX.forExt(ext) : null; hl = null; };
    const host = {
      snippets: () => data.snippets.map(s => ({ name: s.name, text: s.text, store: 'pad' })),
      saveSnippet(name, text) { data.snippets = data.snippets.filter(s => s.name !== name).concat([{ name, text }]); keep(); },
      deleteSnippet(s) { data.snippets = data.snippets.filter(x => x.name !== s.name); keep(); },
      commit(text) {
        if (path === DOC) return doc.save(text);
        const f = data.files[path] || (data.files[path] = { text: '', v: 0 });
        f.text = text; f.v = (f.v || 0) + 1; f.at = new Date().toISOString(); keep();
        return { version: f.v };
      },
      /** a new file name.ext in the folder dir (refused when one is there already: the same name opens it) */
      saveAs(name, ext, text, dir) {
        const p = normPath(dir + '/' + name + '.' + typeOfExt(ext));
        if (data.files[p]) throw new Error(_t('이미 있는 파일입니다: {0}', p));
        data.files[p] = { text, v: 1, at: new Date().toISOString() };
        path = p; prefs.last = p; savePrefs(); setLang(typeOfExt(ext));
        return { name, ext: typeOfExt(ext), eid: p };
      },
      folders: () => [...new Set(['/'].concat(Object.keys(data.files).map(folderOf)))].sort(),
      here: () => path && path !== DOC ? folderOf(path) : '/',
      paths: () => Object.keys(data.files).sort(),
      open(p) {
        const f = data.files[normPath(p)]; if (!f) return null;
        path = normPath(p); prefs.last = path; savePrefs();
        const nm = splitName(path); setLang(nm.ext);
        return { text: f.text, name: nm.name, ext: nm.ext, eid: path };
      },
      reset() { path = null; if (prefs.last !== DOC) { prefs.last = null; savePrefs(); } setLang('txt'); },
      quit() { close(); },
      asked() { if (box.isConnected) { render(); focusFor(true); } },
      saveSettings(s) { Object.assign(prefs, { w: s.w, h: s.h, esc: s.esc }); savePrefs(); },
      saveWrap(on) { prefs.wrap = on; savePrefs(); },
      theme: () => nextTheme(),
      dark: () => toggleDark(),
      help: () => { if (o.help) o.help(); },
    };
    const first = doc ? (path = DOC, setLang(typeOfExt(doc.ext)), { text: doc.text, name: doc.name, ext: typeOfExt(doc.ext), eid: DOC })
      : prefs.last && data.files[prefs.last] ? host.open(prefs.last) : null;
    const model = new Model(first ? first.text : '', Object.assign({ host, wrap: prefs.wrap, settings: { w: prefs.w, h: prefs.h, esc: prefs.esc } }, first || {}));

    /* ---------- theme: the pad's own (by default), or one of the editor schemes; t steps through them, Shift+T dark / light ---------- */
    const themeNow = () => {
      if (prefs.theme) return { name: prefs.theme, dark: !!prefs.dark };
      const p = o.padTheme ? o.padTheme() : { name: 'sboard', dark: true };
      return { name: 'sb:' + p.name, dark: !!p.dark };
    };
    const themeName = () => prefs.theme ? (SX ? SX.themeLabel(prefs.theme) : prefs.theme) : _t('패드 테마');
    function applyTheme() {
      if (!SX) return;
      const t = themeNow(), v = SX.themeVars(t.name, t.dark);
      for (const k in v) box.style.setProperty(k, v[k]);
      box.classList.toggle('dark', t.dark);
    }
    function nextTheme() {
      const list = [null].concat(SX ? Object.keys(SX.THEMES).filter(k => !SX.THEMES[k].host) : []);
      const i = list.indexOf(prefs.theme || null);
      if (prefs.theme == null) prefs.dark = themeNow().dark;
      prefs.theme = list[(i + 1) % list.length]; savePrefs(); applyTheme();
      model.msg = _t('색 테마: {0}', themeName());
    }
    function toggleDark() {
      if (prefs.theme == null) { const t = themeNow(); prefs.theme = t.name; prefs.dark = t.dark; } // off the pad's theme: its colours, the other mode
      prefs.dark = !prefs.dark; savePrefs(); applyTheme();
      model.msg = prefs.dark ? _t('다크 모드로 바꿨습니다') : _t('라이트 모드로 바꿨습니다');
    }
    applyTheme();

    /* ---------- cell metrics: one cell from an invisible run of 320 characters, measured again on a resize and 400 ms on ---------- */
    let cw = 8, lh = 18, measuredAt = -Infinity, remeasure = true;
    const PROBE_N = 320, REMEASURE_MS = 400;
    function measureCell() {
      const probe = document.createElement('span');
      probe.textContent = 'M'.repeat(PROBE_N); probe.className = 'wm-probe'; probe.setAttribute('aria-hidden', 'true');
      probe.style.cssText = 'position:absolute;display:inline-block;visibility:hidden;white-space:pre;left:0;top:0'; // inline-block: its height is the line height
      screen.appendChild(probe);
      const pr = probe.getBoundingClientRect();
      probe.remove();
      cw = pr.width / PROBE_N || 8;
      lh = pr.height || parseFloat(getComputedStyle(screen).lineHeight) || 18;
      box.style.setProperty('--cw', cw + 'px'); box.style.setProperty('--lh', lh + 'px');
      measuredAt = Date.now(); remeasure = false;
    }
    function measure() {
      if (remeasure || Date.now() - measuredAt > REMEASURE_MS) measureCell();
      const r = screen.getBoundingClientRect(); // inside the bar and the text field
      model.view.rows = Math.max(6, Math.floor(r.height / lh) || 24);
      model.view.cols = Math.max(20, Math.floor(r.width / cw) || 80);
      model.view.gutter = Math.max(4, String(model.lines.length).length + 2);
    }

    /* ---------- highlighting: one state per line, recomputed when the text changes ---------- */
    let hlRev = -1;
    function lineSegs(l) {
      if (hlRev !== model.rev || !hl) { hl = []; hlRev = model.rev; }
      if (!lang) return [{ cls: '', text: model.lines[l] }];
      for (let i = hl.length; i <= l; i++) { const r = SX.highlight(lang, model.lines[i], i ? hl[i - 1].state : null); hl.push({ segs: segments(r.html), state: r.state }); }
      return hl[l].segs;
    }

    /* ---------- drawing ---------- */
    function winRowHtml(w, inner, cls) {
      const G = model.view.gutter;
      return `<div class="wm-row wm-wline"><span class="wm-gut">${padTo('', G)}</span>${' '.repeat(Math.max(0, w.left - G))}<span class="wm-w wm-${w.state}${cls ? ' ' + cls : ''}" style="width:calc(${w.w} * var(--cw))">${inner}</span></div>`;
    }
    function render() {
      layout();
      measure();
      const m = model, R = m.docRows(), C = m.view.cols, G = m.view.gutter, TC = m.textCols();
      if (m.win) m.winScroll();
      const vrows = m.visualRows();
      const markOff = m.mark ? [m.mark.from, m.mark.to] : null;
      const dRange = m.dup && m.dup.src != null && m.dup.dst != null ? [Math.min(m.dup.src, m.dup.dst), Math.max(m.dup.src, m.dup.dst)] : null;
      const w = m.win && !m.win.hidden ? m.win : null;
      let html = '', caret = null, winY = -1;
      for (let r = 0; r < R; r++) {
        const vr = vrows[r];
        if (!vr) { html += `<div class="wm-row"><span class="wm-gut">${padTo('~', G)}</span></div>`; continue; }
        if (vr.win != null) { // the inline window: its text rows, then its status row
          if (winY < 0) winY = r;
          const T = m.textRows();
          if (vr.win === 'status') {
            if (m.prompt) {
              const v = cells(m.prompt.value), room = Math.max(4, w.w - Math.min(v + 1, Math.max(8, w.w >> 1)));
              let label = m.prompt.label + ': ';
              if (cells(label) > room) label = m.prompt.label.slice(0, indexAtCell(m.prompt.label, room - 3)) + '…: '; // the value keeps its room
              html += winRowHtml(w, esc(label) + cellHtml([{ cls: '', text: m.prompt.value }], 0, Math.max(1, w.w - cells(label)), null), 'wm-wstat wm-prompt');
              caret = { x: w.left + Math.min(w.w - 1, cells(label) + cells(m.prompt.value.slice(0, m.prompt.caret))), y: r };
            } else {
              const st = m.winStatus(), s = ` ${w.state === 'active' ? _t('입력') : _t('대기')} │ ${_t('{0}줄 · {1}자 · {2}:{3}', st.lines, st.chars, st.row, st.col)} `;
              html += winRowHtml(w, cellHtml([{ cls: '', text: s }], 0, w.w, null), 'wm-wstat');
            }
            continue;
          }
          const i = vr.win;
          if (m.menu) {
            const mn = m.menu, vis = Math.max(1, T - 1), first = Math.max(0, mn.i - vis + 1);
            let t, sel = false;
            if (mn.view) t = mn.view.text.split('\n')[i] || '';
            else if (i === 0) t = `${_t('스니펫')} (${mn.items.length}) · ↑↓ · Enter ${_t('보기')} · x ${_t('지우기')} · Esc`;
            else if (!mn.items.length) t = i === 1 ? _t('스니펫이 없습니다') : '';
            else { const s = mn.items[first + i - 1]; t = s ? `${first + i - 1 === mn.i ? '▶' : ' '} ${s.name}  ${s.text.split('\n')[0]}` : ''; sel = !!s && first + i - 1 === mn.i; }
            html += winRowHtml(w, cellHtml([{ cls: '', text: t }], 0, w.w, null), sel ? 'sel' : '');
            continue;
          }
          const l = w.scroll + i;
          html += winRowHtml(w, l < w.lines.length ? cellHtml([{ cls: '', text: w.lines[l] }], w.hs, w.w, null) : '');
          if (w.state === 'active' && !m.prompt && l === w.r) caret = { x: w.left + cells(w.lines[w.r].slice(0, w.c)) - w.hs, y: r };
          continue;
        }
        const l = vr.l, s = m.lines[l];
        const lineOff = m.off(l, 0), mk = markOff && markOff[1] > lineOff && markOff[0] <= lineOff + s.length ? [markOff[0] - lineOff, markOff[1] - lineOff] : null;
        const gut = vr.sub ? padTo(' '.repeat(G - 2) + '↪', G) : padTo(String(l + 1).padStart(G - 1), G); // a wrapped row: ↪ in the gutter
        const body = m.wrap ? cellHtml(lineSegs(l), cells(s.slice(0, vr.start)), cells(s.slice(vr.start, vr.end)), mk) : cellHtml(lineSegs(l), m.left, TC, mk);
        const rng = m.dup && dRange && l >= dRange[0] && l <= dRange[1];
        html += `<div class="wm-row${l === m.cur.l ? ' cur' : ''}${m.del && m.del.has(l) ? ' wm-del' : ''}${rng ? ' wm-rng' : ''}"><span class="wm-gut">${gut}</span>${body}</div>`;
      }
      // the editor's status line: mode, file, position, message
      const modeName = m.mode === 'nav' ? _t('탐색') : m.mode === 'del' ? _t('삭제') : m.mode === 'dup' ? _t('복제') : (m.dup ? _t('복제') + ' · ' : '') + (m.win.state === 'active' ? _t('창 · 입력') : m.win.hidden ? _t('창 · 검색') : _t('창 · 대기'));
      const tally = m.mode === 'del' ? ' │ ' + _t('표시 {0}줄', m.del.size) : m.dup ? ' │ ' + _t('마커 {0}', m.dup.marks.length + m.rangeMarks().length) + (m.dup.src != null ? ' · src ' + (m.dup.src + 1) : '') + (m.dup.dst != null ? ' · dst ' + (m.dup.dst + 1) : '') : '';
      const name = path || _t('새 문서');
      const left = ` ${modeName} │ ${name}${m.dirty() ? ' ●' : ''} │ ${_t('Ln {0}, Col {1}', m.cur.l + 1, m.cur.c + 1)} │ ${lang ? lang.name : _t('plain text')} │ ${themeName()}${m.wrap ? ' │ ↩ ' + _t('줄 바꿈') : ''}${tally} `;
      const acl = m.suggest();
      const hint = m.msg || (acl ? _t('자동완성: Tab 이전 · Enter 다음 · Backspace 입력 · Shift/Mod+Enter 줄바꿈 · Esc 닫기') : m.mode === 'nav' ? _t('hjkl 0 - 이동 · w 창 · d 삭제 모드 · m 복제 모드 · u 되돌리기 · Shift+U 다시 하기 · e 줄 바꿈 · r 이동 반복 · Shift+O 열기 · Shift+N 새 파일 · Shift+Q 종료 · ? 도움말')
        : m.mode === 'del' ? _t('삭제 모드: x · d 줄 표시 · Enter 표시한 줄 삭제 · hjkl 0 - 이동 · Esc 취소')
        : m.mode === 'dup' ? _t('복제 모드: r 커서 마커 · s src · d dst · w 창 (모든 마커에 적용) · q 탐색 모드 · hjkl 0 - 이동') : m.win.state === 'active' ? _t('Ctrl+p/n/f/b/a/e 이동 · 빈 줄에 {0} + Enter = 대기', m.win.esc) : m.win.hidden ? _t('검색 중 (창 숨김): f 다음 · hjkl 0 - 이동 · Esc 또는 Shift+F 창 다시 보기') : _t('i a f r b d s l p e c · Shift+D 스니펫 · Shift+S 저장 · Shift+O 열기 · Shift+N 새 파일 · Shift+Q 종료'));
      const navAsk = m.prompt && !m.win ? ' ' + m.prompt.label + ': ' : null; // a prompt outside a window (r: the count, Shift+O …) takes the status line
      html += navAsk != null ? `<div class="wm-row wm-status wm-nprompt">${esc(navAsk)}${cellHtml([{ cls: '', text: m.prompt.value }], 0, Math.max(1, C - cells(navAsk)), null)}</div>`
        : `<div class="wm-row wm-status"><span class="wm-mode wm-${m.mode === 'window' ? m.win.state : m.mode}">${esc(left)}</span><span class="wm-msg">${esc(' ' + hint)}</span></div>`;
      // duplicate mode's markers: cursor markers on their cells, src / dst in the gutter's last column
      if (m.dup) {
        for (const p of m.dup.marks.concat(m.rangeMarks().map(x => Object.assign(x, { rng: true })))) { const q = m.screenOf(p.l, p.c); if (q) html += `<div class="wm-mk${p.rng ? ' rng' : ''}" style="left:calc(${q.col} * var(--cw));top:calc(${q.row} * var(--lh));width:calc(${cellW(Array.from(m.lines[p.l] ? m.lines[p.l].slice(p.c) : '')[0] || ' ')} * var(--cw))"></div>`; }
        const sd = m.dup.src != null && m.dup.src === m.dup.dst ? [[m.dup.src, '⇕']] : [[m.dup.src, 's'], [m.dup.dst, 'd']];
        for (const [l, t] of sd) { if (l == null) continue; const q = m.screenOf(l, 0); if (q) html += `<div class="wm-sd" style="left:calc(${G - 1} * var(--cw));top:calc(${q.row} * var(--lh))">${t}</div>`; }
      }
      // the suggestion list: under the word being typed (above it when there is no room), the chosen one marked
      if (acl && caret) {
        const n = acl.items.length, wd = Math.min(C, Math.max(...acl.items.map(cells)) + 2);
        const x = clamp(caret.x - cells(acl.prefix) - 1, 0, Math.max(0, C - wd)), y = caret.y + 1 + n <= R ? caret.y + 1 : Math.max(0, caret.y - n);
        html += `<div class="wm-ac" style="left:calc(${x} * var(--cw));top:calc(${y} * var(--lh));width:calc(${wd} * var(--cw))">${acl.items.map((t, i) => `<div class="wm-arow${i === acl.i ? ' sel' : ''}"> ${cellHtml([{ cls: '', text: t }], 0, wd - 2, null)} </div>`).join('')}</div>`;
      }
      if (navAsk != null) caret = { x: Math.min(C - 1, cells(navAsk) + cells(m.prompt.value.slice(0, m.prompt.caret))), y: R };
      if (!caret) { const s = m.cursorScreen(); caret = { x: s.col, y: s.row, block: true, w: cellW(Array.from(m.lines[m.cur.l].slice(m.cur.c))[0] || ' ') }; }
      html += `<div class="wm-caret${caret.block ? ' block' : ''}" style="left:calc(${caret.x} * var(--cw));top:calc(${caret.y} * var(--lh));${caret.block ? `width:calc(${caret.w} * var(--cw))` : ''}"></div>`;
      screen.innerHTML = html;
      screen.dataset.winTop = winY;
      if (fieldOn()) { ime.style.left = ''; ime.style.top = ''; }
      else { ime.style.left = `calc(${caret.x} * var(--cw) + var(--left, 0px) + 2px)`; ime.style.top = `calc(${caret.y} * var(--lh) + var(--top, 0px) + 2px)`; }
    }

    /* ---------- the key button bar (always shown; top, bottom, right or left), the text field mode ---------- */
    let shift = false, barItems = [], barSig = '', fieldTarget = null;
    /** the active window or a prompt takes text from the text field (text field mode) */
    const fieldOn = () => !!prefs.field && !model.menu && (!!model.prompt || (!!model.win && model.win.state === 'active'));
    const standbyBar = () => !!model.win && model.win.state === 'standby' && !model.win.hidden && !model.prompt && !model.menu;
    const FIELD_H = 34;
    const POS_ICON = { top: '▲', bottom: '▼', right: '▶', left: '◀' };
    const POS_TITLE = { top: () => _t('버튼 바를 위로'), bottom: () => _t('버튼 바를 아래로'), right: () => _t('버튼 바를 오른쪽으로'), left: () => _t('버튼 바를 왼쪽으로') };
    function layout() {
      if (!standbyBar()) shift = false;
      model.noAc = !!prefs.field; // in text field mode the touch keyboard's own suggestions do the completing
      const pos = BAR_POS.includes(prefs.barPos) ? prefs.barPos : 'top', side = pos === 'left' || pos === 'right';
      bar.dataset.pos = pos;
      barItems = model.barKeys(shift);
      const mode = prefs.field ? '✎' : '⌨'; // on a side bar the input mode switch shows its icon only (the name is its title)
      const lab = it => it.action === 'shift' ? 'Shift' : it.action === 'input' ? (side ? mode : mode + ' ' + (prefs.field ? _t('텍스트 필드 모드') : _t('키 코드 모드'))) + ' ⇄' : it.label;
      const sig = JSON.stringify(barItems.map(lab)) + shift + prefs.field + pos;
      if (sig !== barSig) {
        barSig = sig;
        const nx = nextBarPos(pos), posBtn = `<button type="button" class="wm-b wm-pos" data-a="pos" title="${esc(POS_TITLE[nx]())}">${POS_ICON[nx]}</button>`;
        const pg = d => `<button type="button" class="wm-b wm-pg" data-a="pg" data-d="${d}" title="${esc(d < 0 ? _t('버튼 바 앞 페이지') : _t('버튼 바 다음 페이지'))}">${side ? (d < 0 ? '⇞' : '⇟') : (d < 0 ? '«' : '»')}</button>`;
        const quit = `<button type="button" class="wm-b wm-quit" data-a="quit" title="${esc(_t('witmed 닫기 (Shift+Q)'))}">✕</button>`;
        barHead.innerHTML = posBtn + pg(-1); barTail.innerHTML = pg(1) + posBtn + quit; // both ends: page scroll and position
        barKeysEl.innerHTML = barItems.map((it, i) => `<button type="button" class="wm-b${it.action ? ' wm-' + it.action : ''}${it.on ? ' on' : ''}" data-i="${i}"${it.action === 'input' ? ` title="${esc((prefs.field ? _t('텍스트 필드 모드') : _t('키 코드 모드')) + ' — ' + _t('키 코드 모드: 키를 바로 받음 · 텍스트 필드 모드: 위의 텍스트 필드에 입력하고 Enter로 창에 넣음'))}"` : ''}>${esc(lab(it))}</button>`).join('');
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
      else box.focus({ preventScroll: true }), ime.focus({ preventScroll: true });
    }
    bar.addEventListener('click', e => {
      const b = e.target.closest('.wm-b');
      if (b && b.dataset.a === 'pos') { prefs.barPos = nextBarPos(prefs.barPos); savePrefs(); render(); return; } // top -> bottom -> right -> left -> top
      if (b && b.dataset.a === 'quit') { run(model.key('Q', {})); focusFor(true); return; }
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

    /* ---------- input: commands on keydown, text (IME, paste) through the hidden textarea ---------- */
    let composing = false, closed = false;
    /** typed text (key code mode, a prompt); a line break in it is Enter (a touch keyboard may send Enter only so) */
    const feedText = v => { let r; String(v).replace(/\r\n?/g, '\n').split('\n').forEach((p, i) => { if (i) r = model.key('Enter', {}); if (p) model.type(p); }); return r; };
    const refocus = () => { if (closed) return; if (touchUI && !model.wantsText()) { if (document.activeElement === ime) ime.blur(); return; } ime.focus({ preventScroll: true }); };
    // a key that waited for a prompt draws again and takes the keyboard back
    const run = r => { if (closed) return; render(); if (r && typeof r.then === 'function') r.then(() => { if (!closed) { render(); refocus(); } }, e => { model.msg = e.message; if (!closed) { render(); refocus(); } }); };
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
      if (k === 'F1') return; // the pad's guide
      if (fieldOn() && model.prompt) { // a prompt in text field mode: the field edits the value; Enter, Esc, Tab and Ctrl keys go to the prompt
        if (!(k === 'Enter' || k === 'Escape' || k === 'Tab' || mods.ctrl || mods.alt)) return;
        model.prompt.value = ime.value; model.prompt.caret = ime.selectionStart;
        const r = model.key(k, mods); if (r === false) return;
        e.preventDefault(); run(r); focusFor(); return;
      }
      if (fieldOn()) { // text field mode: the field edits its line; Enter puts it in the window, keys past an empty field go to the window
        const empty = ime.value === '';
        if (k === 'Enter') { e.preventDefault(); flushField(); run(model.key('Enter', { shift: true })); focusFor(); return; }
        if (!mods.ctrl && !mods.alt && (k.length === 1 || k === 'Process' || k === 'Unidentified' || e.keyCode === 229)) return;
        if (!empty && !mods.ctrl && /^(Backspace|Delete|ArrowLeft|ArrowRight|Home|End)$/.test(k)) return;
        flushField();
        const r = model.key(k, mods); if (r === false) return;
        e.preventDefault(); run(r); focusFor(); return;
      }
      if (model.wantsText() && !mods.ctrl && !mods.alt && (k.length === 1 || k === 'Process' || e.keyCode === 229)) return; // text: the input event
      if (e.keyCode === 229 || k === 'Process' || (k.length === 1 && !/[\x20-\x7e]/.test(k))) { // a command typed with another keyboard layout (e.g. Hangul): the key's place
        const c = /^Key([A-Z])$/.exec(e.code || ''); if (c) k = mods.shift ? c[1] : c[1].toLowerCase(); else if (e.code === 'Digit0') k = '0'; else if (e.code === 'Minus') k = '-';
        ime.value = '';
      }
      if (mods.shift && /^[a-z]$/.test(k)) k = k.toUpperCase(); // Shift+letter is the capital (Shift+D, Shift+S, Shift+T) whatever the layout said
      const r = model.key(k, mods);
      if (r === false) return;
      e.preventDefault();
      run(r);
    });
    // keys stay in the editor: the pad's own shortcuts (Ctrl+Z, Esc, the text keyboard) do not see them; F1 still opens the guide
    box.addEventListener('keydown', e => { if (e.key !== 'F1') e.stopPropagation(); });
    box.addEventListener('mousedown', e => {
      if (e.target.closest('.wm-bar')) { e.preventDefault(); return; } // buttons keep the keyboard where it is
      if (e.target === ime && fieldOn()) return; // the text field places its own caret
      e.preventDefault(); if (!touchUI || model.wantsText()) ime.focus({ preventScroll: true });
      if (model.prompt || model.menu || (model.win && model.win.state === 'active')) return;
      const r = screen.getBoundingClientRect(), row = Math.floor((e.clientY - r.top) / lh), x = Math.floor((e.clientX - r.left) / cw);
      if (row < 0 || row >= model.docRows()) return;
      const p = model.posAt(row, x); if (!p) return; // the window's rows: not the document
      model.cur.l = p.l; model.cur.c = p.c; model.wantX = null; model.mark = null; model.chain = null;
      render();
    });
    let ro = null;
    if (typeof ResizeObserver === 'function') { ro = new ResizeObserver(() => { remeasure = true; if (!closed) render(); }); ro.observe(box); } // a new size: the cell measured again
    function close() {
      if (closed) return;
      closed = true; if (ro) ro.disconnect();
      el.hidden = true; el.innerHTML = '';
      if (o.onClose) o.onClose();
    }
    render();
    if (!touchUI) setTimeout(() => { if (!closed) ime.focus({ preventScroll: true }); }, 0); // on a touch screen the keyboard waits for a tap
    return { model, render, close, applyTheme, get closed() { return closed; }, get path() { return path; } };
  }

  root.SBWitmedUI = { open, cleanData };
})(typeof window !== 'undefined' ? window : globalThis);
