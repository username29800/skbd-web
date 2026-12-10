/* wspc-web embeddable apps: the sboard pad, a web browser and the workspace chat.
 * Each opens as a window or draws into an editor / explorer pane (opts.embed), like the tools in tools.js. */
(function (root) {
  'use strict';
  const W = root.WSPC, { $, esc } = WM;
  function mount(opts, title, icon, w, h) {
    if (opts && opts.embed) { opts.embed.innerHTML = ''; return { body: opts.embed, embedded: true }; }
    return WM.open({ title, icon, width: w, height: h });
  }
  /** calls fn once the window closes or the pane's element leaves the page */
  function onGone(win, fn) {
    if (!win.embedded) { const prev = win.onClose; win.onClose = () => { if (prev && prev() === false) return false; fn(); }; return; }
    const iv = setInterval(() => { if (!document.body.contains(win.body)) { clearInterval(iv); fn(); } }, 1500);
  }
  const padBase = () => (W.INST ? '/' + W.INST : '') + '/';
  const frame = (sandbox) => { const f = $('iframe'); if (sandbox != null) f.setAttribute('sandbox', sandbox); f.style.cssText = 'flex:1;width:100%;min-height:0;border:0;background:#fff'; return f; };
  const column = body => { body.style.display = 'flex'; body.style.flexDirection = 'column'; body.style.overflow = 'hidden'; };

  /* ================= sboard pad (the handwriting pad of this instance, in a frame) ================= */
  W.apps.pad = function (opts) {
    opts = opts || {};
    const win = mount(opts, 'sboard pad', '🖊', 900, 640); column(win.body);
    const bar = $('div', 'toolbar'), sel = $('select'), f = frame(null);
    const go = id => { f.src = padBase() + (id ? '?canvas=' + encodeURIComponent(id) : ''); };
    const B = (t, fn, title) => { const b = $('button', 'btn', t); b.onclick = fn; if (title) b.title = title; bar.append(b); return b; };
    bar.append($('span', 'muted', 'canvas'), sel);
    B('⟳', () => go(sel.value), 'reload the pad');
    B('↗ 새 탭', () => window.open(f.src, '_blank'), 'open this pad in a browser tab');
    sel.onchange = () => go(sel.value);
    win.body.append(bar, f);
    (async () => {
      try {
        const list = await W.api('GET', '/api/canvases');
        sel.innerHTML = '<option value="">(pad 기본)</option>' + list.map(c => `<option value="${esc(c.id)}">${esc(c.id)}${c.width ? ` · ${c.width}×${c.height}` : ''}</option>`).join('');
        if (opts.canvas && !list.some(c => c.id === opts.canvas)) sel.insertAdjacentHTML('beforeend', `<option value="${esc(opts.canvas)}">${esc(opts.canvas)}</option>`);
      } catch (e) { sel.innerHTML = '<option value="">(pad 기본)</option>'; }
      sel.value = opts.canvas || ''; go(sel.value);
    })();
    return win;
  };

  /* ================= web browser (a frame; bookmarks are the workspace's web link entries) ================= */
  W.apps.browser = function (opts) {
    opts = opts || {};
    const win = mount(opts, 'web browser', '🌐', 960, 640); column(win.body);
    const bar = $('div', 'toolbar'), url = $('input', 'mono'), host = $('div');
    url.placeholder = 'https://… (주소 또는 검색어)'; url.style.cssText = 'flex:1;min-width:160px;padding:4px';
    host.style.cssText = 'flex:1;display:flex;flex-direction:column;min-height:0;overflow:auto';
    const hist = [], fwd = [];
    let cur = null, f = null;
    const B = (t, fn, title) => { const b = $('button', 'btn', t); b.onclick = fn; if (title) b.title = title; return b; };
    const back = B('◀', () => { if (!hist.length) return; if (cur) fwd.push(cur); show(hist.pop(), true); }, 'back');
    const next = B('▶', () => { if (!fwd.length) return; if (cur) hist.push(cur); show(fwd.pop(), true); }, 'forward');
    const norm = s => {
      s = s.trim(); if (!s) return null;
      if (/^https?:\/\//i.test(s)) return s;
      if (s[0] === '/') return location.origin + s; // a page of this server (the pad, /about, /display …)
      if (/^[\w-]+(\.[\w-]+)+(:\d+)?(\/\S*)?$/.test(s)) return 'https://' + s;
      return 'https://duckduckgo.com/?q=' + encodeURIComponent(s);
    };
    function show(u, nav) {
      if (!nav && cur && u !== cur) { hist.push(cur); fwd.length = 0; }
      cur = u; url.value = u || '';
      back.disabled = !hist.length; next.disabled = !fwd.length;
      host.innerHTML = '';
      if (!u) return home();
      f = frame('allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads');
      f.referrerPolicy = 'no-referrer';
      f.src = u;
      f.onload = () => { try { const l = f.contentWindow.location.href; if (l && l !== 'about:blank' && l !== cur) { cur = l; url.value = l; } } catch (e) { /* another origin: its address is not readable */ } };
      const note = $('div', 'muted', '페이지가 비어 있으면 그 사이트가 frame 안에 표시되는 것을 막은 것입니다 — ↗ 새 탭으로 여세요.');
      note.style.cssText = 'font-size:11px;padding:2px 8px;border-top:1px solid rgba(128,128,128,.3)';
      host.append(f, note);
    }
    async function home() {
      const box = $('div', 'pad'); host.append(box);
      const links = (W.listing ? W.listing.entries : []).filter(e => e.type === 'link');
      box.innerHTML = `<h3 style="margin:4px 0">🌐 web browser</h3><p class="muted">주소를 입력하거나, 워크스페이스의 웹 링크 엔트리를 고르세요. <code>/about</code>처럼 /로 시작하면 이 서버의 페이지입니다.</p>`
        + (links.length ? '<h4 style="margin:8px 0 4px">워크스페이스 링크</h4>' : '<p class="muted">워크스페이스에 웹 링크 엔트리가 없습니다.</p>');
      for (const e of links) {
        const it = $('div', 'item', `🔗 ${esc(e.name)}`); it.style.cursor = 'pointer';
        it.onclick = async () => {
          try { const l = SBExchange.parseXML((await W.wsApi('GET', `/entries/${e.id}`)).body).children.find(c => c.name === 'link').attrs; const u = norm(l.url || ''); if (u) show(u); }
          catch (err) { W.toast(err.message, 5000); }
        };
        box.append(it);
      }
    }
    url.onkeydown = e => { if (e.key === 'Enter') { const u = norm(url.value); if (u) show(u); } };
    bar.append(back, next, B('⟳', () => { if (f && cur) f.src = cur; }, 'reload'), B('⌂', () => show(null), 'bookmarks'), url,
      B('→', () => { const u = norm(url.value); if (u) show(u); }, 'go'), B('↗ 새 탭', () => { if (cur) window.open(cur, '_blank', 'noopener'); }, 'open in a browser tab'));
    win.body.append(bar, host);
    show(opts.url ? norm(opts.url) : null);
    return win;
  };

  /* ================= workspace chat ================= */
  const KINDS = { txt: 'text', text: 'text', md: 'markdown', markdown: 'markdown', sbml: 'sbml', skbd: 'skbd', png: 'image', jpg: 'image', jpeg: 'image', webp: 'image', gif: 'image' };
  const kindOf = name => KINDS[((/\.([A-Za-z0-9]+)$/.exec(name) || [])[1] || '').toLowerCase()];
  const KIND_ICON = { text: '📄', markdown: '📝', sbml: '⟨⟩', skbd: '{}', image: '🖼' };
  const fileB64 = file => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = rej; r.readAsDataURL(file); });
  const b64of = buf => { const u = new Uint8Array(buf); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
  /** an sboard document (.skbd / .sbml text) drawn on a canvas element: a whole canvas, or a segment / snippet raster.
   *  Returns the decoded document plus a one-line description. Throws when the text is not an sboard document. */
  async function drawSboard(cv, text, maxW) {
    const d = SBExchange.decode(text), g = cv.getContext('2d');
    if (d.kind === 'canvas') {
      const c = d.canvas, s = Math.min(1, (maxW || 900) / c.base.size.w);
      cv.width = Math.max(1, Math.round(c.base.size.w * s)); cv.height = Math.max(1, Math.round(c.base.size.h * s));
      g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); g.scale(s, s);
      for (const id of c.base.order) {
        const sg = c.base.segs[id], b64 = d.sources[sg.src]; if (!b64) continue;
        g.drawImage(SBUI.canvasFromRaster(await SBUI.decodeBlob(SBCore.b64decode(b64))), sg.x, sg.y);
      }
      return { doc: d, info: `canvas ${c.id || ''} · ${c.base.size.w}×${c.base.size.h} · ${c.base.order.length} segments` };
    }
    const r = await SBUI.decodeBlob(SBCore.b64decode(d.raster)), s = Math.min(1, (maxW || 900) / r.w);
    cv.width = Math.max(1, Math.round(r.w * s)); cv.height = Math.max(1, Math.round(r.h * s));
    g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); g.scale(s, s);
    g.drawImage(SBUI.canvasFromRaster(r), 0, 0);
    return { doc: d, info: `${d.kind} · ${r.w}×${r.h}` + (d.snippet && d.snippet.comment ? ` · ${d.snippet.comment}` : '') };
  }
  W.drawSboard = drawSboard;
  /** opens an sboard document in the pad: a canvas is imported as a new canvas, a segment / snippet into the snippet store */
  async function openInPad(text, name) {
    const d = SBExchange.decode(text);
    if (d.kind === 'canvas') {
      const r = await W.api('POST', '/api/import', { data: text, target: 'canvas' });
      W.toast(`새 캔버스 ${r.id}로 가져왔습니다 (${r.segments} segments)`);
      return W.apps.pad({ canvas: r.id });
    }
    const r = await W.api('POST', '/api/import', { data: text, target: 'snippet', name: String(name || '').replace(/\.[^.]+$/, '') || undefined }); // the server makes the name safe and unique
    W.toast(`스니펫 "${r.name}"으로 가져왔습니다 — 패드의 스니펫 목록에서 붙여 넣으세요`, 5000);
    return W.apps.pad();
  }
  W.openSboardInPad = openInPad;
  /** the identifier shown with every message */
  W.chatId = m => `[${m.nick}-${m.inst}:${m.ctx}]`;

  W.apps.chat = function (opts) {
    opts = opts || {};
    const win = mount(opts, `chat · ${W.listing ? W.listing.name : ''}`, '💬', 560, 620); column(win.body);
    win.body.classList.add('chat');
    const ws = W.ws;
    let me = null, seq = 0, alive = true, pending = [];
    const blobs = new Map(); // file id -> Blob (files are fetched with the instance header, so <img src> cannot load them directly)

    async function enter() {
      const pref = await W.load('chat', {});
      win.body.innerHTML = `<form class="pad dialog" data-join>
        <h3 style="margin:4px 0">💬 ${esc(W.listing.name)} 채널</h3>
        <p class="muted">워크스페이스의 모든 멤버가 한 채널을 함께 씁니다. 들어올 때마다 새 컨텍스트 ID가 발급되고, 메시지에는 [닉네임-인스턴스:컨텍스트] 식별자가 붙습니다.</p>
        <label><span>닉네임</span><input name="nick" maxlength="24" required></label>
        <div style="display:flex;justify-content:flex-end"><button class="btn">입장</button></div></form>`;
      const fm = win.body.querySelector('form'); fm.nick.value = pref.nick || (W.INST || 'root');
      setTimeout(() => fm.nick.focus(), 0);
      fm.onsubmit = async e => {
        e.preventDefault();
        try {
          me = await W.wsApi('POST', '/chat/join', { nick: fm.nick.value.trim() });
          W.save('chat', Object.assign({}, pref, { nick: me.nick }));
          room(); poll();
        } catch (err) { W.toast(err.message, 5000); }
      };
    }

    let list, who, input, chips, fmt;
    function room() {
      win.body.innerHTML = '';
      const head = $('div', 'toolbar');
      who = $('span', 'muted'); who.style.flex = '1';
      const leave = $('button', 'btn', '나가기'); leave.onclick = () => { quit(); enter(); };
      head.append($('b', '', `#${esc(W.listing.name)}`), $('span', 'mono', esc(W.chatId(me))), who, leave);
      list = $('div', 'chat-log');
      const comp = $('div', 'chat-comp');
      chips = $('div', 'chat-chips');
      input = $('textarea'); input.rows = 2; input.placeholder = '메시지 (Enter 보내기, Shift+Enter 줄바꿈) — 파일을 끌어다 놓아도 됩니다';
      fmt = $('select'); fmt.innerHTML = '<option value="text">텍스트</option><option value="markdown">마크다운</option>'; fmt.title = 'message format';
      const file = $('input'); file.type = 'file'; file.multiple = true; file.accept = '.txt,.md,.markdown,.sbml,.skbd,.png,.jpg,.jpeg,.webp,.gif'; file.style.display = 'none';
      file.onchange = () => { addFiles([...file.files]); file.value = ''; };
      const att = $('button', 'btn', '📎'); att.title = 'embed files: text, markdown, sbml, skbd, image'; att.onclick = () => file.click();
      const ent = $('button', 'btn', '🗂'); ent.title = 'embed a workspace entry'; ent.onclick = e => pickEntry(e);
      const go = $('button', 'btn', '보내기'); go.onclick = sendMsg;
      input.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendMsg(); } };
      input.addEventListener('paste', e => { const fs = [...(e.clipboardData ? e.clipboardData.files : [])]; if (fs.length) { e.preventDefault(); addFiles(fs); } });
      win.body.addEventListener('dragover', e => e.preventDefault());
      win.body.addEventListener('drop', e => { if (e.dataTransfer && e.dataTransfer.files.length) { e.preventDefault(); addFiles([...e.dataTransfer.files]); } });
      const row = $('div', 'chat-row'), side = $('div', 'chat-side'), btns = $('div');
      btns.append(att, ent); side.append(fmt, btns); row.append(input, side, go);
      comp.append(chips, row, file);
      win.body.append(head, list, comp);
      if (!win.embedded) WM.setTitle(win, `chat · ${W.listing.name} · ${me.nick}`);
      input.focus();
    }
    function renderChips() {
      chips.innerHTML = '';
      pending.forEach((f, k) => { const c = $('span', 'chip', `${KIND_ICON[f.kind]} ${esc(f.name)} <b>✕</b>`); c.querySelector('b').onclick = () => { pending.splice(k, 1); renderChips(); }; chips.append(c); });
    }
    async function addFiles(files) {
      for (const fl of files) {
        const kind = kindOf(fl.name) || (/^image\/(png|jpeg|webp|gif)$/.test(fl.type) ? 'image' : null);
        if (!kind) { W.toast(`${fl.name}: 텍스트, 마크다운, sbml, skbd, 이미지 파일만 넣을 수 있습니다`, 4000); continue; }
        if (fl.size > 4 * 1024 * 1024) { W.toast(`${fl.name}: 4 MiB를 넘습니다`); continue; }
        const name = kindOf(fl.name) ? fl.name : `pasted.${fl.type.split('/')[1].replace('jpeg', 'jpg')}`;
        pending.push(kind === 'image' ? { name, kind, b64: await fileB64(fl) } : { name, kind, text: await fl.text() });
      }
      if (pending.length > 5) { pending = pending.slice(0, 5); W.toast('한 메시지에 파일은 5개까지입니다'); }
      renderChips();
    }
    function pickEntry(e) {
      const ents = (W.listing ? W.listing.entries : []).filter(x => kindOf('.' + x.ext));
      if (!ents.length) return W.toast('넣을 수 있는 엔트리(텍스트, 마크다운, sbml, skbd, 이미지)가 없습니다');
      WM.menu(e.clientX, e.clientY - 20 - Math.min(10, ents.length) * 28, ents.slice(0, 40).map(x => ({
        label: `${W.iconOf ? W.iconOf(x.type) : ''} ${x.name}.${x.ext}`,
        fn: async () => {
          try {
            const r = await W.wsApi('GET', `/entries/${x.id}/raw`, null, true), name = `${x.name}.${x.ext}`, kind = kindOf(name);
            pending.push(kind === 'image' ? { name, kind, b64: b64of(await r.arrayBuffer()) } : { name, kind, text: await r.text() });
            renderChips();
          } catch (err) { W.toast(err.message, 5000); }
        },
      })), '엔트리 넣기');
    }
    async function sendMsg() {
      const text = input.value;
      if (!text.trim() && !pending.length) return;
      try {
        await W.api('POST', `/wspc/api/ws/${ws}/chat/messages`, { ctx: me.ctx, text, format: fmt.value, files: pending });
        input.value = ''; pending = []; renderChips();
      } catch (err) { if (err.code === 'gone') return lost(); W.toast(err.message, 5000); }
    }

    const time = t => new Date(t).toTimeString().slice(0, 5);
    function add(m) {
      if (!list) return;
      const near = list.scrollHeight - list.scrollTop - list.clientHeight < 60;
      if (m.sys) { list.append($('div', 'chat-sys', `${time(m.t)} · <span class="mono">${esc(W.chatId(m))}</span> ${m.sys === 'join' ? '입장' : '퇴장'}`)); }
      else {
        const mine = me && m.ctx === me.ctx && m.inst === me.inst;
        const box = $('div', 'chat-msg' + (mine ? ' mine' : ''));
        box.append($('div', 'chat-id', `<span class="mono">${esc(W.chatId(m))}</span> <span class="muted">${time(m.t)}</span>`));
        if (m.text) box.append($('div', 'chat-body' + (m.format === 'markdown' ? ' md' : ''), m.format === 'markdown' ? W.markdown(m.text) : esc(m.text)));
        for (const f of m.files || []) box.append(fileView(f));
        list.append(box);
      }
      if (near || (me && m.ctx === me.ctx)) list.scrollTop = list.scrollHeight;
    }
    function fileView(f) {
      const box = $('div', 'chat-file');
      const head = $('div', '', `${KIND_ICON[f.kind] || '📄'} <b>${esc(f.name)}</b> <span class="muted">${f.size < 1024 ? f.size + ' B' : (f.size / 1024).toFixed(1) + ' KiB'}</span> `);
      const body = $('div', 'chat-fbody');
      const url = `/wspc/api/ws/${ws}/chat/files/${f.id}.${f.ext}`;
      const get = async () => { if (!blobs.has(f.id)) blobs.set(f.id, await (await W.api('GET', url, null, true)).blob()); return blobs.get(f.id); };
      const B = (t, fn, title) => { const b = $('button', 'btn small', t); b.title = title || ''; b.onclick = fn; head.append(b); };
      B('⇩', async () => { const a = $('a'); a.href = URL.createObjectURL(await get()); a.download = f.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }, 'download');
      if (f.kind !== 'image') B('✎', async () => W.apps.editor({ scratch: true, text: await (await get()).text(), ext: f.ext }), 'open in the text editor');
      box.append(head, body);
      const raw = t => { const pre = $('pre', 'mono'); pre.textContent = t.length > 200000 ? t.slice(0, 200000) + '\n… (⇩ 로 전체 파일)' : t; pre.title = '눌러서 펼치기 / 접기'; pre.onclick = () => pre.classList.toggle('open'); return pre; };
      (async () => {
        try {
          const b = await get();
          if (f.kind === 'image') { // preview
            const img = $('img'); img.src = URL.createObjectURL(b); img.alt = f.name; img.title = '눌러서 원본 크기로';
            img.onload = () => head.querySelector('.muted').textContent += ` · ${img.naturalWidth}×${img.naturalHeight}`;
            img.onclick = () => window.open(img.src, '_blank'); body.append(img); return;
          }
          const t = await b.text();
          if (f.kind === 'markdown') { body.innerHTML = `<div class="md">${W.markdown(t)}</div>`; return; } // rendered
          if (f.kind === 'text') { body.append(raw(t)); return; } // as it is
          // sbml / skbd: an sboard canvas (or segment / snippet) is drawn, and can be opened in the pad; other documents show as text
          const cv = $('canvas', 'chat-cv'), info = $('div', 'muted');
          let r;
          try { r = await drawSboard(cv, t, 640); } catch (e) { body.append(raw(t)); return; }
          info.textContent = r.info;
          cv.title = '패드에서 열기'; cv.onclick = () => openInPad(t, f.name).catch(e => W.toast(e.message, 5000));
          const open = $('button', 'btn small', r.doc.kind === 'canvas' ? '🖊 패드에서 열기' : '🖊 스니펫으로 가져와 패드 열기');
          open.title = r.doc.kind === 'canvas' ? 'import as a new canvas and open it in the sboard pad' : 'import into the snippet store and open the sboard pad';
          open.onclick = () => openInPad(t, f.name).catch(e => W.toast(e.message, 5000));
          const src = $('button', 'btn small', '⟨⟩ 원문'); let shown = null;
          src.onclick = () => { if (shown) { shown.remove(); shown = null; } else body.append(shown = raw(t)); };
          const row = $('div'); row.style.cssText = 'display:flex;gap:4px;align-items:center;flex-wrap:wrap;margin-top:3px';
          row.append(info, open, src);
          body.append(cv, row);
        } catch (e) { body.innerHTML = `<span class="err">${esc(e.message)}</span>`; }
      })();
      return box;
    }
    function lost() {
      if (!alive) return;
      me = null; seq = 0;
      win.body.innerHTML = '<div class="pad"><p>채팅 컨텍스트가 끝났습니다 (서버가 다시 시작되었거나 오래 비어 있었습니다).</p></div>';
      const b = $('button', 'btn', '다시 입장'); b.onclick = enter; win.body.firstChild.append(b);
    }
    async function poll() {
      const ctx = me && me.ctx;
      while (alive && me && me.ctx === ctx) {
        try {
          const r = await W.api('GET', `/wspc/api/ws/${ws}/chat?after=${seq}&wait=${seq ? 1 : 0}&ctx=${ctx}`);
          if (!me || me.ctx !== ctx) return;
          for (const m of r.messages) add(m);
          seq = r.seq;
          who.textContent = `${r.online.length}명 접속 · ` + r.online.map(o => o.nick).join(', ');
          who.title = r.online.map(W.chatId).join('\n');
        } catch (e) {
          if (e.code === 'gone') return lost();
          await new Promise(r => setTimeout(r, 2500));
        }
      }
    }
    function quit() {
      if (!me) return;
      const ctx = me.ctx; me = null; seq = 0;
      const headers = { 'Content-Type': 'application/json' }; if (W.INST) headers['X-SB-Instance'] = W.INST;
      fetch(`/wspc/api/ws/${ws}/chat/leave`, { method: 'POST', headers, body: JSON.stringify({ ctx }), keepalive: true }).catch(() => {});
    }
    const unload = () => quit();
    addEventListener('pagehide', unload);
    onGone(win, () => { alive = false; quit(); removeEventListener('pagehide', unload); });
    enter();
    return win;
  };
})(window);
