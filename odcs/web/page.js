/* odcs-web: the companion's own page (/odcs, /<instance>/odcs) and the debug panel's page (/odcs/debug,
 * /<instance>/odcs/debug). It picks a workspace this instance can enter (the last one used, kept per instance) and
 * shows the companion there in full, or its debug panel (odcs/web/debug.js). */
(function () {
  'use strict';
  const INST = (/^\/([a-z]+\d{4})\/odcs(?:\/debug)?\/?$/.exec(location.pathname) || [])[1] || null;
  const DEBUG = /\/odcs\/debug\/?$/.test(location.pathname) && !!window.SBOdcsDebug;
  const KEY = 'odcs.ws@' + (INST || 'root');
  let ws = null, view = null;
  async function call(method, p, body) {
    const headers = {};
    if (INST) headers['X-SB-Instance'] = INST;
    if (body !== undefined && body !== null) headers['Content-Type'] = 'application/json';
    const r = await fetch(p, { method, headers, body: body == null ? undefined : JSON.stringify(body) });
    if (r.status === 401) { location.reload(); throw new Error('login required'); }
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(d.error || 'HTTP ' + r.status); e.status = r.status; e.code = d.code; throw e; }
    return d;
  }
  let toastT = null;
  function toast(msg) {
    const t = document.getElementById('toast');
    t.textContent = msg; t.hidden = false;
    clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 3800);
  }
  const S = SBOdcsUI.store({ ws: () => ws, call });
  function show() {
    if (view) view.destroy();
    S.data = null; S.unread = 0;
    view = DEBUG ? SBOdcsDebug.mount(document.getElementById('app'), S, { toast }) : SBOdcsUI.mount(document.getElementById('app'), S, { mode: 'full', toast });
  }
  async function boot() {
    document.getElementById('wspc').href = (INST ? '/' + INST : '') + '/wspc';
    const pick = document.getElementById('ws');
    try {
      const list = await call('GET', '/wspc/api/ws');
      if (!list.length) { document.getElementById('app').textContent = _t('이 인스턴스가 들어갈 수 있는 워크스페이스가 없어요.'); return; }
      const want = localStorage.getItem(KEY) || localStorage.getItem('wspc.ws@' + (INST || 'root'));
      ws = (list.find(w => w.id === want) || list[0]).id;
      for (const w of list) { const o = document.createElement('option'); o.value = w.id; o.textContent = w.name; pick.append(o); }
      pick.value = ws; pick.hidden = list.length < 2;
      pick.onchange = () => { ws = pick.value; localStorage.setItem(KEY, ws); show(); };
      show();
    } catch (e) { document.getElementById('app').textContent = _t('컴패니언을 불러오지 못했어요: {0}', e.message); }
  }
  boot();
})();
