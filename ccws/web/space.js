/* ccws-web: the world — a side-scrolling castle drawn as pixel art, the avatar (kept only in this browser: never sent to
 * the server), floors and the elevator, input, and start-up.
 *
 * Keys: ← → / h l walk (Shift: run) · ↑ / k jump (lying: get up) · ↓ / j lie down / get up · f use what is in front
 * (an object on the map or a MapObj), else the object in the hand · Shift+F pick up the object in front · d put the
 * object in the hand on the floor · t throw the throwable in the hand · b bag · 1-9 hold a pocket · 0 empty hand ·
 * Esc close the top popup. An extended floor has an upper deck: f at the ladder (next to the elevator) climbs it.
 * Decorations (bought in the shop) move: Shift+F in front of one starts moving it, d sets it down in front of the
 * avatar (on the level it stands on), Esc cancels — only its place on the map changes, the bag is not involved.
 * Elevator (its own space): ↑↓ / k j choose a floor · f / Enter go there, or step out on the floor it stands at (only
 * where the instance may enter) · ← → / h l / Esc step out. */
(function (root) {
  'use strict';
  const C = root.SBCcws, W = root.WSPC, Bag = root.CCWSBag, Use = root.CCWSUse, Boards = root.CCWSBoards, { $, esc } = WM;
  const cv = document.getElementById('world'), g = cv.getContext('2d');
  const api = (m, p, b) => W.api(m, p, b);
  const RANGE = 22, WALK = 80, RUN = 150, JUMP = 175, GRAV = 520;

  const G = root.CCWS = {
    space: null, n: 1, objects: [], torchesOff: new Set(), busy: false,
    A: { x: 520, y: 0, vy: 0, dir: 1, lying: false, phase: 0, moving: false, level: 0 },
    flights: [], seenThrows: new Set(), clockOff: 0, // throws seen flying (replayed when younger than 15 s)
    relocating: null, // the decoration being moved (Shift+F … d), or null
    elev: null, // { at, sel, move: { from, to, t0, dur } | null, doors (0 closed .. 1 open) }
    keys: new Set(), near: null, cam: 0, S: 3, VW: 0, VH: 0, GY: 0, t: 0,
  };
  const floor = () => G.space.floors.find(f => f.n === G.n) || G.space.floors[0];
  /** the ground line of a level: 0 = the floor, 1 = the upper deck of an extended floor */
  const gyOf = lvl => G.GY - (lvl ? C.DECK_H : 0);
  /** the upper deck runs from just left of the ladder to the far wall */
  const deckX0 = f => { const el = f.mapobjs.find(o => o.kind === 'elevator'); return (el ? el.x : C.ELEVATOR_X) + C.LADDER_DX - 16; };

  /* ---------------- small helpers ---------------- */
  G.toast = (msg, ms) => {
    let t = document.getElementById('toast-ccws');
    if (!t) { t = $('div'); t.id = 'toast-ccws'; document.body.append(t); }
    t.textContent = msg; t.hidden = false;
    clearTimeout(G.toastT); G.toastT = setTimeout(() => { t.hidden = true; }, ms || 3000);
  };
  G.progress = step => {
    const done = Object.assign({}, Bag.kv('tutorial', {}));
    if (done[step]) return;
    done[step] = true; Bag.setKv('tutorial', done);
    const s = Use.TUTORIAL.find(x => x[0] === step);
    if (s) G.toast(('✓ ' + _t('튜토리얼') + ': ') + s[1], 2200);
    if (Use.boardWin && Use.boardWin.el.isConnected) Use.boardWin.redraw();
  };
  G.handChanged = () => G.progress('hold');
  const hash = s => { let h = 2166136261; for (const ch of String(s)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return h >>> 0; };
  const rnd = (a, b) => (hash(a * 7919 + b * 104729) % 1000) / 1000;

  /* ---------------- floors and objects ---------------- */
  G.refresh = async () => {
    try { const r = await api('GET', `/ccws/api/floors/${G.n}`); if (r.n === G.n) { G.objects = r.objects; G.clockOff = Date.now() - r.now; for (const th of r.throws || []) G.thrown(th); } }
    catch (e) { if (e.status === 403) { G.toast(_t('이 층에 머물 권한이 사라졌습니다 — 로비로 돌아갑니다'), 4000); goFloor(1, null); } }
  };
  async function reloadSpace() {
    try {
      const sp = await api('GET', '/ccws/api/space');
      for (const f of sp.floors || []) { f.name = C.shownName(f.name); for (const o of f.mapobjs || []) if (o.name) o.name = C.shownName(o.name); }
      G.space = sp; W.info = { me: G.space.me };
    } catch (e) { /* keep the last */ }
  }
  function goFloor(n, x) {
    G.n = n; G.objects = [];
    const f = floor(), el = f.mapobjs.find(o => o.kind === 'elevator');
    G.A.x = x != null ? x : el ? el.x : 200; G.A.y = 0; G.A.vy = 0; G.A.lying = false; G.A.level = 0;
    G.flights = []; Boards.sound.stop(); G.relocating = null; // the gramophone plays on its floor only
    G.refresh(); saveAvatar(); drawHud();
  }
  const saveAvatar = () => { clearTimeout(G.saveT); G.saveT = setTimeout(() => Bag.setKv('avatar', { floor: G.n, x: Math.round(G.A.x), level: G.A.level || 0 }), 400); };
  /** a throw the server recorded: fly it when it is younger than 15 s (from the start), else it just lies where it fell */
  G.thrown = th => {
    if (!th || G.seenThrows.has(th.id + ':' + th.t)) return;
    G.seenThrows.add(th.id + ':' + th.t);
    if (th.floor !== G.n || (Date.now() - G.clockOff) - th.t >= 15000) return;
    G.flights.push({ th, f: C.flight(th), t0: performance.now() });
  };

  /* ---------------- elevator: an independent space ---------------- */
  let elevEl = null;
  function enterElevator() {
    const fl = G.space.floors;
    G.elev = { at: G.n, sel: fl.findIndex(f => f.n === G.n), move: null, doors: 1 };
    G.A.lying = false; G.near = null; bubble.hidden = true;
    elevEl = $('div'); elevEl.id = 'elev';
    Object.assign(elevEl.style, { position: 'fixed', right: '8%', top: '50%', transform: 'translateY(-50%)', zIndex: 15, minWidth: '230px', maxHeight: '70vh', overflow: 'auto',
      background: 'linear-gradient(#3b2a1a,#22180e)', border: '3px solid #c08a2e', borderRadius: '8px', padding: '10px 12px', color: '#f3e2b8', boxShadow: '0 10px 30px rgba(0,0,0,.6)' });
    document.body.append(elevEl);
    drawElev(); drawHud(); G.progress('elevator');
  }
  function drawElev() {
    if (!elevEl) return;
    const fl = G.space.floors, e = G.elev, moving = !!e.move;
    elevEl.innerHTML = `<div style="font-weight:700;margin-bottom:6px">🛗 ${_t('엘리베이터 — {0}', moving ? (_t('이동 중') + '…') : _t('{0}층', e.at))}</div>` + fl.slice().reverse().map(f => {
      const i = fl.indexOf(f), sel = i === e.sel, here = f.n === e.at;
      return `<div data-i="${i}" style="padding:4px 8px;margin:2px 0;border-radius:5px;cursor:pointer;display:flex;gap:8px;align-items:center;${sel ? 'background:#c08a2e;color:#22180e;font-weight:700' : 'background:rgba(255,255,255,.05)'}">
        <span style="width:2.2em;text-align:right;font-family:ui-monospace,monospace">${f.n}</span><span style="flex:1">${esc(f.name)}</span>${f.enter ? '' : '🔒'}${here ? ' ◀' : ''}</div>`;
    }).join('') + `<div style="font-size:11px;opacity:.8;margin-top:8px">↑↓ / ${_t('k j 층 고르기 · f 이동 / 내리기 · ← → / Esc 내리기')}<br>🔒 ${_t('인스턴스 인덱스에 없는 층: 문이 열려도 내릴 수 없습니다')}</div>`;
    for (const r of elevEl.querySelectorAll('[data-i]')) r.onclick = () => { if (G.elev.move) return; G.elev.sel = +r.dataset.i; drawElev(); elevGo(); };
  }
  function elevGo() {
    const e = G.elev, f = G.space.floors[e.sel];
    if (e.move) return;
    if (f.n !== e.at) { e.move = { from: e.at, to: f.n, t0: performance.now(), dur: Math.min(3200, 900 + 260 * Math.abs(f.n - e.at)) }; drawElev(); return; }
    elevExit();
  }
  function elevExit() {
    const e = G.elev, f = G.space.floors.find(x => x.n === e.at);
    if (e.move) return;
    if (!f.enter) { G.toast(_t('{0}층 ({1})에 들어갈 권한이 없습니다 — 다른 층을 고르세요', f.n, f.name), 3500); return; }
    G.elev = null; if (elevEl) { elevEl.remove(); elevEl = null; }
    if (f.n !== G.n) goFloor(f.n, null); else { const el = floor().mapobjs.find(o => o.kind === 'elevator'); if (el) G.A.x = el.x; drawHud(); }
  }

  /* ---------------- input ---------------- */
  const typing = e => e.target && e.target.closest && (e.target.closest('input, textarea, select, [contenteditable="true"]') || (e.target.closest('.win') && e.target !== document.body));
  addEventListener('keydown', e => {
    if (typing(e) || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key;
    if (k === 'Escape' && G.relocating) { G.relocating = null; G.toast(_t('옮기기를 취소했습니다'), 1500); e.preventDefault(); return; }
    if (k === 'Escape') { const top = WM.focused; if (top && top.el.isConnected) { WM.close(top); e.preventDefault(); return; } if (G.elev) { elevExit(); e.preventDefault(); } return; }
    if (G.elev) { elevKey(k); e.preventDefault(); return; }
    if (/^[0-9]$/.test(k)) { Bag.hold(+k); e.preventDefault(); return; }
    if (k === 'b' || k === 'i') { Bag.open(); e.preventDefault(); return; }
    if (k === 'f') { interact(); e.preventDefault(); return; }
    if (k === 'F') { pickUp(); e.preventDefault(); return; }
    if (k === 'd') { if (G.relocating) relocate(); else putDown(); e.preventDefault(); return; }
    if (k === 't') { throwHeld(); e.preventDefault(); return; }
    if (k === 'ArrowUp' || k === 'k') { if (G.A.lying) { G.A.lying = false; } else if (G.A.y === 0) { G.A.vy = JUMP; G.progress('jump'); } e.preventDefault(); return; }
    if (k === 'ArrowDown' || k === 'j') { if (G.A.y === 0) { G.A.lying = !G.A.lying; if (!G.A.lying) G.progress('lie'); } e.preventDefault(); return; }
    if (['ArrowLeft', 'ArrowRight', 'h', 'l', 'H', 'L'].includes(k)) { G.keys.add(k.toLowerCase() === 'h' || k === 'ArrowLeft' ? 'left' : 'right'); e.preventDefault(); }
  });
  addEventListener('keyup', e => { const k = e.key; if (k === 'ArrowLeft' || k === 'h' || k === 'H') G.keys.delete('left'); if (k === 'ArrowRight' || k === 'l' || k === 'L') G.keys.delete('right'); });
  addEventListener('blur', () => G.keys.clear());
  cv.addEventListener('pointerdown', () => cv.focus());
  function elevKey(k) {
    const e = G.elev, n = G.space.floors.length;
    if (e.move) return;
    if (k === 'ArrowUp' || k === 'k') { e.sel = Math.min(n - 1, e.sel + 1); drawElev(); }
    else if (k === 'ArrowDown' || k === 'j') { e.sel = Math.max(0, e.sel - 1); drawElev(); }
    else if (k === 'f' || k === 'Enter') elevGo();
    else if (['ArrowLeft', 'ArrowRight', 'h', 'l'].includes(k)) elevExit();
  }
  /** the closest usable thing in front of the avatar: a placed object first, then an interactive MapObj */
  function findNear() {
    const x = G.A.x, lv = G.A.level || 0, flying = new Set(G.flights.map(fl => fl.th.id));
    const objs = G.objects.filter(o => (o.level || 0) === lv && !flying.has(o.id) && Math.abs(o.x - x) < RANGE).sort((a, b) => Math.abs(a.x - x) - Math.abs(b.x - x));
    if (objs.length) return { type: 'obj', item: objs[0] };
    const mos = floor().mapobjs.filter(o => C.MAPOBJS[o.kind] && (C.MAPOBJS[o.kind].interact || C.MAPOBJS[o.kind].deco) && ((o.level || 0) === lv || o.kind === 'ladder') && Math.abs(o.x - x) < RANGE + 6).sort((a, b) => Math.abs(a.x - x) - Math.abs(b.x - x));
    return mos.length ? { type: 'map', item: mos[0] } : null;
  }
  function interact() {
    const n = G.near;
    if (n && n.type === 'obj') return Use.useMap(n.item.id).then(() => G.refresh());
    if (n && n.type === 'map') {
      const mo = n.item;
      if (mo.kind === 'elevator') return enterElevator();
      if (mo.kind === 'torch') { if (G.torchesOff.has(mo.id)) G.torchesOff.delete(mo.id); else G.torchesOff.add(mo.id); return; }
      if (mo.kind === 'ladder') { // climb to the other level
        if (!floor().deck) return;
        G.A.level = G.A.level ? 0 : 1; G.A.x = mo.x; G.A.y = 0; G.A.vy = 0; G.A.lying = false; saveAvatar(); G.progress('ladder');
        return G.toast(G.A.level ? _t('위층 바닥으로 올라왔습니다') : _t('아래층 바닥으로 내려왔습니다'), 1500);
      }
      if (Boards.open(mo, floor()) !== null) return;
      if (C.MAPOBJS[mo.kind].deco) return G.toast(_t('{0}: Shift+F로 옮길 수 있습니다', C.MAPOBJS[mo.kind].label));
      return Use.mapObj(mo, floor(), G.objects, G.space.me);
    }
    const rec = Bag.held();
    if (!rec) return G.toast(Bag.kv('hand', 0) ? _t('이 주머니는 비어 있습니다') : _t('빈 손입니다 — 1-9로 주머니의 오브젝트를 드세요'));
    if (!C.KINDS[rec.kind].tool) return G.toast(_t('{0}: 쓰는 오브젝트가 아닙니다 (d로 놓을 수 있습니다)', rec.name));
    Use.useBag(rec.id);
  }
  async function putDown() {
    const rec = Bag.held(), f = floor();
    if (!rec) return G.toast(_t('손에 든 것이 없습니다 — 1-9로 주머니의 오브젝트를 드세요'));
    if (!f.write) return G.toast(_t('이 층에는 오브젝트를 놓을 수 없습니다 (sync/write 없음)'));
    if (Use.isOpen(rec.id)) return G.toast(_t('이 오브젝트의 창을 먼저 닫으세요'));
    if (G.busy) return;
    G.busy = true;
    try {
      const lo = G.A.level ? deckX0(f) + 10 : 16, x = Math.max(lo, Math.min(f.width - 16, G.A.x + G.A.dir * 14));
      await Use.place(rec, G.n, x, G.A.level || 0);
      G.toast(_t('{0}을(를) 바닥에 놓았습니다', rec.name));
      await G.refresh();
    } catch (e) { G.toast((_t('놓지 못했습니다') + ': ') + e.message, 5000); }
    finally { G.busy = false; }
  }
  /** t: throw the throwable in the hand — it flies from the hand and lands where the server works out */
  async function throwHeld() {
    const rec = Bag.held(), f = floor();
    if (!rec) return G.toast(_t('손에 든 것이 없습니다'));
    if (!C.KINDS[rec.kind].throwable) return G.toast(_t('{0}: 던질 수 없는 오브젝트입니다 (상점의 던지는 공을 써 보세요)', rec.name));
    if (!f.write) return G.toast(_t('이 층에서는 던질 수 없습니다 (sync/write 없음)'));
    if (G.busy || G.A.lying) return;
    G.busy = true;
    try {
      const dir = G.A.dir, run = G.keys.size && G.shift ? 1.4 : 1;
      const th = { x0: Math.round(G.A.x + dir * 6), y0: 12 + Math.round(G.A.y), vx: Math.round(dir * 150 * run), vy: 170 };
      const r = await Use.throwObject(rec, G.n, th, G.A.level || 0);
      G.thrown(r.thrown);
      G.progress('throw');
      await G.refresh();
    } catch (e) { G.toast((_t('던지지 못했습니다') + ': ') + e.message, 5000); }
    finally { G.busy = false; }
  }
  /** where a decoration being moved would go: in front of the avatar, on the level it stands on */
  function relocateTarget() {
    const f = floor(), lo = G.A.level ? deckX0(f) + 10 : 20;
    return { x: Math.round(Math.max(lo, Math.min(f.width - 20, G.A.x + G.A.dir * 16))), level: G.A.level || 0 };
  }
  /** d while moving a decoration: send its new place to the server (the map changes; nothing else) */
  async function relocate() {
    const mo = G.relocating, f = floor();
    if (!mo || G.busy) return;
    const t = relocateTarget();
    G.busy = true;
    try {
      await api('POST', `/ccws/api/floors/${f.n}/mapobjs/${encodeURIComponent(mo.id)}/move`, t);
      G.relocating = null;
      await checkFloor();
      G.toast(_t('{0}을(를) 옮겼습니다', C.MAPOBJS[mo.kind].label), 1800); G.progress('relocate');
    } catch (e) { G.toast((_t('옮기지 못했습니다') + ': ') + e.message, 5000); }
    finally { G.busy = false; }
  }
  async function pickUp() {
    const n = G.near;
    if (n && n.type === 'map' && C.MAPOBJS[n.item.kind] && C.MAPOBJS[n.item.kind].deco) { // a decoration: start moving it
      if (!floor().write) return G.toast(_t('이 층에서는 장식을 옮길 수 없습니다 (sync/write 없음)'));
      G.relocating = n.item;
      return G.toast(_t('{0} 옮기는 중 — 원하는 자리에서 d로 놓기 · Esc 취소', C.MAPOBJS[n.item.kind].label), 3500);
    }
    if (G.relocating) return;
    if (!n || n.type !== 'obj') return G.toast(_t('앞에 주울 오브젝트가 없습니다'));
    if (!floor().write) return G.toast(_t('이 층에서는 오브젝트를 주울 수 없습니다 (sync/write 없음)'));
    if (Use.isOpen(n.item.id)) return G.toast(_t('이 오브젝트의 창을 먼저 닫으세요'));
    if (G.busy) return;
    G.busy = true;
    try { const rec = await Use.pick(n.item); G.toast(_t('{0}을(를) {1} 넣었습니다', rec.name, rec.slot ? _t('주머니 {0}에', rec.slot) : _t('가방에'))); await G.refresh(); }
    catch (e) { G.toast((_t('줍지 못했습니다') + ': ') + e.message, 5000); }
    finally { G.busy = false; }
  }

  /* ---------------- HUD ---------------- */
  const hudFloor = document.getElementById('hud-floor'), bubble = document.getElementById('bubble');
  function drawHud() {
    const f = floor();
    hudFloor.innerHTML = G.elev ? ('🛗 ' + _t('엘리베이터')) : `${_t('{0}층 · {1}', f.n, esc(f.name))}<small>${_t('{0}{1} · 놓인 오브젝트 {2}', f.kind === 'lobby' ? _t('로비 — 안내인과 게시판') : _t('워크스페이스 {0}', esc(f.ws || '')), f.write ? '' : (' · ' + _t('보기만')), G.objects.length)}</small>`;
  }
  function placeBubble() {
    const n = G.near;
    if (G.relocating && !G.elev) { // the bubble follows the avatar while a decoration is being moved
      bubble.innerHTML = `✥ <b>${esc(C.MAPOBJS[G.relocating.kind].label)}</b> ${_t('옮기는 중 · d 여기에 놓기 · Esc 취소')}`;
      bubble.style.left = (relocateTarget().x - G.cam) * G.S + 'px'; bubble.style.top = (gyOf(G.A.level) - 48) * G.S + 'px'; bubble.hidden = false; return;
    }
    if (!n || G.elev) { bubble.hidden = true; return; }
    const it = n.item, sx = (it.x - G.cam) * G.S, sy = (gyOf(G.A.level) - 40) * G.S;
    if (n.type === 'obj') {
      const K = C.KINDS[it.kind];
      bubble.innerHTML = it.broken ? `${esc(K.icon)} <b>${_t('깨진 거울 · {0}', esc(it.name))}</b> · ${_t('f 파괴 · Shift+F 줍기')}`
        : `${esc(K.icon)} <b>${esc(it.name)}</b>${_t('{0} · f {1} · Shift+F 줍기', it.note ? ' — ' + esc(it.note.slice(0, 40)) : '', K.tool ? _t('사용') : _t('보기'))}`;
    } else {
      const M = C.MAPOBJS[it.kind], lbl = it.kind === 'sign' ? _t('{0}층 {1}', floor().n, floor().name) : it.name || M.label;
      bubble.innerHTML = `<b>${esc(lbl)}</b>${M.interact ? ` · f ${M.verb || (it.kind === 'elevator' ? _t('타기') : it.kind === 'npc' ? _t('말 걸기') : it.kind === 'torch' ? _t('켜기/끄기') : it.kind === 'shelf' ? _t('wspc-web에서 열기') : _t('보기'))}` : ''}${M.deco ? (' · ' + _t('Shift+F 옮기기')) : ''}`;
    }
    bubble.style.left = sx + 'px'; bubble.style.top = sy + 'px'; bubble.hidden = false;
  }

  /* ---------------- drawing (pixel art, logical pixels × S) ---------------- */
  const R = (x, y, w, h, c) => { g.fillStyle = c; g.fillRect(Math.round(x), Math.round(y), w, h); };
  const STONE = [['#5b5048', '#4b423b', '#3a332d'], ['#4e5560', '#40464f', '#30353c'], ['#5a4e5e', '#4a3f4e', '#372f3a'], ['#4d5a4b', '#3f4a3d', '#2f382e'], ['#5e5240', '#4d4334', '#3a3227']];
  function drawWall(f) {
    const [base, dark, mortar] = f.kind === 'lobby' ? ['#6a5a48', '#5a4b3b', '#3c3127'] : STONE[(f.n - 2) % STONE.length], GY = G.GY;
    const x0 = Math.floor(G.cam / 16) * 16;
    R(G.cam, 0, G.VW + 2, GY, mortar);
    for (let row = 0; row * 9 < GY; row++) for (let x = x0 - 16; x < G.cam + G.VW + 16; x += 16) {
      const bx = x + (row % 2 ? 8 : 0), v = rnd(Math.floor(bx / 16) + f.n * 1000, row);
      R(bx + 1, row * 9 + 1, 15, 8, v < 0.33 ? dark : base);
      if (v > 0.9) R(bx + 3, row * 9 + 3, 2, 1, mortar); // cracks
    }
    // ceiling beams
    R(G.cam, 0, G.VW + 2, 7, '#3a2615'); R(G.cam, 7, G.VW + 2, 1, '#1e140b');
    for (let x = Math.floor(G.cam / 120) * 120; x < G.cam + G.VW + 120; x += 120) { // timber posts with knee braces under the beam
      R(x, 0, 6, 22, '#3a2615'); R(x + 6, 0, 1, 22, '#1e140b');
      for (let i = 0; i < 8; i++) { R(x - 2 - i, 8 + i, 2, 2, '#3a2615'); R(x + 6 + i, 8 + i, 2, 2, '#3a2615'); }
    }
    // floor: planks (lobby: flagstones + a crimson carpet)
    const fy = GY, fh = G.VH - GY;
    R(G.cam, fy, G.VW + 2, fh, f.kind === 'lobby' ? '#4a4038' : '#5a3a22');
    for (let x = Math.floor(G.cam / 24) * 24; x < G.cam + G.VW + 24; x += 24) {
      if (f.kind === 'lobby') { R(x, fy + 2, 1, fh, '#3a312a'); R(x + 12, fy + 10, 1, fh, '#3a312a'); }
      else { R(x, fy + 1, 1, fh, '#3f2817'); R(x + 9, fy + 6, 1, 1, '#3f2817'); }
    }
    if (f.kind === 'lobby') { R(Math.max(G.cam, 20), fy + 3, Math.min(f.width - 40, G.cam + G.VW) - Math.max(G.cam, 20), 4, '#7c1e19'); R(Math.max(G.cam, 20), fy + 3, Math.min(f.width - 40, G.cam + G.VW) - Math.max(G.cam, 20), 1, '#a3352b'); }
    R(G.cam, fy, G.VW + 2, 1, '#2a1b0e');
    // outer walls at the ends of the floor
    if (G.cam < 8) R(0, 0, 8, G.VH, '#2a221b');
    if (G.cam + G.VW > f.width - 8) R(f.width - 8, 0, 8 + G.VW, G.VH, '#2a221b');
  }
  function flame(x, y, on, s) {
    if (!on) { R(x - 1, y, 2, 2, '#3a332d'); return; }
    const t = G.t / 120 + s;
    g.fillStyle = 'rgba(255,190,90,0.10)'; g.beginPath(); g.arc(x, y, 26 + Math.sin(t) * 2, 0, 7); g.fill();
    g.fillStyle = 'rgba(255,200,110,0.12)'; g.beginPath(); g.arc(x, y, 12, 0, 7); g.fill();
    R(x - 2, y - 2 - (Math.sin(t * 1.7) > 0 ? 1 : 0), 4, 4, '#f08a24'); R(x - 1, y - 4 - (Math.sin(t * 2.3) > 0 ? 1 : 0), 2, 3, '#ffd35a'); R(x, y - 5, 1, 1, '#fff3b0');
  }
  function drawMapObj(o, f) {
    const x = Math.round(o.x), GY = gyOf(o.level), col = C.COLORS[o.color] || '#9c2b22';
    switch (o.kind) {
      case 'door': R(x - 22, GY - 60, 44, 60, '#6d665e'); R(x - 18, GY - 56, 36, 56, '#2e1d10'); for (let i = 0; i < 4; i++) R(x - 17 + i * 9, GY - 54, 7, 54, '#5a3a20'); R(x - 18, GY - 44, 36, 2, '#2b2b2b'); R(x - 18, GY - 20, 36, 2, '#2b2b2b'); R(x + 10, GY - 30, 3, 3, '#c08a2e'); break;
      case 'elevator': {
        R(x - 19, GY - 56, 38, 56, '#8a6424'); R(x - 17, GY - 54, 34, 54, '#1b1611');
        for (let i = 0; i < 7; i++) R(x - 16 + i * 5, GY - 46, 1, 46, '#a5a09a');
        R(x - 17, GY - 47, 34, 1, '#a5a09a'); R(x - 17, GY - 24, 34, 1, '#6f6a64');
        R(x - 10, GY - 54, 20, 6, '#2a1b0e'); R(x - 9, GY - 53, 18, 4, '#3d2a12');
        R(x - 23, GY - 30, 3, 5, '#c08a2e'); R(x - 22, GY - 29, 1, 1, '#ffe6a0'); break;
      }
      case 'npc': {
        const bob = Math.sin(G.t / 400) > 0 ? 1 : 0;
        R(x - 5, GY - 20 - bob, 10, 20 + bob, '#4b2c6b'); R(x - 5, GY - 20 - bob, 10, 2, '#6c4596'); R(x - 1, GY - 14 - bob, 2, 8, '#c08a2e');
        R(x - 4, GY - 28 - bob, 8, 8, '#e8c29a'); R(x - 5, GY - 30 - bob, 10, 3, '#d9d2c4'); R(x - 3, GY - 34 - bob, 6, 4, '#4b2c6b'); R(x - 1, GY - 37 - bob, 2, 3, '#4b2c6b');
        R(x + (Math.sin(G.t / 900) > 0 ? 1 : -2), GY - 25 - bob, 1, 1, '#2a1b0e'); R(x + 8, GY - 30, 1, 30, '#6b4a2e'); R(x + 7, GY - 33, 3, 3, '#7fd0ff'); break;
      }
      case 'board': R(x - 20, GY - 44, 2, 44, '#4a3220'); R(x + 18, GY - 44, 2, 44, '#4a3220'); R(x - 20, GY - 44, 40, 28, '#6b4a2e'); R(x - 18, GY - 42, 36, 24, '#8a6a42');
        R(x - 15, GY - 40, 9, 11, '#f3e6c4'); R(x - 4, GY - 39, 9, 8, '#efe0b8'); R(x + 7, GY - 41, 8, 12, '#f6ead0'); R(x - 11, GY - 39, 2, 2, '#9c2b22'); R(x + 10, GY - 40, 2, 2, '#9c2b22'); break;
      case 'sign': R(x - 1, GY - 30, 3, 30, '#4a3220'); R(x - 15, GY - 34, 30, 12, '#7a5434'); R(x - 14, GY - 33, 28, 10, '#8f6a44'); R(x - 10, GY - 29, 20, 1, '#3a2615'); R(x - 8, GY - 27, 16, 1, '#3a2615'); break;
      case 'shelf': { R(x - 16, GY - 46, 32, 46, '#4a3220'); const cs = ['#9c2b22', '#2f6b5a', '#c08a2e', '#3b4f8a', '#6e2c55', '#7a6446'];
        for (let s = 0; s < 4; s++) { R(x - 14, GY - 44 + s * 11, 28, 9, '#2a1b0e'); for (let b = 0; b < 7; b++) R(x - 13 + b * 4, GY - 43 + s * 11 + (b % 3 === 0 ? 1 : 0), 3, 8 - (b % 3 === 0 ? 1 : 0), cs[(b + s * 3 + o.x) % cs.length]); } break; }
      case 'torch': R(x - 1, GY - 34, 3, 8, '#3a2615'); R(x - 3, GY - 36, 7, 2, '#6f6a64'); flame(x + 0.5, GY - 39, !G.torchesOff.has(o.id), o.x); break;
      case 'window': R(x - 12, GY - 58, 24, 32, '#6d665e'); R(x - 10, GY - 56, 20, 28, '#1a2440'); R(x - 6, GY - 58, 12, 2, '#6d665e');
        R(x - 1, GY - 56, 2, 28, '#4a4038'); R(x - 10, GY - 43, 20, 2, '#4a4038'); R(x + 4, GY - 53, 3, 3, '#f3ecc8'); R(x - 7, GY - 50, 1, 1, '#cfd8ff'); R(x - 4, GY - 36, 1, 1, '#cfd8ff'); R(x + 6, GY - 33, 1, 1, '#cfd8ff'); break;
      case 'banner': { const sw = Math.sin(G.t / 700 + o.x) > 0 ? 1 : 0; R(x - 10, GY - 62, 20, 2, '#3a2615'); R(x - 8, GY - 60, 16, 30, '#8c241b'); R(x - 8 + sw, GY - 30, 7, 4, '#8c241b'); R(x + 1 - sw, GY - 30, 7, 4, '#8c241b');
        R(x - 3, GY - 52, 6, 6, '#c08a2e'); R(x - 1, GY - 54, 2, 10, '#c08a2e'); break; }
      case 'pillar': R(x - 7, 8, 14, GY - 8, '#7a7068'); R(x - 7, 8, 2, GY - 8, '#8f857c'); R(x + 5, 8, 2, GY - 8, '#5e554d'); R(x - 9, GY - 4, 18, 4, '#6d665e'); R(x - 9, 8, 18, 4, '#6d665e'); break;
      case 'table': R(x - 14, GY - 12, 28, 3, '#6b4a2e'); R(x - 12, GY - 9, 2, 9, '#4a3220'); R(x + 10, GY - 9, 2, 9, '#4a3220'); R(x - 6, GY - 15, 4, 3, '#d9d2c4'); R(x + 3, GY - 16, 2, 4, '#3b4f8a'); break;
      // boards: posts and a frame, with what they hold
      case 'quest': case 'bounty': case 'memo': case 'image': {
        R(x - 21, GY - 50, 2, 50, '#4a3220'); R(x + 19, GY - 50, 2, 50, '#4a3220'); R(x - 22, GY - 52, 44, 3, '#3a2615');
        R(x - 20, GY - 49, 40, 30, o.kind === 'memo' ? '#b58a54' : '#6b4a2e'); R(x - 18, GY - 47, 36, 26, o.kind === 'memo' ? '#c99a5e' : '#8a6a42');
        if (o.kind === 'quest') { for (let i = 0; i < 4; i++) { R(x - 15, GY - 44 + i * 6, 4, 4, '#f3e6c4'); R(x - 14, GY - 43 + i * 6, 2, 2, i < 2 ? '#2f6b5a' : '#f3e6c4'); R(x - 9, GY - 43 + i * 6, 22 - i * 3, 2, '#f3e6c4'); } }
        if (o.kind === 'bounty') { R(x - 15, GY - 46, 13, 20, '#efe0b8'); R(x - 12, GY - 43, 7, 7, '#5a3d1e'); R(x - 14, GY - 34, 11, 1, '#9c2b22'); R(x - 13, GY - 31, 9, 1, '#5a3d1e'); R(x + 1, GY - 45, 13, 18, '#f3e6c4'); R(x + 3, GY - 42, 9, 1, '#9c2b22'); R(x + 3, GY - 39, 7, 1, '#5a3d1e'); R(x + 5, GY - 33, 4, 4, '#d9a52e'); }
        if (o.kind === 'memo') { const cs = ['#f5e07a', '#f2a7c0', '#a7cbe8', '#b5e0a0']; for (let i = 0; i < 6; i++) R(x - 16 + (i % 3) * 11, GY - 45 + Math.floor(i / 3) * 12 + (i % 2), 9, 9, cs[(i + o.x) % 4]); }
        if (o.kind === 'image') { for (let i = 0; i < 3; i++) { R(x - 16 + i * 11, GY - 44 + (i % 2) * 3, 10, 13, '#e8e4da'); R(x - 15 + i * 11, GY - 43 + (i % 2) * 3, 8, 8, ['#3b6fa0', '#7a5a2e', '#2f6b5a'][i]); R(x - 14 + i * 11, GY - 40 + (i % 2) * 3, 4, 3, '#f3ecc8'); } }
        break;
      }
      case 'vault': R(x - 14, GY - 26, 28, 26, '#4b4f57'); R(x - 13, GY - 25, 26, 24, '#5e636c'); R(x - 14, GY - 14, 28, 2, '#33363c');
        R(x - 3, GY - 21, 6, 6, '#c08a2e'); R(x - 1, GY - 19, 2, 2, '#33363c'); R(x - 12, GY - 26, 2, 26, '#8a8f99'); R(x + 10, GY - 26, 2, 26, '#8a8f99');
        R(x - 6, GY - 30, 12, 4, '#d9a52e'); R(x - 4, GY - 32, 8, 2, '#f0c860'); break;
      case 'shop': R(x - 24, GY - 14, 48, 14, '#6b4a2e'); R(x - 22, GY - 12, 44, 2, '#8a6238'); R(x - 23, GY - 48, 2, 34, '#4a3220'); R(x + 21, GY - 48, 2, 34, '#4a3220');
        for (let i = 0; i < 8; i++) R(x - 26 + i * 6.5, GY - 52, 7, 8, i % 2 ? '#e8e4da' : '#9c2b22');
        R(x - 18, GY - 18, 5, 4, '#d9a52e'); R(x - 10, GY - 19, 4, 5, '#2f6fb0'); R(x - 3, GY - 18, 6, 4, '#2f8a4f'); R(x + 6, GY - 20, 4, 6, '#ffd35a'); R(x + 13, GY - 18, 5, 4, '#7a3fa0'); break;
      case 'ladder': { const top = G.GY - C.DECK_H; R(x - 7, top - 2, 2, G.GY - top + 2, '#6b4a2e'); R(x + 5, top - 2, 2, G.GY - top + 2, '#6b4a2e'); for (let y = top + 4; y < G.GY; y += 8) R(x - 5, y, 10, 2, '#8a6238'); break; }
      // decorations bought in the shop
      case 'plant': R(x - 6, GY - 10, 12, 10, '#9a5a32'); R(x - 7, GY - 11, 14, 2, '#b06a3c'); R(x - 1, GY - 20, 2, 10, '#2f6b2f'); R(x - 8, GY - 22, 6, 5, '#3f8a3a'); R(x + 2, GY - 25, 6, 6, '#3f8a3a'); R(x - 4, GY - 28, 6, 5, '#4fa04a'); break;
      case 'painting': R(x - 14, GY - 62, 28, 20, '#8a6424'); R(x - 12, GY - 60, 24, 16, '#9fc4e0'); R(x - 12, GY - 50, 24, 6, '#5a8a4a'); R(x - 4, GY - 56, 8, 6, col); R(x + 6, GY - 58, 3, 3, '#f3ecc8'); break;
      case 'statue': R(x - 9, GY - 6, 18, 6, '#6d665e'); R(x - 4, GY - 30, 8, 24, '#a59d92'); R(x - 3, GY - 37, 6, 7, '#b5ada2'); R(x + 4, GY - 34, 2, 28, '#8f877c'); R(x - 6, GY - 26, 2, 12, '#a59d92'); break;
      case 'rug': R(x - 22, GY - 2, 44, 3, col); R(x - 20, GY - 2, 40, 1, '#e8d8a8'); for (let i = -22; i < 22; i += 4) R(x + i, GY + 1, 2, 1, col); break;
      case 'candelabra': R(x - 1, GY - 26, 2, 26, '#c08a2e'); R(x - 5, GY - 2, 10, 2, '#c08a2e'); R(x - 8, GY - 20, 16, 2, '#c08a2e'); for (const dx of [-7, 0, 7]) { R(x + dx - 1, GY - 26, 2, 5, '#f3ecc8'); flame(x + dx, GY - 28, true, o.x + dx); } break;
      case 'musicbox': R(x - 7, GY - 10, 14, 10, '#7a3f2a'); R(x - 8, GY - 12, 16, 3, '#9a5a3a'); R(x - 2, GY - 8, 4, 3, '#d9a52e'); R(x + 7, GY - 7, 3, 1, '#c08a2e'); break;
      case 'bell': R(x - 12, GY - 40, 24, 3, '#4a3220'); R(x - 11, GY - 40, 2, 40, '#4a3220'); R(x + 9, GY - 40, 2, 40, '#4a3220'); R(x - 6, GY - 34, 12, 12, '#c08a2e'); R(x - 7, GY - 24, 14, 3, '#d9a52e'); R(x - 1, GY - 21, 2, 3, '#6b4a2e'); break;
      case 'gramophone': R(x - 8, GY - 8, 16, 8, '#5a3a22'); R(x - 6, GY - 10, 12, 2, '#2a2a2a'); R(x + 1, GY - 22, 2, 12, '#c08a2e');
        R(x + 2, GY - 30, 4, 4, '#d9a52e'); R(x + 5, GY - 33, 6, 6, '#d9a52e'); R(x + 9, GY - 36, 6, 9, '#c08a2e');
        if (Boards.sound.bgm) { const k = Math.floor(G.t / 400) % 3; R(x + 14 + k * 2, GY - 40 - k * 3, 2, 3, '#f3ecc8'); } break;
      default: break;
    }
  }
  function drawObject(o) {
    const x = Math.round(o.x), GY = gyOf(o.level), near = G.near && G.near.type === 'obj' && G.near.item.id === o.id;
    if (near) { g.fillStyle = 'rgba(255,220,140,0.18)'; g.fillRect(x - 10, GY - 22, 20, 22); }
    switch (o.kind) {
      case 'calc': R(x - 6, GY - 11, 12, 11, '#8a6424'); R(x - 5, GY - 10, 10, 3, '#cfe0b0'); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) R(x - 5 + i * 4, GY - 6 + j * 2, 2, 1, '#2a1b0e'); break;
      case 'convert': R(x - 6, GY - 14, 12, 14, '#77706a'); R(x - 5, GY - 13, 10, 12, '#8f877f'); R(x - 3, GY - 11, 6, 1, '#3d5a8a'); R(x - 3, GY - 8, 4, 1, '#3d5a8a'); R(x - 3, GY - 5, 6, 1, '#3d5a8a'); break;
      case 'sketch': R(x - 1, GY - 20, 2, 20, '#4a3220'); R(x - 6, GY - 4, 2, 4, '#4a3220'); R(x + 4, GY - 4, 2, 4, '#4a3220'); R(x - 8, GY - 20, 16, 12, '#f3e6c4'); R(x - 6, GY - 16, 5, 1, '#9c2b22'); R(x - 2, GY - 13, 6, 1, '#2f6b5a'); break;
      case 'textpad': R(x - 7, GY - 8, 14, 8, '#6b4a2e'); R(x - 6, GY - 11, 12, 4, '#f3e6c4'); R(x - 7, GY - 11, 2, 4, '#d9bb7a'); R(x + 5, GY - 11, 2, 4, '#d9bb7a'); R(x - 3, GY - 10, 6, 1, '#5a3d1e'); break;
      case 'mirror': R(x - 1, GY - 6, 2, 6, '#6f6a64'); R(x - 5, GY - 2, 10, 2, '#6f6a64'); R(x - 6, GY - 22, 12, 16, '#c8ccd4');
        if (o.broken) { // a broken mirror: dull glass, cracks, a shard on the floor
          R(x - 5, GY - 21, 10, 14, '#56606e');
          for (const [cx, cy] of [[0, -18], [1, -17], [-1, -16], [2, -15], [-2, -14], [1, -13], [3, -12], [-3, -11], [0, -10], [-1, -9]]) R(x + cx, GY + cy, 1, 1, '#d8dee8');
          R(x + 5, GY - 1, 2, 1, '#9fb4cf'); break;
        }
        R(x - 5, GY - 21, 10, 14, '#9fb4cf'); R(x - 3, GY - 19, 2, 5, '#e8f0ff'); if (Math.sin(G.t / 500) > 0.6) R(x + 2, GY - 12, 1, 1, '#ffffff'); break;
      case 'shard': { const tw = Math.sin(G.t / 300 + x) > 0.5; R(x - 1, GY - 7, 2, 7, '#9fd8f0'); R(x - 3, GY - 5, 6, 3, '#9fd8f0'); R(x, GY - 6, 1, 2, '#e8fbff'); if (tw) R(x + 3, GY - 9, 1, 1, '#ffffff'); break; }
      case 'note': R(x - 5, GY - 3, 10, 3, '#f3e6c4'); R(x - 4, GY - 4, 8, 1, '#e6d3a6'); R(x - 3, GY - 2, 5, 1, '#7a6446'); break;
      case 'lantern': { // the shop's lanterns come in colours (glass) and shapes
        const glass = o.lit ? (C.COLORS[o.color] ? C.COLORS[o.color] : '#ffd35a') : '#4a4030', frame = '#3a3a3a';
        if (o.shape === 'square') { R(x - 4, GY - 12, 8, 10, frame); R(x - 3, GY - 11, 6, 8, glass); }
        else if (o.shape === 'star') { R(x - 1, GY - 14, 2, 12, frame); R(x - 5, GY - 9, 10, 3, frame); R(x - 3, GY - 11, 6, 7, frame); R(x - 2, GY - 10, 4, 5, glass); R(x, GY - 13, 1, 9, glass); R(x - 4, GY - 8, 8, 1, glass); }
        else { R(x - 3, GY - 12, 6, 10, frame); R(x - 2, GY - 11, 4, 8, glass); }
        R(x - 1, GY - 14, 2, 2, frame); R(x - 4, GY - 2, 8, 2, frame);
        if (o.lit) { g.fillStyle = 'rgba(255,200,100,0.14)'; g.beginPath(); g.arc(x, GY - 7, 22, 0, 7); g.fill(); } break;
      }
      case 'ball': ball(x, GY - 3, o.color); break;
      case 'crate': R(x - 8, GY - 14, 16, 14, '#8a6238'); R(x - 8, GY - 14, 16, 2, '#6b4a2e'); R(x - 8, GY - 2, 16, 2, '#6b4a2e'); R(x - 1, GY - 14, 2, 14, '#6b4a2e'); if (o.note) R(x - 5, GY - 9, 10, 4, '#f3e6c4'); break;
      default: R(x - 4, GY - 8, 8, 8, '#c08a2e');
    }
  }
  function ball(x, y, color) { const c = C.COLORS[color] || '#c0392b'; R(x - 3, y - 2, 6, 5, c); R(x - 2, y - 3, 4, 7, c); R(x - 1, y - 2, 2, 1, '#ffffff'); }
  /** the upper deck of an extended floor: planks on brackets along the wall */
  function drawDeck(f) {
    const y = G.GY - C.DECK_H, x0 = Math.max(deckX0(f), G.cam - 4), x1 = Math.min(f.width - 8, G.cam + G.VW + 4);
    if (x1 <= x0) return;
    R(x0, y, x1 - x0, 5, '#6b4a2e'); R(x0, y, x1 - x0, 1, '#8a6238'); R(x0, y + 5, x1 - x0, 1, '#2a1b0e');
    for (let x = Math.ceil(x0 / 24) * 24; x < x1; x += 24) R(x, y + 1, 1, 4, '#4a3220');
    for (let x = Math.ceil(x0 / 120) * 120 + 60; x < x1; x += 120) for (let i = 0; i < 9; i++) R(x - i, y + 6 + i, 2, 2, '#4a3220'); // brackets
    if (deckX0(f) >= G.cam) { R(deckX0(f), y - 10, 2, 10, '#4a3220'); R(deckX0(f), y - 10, 10, 2, '#4a3220'); } // a rail at the open end
  }
  const TUNICS = ['#2f5f9e', '#9c2b22', '#2f6b5a', '#6e2c55', '#8a6424', '#3b4f8a', '#5a7a2e'];
  function drawAvatar(x, groundY, a) {
    const tun = TUNICS[hash(W.INST || 'root') % TUNICS.length], skin = '#e8c29a', hair = '#4a2c17', d = a.dir;
    x = Math.round(x);
    if (a.lying) { // on the floor, head toward where it faced
      const hx = d > 0 ? x + 8 : x - 14;
      R(x - 10, groundY - 6, 20, 5, tun); R(d > 0 ? x - 14 : x + 10, groundY - 5, 4, 4, '#3a2a1a'); R(hx, groundY - 7, 6, 6, skin); R(d > 0 ? hx + 4 : hx, groundY - 8, 2, 7, hair);
      R(x - 2, groundY - 6, 2, 5, '#2a1b0e');
      return;
    }
    const y = groundY - Math.round(a.y), step = a.moving && a.y === 0 ? (Math.floor(a.phase) % 2) : 0, air = a.y > 0;
    // legs
    if (air) { R(x - 4, y - 7, 3, 5, '#3a2a1a'); R(x + 1, y - 6, 3, 4, '#3a2a1a'); }
    else { R(x - 4 + step, y - 7, 3, 7, '#3a2a1a'); R(x + 1 - step, y - 7, 3, 7, '#3a2a1a'); R(x - 5 + step, y - 1, 4, 1, '#22180e'); R(x + 1 - step, y - 1, 4, 1, '#22180e'); }
    // body, belt, arms
    R(x - 5, y - 16, 10, 10, tun); R(x - 5, y - 9, 10, 1, '#2a1b0e'); R(x - 1 + d, y - 9, 2, 1, '#c08a2e');
    R(d > 0 ? x - 7 : x + 5, y - 15 + (step ? 1 : 0), 2, 7, tun); R(d > 0 ? x + 5 : x - 7, y - 15 - (step ? 1 : 0), 2, 7, tun);
    // what the hand holds
    const held = Bag.held();
    if (held) { const hx = d > 0 ? x + 6 : x - 9, hc = held.o && held.o.data && C.COLORS[held.o.data.color]; R(hx, y - 10, 3, 3, held.kind === 'mirror' || held.kind === 'shard' ? '#9fd8f0' : hc || (held.kind === 'lantern' ? '#ffd35a' : '#d9bb7a')); }
    // head
    R(x - 4, y - 24, 8, 8, skin); R(x - 4, y - 25, 8, 3, hair); R(d > 0 ? x - 4 : x + 2, y - 23, 2, 5, hair); R(x + (d > 0 ? 1 : -2), y - 21, 1, 1, '#2a1b0e');
  }
  function drawElevatorCab() {
    const VW = G.VW, VH = G.VH, cx = Math.round(VW / 2), GY = G.GY, e = G.elev;
    g.setTransform(G.S, 0, 0, G.S, 0, 0);
    R(0, 0, VW + 2, VH + 2, '#1b140d');
    R(cx - 70, 10, 140, GY - 10, '#4a3220');
    for (let x = cx - 66; x < cx + 66; x += 22) { R(x, 16, 18, GY * 0.45, '#5a3d26'); R(x, GY * 0.55, 18, GY * 0.4, '#5a3d26'); }
    R(cx - 70, GY * 0.5, 140, 2, '#c08a2e');
    R(cx - 70, GY, 140, VH - GY, '#3a332d'); R(cx - 70, GY, 140, 1, '#8a6424');
    // the gate: two lattice doors that slide into the cab walls; open, the floor outside shows through
    let open = e.doors;
    if (e.move) { const p = (performance.now() - e.move.t0) / e.move.dur; open = p < 0.15 ? 1 - p / 0.15 : p > 0.85 ? (p - 0.85) / 0.15 : 0; }
    const dw = 34, gap = Math.round(dw * open), gx = cx - dw, gw = dw * 2, f = G.space.floors.find(x => x.n === e.at) || floor();
    const st = f.kind === 'lobby' ? '#6a5a48' : STONE[(f.n - 2) % STONE.length][0];
    R(gx, 14, gw, GY - 14, e.move ? '#0b0806' : st);
    if (!e.move) for (let row = 0; row * 9 < GY; row++) R(gx, 14 + row * 9, gw, 1, '#00000033');
    g.save(); g.beginPath(); g.rect(gx, 14, gw, GY - 14); g.clip();
    for (const x0 of [cx - dw - gap, cx + gap]) {
      for (let i = 0; i <= 8; i++) R(x0 + i * (dw / 8), 14, 1, GY - 14, '#a5a09a');
      R(x0, 30, dw, 1, '#a5a09a'); R(x0, GY - 20, dw, 1, '#6f6a64');
    }
    g.restore();
    R(gx - 3, 12, 3, GY - 12, '#8a6424'); R(gx + gw, 12, 3, GY - 12, '#8a6424'); R(gx - 3, 12, gw + 6, 3, '#8a6424');
    // floor indicator above the doors
    R(cx - 16, 2, 32, 9, '#2a1b0e'); R(cx - 15, 3, 30, 7, '#3d2a12');
    drawAvatar(cx, GY, Object.assign({}, G.A, { y: 0, lying: false, moving: false }));
    g.setTransform(1, 0, 0, 1, 0, 0);
    let shown = e.at;
    if (e.move) { const p = Math.max(0, Math.min(1, (performance.now() - e.move.t0) / e.move.dur)); shown = Math.round(e.move.from + (e.move.to - e.move.from) * Math.max(0, Math.min(1, (p - 0.15) / 0.7))); }
    g.fillStyle = '#ffcf6a'; g.font = `bold ${Math.round(5 * G.S)}px ui-monospace, monospace`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(String(shown), cx * G.S, 6.5 * G.S);
  }

  /* ---------------- the loop ---------------- */
  function resize() {
    cv.width = innerWidth; cv.height = innerHeight;
    G.S = Math.max(2, Math.round(innerHeight / 240));
    G.VW = Math.ceil(innerWidth / G.S); G.VH = Math.ceil(innerHeight / G.S);
    G.GY = G.VH - Math.ceil(110 / G.S); // the floor strip shows under the pocket bar
    g.imageSmoothingEnabled = false;
  }
  addEventListener('resize', resize);
  let last = 0;
  function frame(now) {
    const dt = Math.min(0.05, (now - (last || now)) / 1000); last = now; G.t = now;
    if (G.space) {
      if (G.elev) {
        const e = G.elev;
        if (e.move && now - e.move.t0 >= e.move.dur) { e.at = e.move.to; e.move = null; drawElev(); G.toast(_t('{0}층입니다{1}', e.at, G.space.floors.find(f => f.n === e.at).enter ? '' : (' — 🔒 ' + _t('들어갈 권한이 없습니다'))), 2200); }
        drawElevatorCab();
      } else step(dt);
    }
    padCovered();
    requestAnimationFrame(frame);
  }
  function step(dt) {
    const f = floor(), A = G.A;
    const dir = (G.keys.has('right') ? 1 : 0) - (G.keys.has('left') ? 1 : 0);
    A.moving = !!dir && !A.lying;
    if (A.level && !f.deck) A.level = 0; // the deck is gone
    const lo = A.level ? deckX0(f) + 6 : 12;
    if (A.moving) { A.dir = dir; A.x = Math.max(lo, Math.min(f.width - 12, A.x + dir * (G.shift ? RUN : WALK) * dt)); A.phase += dt * 8; saveAvatar(); G.progress('walk'); }
    if (A.y > 0 || A.vy > 0) { A.vy -= GRAV * dt; A.y = Math.max(0, A.y + A.vy * dt); if (A.y === 0) A.vy = 0; }
    G.cam = Math.max(0, Math.min(Math.max(0, f.width - G.VW), A.x - G.VW / 2));
    if (f.width < G.VW) G.cam = (f.width - G.VW) / 2;
    const prevNear = G.near; G.near = A.lying ? null : findNear();
    if ((prevNear && prevNear.item) !== (G.near && G.near.item)) drawHud();
    g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = '#0d0a07'; g.fillRect(0, 0, cv.width, cv.height);
    g.setTransform(G.S, 0, 0, G.S, -Math.round(G.cam * G.S), 0);
    drawWall(f);
    const vis = o => o.x > G.cam - 70 && o.x < G.cam + G.VW + 70;
    const back = o => o.kind === 'pillar' || o.kind === 'window' || o.kind === 'banner' || o.kind === 'painting';
    if (G.relocating && !f.mapobjs.some(o => o.id === G.relocating.id)) G.relocating = null; // gone meanwhile
    const moving = G.relocating && G.relocating.id;
    const drawMO = o => { if (o.id === moving) { g.globalAlpha = 0.3; drawMapObj(o, f); g.globalAlpha = 1; } else drawMapObj(o, f); };
    for (const o of f.mapobjs) if (vis(o) && back(o)) drawMO(o);
    if (f.deck) drawDeck(f);
    const now = performance.now();
    G.flights = G.flights.filter(fl => (now - fl.t0) / 1000 < fl.f.T + 0.05);
    const flying = new Set(G.flights.map(fl => fl.th.id));
    for (const lv of [0, 1]) { // the floor first, then the deck in front of it; the avatar with its own level
      for (const o of f.mapobjs) if (vis(o) && !back(o) && (o.level || 0) === lv) drawMO(o);
      for (const o of G.objects) if (vis(o) && (o.level || 0) === lv && !flying.has(o.id)) drawObject(o);
      if ((A.level || 0) === lv) drawAvatar(A.x, gyOf(lv), A);
    }
    for (const fl of G.flights) { const p = fl.f.at((now - fl.t0) / 1000); ball(p.x, gyOf(fl.th.level) - 3 - p.y, fl.th.color); }
    if (moving) { // where d would put it
      const t = relocateTarget(), mo = Object.assign({}, G.relocating, { x: t.x, level: t.level || undefined });
      g.globalAlpha = 0.65 + 0.2 * Math.sin(G.t / 180); drawMapObj(mo, f); g.globalAlpha = 1;
      R(t.x - 14, gyOf(t.level) + 1, 28, 1, '#ffd35a');
    }
    g.setTransform(1, 0, 0, 1, 0, 0);
    // names: the sign's floor name, the elevator's floor number
    g.font = `${Math.max(11, Math.round(3.4 * G.S))}px "Noto Serif KR", Georgia, serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
    for (const o of f.mapobjs) {
      if (!vis(o)) continue;
      if (o.kind === 'sign') { g.fillStyle = '#f3e6c4'; g.fillText(_t('{0}층', f.n), (o.x - G.cam) * G.S, (G.GY - 28) * G.S); }
      if (o.kind === 'elevator') { g.fillStyle = '#ffcf6a'; g.fillText(String(f.n), (o.x - G.cam) * G.S, (G.GY - 51) * G.S); }
    }
    placeBubble();
  }
  addEventListener('keydown', e => { if (e.key === 'Shift') G.shift = true; });
  addEventListener('keyup', e => { if (e.key === 'Shift') G.shift = false; });

  /* ---------------- button UI (mobile) ----------------
   * The toggle at the top right shows / hides on-screen buttons that send the same keys as the keyboard, so the
   * elevator, the windows and the bag behave alike. The toggle and the buttons sit under the windows (HUD layer)
   * and step aside while a window is maximised. The choice is kept per instance in the bag's kv store. */
  const padEl = document.getElementById('pad'), padToggle = document.getElementById('pad-toggle');
  const sendKey = (type, key) => dispatchEvent(new KeyboardEvent(type, { key, shiftKey: key === 'F' || key === 'Shift', bubbles: true }));
  function setPad(on) {
    padEl.hidden = !on; padToggle.classList.toggle('on', on); padToggle.setAttribute('aria-pressed', String(on));
    document.body.classList.toggle('pad-on', on);
    if (!on && G.shift) { sendKey('keyup', 'Shift'); }
    G.keys.clear(); padEl.querySelectorAll('.on').forEach(b => b.classList.remove('on'));
  }
  // the display language (shared with wspc-web and the pad): the page reloads in the new language
  const langToggle = document.getElementById('lang-toggle');
  langToggle.addEventListener('click', () => { const r = langToggle.getBoundingClientRect(); WM.langMenu(Math.max(4, r.right - 200), r.bottom + 4); });
  function initPad() {
    for (const b of padEl.querySelectorAll('button[data-key]')) {
      const key = b.dataset.key, hold = b.hasAttribute('data-hold'), latch = b.hasAttribute('data-latch');
      b.addEventListener('pointerdown', e => {
        e.preventDefault(); // no focus change, no text selection, no synthetic mouse events
        if (latch) { const on = !b.classList.contains('on'); b.classList.toggle('on', on); sendKey(on ? 'keydown' : 'keyup', key); return; }
        sendKey('keydown', key);
        if (!hold) return;
        b.classList.add('on'); try { b.setPointerCapture(e.pointerId); } catch (x) { /* ignore */ }
        const up = ev => { if (ev.pointerId !== e.pointerId) return; b.classList.remove('on'); sendKey('keyup', key); b.removeEventListener('pointerup', up); b.removeEventListener('pointercancel', up); };
        b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up);
      });
      b.addEventListener('contextmenu', e => e.preventDefault());
    }
    padToggle.addEventListener('click', () => { const on = padEl.hidden; Bag.setKv('pad', on); setPad(on); });
    setPad(Bag.kv('pad', matchMedia('(pointer: coarse)').matches));
  }
  /** a maximised window hides the toggle and the buttons */
  function padCovered() {
    const any = WM.wins.some(w => w.max && !w.min && w.el.isConnected);
    if (any !== document.body.classList.contains('win-max')) document.body.classList.toggle('win-max', any);
  }

  /** the floors and their permissions again; off a floor that is gone or closed, back to the lobby */
  G.checkFloor = () => checkFloor();
  async function checkFloor() {
    await reloadSpace();
    if (G.elev) {
      if (!G.space.floors.some(f => f.n === G.elev.at)) G.elev.at = 1;
      G.elev.sel = Math.max(0, Math.min(G.space.floors.length - 1, G.elev.sel)); drawElev();
    } else {
      const here = G.space.floors.find(f => f.n === G.n);
      if (!here) { G.toast(_t('이 층의 워크스페이스가 삭제되었습니다 — 로비로 돌아갑니다'), 4500); goFloor(1, null); }
      else if (!here.enter) { G.toast(_t('이 층에 들어갈 권한이 사라졌습니다 — 로비로 돌아갑니다'), 4000); goFloor(1, null); }
    }
    drawHud();
  }

  /* ---------------- events: long polling (GET /ccws/api/events, shared/feed.js) ---------------- */
  const redrawShops = () => { for (const k in Boards.wins) if (k.endsWith(':shop') && Boards.wins[k].el.isConnected) Boards.wins[k].redraw(); };
  const redrawNotices = () => { if (Use.boardWin && Use.boardWin.el.isConnected) Use.boardWin.redraw(); };
  function onEvent(type, d) {
    if (type === 'objects') { if (d.thrown) G.thrown(d.thrown); if (d.floor === G.n) G.refresh().then(drawHud); }
    else if (type === 'map') checkFloor().then(redrawShops);
    else if (type === 'board') Boards.changed(d.floor, d.board);
    else if (type === 'vault') { Boards.changed(d.floor, 'vault'); Boards.changed(d.floor, 'shop'); }
    else if (type === 'notices') redrawNotices();
  }
  /** missed events (server restart, fell behind the kept ones): read everything that is shown again */
  function catchUp() {
    G.refresh().then(drawHud);
    checkFloor().then(redrawShops);
    for (const k in Boards.wins) if (Boards.wins[k].el.isConnected) Boards.wins[k].redraw();
    redrawNotices();
  }
  async function listen() {
    let seq = null, epoch = '';
    for (;;) {
      const t0 = Date.now();
      let d;
      try { d = await api('GET', '/ccws/api/events' + (seq === null ? '' : `?after=${seq}&epoch=${epoch}&wait=1`)); }
      catch (e) { await new Promise(r => setTimeout(r, 2500)); continue; }
      if (d.reset && seq !== null) catchUp(); // the first answer is a reset too: boot has just read everything
      for (const ev of d.events) { try { onEvent(ev.type, ev.data || {}); } catch (e) { /* ignore */ } }
      seq = d.seq; epoch = d.epoch;
      if (!d.events.length && !d.reset && Date.now() - t0 < 1000) await new Promise(r => setTimeout(r, 1000));
    }
  }

  /* ---------------- start ---------------- */
  G.boot = async function () {
    const boot = document.getElementById('boot');
    try {
      WM.init([]); WM.setTheme('ccws');
      await Bag.init();
      // ccws mode: the tools keep their settings in their objects (opts.store); what wspc-web apps would keep in the
      // instance data otherwise (clipboards, syntax rule files) lasts for this visit only, never in the browser
      const mem = new Map();
      W.load = async (k, def) => (mem.has(k) ? mem.get(k) : def);
      W.save = (k, v) => { mem.set(k, v); };
      await reloadSpace();
      if (!G.space) throw new Error(_t('ccws 공간을 불러오지 못했습니다'));
      resize();
      const av = Bag.kv('avatar', null), want = av && G.space.floors.find(f => f.n === av.floor && f.enter);
      if (want) { G.n = want.n; G.A.x = av.x; G.A.level = av.level && want.deck ? 1 : 0; } else { G.n = 1; G.A.x = 120; }
      await Use.recover();
      Use.checkMirrors();
      await G.refresh(); drawHud(); Bag.drawPockets(); initPad();
      listen();
      setInterval(checkFloor, 30000);
      boot.remove();
      cv.focus();
      requestAnimationFrame(frame);
      if (!Bag.kv('welcomed', false)) { Bag.setKv('welcomed', true); G.toast(_t('성채에 오신 것을 환영합니다 — 로비의 안내인 앞에서 f를 눌러 말을 걸어 보세요'), 6000); }
    } catch (e) { boot.textContent = (_t('ccws-web을 열 수 없습니다') + ': ') + e.message; }
  };
})(window);
