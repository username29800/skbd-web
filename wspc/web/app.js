/* wspc-web app core: API client, workspace choice, launchers, dialogs, the commit procedure and shared state
 * (active editor, index-based clipboards, instance data). */
(function (root) {
  'use strict';
  const { $, esc } = WM;
  const INST = (/^\/([a-z]+\d{4})\/(?:wspc|ccws|space)\/?$/.exec(location.pathname) || [])[1] || null; // ccws-web (/ccws, /space) reuses this app core

  const W = root.WSPC = {
    INST, info: null, ws: null, listing: null, editors: new Set(), activeEditor: null, clip: [], data: {},
    apps: {}, // filled by explorer.js / editor.js / tools.js: name -> (opts) => window
    DEFAULT_HUB: 'modern', // the hub of an instance that has not chosen one (WM.HUBS: desktop, dashboard, modern)

    /* ---------- HTTP ---------- */
    async api(method, p, body, raw, gzip) {
      // large JSON bodies go gzipped (SBUI.jsonBody, shared with the pad), commits always (gzip); answers come back gzipped
      const b = body ? await root.SBUI.jsonBody(body, null, gzip) : { headers: {} };
      if (INST) b.headers['X-SB-Instance'] = INST;
      const r = await fetch(p, { method, headers: b.headers, body: b.body });
      if (r.status === 401) { location.reload(); throw new Error('login required'); }
      if (raw) { if (!r.ok) throw new Error('HTTP ' + r.status); return r; }
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { const e = new Error(d.error || 'HTTP ' + r.status); e.status = r.status; e.code = d.code; throw e; }
      return d;
    },
    wsApi(method, sub, body, raw, gzip) { return W.api(method, `/wspc/api/ws/${W.ws}${sub}`, body, raw, gzip); },
    async text(sub) { return (await W.wsApi('GET', sub, null, true)).text(); },
    /** the raw file of an entry as a plain URL (links and <img> cannot send the instance header: ?inst= instead) */
    rawUrl(eid, extra) { const q = [W.INST ? 'inst=' + W.INST : '', extra || ''].filter(Boolean).join('&'); return `/wspc/api/ws/${W.ws}/entries/${eid}/raw${q ? '?' + q : ''}`; },
    /** download an entry's file (cloud objects stream straight to disk) */
    download(eid) { const e = W.entry(eid), a = document.createElement('a'); a.href = W.rawUrl(eid); a.download = e ? `${e.name}.${e.ext}` : ''; document.body.append(a); a.click(); a.remove(); },
    /** upload a file as raw bytes (streamed): as = 'entry' | 'cloud' | null (the server decides; see W.classify);
     *  onProgress(fraction); resolves with the new entry's meta */
    rawUpload(file, folder, as, onProgress, opts) {
      return new Promise((resolve, reject) => {
        const dot = file.name.lastIndexOf('.'), name = (opts && opts.name) || (dot > 0 ? file.name.slice(0, dot) : file.name), ext = dot > 0 ? file.name.slice(dot + 1).toLowerCase() : '';
        const q = [['folder', folder || 'root'], ['name', name], ['ext', ext], ['as', as || '']].filter(p => p[1]).map(p => p[0] + '=' + encodeURIComponent(p[1])).join('&');
        const x = new XMLHttpRequest();
        x.open('POST', `/wspc/api/ws/${W.ws}/upload?${q}`);
        if (W.INST) x.setRequestHeader('X-SB-Instance', W.INST);
        x.setRequestHeader('Content-Type', 'application/octet-stream');
        if (onProgress) x.upload.onprogress = e => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
        x.onload = () => { let d = {}; try { d = JSON.parse(x.responseText); } catch (e) { /* not json */ } if (x.status === 201) resolve(d); else reject(new Error(d.error || 'HTTP ' + x.status)); };
        x.onerror = () => reject(new Error('upload failed (network)'));
        x.send(file);
      });
    },
    /** upload a file as a cloud object */
    cloudUpload(file, folder, onProgress, opts) { return W.rawUpload(file, folder, 'cloud', onProgress, opts); },
    /** which form a file takes, asked before uploading it: { type, label, ext, decision, reason, cloudMin, cloudMax }
     *  decision: 'entry' (a regular entry), 'cloud' (no entry type fits: a cloud object), 'choose' (a supported file of the
     *  cloud size: the uploader picks), 'destructive' (over cloudMax: a regular entry, sys/destructive), 'refuse' */
    async classify(file, folder) {
      const head = new Uint8Array(await file.slice(0, 8192).arrayBuffer());
      let bin = ''; for (let i = 0; i < head.length; i++) bin += String.fromCharCode(head[i]);
      return W.wsApi('POST', '/classify', { name: file.name, size: file.size, head: btoa(bin), folder: folder || undefined });
    },
    fmtBytes: n => n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KiB' : n < 1073741824 ? (n / 1048576).toFixed(1) + ' MiB' : (n / 1073741824).toFixed(2) + ' GiB',

    /* ---------- instance data (instance store) ---------- */
    async load(key, def) {
      if (key in W.data) return W.data[key];
      try { const v = (await W.wsApi('GET', '/me/' + key)).value; W.data[key] = v == null ? def : v; } catch (e) { W.data[key] = def; }
      return W.data[key];
    },
    save(key, value) {
      W.data[key] = value;
      clearTimeout(W['_t' + key]);
      W['_t' + key] = setTimeout(() => W.wsApi('POST', '/me/' + key, { value }).catch(e => W.toast(_t('saving {0} failed: {1}', key, e.message))), 400);
    },

    /* ---------- commits: approval (step 1) -> diff against the base version (step 3), in one gzipped request (not split
       like the pad's); refused turns retried. The server writes the file after 2 s without new commits (step 5). ---------- */
    async commit(eid, base, next, message) {
      const meta = W.entry(eid) || {};
      for (let attempt = 0; ; attempt++) {
        try {
          const ap = await W.wsApi('POST', `/entries/${eid}/approval`, { stamp: base.stamp });
          const body = { approval: ap.approval, stamp: base.stamp, message };
          if (meta.type === 'pdf' || meta.type === 'image') body.replace = next;
          else body.diff = SBDiff.toSBML({ entry: eid, from: base.version, to: base.version + 1, hunks: SBDiff.diffText(base.body, next) });
          const r = await W.wsApi('POST', `/entries/${eid}/commit`, body, false, true);
          W.refresh();
          if (root.IIIX) root.IIIX.signal('wspc:commit'); // a tutorial step may wait for it
          return r;
        } catch (e) {
          if (e.code === 'approval' && attempt < 3) { await new Promise(r => setTimeout(r, 400 * (attempt + 1))); continue; }
          if (e.code === 'behind') e.message = (_t('이 엔트리가 그사이 바뀌었습니다. 다시 불러온 뒤 커밋하세요') + ' (') + e.message + ')';
          throw e;
        }
      }
    },
    async moveHead(eid, stamp, head) {
      const ap = await W.wsApi('POST', `/entries/${eid}/approval`, { stamp });
      const r = await W.wsApi('POST', `/entries/${eid}/commit`, { approval: ap.approval, stamp, head }, false, true);
      W.refresh(); return r;
    },

    /* ---------- workspace listing ---------- */
    async refresh() {
      if (!W.ws) return;
      W.listing = await W.wsApi('GET', '');
      for (const fn of W.listeners) try { fn(); } catch (e) { console.error(e); }
    },
    listeners: [],
    entry: id => W.listing && W.listing.entries.find(e => e.id === id),
    folder: id => W.listing && W.listing.folders.find(f => f.id === id),
    can: cap => !W.info || W.info.me.caps.indexOf(cap) >= 0,

    /* ---------- small UI helpers ---------- */
    toast(msg, ms) {
      const t = $('div'); t.textContent = msg;
      Object.assign(t.style, { position: 'fixed', left: '50%', top: '14px', transform: 'translateX(-50%)', background: 'rgba(20,24,32,.9)', color: '#fff', padding: '7px 14px', borderRadius: '6px', zIndex: 70000, maxWidth: '80vw' });
      document.body.append(t); setTimeout(() => t.remove(), ms || 3200);
    },
    /** fields: [{ name, label, type?: text|select|textarea|number|file|password|color|note|checks, options?, value? }] -> Promise<values | null>
     *  (a note is a line of explanation, not a field; checks = check boxes over options, value and result: an array) */
    /** A dialog of fields -> their values | null. The universal input form of wspc-sliss answers it while sliss is on
     *  (embedded in the calling window); otherwise W.formBasic, a dialog window of its own. */
    form(title, fields, okLabel, width) {
      if (W.sliss && W.sliss.on()) return W.sliss.form({ title, fields, ok: okLabel, width });
      return W.formBasic(title, fields, okLabel, width);
    },
    /** the default input form: field types text · textarea · number · password · color · select · checks · note · file,
     *  and entry / folder as a list of the workspace's entries / folders */
    formBasic(title, fields, okLabel, width) {
      fields = fields.map(fd => fd.type === 'entry' ? Object.assign({}, fd, { type: 'select', options: [{ value: '', label: '—' }].concat(W.listing.entries.filter(e => !fd.types || fd.types.includes(e.type)).map(e => ({ value: e.id, label: `${W.folderPath(e.folder)} / ${e.name}.${e.ext}` }))) })
        : fd.type === 'folder' ? Object.assign({}, fd, { type: 'select', options: W.listing.folders.map(f => ({ value: f.id, label: W.folderPath(f.id) })) })
        : typeof fd.options === 'function' ? Object.assign({}, fd, { options: fd.options() }) : fd);
      return new Promise(resolve => {
        let done = false;
        const win = WM.open({ title, icon: '✎', width: width || 420, height: Math.min(600, 120 + fields.reduce((h, fd) => h + (fd.type === 'note' ? 22 + 18 * Math.ceil(fd.label.length / ((width || 420) / 8)) : fd.type === 'textarea' ? 120 : fd.type === 'checks' ? 34 + 24 * fd.options.length : 62), 0)), onClose: () => { if (!done) resolve(null); } });
        const f = $('form', 'dialog');
        for (const fd of fields) {
          if (fd.type === 'note') { f.append($('p', 'muted', esc(fd.label))); continue; }
          if (fd.type === 'checks') {
            const box = $('fieldset', 'checks', `<legend>${esc(fd.label)}</legend>`); box.dataset.name = fd.name;
            for (const o of fd.options) { const l2 = $('label', '', `<input type="checkbox" value="${esc(o.value)}"${(fd.value || []).indexOf(o.value) >= 0 ? ' checked' : ''}> ${esc(o.label)}`); box.append(l2); }
            f.append(box); continue;
          }
          const l = $('label', '', `<span>${esc(fd.label)}</span>`);
          let inp;
          if (fd.type === 'select') { inp = $('select'); for (const o of fd.options) { const op = $('option'); op.value = o.value; op.textContent = o.label; inp.append(op); } }
          else if (fd.type === 'textarea') { inp = $('textarea'); inp.rows = fd.rows || 5; }
          else { inp = $('input'); inp.type = fd.type || 'text'; if (fd.accept) inp.accept = fd.accept; }
          inp.name = fd.name; if (fd.value != null && fd.type !== 'file') inp.value = fd.value;
          if (fd.onchange) inp.addEventListener('change', () => fd.onchange(inp, f));
          l.append(inp); f.append(l);
        }
        const row = $('div'); row.style.cssText = 'display:flex;gap:6px;justify-content:flex-end';
        const ok = $('button', 'btn', esc(okLabel || _t('OK'))), cancel = $('button', 'btn', _t('취소')); cancel.type = 'button';
        cancel.onclick = () => WM.close(win);
        row.append(cancel, ok); f.append(row);
        f.onsubmit = e => {
          e.preventDefault(); done = true;
          const v = {};
          for (const fd of fields.filter(x => x.type === 'checks')) v[fd.name] = [...f.querySelectorAll(`fieldset[data-name="${fd.name}"] input:checked`)].map(i => i.value);
          for (const fd of fields.filter(x => x.type !== 'note' && x.type !== 'checks')) { const el = f.elements[fd.name]; v[fd.name] = fd.type === 'file' ? el.files[0] : el.value; }
          WM.close(win); resolve(v);
        };
        win.body.append(f);
        setTimeout(() => { const first = f.querySelector('input,select,textarea'); if (first) first.focus(); }, 0);
      });
    },
    async ask(title, label, value) { const v = await W.form(title, [{ name: 'v', label, value }]); return v && v.v; },

    /* ---------- index-based multi clipboard ---------- */
    clipPush(text) { if (!text) return; W.clip.unshift(text); W.clip = W.clip.slice(0, 10); W.save('clipboard', W.clip); W.toast(_t('clipboard 1 ← "{0}"  (Ctrl+Shift+1…0 로 붙여넣기)', text.slice(0, 40))); for (const fn of W.listeners) fn('clip'); },

    /* ---------- boot ---------- */
    async boot() {
      const launch = (icon, label, short, fn) => ({ icon, label, short: _t(short), key: short, fn: () => { const r = fn(); if (root.IIIX) root.IIIX.use(short); return r; } }); // key: the untranslated short name; IIIX: the first use of a component asks for its introduction
      WM.init([
        launch('🗂', _t('Workspace explorer'), 'explorer', () => W.apps.explorer()),
        launch('🧩', _t('sliss launcher'), 'sliss', () => W.apps.sliss ? W.apps.sliss() : W.toast(_t('wspc-sliss를 불러오지 못했습니다'))),
        launch('✎', _t('Text editor (scratch)'), 'editor', () => W.apps.editor({ scratch: true })),
        launch('⌨', _t('witmed (windowed text editor)'), 'witmed', () => W.apps.witmed ? W.apps.witmed() : W.toast(_t('witmed를 불러오지 못했습니다'))),
        launch('∑', _t('Calculator & graph'), 'calc', () => W.apps.calc()),
        launch('☁', _t('Word cloud'), 'cloud', () => W.apps.cloud()),
        launch('⬡', _t('Diagram & knowledge graph'), 'graph', () => W.apps.diagram()),
        launch('⇄', _t('Data conversion'), 'convert', () => W.apps.convert()),
        launch('⟨⟩', _t('Markup templates'), 'markup', () => W.apps.templates()),
        launch('📋', _t('Clipboards'), 'clips', () => W.apps.clipboard()),
        launch('✂', _t('Snippets'), 'snippets', () => W.apps.snippets()),
        launch('🖊', _t('sboard pad'), 'pad', () => W.apps.pad()),
        launch('✍', _t('sboard pad (original)'), 'original pad', () => W.apps.sboard()),
        launch('🌐', _t('Web browser'), 'web', () => W.apps.browser()),
        launch('💬', _t('Workspace chat'), 'chat', () => W.apps.chat()),
        launch('✦', _t('Companion'), 'companion', () => W.apps.companion ? W.apps.companion() : location.assign((INST ? '/' + INST : '') + '/odcs')),
        launch('🛠', _t('Companion debug'), 'companion debug', () => W.apps.companionDebug ? W.apps.companionDebug() : location.assign((INST ? '/' + INST : '') + '/odcs/debug')),
        launch('⚙', _t('Workspace settings'), 'settings', () => W.apps.settings()),
      ].concat(INST ? [] : [launch('🛡', _t('Instance & permission console'), 'console', () => W.apps.console())])); // root only
      const boot = document.getElementById('boot');
      try {
        W.info = await W.api('GET', '/wspc/api/info');
        let list = await W.api('GET', '/wspc/api/ws');
        const qs = new URLSearchParams(location.search); // ?ws=<id>&entry=<id>[,<id>…] (ccws-web opens attachments this way)
        const want = qs.get('ws') || localStorage.getItem('wspc.ws@' + (INST || 'root'));
        if (!list.length) {
          if (!W.can('sys/canvas')) { boot.textContent = _t('이 인스턴스가 들어 있는 워크스페이스가 없습니다. 루트나 상위 인스턴스에게 인스턴스 인덱스에 추가해 달라고 하세요.'); return; }
          const w = await W.api('POST', '/wspc/api/ws', { name: INST ? `${INST} workspace` : 'workspace' });
          list = [w];
        }
        await W.useWorkspace((list.find(w => w.id === want) || list[0]).id);
        boot.remove();
        if (WM.hub !== 'modern') W.apps.explorer(); // the modern hub opens on its dashboard area
        for (const e of (qs.get('entry') || '').split(',').filter(x => /^e[0-9a-f]+$/.test(x)).slice(0, 20)) W.openEntry(e, {}).catch(err => W.toast(err.message, 5000));
      } catch (e) { boot.textContent = (_t('wspc-web을 열 수 없습니다') + ': ') + e.message; }
    },
    async useWorkspace(id) {
      W.ws = id; W.data = {};
      localStorage.setItem('wspc.ws@' + (INST || 'root'), id);
      await W.refresh();
      const desk = await W.load('desktop', {});
      WM.prefs = desk.prefs || {};
      WM.setTheme(desk.theme || 'kde3');
      const urlHub = new URLSearchParams(location.search).get('hub'); // ?hub=dashboard | desktop (not saved)
      // the hub: ?hub= (not saved), else the one this instance chose, else the default — the modern dashboard (not saved
      // either: only a choice made in the hub menus is kept, so a later default reaches instances that never chose)
      const chosen = WM.HUBS[desk.hub] ? desk.hub : null;
      WM.setHub(WM.HUBS[urlHub] ? urlHub : chosen || W.DEFAULT_HUB, !!WM.HUBS[urlHub] || !chosen);
      W.clip = await W.load('clipboard', []);
      document.title = `wspc · ${W.listing.name}${INST ? ' · ' + INST : ''}`;
    },
  };
})(window);
