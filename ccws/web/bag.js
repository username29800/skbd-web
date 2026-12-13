/* ccws-web: the bag (unlimited inventory and personal storage; tools are taken out of it) and the pockets (slots 1-9 for
 * the number keys, 0 = the empty hand). Both live only in this browser (IndexedDB "ccws@<instance>"): an object goes to
 * the server only when it is placed on the map, and leaves the bag then.
 * All player data is kept in the skbd format (shared/ccws.js):
 *   objects store: { id, skbd }   a ccws-object document: the object + bag: { slot (null = bag, 1-9 = pocket),
 *                                 hidden (on its way to or from the map), broken, t }
 *   kv store:      { k: 'player', skbd }   one ccws-player document: avatar position, held pocket, tutorial progress,
 *                                 preferences
 * Rows of the earlier layout (objects with .sbml text, one kv row per key) are converted when the bag opens.
 * In memory a record is { id, kind, name, o (the object), slot, hidden, broken, t }. */
(function (root) {
  'use strict';
  const C = root.SBCcws, { $, esc } = WM;
  const W = root.WSPC;
  const DB_NAME = 'ccws@' + (W.INST || 'root');
  let db = null;
  const req = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  const tx = (store, mode) => db.transaction(store, mode || 'readonly').objectStore(store);

  const Bag = root.CCWSBag = {
    items: new Map(), // id -> record (cache of the objects store)
    kvs: new Map(),
    listeners: [],
    async init() {
      db = await new Promise((ok, no) => {
        const r = indexedDB.open(DB_NAME, 1);
        r.onupgradeneeded = () => { const d = r.result; d.createObjectStore('objects', { keyPath: 'id' }); d.createObjectStore('kv', { keyPath: 'k' }); };
        r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
      });
      const rows = await req(tx('objects').getAll()), old = [];
      for (const row of rows) {
        try {
          if (row.skbd != null) { const { object, bag } = C.decodeSkbd(row.skbd); Bag.items.set(object.id, record(object, bag || {})); }
          else if (row.sbml != null) { const o = C.decode(row.sbml); Bag.items.set(o.id, record(o, row)); old.push(o.id); } // earlier layout
        } catch (e) { console.warn('ccws bag: unreadable object', row.id, e.message); }
      }
      let migrate = false;
      for (const x of await req(tx('kv').getAll())) {
        if (x.k === 'player') { try { const p = C.decodePlayer(x.skbd).player; for (const k in p) Bag.kvs.set(k, p[k]); } catch (e) { console.warn('ccws bag: unreadable player data', e.message); } }
        else if (!Bag.kvs.has(x.k)) { Bag.kvs.set(x.k, x.v); migrate = true; } // earlier layout: one row per key
      }
      for (const id of old) await writeRec(Bag.items.get(id));
      if (migrate) { await writePlayer(); const st = tx('kv', 'readwrite'); for (const x of await req(st.getAllKeys())) if (x !== 'player') st.delete(x); }
    },
    changed() { for (const fn of Bag.listeners) try { fn(); } catch (e) { console.error(e); } },
    kv(k, def) { return Bag.kvs.has(k) ? Bag.kvs.get(k) : def; },
    async setKv(k, v) { Bag.kvs.set(k, v); await writePlayer(); },
    /** a copy of the object of a record (callers change it and put it back) */
    obj(id) { const r = Bag.items.get(id); return r ? JSON.parse(JSON.stringify(r.o)) : null; },
    /** the object as .sbml (what the server keeps when it is placed) */
    sbml(id) { const r = Bag.items.get(id); return r ? C.encode(r.o) : null; },
    /** store an object; keeps its place in the bag unless extra gives one */
    async put(o, extra) {
      const old = Bag.items.get(o.id) || {};
      const copy = JSON.parse(JSON.stringify(o)); delete copy.floor; delete copy.x;
      const rec = record(copy, Object.assign({ slot: null, hidden: false, broken: false }, old, extra || {}, { t: Date.now() }));
      await writeRec(rec);
      Bag.items.set(rec.id, rec); Bag.changed();
      return rec;
    },
    /** change a record's place in the bag (slot, hidden, broken) */
    async update(id, patch) { const rec = Object.assign({}, Bag.items.get(id), patch); await writeRec(rec); Bag.items.set(id, rec); Bag.changed(); return rec; },
    async del(id) { await req(tx('objects', 'readwrite').delete(id)); Bag.items.delete(id); Bag.changed(); },
    visible() { return [...Bag.items.values()].filter(r => !r.hidden); },
    inBag() { return Bag.visible().filter(r => !r.slot).sort((a, b) => a.t - b.t); },
    inSlot(n) { return Bag.visible().find(r => r.slot === n) || null; },
    /** where a new object goes: the held pocket when it is empty, else the bag */
    landing() { const n = Bag.kv('hand', 0); return n && !Bag.inSlot(n) ? n : null; },
    /** a new object taken out of the bag (a tool or an item) */
    async make(kind, name, data) {
      const o = { id: C.newId(), kind, name: name || C.KINDS[kind].label, by: W.INST || 'root', created: Date.now(), code: '0', data: data || {} };
      if (kind === 'textpad') o.text = { ext: 'txt', body: '' };
      return Bag.put(o, { slot: Bag.landing() });
    },
    /** all player data as one .skbd document (a backup: the bag with every object, and the player settings) */
    exportAll() {
      return C.encodePlayer({ instance: W.INST || 'root', player: Object.fromEntries(Bag.kvs), objects: [...Bag.items.values()].filter(r => !r.hidden).map(r => ({ object: r.o, bag: r })) });
    },
    /** replace all player data with a backup document (objects on their way to or from the map stay) */
    async importAll(text) {
      const p = C.decodePlayer(text);
      if (!p.objects) throw new Error(_t('이 파일에는 가방이 없습니다 (ccws-player 백업 파일이 아님)'));
      for (const r of [...Bag.items.values()]) if (!r.hidden) await Bag.del(r.id);
      for (const x of p.objects) {
        if (Bag.items.has(x.object.id)) x.object.id = C.newId();
        const rec = record(x.object, Object.assign({}, x.bag || {}, { hidden: false }));
        await writeRec(rec); Bag.items.set(rec.id, rec);
      }
      Bag.kvs.clear(); for (const k in p.player) Bag.kvs.set(k, p.player[k]);
      await writePlayer(); Bag.changed();
      return p.objects.length;
    },
  };
  function record(o, b) { return { id: o.id, kind: o.kind, name: o.name, o, slot: b.slot || null, hidden: !!b.hidden, broken: !!b.broken, t: +b.t || Date.now() }; }
  const writeRec = rec => req(tx('objects', 'readwrite').put({ id: rec.id, skbd: C.encodeSkbd(rec.o, rec) }));
  const writePlayer = () => req(tx('kv', 'readwrite').put({ k: 'player', skbd: C.encodePlayer({ instance: W.INST || 'root', player: Object.fromEntries(Bag.kvs) }) }));

  function download(text, name) { const a = $('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }

  /* ---------------- pocket bar (HUD) ---------------- */
  function drawPockets() {
    const bar = document.getElementById('pockets'); if (!bar) return;
    const hand = Bag.kv('hand', 0);
    bar.innerHTML = '';
    for (let n = 1; n <= 10; n++) {
      const k = n % 10, rec = k ? Bag.inSlot(k) : null;
      const el = $('div', 'pk' + (hand === k ? ' sel' : '') + (k ? '' : ' empty-hand'), `<span class="n">${k}</span>${k ? (rec ? esc(C.KINDS[rec.kind].icon) : '') : '✋'}<span class="nm">${k ? (rec ? esc(rec.name) : '') : _t('빈 손')}</span>`);
      el.title = k ? (rec ? `${k}: ${rec.name} (${C.KINDS[rec.kind].label})` : _t('{0}: 비어 있음', k)) : _t('0: 빈 손');
      el.onclick = () => { Bag.hold(k); if (Bag.win && rec) Bag.show(rec.id); };
      bar.append(el);
    }
  }
  Bag.hold = n => { Bag.setKv('hand', n); drawPockets(); if (root.CCWS) root.CCWS.handChanged(); };
  Bag.held = () => { const n = Bag.kv('hand', 0); return n ? Bag.inSlot(n) : null; };
  Bag.listeners.push(drawPockets);
  Bag.drawPockets = drawPockets;

  /* ---------------- the bag window: tile space (pockets, bag, take out) + detail space ----------------
   * The detail space folds into a narrow strip (»/«, kept as player data 'bagFolded'; on a narrow screen it starts
   * folded) so the tiles get the whole window; the strip names the chosen object and opens the space again. */
  const MAKE = ['calc', 'convert', 'sketch', 'textpad', 'mirror', 'note', 'lantern', 'crate'];
  Bag.open = function () {
    if (Bag.win && Bag.win.el.isConnected) { WM.focus(Bag.win); return Bag.win; }
    const win = Bag.win = WM.open({ title: _t('가방'), icon: '🎒', width: Math.min(820, innerWidth - 40), height: Math.min(560, innerHeight - 110), onClose: () => { Bag.win = null; } });
    win.body.innerHTML = '<div class="bag"><div class="bag-tiles"></div><div class="bag-side"><button type="button" class="bag-fold"></button><div class="bag-detail"></div></div></div>';
    const tiles = win.body.querySelector('.bag-tiles'), bagEl = win.body.querySelector('.bag'), fold = win.body.querySelector('.bag-fold');
    let sel = null;
    const drawFold = () => {
      const folded = Bag.kv('bagFolded', innerWidth < 640), rec = sel && Bag.items.get(sel);
      bagEl.classList.toggle('folded', folded);
      fold.innerHTML = folded ? `<span class="arrow">«</span><span class="lbl">${_t('정보{0}', rec && !rec.hidden ? ` · ${esc(C.KINDS[rec.kind].icon)} ${esc(rec.name)}` : '')}</span>` : '<span class="arrow">»</span>';
      fold.title = folded ? _t('정보 패널 펼치기') : _t('정보 패널 접기 (타일 공간을 넓게)');
      fold.setAttribute('aria-expanded', String(!folded));
    };
    fold.onclick = () => { Bag.setKv('bagFolded', !bagEl.classList.contains('folded')); drawFold(); };
    const tile = (rec, extra) => {
      const t = $('div', 'tile' + (rec && rec.id === sel ? ' sel' : '') + (rec && rec.broken ? ' broken' : ''), rec ? `${esc(C.KINDS[rec.kind].icon)}<span class="nm">${esc(rec.name)}</span>${rec.slot ? `<span class="slot">${rec.slot}</span>` : ''}${rec.broken ? '<span class="crack">⚡</span>' : ''}` : '');
      if (rec) { t.title = `${rec.name} — ${rec.broken ? _t('깨진 거울') : C.KINDS[rec.kind].label}`; t.onclick = () => Bag.show(rec.id); }
      Object.assign(t, extra || {});
      return t;
    };
    const draw = () => {
      if (!win.el.isConnected) return;
      tiles.innerHTML = '';
      tiles.append($('h4', '', _t('주머니 (1-9)')));
      const pg = $('div', 'bag-grid');
      for (let n = 1; n <= 9; n++) { const r = Bag.inSlot(n); const t = r ? tile(r) : $('div', 'tile ghost', `<span class="slot">${n}</span>`); pg.append(t); }
      tiles.append(pg);
      const list = Bag.inBag();
      tiles.append($('h4', '', _t('가방 — {0}개', list.length)));
      const bg = $('div', 'bag-grid');
      for (const r of list) bg.append(tile(r));
      if (!list.length) bg.append($('div', 'muted', _t('비어 있습니다. 아래에서 도구를 꺼내 보세요.')));
      tiles.append(bg);
      tiles.append($('h4', '', _t('도구 꺼내기')));
      const mg = $('div', 'bag-grid');
      for (const k of MAKE) {
        const t = $('div', 'tile new', `${esc(C.KINDS[k].icon)}<span class="nm">${esc(C.KINDS[k].label)}</span>`);
        t.title = _t('새 {0}: {1}', C.KINDS[k].label, C.KINDS[k].desc);
        t.onclick = async () => { const r = await Bag.make(k); root.CCWS.progress('make'); Bag.show(r.id); root.CCWS.toast(_t('{0}을(를) 꺼냈습니다{1}', C.KINDS[k].label, r.slot ? (' — ' + _t('주머니 {0}에 들었습니다', r.slot)) : '')); };
        mg.append(t);
      }
      tiles.append(mg);
      if (imp) tiles.append(imp);
      detail();
    };
    const detail = () => {
      drawFold();
      const box = win.body.querySelector('.bag-detail'), rec = sel && Bag.items.get(sel);
      if (!rec || rec.hidden) { box.innerHTML = `<p class="muted">${_t('오브젝트를 고르면 설명과 할 수 있는 일이 여기에 나옵니다.')}</p><p class="muted">${_t('주머니에 든 오브젝트는 숫자키로 손에 들고, {0}로 바닥에 놓고, {1}로 씁니다.', '<b>d</b>', '<b>f</b>')}</p>`; return; }
      const K = C.KINDS[rec.kind];
      const o = rec.o;
      const facts = [K.label, rec.slot ? _t('주머니 {0}', rec.slot) : _t('가방'), o && o.created ? new Date(o.created).toLocaleDateString() : '', o ? _t('상태 {0}', o.code) : '',
        o && o.canvases ? _t('캔버스 {0}개', o.canvases.length) : '', o && o.text ? _t('텍스트 {0}자', o.text.body.length) : '', o && o.kind === 'mirror' ? (rec.broken ? _t('깨짐 — 채널이 사라졌습니다') : o.channel ? _t('채널 {0} 참조', o.channel.id) : _t('채널은 처음 쓸 때 열립니다')) : ''].filter(Boolean);
      box.innerHTML = `<div class="big${rec.broken ? ' broken' : ''}">${esc(K.icon)}</div><h3>${rec.broken ? (_t('깨진 거울') + ' · ') : ''}${esc(rec.name)}</h3><div class="muted" style="text-align:center">${facts.map(esc).join(' · ')}</div><p style="margin:2px 0">${esc(K.desc)}</p><div class="acts"></div>`;
      const acts = box.querySelector('.acts');
      const A = (label, fn, title) => { const b = $('button', 'btn', esc(label)); if (title) b.title = title; b.onclick = async () => { try { await fn(); } catch (e) { root.CCWS.toast(e.message, 5000); } }; acts.append(b); return b; };
      if (rec.broken) A(('💥 ' + _t('파괴하기')), async () => { if (confirm(_t('깨진 거울 {0}을(를) 파괴할까요? 영구히 사라집니다.', rec.name))) { await root.CCWSUse.destroy(rec.id, 'bag'); sel = null; draw(); } }, _t('가리키던 채널이 사라진 거울: 파괴(삭제)합니다'));
      else if (K.tool) A(('▶ ' + _t('사용하기 (f)')), () => root.CCWSUse.useBag(rec.id));
      A(('✋ ' + _t('손에 들기')), () => { if (!rec.slot) { const n = Bag.landing() || firstFree(); if (!n) throw new Error(_t('빈 주머니가 없습니다')); return Bag.update(rec.id, { slot: n }).then(() => Bag.hold(n)); } Bag.hold(rec.slot); }, _t('주머니에 넣고 그 칸을 손에 듭니다'));
      const slots = $('div', 'slots');
      for (let n = 1; n <= 9; n++) { const b = $('button', 'btn', String(n)); b.title = _t('주머니 {0}에 넣기', n); b.onclick = () => toSlot(rec, n); if (rec.slot === n) b.disabled = true; slots.append(b); }
      acts.append($('div', 'muted', _t('주머니 칸으로 옮기기')), slots);
      if (rec.slot) A(('🎒 ' + _t('가방에 넣기')), () => Bag.update(rec.id, { slot: null }));
      if (rec.kind === 'mirror' && !rec.broken) A(('◇ ' + _t('거울 조각 만들기')), () => root.CCWSUse.makeShard(rec.id), _t('맵에 놓아 다른 사람을 이 거울의 채널에 초대합니다'));
      A(('✎ ' + _t('이름 바꾸기')), async () => {
        const v = await W.ask(_t('이름 바꾸기'), _t('새 이름 (1-40자)'), rec.name); if (!v || !v.trim()) return;
        const ob = Bag.obj(rec.id); ob.name = v.trim(); await Bag.put(ob);
      });
      A(('⇩ .' + _t('skbd로 내보내기')), () => download(C.encodeSkbd(rec.o), `${rec.name}.skbd`));
      A(('🗑 ' + _t('버리기')), async () => { if (confirm(_t('{0}을(를) 버릴까요? 가방에서 영구히 사라집니다.', rec.name))) { await Bag.del(rec.id); sel = null; draw(); } });
    };
    const firstFree = () => { for (let n = 1; n <= 9; n++) if (!Bag.inSlot(n)) return n; return null; };
    async function toSlot(rec, n) {
      const other = Bag.inSlot(n);
      if (other && other.id !== rec.id) await Bag.update(other.id, { slot: rec.slot || null }); // swap
      await Bag.update(rec.id, { slot: n });
    }
    Bag.show = id => { sel = id; draw(); };
    const pick = (accept, fn) => { const f = $('input'); f.type = 'file'; f.accept = accept; f.onchange = async () => { try { await fn(await f.files[0].text()); } catch (e) { root.CCWS.toast((_t('가져오지 못했습니다') + ': ') + e.message, 5000); } }; f.click(); };
    const imp = $('div', 'bag-io');
    const io = (label, title, fn) => { const b = $('button', 'btn', esc(label)); b.title = title; b.onclick = fn; imp.append(b); };
    io(('⇧ ' + _t('오브젝트 가져오기')), _t('오브젝트 문서(.skbd, 또는 예전의 .sbml)를 가방에 넣습니다'), () => pick('.skbd,.sbml,application/json,application/xml', async t => {
      const o = C.decodeAny(t); if (Bag.items.has(o.id)) o.id = C.newId(); delete o.floor; delete o.x; const r = await Bag.put(o, { slot: null }); Bag.show(r.id);
    }));
    io(('⇩ ' + _t('플레이어 데이터 내보내기')), _t('가방의 모든 오브젝트와 주머니·아바타·설정을 .skbd 파일 하나로 저장합니다'), () => download(Bag.exportAll(), `ccws-player-${W.INST || 'root'}.skbd`));
    io(('⇧ ' + _t('플레이어 데이터 가져오기')), _t('내보낸 .skbd 파일로 가방·주머니·설정을 바꿉니다'), () => pick('.skbd,application/json', async t => {
      C.decodePlayer(t); // check before asking
      if (!confirm(_t('지금 가방의 오브젝트와 주머니·설정을 이 파일의 내용으로 바꿀까요? 지금 가방에 있는 것은 사라집니다.'))) return;
      const n = await Bag.importAll(t); sel = null; draw(); root.CCWS.toast(_t('플레이어 데이터를 가져왔습니다 — 오브젝트 {0}개', n));
    }));
    const l = () => draw();
    Bag.listeners.push(l);
    const prev = win.onClose; win.onClose = () => { Bag.listeners = Bag.listeners.filter(x => x !== l); return prev && prev(); };
    draw();
    root.CCWSUse.checkMirrors(); // mirrors whose channel is gone show as broken
    root.CCWS.progress('bag');
    return win;
  };
})(window);
