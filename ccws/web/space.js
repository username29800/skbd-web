/* ccws-web: the world — a side-scrolling castle drawn as pixel art, the avatar (kept only in this browser: never sent to
 * the server), floors and the elevator, input, and start-up.
 *
 * Keys: ← → / h l walk (Shift: run) · ↑ / k jump (lying: get up) · ↓ / j lie down / get up · f use what is in front
 * (an object on the map or a MapObj), else the object in the hand · Shift+F pick up the object in front · d put the
 * object in the hand on the floor · b bag · 1-9 hold a pocket · 0 empty hand · Esc close the top popup.
 * Elevator (its own space): ↑↓ / k j choose a floor · f / Enter go there, or step out on the floor it stands at (only
 * where the instance may enter) · ← → / h l / Esc step out. */
(function (root) {
  'use strict';
  const C = root.SBCcws, W = root.WSPC, Bag = root.CCWSBag, Use = root.CCWSUse, { $, esc } = WM;
  const cv = document.getElementById('world'), g = cv.getContext('2d');
  const api = (m, p, b) => W.api(m, p, b);
  const RANGE = 22, WALK = 80, RUN = 150, JUMP = 175, GRAV = 520;

  const G = root.CCWS = {
    space: null, n: 1, objects: [], torchesOff: new Set(), busy: false,
    A: { x: 520, y: 0, vy: 0, dir: 1, lying: false, phase: 0, moving: false },
    elev: null, // { at, sel, move: { from, to, t0, dur } | null, doors (0 closed .. 1 open) }
    keys: new Set(), near: null, cam: 0, S: 3, VW: 0, VH: 0, GY: 0, t: 0,
  };
  const floor = () => G.space.floors.find(f => f.n === G.n) || G.space.floors[0];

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
    if (s) G.toast('✓ 튜토리얼: ' + s[1], 2200);
    if (Use.boardWin && Use.boardWin.el.isConnected) Use.boardWin.redraw();
  };
  G.handChanged = () => G.progress('hold');
  const hash = s => { let h = 2166136261; for (const ch of String(s)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return h >>> 0; };
  const rnd = (a, b) => (hash(a * 7919 + b * 104729) % 1000) / 1000;

  /* ---------------- floors and objects ---------------- */
  G.refresh = async () => {
    try { const r = await api('GET', `/ccws/api/floors/${G.n}`); if (r.n === G.n) G.objects = r.objects; }
    catch (e) { if (e.status === 403) { G.toast('이 층에 머물 권한이 사라졌습니다 — 로비로 돌아갑니다', 4000); goFloor(1, null); } }
  };
  async function reloadSpace() { try { G.space = await api('GET', '/ccws/api/space'); W.info = { me: G.space.me }; } catch (e) { /* keep the last */ } }
  function goFloor(n, x) {
    G.n = n; G.objects = [];
    const f = floor(), el = f.mapobjs.find(o => o.kind === 'elevator');
    G.A.x = x != null ? x : el ? el.x : 200; G.A.y = 0; G.A.vy = 0; G.A.lying = false;
    G.refresh(); saveAvatar(); drawHud();
  }
  const saveAvatar = () => { clearTimeout(G.saveT); G.saveT = setTimeout(() => Bag.setKv('avatar', { floor: G.n, x: Math.round(G.A.x) }), 400); };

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
    elevEl.innerHTML = `<div style="font-weight:700;margin-bottom:6px">🛗 엘리베이터 — ${moving ? '이동 중…' : `${e.at}층`}</div>` + fl.slice().reverse().map(f => {
      const i = fl.indexOf(f), sel = i === e.sel, here = f.n === e.at;
      return `<div data-i="${i}" style="padding:4px 8px;margin:2px 0;border-radius:5px;cursor:pointer;display:flex;gap:8px;align-items:center;${sel ? 'background:#c08a2e;color:#22180e;font-weight:700' : 'background:rgba(255,255,255,.05)'}">
        <span style="width:2.2em;text-align:right;font-family:ui-monospace,monospace">${f.n}</span><span style="flex:1">${esc(f.name)}</span>${f.enter ? '' : '🔒'}${here ? ' ◀' : ''}</div>`;
    }).join('') + `<div style="font-size:11px;opacity:.8;margin-top:8px">↑↓ / k j 층 고르기 · f 이동 / 내리기 · ← → / Esc 내리기<br>🔒 인스턴스 인덱스에 없는 층: 문이 열려도 내릴 수 없습니다</div>`;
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
    if (!f.enter) { G.toast(`${f.n}층 (${f.name})에 들어갈 권한이 없습니다 — 다른 층을 고르세요`, 3500); return; }
    G.elev = null; if (elevEl) { elevEl.remove(); elevEl = null; }
    if (f.n !== G.n) goFloor(f.n, null); else { const el = floor().mapobjs.find(o => o.kind === 'elevator'); if (el) G.A.x = el.x; drawHud(); }
  }

  /* ---------------- input ---------------- */
  const typing = e => e.target && e.target.closest && (e.target.closest('input, textarea, select, [contenteditable="true"]') || (e.target.closest('.win') && e.target !== document.body));
  addEventListener('keydown', e => {
    if (typing(e) || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key;
    if (k === 'Escape') { const top = WM.focused; if (top && top.el.isConnected) { WM.close(top); e.preventDefault(); return; } if (G.elev) { elevExit(); e.preventDefault(); } return; }
    if (G.elev) { elevKey(k); e.preventDefault(); return; }
    if (/^[0-9]$/.test(k)) { Bag.hold(+k); e.preventDefault(); return; }
    if (k === 'b' || k === 'i') { Bag.open(); e.preventDefault(); return; }
    if (k === 'f') { interact(); e.preventDefault(); return; }
    if (k === 'F') { pickUp(); e.preventDefault(); return; }
    if (k === 'd') { putDown(); e.preventDefault(); return; }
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
    const x = G.A.x, objs = G.objects.filter(o => Math.abs(o.x - x) < RANGE).sort((a, b) => Math.abs(a.x - x) - Math.abs(b.x - x));
    if (objs.length) return { type: 'obj', item: objs[0] };
    const mos = floor().mapobjs.filter(o => C.MAPOBJS[o.kind] && C.MAPOBJS[o.kind].interact && Math.abs(o.x - x) < RANGE + 6).sort((a, b) => Math.abs(a.x - x) - Math.abs(b.x - x));
    return mos.length ? { type: 'map', item: mos[0] } : null;
  }
  function interact() {
    const n = G.near;
    if (n && n.type === 'obj') return Use.useMap(n.item.id).then(() => G.refresh());
    if (n && n.type === 'map') {
      const mo = n.item;
      if (mo.kind === 'elevator') return enterElevator();
      if (mo.kind === 'torch') { if (G.torchesOff.has(mo.id)) G.torchesOff.delete(mo.id); else G.torchesOff.add(mo.id); return; }
      return Use.mapObj(mo, floor(), G.objects, G.space.me);
    }
    const rec = Bag.held();
    if (!rec) return G.toast(Bag.kv('hand', 0) ? '이 주머니는 비어 있습니다' : '빈 손입니다 — 1-9로 주머니의 오브젝트를 드세요');
    if (!C.KINDS[rec.kind].tool) return G.toast(`${rec.name}: 쓰는 오브젝트가 아닙니다 (d로 놓을 수 있습니다)`);
    Use.useBag(rec.id);
  }
  async function putDown() {
    const rec = Bag.held(), f = floor();
    if (!rec) return G.toast('손에 든 것이 없습니다 — 1-9로 주머니의 오브젝트를 드세요');
    if (!f.write) return G.toast(`이 층에는 오브젝트를 놓을 수 없습니다 (sync/write 없음)`);
    if (Use.isOpen(rec.id)) return G.toast('이 오브젝트의 창을 먼저 닫으세요');
    if (G.busy) return;
    G.busy = true;
    try {
      const x = Math.max(16, Math.min(f.width - 16, G.A.x + G.A.dir * 14));
      await Use.place(rec, G.n, x);
      G.toast(`${rec.name}을(를) 바닥에 놓았습니다`);
      await G.refresh();
    } catch (e) { G.toast('놓지 못했습니다: ' + e.message, 5000); }
    finally { G.busy = false; }
  }
  async function pickUp() {
    const n = G.near;
    if (!n || n.type !== 'obj') return G.toast('앞에 주울 오브젝트가 없습니다');
    if (!floor().write) return G.toast('이 층에서는 오브젝트를 주울 수 없습니다 (sync/write 없음)');
    if (Use.isOpen(n.item.id)) return G.toast('이 오브젝트의 창을 먼저 닫으세요');
    if (G.busy) return;
    G.busy = true;
    try { const rec = await Use.pick(n.item); G.toast(`${rec.name}을(를) ${rec.slot ? `주머니 ${rec.slot}에` : '가방에'} 넣었습니다`); await G.refresh(); }
    catch (e) { G.toast('줍지 못했습니다: ' + e.message, 5000); }
    finally { G.busy = false; }
  }

  /* ---------------- HUD ---------------- */
  const hudFloor = document.getElementById('hud-floor'), bubble = document.getElementById('bubble');
  function drawHud() {
    const f = floor();
    hudFloor.innerHTML = G.elev ? '🛗 엘리베이터' : `${f.n}층 · ${esc(f.name)}<small>${f.kind === 'lobby' ? '로비 — 안내인과 게시판' : `워크스페이스 ${esc(f.ws || '')}`}${f.write ? '' : ' · 보기만'} · 놓인 오브젝트 ${G.objects.length}</small>`;
  }
  function placeBubble() {
    const n = G.near;
    if (!n || G.elev) { bubble.hidden = true; return; }
    const it = n.item, sx = (it.x - G.cam) * G.S, sy = (G.GY - 40) * G.S;
    if (n.type === 'obj') {
      const K = C.KINDS[it.kind];
      bubble.innerHTML = it.broken ? `${esc(K.icon)} <b>깨진 거울 · ${esc(it.name)}</b> · f 파괴 · Shift+F 줍기`
        : `${esc(K.icon)} <b>${esc(it.name)}</b>${it.note ? ' — ' + esc(it.note.slice(0, 40)) : ''} · f ${K.tool ? '사용' : '보기'} · Shift+F 줍기`;
    } else {
      const M = C.MAPOBJS[it.kind], lbl = it.kind === 'sign' ? `${floor().n}층 ${floor().name}` : it.name || M.label;
      bubble.innerHTML = `<b>${esc(lbl)}</b> · f ${it.kind === 'elevator' ? '타기' : it.kind === 'npc' ? '말 걸기' : it.kind === 'torch' ? '켜기/끄기' : it.kind === 'shelf' ? 'wspc-web에서 열기' : '보기'}`;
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
    const x = Math.round(o.x), GY = G.GY;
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
      default: break;
    }
  }
  function drawObject(o) {
    const x = Math.round(o.x), GY = G.GY, near = G.near && G.near.type === 'obj' && G.near.item.id === o.id;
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
      case 'lantern': R(x - 3, GY - 12, 6, 10, '#3a3a3a'); R(x - 2, GY - 11, 4, 8, o.lit ? '#ffd35a' : '#4a4030'); R(x - 1, GY - 14, 2, 2, '#3a3a3a'); R(x - 4, GY - 2, 8, 2, '#3a3a3a');
        if (o.lit) { g.fillStyle = 'rgba(255,200,100,0.14)'; g.beginPath(); g.arc(x, GY - 7, 22, 0, 7); g.fill(); } break;
      case 'crate': R(x - 8, GY - 14, 16, 14, '#8a6238'); R(x - 8, GY - 14, 16, 2, '#6b4a2e'); R(x - 8, GY - 2, 16, 2, '#6b4a2e'); R(x - 1, GY - 14, 2, 14, '#6b4a2e'); if (o.note) R(x - 5, GY - 9, 10, 4, '#f3e6c4'); break;
      default: R(x - 4, GY - 8, 8, 8, '#c08a2e');
    }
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
    if (held) { const hx = d > 0 ? x + 6 : x - 9; R(hx, y - 10, 3, 3, held.kind === 'mirror' || held.kind === 'shard' ? '#9fd8f0' : held.kind === 'lantern' ? '#ffd35a' : '#d9bb7a'); }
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
        if (e.move && now - e.move.t0 >= e.move.dur) { e.at = e.move.to; e.move = null; drawElev(); G.toast(`${e.at}층입니다${G.space.floors.find(f => f.n === e.at).enter ? '' : ' — 🔒 들어갈 권한이 없습니다'}`, 2200); }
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
    if (A.moving) { A.dir = dir; A.x = Math.max(12, Math.min(f.width - 12, A.x + dir * (G.shift ? RUN : WALK) * dt)); A.phase += dt * 8; saveAvatar(); G.progress('walk'); }
    if (A.y > 0 || A.vy > 0) { A.vy -= GRAV * dt; A.y = Math.max(0, A.y + A.vy * dt); if (A.y === 0) A.vy = 0; }
    G.cam = Math.max(0, Math.min(Math.max(0, f.width - G.VW), A.x - G.VW / 2));
    if (f.width < G.VW) G.cam = (f.width - G.VW) / 2;
    const prevNear = G.near; G.near = A.lying ? null : findNear();
    if ((prevNear && prevNear.item) !== (G.near && G.near.item)) drawHud();
    g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = '#0d0a07'; g.fillRect(0, 0, cv.width, cv.height);
    g.setTransform(G.S, 0, 0, G.S, -Math.round(G.cam * G.S), 0);
    drawWall(f);
    const vis = o => o.x > G.cam - 70 && o.x < G.cam + G.VW + 70;
    for (const o of f.mapobjs) if (vis(o) && (o.kind === 'pillar' || o.kind === 'window' || o.kind === 'banner')) drawMapObj(o, f);
    for (const o of f.mapobjs) if (vis(o) && !(o.kind === 'pillar' || o.kind === 'window' || o.kind === 'banner')) drawMapObj(o, f);
    for (const o of G.objects) if (vis(o)) drawObject(o);
    drawAvatar(A.x, G.GY, A);
    g.setTransform(1, 0, 0, 1, 0, 0);
    // names: the sign's floor name, the elevator's floor number
    g.font = `${Math.max(11, Math.round(3.4 * G.S))}px "Noto Serif KR", Georgia, serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
    for (const o of f.mapobjs) {
      if (!vis(o)) continue;
      if (o.kind === 'sign') { g.fillStyle = '#f3e6c4'; g.fillText(`${f.n}층`, (o.x - G.cam) * G.S, (G.GY - 28) * G.S); }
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
  async function checkFloor() {
    await reloadSpace();
    if (G.elev) {
      if (!G.space.floors.some(f => f.n === G.elev.at)) G.elev.at = 1;
      G.elev.sel = Math.max(0, Math.min(G.space.floors.length - 1, G.elev.sel)); drawElev();
    } else {
      const here = G.space.floors.find(f => f.n === G.n);
      if (!here) { G.toast('이 층의 워크스페이스가 삭제되었습니다 — 로비로 돌아갑니다', 4500); goFloor(1, null); }
      else if (!here.enter) { G.toast('이 층에 들어갈 권한이 사라졌습니다 — 로비로 돌아갑니다', 4000); goFloor(1, null); }
    }
    drawHud();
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
      if (!G.space) throw new Error('ccws 공간을 불러오지 못했습니다');
      resize();
      const av = Bag.kv('avatar', null), want = av && G.space.floors.find(f => f.n === av.floor && f.enter);
      if (want) { G.n = want.n; G.A.x = av.x; } else { G.n = 1; G.A.x = 120; }
      await Use.recover();
      Use.checkMirrors();
      await G.refresh(); drawHud(); Bag.drawPockets(); initPad();
      const q = W.INST ? '?inst=' + W.INST : '';
      const es = new EventSource('/ccws/api/events' + q);
      es.addEventListener('objects', ev => { try { const d = JSON.parse(ev.data); if (d.floor === G.n) G.refresh().then(drawHud); } catch (e) { /* ignore */ } });
      es.addEventListener('map', () => checkFloor());
      es.addEventListener('notices', () => { if (Use.boardWin && Use.boardWin.el.isConnected) Use.boardWin.redraw(); });
      setInterval(checkFloor, 30000);
      boot.remove();
      cv.focus();
      requestAnimationFrame(frame);
      if (!Bag.kv('welcomed', false)) { Bag.setKv('welcomed', true); G.toast('성채에 오신 것을 환영합니다 — 로비의 안내인 앞에서 f를 눌러 말을 걸어 보세요', 6000); }
    } catch (e) { boot.textContent = 'ccws-web을 열 수 없습니다: ' + e.message; }
  };
})(window);
