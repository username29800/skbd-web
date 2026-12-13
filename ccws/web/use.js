/* ccws-web: using objects (tool popups), the placing and picking-up procedures, and the MapObj dialogs.
 *
 * A handle wraps an object wherever it is:
 *   bag  the browser's copy (IndexedDB); a save replaces it, the state code counts up locally
 *   map  the server's copy; a save is atomic and carries the state code it started from (409 "behind" -> the latest
 *        state is loaded, the change applied to it again, and sent once more)
 * The apps are wspc-web's own (calculator, data conversion, text editor, chat) with the castle theme; their state is
 * the object's (opts.store -> object data, the textpad's text entry, the mirror's channel reference), and the sboard pad in
 * ccws mode for sketchboards. */
(function (root) {
  'use strict';
  const C = root.SBCcws, W = root.WSPC, Bag = root.CCWSBag, { $, esc } = WM;
  const api = (m, p, b) => W.api(m, p, b);
  const G = () => root.CCWS;
  const toast = (m, ms) => G().toast(m, ms);
  const open = new Map(); // object id -> window

  /* ---------------- handles ---------------- */
  function bagHandle(id) {
    const h = { where: 'bag', o: Bag.obj(id) };
    if (!h.o) throw new Error(_t('이 오브젝트가 가방에 없습니다'));
    h.save = async fn => { const o = Bag.obj(id) || h.o; fn(o); o.code = `${(parseInt(o.code, 10) || 0) + 1}-local`; h.o = o; await Bag.put(o); return o; };
    return h;
  }
  async function mapHandle(id) {
    const r = await api('GET', `/ccws/api/objects/${id}`);
    const h = { where: 'map', o: C.decode(r.sbml) };
    h.save = async fn => {
      for (let i = 0; ; i++) {
        const o = JSON.parse(JSON.stringify(h.o)); fn(o);
        try { const s = await api('POST', `/ccws/api/objects/${id}/state`, { code: h.o.code, sbml: C.encode(o) }); o.code = s.code; h.o = o; return o; }
        catch (e) {
          if (e.code !== 'behind' || i >= 3) throw e;
          h.o = C.decode((await api('GET', `/ccws/api/objects/${id}`)).sbml); // someone saved first: apply the change to the latest state
        }
      }
    };
    return h;
  }
  /** app state of an object as an opts.store (debounced saves) */
  function storeOf(h) {
    const t = {};
    return {
      load: (k, def) => (h.o.data && h.o.data[k] != null ? h.o.data[k] : def),
      save: (k, v) => { h.o.data = Object.assign({}, h.o.data, { [k]: v }); clearTimeout(t[k]); t[k] = setTimeout(() => h.save(o => { o.data = Object.assign({}, o.data, { [k]: v }); }).catch(e => toast((_t('저장 실패') + ': ') + e.message, 5000)), 500); },
    };
  }
  const titled = (h, extra) => `${h.o.name}${h.where === 'map' ? (' · ' + _t('맵')) : (' · ' + _t('가방'))}${extra || ''}`; // the window shows the icon itself

  /* ---------------- using an object ---------------- */
  async function use(h) {
    const o = h.o, key = o.id;
    if (open.has(key) && open.get(key).el.isConnected) { WM.focus(open.get(key)); return; }
    let win = null;
    const store = storeOf(h);
    switch (o.kind) {
      case 'calc': win = await W.apps.calc({ store, title: titled(h), icon: '∑' }); break;
      case 'convert': win = W.apps.convert({ store, title: titled(h), icon: '⇄' }); break;
      case 'textpad': {
        const t = o.text || { ext: 'txt', body: '' };
        const save = h.where === 'map' ? textpadMapSave(h) : body => h.save(x => { x.text = { ext: (x.text && x.text.ext) || t.ext, body }; });
        win = await W.apps.editor({ store, bound: { name: o.name, ext: t.ext, text: t.body, theme: 'ccws', icon: '📜', save } });
        break;
      }
      case 'sketch': win = await sketch(h, store); break;
      case 'mirror': win = await mirror(h); if (!win) return; break;
      case 'shard': {
        const s = o.data.shard;
        if (!s) throw new Error(_t('이 조각은 어떤 거울과도 이어져 있지 않습니다'));
        if (await gone(s.id)) { toast(('◇ ' + _t('이 조각의 거울은 깨졌습니다 — 채널이 사라졌습니다. 가방에서 버릴 수 있습니다')), 5000); return; }
        win = W.apps.chat({ store, mirror: { id: s.id, name: s.name, cred: { token: s.token } } });
        win.el.classList.add('ccws-light');
        break;
      }
      case 'note': win = note(h, store); break;
      case 'lantern': { const lit = !o.data.lit; await h.save(x => { x.data = Object.assign({}, x.data, { lit }); }); toast(lit ? ('🏮 ' + _t('랜턴을 켰습니다')) : _t('랜턴을 껐습니다')); G().refresh(); return; }
      case 'crate': {
        const v = await W.ask(`▣ ${o.name}`, _t('상자에 붙일 이름표'), (o.data && o.data.text) || ''); if (v == null) return;
        await h.save(x => { x.data = Object.assign({}, x.data, { text: v.slice(0, 200) }); }); G().refresh(); return;
      }
      default: toast(_t('쓸 수 없는 오브젝트입니다')); return;
    }
    if (win) { open.set(key, win); const prev = win.onClose; win.onClose = () => { const r = prev && prev(); if (r !== false) open.delete(key); return r; }; }
    G().progress('use');
  }
  const Use = root.CCWSUse = {
    async useBag(id) { try { await use(bagHandle(id)); } catch (e) { toast(e.message, 5000); } },
    async useMap(id) { try { await use(await mapHandle(id)); } catch (e) { toast(e.message, 5000); } },
    isOpen: id => open.has(id) && open.get(id).el.isConnected,
  };

  /* textpad on the map: several people may edit it at once. Each editor keeps the text it started from (the common
     base). A save that finds the object moved on (someone saved in between) merges three ways — base, mine, the
     latest — with SBDiff.merge3Text: changes that do not overlap are merged and saved; overlapping ones are not saved
     but come back to the editor as in-place branches, one variant per side (the other users' version, named after them,
     mine, and the common original), to be chosen, kept and saved again. data.textEdits logs who saved which state
     ({ by, n: state number, t }, the last 30) so the variants can be named. */
  const codeN = c => parseInt(c, 10) || 0;
  function textpadMapSave(h) {
    const me = W.INST || 'root';
    let base = { body: (h.o.text || {}).body || '', n: codeN(h.o.code) };
    const latest = async () => C.decode((await api('GET', `/ccws/api/objects/${h.o.id}`)).sbml);
    const authors = cur => {
      const since = ((cur.data && cur.data.textEdits) || []).filter(e => e.n > base.n), others = [...new Set(since.filter(e => e.by !== me).map(e => e.by))];
      return others.length ? others.join(', ') : since.length ? _t('{0} (다른 창)', me) : _t('다른 사용자');
    };
    return async mine => {
      let cur = h.o;
      for (let i = 0; i < 5; i++) {
        const theirs = (cur.text || {}).body || '';
        let out = mine, res = { saved: mine };
        if (theirs !== base.body) { // saved by someone else since this editor's base
          const who = authors(cur), m = SBDiff.merge3Text(base.body, mine, theirs);
          if (m.conflicts) {
            h.o = cur; base = { body: theirs, n: codeN(cur.code) }; // the next save starts from what is on the map now
            return Object.assign(branchesOf(m, who, me), { saved: theirs });
          }
          out = m.lines.join('\n'); res = { saved: out, text: out, message: _t('{0}의 변경과 합쳐 저장했습니다', who) };
        }
        const o = JSON.parse(JSON.stringify(cur));
        o.text = { ext: (cur.text && cur.text.ext) || 'txt', body: out };
        o.data = Object.assign({}, o.data, { textEdits: ((o.data && o.data.textEdits) || []).concat({ by: me, n: codeN(cur.code) + 1, t: Date.now() }).slice(-30) });
        try {
          const r = await api('POST', `/ccws/api/objects/${h.o.id}/state`, { code: cur.code, sbml: C.encode(o) });
          o.code = r.code; h.o = o; base = { body: out, n: codeN(r.code) };
          return res;
        } catch (e) { if (e.code !== 'behind') throw e; cur = await latest(); }
      }
      throw new Error(_t('다른 사람이 계속 저장하고 있습니다 — 잠시 뒤 다시 저장하세요'));
    };
  }
  /** the merged document with each conflict as an in-place branch: variants [others, mine, original], mine shown */
  function branchesOf(m, who, me) {
    const chunks = m.chunks.map(c => c.ok ? { ok: c.ok.slice() } : { v: { base: c.conflict.base.slice(), mine: c.conflict.mine.slice(), theirs: c.conflict.theirs.slice() } });
    const lines = [], branches = [];
    chunks.forEach((c, k) => {
      if (c.ok) { lines.push(...c.ok); return; }
      const v = c.v, three = [v.theirs, v.mine, v.base];
      if (three.some(x => !x.length)) { // a branch holds at least one line in every variant: take a neighbouring line along
        const prevFree = lines.length && !(branches.length && branches[branches.length - 1].end === lines.length - 1), next = chunks[k + 1];
        if (prevFree) { const l = lines.pop(); for (const x of three) x.unshift(l); }
        else if (next && next.ok && next.ok.length) { const l = next.ok.shift(); for (const x of three) x.push(l); }
        else for (const x of three) if (!x.length) x.push('');
      }
      const start = lines.length;
      lines.push(...v.mine);
      branches.push({ id: 'm' + Math.random().toString(36).slice(2, 7), start, end: start + v.mine.length - 1, merge: true, active: 1,
        variants: three.map(x => x.slice()), names: [_t('{0}의 변경', who), _t('나 ({0})', me), _t('원래 (공통)')] });
    });
    return { text: lines.join('\n'), branches,
      message: _t('{0}이(가) 같은 부분을 먼저 고쳐 저장했습니다 — 겹친 {1}곳을 분기로 나눴습니다(아직 저장 안 됨). 남길 변형을 고르고 keep ✓ 한 뒤 다시 저장하세요', who, branches.length) };
  }

  /* note: a sheet of writing */
  function note(h, store) {
    const win = WM.open({ title: titled(h), icon: '✉', width: 440, height: 380 });
    win.body.innerHTML = `<div class="toolbar"><span class="muted">${_t('쪽지 — 쓰는 대로 저장됩니다')}</span></div><textarea class="note-paper" maxlength="4000"></textarea>`;
    const ta = win.body.querySelector('textarea');
    ta.value = store.load('text', '');
    ta.oninput = () => store.save('text', ta.value);
    setTimeout(() => ta.focus(), 0);
    return win;
  }

  /* sketchboard: the sboard pad in ccws mode over the object's canvases (pad canvases ob_<id>_<n>). The pad's own
     settings live in the object (data.pad = { cfg, canvas }), not in the browser: the pad takes them from
     window.CCWSPadSeed[<prefix>] when it starts and reports every change ({ ccws: 'cfg', cfg }); cfg.themeMode is the
     ccws light / dark theme, data.pad.canvas the canvas last opened. */
  async function sketch(h, store) {
    const o = h.o, base = (W.INST ? '/' + W.INST : '') + '/', prefix = 'ob_' + o.id + '_';
    const pad = Object.assign({ cfg: {}, canvas: null }, store.load('pad', {}));
    let mode = pad.cfg.themeMode === 'dark' ? 'dark' : 'light';
    const keep = () => { root.CCWSPadSeed[prefix] = pad.cfg; store.save('pad', { cfg: pad.cfg, canvas: pad.canvas }); };
    root.CCWSPadSeed = root.CCWSPadSeed || {};
    root.CCWSPadSeed[prefix] = pad.cfg;
    let list;
    if (o.canvases && o.canvases.length) list = (await api('POST', '/ccws/api/sketch/open', { id: o.id, canvases: h.where === 'bag' ? o.canvases : undefined })).canvases;
    else { list = [await api('POST', '/ccws/api/sketch/new', { id: o.id, n: 1, name: 'canvas 1' })]; await h.save(x => { x.canvases = [{ n: 1, name: 'canvas 1', doc: '' }]; }); }
    let cur = list.find(c => c.n === pad.canvas) || list[0];
    const win = WM.open({ title: titled(h), icon: '✎', width: Math.min(1100, innerWidth - 30), height: Math.min(760, innerHeight - 100) });
    win.body.style.display = 'flex'; win.body.style.flexDirection = 'column'; win.body.style.overflow = 'hidden';
    const bar = $('div', 'toolbar sketch-tabs'), f = $('iframe');
    f.style.cssText = 'flex:1;width:100%;min-height:0;border:0;background:#222';
    win.body.append(bar, f);
    const go = () => {
      if (pad.canvas !== cur.n) { pad.canvas = cur.n; keep(); }
      f.src = `${base}?ccws=${mode}&only=${encodeURIComponent(prefix)}&canvas=${encodeURIComponent(cur.pad)}`;
    };
    const onCfg = e => {
      if (e.source !== f.contentWindow || !e.data || e.data.ccws !== 'cfg' || !e.data.cfg || typeof e.data.cfg !== 'object') return;
      pad.cfg = e.data.cfg; mode = pad.cfg.themeMode === 'dark' ? 'dark' : 'light'; keep(); drawBar();
    };
    addEventListener('message', onCfg);
    /** ask the pad to commit what it still holds (a canvas the object should keep is the server's state) */
    const flush = () => new Promise(resolve => {
      if (!f.contentWindow) return resolve(false);
      const done = ok => { removeEventListener('message', on); clearTimeout(tm); resolve(ok); };
      const on = e => { if (e.source === f.contentWindow && e.data && e.data.ccws === 'flushed') done(!!e.data.ok); };
      const tm = setTimeout(() => done(false), 5000);
      addEventListener('message', on);
      f.contentWindow.postMessage({ ccws: 'flush' }, location.origin);
    });
    let saving = null;
    const save = async quiet => {
      if (saving) return saving;
      saving = (async () => {
        await flush();
        const r = await api('POST', '/ccws/api/sketch/pull', { id: o.id, ns: list.map(c => c.n) });
        await h.save(x => { x.canvases = list.map(c => ({ n: c.n, name: c.name, doc: (r.canvases.find(d => d.n === c.n) || {}).doc || ((x.canvases || []).find(d => d.n === c.n) || {}).doc || '' })); });
        if (!quiet) toast(_t('스케치보드를 저장했습니다 (캔버스 {0}개)', list.length));
      })().finally(() => { saving = null; });
      return saving;
    };
    const drawBar = () => {
      bar.innerHTML = '';
      for (const c of list) { const b = $('button', 'btn' + (c === cur ? ' on' : ''), esc(c.name)); b.title = c.pad; b.onclick = async () => { if (c === cur) return; await flush(); cur = c; drawBar(); go(); }; bar.append(b); }
      const add = $('button', 'btn', ('＋ ' + _t('캔버스'))); add.title = _t('a new canvas bound to this sketchboard');
      add.onclick = async () => {
        try {
          const n = Math.max(0, ...list.map(c => c.n)) + 1;
          const c = await api('POST', '/ccws/api/sketch/new', { id: o.id, n, name: `canvas ${n}` });
          list.push(c); await flush(); cur = c; await save(true); drawBar(); go();
        } catch (e) { toast(e.message, 5000); }
      };
      const ren = $('button', 'btn', '✎'); ren.title = _t('rename this canvas');
      ren.onclick = async () => { const v = await W.ask(_t('캔버스 이름'), _t('이름'), cur.name); if (!v || !v.trim()) return; cur.name = v.trim().slice(0, 40); drawBar(); save(true).catch(e => toast(e.message, 5000)); };
      const theme = $('button', 'btn', mode === 'dark' ? ('☀ ' + _t('라이트')) : ('◐ ' + _t('다크'))); theme.title = _t('ccws light / dark theme of the pad');
      theme.onclick = async () => { await flush(); mode = mode === 'dark' ? 'light' : 'dark'; pad.cfg = Object.assign({}, pad.cfg, { themeMode: mode }); keep(); drawBar(); go(); };
      const sv = $('button', 'btn', ('💾 ' + _t('저장'))); sv.title = _t('keep the canvases in the object'); sv.onclick = () => save().catch(e => toast((_t('저장 실패') + ': ') + e.message, 5000));
      bar.append(add, ren, $('span', 'grow'), theme, sv);
    };
    drawBar(); go();
    win.onClose = () => { removeEventListener('message', onCfg); save(true).then(() => toast(_t('스케치보드를 저장했습니다')), e => toast((_t('저장 실패') + ': ') + e.message, 5000)); };
    return win;
  }

  /* mirror: wspc-web's chat on the one channel the mirror refers to (o.channel = { id, key, name }; the channel data
     itself stays on the server). A mirror whose channel is gone turns into a broken mirror, which can be destroyed. */
  /** is the channel gone from the server? */
  async function gone(id) { return (await api('POST', '/ccws/api/mirrors/check', { ids: [id] })).missing.length > 0; }
  async function ensureChannel(h) {
    let ch = h.o.channel;
    if (ch) return ch;
    const r = await api('POST', '/ccws/api/mirrors', { name: h.o.name.slice(0, 24) });
    ch = { id: r.id, key: r.key, name: r.name };
    await h.save(x => { x.channel = ch; });
    return ch;
  }
  /** mark a mirror broken (its channel is gone) and offer to destroy it */
  async function broken(h) {
    if (!h.o.data.broken) await h.save(x => { x.data = Object.assign({}, x.data, { broken: true }); });
    if (h.where === 'bag') await Bag.update(h.o.id, { broken: true });
    G().refresh();
    if (confirm(('🪞 ' + _t('{0}은(는) 깨진 거울입니다 — 가리키던 채널이 사라졌습니다.\n\n파괴할까요? 오브젝트가 영구히 사라집니다.', h.o.name)))) await Use.destroy(h.o.id, h.where);
    else toast(_t('깨진 거울은 가방이나 맵에서 언제든 파괴할 수 있습니다'));
  }
  async function mirror(h) {
    const o = h.o;
    if (o.data.broken || (o.channel && await gone(o.channel.id))) { await broken(h); return null; }
    const ch = await ensureChannel(h);
    const win = W.apps.chat({ store: storeOf(h), mirror: { id: ch.id, name: ch.name, cred: { key: ch.key } } });
    win.el.classList.add('ccws-light');
    return win;
  }
  /** destroy a broken mirror: from the bag (deleted here) or from the map (the server checks that it is broken) */
  Use.destroy = async function (id, where) {
    if (where === 'bag') { await Bag.del(id); toast(('💥 ' + _t('깨진 거울을 파괴했습니다'))); return; }
    await api('POST', `/ccws/api/objects/${id}/destroy`, {});
    toast(('💥 ' + _t('깨진 거울을 파괴했습니다'))); G().refresh();
  };
  /** find the bag's mirrors whose channel is gone and mark them broken */
  Use.checkMirrors = async function () {
    const recs = Bag.visible().filter(r => r.kind === 'mirror' && !r.broken);
    const refs = recs.map(r => { try { return [r.id, (Bag.obj(r.id).channel || {}).id]; } catch (e) { return [r.id, null]; } }).filter(x => x[1]);
    if (!refs.length) return;
    let missing = [];
    try { missing = (await api('POST', '/ccws/api/mirrors/check', { ids: refs.map(x => x[1]) })).missing; } catch (e) { return; }
    for (const [id, cid] of refs) if (missing.includes(cid)) { const o = Bag.obj(id); o.data = Object.assign({}, o.data, { broken: true }); await Bag.put(o, { broken: true }); }
  };
  /** a shard of a mirror in the bag: an invitation to its channel */
  Use.makeShard = async function (id) {
    const h = bagHandle(id);
    if (h.o.data.broken || (h.o.channel && await gone(h.o.channel.id))) return broken(h);
    const ch = await ensureChannel(h);
    const s = await api('POST', `/ccws/api/mirrors/${ch.id}/shards`, { key: ch.key });
    const r = await Bag.make('shard', _t('{0}의 조각', ch.name).slice(0, 40), { shard: { id: ch.id, token: s.token, name: ch.name } });
    toast(('◇ ' + _t('거울 조각을 만들었습니다{0} — 맵에 놓아 두면 주운 사람이 채널에 들어옵니다', r.slot ? (' (' + _t('주머니 {0}', r.slot) + ')') : '')));
    G().progress('shard');
    if (Bag.win && Bag.show) Bag.show(r.id);
  };

  /* ---------------- placing (d) and picking up ---------------- */
  /** 1 placement request -> allowed · 2 data -> ready · 3 ACK -> placed on the server, hidden and then removed here */
  Use.place = async function (rec, floor, x, level, thrown) {
    const sbml = Bag.sbml(rec.id); // the bag keeps .skbd; the server keeps placed objects as .sbml
    const t = await api('POST', '/ccws/api/place', { floor, x: Math.round(x), level: level || 0, id: rec.id, kind: rec.kind, size: sbml.length, throw: thrown || undefined });
    await api('POST', `/ccws/api/place/${t.ticket}/data`, { sbml });
    await Bag.update(rec.id, { hidden: true }); // on its way out: hidden until the server has it
    let r;
    try { r = await api('POST', `/ccws/api/place/${t.ticket}/ack`, {}); }
    catch (e) { await Bag.update(rec.id, { hidden: false }); throw e; }
    await Bag.del(rec.id);
    if (!thrown) G().progress('place');
    return r;
  };
  /** a throw is a placement with a flight: the server works out where it lands from { x0, y0, vx, vy } and records the
   *  flight (start, formula, landing, time) so that everyone on the floor sees it fly */
  Use.throwObject = (rec, floor, th, level) => Use.place(rec, floor, th.x0, level, th);
  /** the same with the roles swapped: 1 pick-up request -> allowed · 2 the server sends the data · 3 ready -> ACK (removed
   *  from the map) -> shown in the bag */
  Use.pick = async function (summary) {
    const t = await api('POST', '/ccws/api/pick', { id: summary.id });
    const d = await api('GET', `/ccws/api/pick/${t.ticket}`);
    const o = C.decode(d.sbml);
    if (Bag.items.has(o.id)) await Bag.del(o.id);
    const rec = await Bag.put(o, { hidden: true, slot: null });
    try { await api('POST', `/ccws/api/pick/${t.ticket}/ready`, {}); }
    catch (e) { await Bag.del(rec.id); throw e; }
    const slot = Bag.landing();
    await Bag.update(rec.id, { hidden: false, slot });
    G().progress('pick');
    return Bag.items.get(rec.id);
  };
  /** objects left hidden by an interrupted procedure: on the map -> it went there; not there -> back in the bag */
  Use.recover = async function () {
    for (const rec of [...Bag.items.values()].filter(r => r.hidden)) {
      try { await api('GET', `/ccws/api/objects/${rec.id}`); await Bag.del(rec.id); }
      catch (e) { if (e.status === 404) await Bag.update(rec.id, { hidden: false }); }
    }
  };

  /* ---------------- MapObjs ---------------- */
  const TUTORIAL = [
    ['walk', _t('← → (또는 h l)로 걸어 보세요')], ['jump', _t('↑ (k)로 뛰어 보세요')], ['lie', _t('↓ (j)로 누웠다가 다시 ↓로 일어나세요')],
    ['bag', _t('b로 가방을 여세요')], ['make', _t('가방의 "도구 꺼내기"에서 쪽지를 꺼내세요')], ['hold', _t('숫자키로 그 주머니 칸을 손에 드세요')],
    ['use', _t('f로 손에 든 오브젝트를 써 보세요')], ['place', _t('d로 바닥에 놓으세요')], ['pick', _t('놓은 오브젝트 앞에서 Shift+F로 주우세요')],
    ['elevator', _t('엘리베이터 앞에서 f를 눌러 타 보세요')], ['shard', _t('대화용 거울을 꺼내 거울 조각을 만들어 보세요')],
  ];
  Use.TUTORIAL = TUTORIAL;
  function steps() {
    const done = Bag.kv('tutorial', {});
    return `<ul class="steps">${TUTORIAL.map(([k, t]) => `<li class="${done[k] ? 'done' : ''}">${esc(t)}</li>`).join('')}</ul>`;
  }
  const TOPICS = {
    '조작법': _t('← → 또는 h l로 걷고 (Shift를 누르면 달립니다), ↑ 또는 k로 뛰고, ↓ 또는 j로 눕거나 일어납니다. f는 앞에 있는 것을 쓰거나 말을 걸고, 앞에 아무것도 없으면 손에 든 오브젝트를 씁니다. d는 손에 든 오브젝트를 바닥에 놓습니다. Shift+F로 앞의 오브젝트를 줍습니다. Esc는 맨 위 창을 닫습니다.'),
    '가방과 주머니': _t('b로 가방을 엽니다. 가방은 끝없이 들어가는 개인 보관함이고, 도구도 여기서 꺼냅니다. 주머니는 1부터 9까지 숫자키로 바로 손에 드는 칸이고, 0은 언제나 빈 손입니다. 가방과 주머니의 물건은 이 브라우저에만 있습니다 — 맵에 놓을 때만 성채로 건너갑니다.'),
    '도구': _t('계산기, 변환의 서판, 스케치보드, 텍스트패드, 대화용 거울이 있습니다. 쓰면 창이 열리고, 하던 일은 그 오브젝트 안에 그대로 남아서 다음에 쓸 때 돌아옵니다. 맵에 놓인 도구는 그 층에 들어올 수 있는 누구나 함께 씁니다.'),
    '층과 엘리베이터': _t('1층은 이 로비이고, 위층은 저마다 하나의 워크스페이스입니다. 그 워크스페이스의 인스턴스 인덱스에 든 분만 내릴 수 있어요. 권한이 없는 층에서는 엘리베이터 문이 열려도 나갈 수 없고, 다른 층으로만 갈 수 있답니다.'),
    '거울로 대화하기': _t('대화용 거울은 채팅 채널 하나를 품고 있어요. 가방에서 거울 조각을 만들어 맵에 놓아 두면, 그 조각을 주워 쓰는 사람이 채널에 들어옵니다. 쓴 조각은 가방에 남으니 언제든 다시 들어올 수 있지요.'),
  };
  function npc(mo) {
    const win = WM.open({ title: mo.name || _t('안내인'), icon: '🧝', width: 520, height: 460 });
    const say = (text, back) => {
      win.body.innerHTML = `<div class="talk"><div class="say"><span class="who">${esc(mo.name || _t('안내인'))}</span><br>${text}</div><div class="opts"></div></div>`;
      const opts = win.body.querySelector('.opts');
      const O = (label, fn) => { const b = $('button', 'btn', esc(label)); b.onclick = fn; opts.append(b); };
      if (back) O(('◀ ' + _t('다른 이야기')), home);
      return O;
    };
    function home() {
      const O = say(_t('어서 오세요, 성채의 공동 작업 공간에! 무엇이 궁금하신가요?'));
      for (const k of Object.keys(TOPICS)) O(_t(k), () => say(esc(TOPICS[k]), true));
      O(('📜 ' + _t('튜토리얼')), () => { say(_t('차례대로 해 보세요. 마친 일은 줄이 그어집니다.{0}', steps()), true); });
      O(_t('안녕히'), () => WM.close(win));
    }
    home();
    G().progress('npc');
    return win;
  }
  async function board(me) {
    const win = WM.open({ title: _t('게시판'), icon: '📋', width: 560, height: 520 });
    let tab = 'notices';
    const draw = async () => {
      if (!win.el.isConnected) return;
      win.body.innerHTML = `<div class="toolbar"><button data-t="notices" class="${tab === 'notices' ? 'on' : ''}">📢 ${_t('공지사항')}</button><button data-t="tutorial" class="${tab === 'tutorial' ? 'on' : ''}">📜 ${_t('튜토리얼')}</button><span class="grow"></span>${me.notices && tab === 'notices' ? `<button data-new>＋ ${_t('공지 쓰기')}</button>` : ''}</div><div class="pad" data-c style="padding:10px 14px"></div>`;
      for (const b of win.body.querySelectorAll('[data-t]')) b.onclick = () => { tab = b.dataset.t; draw(); };
      const c = win.body.querySelector('[data-c]');
      if (tab === 'tutorial') { c.innerHTML = `<p>${_t('성채에 처음 오셨다면 이 순서대로 해 보세요. 로비의 안내인에게 말을 걸어도 됩니다.')}</p>${steps()}`; return; }
      const nb = win.body.querySelector('[data-new]');
      if (nb) nb.onclick = async () => {
        const v = await W.form(_t('공지 쓰기'), [{ name: 'title', label: _t('제목') }, { name: 'text', label: _t('내용'), type: 'textarea', rows: 8 }], _t('게시'));
        if (!v) return;
        try { await api('POST', '/ccws/api/notices', { title: v.title, text: v.text }); draw(); } catch (e) { toast(e.message, 5000); }
      };
      let list = [];
      try { list = await api('GET', '/ccws/api/notices'); } catch (e) { c.innerHTML = `<span class="err">${esc(e.message)}</span>`; return; }
      c.innerHTML = list.length ? '' : `<p class="muted">${_t('아직 공지가 없습니다.')}</p>`;
      if (!me.notices) c.insertAdjacentHTML('beforeend', `<p class="muted" style="font-size:12px">${_t('공지는 sys/canvas와 sys/destructive 권한을 가진 인스턴스만 올립니다.')}</p>`);
      for (const n of list) {
        const el = $('div', 'notice', `<h4>${esc(n.title)}</h4><div style="white-space:pre-wrap">${esc(n.text)}</div><div class="meta">${esc(n.by)} · ${new Date(n.t).toLocaleString()}</div>`);
        if (me.notices) { const d = $('button', 'btn small', _t('삭제')); d.onclick = async () => { if (!confirm(_t('공지 "{0}"을(를) 지울까요?', n.title))) return; try { await api('DELETE', `/ccws/api/notices/${n.id}`); draw(); } catch (e) { toast(e.message, 5000); } }; el.querySelector('.meta').append(' ', d); }
        c.append(el);
      }
    };
    win.redraw = draw;
    Use.boardWin = win;
    draw();
    return win;
  }
  function sign(f, objs) {
    const win = WM.open({ title: _t('{0}층 · {1}', f.n, f.name), icon: '🪧', width: 420, height: 300 });
    win.body.innerHTML = `<div class="talk"><div class="say"><span class="who">${_t('{0}층 — {1}', esc(f.n), esc(f.name))}</span><br>
      ${_t('이 층은 wspc-web 워크스페이스 {0}입니다.', `<span class="mono">${esc(f.ws || '')}</span>`)}<br>
      ${_t('놓인 오브젝트 {0}개 · {1}', objs.length, f.write ? _t('오브젝트를 놓고 줍고 쓸 수 있습니다') : _t('보기만 할 수 있습니다 (sync/write 없음)'))}<br>
      ${_t('오브젝트는 이 워크스페이스의 {0} 폴더에 엔트리로 남습니다 (이름 구분자 {1}).', '<b>ccws</b>', '<span class="mono">ob:</span>')}</div></div>`;
    return win;
  }
  function shelf(f) {
    if (!f.ws) return toast(_t('이 층의 워크스페이스를 알 수 없습니다'));
    localStorage.setItem('wspc.ws@' + (W.INST || 'root'), f.ws);
    window.open((W.INST ? '/' + W.INST : '') + '/wspc', '_blank');
    toast(('📚 ' + _t('{0} 워크스페이스를 wspc-web에서 엽니다', f.name)));
  }
  /** f on a MapObj */
  Use.mapObj = function (mo, floor, objs, me) {
    if (mo.kind === 'npc') return npc(mo);
    if (mo.kind === 'board') return board(me);
    if (mo.kind === 'sign') return sign(floor, objs);
    if (mo.kind === 'shelf') return shelf(floor);
    return null;
  };
})(window);
