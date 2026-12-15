/* wspc-web instance & permission console (root only): what the pad's skbd-session instance menu offers, on the
 * root instance's desktop. Instances: create (name, parent, role), rename, assign a role, delegate (move under another
 * parent), password, capabilities (normal mode), open its pad, end it. Roles: the presets (delete) and the role builder
 * (source tags committed in rounds, per-instance override, preview with masking, build). Settings: session mode, the
 * capabilities a new instance gets, auto flip. Everything goes through the server's /api/* routes. */
(function (root) {
  'use strict';
  const W = root.WSPC, { $, esc } = WM;
  const CAPS = ['sync/read', 'sync/write', 'sys/segment', 'sys/canvas', 'sys/destructive'];
  const capChecks = (name, value) => CAPS.map(c => `<label style="display:inline-flex;gap:3px;margin-right:10px"><input type="checkbox" name="${name}" value="${c}"${(value || []).indexOf(c) >= 0 ? ' checked' : ''}> ${c}</label>`).join('');
  const checked = (el, name) => [...el.querySelectorAll(`input[name="${name}"]:checked`)].map(i => i.value);

  W.apps.console = function () {
    const win = WM.open({ title: _t('인스턴스·권한 관리 콘솔'), icon: '🛡', width: 900, height: 620 });
    if (W.INST) { win.body.innerHTML = `<div class="pad">${_t('이 콘솔은 루트 인스턴스의 워크스페이스에서 루트 인스턴스만 열 수 있습니다.')}</div>`; return win; }
    win.body.innerHTML = `<div class="toolbar ribbon"><button data-t="inst" class="on" data-rg="${_t('보기')}">👥 ${_t('인스턴스')}</button><button data-t="roles" data-rg="${_t('보기')}">🏷 ${_t('역할')}</button><button data-t="set" data-rg="${_t('보기')}">⚙ ${_t('설정')}</button>
      <span class="grow"></span><span class="muted" data-mode></span><button data-re title="${_t('다시 불러오기')}" data-rg="${_t('보기')}" data-rl="⟳ ${_t('다시 불러오기')}">⟳</button></div><div class="pad console" data-b></div>`;
    const body = win.body.querySelector('[data-b]');
    let tab = 'inst', S = null, insts = [], tags = [];
    const tagLabel = id => { const t = tags.find(x => x.id === id || (x.scope && x.scope.length === 1 && x.scope[0] === id)); return t && t.label ? t.label : id; };
    async function load() {
      S = await W.api('GET', '/api/settings');
      insts = await W.api('GET', '/api/instances');
      tags = S.sessionMode ? await W.api('GET', '/api/roles').catch(() => []) : [];
      win.body.querySelector('[data-mode]').textContent = S.sessionMode ? _t('session 모드 (역할 기반)') : _t('일반 모드 (capability)');
    }
    async function show(t) {
      tab = t || tab;
      for (const b of win.body.querySelectorAll('[data-t]')) b.classList.toggle('on', b.dataset.t === tab);
      try { await load(); } catch (e) { body.innerHTML = `<span class="err">${esc(e.message)}</span>`; return; }
      ({ inst: instTab, roles: rolesTab, set: setTab })[tab]();
    }
    for (const b of win.body.querySelectorAll('[data-t]')) b.onclick = () => show(b.dataset.t);
    win.body.querySelector('[data-re]').onclick = () => show();
    const act = async (fn, ok) => { try { await fn(); if (ok) W.toast(ok); show(); } catch (e) { W.toast(e.message, 6000); } };
    const presets = () => tags.filter(t => t.kind === 'preset');

    /* ---------- instances ---------- */
    function instTab() {
      const kids = p => insts.filter(i => (i.parent || null) === p).sort((a, b) => a.code.localeCompare(b.code));
      const rows = [];
      const walk = (p, d) => { for (const i of kids(p)) { rows.push([i, d]); if (S.sessionMode) walk(i.code, d + 1); } };
      if (S.sessionMode) walk(null, 0); else insts.slice().sort((a, b) => a.code.localeCompare(b.code)).forEach(i => rows.push([i, 0]));
      const roleText = i => !i.role ? `<span class="muted">${_t('역할 없음')}</span>` : `${esc(i.role.preset || ('(' + _t('직접') + ')'))}<br><span class="muted">${esc((i.role.caps || []).join(', ') || _t('권한 없음'))} · ${esc((i.role.scope || []).map(tagLabel).join(', ') || _t('범위 없음'))}</span>`;
      body.innerHTML = `<div style="display:flex;gap:6px;align-items:center;margin-bottom:8px"><button class="btn" data-new>＋ ${_t('새 인스턴스')}</button>
        <span class="muted">${S.sessionMode ? _t('루트는 모든 인스턴스의 직계 상위입니다. 들여쓰기는 실질적 직계 상위 아래의 하위 인스턴스입니다.') : _t('일반 모드: 인스턴스마다 capability를 정합니다.')}</span></div>
        <table class="grid" style="width:100%"><tr><th>${_t('인스턴스')}</th><th>${_t('이름')}</th><th>${S.sessionMode ? _t('역할') : 'capability'}</th><th></th></tr>
        ${rows.map(([i, d]) => `<tr data-c="${i.code}"><td style="padding-left:${6 + d * 18}px" class="mono">${d ? '└ ' : ''}${esc(i.code)}${i.protected ? ' 🔒' : ''}</td><td>${esc(i.name || '')}</td>
          <td style="font-size:12px">${S.sessionMode ? roleText(i) : esc((i.caps || []).join(', ') || _t('없음'))}</td>
          <td style="white-space:nowrap"><button class="btn small" data-a="name">${_t('이름')}</button>${S.sessionMode ? ` <button class="btn small" data-a="role">${_t('역할')}</button> <button class="btn small" data-a="parent">${_t('위임')}</button>` : ` <button class="btn small" data-a="caps">${_t('권한')}</button>`}
            <button class="btn small" data-a="pw">${_t('비밀번호')}</button> <button class="btn small" data-a="pad" title="${_t('이 인스턴스의 패드를 새 탭에서')}">↗</button> <button class="btn small" data-a="end">${_t('종료')}</button></td></tr>`).join('') || `<tr><td colspan="4" class="muted">${_t('인스턴스가 없습니다')}</td></tr>`}</table>
        <p class="muted" style="margin-top:10px">${_t('루트 인스턴스')} <button class="btn small" data-rootpw>${_t('루트 비밀번호')}…</button> — ${_t('루트에 비밀번호가 없으면 누구나 헤더 없이 루트로 요청할 수 있어, 권한 제한이 실제로 효과를 내지 못합니다.')}</p>`;
      body.querySelector('[data-new]').onclick = createInst;
      body.querySelector('[data-rootpw]').onclick = () => password('root');
      body.querySelector('table').onclick = e => {
        const b = e.target.closest('[data-a]'); if (!b) return;
        const code = b.closest('[data-c]').dataset.c, i = insts.find(x => x.code === code);
        ({ name: () => rename(i), role: () => role(i), parent: () => delegate(i), caps: () => caps(i), pw: () => password(code), pad: () => window.open('/' + code, '_blank', 'noopener'), end: () => end(i) })[b.dataset.a]();
      };
    }
    async function createInst() {
      const fields = [{ name: 'name', label: _t('이름 (선택; 역할 프리셋 이름의 앞부분이 됨)'), value: '' }];
      if (S.sessionMode) {
        fields.push({ name: 'parent', label: _t('실질적 직계 상위'), type: 'select', options: [{ value: '', label: ('— ' + _t('없음 (루트 바로 아래)')) }].concat(insts.map(i => ({ value: i.code, label: `${i.code}${i.name ? ' · ' + i.name : ''}` }))) });
        fields.push({ name: 'role', label: _t('역할'), type: 'select', options: [{ value: '', label: ('— ' + _t('나중에')) }].concat(presets().map(p => ({ value: p.id, label: p.id }))) });
      }
      const v = await W.form(_t('새 인스턴스'), fields, _t('만들기'));
      if (!v) return;
      await act(async () => { const r = await W.api('POST', '/api/instances', { name: v.name || undefined, parent: v.parent || undefined, role: v.role || undefined }); W.toast(_t('인스턴스 {0}를 만들었습니다 — 패드: /{1}', r.code, r.code), 5000); if (window.IIIX) window.IIIX.signal('session:create'); });
    }
    async function rename(i) { const n = await W.ask(_t('{0} 이름', i.code), _t('이름'), i.name || ''); if (n != null) act(() => W.api('POST', `/api/instances/${i.code}`, { name: n }), _t('이름을 바꿨습니다')); }
    async function role(i) {
      const v = await W.form(_t('{0} 역할', i.code), [{ type: 'note', label: _t('역할은 직계 하위 인스턴스에 줍니다(루트는 모든 인스턴스의 직계 상위). 줄 때 루트의 권한으로 마스킹한 결과가 이 인스턴스의 role space에 복사됩니다.') },
        { name: 'role', label: _t('역할 프리셋'), type: 'select', value: i.role && i.role.preset || '', options: [{ value: '', label: ('— ' + _t('역할 없음 (role space 지움)')) }].concat(presets().map(p => ({ value: p.id, label: `${p.id} — ${(p.caps || []).join(', ')} · ${(p.scope || []).map(tagLabel).join(', ')}` }))) }], _t('저장'), 560);
      if (v) act(() => W.api('POST', `/api/instances/${i.code}/role`, { role: v.role || null }), _t('역할을 줬습니다'));
    }
    async function delegate(i) {
      const v = await W.form(_t('{0} 위임', i.code), [{ name: 'parent', label: _t('새 실질적 직계 상위'), type: 'select', value: i.parent || '', options: [{ value: '', label: ('— ' + _t('없음 (루트 바로 아래)')) }].concat(insts.filter(x => x.code !== i.code).map(x => ({ value: x.code, label: x.code + (x.name ? ' · ' + x.name : '') }))) }], _t('옮기기'));
      if (v) act(() => W.api('POST', `/api/instances/${i.code}/parent`, { parent: v.parent || null }), _t('위임했습니다'));
    }
    async function caps(i) {
      const v = await W.form(_t('{0} capability', i.code), [{ name: 'caps', label: _t('capability'), type: 'checks', value: i.caps || [], options: CAPS.map(c => ({ value: c, label: c })) }], _t('저장'));
      if (v) act(() => W.api('POST', `/api/instances/${i.code}/caps`, { caps: v.caps }), _t('권한을 바꿨습니다'));
    }
    async function password(code) {
      const v = await W.form(_t('{0} 비밀번호', code), [{ type: 'note', label: _t('비워 두면 비밀번호를 없앱니다. 서버에는 솔트를 넣은 해시만 저장됩니다.') }, { name: 'pw', label: _t('새 비밀번호'), type: 'password' }], _t('저장'));
      if (v) act(() => W.api('POST', `/api/instances/${code}/password`, { password: v.pw || null }), v.pw ? _t('비밀번호를 정했습니다') : _t('비밀번호를 없앴습니다'));
    }
    async function end(i) {
      if (!confirm(_t('인스턴스 {0}{1}를 종료할까요?\n역할 공간과 개인 스니펫 보관함이 지워지고, 되돌릴 수 없습니다. 그 하위 인스턴스들은 루트 바로 아래로 옮겨집니다.', i.code, i.name ? ' (' + i.name + ')' : ''))) return;
      act(() => W.api('POST', `/api/instances/${i.code}/term`, { force: true }), _t('{0}를 종료했습니다', i.code));
    }

    /* ---------- roles ---------- */
    let commits = [], pick = new Set();
    function rolesTab() {
      if (!S.sessionMode) { body.innerHTML = `<p>${_t('역할은 session 모드에서 씁니다. ⚙ 설정에서 session 모드를 켜세요.')}</p>`; return; }
      const groups = [['capability', _t('권한 (cap:)')], ['canvas', _t('캔버스')], ['workspace', _t('워크스페이스')], ['folder', _t('폴더')], ['entry', _t('엔트리')], ['preset', _t('프리셋')]];
      body.innerHTML = `<h3 style="margin:0 0 6px">${_t('역할 프리셋')}</h3>
        <table class="grid" style="width:100%">${presets().map(p => `<tr><td class="mono">${esc(p.id)}</td><td class="muted">${esc(p.creator || '')}</td><td style="font-size:12px">${esc((p.caps || []).join(', ') || _t('권한 없음'))}<br><span class="muted">${esc((p.scope || []).map(tagLabel).join(', ') || _t('범위 없음'))}</span></td><td><button class="btn small" data-del="${esc(p.id)}">${_t('삭제')}</button></td></tr>`).join('') || `<tr><td class="muted">${_t('아직 없습니다')}</td></tr>`}</table>
        <h3 style="margin:14px 0 6px">${_t('역할 빌드')}</h3>
        <div class="muted" style="margin-bottom:6px">${_t('① source role tag를 골라 커밋합니다(여러 번; 이미 들어간 것은 빠지지 않음). ② per-instance override로 더하고 뺍니다. ③ 미리 보기로 마스킹 결과를 보고 빌드하면 {0}(으)로 저장됩니다.', '<code>root_&lt;' + esc(_t('이름')) + '&gt;</code>')}</div>
        <div style="display:grid;grid-template-columns:minmax(0,1.2fr) minmax(0,1fr);gap:10px">
          <div><input data-filter placeholder="${_t('태그 검색')}" style="width:100%;margin-bottom:4px"><div data-tags style="max-height:220px;overflow:auto;border:1px solid #ccd;border-radius:4px;padding:4px;font-size:12px">${groups.map(([k, l]) => {
            const ts = tags.filter(t => t.kind === k); if (!ts.length) return '';
            return `<div class="muted" style="margin-top:4px">${l}</div>` + ts.map(t => `<label style="display:flex;gap:4px" data-tag="${esc(t.id)}"><input type="checkbox" value="${esc(t.id)}"${pick.has(t.id) ? ' checked' : ''}> <span class="mono">${esc(t.id)}</span>${t.label ? ` <span class="muted">${esc(t.label)}</span>` : ''}</label>`).join('');
          }).join('')}</div><button class="btn" data-commit style="margin-top:4px">${_t('골라 둔 태그 커밋')} →</button></div>
          <div><b>${_t('커밋')}</b><ol data-commits style="margin:4px 0;padding-left:20px;font-size:12px">${commits.map((c, k) => `<li class="mono">${c.map(esc).join(', ')} <a data-uncommit="${k}" style="cursor:pointer;color:#c0392b">✕</a></li>`).join('') || `<li class="muted">${_t('없음')}</li>`}</ol>
            <b>${_t('override')}</b><div style="font-size:12px">${_t('더하기: {0}', capChecks('add', []))}<br><input data-addscope placeholder="${_t('더할 범위 (id 또는 ws:/fd:/en: 표기, 쉼표로)')}" style="width:100%"><br>${_t('빼기: {0}', capChecks('rm', []))}<br><input data-rmscope placeholder="${_t('뺄 범위')}" style="width:100%"></div>
            <div style="display:flex;gap:6px;margin-top:6px;align-items:center"><input data-name placeholder="${_t('역할 이름')}" style="flex:1"><button class="btn" data-preview>${_t('미리 보기')}</button><button class="btn" data-build>${_t('빌드')}</button></div>
            <pre data-out class="mono" style="font-size:11px;white-space:pre-wrap;margin:6px 0 0"></pre></div></div>`;
      const q = s => body.querySelector(s);
      body.querySelectorAll('[data-del]').forEach(b => { b.onclick = () => { if (confirm(_t('역할 프리셋 {0}을(를) 지울까요? 이미 할당된 역할은 그대로 남습니다.', b.dataset.del))) act(() => W.api('DELETE', '/api/roles/' + encodeURIComponent(b.dataset.del)), _t('프리셋을 지웠습니다')); }; });
      q('[data-tags]').onchange = e => { const v = e.target.value; if (e.target.checked) pick.add(v); else pick.delete(v); };
      q('[data-filter]').oninput = e => { const f = e.target.value.toLowerCase(); body.querySelectorAll('[data-tag]').forEach(l => { l.style.display = !f || l.textContent.toLowerCase().includes(f) ? '' : 'none'; }); };
      q('[data-commit]').onclick = () => { if (!pick.size) return W.toast(_t('커밋할 태그를 고르세요')); commits.push([...pick]); pick = new Set(); rolesTab(); };
      q('[data-commits]').onclick = e => { const a = e.target.closest('[data-uncommit]'); if (a) { commits.splice(+a.dataset.uncommit, 1); rolesTab(); } };
      const scopeOf = s => s.split(',').map(x => x.trim()).filter(Boolean);
      const request = () => ({ name: q('[data-name]').value.trim(), commits, override: { add: { caps: checked(body, 'add'), scope: scopeOf(q('[data-addscope]').value) }, remove: { caps: checked(body, 'rm'), scope: scopeOf(q('[data-rmscope]').value) } } });
      const out = r => { q('[data-out]').textContent = _t('권한: {0}\n범위: {1}', r.role.caps.join(', ') || _t('없음'), r.role.scope.map(tagLabel).join(', ') || _t('없음')) + ((r.dropped.caps.length || r.dropped.scope.length) ? ('\n' + _t('마스킹으로 빠짐: {0}', r.dropped.caps.concat(r.dropped.scope.map(tagLabel)).join(', '))) : ''); };
      q('[data-preview]').onclick = async () => { try { out(await W.api('POST', '/api/roles/preview', request())); } catch (e) { q('[data-out]').textContent = e.message; } };
      q('[data-build]').onclick = async () => {
        const b = request(); if (!b.name) return W.toast(_t('역할 이름을 넣으세요'));
        try { const p = await W.api('POST', '/api/roles', b); commits = []; W.toast(_t('역할 {0}를 만들었습니다', p.id)); show(); } catch (e) { W.toast(e.message, 6000); }
      };
    }

    /* ---------- settings ---------- */
    function setTab() {
      body.innerHTML = `<label style="display:flex;gap:6px;align-items:center"><input type="checkbox" data-session${S.sessionMode ? ' checked' : ''}> <b>${_t('session 모드')}</b> — ${_t('역할 태그 기반 권한, 인스턴스 계층, 인스턴스별 스니펫 저장소')}</label>
        <p class="muted">${_t('끄면 일반 모드의 capability가 다시 적용됩니다. 역할과 계층 정보는 지워지지 않습니다.')}</p>
        <div style="margin-top:10px"><b>${_t('새 인스턴스가 받는 capability')}</b> (${_t('일반 모드')})<br>${capChecks('icaps', S.instanceCaps)}</div>
        <label style="display:flex;gap:6px;align-items:center;margin-top:10px"><input type="checkbox" data-flip${S.autoFlip ? ' checked' : ''}> ${_t('커밋 후 출력 화면 자동 플립')}</label>
        <div style="margin-top:12px"><button class="btn" data-save>${_t('저장')}</button></div>`;
      body.querySelector('[data-save]').onclick = () => act(() => W.api('POST', '/api/settings', { sessionMode: body.querySelector('[data-session]').checked, instanceCaps: checked(body, 'icaps'), autoFlip: body.querySelector('[data-flip]').checked }), _t('설정을 저장했습니다'));
    }
    show('inst');
    return win;
  };
})(window);
