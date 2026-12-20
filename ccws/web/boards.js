/* ccws-web: the MapObjs of a workspace floor that keep data in the floor's workspace — the quest board (todo list), the
 * bounty board (issue tracker with a markdown editor and attachments), the memo and image boards (anonymous), the vault
 * (the floor's gold) and the shop (decorations, special objects, the floor extension) — and the sounds of the sound
 * decorations. Every change is one request to the server (/ccws/api/floors/<n>/boards/<board>, …/vault, …/shop). */
(function (root) {
  'use strict';
  const C = root.SBCcws, W = root.WSPC, Bag = root.CCWSBag, { $, esc } = WM;
  const api = (m, p, b) => W.api(m, p, b);
  const G = () => root.CCWS;
  const toast = (m, ms) => G().toast(m, ms);
  const B = root.CCWSBoards = { wins: {} };
  const size = n => n >= 1048576 ? `${+(n / 1048576).toFixed(n % 1048576 ? 1 : 0)} MiB` : n >= 1024 ? `${+(n / 1024).toFixed(n % 1024 ? 1 : 0)} KiB` : `${n} B`;
  const when = t => new Date(t).toLocaleString([], { year: '2-digit', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  const button = (label, fn, title, cls) => { const b = $('button', 'btn' + (cls ? ' ' + cls : ''), label); if (title) b.title = title; b.onclick = async e => { e.stopPropagation(); try { await fn(); } catch (err) { toast(err.message, 5000); } }; return b; };
  /** one window per board and floor; reopening focuses it. redraw() is called again when the board changes */
  function boardWin(key, title, icon, w, h, draw) {
    const old = B.wins[key];
    if (old && old.el.isConnected) { WM.focus(old); old.redraw(); return old; }
    const win = B.wins[key] = WM.open({ title, icon, width: Math.min(w, innerWidth - 30), height: Math.min(h, innerHeight - 110), onClose: () => { delete B.wins[key]; } });
    win.body.classList.add('ccws-board');
    win.redraw = () => draw(win).catch(e => { win.body.innerHTML = `<p class="err">${esc(e.message)}</p>`; });
    win.redraw();
    return win;
  }
  /** the server says a board / the vault changed (an event): redraw the open windows of that floor */
  B.changed = (floor, what) => { for (const k in B.wins) if (k.startsWith(`${floor}:${what}`) && B.wins[k].el.isConnected) B.wins[k].redraw(); };
  const P = (f, board) => `/ccws/api/floors/${f.n}/boards/${board}`;
  const op = async (f, board, body) => { const r = await api('POST', P(f, board), body); B.changed(f.n, board); return r; };

  /* ================= quest board ================= */
  const QSTATE = { active: _t('진행 중'), paused: _t('일시정지'), stopped: _t('중단'), completed: _t('완료') };
  B.quest = f => boardWin(`${f.n}:quest`, _t('퀘스트 게시판 · {0}층', f.n), '📋', 640, 560, async win => {
    const r = await api('GET', P(f, 'quest'));
    win.body.innerHTML = '';
    const top = $('div', 'qb-add');
    if (r.write) {
      const name = $('input'); name.placeholder = _t('새 퀘스트 이름'); name.maxLength = 80;
      const phases = $('input'); phases.type = 'number'; phases.min = 1; phases.max = 99; phases.value = 3; phases.title = _t('페이즈 수');
      const pri = $('select'); pri.title = _t('중요도 (우선순위)'); pri.innerHTML = [5, 4, 3, 2, 1].map(n => `<option value="${n}"${n === 3 ? ' selected' : ''}>${'★'.repeat(n)}</option>`).join('');
      const add = button(('＋ ' + _t('추가')), async () => { await op(f, 'quest', { op: 'add', name: name.value, phases: +phases.value, priority: +pri.value }); name.value = ''; });
      name.onkeydown = e => { if (e.key === 'Enter') add.click(); };
      top.append(name, $('span', 'muted', _t('페이즈')), phases, pri, add);
    } else top.append($('span', 'muted', _t('이 층에서는 보기만 할 수 있습니다 (sync/write 없음)')));
    const list = $('div', 'qb-list');
    if (!r.items.length) list.append($('p', 'muted', _t('퀘스트가 없습니다.')));
    for (const q of r.items) { // already sorted: priority, high first
      const full = q.done >= q.phases, row = $('div', 'qb-item st-' + q.state);
      row.innerHTML = `<div class="qb-head"><span class="pri" title="${_t('중요도 {0}', q.priority)}">${'★'.repeat(q.priority)}${'☆'.repeat(5 - q.priority)}</span> <b>${esc(q.name)}</b> <span class="badge">${QSTATE[q.state] || q.state}</span></div>
        <div class="bar" title="${_t('{0}/{1} 페이즈', q.done, q.phases)}"><i style="width:${Math.round(100 * q.done / q.phases)}%"></i><span>${q.done} / ${q.phases}</span></div>`;
      const acts = $('div', 'qb-acts');
      if (r.write && q.state !== 'completed') {
        if (q.state === 'active') {
          acts.append(button('−', () => op(f, 'quest', { op: 'progress', id: q.id, done: Math.max(0, q.done - 1) }), _t('완료한 페이즈 하나 빼기')),
            button('＋', () => op(f, 'quest', { op: 'progress', id: q.id, done: Math.min(q.phases, q.done + 1) }), _t('페이즈 하나 완료')),
            button('⚙', async () => {
              const v = await W.ask(_t('퀘스트 고치기'), _t('이름 | 페이즈 수 | 중요도(1-5)'), `${q.name} | ${q.phases} | ${q.priority}`); if (!v) return;
              const [n, ph, pr] = v.split('|').map(s => s.trim());
              await op(f, 'quest', { op: 'progress', id: q.id, name: n, phases: +ph, priority: +pr, done: Math.min(q.done, +ph || q.phases) });
            }, _t('이름, 페이즈 수, 중요도 바꾸기')));
        }
        if (full) acts.append(button(('✔ ' + _t('완료 처리')), () => op(f, 'quest', { op: 'complete', id: q.id })));
        else if (q.state === 'active') acts.append(button(('⏸ ' + _t('일시정지')), () => op(f, 'quest', { op: 'pause', id: q.id })), button(('⏹ ' + _t('중단')), () => op(f, 'quest', { op: 'stop', id: q.id })));
        else acts.append(button(('▶ ' + _t('재개')), () => op(f, 'quest', { op: 'resume', id: q.id })));
      }
      if (r.write && (q.state === 'completed' || q.state === 'paused' || q.state === 'stopped'))
        acts.append(button(('🗑 ' + _t('삭제')), async () => { if (confirm(_t('퀘스트 "{0}"을(를) 삭제할까요?', q.name))) await op(f, 'quest', { op: 'delete', id: q.id }); }));
      row.append(acts);
      list.append(row);
    }
    win.body.append(top, list);
  });

  /* ================= bounty board ================= */
  const BSTATE = { open: _t('열림'), paused: _t('일시정지'), stopped: _t('중단'), done: _t('완료') };
  /** two tabs: the list (filter by kind, newest first, a new issue) and the detail of the chosen issue (its content,
   *  attachments and what its author / the author's direct parent / the owner may do). Choosing an issue opens the
   *  detail tab; ← 목록 goes back. */
  B.bounty = f => {
    let filter = '', sel = null, tab = 'list';
    return boardWin(`${f.n}:bounty`, _t('현상금 게시판 · {0}층', f.n), '📜', 760, 600, async win => {
      const r = await api('GET', P(f, 'bounty'));
      const it = r.items.find(x => x.id === sel);
      if (!it) { sel = null; tab = 'list'; } // deleted meanwhile
      win.body.innerHTML = '<div class="bb"><div class="bb-tabs" role="tablist"></div><div class="bb-page"></div></div>';
      const tabs = win.body.querySelector('.bb-tabs'), page = win.body.querySelector('.bb-page');
      const tabBtn = (id, label, title, disabled) => {
        const b = $('button', 'bb-tab' + (tab === id ? ' on' : ''), label); b.type = 'button'; b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(tab === id));
        b.title = title; b.disabled = !!disabled; b.onclick = () => { tab = id; win.redraw(); }; tabs.append(b);
      };
      tabBtn('list', `📋 ${_t('목록')} <span class="n">${r.items.length}</span>`, _t('이슈 목록'));
      tabBtn('detail', it ? `📄 ${_t('세부')} · <span class="t">${esc(it.title)}</span>` : ('📄 ' + _t('세부')), it ? _t('고른 이슈의 내용') : _t('목록에서 이슈를 고르세요'), !it);
      if (tab === 'detail' && it) return issueDetail(page, it);
      page.innerHTML = '<div class="bb-tools"></div><div class="bb-list"></div>';
      const tools = page.querySelector('.bb-tools'), list = page.querySelector('.bb-list');
      const fsel = $('select'); fsel.title = _t('이슈 종류로 거르기');
      fsel.innerHTML = `<option value="">${_t('모든 종류')}</option>` + Object.entries(C.BOUNTY_TYPES).map(([k, v]) => `<option value="${k}"${k === filter ? ' selected' : ''}>${esc(v)}</option>`).join('');
      fsel.onchange = () => { filter = fsel.value; win.redraw(); };
      tools.append(fsel);
      if (r.write) tools.append(button(('＋ ' + _t('새 이슈')), () => newIssue(f)));
      const items = r.items.filter(it => !filter || it.type === filter); // newest first (server)
      if (!items.length) list.append($('p', 'muted', _t('이슈가 없습니다.')));
      for (const it of items) {
        const row = $('div', 'bb-item st-' + it.state + (it.id === sel ? ' sel' : ''));
        row.innerHTML = `<span class="badge t-${it.type}">${esc(C.BOUNTY_TYPES[it.type] || it.type)}</span> <b>${esc(it.title)}</b>
          <div class="muted">${esc(it.by)} · ${when(it.t)} · ${BSTATE[it.state]}${it.reward ? ` · 🪙 ${it.reward}` : ''}${it.attach && it.attach.length ? ` · 📎 ${it.attach.length}` : ''}</div>`;
        row.onclick = () => { sel = it.id; tab = 'detail'; win.redraw(); };
        list.append(row);
      }
    });
    function issueDetail(detail, it) {
      detail.classList.add('bb-detail');
      const back = button(('← ' + _t('목록')), () => { tab = 'list'; B.wins[`${f.n}:bounty`].redraw(); }, _t('이슈 목록으로'), 'small bb-back');
      detail.append(back);
      detail.insertAdjacentHTML('beforeend', `<h3><span class="badge t-${it.type}">${esc(C.BOUNTY_TYPES[it.type])}</span> ${esc(it.title)}</h3>
        <div class="muted">${_t('작성 {0} · {1} · 상태 {2}{3} · 보상 🪙 {4} (이 층 금고로){5}', esc(it.by), when(it.t), BSTATE[it.state], it.closedBy ? ` (${esc(it.closedBy)}, ${when(it.closedAt)})` : '', it.reward, it.editedAt ? (' · ' + _t('수정 {0} {1}', esc(it.editedBy), when(it.editedAt))) : '')}</div>
        <div class="md bb-body">${it.body ? W.markdown(it.body) : `<p class="muted">(${_t('내용 없음')})</p>`}</div>`);
      if (it.attach && it.attach.length) detail.append(attachments(f, it));
      if (it.mine) {
        const acts = $('div', 'bb-acts');
        acts.append(button(('✎ ' + _t('수정')), () => issueForm(f, it), _t('제목·종류·내용·첨부 파일·보상을 고칩니다 (작성자, 그 직계 상위 인스턴스, 워크스페이스 소유자)')));
        if (it.state === 'open' || it.state === 'paused') acts.append(button(('✔ ' + _t('완료')), async () => { if (confirm(_t('"{0}"을(를) 완료 처리할까요?{1}', it.title, it.reward ? (' ' + _t('보상 {0} 골드가 {1}층 금고에 들어갑니다.', it.reward, f.n)) : ''))) { await op(f, 'bounty', { op: 'done', id: it.id }); if (it.reward) toast(('🪙 ' + _t('{0} 골드가 금고에 들어왔습니다', it.reward))); } }));
        if (it.state === 'open') acts.append(button(('⏸ ' + _t('일시정지')), () => op(f, 'bounty', { op: 'pause', id: it.id })));
        if (it.state === 'paused') acts.append(button(('▶ ' + _t('재개')), () => op(f, 'bounty', { op: 'resume', id: it.id })));
        if (it.state === 'open' || it.state === 'paused') acts.append(button(('⏹ ' + _t('중단')), () => op(f, 'bounty', { op: 'stop', id: it.id })));
        acts.append(button(('🗑 ' + _t('삭제')), async () => { if (confirm(_t('이슈 "{0}"을(를) 삭제할까요?', it.title))) { sel = null; tab = 'list'; await op(f, 'bounty', { op: 'delete', id: it.id }); } }));
        detail.append(acts);
      }
    }
  };
  /** an issue's attachments: tool objects (all copied into the bag at once) or wspc entries (all opened in one new
   *  wspc-web tab at once; the kinds the chat previews are previewed here) */
  function attachments(f, it) {
    const box = $('div', 'bb-att'), objs = it.attach.filter(x => x.type === 'object'), ents = it.attach.filter(x => x.type === 'entry');
    box.append($('h4', '', _t('첨부 파일 ({0})', it.attach.length)));
    if (objs.length) {
      const ul = $('div', 'bb-objs');
      for (const x of objs) ul.append($('span', 'chip', `${esc((C.KINDS[x.kind] || {}).icon || '?')} ${esc(x.name)}`));
      box.append(ul, button(('🎒 ' + _t('모두 가방으로 복사 ({0})', objs.length)), async () => {
        for (const x of objs) { const o = C.decode(x.sbml); o.id = C.newId(); o.code = '0'; await Bag.put(o, { slot: null }); }
        toast(_t('오브젝트 {0}개를 가방에 복사했습니다', objs.length));
      }, _t('첨부된 도구 오브젝트의 복사본을 가방에 넣습니다')));
    }
    if (ents.length) {
      box.append(button(('↗ ' + _t('모두 wspc-web 새 탭에서 열기 ({0})', ents.length)), () => {
        window.open(`${W.INST ? '/' + W.INST : ''}/wspc?ws=${encodeURIComponent(f.ws)}&entry=${ents.map(x => x.entry).join(',')}`, '_blank');
      }, _t('첨부된 엔트리를 wspc-web 새 탭에서 한 번에 엽니다')));
      for (const x of ents) {
        const kind = W.entryKind(`${x.name}.${x.ext}`) || 'entry';
        const raw = `/wspc/api/ws/${f.ws}/entries/${x.entry}/raw`;
        let blob = null;
        const view = W.entryPreview({ entry: x.entry, name: `${x.name}.${x.ext}`, kind, size: NaN }, {
          get: async () => blob || (blob = await (await W.api('GET', raw, null, true)).blob()),
          open: () => window.open(`${W.INST ? '/' + W.INST : ''}/wspc?ws=${encodeURIComponent(f.ws)}&entry=${x.entry}`, '_blank'),
        });
        const sz = view.querySelector('.muted'); if (sz) sz.textContent = _t('엔트리');
        box.append(view);
      }
    }
    return box;
  }
  /** a markdown editor: plain text input, a live preview and a ribbon of formatting helpers */
  function mdEditor(initial) {
    const el = $('div', 'mde'), rib = $('div', 'mde-ribbon'), panes = $('div', 'mde-panes'), ta = $('textarea', 'mde-text'), pv = $('div', 'md mde-preview');
    ta.value = initial || ''; ta.placeholder = _t('마크다운으로 쓰세요 — 오른쪽에 바로 보입니다'); ta.spellcheck = false;
    const render = () => { pv.innerHTML = ta.value.trim() ? W.markdown(ta.value) : `<p class="muted">${_t('미리 보기')}</p>`; };
    const wrap = (pre, post, ph) => () => {
      const s = ta.selectionStart, e = ta.selectionEnd, mid = ta.value.slice(s, e) || ph || '';
      ta.setRangeText(pre + mid + (post == null ? pre : post), s, e, 'end');
      if (!ta.value.slice(s, e).length) { ta.selectionStart = s + pre.length; ta.selectionEnd = s + pre.length + mid.length; }
      ta.focus(); render();
    };
    const line = (prefix, numbered) => () => {
      const s = ta.value.lastIndexOf('\n', ta.selectionStart - 1) + 1, e = ta.selectionEnd;
      const lines = ta.value.slice(s, e).split('\n').map((l, i) => (typeof prefix === 'function' ? prefix(i) : prefix) + l);
      ta.setRangeText(lines.join('\n'), s, e, 'end'); ta.focus(); render();
    };
    const R = (label, title, fn) => { const b = $('button', 'btn small', label); b.type = 'button'; b.title = title; b.onclick = fn; rib.append(b); };
    const sep = () => rib.append($('span', 'sep'));
    R('<b>B</b>', _t('굵게 (Ctrl+B)'), wrap('**', null, _t('굵게'))); R('<i>I</i>', _t('기울임 (Ctrl+I)'), wrap('*', null, _t('기울임'))); R('<s>S</s>', _t('취소선'), wrap('~~', null, _t('취소선'))); R('<code>`</code>', _t('코드'), wrap('`', null, 'code'));
    sep(); R('H1', _t('제목 1'), line('# ')); R('H2', _t('제목 2'), line('## ')); R('H3', _t('제목 3'), line('### '));
    sep(); R(('• ' + _t('목록')), _t('글머리 목록'), line('- ')); R(_t('1. 목록'), _t('번호 목록'), line(i => `${i + 1}. `)); R(('☐ ' + _t('할 일')), _t('체크 목록'), line('- [ ] ')); R(('❝ ' + _t('인용')), _t('인용'), line('> '));
    sep(); R(_t('{ } 블록'), _t('코드 블록'), wrap('\n```\n', '\n```\n', 'code')); R(('🔗 ' + _t('링크')), _t('링크'), wrap('[', '](https://)', _t('링크 글자'))); R(('▦ ' + _t('표')), _t('표'), wrap(('\n| ' + _t('열 1 | 열 2') + ' |\n|---|---|\n| '), ' |  |\n', _t('값'))); R(('― ' + _t('선')), _t('가로줄'), wrap('\n\n---\n\n', '', ''));
    ta.addEventListener('input', render);
    ta.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && (e.key === 'b' || e.key === 'i')) { e.preventDefault(); (e.key === 'b' ? wrap('**', null, _t('굵게')) : wrap('*', null, _t('기울임')))(); } });
    panes.append(ta, pv); el.append(rib, panes); render();
    return { el, get value() { return ta.value; } };
  }
  B.mdEditor = mdEditor;
  const newIssue = f => issueForm(f, null);
  /**
   * The issue form: a new issue, or (it given) an edit of one — by its author, the author's direct parent or the
   * workspace owner. An edit keeps the author and the time of writing; the reward of a completed issue was paid and
   * stays. Attachments already on the issue show checked (uncheck to drop them) next to what can be added.
   */
  function issueForm(f, it) {
    const win = WM.open({ title: it ? _t('이슈 수정 · {0}', it.title) : _t('새 이슈 · {0}층 현상금 게시판', f.n), icon: it ? '✎' : '📜', width: Math.min(860, innerWidth - 30), height: Math.min(640, innerHeight - 100) });
    win.body.classList.add('ccws-board');
    const form = $('div', 'ni');
    const type = $('select'); type.innerHTML = Object.entries(C.BOUNTY_TYPES).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('');
    const title = $('input'); title.placeholder = _t('제목'); title.maxLength = 100;
    const reward = $('input'); reward.type = 'number'; reward.min = 0; reward.max = 1000; reward.value = 50; reward.title = _t('완료되면 이 층 금고에 들어가는 골드 (0-1000)');
    if (it) {
      type.value = it.type; title.value = it.title; reward.value = it.reward;
      if (it.state === 'done') { reward.disabled = true; reward.title = _t('완료된 이슈의 보상은 이미 금고에 들어갔습니다'); }
    }
    const head = $('div', 'ni-head'); head.append(type, title, $('span', 'muted', (_t('보상') + ' 🪙')), reward);
    const ed = mdEditor(it ? it.body || '' : '');
    const had = it && it.attach ? it.attach : [], hadKind = had.length ? had[0].type : 'object';
    const att = $('div', 'ni-att'), chosen = new Set();
    let mode = hadKind, entries = null;
    const keep = () => { if (mode === hadKind) had.forEach((x, k) => chosen.add(x.type === 'entry' ? x.entry : 'att:' + k)); };
    keep();
    const modeSel = $('select'); modeSel.innerHTML = `<option value="object">${_t('도구 오브젝트 (가방에서)')}</option><option value="entry">${_t('wspc 엔트리 (이 층의 워크스페이스)')}</option>`;
    modeSel.value = mode; modeSel.title = _t('첨부 파일은 한 종류만 고릅니다');
    modeSel.onchange = () => { mode = modeSel.value; chosen.clear(); keep(); drawAtt(); };
    const pickBox = $('div', 'ni-pick');
    async function drawAtt() {
      pickBox.innerHTML = '';
      if (mode === 'object') {
        if (hadKind === 'object') had.forEach((x, k) => pickBox.append(chip('att:' + k, _t('{0} {1} (첨부됨)', (C.KINDS[x.kind] || {}).icon || '?', x.name), _t('이 이슈에 이미 첨부된 오브젝트'))));
        const recs = Bag.visible();
        if (!recs.length && !had.length) pickBox.append($('span', 'muted', _t('가방이 비어 있습니다')));
        for (const r of recs) pickBox.append(chip(r.id, `${C.KINDS[r.kind].icon} ${r.name}`));
      } else {
        if (!entries) { pickBox.append($('span', 'muted', (_t('불러오는 중') + '…'))); const l = await api('GET', `/wspc/api/ws/${f.ws}`); entries = l.entries.filter(e => !e.ccws && e.type !== 'cloudobj' && !e.chat); pickBox.innerHTML = ''; }
        if (!entries.length) pickBox.append($('span', 'muted', _t('엔트리가 없습니다')));
        for (const e of entries) pickBox.append(chip(e.id, `${e.name}.${e.ext}`, e.notation));
      }
    }
    function chip(id, label, title) { const c = $('label', 'chip pick'); const cb = $('input'); cb.type = 'checkbox'; cb.checked = chosen.has(id); cb.onchange = () => { if (cb.checked) chosen.add(id); else chosen.delete(id); }; c.append(cb, document.createTextNode(' ' + label)); if (title) c.title = title; return c; }
    att.append($('div', '', `<b>${_t('첨부 파일')}</b> `), modeSel, pickBox);
    const send = button(it ? ('💾 ' + _t('수정 저장')) : ('📌 ' + _t('게시하기')), async () => {
      const attach = [...chosen].map(id => {
        if (mode === 'entry') return { type: 'entry', entry: id };
        if (id.startsWith('att:')) return { type: 'object', sbml: had[+id.slice(4)].sbml }; // already on the issue
        return { type: 'object', sbml: Bag.sbml(id) };
      }).filter(x => x.sbml !== null);
      const fields = { type: type.value, title: title.value, body: ed.value, attach };
      if (!reward.disabled) fields.reward = +reward.value || 0;
      await op(f, 'bounty', Object.assign(it ? { op: 'edit', id: it.id } : { op: 'add' }, fields));
      toast(it ? _t('이슈를 수정했습니다') : _t('이슈를 게시했습니다')); WM.close(win);
    }, null, 'primary');
    form.append(head, ed.el, att, send);
    win.body.append(form);
    drawAtt(); title.focus();
  }

  /* ================= memo board (anonymous) ================= */
  B.memo = f => boardWin(`${f.n}:memo`, _t('메모 게시판 · {0}층', f.n), '📝', 680, 540, async win => {
    const r = await api('GET', P(f, 'memo'));
    win.body.innerHTML = '';
    if (r.write) {
      const add = $('div', 'mb-add'), ta = $('textarea'); ta.maxLength = 500; ta.placeholder = _t('익명 메모 (500자까지) — 작성자는 남지 않습니다');
      const col = $('select'); col.innerHTML = `<option value="yellow">${_t('노랑')}</option><option value="pink">${_t('분홍')}</option><option value="blue">${_t('파랑')}</option><option value="green">${_t('초록')}</option>`;
      add.append(ta, col, button(('📌 ' + _t('붙이기')), async () => { await op(f, 'memo', { op: 'add', text: ta.value, color: col.value }); ta.value = ''; }));
      win.body.append(add);
    }
    const wall = $('div', 'mb-wall');
    if (!r.items.length) wall.append($('p', 'muted', _t('메모가 없습니다.')));
    for (const m of r.items) {
      const n = $('div', 'memo c-' + m.color, `<div class="mt">${esc(m.text).replace(/\n/g, '<br>')}</div><div class="muted">${when(m.t)}</div>`);
      if (r.moderate) n.append(button('✕', async () => { if (confirm(_t('이 메모를 삭제할까요?'))) await op(f, 'memo', { op: 'delete', id: m.id }); }, _t('삭제 (sys/destructive)'), 'small x'));
      wall.append(n);
    }
    win.body.append(wall);
  });

  /* ================= image board (anonymous) ================= */
  B.image = f => boardWin(`${f.n}:image`, _t('이미지 게시판 · {0}층', f.n), '🖼', 760, 580, async win => {
    const r = await api('GET', P(f, 'image'));
    win.body.innerHTML = '';
    if (r.write) {
      const add = $('div', 'mb-add'), t = $('input'); t.placeholder = _t('제목 (익명으로 올라갑니다)'); t.maxLength = 60;
      const file = $('input'); file.type = 'file'; file.accept = 'image/png,image/jpeg,image/webp';
      const lim = $('span', 'muted', _t('{0} 미만', size(r.imageMax))); lim.title = _t('cloudObj 최소 용량보다 작아야 합니다 (루트가 정한 값, 올릴 때 다시 확인)');
      add.append(t, file, lim, button(('⇧ ' + _t('올리기')), async () => {
        const fl = file.files[0]; if (!fl) throw new Error(_t('jpeg / png / webp 파일을 고르세요'));
        const max = (await api('GET', '/wspc/api/info')).cloudMin; // the cloud object minimum at upload time
        lim.textContent = _t('{0} 미만', size(max));
        if (fl.size >= max) throw new Error(_t('이미지는 cloudObj 최소 용량({0})보다 작아야 합니다 — 이 파일은 {1}', size(max), size(fl.size)));
        const data = await new Promise((ok, no) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(',')[1] || ''); fr.onerror = no; fr.readAsDataURL(fl); });
        await op(f, 'image', { op: 'add', title: t.value, mime: fl.type, data }); t.value = ''; file.value = '';
      }));
      win.body.append(add);
    }
    const grid = $('div', 'ib-grid');
    if (!r.items.length) grid.append($('p', 'muted', _t('이미지가 없습니다.')));
    for (const it of r.items) {
      const card = $('figure', 'ib-card'), img = $('img'); img.src = `data:${it.mime};base64,${it.data}`; img.alt = it.title; img.title = _t('눌러서 크게 보기');
      img.onclick = () => { const w2 = WM.open({ title: it.title, icon: '🖼', width: Math.min(900, innerWidth - 30), height: Math.min(700, innerHeight - 100) }); const big = $('img', 'ib-big'); big.src = img.src; w2.body.append(big); };
      card.append(img, $('figcaption', '', `<b>${esc(it.title)}</b> <span class="muted">${when(it.t)}</span>`));
      if (r.moderate) card.append(button('✕', async () => { if (confirm(_t('이미지 "{0}"을(를) 삭제할까요?', it.title))) await op(f, 'image', { op: 'delete', id: it.id }); }, _t('삭제 (sys/destructive)'), 'small x'));
      grid.append(card);
    }
    win.body.append(grid);
  });

  /* ================= vault and shop ================= */
  B.vault = f => boardWin(`${f.n}:vault`, _t('금고 · {0}층', f.n), '🪙', 460, 480, async win => {
    const v = await api('GET', `/ccws/api/floors/${f.n}/vault`);
    win.body.innerHTML = `<div class="vault"><div class="gold">🪙 ${v.gold.toLocaleString()} <small>${_t('골드')}</small></div>
      <p class="muted">${_t('이 층(워크스페이스 멤버 공동)의 금고입니다. 현상금 게시판의 이슈가 완료되면 보상이 들어오고, 상점에서 씁니다.')}</p>
      <h4>${_t('기록')}</h4><div class="ledger">${v.ledger.length ? v.ledger.map(l => `<div class="${l.amount < 0 ? 'out' : 'in'}"><b>${l.amount > 0 ? '+' : ''}${l.amount}</b> ${esc(l.reason)} <span class="muted">${esc(l.by)} · ${when(l.t)}</span></div>`).join('') : `<p class="muted">${_t('아직 기록이 없습니다.')}</p>`}</div></div>`;
  });
  const COLOR_KO = { red: _t('빨강'), blue: _t('파랑'), green: _t('초록'), purple: _t('보라'), gold: _t('금색'), white: _t('흰색') };
  B.shop = f => boardWin(`${f.n}:shop`, _t('상점 · {0}층', f.n), '🛒', 640, 600, async win => {
    const v = await api('GET', `/ccws/api/floors/${f.n}/vault`);
    f = G().space.floors.find(x => x.n === f.n) || f; // the deck may have come since the window opened
    win.body.innerHTML = `<div class="shop-head">${_t('금고')} 🪙 <b>${v.gold.toLocaleString()}</b> ${_t('골드')} <span class="muted">· ${_t('장식은 지금 서 있는 자리{0}에 놓이고, 특수 오브젝트는 가방으로 들어옵니다', G().A.level ? ('(' + _t('위층 바닥') + ')') : '')}</span></div>`;
    const list = $('div', 'shop-list');
    const groups = [['expand', _t('층 확장')], ['deco', _t('맵 장식')], ['object', _t('특수 오브젝트 (장식용)')]];
    for (const [type, label] of groups) {
      list.append($('h4', '', label));
      for (const it of C.SHOP.filter(x => x.type === type)) {
        const row = $('div', 'shop-item'), done = it.type === 'expand' && f.deck;
        row.innerHTML = `<div><b>${esc(it.label)}</b> <span class="price">🪙 ${it.price}</span><div class="muted">${esc(it.desc)}</div></div>`;
        const opts = $('div', 'shop-opts');
        let color = null, shape = null;
        if (it.colors) { color = $('select'); color.innerHTML = Object.keys(C.COLORS).map(c => `<option value="${c}">${COLOR_KO[c]}</option>`).join(''); opts.append(color); }
        if (it.shapes) { shape = $('select'); shape.innerHTML = Object.entries(C.SHAPES).map(([k, s]) => `<option value="${k}">${s}</option>`).join(''); opts.append(shape); }
        const buy = button(done ? _t('확장됨') : _t('구입'), async () => {
          if (v.gold < it.price) throw new Error(_t('금고의 골드가 모자랍니다 ({0} / {1})', v.gold, it.price));
          if (!confirm(_t('{0}을(를) {1} 골드에 살까요? ({2}층 금고에서 나갑니다)', it.label, it.price, f.n))) return;
          const A = G().A;
          const r = await api('POST', `/ccws/api/floors/${f.n}/shop`, { item: it.id, x: Math.round(A.x), level: A.level || 0, color: color && color.value, shape: shape && shape.value });
          if (r.object) { const rec = await Bag.put(C.decode(r.object), { slot: Bag.landing() }); toast(_t('{0}을(를) {1} 넣었습니다', rec.name, rec.slot ? _t('주머니 {0}에', rec.slot) : _t('가방에'))); }
          else if (r.deck) toast(_t('층을 확장했습니다 — 엘리베이터 옆 사다리로 위층 바닥에 오르세요'), 5000);
          else toast(_t('{0}을(를) 놓았습니다', it.label));
          await G().checkFloor();
        }, null, 'primary');
        if (done || !f.write) buy.disabled = true;
        opts.append(buy); row.append(opts); list.append(row);
      }
    }
    win.body.append(list);
  });

  /* ================= sounds (WebAudio, no files) ================= */
  let ac = null;
  const audio = () => (ac || (ac = new (root.AudioContext || root.webkitAudioContext)()));
  function tone(freq, t0, dur, type, vol) {
    const a = audio(), o = a.createOscillator(), g = a.createGain();
    o.type = type || 'sine'; o.frequency.value = freq;
    g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(vol || 0.15, t0 + 0.01); g.gain.exponentialRampToValueAtTime(0.0008, t0 + dur);
    o.connect(g).connect(a.destination); o.start(t0); o.stop(t0 + dur + 0.05);
  }
  const NOTE = n => 440 * Math.pow(2, (n - 69) / 12);
  B.sound = {
    musicbox() { // a short tune, music-box timbre
      const a = audio(), t = a.currentTime + 0.05, tune = [76, 79, 84, 83, 79, 76, 74, 76, 79, 81, 79, 76, 72, 74, 76];
      tune.forEach((n, i) => { tone(NOTE(n), t + i * 0.28, 1.2, 'triangle', 0.12); tone(NOTE(n + 12), t + i * 0.28, 0.5, 'sine', 0.04); });
    },
    bell() { const a = audio(), t = a.currentTime + 0.02; [1, 2.76, 5.4, 8.93].forEach((k, i) => tone(392 * k, t, 2.6 - i * 0.5, 'sine', 0.18 / (i + 1))); },
    bgm: null,
    gramophone() { // background music for this floor: a slow loop until switched off (or the floor is left)
      if (B.sound.bgm) { B.sound.stop(); toast(_t('배경 음악을 껐습니다')); return; }
      const chords = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]];
      let k = 0;
      const play = () => { const a = audio(), t = a.currentTime + 0.05; for (const n of chords[k % 4]) tone(NOTE(n), t, 2.2, 'triangle', 0.05); tone(NOTE(chords[k % 4][2] + 12), t + 1, 0.9, 'sine', 0.05); k++; };
      play(); B.sound.bgm = setInterval(play, 2000); toast(('🎵 ' + _t('배경 음악을 켰습니다 (축음기에서 다시 f로 끄기)')));
    },
    stop() { if (B.sound.bgm) { clearInterval(B.sound.bgm); B.sound.bgm = null; } },
  };

  /** f on one of these MapObjs */
  B.open = function (mo, f) {
    if (B[mo.kind] && C.BOARDS.concat(['vault', 'shop']).indexOf(mo.kind) >= 0) {
      if (f.kind === 'lobby' || !f.ws) return toast(_t('이 층에는 워크스페이스가 없습니다'));
      return B[mo.kind](f);
    }
    if (C.MAPOBJS[mo.kind] && C.MAPOBJS[mo.kind].sound) return B.sound[mo.kind]();
    return null;
  };
})(window);
