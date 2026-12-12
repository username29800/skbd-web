/* ccws-web: the bag (unlimited inventory and personal storage; tools are taken out of it) and the pockets (slots 1-9 for
 * the number keys, 0 = the empty hand). Both live only in this browser (IndexedDB "ccws@<instance>"): an object goes to
 * the server only when it is placed on the map, and leaves the bag then.
 *   objects store: { id, kind, name, sbml, slot (null = bag, 1-9 = pocket), hidden (on its way to or from the map), t }
 *   kv store:      avatar position, pocket selection, tutorial progress, preferences, wspc app data (W.load / W.save) */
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
      for (const rec of await req(tx('objects').getAll())) Bag.items.set(rec.id, rec);
      for (const x of await req(tx('kv').getAll())) Bag.kvs.set(x.k, x.v);
    },
    changed() { for (const fn of Bag.listeners) try { fn(); } catch (e) { console.error(e); } },
    kv(k, def) { return Bag.kvs.has(k) ? Bag.kvs.get(k) : def; },
    async setKv(k, v) { Bag.kvs.set(k, v); await req(tx('kv', 'readwrite').put({ k, v })); },
    /** the decoded object of a record */
    obj(id) { const r = Bag.items.get(id); return r ? C.decode(r.sbml) : null; },
    /** store an object (decoded form); keeps its slot unless given */
    async put(o, extra) {
      const old = Bag.items.get(o.id) || {};
      const copy = Object.assign({}, o); delete copy.floor; delete copy.x;
      const rec = Object.assign({ slot: null, hidden: false }, old, { id: o.id, kind: o.kind, name: o.name, sbml: C.encode(copy), t: Date.now() }, extra || {});
      await req(tx('objects', 'readwrite').put(rec));
      Bag.items.set(rec.id, rec); Bag.changed();
      return rec;
    },
    async update(id, patch) { const rec = Object.assign({}, Bag.items.get(id), patch); await req(tx('objects', 'readwrite').put(rec)); Bag.items.set(id, rec); Bag.changed(); return rec; },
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
  };

  /* ---------------- pocket bar (HUD) ---------------- */
  function drawPockets() {
    const bar = document.getElementById('pockets'); if (!bar) return;
    const hand = Bag.kv('hand', 0);
    bar.innerHTML = '';
    for (let n = 1; n <= 10; n++) {
      const k = n % 10, rec = k ? Bag.inSlot(k) : null;
      const el = $('div', 'pk' + (hand === k ? ' sel' : '') + (k ? '' : ' empty-hand'), `<span class="n">${k}</span>${k ? (rec ? esc(C.KINDS[rec.kind].icon) : '') : '✋'}<span class="nm">${k ? (rec ? esc(rec.name) : '') : '빈 손'}</span>`);
      el.title = k ? (rec ? `${k}: ${rec.name} (${C.KINDS[rec.kind].label})` : `${k}: 비어 있음`) : '0: 빈 손';
      el.onclick = () => { Bag.hold(k); if (Bag.win && rec) Bag.show(rec.id); };
      bar.append(el);
    }
  }
  Bag.hold = n => { Bag.setKv('hand', n); drawPockets(); if (root.CCWS) root.CCWS.handChanged(); };
  Bag.held = () => { const n = Bag.kv('hand', 0); return n ? Bag.inSlot(n) : null; };
  Bag.listeners.push(drawPockets);
  Bag.drawPockets = drawPockets;

  /* ---------------- the bag window: tile space (pockets, bag, take out) + detail space ---------------- */
  const MAKE = ['calc', 'convert', 'sketch', 'textpad', 'mirror', 'note', 'lantern', 'crate'];
  Bag.open = function () {
    if (Bag.win && Bag.win.el.isConnected) { WM.focus(Bag.win); return Bag.win; }
    const win = Bag.win = WM.open({ title: '가방', icon: '🎒', width: Math.min(820, innerWidth - 40), height: Math.min(560, innerHeight - 110), onClose: () => { Bag.win = null; } });
    win.body.innerHTML = '<div class="bag"><div class="bag-tiles"></div><div class="bag-detail"></div></div>';
    const tiles = win.body.querySelector('.bag-tiles');
    let sel = null;
    const tile = (rec, extra) => {
      const t = $('div', 'tile' + (rec && rec.id === sel ? ' sel' : '') + (rec && rec.broken ? ' broken' : ''), rec ? `${esc(C.KINDS[rec.kind].icon)}<span class="nm">${esc(rec.name)}</span>${rec.slot ? `<span class="slot">${rec.slot}</span>` : ''}${rec.broken ? '<span class="crack">⚡</span>' : ''}` : '');
      if (rec) { t.title = `${rec.name} — ${rec.broken ? '깨진 거울' : C.KINDS[rec.kind].label}`; t.onclick = () => Bag.show(rec.id); }
      Object.assign(t, extra || {});
      return t;
    };
    const draw = () => {
      if (!win.el.isConnected) return;
      tiles.innerHTML = '';
      tiles.append($('h4', '', '주머니 (1-9)'));
      const pg = $('div', 'bag-grid');
      for (let n = 1; n <= 9; n++) { const r = Bag.inSlot(n); const t = r ? tile(r) : $('div', 'tile ghost', `<span class="slot">${n}</span>`); pg.append(t); }
      tiles.append(pg);
      const list = Bag.inBag();
      tiles.append($('h4', '', `가방 — ${list.length}개`));
      const bg = $('div', 'bag-grid');
      for (const r of list) bg.append(tile(r));
      if (!list.length) bg.append($('div', 'muted', '비어 있습니다. 아래에서 도구를 꺼내 보세요.'));
      tiles.append(bg);
      tiles.append($('h4', '', '도구 꺼내기'));
      const mg = $('div', 'bag-grid');
      for (const k of MAKE) {
        const t = $('div', 'tile new', `${esc(C.KINDS[k].icon)}<span class="nm">${esc(C.KINDS[k].label)}</span>`);
        t.title = `새 ${C.KINDS[k].label}: ${C.KINDS[k].desc}`;
        t.onclick = async () => { const r = await Bag.make(k); root.CCWS.progress('make'); Bag.show(r.id); root.CCWS.toast(`${C.KINDS[k].label}을(를) 꺼냈습니다${r.slot ? ` — 주머니 ${r.slot}에 들었습니다` : ''}`); };
        mg.append(t);
      }
      tiles.append(mg);
      if (imp) tiles.append(imp);
      detail();
    };
    const detail = () => {
      const box = win.body.querySelector('.bag-detail'), rec = sel && Bag.items.get(sel);
      if (!rec || rec.hidden) { box.innerHTML = '<p class="muted">오브젝트를 고르면 설명과 할 수 있는 일이 여기에 나옵니다.</p><p class="muted">주머니에 든 오브젝트는 숫자키로 손에 들고, <b>d</b>로 바닥에 놓고, <b>f</b>로 씁니다.</p>'; return; }
      const K = C.KINDS[rec.kind];
      let o = null; try { o = C.decode(rec.sbml); } catch (e) { /* broken */ }
      const facts = [K.label, rec.slot ? `주머니 ${rec.slot}` : '가방', o && o.created ? new Date(o.created).toLocaleDateString() : '', o ? `상태 ${o.code}` : '',
        o && o.canvases ? `캔버스 ${o.canvases.length}개` : '', o && o.text ? `텍스트 ${o.text.body.length}자` : '', o && o.kind === 'mirror' ? (rec.broken ? '깨짐 — 채널이 사라졌습니다' : o.channel ? `채널 ${o.channel.id} 참조` : '채널은 처음 쓸 때 열립니다') : ''].filter(Boolean);
      box.innerHTML = `<div class="big${rec.broken ? ' broken' : ''}">${esc(K.icon)}</div><h3>${rec.broken ? '깨진 거울 · ' : ''}${esc(rec.name)}</h3><div class="muted" style="text-align:center">${facts.map(esc).join(' · ')}</div><p style="margin:2px 0">${esc(K.desc)}</p><div class="acts"></div>`;
      const acts = box.querySelector('.acts');
      const A = (label, fn, title) => { const b = $('button', 'btn', esc(label)); if (title) b.title = title; b.onclick = async () => { try { await fn(); } catch (e) { root.CCWS.toast(e.message, 5000); } }; acts.append(b); return b; };
      if (rec.broken) A('💥 파괴하기', async () => { if (confirm(`깨진 거울 ${rec.name}을(를) 파괴할까요? 영구히 사라집니다.`)) { await root.CCWSUse.destroy(rec.id, 'bag'); sel = null; draw(); } }, '가리키던 채널이 사라진 거울: 파괴(삭제)합니다');
      else if (K.tool) A('▶ 사용하기 (f)', () => root.CCWSUse.useBag(rec.id));
      A('✋ 손에 들기', () => { if (!rec.slot) { const n = Bag.landing() || firstFree(); if (!n) throw new Error('빈 주머니가 없습니다'); return Bag.update(rec.id, { slot: n }).then(() => Bag.hold(n)); } Bag.hold(rec.slot); }, '주머니에 넣고 그 칸을 손에 듭니다');
      const slots = $('div', 'slots');
      for (let n = 1; n <= 9; n++) { const b = $('button', 'btn', String(n)); b.title = `주머니 ${n}에 넣기`; b.onclick = () => toSlot(rec, n); if (rec.slot === n) b.disabled = true; slots.append(b); }
      acts.append($('div', 'muted', '주머니 칸으로 옮기기'), slots);
      if (rec.slot) A('🎒 가방에 넣기', () => Bag.update(rec.id, { slot: null }));
      if (rec.kind === 'mirror' && !rec.broken) A('◇ 거울 조각 만들기', () => root.CCWSUse.makeShard(rec.id), '맵에 놓아 다른 사람을 이 거울의 채널에 초대합니다');
      A('✎ 이름 바꾸기', async () => {
        const v = await W.ask('이름 바꾸기', '새 이름 (1-40자)', rec.name); if (!v || !v.trim()) return;
        const ob = Bag.obj(rec.id); ob.name = v.trim(); await Bag.put(ob);
      });
      A('⇩ .sbml로 내보내기', () => { const a = $('a'); a.href = URL.createObjectURL(new Blob([rec.sbml], { type: 'application/xml' })); a.download = `${rec.name}.sbml`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); });
      A('🗑 버리기', async () => { if (confirm(`${rec.name}을(를) 버릴까요? 가방에서 영구히 사라집니다.`)) { await Bag.del(rec.id); sel = null; draw(); } });
    };
    const firstFree = () => { for (let n = 1; n <= 9; n++) if (!Bag.inSlot(n)) return n; return null; };
    async function toSlot(rec, n) {
      const other = Bag.inSlot(n);
      if (other && other.id !== rec.id) await Bag.update(other.id, { slot: rec.slot || null }); // swap
      await Bag.update(rec.id, { slot: n });
    }
    Bag.show = id => { sel = id; draw(); };
    let imp = null;
    imp = $('button', 'btn', '⇧ .sbml 가져오기'); imp.title = 'import an object document into the bag';
    imp.onclick = () => {
      const f = $('input'); f.type = 'file'; f.accept = '.sbml,application/xml';
      f.onchange = async () => { try { const o = C.decode(await f.files[0].text()); if (Bag.items.has(o.id)) o.id = C.newId(); delete o.floor; delete o.x; const r = await Bag.put(o); Bag.show(r.id); } catch (e) { root.CCWS.toast('가져오지 못했습니다: ' + e.message, 5000); } };
      f.click();
    };
    const l = () => draw();
    Bag.listeners.push(l);
    const prev = win.onClose; win.onClose = () => { Bag.listeners = Bag.listeners.filter(x => x !== l); return prev && prev(); };
    draw();
    root.CCWSUse.checkMirrors(); // mirrors whose channel is gone show as broken
    root.CCWS.progress('bag');
    return win;
  };
})(window);
