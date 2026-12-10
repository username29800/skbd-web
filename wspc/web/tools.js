/* wspc-web tools: calculator & graph, OCR (statistical, adaptive, correctable), word cloud, diagram and progressive
 * 4-D knowledge graph, data conversion (encodings, base-n, hashes), markup templates, clipboards, snippets.
 * Every tool opens as a window or embeds into an explorer pane (opts.embed). */
(function (root) {
  'use strict';
  const W = root.WSPC, { $, esc } = WM;
  function mount(opts, title, icon, w, h) {
    if (opts && opts.embed) { opts.embed.innerHTML = ''; return { body: opts.embed, embedded: true }; }
    return WM.open({ title, icon, width: w, height: h });
  }
  const insertIntoEditor = t => { const ed = W.activeEditor; if (!ed) return W.toast('열린 편집기가 없습니다'); ed.apply((k, s, o) => s ? { from: s[0], to: s[1], ins: t, caret: t.length } : { from: o, to: o, ins: t, caret: t.length }, 'edit'); ed.focus(); };

  /* ================= calculator & graph (client/calc.js) ================= */
  W.apps.calc = function (opts) {
    const win = mount(opts, 'calculator & graph', '∑', 640, 520), C = root.SBCalc;
    win.body.innerHTML = `<div class="pad">
      <div style="display:flex;gap:6px"><input class="mono" data-x style="flex:1;padding:5px" placeholder="sin(pi/6) + 2^10, ncr(5,2), log(8,2) …">
      <select data-a><option value="rad">rad</option><option value="deg">deg</option></select><button class="btn" data-go>=</button></div>
      <div data-out class="mono" style="font-size:18px;margin:8px 0;min-height:26px"></div>
      <div data-hist class="mono muted" style="max-height:90px;overflow:auto;font-size:12px"></div><hr>
      <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">f(x) = <input class="mono" data-f value="sin(x)/x" style="flex:1;min-width:160px;padding:4px">
      x <input data-xr value="-10,10" style="width:80px"> y <input data-yr placeholder="auto" style="width:80px">
      ∫ <input data-ab placeholder="a,b" style="width:70px"><button class="btn" data-plot>plot</button><button class="btn" data-ins>→ editor</button></div>
      <canvas data-g width="600" height="300" style="width:100%;margin-top:6px;border:1px solid #ccd"></canvas><div data-gi class="muted"></div></div>`;
    const q = s => win.body.querySelector(s), hist = [];
    const pair = (v, opt) => { if (!v.trim()) return opt; const p = v.split(/[,;]/).map(s => C.evaluate(C.parse(s), { angle: 'rad', vars: {} })); if (p.length !== 2 || !(p[0] < p[1])) throw new Error('a,b with a < b'); return p; };
    const go = () => {
      const x = q('[data-x]').value; if (!x.trim()) return;
      try { const v = C.fmt(C.evaluate(C.parse(x), { angle: q('[data-a]').value, vars: { ans: hist.length ? hist[0].v : 0 } })); q('[data-out]').textContent = '= ' + v; hist.unshift({ x, v: +v || 0, s: v }); }
      catch (e) { q('[data-out]').innerHTML = `<span class="err">${esc(e.message)}</span>`; }
      q('[data-hist]').innerHTML = hist.slice(0, 30).map(h => `${esc(h.x)} = ${esc(h.s)}`).join('<br>');
    };
    const plot = () => {
      const cv = q('[data-g]'), g = cv.getContext('2d'); g.clearRect(0, 0, cv.width, cv.height);
      try {
        const integ = q('[data-ab]').value.trim();
        C.renderGraph(g, cv.width, cv.height, { expr: q('[data-f]').value, angle: q('[data-a]').value, xr: pair(q('[data-xr]').value, [-10, 10]), yr: pair(q('[data-yr]').value, null), integ: !!integ, ab: integ ? pair(integ) : [0, 1], color: '#d6336c' });
        q('[data-gi]').textContent = integ ? '∫ = ' + C.fmt(C.integrate(C.compile(q('[data-f]').value, { angle: q('[data-a]').value }), ...pair(integ))) : '';
      } catch (e) { q('[data-gi]').innerHTML = `<span class="err">${esc(e.message)}</span>`; }
    };
    q('[data-go]').onclick = go; q('[data-x]').onkeydown = e => { if (e.key === 'Enter') go(); };
    q('[data-plot]').onclick = plot; q('[data-ins]').onclick = () => insertIntoEditor(q('[data-out]').textContent.replace(/^= /, ''));
    plot();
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
    const win = mount(opts, 'data conversion', '⇄', 700, 560);
    const encs = ['utf-8', 'utf-16le', 'cp949', 'ascii', 'latin1'];
    win.body.innerHTML = `<div class="pad" style="display:grid;gap:8px">
      <b>문자열 ↔ 인코딩된 바이트</b>
      <textarea data-s rows="3" class="mono" style="width:100%"></textarea>
      <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">encoding <select data-e>${encs.map(e => `<option>${e}</option>`).join('')}</select>
        as <select data-r>${Object.keys(REPR).map(e => `<option>${e}</option>`).join('')}</select>
        <button class="btn" data-enc>문자열 → 바이트 ↓</button><button class="btn" data-dec>바이트 → 문자열 ↑</button><span data-n class="muted"></span></div>
      <textarea data-b rows="3" class="mono" style="width:100%"></textarea>
      <b>base-n 변환</b>
      <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap"><input data-num class="mono" value="255" style="flex:1;min-width:120px"> from base <input data-from type="number" value="10" min="2" max="36" style="width:56px"> to base <input data-to type="number" value="16" min="2" max="36" style="width:56px"><button class="btn" data-bn>변환</button></div>
      <div data-bout class="mono"></div>
      <b>해시</b><div><button class="btn" data-h>위 문자열의 해시 (선택한 인코딩)</button></div>
      <table class="grid mono" data-hout style="font-size:12px"></table>
      <div><button class="btn" data-ins>결과 → 편집기</button></div></div>`;
    const q = s => win.body.querySelector(s); let last = '';
    q('[data-s]').value = opts.text || '';
    const err = e => { q('[data-n]').innerHTML = `<span class="err">${esc(e.message)}</span>`; };
    q('[data-enc]').onclick = () => { try { const b = encode(q('[data-s]').value, q('[data-e]').value); q('[data-b]').value = last = REPR[q('[data-r]').value].to(b); q('[data-n]').textContent = b.length + ' bytes'; } catch (e) { err(e); } };
    q('[data-dec]').onclick = () => { try { const b = new Uint8Array(REPR[q('[data-r]').value].from(q('[data-b]').value)); if (b.some(x => !(x >= 0 && x < 256))) throw new Error('bytes must be 0-255'); q('[data-s]').value = last = decode(b, q('[data-e]').value); q('[data-n]').textContent = b.length + ' bytes'; } catch (e) { err(e); } };
    q('[data-bn]').onclick = () => { try { const f = +q('[data-from]').value, t = +q('[data-to]').value; if (!(f >= 2 && f <= 36 && t >= 2 && t <= 36)) throw new Error('bases 2-36'); q('[data-bout]').textContent = last = baseConvert(q('[data-num]').value, f, t); } catch (e) { q('[data-bout]').innerHTML = `<span class="err">${esc(e.message)}</span>`; } };
    q('[data-h]').onclick = async () => { try { const h = await hashes(encode(q('[data-s]').value, q('[data-e]').value)); q('[data-hout]').innerHTML = Object.keys(h).map(k => `<tr><th>${k}</th><td style="word-break:break-all">${h[k]}</td></tr>`).join(''); last = h['sha-256'] || h.md5; } catch (e) { err(e); } };
    q('[data-ins]').onclick = () => insertIntoEditor(last);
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
    const win = mount(opts, 'markup templates', '⟨⟩', 640, 480), ed = opts.editor;
    const custom = await W.load('templates', {});
    win.body.innerHTML = `<div class="pad" style="display:grid;gap:6px">
      <div style="display:flex;gap:6px"><select data-t style="flex:1"></select><button class="btn" data-save>템플릿 저장…</button></div>
      <input data-tpl class="mono" style="width:100%"><div class="muted">$1…$9 = 위치 인자 · $@ 전부 · $* 두 번째부터 · $# 개수 · [[ … $_ … ]] 인자마다 반복. 공백으로 구분한 각 줄이 따로 변환됩니다.</div>
      <textarea data-in rows="5" class="mono" placeholder="apple 3 red&#10;banana 5 yellow"></textarea>
      <div><button class="btn" data-run>변환</button> ${ed ? '<button class="btn" data-repl>편집기 선택을 변환해 바꾸기</button>' : '<button class="btn" data-ins>→ 편집기</button>'}</div>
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
    q('[data-save]').onclick = async () => { const n = await W.ask('템플릿 저장', '이름', ''); if (!n) return; custom[n] = q('[data-tpl]').value; W.save('templates', custom); fill(); q('[data-t]').value = n; };
    return win;
  };

  /* ================= clipboards and snippets ================= */
  W.apps.clipboard = function (opts) {
    const win = mount(opts, 'clipboards', '📋', 460, 420);
    const render = () => {
      win.body.innerHTML = `<div class="pad"><div class="muted">편집기에서 Ctrl+Shift+C 로 저장, Ctrl+Shift+1…0 으로 붙여넣기. 여기서 눌러도 됩니다.</div>
        <table class="grid mono">${W.clip.map((c, i) => `<tr data-i="${i}"><td><b>${(i + 1) % 10}</b></td><td style="white-space:pre-wrap">${esc(c.slice(0, 300))}</td><td><button class="btn" data-x="${i}">✕</button></td></tr>`).join('')}</table>
        <p><button class="btn" data-add>+ 직접 추가</button> <button class="btn" data-clear>모두 비우기</button></p></div>`;
      win.body.onclick = async e => {
        const x = e.target.closest('[data-x]'); if (x) { W.clip.splice(+x.dataset.x, 1); W.save('clipboard', W.clip); return render(); }
        if (e.target.closest('[data-add]')) { const t = await W.form('클립보드에 추가', [{ name: 't', label: '내용', type: 'textarea' }]); if (t && t.t) W.clipPush(t.t); return render(); }
        if (e.target.closest('[data-clear]')) { W.clip = []; W.save('clipboard', W.clip); return render(); }
        const tr = e.target.closest('tr[data-i]'); if (tr) insertIntoEditor(W.clip[+tr.dataset.i]);
      };
    };
    W.listeners.push(x => { if (x === 'clip' && document.body.contains(win.body)) render(); });
    render(); return win;
  };
  W.apps.snippets = async function (opts) {
    const win = mount(opts, 'snippets', '✂', 560, 460), me = W.INST || 'root';
    async function render() {
      const [pub, mine] = await Promise.all([W.wsApi('GET', '/snippets'), W.wsApi('GET', '/snippets?store=' + me).catch(() => [])]);
      win.body.innerHTML = `<div class="pad"><table class="grid"><tr><th>name</th><th>store</th><th>type</th><th></th></tr>${pub.concat(mine).map(s => `<tr><td>${esc(s.name)}</td><td>${s.store}</td><td>${s.type}</td><td>${s.type === 'text' ? `<button class="btn" data-use="${esc(s.name)}" data-st="${s.store}">overlay</button> ` : ''}<button class="btn" data-del="${esc(s.name)}" data-st="${s.store}">✕</button></td></tr>`).join('')}</table>
        <p><button class="btn" data-new>+ 텍스트 스니펫</button> <button class="btn" data-sel>+ 편집기 선택으로</button> <button class="btn" data-seg>+ 패드 세그먼트로</button></p>
        <p class="muted">스니펫은 .sbml 로 저장됩니다: 공용 저장소(public)와 내 인스턴스 저장소(${me}). 텍스트 스니펫의 \${1:이름} 같은 자리표시는 오버레이에서 이름만 남습니다.</p></div>`;
      const all = pub.concat(mine);
      win.body.onclick = async e => {
        const u = e.target.closest('[data-use]'); if (u) { const s = all.find(x => x.name === u.dataset.use && x.store === u.dataset.st); if (!W.activeEditor) return W.toast('편집기를 먼저 여세요'); return W.activeEditor.startGhost(s.text); }
        const d = e.target.closest('[data-del]'); if (d) { if (!confirm('스니펫을 지울까요?')) return; await W.wsApi('DELETE', `/snippets/${encodeURIComponent(d.dataset.del)}?store=${d.dataset.st}`); return render(); }
        const mk = async text => { const v = await W.form('텍스트 스니펫', [{ name: 'name', label: '이름' }, { name: 'store', label: '저장소', type: 'select', options: [{ value: 'public', label: 'public (워크스페이스 공용)' }, { value: me, label: me + ' (내 인스턴스)' }] }, { name: 'text', label: '내용', type: 'textarea', value: text || '' }], '저장'); if (!v) return; try { await W.wsApi('POST', '/snippets', v); render(); } catch (er) { W.toast(er.message, 5000); } };
        if (e.target.closest('[data-new]')) return mk('');
        if (e.target.closest('[data-sel]')) return mk(W.activeEditor ? W.activeEditor.selectedText() : '');
        if (e.target.closest('[data-seg]')) { const v = await W.form('패드 세그먼트 → 스니펫', [{ name: 'name', label: '이름' }, { name: 'fromCanvas', label: '패드 캔버스 id' }, { name: 'seg', label: '세그먼트 id' }, { name: 'store', label: '저장소', value: 'public' }], '저장'); if (v) try { await W.wsApi('POST', '/snippets', v); render(); } catch (er) { W.toast(er.message, 5000); } }
      };
    }
    await render(); return win;
  };

  /* ================= word cloud ================= */
  const STOP = new Set('the a an and or of to in on for is are was were be by with as at it this that from 이 그 저 및 또는 그리고 은 는 이 가 을 를 의 에 에서 로 으로 와 과 도 만 수 것 등'.split(' '));
  W.apps.cloud = function (opts) {
    opts = opts || {};
    const win = mount(opts, 'word cloud', '☁', 760, 560);
    win.body.innerHTML = `<div class="vfill"><div class="toolbar">
      <button data-src>편집기 텍스트 가져오기</button> 크기 지수 k <input data-k type="range" min="0.2" max="3" step="0.1" value="1"><span data-kv>1.0</span>
      최소 <input data-min type="number" value="12" style="width:50px"> 최대 <input data-max type="number" value="64" style="width:50px"> 단어 <input data-n type="number" value="80" style="width:56px">
      <label><input data-rot type="checkbox"> 세로 단어</label><button data-run>그리기</button><button data-png>PNG</button></div>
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
      if (!list.length) { q('[data-info]').textContent = '단어가 없습니다'; return; }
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
      q('[data-info]').textContent = `${placed.length}/${list.length} words · size = ${mn} + (${mx}−${mn})·(f/fmax)^${k.toFixed(1)}`;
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
    const win = mount(opts, 'diagram & knowledge graph', '⬡', 900, 600);
    win.body.innerHTML = `<div class="vfill"><div class="toolbar"><button data-src>편집기 텍스트</button><button data-run>그리기</button>
      time <input data-t type="range" min="0" max="0" step="1" value="0" style="width:140px"><span data-tv>0</span><button data-play>▶ 진행</button>
      <span>scenarios:</span><span data-sc></span><label><input data-all type="checkbox" checked> 전체 시간</label><button data-png>PNG</button></div>
      <div class="grow hsplit"><textarea data-in class="mono" style="width:34%;border:0;border-right:1px solid #ddd;padding:6px;font-size:12px"></textarea>
      <div style="flex:1;overflow:auto;position:relative"><canvas data-c width="1000" height="700" style="width:100%"></canvas><div data-info class="muted pad"></div></div></div></div>`;
    const q = s => win.body.querySelector(s);
    q('[data-in]').value = opts.text || `// 같은 키워드는 같은 노드입니다. 연산자는 파이프로 감쌉니다: == != &= =& < <= > >= -> <- <->
// @숫자 = 시간축(진행형), #이름 = 시나리오축. // 로 시작하는 줄은 주석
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
      if (!G || !G.nodes.length) { q('[data-info]').textContent = '"A |->| B" 같은 줄을 입력하세요'; return; }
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
      q('[data-info]').textContent = `${shownN.size} nodes · ${shownE.length} edges shown (of ${G.nodes.length} / ${G.edges.length}) · axes: x, y (layout) · time ${q('[data-tv]').textContent} · ${scList.filter(s => scen.get(s)).length}/${scList.length} scenarios`;
    }
    q('[data-run]').onclick = build; q('[data-src]').onclick = () => { if (W.activeEditor) { q('[data-in]').value = W.activeEditor.getText(); build(); } };
    q('[data-t]').oninput = () => { q('[data-all]').checked = false; draw(); }; q('[data-all]').onchange = draw;
    q('[data-play]').onclick = () => {
      if (playing) { clearInterval(playing); playing = null; q('[data-play]').textContent = '▶ 진행'; return; }
      q('[data-all]').checked = false; const tr = q('[data-t]'); tr.value = 0; draw(); q('[data-play]').textContent = '■ 멈춤';
      playing = setInterval(() => { if (+tr.value >= +tr.max) { clearInterval(playing); playing = null; q('[data-play]').textContent = '▶ 진행'; return; } tr.value = +tr.value + 1; draw(); }, 1100);
    };
    q('[data-png]').onclick = () => { const a = $('a'); a.href = q('[data-c]').toDataURL('image/png'); a.download = 'graph.png'; a.click(); };
    build(); return win;
  };

  /* ================= OCR: statistical, adaptive, correctable from the log =================
   * A character is normalised to a G x G grid. Every pixel carries two kinds of weight:
   *  - probability weight P(c | pixel on): counts of pixel p being on in confirmed samples of character c, so that an
   *    on pixel votes for the characters it usually belongs to (Laplace-smoothed log-probabilities are summed);
   *  - tilt-against weight t[p]: how likely an input is skewed toward pixel p. Before scoring, the grid is pushed
   *    opposite to the tilt-weighted centre of its on pixels.
   * Both change with use: every confirmed or corrected character in the log updates them (and the tilt learns from
   * the shift that best aligned the sample with its character's average shape). Weights live in the instance store. */
  const G = 16;
  function normalize(px, w, h, box) { // px: Uint8 alpha-ish (0-255) w x h; box: {x0,y0,x1,y1} -> Float32Array(G*G)
    const bw = box.x1 - box.x0 + 1, bh = box.y1 - box.y0 + 1, s = (G - 2) / Math.max(bw, bh), out = new Float32Array(G * G);
    const ox = (G - bw * s) / 2, oy = (G - bh * s) / 2;
    for (let y = box.y0; y <= box.y1; y++) for (let x = box.x0; x <= box.x1; x++) {
      const v = px[y * w + x] / 255; if (v < 0.2) continue;
      const gx = Math.min(G - 1, Math.floor(ox + (x - box.x0 + .5) * s)), gy = Math.min(G - 1, Math.floor(oy + (y - box.y0 + .5) * s));
      out[gy * G + gx] = Math.min(1, out[gy * G + gx] + v * Math.max(.35, s));
    }
    return out;
  }
  function shift(grid, dx, dy) { const o = new Float32Array(G * G); for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) { const sx = x - dx, sy = y - dy; if (sx >= 0 && sy >= 0 && sx < G && sy < G) o[y * G + x] = grid[sy * G + sx]; } return o; }
  const KEEP_SAMPLES = 3000; // kept samples (oldest dropped first), for repeated training
  const hexGrid = g => Array.from(g, v => Math.max(0, Math.min(15, Math.round(v * 15))).toString(16)).join('');
  const unhexGrid = h => Float32Array.from(h, ch => parseInt(ch, 16) / 15);
  class OCRModel {
    constructor(saved) {
      this.classes = {}; this.tilt = new Float32Array(G * G).fill(0.5); this.samples = 0;
      this.store = []; // [{ c, g, src: 'font' | 'hand' }] — the samples themselves, so they can be trained on again
      if (saved && saved.g === G) {
        for (const c in saved.c) this.classes[c] = { n: saved.c[c].n, p: Float32Array.from(saved.c[c].p) };
        this.tilt = Float32Array.from(saved.t); this.samples = saved.s || 0;
        this.store = (saved.st || []).map(([c, h, src]) => ({ c, g: unhexGrid(h), src }));
      }
    }
    toJSON() { const c = {}; for (const k in this.classes) c[k] = { n: this.classes[k].n, p: Array.from(this.classes[k].p, v => Math.round(v * 100) / 100) }; return { g: G, c, t: Array.from(this.tilt, v => Math.round(v * 1000) / 1000), s: this.samples, st: this.store.map(x => [x.c, hexGrid(x.g), x.src]) }; }
    untilt(grid) { // push the grid away from the tilt-weighted centre of its on pixels
      let sx = 0, sy = 0, sw = 0;
      for (let i = 0; i < G * G; i++) if (grid[i] > .2) { const w = grid[i] * (this.tilt[i] - .5); sx += w * (i % G - (G - 1) / 2); sy += w * (Math.floor(i / G) - (G - 1) / 2); sw += grid[i]; }
      if (!sw) return grid;
      const dx = -Math.round(sx / sw * 2), dy = -Math.round(sy / sw * 2);
      return dx || dy ? shift(grid, Math.max(-2, Math.min(2, dx)), Math.max(-2, Math.min(2, dy))) : grid;
    }
    score(grid) {
      const g = this.untilt(grid), keys = Object.keys(this.classes), C = keys.length, out = [];
      if (!C) return out;
      const tot = new Float32Array(G * G); for (const k of keys) { const p = this.classes[k].p; for (let i = 0; i < G * G; i++) tot[i] += p[i]; }
      for (const k of keys) {
        const c = this.classes[k]; let s = 0;
        for (let i = 0; i < G * G; i++) {
          const on = g[i];
          s += on * Math.log((c.p[i] + .5) / (tot[i] + .5 * C)); // P(c | pixel on)
          s += (1 - on) * Math.log(1 - Math.min(.97, c.p[i] / c.n) + .03) * .35; // the shape's empty pixels
        }
        out.push([k, s]);
      }
      return out.sort((a, b) => b[1] - a[1]);
    }
    /** learn one sample; src ('font' / 'hand') also keeps it for repeated training */
    learn(grid, ch, src) {
      if (src) { this.store.push({ c: ch, g: Float32Array.from(grid), src }); if (this.store.length > KEEP_SAMPLES) this.store.splice(0, this.store.length - KEEP_SAMPLES); }
      let c = this.classes[ch]; if (!c) c = this.classes[ch] = { n: 0, p: new Float32Array(G * G) };
      // tilt: the shift that best aligns the raw sample with the character's mean shape tells where the input leaned
      if (c.n >= 2) {
        let best = [0, 0], bs = -Infinity;
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const s2 = shift(grid, dx, dy); let s = 0; for (let i = 0; i < G * G; i++) s += s2[i] * c.p[i] / c.n; if (s > bs) { bs = s; best = [dx, dy]; } }
        const [bx, by] = best;
        if (bx || by) for (let i = 0; i < G * G; i++) if (grid[i] > .2) {
          const ox = i % G - (G - 1) / 2, oy = Math.floor(i / G) - (G - 1) / 2, toward = -(ox * bx + oy * by) > 0 ? 1 : 0; // the input leaned to where it had to be pushed back from
          this.tilt[i] += 0.08 * (toward - this.tilt[i]);
        }
      }
      for (let i = 0; i < G * G; i++) c.p[i] += grid[i];
      c.n++; this.samples++;
    }
    /**
     * Repeated training on the kept samples. Each epoch reads every sample once with the current weights; mode
     * 'errors' learns again only the samples it misread (error-driven: hard samples gain weight until they are read
     * right), mode 'all' learns every sample again. 'errors' stops early once an epoch reads everything right.
     * onEpoch({ epoch, right, total, relearned }) after every epoch. -> { epochs: [...], before, after, total }
     */
    async retrain(o, onEpoch) {
      const set = this.store.filter(x => this.classes[x.c] && (!o.handOnly || x.src === 'hand') && (!o.chars || o.chars.includes(x.c)));
      const read = x => { const t = this.score(x.g)[0]; return !!t && t[0] === x.c; };
      const pass = async learnIf => {
        let right = 0, relearned = 0;
        for (let i = 0; i < set.length; i++) {
          const ok = read(set[i]); if (ok) right++;
          if (learnIf && learnIf(ok)) { this.learn(set[i].g, set[i].c); relearned++; }
          if (i % 40 === 39) await new Promise(r => setTimeout(r, 0)); // keep the page responsive
        }
        return { right, relearned };
      };
      const epochs = [];
      for (let e = 1; e <= o.epochs; e++) {
        const r = await pass(ok => o.mode === 'all' || !ok);
        const ep = { epoch: e, right: r.right, total: set.length, relearned: r.relearned };
        epochs.push(ep); if (onEpoch) onEpoch(ep);
        if (o.mode !== 'all' && r.right === set.length) break;
        if (o.cancelled && o.cancelled()) break;
      }
      const after = set.length ? (await pass(null)).right : 0;
      return { epochs, before: epochs.length ? epochs[0].right : 0, after, total: set.length };
    }
  }
  /**
   * split an ink image into characters: rows by horizontal gaps; in each row, connected ink components (8-neighbour),
   * merged when one sits above the other (the two bars of "=", the dot of "i"); a wide gap before a box = a space
   */
  function segment(px, w, h) {
    const on = (x, y) => px[y * w + x] > 60, rows = [], boxes = [];
    let y0 = -1;
    for (let y = 0; y <= h; y++) { let any = false; if (y < h) for (let x = 0; x < w; x++) if (on(x, y)) { any = true; break; } if (any && y0 < 0) y0 = y; if (!any && y0 >= 0) { rows.push([y0, y - 1]); y0 = -1; } }
    const seen = new Uint8Array(w * h);
    rows.forEach(([ra, rb], ri) => {
      const comps = [];
      for (let y = ra; y <= rb; y++) for (let x = 0; x < w; x++) {
        if (!on(x, y) || seen[y * w + x]) continue;
        const b = { x0: x, y0: y, x1: x, y1: y, n: 0 }, stack = [y * w + x]; seen[y * w + x] = 1;
        while (stack.length) {
          const i = stack.pop(), cx = i % w, cy = (i - cx) / w; b.n++;
          if (cx < b.x0) b.x0 = cx; if (cx > b.x1) b.x1 = cx; if (cy < b.y0) b.y0 = cy; if (cy > b.y1) b.y1 = cy;
          for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
            const nx = cx + dx, ny = cy + dy; if (nx < 0 || ny < ra || nx >= w || ny > rb) continue;
            const j = ny * w + nx; if (!seen[j] && on(nx, ny)) { seen[j] = 1; stack.push(j); }
          }
        }
        if (b.n >= 4) comps.push(b);
      }
      comps.sort((a, b) => a.x0 - b.x0);
      const merged = [];
      for (const c of comps) {
        const m = merged.find(p => { const ov = Math.min(p.x1, c.x1) - Math.max(p.x0, c.x0); return ov > 0.5 * Math.min(p.x1 - p.x0 + 1, c.x1 - c.x0 + 1); });
        if (m) { m.x0 = Math.min(m.x0, c.x0); m.x1 = Math.max(m.x1, c.x1); m.y0 = Math.min(m.y0, c.y0); m.y1 = Math.max(m.y1, c.y1); }
        else merged.push(Object.assign({}, c));
      }
      merged.sort((a, b) => a.x0 - b.x0);
      const rowH = rb - ra + 1;
      merged.forEach((b, k) => boxes.push({ x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1, row: ri, space: k > 0 && b.x0 - merged[k - 1].x1 > Math.max(8, rowH * 0.3) }));
      boxes.push({ newline: true });
    });
    return boxes;
  }
  W.apps.ocr = async function (opts) {
    const win = mount(opts, 'OCR (statistical, adaptive)', '⌘', 860, 620);
    const saved = await W.load('ocr', null);
    let model = new OCRModel(saved);
    win.body.innerHTML = `<div class="vfill"><div class="toolbar">
      <button data-run>인식</button><button data-clear>지우기</button><button data-img>이미지…</button><span class="sep"></span>
      pen <input data-pen type="range" min="2" max="14" value="6" style="width:80px"><span class="sep"></span>
      <button data-teach>글자 가르치기…</button><button data-train>글씨체 가르치기…</button><button data-repeat>반복 학습…</button><button data-gen>샘플 생성…</button><button data-seed>기본 글꼴로 초기화</button><span class="sep"></span><button data-ins>결과 → 편집기</button><span data-info class="muted"></span></div>
      <div class="grow" style="display:flex;flex-direction:column;overflow:auto">
      <canvas data-c width="820" height="220" style="margin:6px;border:1px solid #aab;background:#fff;cursor:crosshair;touch-action:none;align-self:flex-start;max-width:calc(100% - 12px)"></canvas>
      <div class="pad"><b>결과</b> <span data-text class="mono" style="font-size:18px"></span>
      <div class="muted">로그: 글자를 눌러 고치세요 (후보를 고르거나 직접 입력). 고친 글자와 "모두 확인"한 글자로 가중치가 바뀝니다.</div>
      <div data-log class="mono" style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px"></div>
      <p><button class="btn" data-ok>모두 확인 (학습)</button></p></div></div></div>`;
    const q = s => win.body.querySelector(s), cv = q('[data-c]'), g = cv.getContext('2d');
    const clear = () => { g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); };
    clear();
    let drawing = false, last = null, results = [];
    const pt = e => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * cv.width / r.width, (e.clientY - r.top) * cv.height / r.height]; };
    cv.onpointerdown = e => { drawing = true; last = pt(e); cv.setPointerCapture(e.pointerId); };
    cv.onpointermove = e => { if (!drawing) return; const p = pt(e); g.strokeStyle = '#000'; g.lineWidth = +q('[data-pen]').value; g.lineCap = 'round'; g.beginPath(); g.moveTo(...last); g.lineTo(...p); g.stroke(); last = p; };
    cv.onpointerup = () => { drawing = false; };
    const persist = () => W.save('ocr', model.toJSON());
    function seedFont(chars) {
      const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d');
      const fonts = ['600 52px system-ui, sans-serif', '400 52px Georgia, serif', '600 50px ui-monospace, monospace'];
      for (const ch of chars) for (const f of fonts) {
        x.fillStyle = '#fff'; x.fillRect(0, 0, 64, 64); x.fillStyle = '#000'; x.font = f; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(ch, 32, 34);
        const d = x.getImageData(0, 0, 64, 64).data, px = new Uint8Array(64 * 64); let x0 = 64, y0 = 64, x1 = -1, y1 = -1;
        for (let i = 0; i < 64 * 64; i++) { px[i] = 255 - d[i * 4]; if (px[i] > 60) { const X = i % 64, Y = i >> 6; x0 = Math.min(x0, X); y0 = Math.min(y0, Y); x1 = Math.max(x1, X); y1 = Math.max(y1, Y); } }
        if (x1 >= 0) model.learn(normalize(px, 64, 64, { x0, y0, x1, y1 }), ch, 'font');
      }
    }
    if (!Object.keys(model.classes).length) { seedFont('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz+-=*/()[].,:;?!'); persist(); }
    const info = () => { const n = k => model.store.filter(x => x.src === k).length; q('[data-info]').textContent = ` ${Object.keys(model.classes).length} characters · ${model.samples} learned · kept ${model.store.length} (handwriting ${n('hand')}, generated ${n('gen')})`; };
    info();
    function inkPixels() { const d = g.getImageData(0, 0, cv.width, cv.height).data, px = new Uint8Array(cv.width * cv.height); for (let i = 0; i < px.length; i++) px[i] = 255 - Math.min(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]); return px; }
    function run() {
      const px = inkPixels(), boxes = segment(px, cv.width, cv.height);
      results = [];
      for (const b of boxes) {
        if (b.newline) { results.push({ nl: true }); continue; }
        if (b.space) results.push({ space: true });
        const grid = normalize(px, cv.width, cv.height, b), cand = model.score(grid).slice(0, 4);
        results.push({ grid, box: b, cand, ch: cand.length ? cand[0][0] : '?' });
      }
      while (results.length && results[results.length - 1].nl) results.pop();
      renderLog();
    }
    const text = () => results.map(r => r.nl ? '\n' : r.space ? ' ' : r.ch).join('');
    function renderLog() {
      q('[data-text]').textContent = text();
      const log = q('[data-log]'); log.innerHTML = '';
      results.forEach((r, i) => {
        if (r.nl) { log.append($('div', '', '')).style.flexBasis = '100%'; return; }
        if (r.space) return;
        const cell = $('div'); cell.style.cssText = 'border:1px solid #ccd;border-radius:4px;padding:3px 6px;text-align:center;cursor:pointer;min-width:42px;background:' + (r.fixed ? '#e6fcf5' : '#fff');
        cell.innerHTML = `<div style="font-size:20px">${esc(r.ch)}</div><div class="muted" style="font-size:10px">${r.cand.slice(1, 4).map(c => esc(c[0])).join(' ')}</div>`;
        cell.onclick = e => WM.menu(e.clientX, e.clientY, r.cand.map(c => ({ label: `${c[0]}   (${c[1].toFixed(1)})`, fn: () => fix(i, c[0]) })).concat(['-', { label: '직접 입력…', fn: async () => { const v = await W.ask('글자 고치기', '올바른 글자', r.ch); if (v) fix(i, [...v][0]); } }]), '후보');
        log.append(cell);
      });
    }
    function fix(i, ch) { const r = results[i]; r.ch = ch; r.fixed = true; model.learn(r.grid, ch, 'hand'); persist(); info(); renderLog(); }
    q('[data-run]').onclick = run;
    q('[data-clear]').onclick = () => { clear(); results = []; renderLog(); };
    q('[data-ok]').onclick = () => { let n = 0; for (const r of results) if (r.grid && !r.fixed) { model.learn(r.grid, r.ch, 'hand'); r.fixed = true; n++; } persist(); info(); renderLog(); W.toast(`${n}개 글자로 학습했습니다`); };
    q('[data-teach]').onclick = async () => { const v = await W.ask('글자 가르치기', '캔버스에 쓴 글자들이 무엇인지 (공백 없이 순서대로)', ''); if (!v) return; run(); const chars = [...v.replace(/\s+/g, '')]; let k = 0; for (const r of results) if (r.grid && k < chars.length) { r.ch = chars[k++]; r.fixed = true; model.learn(r.grid, r.ch, 'hand'); } persist(); info(); renderLog(); };
    q('[data-seed]').onclick = () => { if (!confirm('학습한 가중치를 모두 지우고 기본 글꼴로 다시 시작할까요?')) return; model = new OCRModel(null); seedFont('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz+-=*/()[].,:;?!'); persist(); info(); };
    q('[data-ins]').onclick = () => insertIntoEditor(text());
    q('[data-img]').onclick = () => { const inp = $('input'); inp.type = 'file'; inp.accept = 'image/*'; inp.onchange = async () => { const bmp = await createImageBitmap(inp.files[0]); clear(); const s = Math.min(cv.width / bmp.width, cv.height / bmp.height, 1); g.drawImage(bmp, 0, 0, bmp.width * s, bmp.height * s); run(); }; inp.click(); };
    /*
     * Handwriting training ("글씨체 가르치기"): registered characters are written a chosen number of times, one at a
     * time on a guide canvas; every confirmed sample is learned as that character (probability and tilt weights alike).
     * Before learning, the sample is recognised once, so the session also reports how well the model already reads
     * this hand. Keys: Enter = confirm, Backspace = clear, Tab = skip, Esc = end.
     */
    q('[data-train]').onclick = () => trainHand();
    /* repeated training on the same (kept) samples */
    q('[data-repeat]').onclick = async () => {
      const hand = model.store.filter(x => x.src === 'hand').length;
      if (!model.store.length) return W.toast('저장된 샘플이 없습니다. 로그에서 고치거나 "글씨체 가르치기"로 샘플을 모으세요', 5000);
      const v = await W.form('반복 학습', [
        { name: 'epochs', label: '반복 횟수 (1–50)', type: 'number', value: '5' },
        { name: 'mode', label: '방식', type: 'select', options: [{ value: 'errors', label: '틀리게 읽은 샘플만 다시 학습 (모두 맞히면 멈춤)' }, { value: 'all', label: '모든 샘플을 다시 학습' }] },
        { name: 'which', label: '샘플', type: 'select', options: [{ value: 'hand', label: `손글씨 샘플만 (${hand}개)` }, { value: 'all', label: `글꼴·생성 샘플 포함 (${model.store.length}개)` }] },
        { name: 'chars', label: '이 글자들만 (비우면 전부)', value: '' },
      ], '시작');
      if (!v) return;
      const o = { epochs: Math.max(1, Math.min(50, Math.round(+v.epochs) || 5)), mode: v.mode, handOnly: v.which === 'hand', chars: v.chars.replace(/\s+/g, '') ? [...v.chars.replace(/\s+/g, '')] : null };
      const rw = WM.open({ title: '반복 학습', icon: '⟳', width: 420, height: 420 });
      let stop = false; rw.onClose = () => { stop = true; };
      rw.body.innerHTML = `<div class="pad"><div data-st class="muted">학습 중…</div><table class="grid" data-tb><tr><th>회차</th><th>학습 전 정답</th><th>다시 학습</th></tr></table><div data-res></div><p><button class="btn" data-stop>멈추기</button></p></div>`;
      const r = sel => rw.body.querySelector(sel); r('[data-stop]').onclick = () => { stop = true; };
      const pct = (a, b) => b ? `${a}/${b} (${Math.round(a / b * 100)}%)` : '0/0';
      o.cancelled = () => stop;
      const res = await model.retrain(o, ep => { r('[data-tb]').insertAdjacentHTML('beforeend', `<tr><td>${ep.epoch}</td><td>${pct(ep.right, ep.total)}</td><td>${ep.relearned}</td></tr>`); });
      persist(); info();
      if (!res.total) { r('[data-st]').textContent = '조건에 맞는 샘플이 없습니다'; return; }
      r('[data-st]').textContent = `${res.epochs.length}회 반복${stop ? ' (멈춤)' : res.epochs.length < o.epochs ? ' (모두 맞혀서 일찍 끝남)' : ''}`;
      r('[data-res]').innerHTML = `<p>같은 샘플을 다시 읽은 정답률: <b>${pct(res.before, res.total)}</b> → <b>${pct(res.after, res.total)}</b></p><p class="muted">같은 샘플을 너무 많이 반복하면 그 샘플에만 맞춰질 수 있습니다. 새 샘플을 함께 모으세요.</p>`;
      r('[data-stop]').remove();
    };
    async function trainHand() {
      const reg = Object.keys(model.classes);
      const v = await W.form('글씨체 가르치기', [
        { name: 'chars', label: `연습할 글자 (등록된 ${reg.length}자 중에서, 비우면 전부)`, value: '0123456789' },
        { name: 'times', label: '글자마다 써 넣을 횟수 (1–50)', type: 'number', value: '5' },
        { name: 'order', label: '순서', type: 'select', options: [{ value: 'seq', label: '글자별로 차례대로' }, { value: 'mix', label: '섞어서' }] },
      ], '시작');
      if (!v) return;
      const want = [...new Set([...(v.chars.replace(/\s+/g, '') || reg.join(''))])];
      const chars = want.filter(c => model.classes[c]), unknown = want.filter(c => !model.classes[c]);
      if (unknown.length) W.toast(`등록되지 않은 글자는 건너뜁니다: ${unknown.join(' ')}  (먼저 "글자 가르치기"로 등록하세요)`, 5000);
      if (!chars.length) return;
      const times = Math.max(1, Math.min(50, Math.round(+v.times) || 5));
      const queue = []; for (const c of chars) for (let k = 0; k < times; k++) queue.push(c);
      if (v.order === 'mix') for (let i = queue.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [queue[i], queue[j]] = [queue[j], queue[i]]; }
      const stats = { done: 0, right: 0, skipped: 0, per: {} };
      const tw = WM.open({ title: '글씨체 가르치기', icon: '✍', width: 420, height: 560 });
      tw.body.innerHTML = `<div class="pad" tabindex="0" data-box style="outline:none;display:grid;gap:8px;justify-items:center">
        <div data-prog class="muted"></div>
        <div style="display:flex;align-items:center;gap:14px"><div data-target style="font:700 64px/1 system-ui, sans-serif;min-width:70px;text-align:center"></div><div data-each class="muted" style="font-size:13px"></div></div>
        <canvas data-tc width="280" height="280" style="border:1px solid #aab;background:#fff;touch-action:none;cursor:crosshair;max-width:100%"></canvas>
        <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:center"><button class="btn" data-ok>✔ 확인 (Enter)</button><button class="btn" data-redo>↺ 다시 쓰기 (Backspace)</button><button class="btn" data-skip>⏭ 건너뛰기 (Tab)</button><button class="btn" data-end>■ 끝내기 (Esc)</button></div>
        <div data-fb class="muted" style="min-height:20px;text-align:center"></div></div>`;
      const t = s => tw.body.querySelector(s), tc = t('[data-tc]'), tg = tc.getContext('2d');
      let pos = 0, drawing = false, last = null, ended = false;
      const guide = () => {
        tg.fillStyle = '#fff'; tg.fillRect(0, 0, tc.width, tc.height);
        tg.strokeStyle = '#e3e8f2'; tg.lineWidth = 1; tg.setLineDash([6, 6]);
        tg.strokeRect(40, 40, 200, 200); tg.beginPath(); tg.moveTo(140, 40); tg.lineTo(140, 240); tg.moveTo(40, 140); tg.lineTo(240, 140); tg.stroke(); tg.setLineDash([]);
      };
      const show = () => {
        if (pos >= queue.length) return finish();
        const c = queue[pos], k = queue.slice(0, pos).filter(x => x === c).length + 1;
        t('[data-target]').textContent = c;
        t('[data-each]').innerHTML = `이 글자 ${k} / ${times}<br>전체 ${pos + 1} / ${queue.length}`;
        t('[data-prog]').textContent = `학습 ${stats.done} · 미리 맞힌 것 ${stats.right} · 건너뜀 ${stats.skipped}`;
        guide(); t('[data-box]').focus({ preventScroll: true });
      };
      const pt = e => { const r = tc.getBoundingClientRect(); return [(e.clientX - r.left) * tc.width / r.width, (e.clientY - r.top) * tc.height / r.height]; };
      tc.onpointerdown = e => { drawing = true; last = pt(e); try { tc.setPointerCapture(e.pointerId); } catch (err) { /* gone */ } };
      tc.onpointermove = e => { if (!drawing) return; const p = pt(e); tg.strokeStyle = '#000'; tg.lineWidth = 10; tg.lineCap = 'round'; tg.lineJoin = 'round'; tg.beginPath(); tg.moveTo(...last); tg.lineTo(...p); tg.stroke(); last = p; };
      tc.onpointerup = () => { drawing = false; t('[data-box]').focus({ preventScroll: true }); };
      /** the ink on the guide canvas -> normalised grid (null when nothing was written) */
      function sample() {
        const d = tg.getImageData(0, 0, tc.width, tc.height).data, w = tc.width, px = new Uint8Array(w * tc.height);
        let x0 = w, y0 = tc.height, x1 = -1, y1 = -1;
        for (let i = 0; i < px.length; i++) { const v2 = 255 - Math.min(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]); px[i] = v2 > 60 ? v2 : 0; if (px[i]) { const x = i % w, y = (i - x) / w; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } }
        return x1 < 0 ? null : normalize(px, w, tc.height, { x0, y0, x1, y1 });
      }
      function confirm() {
        if (ended || pos >= queue.length) return;
        const grid = sample(); if (!grid) return W.toast('가이드 칸에 글자를 써 주세요');
        const c = queue[pos], before = model.score(grid)[0], ok = before && before[0] === c;
        model.learn(grid, c, 'hand'); persist(); info();
        stats.done++; if (ok) stats.right++; const p = stats.per[c] || (stats.per[c] = { n: 0, right: 0 }); p.n++; if (ok) p.right++;
        t('[data-fb]').innerHTML = ok ? `✔ 이미 "${esc(c)}"로 읽었습니다 — 샘플을 더했습니다` : `학습 전에는 "${esc(before ? before[0] : '?')}"로 읽었습니다 → "${esc(c)}"로 배웠습니다`;
        pos++; show();
      }
      function finish() {
        if (ended) return; ended = true;
        const rows = Object.keys(stats.per).map(c => `<tr><td style="font-size:18px">${esc(c)}</td><td>${stats.per[c].n}</td><td>${stats.per[c].right}/${stats.per[c].n}</td></tr>`).join('');
        tw.body.innerHTML = `<div class="pad"><h3 style="margin:4px 0">끝났습니다</h3><p>${stats.done}개 샘플을 배웠습니다${stats.skipped ? ` (건너뜀 ${stats.skipped})` : ''}. 학습 전에 이미 맞게 읽은 것: <b>${stats.right}/${stats.done}</b></p>
          <table class="grid"><tr><th>글자</th><th>샘플</th><th>학습 전 정답</th></tr>${rows}</table><p class="muted">가중치는 이 인스턴스의 저장소에 저장됩니다. 같은 글자를 더 연습할수록 인식이 이 글씨체에 맞춰집니다.</p></div>`;
      }
      t('[data-ok]').onclick = confirm;
      t('[data-redo]').onclick = () => { guide(); t('[data-box]').focus(); };
      t('[data-skip]').onclick = () => { stats.skipped++; pos++; show(); };
      t('[data-end]').onclick = finish;
      t('[data-box]').onkeydown = e => {
        if (ended) return;
        if (e.key === 'Enter') { e.preventDefault(); confirm(); }
        else if (e.key === 'Backspace') { e.preventDefault(); guide(); }
        else if (e.key === 'Tab') { e.preventDefault(); stats.skipped++; pos++; show(); }
        else if (e.key === 'Escape') { e.preventDefault(); finish(); }
      };
      show();
    }
    /*
     * Sample generation ("샘플 생성"): typed text is drawn as images — every character in each chosen font, several
     * times with random rotation, slant, weight, size and position — and each image becomes a sample (src 'gen'):
     * normalised like handwriting, learned, and kept for repeated training. New characters (e.g. Hangul) get
     * registered this way. A preview shows the images first.
     */
    q('[data-gen]').onclick = () => generateSamples();
    const GEN_FONTS = ['sans-serif', 'serif', 'monospace', 'cursive', 'Malgun Gothic', 'Noto Sans KR', 'Batang', 'Gulim', 'Comic Sans MS', 'Segoe Script', 'Georgia', 'Arial', 'Consolas', 'Impact'];
    /** is a font installed? (document.fonts.check says yes to any local name) — its text must differ in width from the fallbacks */
    const fontMemo = new Map();
    function fontOk(f) {
      if (['sans-serif', 'serif', 'monospace', 'cursive'].includes(f)) return true;
      if (fontMemo.has(f)) return fontMemo.get(f);
      const x = document.createElement('canvas').getContext('2d'), probe = 'mmmmmmmmlli1WQ가나다@#', w = font => { x.font = font; return x.measureText(probe).width; };
      const ok = ['monospace', 'serif', 'sans-serif'].some(base => w(`72px "${f}", ${base}`) !== w(`72px ${base}`));
      fontMemo.set(f, ok); return ok;
    }
    const fontCss = f => ['sans-serif', 'serif', 'monospace', 'cursive'].includes(f) ? f : `"${f}"`;
    /** one character as a 96 x 96 image with random variation -> { canvas, grid } (grid null when nothing was drawn) */
    function renderSample(ch, font, o) {
      const c = document.createElement('canvas'); c.width = c.height = 96; const x = c.getContext('2d');
      x.fillStyle = '#fff'; x.fillRect(0, 0, 96, 96);
      const rnd = (a) => (Math.random() * 2 - 1) * a;
      const weights = o.weight ? [300, 400, 700, 900] : [400];
      x.save();
      x.translate(48 + rnd(o.shift), 50 + rnd(o.shift));
      x.rotate(rnd(o.rotate) * Math.PI / 180);
      x.transform(1, 0, rnd(o.slant), 1, 0, 0);
      x.font = `${weights[Math.floor(Math.random() * weights.length)]} ${Math.round(64 * (1 + rnd(o.size)))}px ${fontCss(font)}`;
      x.fillStyle = '#000'; x.textAlign = 'center'; x.textBaseline = 'middle';
      x.fillText(ch, 0, 0);
      x.restore();
      const d = x.getImageData(0, 0, 96, 96).data, px = new Uint8Array(96 * 96);
      let x0 = 96, y0 = 96, x1 = -1, y1 = -1;
      for (let i = 0; i < px.length; i++) { const v = 255 - Math.min(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]); px[i] = v > 60 ? v : 0; if (px[i]) { const X = i % 96, Y = (i - X) / 96; if (X < x0) x0 = X; if (X > x1) x1 = X; if (Y < y0) y0 = Y; if (Y > y1) y1 = Y; } }
      return { canvas: c, grid: x1 < 0 ? null : normalize(px, 96, 96, { x0, y0, x1, y1 }) };
    }
    function generateSamples() {
      const gw = WM.open({ title: '샘플 생성', icon: '⎙', width: 640, height: 620 });
      gw.body.innerHTML = `<div class="pad" style="display:grid;gap:8px">
        <label>텍스트 (글자마다 샘플을 만듭니다; 공백·줄바꿈은 무시, 한 번에 300자까지)<textarea data-text rows="3" class="mono" style="width:100%">0123456789 가나다라마바사</textarea></label>
        <div><b>글꼴</b> <span class="muted">(이 브라우저에 없는 글꼴은 흐리게 표시되고 건너뜁니다)</span><div data-fonts style="display:flex;flex-wrap:wrap;gap:4px 12px;margin-top:4px"></div>
          <input data-custom placeholder="다른 글꼴 이름 (쉼표로 여러 개)" style="width:100%;margin-top:4px"></div>
        <div style="display:flex;flex-wrap:wrap;gap:6px 14px;align-items:center">
          <label>글꼴마다 <input data-n type="number" min="1" max="20" value="3" style="width:52px"> 장</label>
          <label>회전 ±<input data-rot type="number" min="0" max="30" value="8" style="width:48px">°</label>
          <label>기울임 ±<input data-slant type="number" min="0" max="0.6" step="0.05" value="0.2" style="width:56px"></label>
          <label>크기 ±<input data-size type="number" min="0" max="0.5" step="0.05" value="0.15" style="width:56px"></label>
          <label><input data-weight type="checkbox" checked> 굵기 섞기</label></div>
        <div><button class="btn" data-preview>미리 보기</button> <button class="btn" data-go>생성해서 학습</button> <span data-st class="muted"></span></div>
        <div data-grid style="display:flex;flex-wrap:wrap;gap:3px"></div></div>`;
      const g = sel => gw.body.querySelector(sel);
      g('[data-fonts]').innerHTML = GEN_FONTS.map((f, i) => { const ok = fontOk(f); return `<label style="${ok ? '' : 'opacity:.45'}" title="${ok ? '' : '이 브라우저에 없음'}"><input type="checkbox" value="${esc(f)}" ${ok && i < 3 ? 'checked' : ''} ${ok ? '' : 'disabled'}> <span style="font-family:${esc(fontCss(f))}">${esc(f)}</span></label>`; }).join('');
      const opts = () => ({ rotate: +g('[data-rot]').value || 0, slant: +g('[data-slant]').value || 0, size: +g('[data-size]').value || 0, shift: 4, weight: g('[data-weight]').checked });
      const plan = () => {
        const chars = [...new Set([...g('[data-text]').value.replace(/\s+/g, '')])];
        const fonts = [...g('[data-fonts]').querySelectorAll('input:checked')].map(i => i.value)
          .concat(g('[data-custom]').value.split(',').map(x => x.trim()).filter(Boolean).filter(f => { const ok = fontOk(f); if (!ok) W.toast(`글꼴 "${f}"이(가) 이 브라우저에 없어 건너뜁니다`); return ok; }));
        const n = Math.max(1, Math.min(20, Math.round(+g('[data-n]').value) || 1));
        if (!chars.length) { W.toast('텍스트를 입력하세요'); return null; }
        if (chars.length > 300) { W.toast('한 번에 300자까지입니다'); return null; }
        if (!fonts.length) { W.toast('글꼴을 하나 이상 고르세요'); return null; }
        return { chars, fonts, n };
      };
      g('[data-preview]').onclick = () => {
        const p = plan(); if (!p) return;
        const grid = g('[data-grid]'); grid.innerHTML = ''; let k = 0;
        outer: for (const ch of p.chars) for (const f of p.fonts) for (let i = 0; i < p.n; i++) {
          if (k++ >= 120) break outer;
          const r = renderSample(ch, f, opts()); r.canvas.style.cssText = 'width:44px;height:44px;border:1px solid #dde'; r.canvas.title = `${ch} · ${f}`; grid.append(r.canvas);
        }
        g('[data-st]').textContent = `${p.chars.length}자 × ${p.fonts.length}글꼴 × ${p.n}장 = ${p.chars.length * p.fonts.length * p.n}개 (미리 보기는 120개까지)`;
      };
      g('[data-go]').onclick = async () => {
        const p = plan(); if (!p) return;
        const total = p.chars.length * p.fonts.length * p.n, newChars = p.chars.filter(c => !model.classes[c]);
        let made = 0, empty = 0;
        g('[data-go]').disabled = true;
        for (const ch of p.chars) {
          for (const f of p.fonts) for (let i = 0; i < p.n; i++) {
            const r = renderSample(ch, f, opts());
            if (!r.grid) { empty++; continue; }
            model.learn(r.grid, ch, 'gen'); made++;
          }
          g('[data-st]').textContent = `${made}/${total} 생성…`;
          await new Promise(res => setTimeout(res, 0)); // keep the page responsive
        }
        persist(); info(); g('[data-go]').disabled = false;
        g('[data-st]').innerHTML = `<b>${made}개 샘플을 만들어 학습했습니다</b>${empty ? ` (그려지지 않은 것 ${empty})` : ''}${newChars.length ? ` · 새로 등록한 글자 ${newChars.length}개: ${esc(newChars.join(''))}` : ''}. "반복 학습"에서 "글꼴·생성 샘플 포함"으로 다시 학습할 수 있습니다.`;
      };
    }
    W.OCRModel = OCRModel;
    return win;
  };
})(window);
