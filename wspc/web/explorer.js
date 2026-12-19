/* wspc-web workspace explorer: up to four panes side by side (each a folder, or an embedded utility), drag and drop
 * between panes, entry creation for every entry type, instance index management. */
(function (root) {
  'use strict';
  const W = root.WSPC, { $, esc } = WM;
  const TYPE_FORMS = {
    text: [{ name: 'ext', label: _t('확장자 (임의)'), value: 'txt' }, { name: 'body', label: _t('내용'), type: 'textarea' }],
    markdown: [{ name: 'body', label: _t('내용'), type: 'textarea', value: '# ' }],
    xml: [{ name: 'ext', label: _t('확장자'), type: 'select', options: ['xml', 'html', 'svg'].map(v => ({ value: v, label: v })) }, { name: 'body', label: _t('내용'), type: 'textarea', value: '<?xml version="1.0" encoding="UTF-8"?>\n<root/>' }],
    canvas: [{ name: 'width', label: _t('너비'), value: '1600' }, { name: 'height', label: _t('높이'), value: '1000' }, { name: 'fromCanvas', label: _t('기존 패드 캔버스에서 (id, 선택)'), value: '' }],
    data: [{ name: 'file', label: ('.' + _t('skbd / .sbml 파일')), type: 'file', accept: '.skbd,.sbml' }],
    pdf: [{ name: 'file', label: _t('PDF 파일'), type: 'file', accept: 'application/pdf' }],
    image: [{ name: 'file', label: _t('이미지 (png / jpg / webp)'), type: 'file', accept: 'image/png,image/jpeg,image/webp' }],
    entryref: [{ name: 'entry', label: _t('대상 엔트리'), type: 'entry', required: true }, { name: 'title', label: _t('표시 이름'), value: '' }],
    folderref: [{ name: 'target', label: _t('대상 폴더'), type: 'folder' }, { name: 'title', label: _t('표시 이름'), value: '' }],
    link: [{ name: 'url', label: 'URL', value: 'https://' }, { name: 'title', label: _t('표시 이름'), value: '' }],
    comment: [{ name: 'text', label: _t('코멘트 (한 줄)'), value: '' }],
    cloudobj: [{ name: 'file', label: _t('파일 (어떤 형식이든; 워크스페이스 안에서는 열 수 없고 내려받기만 됨)'), type: 'file' }],
  };
  /*
   * Opening an entry: the app is chosen from the entry type (double click, Enter, or the open button).
   *   text · markdown · XML/HTML · sboard data -> text editor      canvas -> canvas viewer (edit in the pad from there)
   *   PDF -> PDF viewer      image -> image viewer      comment -> comment editor
   *   web link -> the page in a new browser tab      entry reference -> the target, opened by its own type
   *   folder reference -> the folder, in the explorer pane it was opened from
   * "open with" offers the other apps an entry can use (e.g. editing a link or a reference instead of following it).
   */
  const ASSOC = {
    text: 'editor', markdown: 'editor', xml: 'editor', data: 'editor', canvas: 'canvas', pdf: 'pdf', image: 'image', comment: 'comment',
    link: 'browser', entryref: 'follow', folderref: 'folder', cloudobj: 'download',
  };
  const MORE = { link: ['webview'], canvas: ['pad'], text: ['witmed'], markdown: ['witmed'], xml: ['witmed'], data: ['witmed'] }; // further apps offered by "open with"
  const APP_LABEL = { editor: ('✎ ' + _t('text editor')), canvas: ('🖌 ' + _t('canvas viewer')), pdf: ('📕 ' + _t('PDF viewer')), image: ('🖼 ' + _t('image viewer')), comment: ('💬 ' + _t('comment editor')), witmed: ('⌨ ' + _t('witmed (windowed text editor)')),
    browser: ('🌐 ' + _t('web browser (new tab)')), webview: ('🌐 ' + _t('wspc web browser')), pad: ('🖊 ' + _t('sboard pad (this canvas)')), follow: ('↪ ' + _t('open the target')), folder: ('📁 ' + _t('open the folder')), props: ('✎ ' + _t('edit the entry')), history: ('🕘 ' + _t('history')), raw: ('⇩ ' + _t('raw file (new tab)')), download: ('⇩ ' + _t('download (cloud object)')), chat: ('💬 ' + _t('workspace chat (enter the channel)')) };
  const appsFor = (type, chat) => type === 'cloudobj' ? ['download'] : (chat ? ['chat', 'editor'] : [ASSOC[type]]).concat(MORE[type] || [], ['link', 'entryref', 'folderref'].includes(type) ? ['props'] : [], ['history', 'raw']);
  /** open an entry with the app for its type (or `via`); opts.showFolder(folderId) shows a folder in the caller's pane */
  W.openEntry = async function (eid, opts, via, depth) {
    opts = opts || {}; depth = depth || 0;
    const e = W.entry(eid); if (!e) return W.toast(_t('엔트리를 찾을 수 없거나 범위 밖입니다'));
    if (window.IIIX) window.IIIX.signal('wspc:open'); // a tutorial step may wait for it
    const app = via || (e.chat === 'channel' ? 'chat' : ASSOC[e.type]) || 'editor';
    const ref = async () => SBExchange.parseXML((await W.wsApi('GET', `/entries/${e.id}`)).body).children.find(c => c.name === 'ref' || c.name === 'link').attrs;
    try {
      if (app === 'chat') return W.apps.chat({ channel: e.id });
      if (app === 'download') return W.download(e.id);
      if (app === 'history') return W.apps.history(e.id, () => {});
      if (app === 'raw') return window.open(W.rawUrl(e.id), '_blank', 'noopener');
      if (app === 'browser') {
        const l = await ref();
        if (!/^https?:\/\//i.test(l.url || '')) return W.toast(_t('열 수 없는 주소입니다'));
        window.open(l.url, '_blank', 'noopener'); return W.toast(`↗ ${l.url}`);
      }
      if (app === 'witmed') return W.apps.witmed({ eid: e.id });
      if (app === 'webview') { const l = await ref(); return W.apps.browser({ url: l.url }); }
      if (app === 'pad') { const r = await W.wsApi('POST', `/entries/${e.id}/pad`, { fresh: false }); W.toast(_t('pad canvas {0}: 편집하고 커밋한 뒤, 캔버스 뷰어에서 "패드 상태를 커밋"', r.canvas)); return W.apps.pad({ canvas: r.canvas }); }
      if (app === 'follow') {
        if (depth > 8) return W.toast(_t('참조가 너무 깊게 이어집니다 (순환 참조?)'));
        const r = await ref();
        if ((r.workspace || W.ws) !== W.ws) await W.useWorkspace(r.workspace);
        if (!W.entry(r.entry)) return W.toast(_t('대상 엔트리를 찾을 수 없거나 범위 밖입니다'));
        return W.openEntry(r.entry, opts, null, depth + 1);
      }
      if (app === 'folder') {
        const r = await ref();
        if ((r.workspace || W.ws) !== W.ws) await W.useWorkspace(r.workspace);
        if (!W.folder(r.folder)) return W.toast(_t('대상 폴더를 찾을 수 없습니다'));
        return opts.showFolder ? opts.showFolder(r.folder) : W.apps.explorer({ folder: r.folder });
      }
      if (opts.openDoc) return opts.openDoc(e.id); // an explorer embedded in the editor opens documents in its panes
      return W.apps.editor({ eid: e.id }); // editor, viewers and the entry editor ("props") share the entry window
    } catch (err) { W.toast(err.message, 5000); }
  };
  W.openWith = (eid, x, y, opts) => { const e = W.entry(eid); if (e) WM.menu(x, y, appsFor(e.type, e.chat === 'channel').map((a, k) => ({ label: APP_LABEL[a] + (k === 0 ? ('   (' + _t('기본') + ')') : ''), fn: () => W.openEntry(eid, opts, a) })), _t('열기 방식')); };
  /* ---------- fork (copy + paste) and move (cut + paste) ----------
   * One item at a time, shared by every explorer window and pane: W.exClip = { op: 'copy' | 'cut', ws, kind: 'e' | 'f', id, name }.
   * Paste into a folder forks a copied item (POST …/fork; across workspaces too) or moves a cut one (the rename / move
   * routes; same workspace only). Dragging a row moves it; holding Ctrl (⌥ on a Mac) while dropping forks it. */
  const SELF_ERR = _t('폴더를 자기 자신이나 그 아래로 옮기거나 복사할 수 없습니다');
  /** what pasting clip into folder `to` of workspace ws does: { op: 'fork' | 'move', kind, id, from?, folder } or { error } */
  W.exPastePlan = function (clip, to, ws, folders, entries) {
    if (!clip) return { error: _t('복사하거나 잘라 낸 항목이 없습니다') };
    const kind = clip.kind === 'f' ? 'folder' : 'entry', same = clip.ws === ws;
    const under = () => { for (let p = to, n = 0; p && n < 1000; n++) { if (p === clip.id) return true; const f = folders.find(x => x.id === p); p = f ? f.parent : null; } return false; };
    if (clip.op === 'copy') {
      if (kind === 'folder' && same && under()) return { error: SELF_ERR };
      return { op: 'fork', kind, id: clip.id, from: clip.ws, folder: to };
    }
    if (!same) return { error: _t('다른 워크스페이스로는 옮길 수 없습니다. 복사(포크)해 붙여 넣으세요') };
    if (kind === 'folder') {
      if (clip.id === 'root') return { error: _t('루트 폴더는 옮길 수 없습니다') };
      if (under()) return { error: SELF_ERR };
      const f = folders.find(x => x.id === clip.id);
      if (f && f.parent === to) return { error: _t('이미 이 폴더에 있습니다'), same: true };
    } else {
      const e = entries.find(x => x.id === clip.id);
      if (e && e.folder === to) return { error: _t('이미 이 폴더에 있습니다'), same: true };
    }
    return { op: 'move', kind, id: clip.id, folder: to };
  };
  W.exClip = null;
  const clipWatch = new Set(); // explorer renders that show the cut item dimmed
  W.exSetClip = clip => { W.exClip = clip; for (const fn of [...clipWatch]) fn(); };
  /** paste: fork or move; resolves to the new / moved item ({ kind: 'e' | 'f', id }) or null */
  W.exPaste = async function (clip, to) {
    const plan = W.exPastePlan(clip, to, W.ws, W.listing.folders, W.listing.entries);
    if (plan.error) { W.toast(plan.error, 4000); return null; }
    try {
      if (plan.op === 'fork') {
        const r = await W.wsApi('POST', '/fork', { kind: plan.kind, id: plan.id, from: plan.from, folder: plan.folder });
        await W.refresh();
        W.toast(plan.kind === 'entry' ? _t('포크했습니다: {0}.{1}', r.name, r.ext) : _t('폴더를 포크했습니다: {0} (폴더 {1}개, 엔트리 {2}개{3})', r.name, r.folders, r.entries, r.skipped ? ('; ' + _t('읽을 수 없거나 앱 전용인 엔트리 {0}개는 뺐습니다', r.skipped)) : ''), 5000);
        return { kind: plan.kind === 'entry' ? 'e' : 'f', id: r.id };
      }
      await W.wsApi('POST', plan.kind === 'entry' ? `/entries/${plan.id}` : `/folders/${plan.id}`, plan.kind === 'entry' ? { folder: plan.folder } : { parent: plan.folder });
      if (W.exClip && W.exClip.op === 'cut' && W.exClip.id === plan.id) W.exSetClip(null); // a cut item pastes once
      await W.refresh();
      W.toast(_t('옮겼습니다: {0}', clip.name || ''));
      return { kind: clip.kind, id: plan.id };
    } catch (e) { W.toast(e.message, 5000); return null; }
  };
  const UTILS = { calc: ('∑ ' + _t('calculator')), convert: ('⇄ ' + _t('data conversion')), clipboard: ('📋 ' + _t('clipboards')), templates: ('⟨⟩ ' + _t('markup templates')), snippets: ('✂ ' + _t('snippets')), cloud: ('☁ ' + _t('word cloud')), pad: ('🖊 ' + _t('sboard pad')), browser: ('🌐 ' + _t('web browser')), chat: ('💬 ' + _t('workspace chat')) };

  const PERM_ICON = { 'wspc-public': '🌐', 'wspc-alwlist': '✅', 'wspc-blklist': '⛔' };
  const PERM_TEXT = { 'wspc-public': ('🌐 ' + _t('공개')), 'wspc-alwlist': ('✅ ' + _t('화이트리스트')), 'wspc-blklist': ('⛔ ' + _t('블랙리스트')), session: 'session' };
  const PERM_OPTS = [['inherit', _t('상위 폴더를 따름')], ['session', _t('session — skbd-session 역할 범위')], ['wspc-public', _t('wspc-public — 모든 인스턴스에게 고른 권한 개방')], ['wspc-alwlist', _t('wspc-alwlist — 지정한 인스턴스에게만 고른 권한 개방')], ['wspc-blklist', _t('wspc-blklist — 지정한 인스턴스는 모든 권한 차단')]];
  const GRANT_OPTS = [['sync/read', _t('읽기 (sync/read)')], ['sync/write', _t('커밋 (sync/write)')], ['sys/canvas', _t('만들기·이름 바꾸기·옮기기 (sys/canvas; 폴더 안에 만들기 포함)')], ['sys/destructive', _t('삭제 (sys/destructive)')]];
  const CAN_TEXT = { 'sync/read': _t('읽기'), 'sync/write': _t('커밋'), 'sys/canvas': _t('이름·이동'), 'sys/destructive': _t('삭제') };
  W.canText = can => (can || []).map(c => CAN_TEXT[c]).join('·');
  /** permission mode of an entry (kind 'e') or a folder ('f'); creator, workspace owner, root or sys/destructive */
  W.permDialog = async function (kind, id) {
    const x = kind === 'e' ? W.entry(id) : W.folder(id);
    if (!x) return;
    let cur = { perm: x.perm || 'inherit', effective: x.effective, list: [], caps: [] };
    if (kind === 'e') try { cur = await W.wsApi('GET', `/entries/${id}/perm`); } catch (e) { W.toast(e.message, 5000); return; }
    else { cur.list = String(x.plist || '').split(',').filter(Boolean); cur.caps = x.pcaps === 'none' ? [] : x.pcaps ? x.pcaps.split(',') : ['sync/read', 'sync/write']; }
    const name = id === 'root' ? W.listing.notation : x.notation;
    const v = await W.form((_t('권한 모드') + ' · ') + (kind === 'e' ? `${x.name}.${x.ext}` : x.name), [
      { type: 'note', label: _t('표기: {0}', name) },
      { type: 'note', label: _t('지금 적용: {0}{1}. 공개·화이트리스트는 고른 권한을 역할 범위에 더해 엽니다. 블랙리스트에 든 인스턴스는 모든 권한을 잃고, 나머지는 상위 모드를 따릅니다. 워크스페이스 소유자는 어디서나 모든 권한을 가집니다.', cur.effective, cur.perm === 'inherit' && cur.from ? (' (' + _t('상위 폴더에서') + ')') : '') },
      { name: 'perm', label: _t('모드'), type: 'select', value: cur.perm, options: PERM_OPTS.filter(o => !(id === 'root' && o[0] !== 'session' && o[0] !== 'inherit')).map(([v2, l]) => ({ value: v2, label: l })) },
      { name: 'caps', label: _t('여는 권한 (공개·화이트리스트)'), type: 'checks', value: cur.caps && cur.caps.length ? cur.caps : ['sync/read', 'sync/write'], options: GRANT_OPTS.map(([v2, l]) => ({ value: v2, label: l })) },
      { name: 'list', label: _t('인스턴스 코드 (쉼표로; 화이트리스트·블랙리스트)'), value: (cur.list || []).join(', ') },
    ], _t('저장'), 560);
    if (!v) return;
    try { await W.wsApi('POST', kind === 'e' ? `/entries/${id}/perm` : `/folders/${id}/perm`, { perm: v.perm, list: v.list, caps: v.caps }); await W.refresh(); W.toast(_t('권한 모드를 저장했습니다')); }
    catch (e) { W.toast(e.message, 5000); }
  };
/** Make a new entry of a type in a folder (asks its fields with W.form) -> its meta | null.
 *  opts.noOpen: don't open text, markdown and XML entries in the editor afterwards. Used by the explorer and wspc-sliss. */
W.createEntry = async function (type, folder, opts) {
  opts = opts || {};
    const fields = TYPE_FORMS[type].map(f => Object.assign({}, f, { options: typeof f.options === 'function' ? f.options() : f.options }));
    const v = await W.form(_t('새 {0}', W.info.types.find(t => t.type === type).label), [{ name: 'name', label: _t('이름'), value: type === 'comment' ? 'comment' : '' }].concat(fields), _t('만들기'));
    if (!v) return null;
    if (type === 'cloudobj') { if (!v.file) return W.toast(_t('파일을 고르세요')); const m = await W.uploadFile(v.file, folder, 'cloud', v.name); await W.refresh(); return m || null; }
    const body = Object.assign({ folder, type }, v);
    try {
      if (v.file) { body.ext = v.file.name.split('.').pop().toLowerCase(); if (type === 'data') body.body = await v.file.text(); else body.b64 = await W.fileB64(v.file); delete body.file; }
      if (type === 'entryref' || type === 'folderref') body.workspace = W.ws;
      if (type === 'canvas' && !v.fromCanvas) delete body.fromCanvas;
      const m = await W.wsApi('POST', '/entries', body); await W.refresh();
      if (!opts.noOpen && ['text', 'markdown', 'xml'].includes(type)) W.apps.editor({ eid: m.id });
      return m;
    } catch (e) { W.toast(e.message, 5000); return null; }
  }
  /** Upload one file the way the entry formats allow (the server classifies it first; see wspc/server.js uploadPlan):
   *  a supported format becomes a regular entry of any size; an unsupported one a cloud object; a supported file of the
   *  cloud size asks which; one over the cloud maximum needs sys/destructive and becomes a regular entry.
   *  want = 'cloud' when the cloudObj form was picked by hand. Progress shows in a toast-like line. */
  W.uploadFile = async function (f, folder, want, name) {
    let c;
    try { c = await W.classify(f, folder); } catch (e) { return W.toast(`${f.name}: ${e.message}`, 6000); }
    const range = `${W.fmtBytes(c.cloudMin)} – ${W.fmtBytes(c.cloudMax)}`;
    let as = c.decision === 'cloud' ? 'cloud' : 'entry';
    if (c.decision === 'refuse') return W.toast(`${f.name}: ${c.type ? _t('cloudObj 최대 크기({0})를 넘는 파일은 sys/destructive 권한이 있어야 일반 엔트리로 올릴 수 있습니다', W.fmtBytes(c.cloudMax)) : _t('맞는 엔트리 형식이 없어 cloudObj로만 올릴 수 있는데, cloudObj 최대 크기({0})를 넘습니다', W.fmtBytes(c.cloudMax))}`, 7000);
    if (want === 'cloud') {
      if (c.decision === 'entry') return W.toast(_t('{0}: {1} 파일은 cloudObj 최소 크기({2})보다 작으면 일반 엔트리로만 올립니다', f.name, c.label, W.fmtBytes(c.cloudMin)), 7000);
      if (c.decision === 'destructive') return W.toast(_t('{0}: cloudObj 최대 크기({1})를 넘습니다', f.name, W.fmtBytes(c.cloudMax)), 7000);
      as = 'cloud';
    } else if (c.decision === 'choose') {
      const v = await W.form(_t('{0} 올리기', f.name), [
        { type: 'note', label: _t('{0} · {1}. cloudObj 크기 구간({2})이라 형식을 고를 수 있습니다.', W.fmtBytes(f.size), c.label, range) },
        { name: 'as', label: _t('올릴 형식'), type: 'select', options: [{ value: 'entry', label: _t('일반 엔트리 ({0}: 워크스페이스에서 열고 편집·버전 관리)', c.label) }, { value: 'cloud', label: _t('cloudObj (내려받기 전용, 그대로 보관)') }] }], _t('올리기'), 480);
      if (!v) return;
      as = v.as;
    } else if (c.decision === 'destructive') {
      if (!confirm(_t('{0} ({1})은 cloudObj 최대 크기({2})를 넘습니다.\nsys/destructive 권한으로 일반 엔트리({3})로 올릴까요?', f.name, W.fmtBytes(f.size), W.fmtBytes(c.cloudMax), c.label))) return;
    }
    const tip = $('div'); Object.assign(tip.style, { position: 'fixed', left: '50%', bottom: '18px', transform: 'translateX(-50%)', background: 'rgba(20,24,32,.9)', color: '#fff', padding: '7px 14px', borderRadius: '6px', zIndex: 70000 });
    const label = as === 'cloud' ? `☁ ${f.name} (${W.fmtBytes(f.size)}${c.decision === 'cloud' ? (', ' + _t('엔트리 형식이 없는 파일')) : ''}) → cloudObj` : `⤒ ${f.name} (${W.fmtBytes(f.size)}) → ${c.label}`;
    tip.textContent = label; document.body.append(tip);
    try {
      const m = await W.rawUpload(f, folder, as, p => { tip.textContent = `${label} ${Math.round(p * 100)}%`; }, name ? { name } : null);
      if (m.type === 'cloudobj') W.toast(_t('{0}: cloudObj로 저장했습니다 (내려받기 전용)', f.name));
      return m;
    } catch (e) { W.toast(`${f.name}: ${e.message}`, 6000); } finally { tip.remove(); }
  }
  W.apps.explorer = function (opts) {
    opts = opts || {};
    // opts.embed: draw into that element (an editor pane) instead of a window; opts.onOpen(eid): open documents there
    const win = opts.embed ? { body: opts.embed, el: opts.embed, embedded: true } : WM.open({ title: _t('explorer · {0}', W.listing.name), icon: '🗂', width: 900, height: 520 });
    if (opts.embed) opts.embed.innerHTML = '';
    const box = $('div', 'vfill'); win.body.append(box);
    const tb = $('div', 'toolbar ribbon'), panesEl = $('div', 'grow panes'); box.append(tb, panesEl);
    const panes = [{ folder: opts.folder || 'root', sel: null, util: null }];
    let act = 0;
    // rg / rl: the button's group and label in the modern dashboard's ribbon menus (wm.js rbBuild)
    const B = (label, fn, title, rg, rl) => { const b = $('button', '', esc(label)); if (title) b.title = title; b.onclick = fn; if (rg) b.dataset.rg = rg; if (rl) b.dataset.rl = rl; tb.append(b); return b; };
    const cur = () => panes[act];

    B('⬆', () => { const f = W.folder(cur().folder); if (f && f.parent) { cur().folder = f.parent; cur().sel = null; render(); } }, _t('parent folder'), _t('이동'), ('⬆ ' + _t('상위 폴더')));
    B('📁+ ' + _t('folder'), async () => { const n = await W.ask(_t('새 폴더'), _t('이름'), ''); if (!n) return; try { await W.wsApi('POST', '/folders', { name: n, parent: cur().folder }); await W.refresh(); } catch (e) { W.toast(e.message, 5000); } }, null, _t('새로 만들기'), ('📁 ' + _t('새 폴더') + '…'));
    B('📄+ ' + _t('entry'), e => WM.menu(e.clientX, e.clientY + 10, W.info.types.map(t => ({ label: `${W.iconOf(t.type)}  ${t.label}`, fn: () => newEntry(t.type) })), _t('새 엔트리')), null, _t('새로 만들기'), ('📄 ' + _t('새 엔트리') + '…'));
    B('⤒ ' + _t('upload'), upload, _t('a file becomes an entry of the matching type'), _t('새로 만들기'), ('⤒ ' + _t('파일 올리기') + '…'));
    B(('↗ ' + _t('열기')), () => openSelected(), _t('Enter / double click: opens with the app for the entry type'), _t('이동'), ('↗ ' + _t('열기')));
    B('▾', e => { const s = cur().sel; if (!s || s.kind !== 'e') return W.toast(_t('엔트리를 고르세요')); W.openWith(s.id, e.clientX, e.clientY + 10, { showFolder: showIn(cur()), openDoc: opts.onOpen }); }, (_t('open with') + '…'), _t('이동'), ('▾ ' + _t('다른 앱으로 열기') + '…'));
    B('⎘ ' + _t('copy'), () => clipSel('copy'), _t('copy (fork) the selected entry or folder: paste makes a new copy (Ctrl+C)'), _t('항목'), ('⎘ ' + _t('복사 (포크)')));
    B('✂ ' + _t('cut'), () => clipSel('cut'), _t('cut the selected entry or folder: paste moves it (Ctrl+X)'), _t('항목'), ('✂ ' + _t('잘라내기')));
    B('📋 ' + _t('paste'), () => pasteInto(cur(), cur().folder), _t('paste into the folder shown: a copy is forked, a cut item moves (Ctrl+V)'), _t('항목'), ('📋 ' + _t('붙여넣기')));
    B('✎ ' + _t('rename'), rename, null, _t('항목'), ('✎ ' + _t('이름 바꾸기') + '…')); B('🗑 ' + _t('delete'), remove, null, _t('항목'), ('🗑 ' + _t('지우기') + '…'));
    B('🕘 ' + _t('history'), () => { const e = selEntry(); if (e) W.apps.history(e.id, () => {}); }, null, _t('항목'), ('🕘 ' + _t('변경 이력')));
    B('⇩ ' + _t('raw'), () => { const e = selEntry(); if (!e) return; if (e.type === 'cloudobj') W.download(e.id); else window.open(W.rawUrl(e.id), '_blank'); }, null, _t('항목'), ('⇩ ' + _t('원본 받기')));
    const selUnit = () => { const s = cur().sel; return s ? s : { kind: 'f', id: cur().folder }; }; // nothing selected: the folder shown
    B(('🔐 ' + _t('권한')), () => { const u = selUnit(); W.permDialog(u.kind, u.id); }, _t('permission mode of the selected entry or folder (session / public / allowlist / blocklist)'), _t('항목'), ('🔐 ' + _t('권한') + '…'));
    B(('⧉ ' + _t('표기')), () => { const u = selUnit(), x = u.kind === 'e' ? W.entry(u.id) : W.folder(u.id); if (!x) return; const n = u.id === 'root' ? W.listing.notation : x.notation; (navigator.clipboard ? navigator.clipboard.writeText(n) : Promise.reject()).then(() => W.toast((_t('복사했습니다') + ': ') + n), () => W.ask(_t('이름 표기'), _t('복사하세요'), n)); }, _t('copy the name notation (ws: / fd: / en:)'), _t('항목'), ('⧉ ' + _t('이름 표기 복사')));
    tb.append($('span', 'sep'));
    B('◫ ' + _t('split'), () => { if (panes.length >= 4) return W.toast(_t('창 분할은 4개까지')); panes.push({ folder: cur().folder, sel: null, util: null }); act = panes.length - 1; render(); }, _t('open another pane'), _t('창'), ('◫ ' + _t('칸 나누기')));
    B('✕ ' + _t('pane'), () => { if (panes.length < 2) return; panes.splice(act, 1); act = Math.max(0, act - 1); render(); }, null, _t('창'), ('✕ ' + _t('칸 닫기')));
    B('⚒ ' + _t('embed'), e => WM.menu(e.clientX, e.clientY + 10, Object.keys(UTILS).map(k => ({ label: UTILS[k], fn: () => { cur().util = k; cur().host = null; render(); } })).concat(['-', { label: _t('폴더 보기로'), fn: () => { cur().util = null; cur().host = null; render(); } }]), _t('이 창에 유틸리티 넣기')), null, _t('창'), ('⚒ ' + _t('유틸리티 넣기') + '…'));
    tb.append($('span', 'grow'));
    B('👥 ' + _t('members'), () => W.apps.settings(), null, _t('워크스페이스'), ('👥 ' + _t('멤버·설정')));
    B('⟳', () => W.refresh(), null, _t('워크스페이스'), ('⟳ ' + _t('새로 고침')));
    let showHidden = false;
    const eyeB = B('👁', () => { showHidden = !showHidden; eyeB.classList.toggle('on', showHidden); render(); }, _t('숨긴 항목 보기'), _t('워크스페이스'), ('👁 ' + _t('숨긴 항목 보기')));

    const showIn = p => fid => { p.folder = fid; p.sel = null; render(); };
    /** open the selected item: a folder is entered, an entry opens with the app for its type */
    function openSelected(p) {
      p = p || cur(); const s = p.sel;
      if (!s) return W.toast(_t('열 항목을 고르세요'));
      if (s.kind === 'f') return showIn(p)(s.id);
      W.openEntry(s.id, { showFolder: showIn(p), openDoc: opts.onOpen });
    }
    const selEntry = () => { const s = cur().sel; return s && s.kind === 'e' ? W.entry(s.id) : (W.toast(_t('엔트리를 고르세요')), null); };
    async function newEntry(type) { const m = await W.createEntry(type, cur().folder); if (m) { cur().sel = { kind: 'e', id: m.id }; render(); } }
    const uploadOne = (f, want, name) => W.uploadFile(f, cur().folder, want, name);
    function upload() {
      const inp = $('input'); inp.type = 'file'; inp.multiple = true;
      inp.onchange = async () => {
        for (const f of inp.files) await uploadOne(f);
        await W.refresh();
      };
      inp.click();
    }
    async function rename() {
      const s = cur().sel; if (!s) return W.toast(_t('고른 것이 없습니다'));
      const item = s.kind === 'e' ? W.entry(s.id) : W.folder(s.id);
      const n = await W.ask(_t('이름 바꾸기'), _t('새 이름'), item.name); if (!n) return;
      try { await W.wsApi('POST', s.kind === 'e' ? `/entries/${s.id}` : `/folders/${s.id}`, { name: n }); await W.refresh(); } catch (e) { W.toast(e.message, 5000); }
    }
    async function remove() {
      const s = cur().sel; if (!s) return W.toast(_t('고른 것이 없습니다'));
      const item = s.kind === 'e' ? W.entry(s.id) : W.folder(s.id);
      if (!confirm(_t('"{0}" 을(를) 삭제할까요? 버전 기록까지 지워지며 되돌릴 수 없습니다.', item.name))) return;
      try { await W.wsApi('DELETE', s.kind === 'e' ? `/entries/${s.id}` : `/folders/${s.id}`); cur().sel = null; await W.refresh(); } catch (e) { W.toast(e.message, 5000); }
    }
    const itemOf = s => s.kind === 'e' ? W.entry(s.id) : W.folder(s.id);
    const itemName = s => { const x = itemOf(s); return !x ? '' : s.kind === 'e' ? `${x.name}.${x.ext}` : s.id === 'root' ? W.listing.name : x.name; };
    /** copy or cut the selection (s, or the pane's selection) to the explorer clipboard */
    function clipSel(op, s) {
      s = s || cur().sel; if (!s) return W.toast(_t('복사하거나 잘라 낼 항목을 고르세요'));
      if (op === 'cut' && s.kind === 'f' && s.id === 'root') return W.toast(_t('루트 폴더는 옮길 수 없습니다'));
      W.exSetClip({ op, ws: W.ws, kind: s.kind, id: s.id, name: itemName(s) });
      W.toast(_t('{0}: {1}. 붙여넣을 폴더에서 📋 paste (Ctrl+V)', op === 'copy' ? _t('복사') : _t('잘라 냄'), itemName(s)));
    }
    async function pasteInto(p, folder) {
      const got = await W.exPaste(W.exClip, folder);
      if (got && p.folder === folder) { p.sel = got; keepFocus = true; render(); }
    }
    /** a dragged row dropped on a folder: moved, or forked with Ctrl / ⌥ */
    async function dropItem(p, item, folder, copy) {
      const clip = { op: copy ? 'copy' : 'cut', ws: W.ws, kind: item.kind, id: item.id, name: itemName(item) };
      const plan = W.exPastePlan(clip, folder, W.ws, W.listing.folders, W.listing.entries);
      if (plan.same) return; // dropped where it already is
      const got = await W.exPaste(clip, folder);
      if (got && p.folder === folder) { p.sel = got; render(); }
    }
    /** right click: the actions for a row (entry or folder), or for the folder shown */
    function rowMenu(p, s, x, y) {
      const items = [];
      if (s) {
        items.push({ label: s.kind === 'f' ? ('📁 ' + _t('열기')) : ('↗ ' + _t('열기')), fn: () => openSelected(p) });
        if (s.kind === 'e') items.push({ label: ('▾ ' + _t('다른 앱으로 열기') + '…'), fn: () => W.openWith(s.id, x, y, { showFolder: showIn(p), openDoc: opts.onOpen }) });
        items.push('-', { label: ('⎘ ' + _t('복사 (포크)')), fn: () => clipSel('copy', s) }, { label: ('✂ ' + _t('잘라내기')), fn: () => clipSel('cut', s) },
          { label: ('⧉ ' + _t('여기에 복제 (같은 폴더에 포크)')), fn: async () => { const got = await W.exPaste({ op: 'copy', ws: W.ws, kind: s.kind, id: s.id, name: itemName(s) }, p.folder); if (got) { p.sel = got; render(); } } });
      }
      const into = s && s.kind === 'f' ? s.id : p.folder;
      if (W.exClip) items.push({ label: ('📋 ' + _t('{0}붙여넣기 ({1}: {2})', s && s.kind === 'f' ? (_t('이 폴더에') + ' ') : '', W.exClip.op === 'copy' ? _t('포크') : _t('이동'), W.exClip.name)), fn: () => pasteInto(p, into) });
      if (s) items.push('-', { label: ('✎ ' + _t('이름 바꾸기') + '…'), fn: rename }, { label: ('🗑 ' + _t('지우기') + '…'), fn: remove }, { label: ('🔐 ' + _t('권한') + '…'), fn: () => W.permDialog(s.kind, s.id) });
      if (!items.length) return W.toast(_t('복사하거나 잘라 낸 항목이 없습니다'));
      WM.menu(x, y, items, s ? itemName(s) : W.folder(p.folder) && W.folder(p.folder).name);
    }
    function render() {
      panesEl.innerHTML = '';
      panes.forEach((p, i) => {
        const el = $('div', 'pane' + (i === act ? ' act' : ''));
        el.addEventListener('mousedown', () => { if (act !== i) { act = i; render(); } }, true);
        if (p.util) {
          el.append($('div', 'path', `${esc(UTILS[p.util])} <a data-x>✕</a>`));
          el.querySelector('[data-x]').onclick = () => { p.util = null; p.host = null; render(); };
          if (!p.host || p.hostFor !== p.util) { p.host = $('div', 'embed'); p.hostFor = p.util; W.apps[p.util]({ embed: p.host }); } // kept across refreshes
          el.append(p.host);
        } else {
          const f = W.folder(p.folder) || W.folder('root'); p.folder = f.id;
          const path = $('div', 'path');
          const chain = []; for (let x = f, n = 0; x && n < 50; x = x.parent ? W.folder(x.parent) : null, n++) chain.unshift(x);
          chain.forEach((x, k) => { const a = $('a', '', esc(x.name) + (x.inScope === false ? ' 🔒' : '')); if (x.inScope === false) a.title = _t('역할 범위 밖: 여기에는 만들거나 옮길 수 없습니다'); a.onclick = () => { p.folder = x.id; p.sel = null; render(); }; path.append(a); if (k < chain.length - 1) path.append(' / '); });
          el.append(path);
          const list = $('div', 'list'); list.tabIndex = 0;
          // items hidden in the sliss explorer (meta concealed) stay out of the list until 👁 shows them
          const shown = x => showHidden || !(x.concealed === true || x.concealed === '1');
          const subs = W.listing.folders.filter(x => x.parent === f.id && shown(x)).sort((a, b) => a.name.localeCompare(b.name));
          const ents = W.listing.entries.filter(e => e.folder === f.id && shown(e)).sort((a, b) => a.name.localeCompare(b.name));
          // a folder outside the role scope is listed only as the way to something inside it
          const rows = subs.map(x => ({ kind: 'f', id: x.id, icon: x.open ? PERM_ICON[x.effective] || '📁' : x.inScope === false ? '🔒' : '📁', name: x.name, info: (x.inScope === false && !x.open ? _t('범위 밖 (경로만)') : '') + (x.effective && x.effective !== 'session' ? PERM_TEXT[x.effective] : ''), size: '', title: x.notation }))
            .concat(ents.map(e => ({ kind: 'e', id: e.id, icon: e.chat === 'channel' ? '💬' : W.iconOf(e.type), name: `${e.name}.${e.ext}`, info: `${e.chat === 'channel' ? _t('chat channel') : e.type === 'cloudobj' ? _t('cloudObj · 내려받기 전용') : e.type}${e.type === 'cloudobj' ? '' : ` · v${e.head}${e.head < e.latest ? '/' + e.latest : ''}`}${e.effective && e.effective !== 'session' ? ' · ' + PERM_TEXT[e.effective] : ''}${e.effective && e.effective !== 'session' && e.can ? ' (' + W.canText(e.can) + ')' : e.writable === false ? (' · ' + _t('읽기 전용')) : ''}`, size: e.size, when: e.updated, title: e.notation })));
          list.innerHTML = `<table class="grid"><tr><th></th><th>${_t('name')}</th><th>${_t('type · version')}</th><th>${_t('size')}</th><th>${_t('updated')}</th></tr>${rows.map(r =>
            `<tr draggable="true" data-k="${r.kind}" data-id="${r.id}" class="${p.sel && p.sel.id === r.id ? 'sel' : ''}${W.exClip && W.exClip.op === 'cut' && W.exClip.ws === W.ws && W.exClip.id === r.id ? ' cut' : ''}" title="${esc(r.title || '')}"><td>${r.icon}</td><td>${esc(r.name)}</td><td class="muted">${esc(r.info)}</td><td class="muted">${r.size !== '' ? fmtSize(r.size) : ''}</td><td class="muted">${r.when ? new Date(r.when).toLocaleString() : ''}</td></tr>`).join('')}</table>` +
            (rows.length ? '' : `<div class="pad muted">${_t('빈 폴더입니다. 다른 창에서 끌어다 놓거나 📄+ 로 만드세요.')}</div>`);
          list.onclick = e => { const tr = e.target.closest('tr[data-id]'); if (!tr) return; p.sel = { kind: tr.dataset.k, id: tr.dataset.id }; act = i; keepFocus = true; render(); };
          list.ondblclick = e => { const tr = e.target.closest('tr[data-id]'); if (!tr) return; p.sel = { kind: tr.dataset.k, id: tr.dataset.id }; openSelected(p); };
          list.oncontextmenu = e => {
            e.preventDefault(); act = i;
            const tr = e.target.closest('tr[data-id]'), s = tr ? { kind: tr.dataset.k, id: tr.dataset.id } : null;
            if (s) p.sel = s;
            render(); rowMenu(p, s, e.clientX, e.clientY);
          };
          // keyboard: ↑ ↓ select, Enter open, Backspace / Alt+↑ parent folder
          list.onkeydown = e => {
            const k = e.key, idx = rows.findIndex(r => p.sel && r.id === p.sel.id);
            if (k === 'ArrowDown' || k === 'ArrowUp') { e.preventDefault(); if (!rows.length) return; const n = idx < 0 ? 0 : Math.max(0, Math.min(rows.length - 1, idx + (k === 'ArrowDown' ? 1 : -1))); p.sel = { kind: rows[n].kind, id: rows[n].id }; keepFocus = true; render(); }
            else if (k === 'Enter') { e.preventDefault(); openSelected(p); }
            else if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && /^[cxv]$/i.test(k)) {
              e.preventDefault();
              if (/v/i.test(k)) pasteInto(p, p.folder); else if (p.sel) clipSel(/c/i.test(k) ? 'copy' : 'cut', p.sel); else W.toast(_t('복사하거나 잘라 낼 항목을 고르세요'));
            }
            else if (k === 'Backspace' || (e.altKey && k === 'ArrowUp')) { e.preventDefault(); if (f.parent) { p.folder = f.parent; p.sel = { kind: 'f', id: f.id }; keepFocus = true; render(); } }
          };
          list.onfocus = () => { if (act !== i) { act = i; keepFocus = true; render(); } };
          // drag a row to a folder row or another pane: it moves; with Ctrl (⌥ on a Mac) held at the drop it is forked
          const copyKey = e => e.ctrlKey || e.altKey;
          list.addEventListener('dragstart', e => { const tr = e.target.closest('tr[data-id]'); if (!tr) return; e.dataTransfer.setData('text/x-wspc', JSON.stringify({ kind: tr.dataset.k, id: tr.dataset.id })); e.dataTransfer.effectAllowed = 'copyMove'; });
          list.addEventListener('dragover', e => { e.preventDefault(); e.dataTransfer.dropEffect = copyKey(e) ? 'copy' : 'move'; const tr = e.target.closest('tr[data-k="f"]'); list.querySelectorAll('.drop').forEach(x => x.classList.remove('drop')); if (tr) tr.classList.add('drop'); });
          list.addEventListener('dragleave', e => { if (!list.contains(e.relatedTarget)) list.querySelectorAll('.drop').forEach(x => x.classList.remove('drop')); });
          list.addEventListener('drop', e => {
            e.preventDefault(); list.querySelectorAll('.drop').forEach(x => x.classList.remove('drop'));
            const raw = e.dataTransfer.getData('text/x-wspc'); if (!raw) return;
            let item; try { item = JSON.parse(raw); } catch (err) { return; }
            if (!item || !/^[ef]$/.test(item.kind) || typeof item.id !== 'string') return;
            const tr = e.target.closest('tr[data-k="f"]'), target = tr ? tr.dataset.id : p.folder;
            if (item.id === target) return;
            dropItem(p, item, target, copyKey(e));
          });
          el.append(list);
          if (i === act && keepFocus) setTimeout(() => { list.focus({ preventScroll: true }); const r = list.querySelector('tr.sel'); if (r) r.scrollIntoView({ block: 'nearest' }); }, 0);
        }
        panesEl.append(el);
      });
      keepFocus = false;
    }
    let keepFocus = false;
    function fmtSize(n) { return n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KiB' : (n / 1048576).toFixed(1) + ' MiB'; }
    const listener = x => {
      if (x === 'clip') return;
      if (!document.body.contains(win.el)) { W.listeners = W.listeners.filter(f => f !== listener); return; } // the pane or window is gone
      if (!win.embedded) WM.setTitle(win, _t('explorer · {0}', W.listing.name));
      render();
    };
    W.listeners.push(listener);
    const clipRender = () => { if (!document.body.contains(win.el)) { clipWatch.delete(clipRender); return; } render(); };
    clipWatch.add(clipRender);
    if (!win.embedded) win.onClose = () => { W.listeners = W.listeners.filter(x => x !== listener); clipWatch.delete(clipRender); };
    render();
    return win;
  };

  /* ---------- workspace settings: switch / create workspaces, instance index, theme ---------- */
  W.apps.settings = async function () {
    const win = WM.open({ title: _t('workspace settings'), icon: '⚙', width: 560, height: 480 });
    const pad = $('div', 'pad'); win.body.append(pad);
    async function render() {
      const list = await W.api('GET', '/wspc/api/ws');
      pad.innerHTML = `<h3 style="margin:4px 0">${_t('workspaces')}</h3>`;
      const t = $('table', 'grid');
      t.innerHTML = `<tr><th>${_t('name')}</th><th>${_t('owner')}</th><th>${_t('members')}</th><th></th></tr>` + list.map(w => `<tr class="${w.id === W.ws ? 'sel' : ''}"><td>${esc(w.name)}</td><td>${esc(w.owner)}</td><td>${w.members}</td><td>${w.id === W.ws ? '● ' + _t('current') : `<button class="btn" data-ws="${w.id}">${_t('열기')}</button>`}${w.mayDelete ? ` <button class="btn" data-del="${w.id}" title="${_t('delete the workspace (owner or root)')}">${_t('삭제')}</button>` : ''}</td></tr>`).join('');
      t.onclick = async e => {
        const b = e.target.closest('[data-ws]'); if (b) { await W.useWorkspace(b.dataset.ws); render(); return; }
        const d = e.target.closest('[data-del]'); if (!d) return;
        const w = list.find(x => x.id === d.dataset.del);
        const typed = await W.ask(_t('워크스페이스 삭제'), _t('"{0}"의 폴더, 엔트리, 버전, 채팅 채널, 스니펫이 모두 사라지며 되돌릴 수 없습니다. 지우려면 워크스페이스 이름을 그대로 입력하세요.', w.name), '');
        if (typed == null) return;
        if (typed.trim() !== w.name) return W.toast(_t('이름이 맞지 않아 지우지 않았습니다'));
        try {
          await W.api('DELETE', `/wspc/api/ws/${w.id}`);
          W.toast(_t('워크스페이스 {0}을(를) 삭제했습니다', w.name));
          if (w.id === W.ws) { const rest = list.filter(x => x.id !== w.id); if (!rest.length) return location.reload(); await W.useWorkspace(rest[0].id); }
          render();
        } catch (er) { W.toast(er.message, 5000); }
      };
      pad.append(t);
      const mk = $('button', 'btn', ('+ ' + _t('새 워크스페이스')));
      mk.onclick = async () => { const n = await W.ask(_t('새 워크스페이스'), _t('이름'), ''); if (!n) return; try { const w = await W.api('POST', '/wspc/api/ws', { name: n }); await W.useWorkspace(w.id); render(); } catch (e) { W.toast(e.message, 5000); } };
      pad.append($('div', '', '<br>'), mk);
      pad.append($('h3', '', _t('instance index (members)')));
      const m = W.listing.members, mt = $('table', 'grid');
      mt.innerHTML = `<tr><th>${_t('instance')}</th><th>${_t('added by')}</th><th></th></tr>` + Object.keys(m).map(c => `<tr><td>${esc(c)}${c === W.listing.owner ? ' (' + _t('owner') + ')' : ''}</td><td>${esc(m[c].by)}</td><td>${c === 'root' ? '' : `<button class="btn" data-rm="${c}">${_t('빼기')}</button>`}</td></tr>`).join('');
      mt.onclick = async e => { const b = e.target.closest('[data-rm]'); if (!b) return; try { await W.wsApi('DELETE', '/members/' + b.dataset.rm); await W.refresh(); render(); } catch (er) { W.toast(er.message, 5000); } };
      pad.append(mt);
      const add = $('button', 'btn', ('+ ' + _t('인스턴스 추가')));
      add.onclick = async () => { const c = await W.ask(_t('인스턴스 추가'), _t('인스턴스 코드 (예: mango4821)'), ''); if (!c) return; try { await W.wsApi('POST', '/members', { code: c.trim() }); await W.refresh(); render(); } catch (e) { W.toast(e.message, 5000); } };
      pad.append($('div', '', '<br>'), add, $('p', 'muted', _t('루트, 워크스페이스 소유자, 또는 그 인스턴스의 직속 상위인 멤버가 인덱스를 관리합니다. 엔트리 접근 범위는 역할(role)의 canvas 태그가 정합니다. 소유자(만든 인스턴스)는 자기 워크스페이스의 모든 범위에서 모든 권한을 가지며 워크스페이스를 삭제할 수 있고, 루트는 모든 워크스페이스에서 소유자 권한을 가집니다.')));
      // cloud object size limits: wspc-wide, set by the root instance only (on its own desktop)
      pad.append($('h3', '', _t('cloudObj 용량')));
      const cs = await W.api('GET', '/wspc/api/settings');
      const MiB = 1048576, row = $('div'); row.style.cssText = 'display:flex;gap:8px;align-items:center;flex-wrap:wrap';
      row.innerHTML = `${_t('최소')} <input type="number" data-min min="0.001" step="any" style="width:110px" value="${+(cs.cloudMin / MiB).toFixed(6)}"> MiB · ${_t('최대')} <input type="number" data-max min="0.001" step="any" style="width:110px" value="${+(cs.cloudMax / MiB).toFixed(6)}"> MiB <span class="muted">(${W.fmtBytes(cs.cloudMin)} – ${W.fmtBytes(cs.cloudMax)})</span>`;
      pad.append(row);
      if (W.INST) { row.querySelectorAll('input').forEach(i => { i.disabled = true; }); pad.append($('p', 'muted', _t('이 크기는 루트 인스턴스만 루트의 워크스페이스에서 바꿀 수 있습니다.'))); }
      else {
        const save = $('button', 'btn', _t('저장')); row.append(save);
        save.onclick = async () => {
          const min = Math.max(1, Math.round(+row.querySelector('[data-min]').value * MiB)), max = Math.max(1, Math.round(+row.querySelector('[data-max]').value * MiB));
          try { const r = await W.api('POST', '/wspc/api/settings', { cloudMin: min, cloudMax: max }); W.info.cloudMin = r.cloudMin; W.info.cloudMax = r.cloudMax; W.toast(_t('cloudObj: {0} 이상 {1} 이하', W.fmtBytes(r.cloudMin), W.fmtBytes(r.cloudMax))); }
          catch (e) { W.toast(e.message, 5000); }
        };
        pad.append($('p', 'muted', _t('지원 형식 파일이 최소 크기 이상이면 올릴 때 일반 엔트리와 cloudObj(내려받기 전용) 중에서 고르고, 최대 크기를 넘으면 sys/destructive 권한으로 일반 엔트리로만 올립니다. 지원되지 않는 형식은 크기와 관계없이(최대 크기까지) cloudObj가 됩니다. 모든 워크스페이스에 적용됩니다.')));
      }
      if (window.IIIX) pad.append(window.IIIX.settingsSection()); // IIIX on or off for this instance
      pad.append(await greeterSection()); // gas2-mdl: this instance's logon / start screen
      pad.append($('h3', '', _t('desktop theme')));
      const sel = $('select'); for (const k of Object.keys(WM.THEMES)) { const o = $('option'); o.value = k; o.textContent = WM.THEMES[k]; if (k === WM.theme) o.selected = true; sel.append(o); }
      sel.onchange = () => { WM.setTheme(sel.value); WM.onTheme(sel.value); };
      pad.append(sel);
    }
    await render();
    return win;
  };

  /** gas2-mdl: the defaults of this instance's greeter (its logon / start screen) — look, colour mode and theme, greeting, tips */
  async function greeterSection() {
    const box = $('div', 'gas2-settings');
    box.append($('h3', '', esc(_t('로그온 화면 (gas2-mdl)'))));
    let cur;
    try { cur = await W.api('GET', '/gas2/api/settings'); } catch (e) { box.append($('p', 'muted', esc(e.message))); return box; }
    const row = (label, el) => { const r = $('label'); r.style.cssText = 'display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:6px 0'; r.append($('span', '', esc(label)), el); return r; };
    const pick = (opts, val) => { const s = $('select'); for (const [k, l] of opts) { const o = $('option'); o.value = k; o.textContent = l; if (k === val) o.selected = true; s.append(o); } return s; };
    const look = pick([['modern', _t('모던 (뉴모피즘)')], ['flat', _t('플랫')]], cur.look);
    const mode = pick([['system', _t('시스템')], ['light', _t('라이트')], ['dark', _t('다크')]], cur.mode);
    const pal = $('select');
    if (window.SBUI) {
      for (const g of SBUI.themeGroups()) {
        if (!g.themes.length) continue;
        const og = document.createElement('optgroup'); og.label = _t(g.ko);
        for (const k of g.themes) { const o = $('option'); o.value = k; o.textContent = SBUI.THEMES[k].label; if (k === cur.palette) o.selected = true; og.append(o); }
        pal.append(og);
      }
    }
    if (!pal.querySelector('option[selected], option:checked')) { const o = $('option'); o.value = cur.palette; o.textContent = cur.palette; o.selected = true; pal.prepend(o); }
    const skin = $('select'); // the flat look's theme: plain flat or one of the flat dashboard's skeuomorphic themes
    for (const g of WM.DASH_GROUPS || []) {
      const og = document.createElement('optgroup'); og.label = g.tag;
      for (const k of g.looks) { const o = $('option'); o.value = k; o.textContent = k === 'flat' ? _t('플랫') : WM.DASH_LOOKS[k]; if (k === (cur.skin || 'flat')) o.selected = true; og.append(o); }
      skin.append(og);
    }
    if (!skin.options.length) { const o = $('option'); o.value = 'flat'; o.textContent = _t('플랫'); skin.append(o); }
    const msg = $('input'); msg.type = 'text'; msg.maxLength = 120; msg.value = cur.message || ''; msg.placeholder = _t('비우면 시간대에 맞는 인사'); msg.style.cssText = 'flex:1;min-width:200px';
    const tips = $('input'); tips.type = 'checkbox'; tips.checked = cur.tips !== false;
    box.append(row(_t('기본 테마'), look), row(_t('모던 테마의 모드'), mode), row(_t('모던 테마의 색 테마'), pal), row(_t('플랫 테마의 대시보드 테마'), skin), row(_t('인사말'), msg), row(_t('한 줄 팁 보이기'), tips));
    const btns = $('div'); btns.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap;margin-top:8px';
    const save = $('button', 'btn', esc(_t('저장'))), view = $('button', 'btn', esc(_t('로그온 화면 열기')));
    save.onclick = async () => {
      try { await W.api('POST', '/gas2/api/settings', { look: look.value, mode: mode.value, palette: pal.value, skin: skin.value, message: msg.value, tips: tips.checked }); W.toast(_t('로그온 화면 설정을 저장했습니다')); }
      catch (e) { W.toast(e.message, 5000); }
    };
    view.onclick = () => window.open((W.INST ? '/' + W.INST : '') + '/gas2', '_blank', 'noopener');
    btns.append(save, view);
    box.append(btns, $('p', 'muted', esc(_t('이 인스턴스({0})에 들어올 때 보이는 화면입니다. 비밀번호가 있으면 비밀번호를 묻고, 없으면 브라우저를 새로 열 때마다 한 번 시작하기 버튼을 보여 줍니다. 화면의 버튼으로 바꾼 테마와 다크 모드는 그 브라우저에 따로 기억됩니다.', W.INST || _t('루트')))));
    return box;
  }
})(window);
