/* wspc-web embeddable apps: the sboard pad, a web browser and the workspace chat.
 * Each opens as a window or draws into an editor / explorer pane (opts.embed), like the tools in tools.js.
 * Also the original sboard pad app (W.apps.sboard): a window only, not embeddable. */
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
    const win = mount(opts, _t('sboard pad'), '🖊', 900, 640); column(win.body);
    const bar = $('div', 'toolbar ribbon'), sel = $('select'), f = frame(null);
    const go = id => { f.src = padBase() + (id ? '?canvas=' + encodeURIComponent(id) : ''); };
    const B = (t, fn, title) => { const b = $('button', 'btn', t); b.onclick = fn; if (title) b.title = title; bar.append(b); return b; };
    bar.append($('span', 'muted', 'canvas'), sel);
    // ribbon groups for the modern dashboard (wm.js rbBuild): data-rg = group, data-rl = the item's label in the menu
    Object.assign(B('⟳', () => go(sel.value), _t('reload the pad')).dataset, { rg: _t('패드'), rl: ('⟳ ' + _t('패드 다시 불러오기')) });
    Object.assign(B(('↗ ' + _t('새 탭')), () => window.open(f.src, '_blank'), _t('open this pad in a browser tab')).dataset, { rg: _t('패드'), rl: ('↗ ' + _t('새 탭에서 열기')) });
    sel.onchange = () => go(sel.value);
    win.body.append(bar, f);
    (async () => {
      try {
        const list = await W.api('GET', '/api/canvases');
        sel.innerHTML = `<option value="">(${_t('pad 기본')})</option>` + list.map(c => `<option value="${esc(c.id)}">${esc(c.id)}${c.width ? ` · ${c.width}×${c.height}` : ''}</option>`).join('');
        if (opts.canvas && !list.some(c => c.id === opts.canvas)) sel.insertAdjacentHTML('beforeend', `<option value="${esc(opts.canvas)}">${esc(opts.canvas)}</option>`);
      } catch (e) { sel.innerHTML = `<option value="">(${_t('pad 기본')})</option>`; }
      sel.value = opts.canvas || ''; go(sel.value);
    })();
    return win;
  };

  /* ================= original sboard pad (the pad page as it runs in a tab of its own, as an app window) =================
   * Unlike the pad above (W.apps.pad: wspc's canvas bar, a ribbon that folds the pad's menu panel, embeddable in panes),
   * this window holds the pad page and nothing else. It opts out of the ribbon (noRibbon, wm.js), so the pad never hears
   * the dock's ribbon state and keeps its menu panel, its own settings and its own canvas choice as in its own tab.
   * Same origin and instance as the rest of wspc-web (padBase), so the session cookie and X-SB-Instance work as there.
   * Its canvases are the instance's pad canvases, the same ones the embeddable pad and the pad's own tab use. */
  W.apps.sboard = function (opts) {
    opts = opts || {};
    const win = WM.open({ title: _t('sboard pad (original)'), icon: '✍', width: 960, height: 680, noRibbon: true }); column(win.body);
    const f = frame(null); f.title = _t('sboard pad (original)');
    f.src = padBase() + (opts.canvas ? '?canvas=' + encodeURIComponent(opts.canvas) : '');
    win.body.append(f);
    return win;
  };

  /* ================= web browser (a frame; bookmarks are the workspace's web link entries) ================= */
  W.apps.browser = function (opts) {
    opts = opts || {};
    const win = mount(opts, _t('web browser'), '🌐', 960, 640); column(win.body);
    const bar = $('div', 'toolbar ribbon'), url = $('input', 'mono'), host = $('div');
    url.placeholder = _t('https://… (주소 또는 검색어)'); url.style.cssText = 'flex:1;min-width:160px;padding:4px';
    host.style.cssText = 'flex:1;display:flex;flex-direction:column;min-height:0;overflow:auto';
    const hist = [], fwd = [];
    let cur = null, f = null;
    const B = (t, fn, title) => { const b = $('button', 'btn', t); b.onclick = fn; if (title) b.title = title; return b; };
    const back = B('◀', () => { if (!hist.length) return; if (cur) fwd.push(cur); show(hist.pop(), true); }, _t('back'));
    const next = B('▶', () => { if (!fwd.length) return; if (cur) hist.push(cur); show(fwd.pop(), true); }, _t('forward'));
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
      const note = $('div', 'muted', _t('페이지가 비어 있으면 그 사이트가 frame 안에 표시되는 것을 막은 것입니다 — ↗ 새 탭으로 여세요.'));
      note.style.cssText = 'font-size:11px;padding:2px 8px;border-top:1px solid rgba(128,128,128,.3)';
      host.append(f, note);
    }
    async function home() {
      const box = $('div', 'pad'); host.append(box);
      const links = (W.listing ? W.listing.entries : []).filter(e => e.type === 'link');
      box.innerHTML = `<h3 style="margin:4px 0">🌐 ${_t('web browser')}</h3><p class="muted">${_t('주소를 입력하거나, 워크스페이스의 웹 링크 엔트리를 고르세요.')} ${_t('{0}처럼 /로 시작하면 이 서버의 페이지입니다.', '<code>/about</code>')}</p>`
        + (links.length ? `<h4 style="margin:8px 0 4px">${_t('워크스페이스 링크')}</h4>` : `<p class="muted">${_t('워크스페이스에 웹 링크 엔트리가 없습니다.')}</p>`);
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
    const G = (b, rg, rl) => { Object.assign(b.dataset, { rg, rl }); return b; }; // ribbon groups (wm.js rbBuild); the address and → stay in the bar
    bar.append(G(back, _t('이동'), ('◀ ' + _t('뒤로'))), G(next, _t('이동'), ('▶ ' + _t('앞으로'))), G(B('⟳', () => { if (f && cur) f.src = cur; }, _t('reload')), _t('이동'), ('⟳ ' + _t('다시 불러오기'))),
      G(B('⌂', () => show(null), _t('bookmarks')), _t('이동'), ('⌂ ' + _t('북마크 (워크스페이스 링크)'))), url,
      B('→', () => { const u = norm(url.value); if (u) show(u); }, _t('go')), G(B(('↗ ' + _t('새 탭')), () => { if (cur) window.open(cur, '_blank', 'noopener'); }, _t('open in a browser tab')), _t('페이지'), ('↗ ' + _t('새 탭에서 열기'))));
    win.body.append(bar, host);
    show(opts.url ? norm(opts.url) : null);
    return win;
  };

  /* ================= workspace chat ================= */
  const KINDS = { txt: 'text', text: 'text', md: 'markdown', markdown: 'markdown', sbml: 'sbml', skbd: 'skbd', png: 'image', jpg: 'image', jpeg: 'image', webp: 'image' };
  const kindOf = name => KINDS[((/\.([A-Za-z0-9]+)$/.exec(name) || [])[1] || '').toLowerCase()];
  const KIND_ICON = { text: '📄', markdown: '📝', sbml: '⟨⟩', skbd: '{}', image: '🖼', cloud: '☁' };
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
      return { doc: d, info: _t('canvas {0} · {1}×{2} · {3} segments', c.id || '', c.base.size.w, c.base.size.h, c.base.order.length) };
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
      W.toast(_t('새 캔버스 {0}로 가져왔습니다 ({1} segments)', r.id, r.segments));
      return W.apps.pad({ canvas: r.id });
    }
    const r = await W.api('POST', '/api/import', { data: text, target: 'snippet', name: String(name || '').replace(/\.[^.]+$/, '') || undefined }); // the server makes the name safe and unique
    W.toast(_t('스니펫 "{0}"으로 가져왔습니다 — 패드의 스니펫 목록에서 붙여 넣으세요', r.name), 5000);
    return W.apps.pad();
  }
  W.openSboardInPad = openInPad;
  /** the identifier shown with every message */
  W.chatId = m => `[${m.nick}-${m.inst}:${m.ctx}]`;

  /**
   * A workspace entry as the chat shows it: { entry, name, kind (text | markdown | sbml | skbd | image | entry | cloud),
   * size, up?, denied? }. Text is shown, markdown rendered, an image previewed, an sboard document drawn (and offered to
   * the pad); other entries can be opened or downloaded. o: { get () -> Blob, open (), download () }.
   */
  W.entryPreview = function (f, o) {
    const box = $('div', 'chat-file');
    if (f.denied) { box.innerHTML = `🔒 <span class="muted">${_t('{0} 이 엔트리를 볼 권한이 없습니다', esc(KIND_ICON[f.kind] || ''))}</span>`; return box; }
    const head = $('div', '', `${KIND_ICON[f.kind] || '🗂'} <b>${esc(f.name)}</b> <span class="muted">${f.size < 1024 ? f.size + ' B' : (f.size / 1024).toFixed(1) + ' KiB'}${f.up ? '' : (' · ' + _t('참조'))}</span> `);
    const body = $('div', 'chat-fbody');
    const get = o.get;
    const B = (t, fn, title) => { const b = $('button', 'btn small', t); b.title = title || ''; b.onclick = fn; head.append(b); };
    if (f.kind === 'cloud') { B('⇩', () => o.download && o.download(), _t('download the cloud object')); box.append(head, body); return box; } // download only
    if (o.open) B('↗', () => o.open(), _t('open the entry'));
    B('⇩', async () => { const a = $('a'); a.href = URL.createObjectURL(await get()); a.download = f.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }, 'download');
    box.append(head, body);
    if (f.kind === 'entry') return box; // other entry types: open or download
    const raw = t => { const pre = $('pre', 'mono'); pre.textContent = t.length > 200000 ? t.slice(0, 200000) + ('\n… (' + _t('전체 파일은 ⇩') + ')') : t; pre.title = _t('눌러서 펼치기 / 접기'); pre.onclick = () => pre.classList.toggle('open'); return pre; };
    (async () => {
      try {
        const b = await get();
        if (f.kind === 'image') { // preview
          const img = $('img'); img.src = URL.createObjectURL(b); img.alt = f.name; img.title = _t('눌러서 원본 크기로');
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
        cv.title = _t('패드에서 열기'); cv.onclick = () => openInPad(t, f.name).catch(e => W.toast(e.message, 5000));
        const open = $('button', 'btn small', r.doc.kind === 'canvas' ? ('🖊 ' + _t('패드에서 열기')) : ('🖊 ' + _t('스니펫으로 가져와 패드 열기')));
        open.title = r.doc.kind === 'canvas' ? _t('import as a new canvas and open it in the sboard pad') : _t('import into the snippet store and open the sboard pad');
        open.onclick = () => openInPad(t, f.name).catch(e => W.toast(e.message, 5000));
        const src = $('button', 'btn small', ('⟨⟩ ' + _t('원문'))); let shown = null;
        src.onclick = () => { if (shown) { shown.remove(); shown = null; } else body.append(shown = raw(t)); };
        const row = $('div'); row.style.cssText = 'display:flex;gap:4px;align-items:center;flex-wrap:wrap;margin-top:3px';
        row.append(info, open, src);
        body.append(cv, row);
      } catch (e) { body.innerHTML = `<span class="err">${esc(e.message)}</span>`; }
    })();
    return box;
  };
  W.entryKind = name => kindOf(name);

  /**
   * Workspace chat: a lobby of channels (open one, enter one), then the channel room. A channel is a .sbml data entry and
   * every message is a commit of it (the server does both). Files dropped into a message become entries in the
   * channel's folder; workspace entries are embedded by reference, and a participant who may not read one sees it locked.
   */
  /* opts.mirror = { id, name, cred: { key } | { token } } — one channel entered by invitation instead of the workspace's
     channel list (ccws-web's mirrors: POST /ccws/api/mirrors/<id>/join with the mirror's key or a shard's token); text
     only, no votes or channel settings. opts.store: where the nickname is kept (default: the instance data). */
  W.apps.chat = function (opts) {
    opts = opts || {};
    const M = opts.mirror || null, S = opts.store || W;
    const win = mount(opts, M ? M.name : _t('chat · {0}', W.listing ? W.listing.name : ''), M ? '🪞' : '💬', 620, 640); column(win.body);
    win.body.classList.add('chat');
    const ws = W.ws, CH = M ? '/ccws/api/mirrors' : `/wspc/api/ws/${ws}/chat`;
    let me = null, chan = null, seq = 0, alive = true, pending = [], embeds = [];
    const blobs = new Map(); // entry id -> Blob (fetched with the instance header, so <img src> cannot load them directly)
    const PERM_LABEL = { inherit: _t('폴더를 따름'), session: _t('session (역할 범위)'), 'wspc-public': _t('공개'), 'wspc-alwlist': _t('화이트리스트'), 'wspc-blklist': _t('블랙리스트') };
    const isAdmin = () => !W.INST || W.can('sys/destructive');

    async function enter() {
      me = null; chan = null; seq = 0;
      const pref = await S.load('chat', {});
      if (M) return join({ id: M.id, name: M.name, password: false, by: null, perm: {} }, pref.nick || W.INST || 'root');
      win.body.innerHTML = `<div class="pad chat-lobby">
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><h3 style="margin:4px 0;flex:1">💬 ${_t('{0} 채널', esc(W.listing.name))}</h3>
          <label>${_t('닉네임')} <input data-nick maxlength="24" style="width:130px"></label><button class="btn" data-new>＋ ${_t('새 채널')}</button><button class="btn" data-re>⟳</button></div>
        <p class="muted" style="margin:4px 0 8px">${_t('채널은 누구나 엽니다. 들어갈 때마다 새 컨텍스트 ID가 발급되고, 메시지에는 [닉네임-인스턴스:컨텍스트] 식별자가 붙습니다. 메시지는 채널 엔트리(.sbml)에 커밋됩니다.')}</p>
        <table class="grid" style="width:100%" data-list><tr><td class="muted">${_t('불러오는 중')}…</td></tr></table></div>`;
      const q = s => win.body.querySelector(s), nick = q('[data-nick]');
      nick.value = pref.nick || (W.INST || 'root');
      q('[data-re]').onclick = enter;
      q('[data-new]').onclick = () => createChannel();
      let list;
      try { list = await W.api('GET', `${CH}/channels`); } catch (e) { q('[data-list]').innerHTML = `<tr><td class="err">${esc(e.message)}</td></tr>`; return; }
      q('[data-list]').innerHTML = list.length ? list.map(c => `<tr data-c="${c.id}" class="${c.hidden ? 'muted' : ''}">
          <td>${c.password ? '🔒' : '#'}</td><td><b>${esc(c.name)}</b>${c.hidden ? ` <span class="chip">${_t('숨김')}</span>` : ''}<br><span class="muted mono" style="font-size:11px">${esc(c.notation)}</span></td>
          <td class="muted">${esc(PERM_LABEL[c.perm.perm] || c.perm.perm)}${c.perm.perm === 'inherit' ? ' → ' + esc(c.perm.effective) : ''}<br>${_t('{0}명 · 메시지 {1}', c.online, c.messages)}</td>
          <td style="white-space:nowrap"><button class="btn small" data-join>${_t('입장')}</button>${c.hidden && isAdmin() ? ` <button class="btn small" data-unhide>${_t('다시 보이기')}</button>` : ''}${W.can('sys/destructive') || !W.INST ? ` <button class="btn small" data-del>${_t('삭제')}</button>` : ''}</td></tr>`).join('')
        : `<tr><td class="muted">${_t('아직 채널이 없습니다. ＋ 새 채널로 여세요.')}</td></tr>`;
      if (opts.channel) { const want = list.find(c => c.id === opts.channel); opts.channel = null; if (want) return join(want, nick.value.trim()); } // opened from the channel's entry
      q('[data-list]').onclick = async e => {
        const tr = e.target.closest('[data-c]'); if (!tr) return;
        const c = list.find(x => x.id === tr.dataset.c);
        try {
          if (e.target.closest('[data-del]')) { if (confirm(_t('채널 {0}을(를) 완전히 지울까요? 메시지 기록(채널 엔트리)이 사라지며 되돌릴 수 없습니다.', c.name))) { await W.api('DELETE', `${CH}/${c.id}`); enter(); } return; }
          if (e.target.closest('[data-unhide]')) { await W.api('POST', `${CH}/${c.id}/unhide`, {}); enter(); return; }
          if (e.target.closest('[data-join]') || e.target.closest('td')) join(c, nick.value.trim());
        } catch (err) { W.toast(err.message, 5000); }
      };
    }
    async function createChannel() {
      const folders = W.listing.folders.filter(f => f.inScope !== false || f.open);
      const v = await W.form(_t('새 채널'), [
        { name: 'name', label: _t('채널 이름'), value: '' },
        { name: 'folder', label: _t('연결할 폴더 (없으면 chat/ 폴더에 저장)'), type: 'select', options: [{ value: '', label: ('— ' + _t('연결 안 함 (chat/)')) }].concat(folders.filter(f => !f.chat).map(f => ({ value: f.id, label: W.folderPath(f.id) || '/' }))) },
        { name: 'password', label: _t('비밀번호 (선택)'), type: 'password' },
        { name: 'perm', label: _t('보호'), type: 'select', options: [{ value: '', label: _t('폴더를 따름 (chat/은 공개)') }, { value: 'wspc-public', label: _t('공개') }, { value: 'wspc-alwlist', label: _t('화이트리스트 (아래 인스턴스만)') }, { value: 'wspc-blklist', label: _t('블랙리스트 (아래 인스턴스 차단)') }] },
        { name: 'list', label: _t('인스턴스 코드 (쉼표로)'), value: '' },
      ], _t('열기'));
      if (!v) return;
      try {
        const body = { name: v.name.trim(), folder: v.folder || undefined, password: v.password || undefined };
        if (v.perm) { body.perm = v.perm; body.list = v.list; }
        await W.api('POST', `${CH}/channels`, body); await W.refresh(); enter();
      } catch (e) { W.toast(e.message, 5000); }
    }
    async function join(c, nick, password) {
      try {
        if (c.password && password == null && W.INST !== c.by && W.INST) { const p = await W.ask(('#' + _t('{0} 비밀번호', c.name)), _t('비밀번호')); if (p == null) return; password = p; }
        me = await W.api('POST', `${CH}/${c.id}/join`, M ? Object.assign({ nick }, M.cred) : { nick, password });
        chan = c;
        S.save('chat', Object.assign({}, M ? {} : W.data.chat, { nick: me.nick }));
        room(); poll();
      } catch (err) { W.toast(err.message, 5000); }
    }

    let list, who, input, chips, fmt, note;
    function room() {
      win.body.innerHTML = '';
      const head = $('div', 'toolbar ribbon');
      who = $('span', 'muted'); who.style.flex = '1';
      const back = $('button', 'btn', ('◀ ' + _t('채널'))); back.title = _t('나가서 채널 목록으로'); back.onclick = () => { quit(); enter(); };
      const hide = $('button', 'btn', ('🙈 ' + _t('숨기기 투표'))); hide.title = _t('지금 참가자의 과반수가 동의하면 채널이 숨겨집니다');
      hide.onclick = async () => { try { const r = await W.api('POST', `${CH}/${chan.id}/hide`, { ctx: me.ctx }); W.toast(r.hidden ? _t('채널이 숨겨졌습니다') : _t('숨기기 투표 {0}/{1} (필요 {2})', r.votes, r.participants, r.needed)); } catch (e) { W.toast(e.message, 5000); } };
      if (M) { back.textContent = ('✎ ' + _t('닉네임')); back.title = _t('change the nickname (enters again)'); back.onclick = async () => { const n = await W.ask(_t('닉네임'), _t('이 거울에서 쓸 닉네임'), me.nick); if (!n || !n.trim()) return; quit(); await S.save('chat', { nick: n.trim() }); join(chan, n.trim()); }; }
      back.dataset.rg = _t('채널'); hide.dataset.rg = _t('채널'); // ribbon groups (wm.js rbBuild); the channel's name and id stay in the bar
      head.append(back, $('b', '', `${M ? '🪞 ' : chan.password ? '🔒' : '#'}${esc(chan.name)}`), $('span', 'mono', esc(W.chatId(me))), who);
      if (!M) head.append(hide);
      if (!M && (!W.INST || W.INST === chan.by)) { const set = $('button', 'btn', '⚙'); set.title = _t('채널 보호: 화이트리스트 / 블랙리스트, 비밀번호 (채널을 연 인스턴스)'); set.onclick = settings; Object.assign(set.dataset, { rg: _t('채널'), rl: ('⚙ ' + _t('채널 보호 설정')) }); head.append(set); }
      note = $('div', 'chat-sys'); note.hidden = true;
      list = $('div', 'chat-log');
      const comp = $('div', 'chat-comp');
      chips = $('div', 'chat-chips');
      input = $('textarea'); input.rows = 2; input.placeholder = M ? _t('메시지 (Enter 보내기, Shift+Enter 줄바꿈)') : _t('메시지 (Enter 보내기, Shift+Enter 줄바꿈) — 파일을 끌어다 놓아도 됩니다');
      fmt = $('select'); fmt.innerHTML = `<option value="text">${_t('텍스트')}</option><option value="markdown">${_t('마크다운')}</option>`; fmt.title = _t('message format');
      const file = $('input'); file.type = 'file'; file.multiple = true; file.accept = '.txt,.md,.markdown,.sbml,.skbd,.png,.jpg,.jpeg,.webp'; file.style.display = 'none';
      file.onchange = () => { addFiles([...file.files]); file.value = ''; };
      const att = $('button', 'btn', '📎'); att.title = _t('upload files (text, markdown, sbml, skbd, image): they become entries in the channel folder'); att.onclick = () => file.click();
      const ent = $('button', 'btn', '🗂'); ent.title = _t('embed a workspace entry (by reference; readers need access to it)'); ent.onclick = e => pickEntry(e);
      const go = $('button', 'btn', _t('보내기')); go.onclick = sendMsg;
      input.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendMsg(); } };
      input.addEventListener('paste', e => { const fs = [...(e.clipboardData ? e.clipboardData.files : [])]; if (fs.length && !M) { e.preventDefault(); addFiles(fs); } });
      win.body.addEventListener('dragover', e => e.preventDefault());
      win.body.addEventListener('drop', e => { if (!M && e.dataTransfer && e.dataTransfer.files.length) { e.preventDefault(); addFiles([...e.dataTransfer.files]); } });
      const row = $('div', 'chat-row'), side = $('div', 'chat-side'), btns = $('div');
      if (!M) btns.append(att, ent); // a mirror channel carries text only
      side.append(fmt, btns); row.append(input, side, go);
      comp.append(chips, row, file);
      if (!me.writable) { input.disabled = true; input.placeholder = _t('이 채널에 쓸 권한이 없습니다 (읽기만)'); }
      win.body.append(head, note, list, comp);
      if (!win.embedded) WM.setTitle(win, M ? `${chan.name} · ${me.nick}` : _t('chat · #{0} · {1}', chan.name, me.nick));
      input.focus();
    }
    async function settings() {
      const v = await W.form(('#' + _t('{0} 보호', chan.name)), [
        { name: 'perm', label: _t('권한 모드 (채널 엔트리)'), type: 'select', value: chan.perm.perm, options: Object.keys(PERM_LABEL).map(k => ({ value: k, label: PERM_LABEL[k] })) },
        { name: 'caps', label: _t('여는 권한 (공개·화이트리스트)'), type: 'checks', value: chan.perm.caps && chan.perm.caps.length ? chan.perm.caps : ['sync/read', 'sync/write'], options: [{ value: 'sync/read', label: _t('읽기·입장') }, { value: 'sync/write', label: _t('메시지 보내기') }] },
        { name: 'list', label: _t('인스턴스 코드 (쉼표로)'), value: (chan.perm.list || []).join(', ') },
        { name: 'pw', label: _t('비밀번호'), type: 'select', options: [{ value: 'keep', label: chan.password ? _t('그대로 두기 (있음)') : _t('그대로 두기 (없음)') }, { value: 'set', label: _t('새로 정하기') }, { value: 'clear', label: _t('없애기') }] },
        { name: 'password', label: _t('새 비밀번호'), type: 'password' },
      ], _t('저장'));
      if (!v) return;
      try {
        const p = await W.api('POST', `${CH}/${chan.id}/perm`, { perm: v.perm, list: v.list, caps: v.caps });
        chan.perm = Object.assign({}, chan.perm, p, { perm: v.perm });
        if (v.pw === 'set' && v.password) { await W.api('POST', `${CH}/${chan.id}/password`, { password: v.password }); chan.password = true; }
        if (v.pw === 'clear') { await W.api('POST', `${CH}/${chan.id}/password`, { password: null }); chan.password = false; }
        W.toast(_t('채널 보호 설정을 저장했습니다'));
      } catch (e) { W.toast(e.message, 5000); }
    }
    function renderChips() {
      chips.innerHTML = '';
      pending.forEach((f, k) => { const c = $('span', 'chip', `${KIND_ICON[f.kind]} ${esc(f.name)} <b>✕</b>`); c.querySelector('b').onclick = () => { pending.splice(k, 1); renderChips(); }; chips.append(c); });
      embeds.forEach((x, k) => { const c = $('span', 'chip', `🗂 ${esc(x.name + '.' + x.ext)} <b>✕</b>`); c.querySelector('b').onclick = () => { embeds.splice(k, 1); renderChips(); }; chips.append(c); });
    }
    const tooMany = () => { if (pending.length + embeds.length > 5) { W.toast(_t('한 메시지에 파일은 5개까지입니다')); return true; } return false; };
    async function addFiles(files) {
      for (const fl of files) {
        const kind = kindOf(fl.name) || (/^image\/(png|jpeg|webp)$/.test(fl.type) ? 'image' : null);
        if (!kind) { W.toast(_t('{0}: 텍스트, 마크다운, sbml, skbd, 이미지 파일만 넣을 수 있습니다', fl.name), 4000); continue; }
        if (fl.size > 4 * 1024 * 1024) { W.toast(_t('{0}: 4 MiB를 넘습니다', fl.name)); continue; }
        const name = kindOf(fl.name) ? fl.name : `pasted.${fl.type.split('/')[1].replace('jpeg', 'jpg')}`;
        pending.push(kind === 'image' ? { name, kind, b64: await fileB64(fl) } : { name, kind, text: await fl.text() });
        if (tooMany()) { pending.pop(); break; }
      }
      renderChips();
    }
    function pickEntry(e) {
      // wspc-sliss first: the universal subsession explorer, embedded in the chat window, picks one or more entries
      if (W.sliss && W.sliss.on()) return W.sliss.explorer({ host: e, mode: 'open', multi: true, title: _t('엔트리 넣기 (참조)'), filter: x => x.chat !== 'channel', features: ['preview'] }).then(r => {
        for (const x of r || []) { if (embeds.some(y => y.id === x.id)) continue; embeds.push(x); if (tooMany()) { embeds.pop(); break; } }
        renderChips();
      });
      const ents = (W.listing ? W.listing.entries : []).filter(x => x.chat !== 'channel');
      if (!ents.length) return W.toast(_t('넣을 수 있는 엔트리가 없습니다'));
      WM.menu(e.clientX, e.clientY - 20 - Math.min(10, ents.length) * 28, ents.slice(0, 60).map(x => ({
        label: `${W.iconOf ? W.iconOf(x.type) : ''} ${W.folderPath(x.folder)} / ${x.name}.${x.ext}`,
        fn: () => { embeds.push(x); if (tooMany()) embeds.pop(); renderChips(); },
      })), _t('엔트리 넣기 (참조)'));
    }
    async function sendMsg() {
      const text = input.value;
      if (!text.trim() && !pending.length && !embeds.length) return;
      try {
        const made = pending.length > 0 || embeds.length > 0; // uploads and outside references add entries
        await W.api('POST', `${CH}/${chan.id}/messages`, { ctx: me.ctx, text, format: fmt.value, files: pending, entries: embeds.map(x => x.id) });
        input.value = ''; pending = []; embeds = []; renderChips();
        if (made) W.refresh();
      } catch (err) { if (err.code === 'gone') return lost(); W.toast(err.message, 5000); }
    }

    const time = t => new Date(t).toTimeString().slice(0, 5);
    const SYS = { join: _t('입장'), leave: _t('퇴장'), hidden: ('— ' + _t('투표로 채널이 숨겨졌습니다')) };
    function add(m) {
      if (!list) return;
      const near = list.scrollHeight - list.scrollTop - list.clientHeight < 60;
      if (m.sys) list.append($('div', 'chat-sys', `${time(m.t)} · <span class="mono">${esc(W.chatId(m))}</span> ${esc(SYS[m.sys] || m.sys)}`));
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
      return W.entryPreview(f, {
        get: async () => { if (!blobs.has(f.entry)) blobs.set(f.entry, await W.wsApi('GET', `/entries/${f.entry}/raw`, null, true).then(r => r.blob())); return blobs.get(f.entry); },
        open: () => W.openEntry(f.entry, {}), download: () => W.download(f.entry),
      });
    }
    function lost(msg) {
      if (!alive) return;
      me = null; seq = 0;
      win.body.innerHTML = `<div class="pad"><p>${esc(msg || _t('채팅 컨텍스트가 끝났습니다 (서버가 다시 시작되었거나 오래 비어 있었습니다).'))}</p></div>`;
      const b = $('button', 'btn', _t('채널 목록')); b.onclick = enter; win.body.firstChild.append(b);
    }
    async function poll() {
      const ctx = me && me.ctx;
      while (alive && me && me.ctx === ctx) {
        try {
          const r = await W.api('GET', `${CH}/${chan.id}?after=${seq}&wait=${seq ? 1 : 0}&ctx=${ctx}`);
          if (!me || me.ctx !== ctx) return;
          if (r.gone) return lost(_t('채널이 삭제되었습니다.'));
          for (const m of r.messages) add(m);
          seq = r.seq;
          if (r.info) chan = Object.assign(chan, r.info);
          who.textContent = (_t('{0}명 접속', r.online.length) + ' · ') + r.online.map(o => o.nick).join(', ') + (r.votes ? (' · ' + _t('숨기기 투표 {0}', r.votes)) : '');
          who.title = r.online.map(W.chatId).join('\n');
          note.hidden = !r.hidden; note.textContent = r.hidden ? _t('이 채널은 숨겨졌습니다 (루트·sys/destructive만 목록에서 봅니다).') : '';
        } catch (e) {
          if (e.code === 'gone') return lost(e.message);
          await new Promise(r => setTimeout(r, 2500));
        }
      }
    }
    function quit() {
      if (!me) return;
      const ctx = me.ctx, cid = chan && chan.id; me = null; seq = 0;
      const headers = { 'Content-Type': 'application/json' }; if (W.INST) headers['X-SB-Instance'] = W.INST;
      if (cid) fetch(`${CH}/${cid}/leave`, { method: 'POST', headers, body: JSON.stringify({ ctx }), keepalive: true }).catch(() => {});
    }
    const unload = () => quit();
    addEventListener('pagehide', unload);
    onGone(win, () => { alive = false; quit(); removeEventListener('pagehide', unload); });
    enter();
    return win;
  };
})(window);
