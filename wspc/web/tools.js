/* wspc-web tools: calculator & graph, word cloud, diagram and progressive
 * 4-D knowledge graph, data conversion (encodings, base-n, hashes), markup templates, clipboards, snippets.
 * Every tool opens as a window or embeds into an explorer pane (opts.embed). */
(function (root) {
  'use strict';
  const W = root.WSPC, { $, esc } = WM;
  function mount(opts, title, icon, w, h) {
    if (opts && opts.embed) { opts.embed.innerHTML = ''; return { body: opts.embed, embedded: true }; }
    return WM.open({ title, icon, width: w, height: h });
  }
  const insertIntoEditor = t => { const ed = W.activeEditor; if (!ed) return W.toast(_t('열린 편집기가 없습니다')); ed.apply((k, s, o) => s ? { from: s[0], to: s[1], ins: t, caret: t.length } : { from: o, to: o, ins: t, caret: t.length }, 'edit'); ed.focus(); };

  /* ================= engineering / graphing calculator (client/calc.js) =================
   * Button-first: a keypad drives the expression line (the keyboard works too). Memory is ten registers R0-R9 (+ ans),
   * kept in the instance data "calc"; STO / RCL / M+ / M- arm a register operation that the next register click
   * completes, and expressions and graphs may use R0-R9 by name. Export writes the registers and the tape, the graph
   * (png) or a script into a new workspace entry.
   * Scripts are line based, and their interactive input and output go through popup windows:
   *   input R1 "prompt"        popup asking for a value (an expression); input always lands in a register
   *   R2 = expr                 assign (only registers and ans can be assigned)
   *   print "text", expr, ...   append a line to the output popup
   *   label name / goto name / if <expr> <op> <expr> goto name   (op: < <= > >= == !=)
   *   end                       stop;  # comment
   * A run stops after 100000 steps or with the output popup's stop button. */
  const REGS = 10, regName = i => 'R' + i;
  const SCRIPT_SAMPLE = [
    '# ' + _t('원의 넓이와 둘레: 입력은 레지스터로 받습니다'),
    `input R1 "${_t('반지름?')}"`,
    'R2 = pi * R1^2',
    'R3 = 2 * pi * R1',
    `print "${_t('넓이')} = ", R2`,
    `print "${_t('둘레')} = ", R3`,
    '# ' + _t('1부터 R1까지의 합 (반복)'),
    'R4 = 0',
    'R5 = 1',
    'label loop',
    'if R5 > R1 goto done',
    'R4 = R4 + R5',
    'R5 = R5 + 1',
    'goto loop',
    'label done',
    `print "1..", R1, " ${_t('합')} = ", R4`].join('\n');
  function runScript(src, ctx) {
    const C = root.SBCalc, lines = src.split('\n'), labels = {};
    lines.forEach((l, i) => { const m = /^\s*label\s+([A-Za-z_]\w*)\s*$/i.exec(l); if (m) labels[m[1].toLowerCase()] = i; });
    const val = x => C.evaluate(C.parse(x), { angle: ctx.angle(), vars: ctx.vars() });
    const target = (name, n) => { const k = name.toLowerCase(); if (!(k in labels)) throw new Error(_t('{0}행: 없는 label {1}', n + 1, name)); return labels[k]; };
    const regOf = (name, n) => { const m = /^r(\d)$/i.exec(name); if (!m && name.toLowerCase() !== 'ans') throw new Error(_t('{0}행: {1}은(는) 레지스터가 아닙니다 (R0-R9, ans)', n + 1, name)); return m ? +m[1] : 'ans'; };
    const cmp = (a, op, b) => ({ '<': a < b, '<=': a <= b, '>': a > b, '>=': a >= b, '==': Math.abs(a - b) < 1e-12, '!=': Math.abs(a - b) >= 1e-12 }[op]);
    const items = rest => { const out = []; const re = /\s*("([^"\\]|\\.)*"|[^,]+)\s*(,|$)/y; let m; re.lastIndex = 0; while (re.lastIndex < rest.length && (m = re.exec(rest))) { if (!m[1]) break; out.push(m[1]); } return out; };
    return (async () => {
      let pc = 0, steps = 0;
      while (pc < lines.length) {
        if (ctx.stopped()) throw new Error(_t('중지됨'));
        if (++steps > 100000) throw new Error(_t('100000단계를 넘어 멈췄습니다 (무한 반복?)'));
        const n = pc, line = lines[pc++].replace(/^\s+|\s+$/g, '');
        if (!line || line[0] === '#' || /^label\s/i.test(line)) continue;
        let m;
        try {
          if (/^end$/i.test(line)) return;
          if ((m = /^input\s+(\w+)\s*(?:"((?:[^"\\]|\\.)*)")?$/i.exec(line))) {
            const r = regOf(m[1], n), v = await ctx.input(m[2] || `${regName(r)} = ?`, r);
            if (v == null) throw new Error(_t('입력을 취소했습니다'));
            ctx.set(r, val(v)); continue;
          }
          if ((m = /^print\s*(.*)$/i.exec(line))) { ctx.print(items(m[1]).map(x => x[0] === '"' ? JSON.parse(x) : C.fmt(val(x))).join('')); continue; }
          if ((m = /^goto\s+(\w+)$/i.exec(line))) { pc = target(m[1], n); continue; }
          if ((m = /^if\s+(.+?)\s*(<=|>=|==|!=|<|>)\s*(.+?)\s+goto\s+(\w+)$/i.exec(line))) { if (cmp(val(m[1]), m[2], val(m[3]))) pc = target(m[4], n); continue; }
          if ((m = /^(\w+)\s*=\s*(.+)$/.exec(line))) { ctx.set(regOf(m[1], n), val(m[2])); continue; }
          throw new Error(_t('알 수 없는 문장'));
        } catch (e) { if (e.lined || e.message === _t('중지됨') || e.message === _t('입력을 취소했습니다')) throw e; const e2 = new Error(_t('{0}행 "{1}": {2}', n + 1, line, e.message)); e2.lined = true; throw e2; }
      }
    })();
  }
  W.runCalcScript = runScript;
  /** create a workspace entry from the calculator (asks for folder and name) */
  async function exportEntry(kind, def, make) {
    const folders = W.listing.folders.filter(f => f.inScope !== false);
    // wspc-sliss first: the universal subsession explorer picks the folder and the name
    const v = W.sliss && W.sliss.on()
      ? await W.sliss.explorer({ mode: 'save', title: _t('엔트리로 내보내기'), name: def })
      : await W.form(_t('엔트리로 내보내기'), [{ name: 'name', label: _t('이름'), value: def }, { name: 'folder', label: _t('폴더'), type: 'select', options: folders.map(f => ({ value: f.id, label: W.folderPath(f.id) || '/' })), value: 'root' }], _t('내보내기'));
    if (!v) return;
    try { const m = await W.wsApi('POST', '/entries', Object.assign({ folder: v.folder, name: v.name.trim() || def }, await make())); await W.refresh(); W.toast(_t('엔트리 {0}.{1} 를 만들었습니다', m.name, m.ext)); }
    catch (e) { W.toast((_t('내보내기 실패') + ': ') + e.message, 5000); }
  }
  /** opts.store = { load(key, def), save(key, value) } keeps the app state somewhere else than the instance data
   *  (ccws-web: in the tool object's .sbml); opts.title / opts.icon rename the window */
  W.apps.calc = async function (opts) {
    const S = (opts && opts.store) || W;
    const win = mount(opts, (opts && opts.title) || _t('engineering & graphing calculator'), (opts && opts.icon) || '∑', 700, 620), C = root.SBCalc;
    const st = Object.assign({ regs: Array(REGS).fill(0), ans: 0, angle: 'rad', tape: [], script: SCRIPT_SAMPLE }, await S.load('calc', {}));
    while (st.regs.length < REGS) st.regs.push(0);
    const persist = () => S.save('calc', { regs: st.regs, ans: st.ans, angle: st.angle, tape: st.tape.slice(0, 200), script: st.script });
    const vars = () => { const v = { ans: st.ans }; st.regs.forEach((x, i) => { v['r' + i] = x; }); return v; };
    const KEYS = [
      ['sin', 'sin('], ['cos', 'cos('], ['tan', 'tan('], ['asin', 'asin('], ['acos', 'acos('], ['atan', 'atan('],
      ['ln', 'ln('], ['log', 'log('], ['√', 'sqrt('], ['x²', '^2'], ['xʸ', '^'], ['x!', '!'],
      ['(', '('], [')', ')'], ['π', 'pi'], ['e', 'e'], ['ans', 'ans'], [',', ','],
      ['7', '7'], ['8', '8'], ['9', '9'], ['÷', '/'], ['AC', ':ac'], ['⌫', ':bs'],
      ['4', '4'], ['5', '5'], ['6', '6'], ['×', '*'], ['STO', ':sto'], ['RCL', ':rcl'],
      ['1', '1'], ['2', '2'], ['3', '3'], ['−', '-'], ['M+', ':m+'], ['M−', ':m-'],
      ['0', '0'], ['.', '.'], ['mod', '%'], ['+', '+'], ['=', ':eq'], ['±', ':neg'],
    ];
    win.body.innerHTML = `<div class="calc">
      <div class="toolbar ribbon"><button data-tab="keys" class="on" data-rg="${_t('보기')}">∑ ${_t('계산')}</button><button data-tab="graph" data-rg="${_t('보기')}">📈 ${_t('그래프')}</button><button data-tab="script" data-rg="${_t('보기')}">⌨ ${_t('스크립트')}</button>
        <span class="grow"></span><button data-ang data-rg="${_t('설정')}"></button><button data-exp data-rg="${_t('내보내기')}" data-rl="⇪ ${_t('엔트리로')}…">⇪ ${_t('엔트리로')} ▾</button><button data-ins title="${_t('결과를 열린 편집기에 넣기')}" data-rg="${_t('내보내기')}" data-rl="→ ${_t('편집기에 넣기')}">→ ${_t('editor')}</button></div>
      <div class="calc-main">
        <div class="calc-left">
          <div data-p="keys"><div class="calc-disp"><input class="mono" data-x placeholder="${_t('식을 누르거나 입력하세요')}"><div class="mono calc-res" data-out></div></div>
            <div class="calc-keys">${KEYS.map(([l, k]) => `<button data-k="${esc(k)}" class="${/^[0-9.]$/.test(l) ? 'num' : k[0] === ':' ? 'fn' : ''}${k === ':eq' ? ' eq' : ''}">${esc(l)}</button>`).join('')}</div>
            <div class="mono muted calc-tape" data-tape></div></div>
          <div data-p="graph" hidden><div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">f(x) = <input class="mono" data-f value="sin(x)/x" style="flex:1;min-width:140px;padding:4px">
            <select data-pre><option value="">${_t('프리셋')}…</option>${C.PRESETS.map(([l, e]) => `<option value="${esc(e)}">${esc(l)}</option>`).join('')}</select></div>
            <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-top:4px">x <input data-xr value="-10,10" style="width:80px"> y <input data-yr placeholder="auto" style="width:80px">
            ∫ <input data-ab placeholder="a,b" style="width:70px"><button class="btn" data-plot>${_t('그리기')}</button><button class="btn" data-integ title="∫ ${_t('값을 ans와 고른 레지스터로')}">∫ → ans</button></div>
            <canvas data-g width="600" height="300" style="width:100%;margin-top:6px;border:1px solid #ccd;background:#fff"></canvas><div data-gi class="muted"></div></div>
          <div data-p="script" hidden><textarea class="mono" data-src spellcheck="false" style="width:100%;height:260px"></textarea>
            <div style="display:flex;gap:6px;margin-top:4px;flex-wrap:wrap"><button class="btn" data-run>▶ ${_t('실행')}</button><button class="btn" data-sample>${_t('예제')}</button>
            <span class="muted">${_t('input R1 "질문" · R2 = 식 · print "글", 식 · label / goto · if a &lt; b goto 라벨 · end')}</span></div></div>
        </div>
        <div class="calc-regs"><b>${_t('레지스터')}</b><div class="muted" data-arm>${_t('누르면 식에 이름을 넣습니다')}</div><div data-regs></div></div>
      </div></div>`;
    const q = s => win.body.querySelector(s), x = q('[data-x]');
    let arm = null; // 'sto' | 'rcl' | 'm+' | 'm-' while waiting for a register
    const showAng = () => { const b = q('[data-ang]'); b.textContent = st.angle === 'deg' ? 'DEG' : 'RAD'; b.dataset.rl = _t('각도 단위: {0} (누르면 {1})', b.textContent, st.angle === 'deg' ? 'RAD' : 'DEG'); };
    const drawRegs = () => {
      q('[data-regs]').innerHTML = st.regs.map((v, i) => `<div class="calc-reg${arm ? ' armed' : ''}" data-r="${i}"><span>${regName(i)}</span><span class="mono">${esc(C.fmt(v))}</span></div>`).join('') + `<div class="calc-reg ro"><span>ans</span><span class="mono">${esc(C.fmt(st.ans))}</span></div>`;
      q('[data-arm]').textContent = arm ? _t('{0}: 레지스터를 고르세요 (Esc 취소)', arm.toUpperCase()) : _t('누르면 식에 이름을 넣습니다');
    };
    const drawTape = () => { q('[data-tape]').innerHTML = st.tape.slice(0, 40).map(h => `${esc(h.x)} = <b>${esc(h.s)}</b>`).join('<br>'); };
    const insert = t => { const a = x.selectionStart ?? x.value.length, b = x.selectionEnd ?? a; x.value = x.value.slice(0, a) + t + x.value.slice(b); x.focus(); x.setSelectionRange(a + t.length, a + t.length); };
    const current = () => { const t = q('[data-out]').dataset.v; return t != null && t !== '' ? +t : st.ans; };
    const go = () => {
      const src = x.value.trim(); if (!src) return;
      try {
        const v = C.evaluate(C.parse(src), { angle: st.angle, vars: vars() }), s2 = C.fmt(v);
        q('[data-out]').textContent = '= ' + s2; q('[data-out]').dataset.v = String(v);
        st.ans = v; st.tape.unshift({ x: src, s: s2 }); persist(); drawTape(); drawRegs();
      } catch (e) { q('[data-out]').innerHTML = `<span class="err">${esc(e.message)}</span>`; q('[data-out]').dataset.v = ''; }
    };
    const key = k => {
      if (k === ':eq') return go();
      if (k === ':ac') { x.value = ''; q('[data-out]').textContent = ''; q('[data-out]').dataset.v = ''; return; }
      if (k === ':bs') { const a = x.selectionStart, b = x.selectionEnd; if (a !== b) insert(''); else if (a > 0) { x.value = x.value.slice(0, a - 1) + x.value.slice(a); x.setSelectionRange(a - 1, a - 1); } return; }
      if (k === ':neg') { x.value = x.value ? `-(${x.value})` : '-'; return; }
      if (k[0] === ':') { arm = arm === k.slice(1) ? null : k.slice(1); drawRegs(); return; }
      insert(k);
    };
    q('.calc-keys').onclick = e => { const b = e.target.closest('[data-k]'); if (b) key(b.dataset.k); };
    x.onkeydown = e => { if (e.key === 'Enter') go(); if (e.key === 'Escape' && arm) { arm = null; drawRegs(); } };
    q('[data-regs]').onclick = e => {
      const r = e.target.closest('[data-r]'); if (!r) return; const i = +r.dataset.r;
      if (arm === 'sto') st.regs[i] = current();
      else if (arm === 'm+') st.regs[i] += current();
      else if (arm === 'm-') st.regs[i] -= current();
      else if (arm === 'rcl') insert(C.fmt(st.regs[i]));
      else insert(regName(i));
      if (arm && arm !== 'rcl') { persist(); W.toast(`${regName(i)} = ${C.fmt(st.regs[i])}`, 1500); }
      arm = null; drawRegs();
    };
    q('[data-ang]').onclick = () => { st.angle = st.angle === 'deg' ? 'rad' : 'deg'; showAng(); persist(); };
    for (const b of win.body.querySelectorAll('[data-tab]')) b.onclick = () => { for (const o of win.body.querySelectorAll('[data-tab]')) o.classList.toggle('on', o === b); for (const p of win.body.querySelectorAll('[data-p]')) p.hidden = p.dataset.p !== b.dataset.tab; if (b.dataset.tab === 'graph') plot(); };
    /* graph */
    const pair = (v, opt) => { if (!v.trim()) return opt; const p = v.split(/[,;]/).map(s => C.evaluate(C.parse(s), { angle: 'rad', vars: vars() })); if (p.length !== 2 || !(p[0] < p[1])) throw new Error('a,b with a < b'); return p; };
    let lastInteg = null;
    const plot = () => {
      const cv = q('[data-g]'), g = cv.getContext('2d'); g.clearRect(0, 0, cv.width, cv.height); lastInteg = null;
      try {
        const integ = q('[data-ab]').value.trim(), f = q('[data-f]').value;
        // registers are constants inside f(x): substitute their values
        const fx = f.replace(/\b[Rr](\d)\b/g, (m0, d) => `(${st.regs[+d]})`).replace(/\bans\b/gi, `(${st.ans})`);
        C.renderGraph(g, cv.width, cv.height, { expr: fx, angle: st.angle, xr: pair(q('[data-xr]').value, [-10, 10]), yr: pair(q('[data-yr]').value, null), integ: !!integ, ab: integ ? pair(integ) : [0, 1], color: '#d6336c' });
        if (integ) lastInteg = C.integrate(C.compile(fx, { angle: st.angle }), ...pair(integ));
        q('[data-gi]').textContent = lastInteg != null ? '∫ = ' + C.fmt(lastInteg) : '';
      } catch (e) { q('[data-gi]').innerHTML = `<span class="err">${esc(e.message)}</span>`; }
    };
    q('[data-plot]').onclick = plot;
    q('[data-pre]').onchange = () => { if (q('[data-pre]').value) { q('[data-f]').value = q('[data-pre]').value; q('[data-pre]').value = ''; plot(); } };
    q('[data-integ]').onclick = () => { plot(); if (lastInteg == null) return W.toast(('∫ ' + _t('구간 a,b 를 넣으세요'))); st.ans = lastInteg; persist(); drawRegs(); W.toast('ans = ' + C.fmt(lastInteg) + (' (' + _t('STO로 레지스터에 저장') + ')')); };
    /* scripts: input and output through popup windows */
    q('[data-src]').value = st.script;
    q('[data-src]').oninput = () => { st.script = q('[data-src]').value; persist(); };
    q('[data-sample]').onclick = () => { if (!q('[data-src]').value.trim() || confirm(_t('지금 스크립트를 예제로 바꿀까요?'))) { q('[data-src]').value = st.script = SCRIPT_SAMPLE; persist(); } };
    q('[data-run]').onclick = async () => {
      let stopped = false;
      const out = WM.open({ title: _t('스크립트 출력'), icon: '⌨', width: 420, height: 300, onClose: () => { stopped = true; } });
      out.body.innerHTML = `<div class="toolbar"><span data-st>${_t('실행 중')}…</span><span class="grow"></span><button data-stop>■ ${_t('중지')}</button></div><pre class="mono" data-log style="margin:0;padding:6px 8px;white-space:pre-wrap"></pre>`;
      const log = out.body.querySelector('[data-log]'), stEl = out.body.querySelector('[data-st]');
      out.body.querySelector('[data-stop]').onclick = () => { stopped = true; };
      const ctx = {
        angle: () => st.angle, vars, stopped: () => stopped,
        set: (r, v) => { if (r === 'ans') st.ans = v; else st.regs[r] = v; drawRegs(); },
        print: t => { log.textContent += t + '\n'; out.body.scrollTop = out.body.scrollHeight; },
        input: async (prompt, r) => { const v = await W.ask((_t('스크립트 입력') + ' → ') + (r === 'ans' ? 'ans' : regName(r)), prompt, ''); return v == null ? null : v.trim() || '0'; },
      };
      try { await runScript(q('[data-src]').value, ctx); stEl.textContent = ('✓ ' + _t('끝')); }
      catch (e) { stEl.innerHTML = `<span class="err">${esc(e.message)}</span>`; }
      persist();
      if (out.el.isConnected) out.body.querySelector('[data-stop]').disabled = true;
    };
    /* export to entries */
    if (opts && opts.store) q('[data-exp]').hidden = true; // no workspace to export into
    q('[data-exp]').onclick = e => WM.menu(e.clientX - 120, e.clientY + 10, [
      { label: ('📝  ' + _t('레지스터와 계산 기록 → 텍스트 엔트리')), fn: () => exportEntry('text', 'calc-registers', () => ({ type: 'text', ext: 'txt', body: `# registers (${st.angle})\n` + st.regs.map((v, i) => `${regName(i)} = ${C.fmt(v)}`).join('\n') + `\nans = ${C.fmt(st.ans)}\n\n# tape (newest first)\n` + st.tape.map(h => `${h.x} = ${h.s}`).join('\n') + '\n' })) },
      { label: ('🖼  ' + _t('그래프 → 그림 엔트리 (png)')), fn: () => { plot(); exportEntry('image', 'graph', () => ({ type: 'image', ext: 'png', b64: q('[data-g]').toDataURL('image/png').split(',')[1] })); } },
      { label: ('⌨  ' + _t('스크립트 → 텍스트 엔트리')), fn: () => exportEntry('text', 'calc-script', () => ({ type: 'text', ext: 'calc', body: q('[data-src]').value })) },
    ], _t('엔트리로 내보내기'));
    q('[data-ins]').onclick = () => insertIntoEditor(C.fmt(current()));
    showAng(); drawRegs(); drawTape();
    return win;
  };

  /* ================= data conversion: encodings, base-n, hashes ================= */
  let cp949Map = null;
  function cp949Encode(str) {
    if (!cp949Map) { // reverse table built from the browser's EUC-KR (= windows-949) decoder
      cp949Map = new Map(); const dec = new TextDecoder('euc-kr');
      for (let a = 0x81; a <= 0xfe; a++) for (let b = 0x41; b <= 0xfe; b++) { const ch = dec.decode(new Uint8Array([a, b])); if (ch.length === 1 && ch !== '�' && !cp949Map.has(ch)) cp949Map.set(ch, [a, b]); }
    }
    const out = [];
    for (const ch of str) { const c = ch.codePointAt(0); if (c < 0x80) out.push(c); else { const m = cp949Map.get(ch); if (!m) throw new Error(`"${ch}" has no CP949 code`); out.push(...m); } }
    return new Uint8Array(out);
  }
  function encode(str, enc) {
    if (enc === 'utf-8') return new TextEncoder().encode(str);
    if (enc === 'ascii') return new Uint8Array([...str].map(ch => { const c = ch.codePointAt(0); if (c > 127) throw new Error(`"${ch}" is not ASCII`); return c; }));
    if (enc === 'latin1') return new Uint8Array([...str].map(ch => { const c = ch.codePointAt(0); if (c > 255) throw new Error(`"${ch}" is not Latin-1`); return c; }));
    if (enc === 'utf-16le') { const u = new Uint8Array(str.length * 2); for (let i = 0; i < str.length; i++) { const c = str.charCodeAt(i); u[2 * i] = c & 255; u[2 * i + 1] = c >> 8; } return u; }
    if (enc === 'cp949') return cp949Encode(str);
    throw new Error('unknown encoding');
  }
  const decode = (bytes, enc) => enc === 'cp949' ? new TextDecoder('euc-kr').decode(bytes) : enc === 'ascii' || enc === 'latin1' ? String.fromCharCode(...bytes) : new TextDecoder(enc).decode(bytes);
  const REPR = {
    hex: { to: b => [...b].map(x => x.toString(16).padStart(2, '0')).join(' '), from: s => s.replace(/0x/gi, '').split(/[\s,]+/).filter(Boolean).map(h => parseInt(h, 16)) },
    bin: { to: b => [...b].map(x => x.toString(2).padStart(8, '0')).join(' '), from: s => s.split(/[\s,]+/).filter(Boolean).map(h => parseInt(h, 2)) },
    dec: { to: b => [...b].join(' '), from: s => s.split(/[\s,]+/).filter(Boolean).map(Number) },
    base64: { to: b => btoa(String.fromCharCode(...b)), from: s => [...atob(s.trim())].map(c => c.charCodeAt(0)) },
    'url-escape': { to: b => [...b].map(x => '%' + x.toString(16).toUpperCase().padStart(2, '0')).join(''), from: s => s.split('%').filter(Boolean).map(h => parseInt(h.slice(0, 2), 16)) },
  };
  function md5(bytes) { // RFC 1321
    const K = new Uint32Array(64).map((_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32));
    const S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
    const n = bytes.length, words = new Uint32Array(((n + 8 >> 6) + 1) * 16);
    for (let i = 0; i < n; i++) words[i >> 2] |= bytes[i] << (i % 4 * 8);
    words[n >> 2] |= 0x80 << (n % 4 * 8); words[words.length - 2] = n * 8 >>> 0; words[words.length - 1] = Math.floor(n / 0x20000000);
    let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
    for (let o = 0; o < words.length; o += 16) {
      let A = a0, B = b0, Cc = c0, Dd = d0;
      for (let i = 0; i < 64; i++) {
        let F, g;
        if (i < 16) { F = (B & Cc) | (~B & Dd); g = i; } else if (i < 32) { F = (Dd & B) | (~Dd & Cc); g = (5 * i + 1) % 16; } else if (i < 48) { F = B ^ Cc ^ Dd; g = (3 * i + 5) % 16; } else { F = Cc ^ (B | ~Dd); g = (7 * i) % 16; }
        F = (F + A + K[i] + words[o + g]) >>> 0; A = Dd; Dd = Cc; Cc = B;
        const s = S[(i >> 4) * 4 + i % 4]; B = (B + ((F << s) | (F >>> (32 - s)))) >>> 0;
      }
      a0 = (a0 + A) >>> 0; b0 = (b0 + B) >>> 0; c0 = (c0 + Cc) >>> 0; d0 = (d0 + Dd) >>> 0;
    }
    return [a0, b0, c0, d0].map(x => [0, 8, 16, 24].map(s => ((x >>> s) & 255).toString(16).padStart(2, '0')).join('')).join('');
  }
  function crc32(b) { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = c >>> 1 ^ (0xedb88320 & -(c & 1)); } return ((~c) >>> 0).toString(16).padStart(8, '0'); }
  function fnv1a(b) { let h = 0x811c9dc5; for (const x of b) h = Math.imul(h ^ x, 16777619); return (h >>> 0).toString(16).padStart(8, '0'); }
  async function hashes(bytes) {
    const out = { md5: md5(bytes), crc32: crc32(bytes), 'fnv-1a 32': fnv1a(bytes) };
    if (crypto.subtle) for (const a of ['SHA-1', 'SHA-256', 'SHA-384', 'SHA-512']) out[a.toLowerCase()] = [...new Uint8Array(await crypto.subtle.digest(a, bytes))].map(x => x.toString(16).padStart(2, '0')).join('');
    return out;
  }
  function baseConvert(str, from, to) {
    const digits = '0123456789abcdefghijklmnopqrstuvwxyz'; let s = str.trim().toLowerCase(), neg = false;
    if (s[0] === '-') { neg = true; s = s.slice(1); }
    if (!s) throw new Error('empty number');
    let v = 0n; const F = BigInt(from), T = BigInt(to);
    for (const ch of s.replace(/[_\s]/g, '')) { const d = digits.indexOf(ch); if (d < 0 || d >= from) throw new Error(`"${ch}" is not a base-${from} digit`); v = v * F + BigInt(d); }
    if (v === 0n) return '0';
    let out = ''; while (v > 0n) { out = digits[Number(v % T)] + out; v /= T; }
    return (neg ? '-' : '') + out;
  }
  Object.assign(W, { encodeText: encode, md5, baseConvert });
  W.apps.convert = function (opts) {
    opts = opts || {};
    const win = mount(opts, opts.title || _t('data conversion'), opts.icon || '⇄', 700, 560);
    const encs = ['utf-8', 'utf-16le', 'cp949', 'ascii', 'latin1'];
    win.body.innerHTML = `<div class="pad" style="display:grid;gap:8px">
      <b>${_t('문자열 ↔ 인코딩된 바이트')}</b>
      <textarea data-s rows="3" class="mono" style="width:100%"></textarea>
      <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">${_t('encoding')} <select data-e>${encs.map(e => `<option>${e}</option>`).join('')}</select>
        as <select data-r>${Object.keys(REPR).map(e => `<option>${e}</option>`).join('')}</select>
        <button class="btn" data-enc>${_t('문자열 → 바이트')} ↓</button><button class="btn" data-dec>${_t('바이트 → 문자열')} ↑</button><span data-n class="muted"></span></div>
      <textarea data-b rows="3" class="mono" style="width:100%"></textarea>
      <b>${_t('base-n 변환')}</b>
      <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap"><input data-num class="mono" value="255" style="flex:1;min-width:120px"> ${_t('from base')} <input data-from type="number" value="10" min="2" max="36" style="width:56px"> ${_t('to base')} <input data-to type="number" value="16" min="2" max="36" style="width:56px"><button class="btn" data-bn>${_t('변환')}</button></div>
      <div data-bout class="mono"></div>
      <b>${_t('해시')}</b><div><button class="btn" data-h>${_t('위 문자열의 해시 (선택한 인코딩)')}</button></div>
      <table class="grid mono" data-hout style="font-size:12px"></table>
      <div><button class="btn" data-ins>${_t('결과 → 편집기')}</button></div></div>`;
    const q = s => win.body.querySelector(s); let last = '';
    q('[data-s]').value = opts.text || '';
    const err = e => { q('[data-n]').innerHTML = `<span class="err">${esc(e.message)}</span>`; };
    q('[data-enc]').onclick = () => { try { const b = encode(q('[data-s]').value, q('[data-e]').value); q('[data-b]').value = last = REPR[q('[data-r]').value].to(b); q('[data-n]').textContent = b.length + ' bytes'; } catch (e) { err(e); } };
    q('[data-dec]').onclick = () => { try { const b = new Uint8Array(REPR[q('[data-r]').value].from(q('[data-b]').value)); if (b.some(x => !(x >= 0 && x < 256))) throw new Error('bytes must be 0-255'); q('[data-s]').value = last = decode(b, q('[data-e]').value); q('[data-n]').textContent = b.length + ' bytes'; } catch (e) { err(e); } };
    q('[data-bn]').onclick = () => { try { const f = +q('[data-from]').value, t = +q('[data-to]').value; if (!(f >= 2 && f <= 36 && t >= 2 && t <= 36)) throw new Error('bases 2-36'); q('[data-bout]').textContent = last = baseConvert(q('[data-num]').value, f, t); } catch (e) { q('[data-bout]').innerHTML = `<span class="err">${esc(e.message)}</span>`; } };
    q('[data-h]').onclick = async () => { try { const h = await hashes(encode(q('[data-s]').value, q('[data-e]').value)); q('[data-hout]').innerHTML = Object.keys(h).map(k => `<tr><th>${k}</th><td style="word-break:break-all">${h[k]}</td></tr>`).join(''); last = h['sha-256'] || h.md5; } catch (e) { err(e); } };
    q('[data-ins]').onclick = () => insertIntoEditor(last);
    if (opts.store) { // the fields are the app state (ccws-web: kept in the tool object)
      const FIELDS = ['s', 'e', 'r', 'b', 'num', 'from', 'to', 'bout'];
      const el = k => q(`[data-${k}]`);
      Promise.resolve(opts.store.load('convert', {})).then(v => {
        for (const k of FIELDS) if (v && v[k] != null) { if (k === 'bout') el(k).textContent = v[k]; else el(k).value = v[k]; }
        const keep = () => { const o = {}; for (const k of FIELDS) o[k] = k === 'bout' ? el(k).textContent : el(k).value; opts.store.save('convert', o); };
        win.body.addEventListener('input', keep); win.body.addEventListener('change', keep); win.body.addEventListener('click', () => setTimeout(keep, 0));
      });
    }
    return win;
  };

  /* ================= markup templates: whitespace-separated positional arguments -> markup ================= */
  const BUILTIN_TEMPLATES = {
    'html table row': '<tr>[[<td>$_</td>]]</tr>', 'html list': '<ul>[[<li>$_</li>]]</ul>', 'html link': '<a href="$2">$1</a>',
    'html image': '<img src="$1" alt="$2">', 'html element': '<$1>$*</$1>', 'xml element with attribute': '<$1 $2="$3">$4</$1>',
    'markdown table row': '| [[$_ | ]]', 'markdown link': '[$1]($2)', 'markdown heading': '## $@', 'markdown task': '- [ ] $@',
    'json pair': '"$1": "$*",', 'sbml link entry': '<link url="$1" name="$*"/>',
  };
  /** $1..$9 = arguments, $@ = all, $* = from the 2nd on, $# = count, [[ ... $_ ... ]] = repeated for every argument */
  function applyTemplate(tpl, line) {
    const args = line.trim().split(/\s+/).filter(Boolean);
    let out = tpl.replace(/\[\[([\s\S]*?)\]\]/g, (m, inner) => args.map(a => inner.replace(/\$_/g, a)).join(''));
    return out.replace(/\$(\d|@|\*|#)/g, (m, k) => k === '@' ? args.join(' ') : k === '*' ? args.slice(1).join(' ') : k === '#' ? String(args.length) : (args[+k - 1] || ''));
  }
  W.applyTemplate = applyTemplate;
  W.apps.templates = async function (opts) {
    opts = opts || {};
    const win = mount(opts, _t('markup templates'), '⟨⟩', 640, 480), ed = opts.editor;
    const custom = await W.load('templates', {});
    win.body.innerHTML = `<div class="pad" style="display:grid;gap:6px">
      <div style="display:flex;gap:6px"><select data-t style="flex:1"></select><button class="btn" data-save>${_t('템플릿 저장')}…</button></div>
      <input data-tpl class="mono" style="width:100%"><div class="muted">$${_t('1…$9 = 위치 인자 · $@ 전부 · $* 두 번째부터 · $# 개수 · [[ … $_ … ]] 인자마다 반복. 공백으로 구분한 각 줄이 따로 변환됩니다.')}</div>
      <textarea data-in rows="5" class="mono" placeholder="apple 3 red&#10;banana 5 yellow"></textarea>
      <div><button class="btn" data-run>${_t('변환')}</button> ${ed ? `<button class="btn" data-repl>${_t('편집기 선택을 변환해 바꾸기')}</button>` : `<button class="btn" data-ins>→ ${_t('편집기')}</button>`}</div>
      <textarea data-out rows="6" class="mono"></textarea></div>`;
    const q = s => win.body.querySelector(s), all = () => Object.assign({}, BUILTIN_TEMPLATES, custom);
    const fill = () => { q('[data-t]').innerHTML = Object.keys(all()).map(k => `<option>${esc(k)}</option>`).join(''); q('[data-tpl]').value = all()[q('[data-t]').value]; };
    fill(); q('[data-t]').onchange = () => { q('[data-tpl]').value = all()[q('[data-t]').value]; };
    const run = text => text.split('\n').map(l => l.trim() ? applyTemplate(q('[data-tpl]').value, l) : l).join('\n');
    if (ed) q('[data-in]').value = ed.selectedText() || ed.lines[ed.primary.l];
    q('[data-run]').onclick = () => { q('[data-out]').value = run(q('[data-in]').value); };
    if (q('[data-ins]')) q('[data-ins]').onclick = () => insertIntoEditor(q('[data-out]').value || run(q('[data-in]').value));
    if (q('[data-repl]')) q('[data-repl]').onclick = () => {
      const tpl = q('[data-tpl]').value;
      if (ed.cursors.some(k => ed.sel(k))) ed.apply((k, s) => { if (!s) return null; const t = ed.getText().slice(s[0], s[1]); const r = t.split('\n').map(l => l.trim() ? applyTemplate(tpl, l) : l).join('\n'); return { from: s[0], to: s[1], ins: r, caret: r.length }; }, 'edit');
      else { const l = ed.primary.l, o = ed.off(l, 0), t = ed.lines[l], r = applyTemplate(tpl, t); ed.apply(() => ({ from: o, to: o + t.length, ins: r, caret: r.length }), 'edit'); ed.cursors = [ed.primary]; }
      if (!win.embedded) WM.close(win); ed.focus();
    };
    q('[data-save]').onclick = async () => { const n = await W.ask(_t('템플릿 저장'), _t('이름'), ''); if (!n) return; custom[n] = q('[data-tpl]').value; W.save('templates', custom); fill(); q('[data-t]').value = n; };
    return win;
  };

  /* ================= clipboards and snippets ================= */
  W.apps.clipboard = function (opts) {
    const win = mount(opts, _t('clipboards'), '📋', 460, 420);
    const render = () => {
      win.body.innerHTML = `<div class="pad"><div class="muted">${_t('편집기에서 Ctrl+Shift+C 로 저장, Ctrl+Shift+1…0 으로 붙여넣기. 여기서 눌러도 됩니다.')}</div>
        <table class="grid mono">${W.clip.map((c, i) => `<tr data-i="${i}"><td><b>${(i + 1) % 10}</b></td><td style="white-space:pre-wrap">${esc(c.slice(0, 300))}</td><td><button class="btn" data-x="${i}">✕</button></td></tr>`).join('')}</table>
        <p><button class="btn" data-add>+ ${_t('직접 추가')}</button> <button class="btn" data-clear>${_t('모두 비우기')}</button></p></div>`;
      win.body.onclick = async e => {
        const x = e.target.closest('[data-x]'); if (x) { W.clip.splice(+x.dataset.x, 1); W.save('clipboard', W.clip); return render(); }
        if (e.target.closest('[data-add]')) { const t = await W.form(_t('클립보드에 추가'), [{ name: 't', label: _t('내용'), type: 'textarea' }]); if (t && t.t) W.clipPush(t.t); return render(); }
        if (e.target.closest('[data-clear]')) { W.clip = []; W.save('clipboard', W.clip); return render(); }
        const tr = e.target.closest('tr[data-i]'); if (tr) insertIntoEditor(W.clip[+tr.dataset.i]);
      };
    };
    W.listeners.push(x => { if (x === 'clip' && document.body.contains(win.body)) render(); });
    render(); return win;
  };
  W.apps.snippets = async function (opts) {
    const win = mount(opts, _t('snippets'), '✂', 560, 460), me = W.INST || 'root';
    async function render() {
      const [pub, mine] = await Promise.all([W.wsApi('GET', '/snippets'), W.wsApi('GET', '/snippets?store=' + me).catch(() => [])]);
      win.body.innerHTML = `<div class="pad"><table class="grid"><tr><th>${_t('이름')}</th><th>${_t('저장소')}</th><th>${_t('종류')}</th><th></th></tr>${pub.concat(mine).map(s => `<tr><td>${esc(s.name)}</td><td>${s.store}</td><td>${s.type}</td><td>${s.type === 'text' ? `<button class="btn" data-use="${esc(s.name)}" data-st="${s.store}">${_t('오버레이')}</button> ` : ''}<button class="btn" data-del="${esc(s.name)}" data-st="${s.store}">✕</button></td></tr>`).join('')}</table>
        <p><button class="btn" data-new>+ ${_t('텍스트 스니펫')}</button> <button class="btn" data-sel>+ ${_t('편집기 선택으로')}</button> <button class="btn" data-seg>+ ${_t('패드 세그먼트로')}</button></p>
        <p class="muted">${_t('스니펫은 .sbml 로 저장됩니다: 공용 저장소(public)와 내 인스턴스 저장소({0}). 텍스트 스니펫의 ${{1:이름}} 같은 자리표시는 오버레이에서 이름만 남습니다.', me)}</p></div>`;
      const all = pub.concat(mine);
      win.body.onclick = async e => {
        const u = e.target.closest('[data-use]'); if (u) { const s = all.find(x => x.name === u.dataset.use && x.store === u.dataset.st); if (!W.activeEditor) return W.toast(_t('편집기를 먼저 여세요')); return W.activeEditor.startGhost(s.text); }
        const d = e.target.closest('[data-del]'); if (d) { if (!confirm(_t('스니펫을 지울까요?'))) return; await W.wsApi('DELETE', `/snippets/${encodeURIComponent(d.dataset.del)}?store=${d.dataset.st}`); return render(); }
        const mk = async text => { const v = await W.form(_t('텍스트 스니펫'), [{ name: 'name', label: _t('이름') }, { name: 'store', label: _t('저장소'), type: 'select', options: [{ value: 'public', label: _t('public (워크스페이스 공용)') }, { value: me, label: me + (' (' + _t('내 인스턴스') + ')') }] }, { name: 'text', label: _t('내용'), type: 'textarea', value: text || '' }], _t('저장')); if (!v) return; try { await W.wsApi('POST', '/snippets', v); render(); } catch (er) { W.toast(er.message, 5000); } };
        if (e.target.closest('[data-new]')) return mk('');
        if (e.target.closest('[data-sel]')) return mk(W.activeEditor ? W.activeEditor.selectedText() : '');
        if (e.target.closest('[data-seg]')) { const v = await W.form(_t('패드 세그먼트 → 스니펫'), [{ name: 'name', label: _t('이름') }, { name: 'fromCanvas', label: _t('패드 캔버스 id') }, { name: 'seg', label: _t('세그먼트 id') }, { name: 'store', label: _t('저장소'), value: 'public' }], _t('저장')); if (v) try { await W.wsApi('POST', '/snippets', v); render(); } catch (er) { W.toast(er.message, 5000); } }
      };
    }
    await render(); return win;
  };

  /* ================= word cloud ================= */
  const STOP = new Set('the a an and or of to in on for is are was were be by with as at it this that from 이 그 저 및 또는 그리고 은 는 이 가 을 를 의 에 에서 로 으로 와 과 도 만 수 것 등'.split(' '));
  W.apps.cloud = function (opts) {
    opts = opts || {};
    const win = mount(opts, _t('word cloud'), '☁', 760, 560);
    win.body.innerHTML = `<div class="vfill"><div class="toolbar ribbon">
      <button data-src data-rg="${_t('텍스트')}">${_t('편집기 텍스트 가져오기')}</button> ${_t('크기 지수 k')} <input data-k type="range" min="0.2" max="3" step="0.1" value="1"><span data-kv>1.0</span>
      ${_t('최소')} <input data-min type="number" value="12" style="width:50px"> ${_t('최대')} <input data-max type="number" value="64" style="width:50px"> ${_t('단어')} <input data-n type="number" value="80" style="width:56px">
      <label><input data-rot type="checkbox"> ${_t('세로 단어')}</label><button data-run data-rg="${_t('그리기')}">${_t('그리기')}</button><button data-png data-rg="${_t('그리기')}" data-rl="${_t('PNG로 저장')}">PNG</button></div>
      <div class="grow hsplit"><textarea data-t class="mono" style="width:34%;border:0;border-right:1px solid #ddd;padding:6px"></textarea><div style="flex:1;overflow:auto"><canvas data-c width="900" height="600" style="width:100%"></canvas><div data-info class="muted pad"></div></div></div></div>`;
    const q = s => win.body.querySelector(s);
    q('[data-t]').value = opts.text || '';
    q('[data-k]').oninput = () => { q('[data-kv]').textContent = (+q('[data-k]').value).toFixed(1); draw(); };
    q('[data-src]').onclick = () => { if (W.activeEditor) { q('[data-t]').value = W.activeEditor.getText(); draw(); } };
    q('[data-run]').onclick = draw;
    q('[data-png]').onclick = () => { const a = $('a'); a.href = q('[data-c]').toDataURL('image/png'); a.download = 'wordcloud.png'; a.click(); };
    function draw() {
      const words = new Map();
      for (const m of q('[data-t]').value.toLowerCase().matchAll(/[\p{L}\p{N}][\p{L}\p{N}'_-]*/gu)) { const w = m[0]; if (w.length < 2 || STOP.has(w)) continue; words.set(w, (words.get(w) || 0) + 1); }
      const list = [...words].sort((a, b) => b[1] - a[1]).slice(0, +q('[data-n]').value || 80);
      const cv = q('[data-c]'), g = cv.getContext('2d'); g.clearRect(0, 0, cv.width, cv.height);
      if (!list.length) { q('[data-info]').textContent = _t('단어가 없습니다'); return; }
      const fmax = list[0][1], k = +q('[data-k]').value, mn = +q('[data-min]').value, mx = +q('[data-max]').value, rot = q('[data-rot]').checked;
      const placed = [], cx = cv.width / 2, cy = cv.height / 2, colors = ['#1971c2', '#d6336c', '#2b8a3e', '#f08c00', '#7048e8', '#0c8599', '#e8590c'];
      list.forEach(([w, f], i) => {
        const size = mn + (mx - mn) * Math.pow(f / fmax, k); // the frequency→size relation (k) shapes the cloud
        g.font = `700 ${size}px system-ui, "Noto Sans KR", sans-serif`;
        const vert = rot && i % 3 === 2, tw = g.measureText(w).width, bw = vert ? size : tw, bh = vert ? tw : size;
        for (let t = 0; t < 2400; t++) {
          const a = t * 0.35, r = 2.2 * a, x = cx + r * Math.cos(a) * 1.4 - bw / 2, y = cy + r * Math.sin(a) - bh / 2;
          if (x < 0 || y < 0 || x + bw > cv.width || y + bh > cv.height) continue;
          if (placed.some(p => x < p.x + p.w && p.x < x + bw && y < p.y + p.h && p.y < y + bh)) continue;
          placed.push({ x, y, w: bw, h: bh });
          g.save(); g.fillStyle = colors[i % colors.length]; g.textBaseline = 'top';
          if (vert) { g.translate(x + bw, y); g.rotate(Math.PI / 2); g.fillText(w, 0, 0); } else g.fillText(w, x, y);
          g.restore(); break;
        }
      });
      q('[data-info]').textContent = _t('{0}/{1} words', placed.length, list.length) + ` · size = ${mn} + (${mx}−${mn})·(f/fmax)^${k.toFixed(1)}`;
    }
    draw(); return win;
  };

  /* ================= diagram + progressive 4-D knowledge graph ================= */
  const OPS = { '==': { label: '=', style: 'double' }, '!=': { label: '≠', dash: [6, 4] }, '&=': { label: '⊆' }, '=&': { label: '⊇' }, '<': { label: '<' }, '<=': { label: '≤' }, '>': { label: '>' }, '>=': { label: '≥' }, '->': { arrow: 'to' }, '<-': { arrow: 'from' }, '<->': { arrow: 'both' } };
  /** lines "[@t] [#scenario …] A |op| B |op| C …" -> { nodes, edges }   (same keyword = same node) */
  function parseGraph(src) {
    const nodes = new Map(), edges = [];
    const node = (name, t, sc) => { const k = name.trim(); if (!nodes.has(k)) nodes.set(k, { id: k, t, sc: new Set() }); const n = nodes.get(k); n.t = Math.min(n.t, t); sc.forEach(s => n.sc.add(s)); return n; };
    String(src).split('\n').forEach((line, i) => {
      if (/^\s*\/\//.test(line)) return; // comment
      let t = 0; const sc = [];
      line = line.replace(/^\s*((@\d+(\.\d+)?|#[\p{L}\p{N}_-]+)\s+)+/u, m => { for (const tok of m.trim().split(/\s+/)) { if (tok[0] === '@') t = +tok.slice(1); else sc.push(tok.slice(1)); } return ''; });
      const parts = line.split(/\|([^|]+)\|/);
      if (parts.length < 3) return;
      for (let k = 0; k + 2 < parts.length; k += 2) {
        const a = parts[k].trim(), op = parts[k + 1].trim(), b = parts[k + 2].trim();
        if (!a || !b) continue;
        node(a, t, sc); node(b, t, sc);
        edges.push({ a, b, op, t, sc: new Set(sc), line: i + 1 });
      }
    });
    return { nodes: [...nodes.values()], edges };
  }
  function layout(g, w, h) {
    const N = g.nodes.length, pos = new Map();
    g.nodes.forEach((n, i) => { const a = 2 * Math.PI * i / Math.max(1, N); pos.set(n.id, { x: w / 2 + Math.cos(a) * w / 3, y: h / 2 + Math.sin(a) * h / 3 }); });
    const k = Math.sqrt(w * h / Math.max(1, N)) * 0.6;
    for (let it = 0; it < 300; it++) {
      const disp = new Map(g.nodes.map(n => [n.id, { x: 0, y: 0 }]));
      for (const a of g.nodes) for (const b of g.nodes) if (a !== b) { const p = pos.get(a.id), q = pos.get(b.id); let dx = p.x - q.x, dy = p.y - q.y; const d = Math.max(1, Math.hypot(dx, dy)); disp.get(a.id).x += dx / d * k * k / d; disp.get(a.id).y += dy / d * k * k / d; }
      for (const e of g.edges) { const p = pos.get(e.a), q = pos.get(e.b); const dx = p.x - q.x, dy = p.y - q.y, d = Math.max(1, Math.hypot(dx, dy)), f = d * d / k; disp.get(e.a).x -= dx / d * f; disp.get(e.a).y -= dy / d * f; disp.get(e.b).x += dx / d * f; disp.get(e.b).y += dy / d * f; }
      for (const n of g.nodes) { const p = pos.get(n.id); disp.get(n.id).x -= (p.x - w / 2) * 0.15; disp.get(n.id).y -= (p.y - h / 2) * 0.15; } // gravity keeps separate parts in view
      const temp = 30 * (1 - it / 300) + 1;
      for (const n of g.nodes) { const p = pos.get(n.id), d = disp.get(n.id), l = Math.max(1, Math.hypot(d.x, d.y)); p.x = Math.max(60, Math.min(w - 60, p.x + d.x / l * Math.min(l, temp))); p.y = Math.max(30, Math.min(h - 30, p.y + d.y / l * Math.min(l, temp))); }
    }
    return pos;
  }
  W.parseGraph = parseGraph;
  W.apps.diagram = function (opts) {
    opts = opts || {};
    const win = mount(opts, _t('diagram & knowledge graph'), '⬡', 900, 600);
    win.body.innerHTML = `<div class="vfill"><div class="toolbar ribbon"><button data-src data-rg="${_t('그래프')}" data-rl="${_t('편집기 텍스트 가져오기')}">${_t('편집기 텍스트')}</button><button data-run data-rg="${_t('그래프')}">${_t('그리기')}</button>
      ${_t('time')} <input data-t type="range" min="0" max="0" step="1" value="0" style="width:140px"><span data-tv>0</span><button data-play data-rg="${_t('시간')}">▶ ${_t('진행')}</button>
      <span>${_t('scenarios')}:</span><span data-sc></span><label><input data-all type="checkbox" checked> ${_t('전체 시간')}</label><button data-png data-rg="${_t('그래프')}" data-rl="${_t('PNG로 저장')}">PNG</button></div>
      <div class="grow hsplit"><textarea data-in class="mono" style="width:34%;border:0;border-right:1px solid #ddd;padding:6px;font-size:12px"></textarea>
      <div style="flex:1;overflow:auto;position:relative"><canvas data-c width="1000" height="700" style="width:100%"></canvas><div data-info class="muted pad"></div></div></div></div>`;
    const q = s => win.body.querySelector(s);
    q('[data-in]').value = opts.text || `// ${_t('같은 키워드는 같은 노드입니다. 연산자는 파이프로 감쌉니다:')} == != &= =& < <= > >= -> <- <->
// ${_t('@숫자 = 시간축(진행형), #이름 = 시나리오축. // 로 시작하는 줄은 주석')}
idea |->| draft
draft |->| review
review |==| feedback
@1 draft |&=| document
@1 document |<-| template
@2 #plan-a review |->| release
@2 #plan-b review |->| rewrite
@3 #plan-b rewrite |->| draft
@3 cost |<=| budget
@3 risk |!=| budget`;
    let G = null, pos = null, playing = null;
    const scen = new Map(), palette = ['#1971c2', '#d6336c', '#2b8a3e', '#f08c00', '#7048e8', '#0c8599'];
    function build() {
      G = parseGraph(q('[data-in]').value); const cv = q('[data-c]'); pos = layout(G, cv.width, cv.height);
      const all = new Set(); G.edges.forEach(e => e.sc.forEach(s => all.add(s)));
      const box = q('[data-sc]'); box.innerHTML = '';
      [...all].forEach((s, i) => { if (!scen.has(s)) scen.set(s, true); const l = $('label', '', `<input type="checkbox" ${scen.get(s) ? 'checked' : ''}> <span style="color:${palette[i % palette.length]}">#${esc(s)}</span> `); l.querySelector('input').onchange = ev => { scen.set(s, ev.target.checked); draw(); }; box.append(l); });
      const maxT = Math.max(0, ...G.edges.map(e => e.t)); const tr = q('[data-t]'); tr.max = maxT; if (+tr.value > maxT) tr.value = maxT;
      draw();
    }
    function draw() {
      const cv = q('[data-c]'), g = cv.getContext('2d'); g.clearRect(0, 0, cv.width, cv.height);
      if (!G || !G.nodes.length) { q('[data-info]').textContent = `${_t('"A |->| B" 같은 줄을 입력하세요')}`; return; }
      const T = q('[data-all]').checked ? Infinity : +q('[data-t]').value; q('[data-tv]').textContent = q('[data-all]').checked ? 'all' : T;
      const scList = [...scen.keys()];
      const visible = e => e.t <= T && (!e.sc.size || [...e.sc].some(s => scen.get(s)));
      const shownE = G.edges.filter(visible), shownN = new Set(shownE.flatMap(e => [e.a, e.b]).concat(G.nodes.filter(n => n.t <= T && !n.sc.size).map(n => n.id)));
      for (const e of shownE) {
        const p = pos.get(e.a), r = pos.get(e.b), o = OPS[e.op] || { label: e.op };
        const col = e.sc.size ? palette[scList.indexOf([...e.sc][0]) % palette.length] : '#445';
        const fresh = T !== Infinity && e.t === T;
        g.save(); g.strokeStyle = col; g.lineWidth = fresh ? 3 : 1.6; if (o.dash) g.setLineDash(o.dash);
        const line = (dx, dy) => { g.beginPath(); g.moveTo(p.x + dx, p.y + dy); g.lineTo(r.x + dx, r.y + dy); g.stroke(); };
        if (o.style === 'double') { const a = Math.atan2(r.y - p.y, r.x - p.x), nx = -Math.sin(a) * 2.5, ny = Math.cos(a) * 2.5; line(nx, ny); line(-nx, -ny); } else line(0, 0);
        const head = (from, to) => { const a = Math.atan2(to.y - from.y, to.x - from.x), x = to.x - Math.cos(a) * 24, y = to.y - Math.sin(a) * 14; g.setLineDash([]); g.fillStyle = col; g.beginPath(); g.moveTo(x, y); g.lineTo(x - 11 * Math.cos(a - .4), y - 11 * Math.sin(a - .4)); g.lineTo(x - 11 * Math.cos(a + .4), y - 11 * Math.sin(a + .4)); g.fill(); };
        if (o.arrow === 'to' || o.arrow === 'both') head(p, r); if (o.arrow === 'from' || o.arrow === 'both') head(r, p);
        if (o.label) { const mx = (p.x + r.x) / 2, my = (p.y + r.y) / 2; g.setLineDash([]); g.fillStyle = '#fff'; g.fillRect(mx - 11, my - 10, 22, 18); g.fillStyle = col; g.font = '700 14px system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(o.label, mx, my); }
        g.restore();
      }
      for (const n of G.nodes) {
        if (!shownN.has(n.id)) continue;
        const p = pos.get(n.id), fresh = T !== Infinity && n.t === T;
        g.font = '600 14px system-ui, "Noto Sans KR"'; const w = g.measureText(n.id).width + 20;
        g.fillStyle = fresh ? '#fff3bf' : '#eef3ff'; g.strokeStyle = fresh ? '#f08c00' : '#2f5aa5'; g.lineWidth = 1.5;
        g.beginPath(); g.roundRect ? g.roundRect(p.x - w / 2, p.y - 14, w, 28, 14) : g.rect(p.x - w / 2, p.y - 14, w, 28); g.fill(); g.stroke();
        g.fillStyle = '#111'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(n.id, p.x, p.y);
      }
      q('[data-info]').textContent = [_t('{0} nodes · {1} edges shown (of {2} / {3})', shownN.size, shownE.length, G.nodes.length, G.edges.length), _t('axes: x, y (layout)'), _t('time {0}', q('[data-tv]').textContent), _t('{0}/{1} scenarios', scList.filter(s => scen.get(s)).length, scList.length)].join(' · ');
    }
    q('[data-run]').onclick = build; q('[data-src]').onclick = () => { if (W.activeEditor) { q('[data-in]').value = W.activeEditor.getText(); build(); } };
    q('[data-t]').oninput = () => { q('[data-all]').checked = false; draw(); }; q('[data-all]').onchange = draw;
    q('[data-play]').onclick = () => {
      if (playing) { clearInterval(playing); playing = null; q('[data-play]').textContent = ('▶ ' + _t('진행')); return; }
      q('[data-all]').checked = false; const tr = q('[data-t]'); tr.value = 0; draw(); q('[data-play]').textContent = ('■ ' + _t('멈춤'));
      playing = setInterval(() => { if (+tr.value >= +tr.max) { clearInterval(playing); playing = null; q('[data-play]').textContent = ('▶ ' + _t('진행')); return; } tr.value = +tr.value + 1; draw(); }, 1100);
    };
    q('[data-png]').onclick = () => { const a = $('a'); a.href = q('[data-c]').toDataURL('image/png'); a.download = 'graph.png'; a.click(); };
    build(); return win;
  };
})(window);
