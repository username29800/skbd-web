/*
 * IIIX host — the part of IIIX that runs inside the app pages: the pad (skbd-web), wspc-web, ccws-web and odcs-web.
 * The model and the flow are in shared/iiix.js (IIIXModel); the server keeps each instance's state (iiix/server.js).
 *
 *   IIIX.boot({ host })   host: 'pad' | 'wspc' | 'ccws' | 'odcs'. Loads the instance's state and runs plan(): on the
 *                         root instance's first visit the solution's intro and presentation, on a non-root instance's
 *                         first visit the guide to the sboard collaboration environment (which asks before playing the
 *                         solution's introduction), and for each feature used for the first time, a question whether to
 *                         play its intro and presentation (and its tutorial). Only in a top-level page: an app framed
 *                         in another page (the pad in a wspc-web window) leaves IIIX to the page around it.
 *   IIIX.use(key)         a wspc-web launcher was used (its untranslated short name): a tutorial signal, and the first use
 *                         of the component it starts (LAUNCH_FEATURE) asks for that component's introduction.
 *   IIIX.signal(name)     an app event a tutorial step may wait for (wspc:open, wspc:commit, session:create, ...).
 *   IIIX.menu()           the IIIX list: play any intro, presentation or tutorial on request (even with IIIX off).
 *   IIIX.settingsSection()  the workspace settings' IIIX part (wspc-web): IIIX on or off for this instance.
 *   IIIX.play(prod, paradigm) / IIIX.tutorial(feature)  run one directly.
 *
 * Intro and presentation play on the stage (/iiix/stage), a separate page with its own context, embedded over the app in
 * a sandboxed frame (scripts only: no access to the app, its storage or its session). Tutorials run in the app itself:
 * a coach card and a ring around the control to use; each step goes on only on the user's own input.
 */
(function (root) {
  'use strict';
  const M = root.IIIXModel;
  if (!M) return;
  const _t = (s, ...a) => (root._t ? root._t(s, ...a) : s);
  const doc = root.document;
  const INST = (/^\/([a-z]+\d{4})(?:\/|$)/.exec(location.pathname) || [])[1] || null;
  const RM = !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches);
  /** fades an overlay or card out (the .out rule), then takes it away */
  const fadeOut = (el, ms) => { el.classList.add('out'); setTimeout(() => { if (el.parentNode) el.remove(); }, RM ? 0 : ms); };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let topLevel = true;
  try { topLevel = root.top === root; } catch (e) { topLevel = false; }

  let host = null, st = null, busy = Promise.resolve();
  const offered = new Set(); // features asked about on this page
  const waiters = new Set(); // tutorial signal waiters: fn(name)

  /* ---------------- server ---------------- */
  async function api(method, p, body) {
    const headers = {};
    if (INST) headers['X-SB-Instance'] = INST;
    if (body) headers['Content-Type'] = 'application/json';
    const r = await fetch(p, { method, headers, body: body ? JSON.stringify(body) : undefined, credentials: 'same-origin' });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(d.error || 'HTTP ' + r.status); e.status = r.status; throw e; }
    return d;
  }
  const loadState = async () => (st = await api('GET', '/iiix/api/state'));
  async function change(b) {
    try { st = await api('POST', '/iiix/api/state', b); } catch (e) { /* an ended instance or no server: nothing to keep */ }
    return st;
  }
  const enqueue = fn => (busy = busy.then(fn).catch(e => { if (root.console) root.console.warn('IIIX:', e); }));

  /* ---------------- look ---------------- */
  function style() {
    if (doc.getElementById('iiix-style')) return;
    const s = doc.createElement('style'); s.id = 'iiix-style';
    s.textContent = `
.iiix-ov{position:fixed;inset:0;z-index:2147483000;background:#e6e9ef;animation:iiix-in 1.4s cubic-bezier(.45,.05,.25,1)}
.iiix-ov.out{opacity:0;transition:opacity 1.4s cubic-bezier(.45,.05,.25,1)}
.iiix-ov iframe{position:absolute;inset:0;width:100%;height:100%;border:0;display:block}
.iiix-skip{position:absolute;right:18px;top:13px;z-index:2;font:600 13px/1 system-ui,sans-serif;color:#1d2330;background:#e6e9ef;border:0;border-radius:999px;padding:9px 14px;cursor:pointer;box-shadow:3px 3px 8px rgba(158,168,188,.55),-3px -3px 8px rgba(255,255,255,.92)}
.iiix-skip:hover,.iiix-skip:focus-visible{color:#3d6df2;outline:none}
.iiix-skip:active{box-shadow:inset 2px 2px 5px rgba(158,168,188,.55),inset -2px -2px 5px rgba(255,255,255,.92)}
@media (prefers-color-scheme:dark){.iiix-ov{background:#1f232b}.iiix-skip{color:#e8ecf4;background:#1f232b;box-shadow:3px 3px 8px rgba(0,0,0,.55),-3px -3px 8px rgba(255,255,255,.045)}.iiix-skip:hover,.iiix-skip:focus-visible{color:#9db4ff}.iiix-skip:active{box-shadow:inset 2px 2px 5px rgba(0,0,0,.55),inset -2px -2px 5px rgba(255,255,255,.045)}}
.iiix-card{position:fixed;z-index:2147482990;right:18px;bottom:18px;width:min(380px,calc(100vw - 36px));max-height:calc(100vh - 36px);overflow:auto;box-sizing:border-box;padding:16px 16px 12px;border-radius:14px;
  background:#141826;color:#eef1fb;font:14px/1.5 system-ui,-apple-system,'Segoe UI',sans-serif;box-shadow:0 18px 50px rgba(0,0,0,.45),0 0 0 1px rgba(255,255,255,.08);animation:iiix-up .8s cubic-bezier(.45,.05,.25,1)}
.iiix-card.out{opacity:0;pointer-events:none;transition:opacity .6s cubic-bezier(.45,.05,.25,1)}
.iiix-card.top{bottom:auto;top:18px}
.iiix-card.wide{width:min(560px,calc(100vw - 36px));left:50%;right:auto;top:50%;bottom:auto;transform:translate(-50%,-50%);animation:iiix-in .8s cubic-bezier(.45,.05,.25,1)}
.iiix-card .k{font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:#8fa2d8;margin-bottom:4px}
.iiix-card h4{margin:0 0 6px;font-size:16px;line-height:1.35}
.iiix-card p{margin:0 0 8px;color:#c9d0e6}
.iiix-card ul{margin:0 0 8px;padding-left:18px;color:#c9d0e6}
.iiix-card .row{display:flex;flex-wrap:wrap;gap:8px;justify-content:flex-end;margin-top:10px}
.iiix-card button{font:inherit;font-size:13px;border-radius:8px;border:1px solid rgba(255,255,255,.18);background:rgba(255,255,255,.06);color:#eef1fb;padding:6px 12px;cursor:pointer}
.iiix-card button.p{background:#5b7cff;border-color:#5b7cff;color:#fff}
.iiix-card button:hover{filter:brightness(1.15)}
.iiix-card .x{position:absolute;right:8px;top:6px;border:0;background:none;font-size:18px;color:#8b93ab;padding:4px 8px}
.iiix-card .steps{display:flex;gap:4px;margin:2px 0 8px}.iiix-card .steps i{flex:1;height:3px;border-radius:2px;background:rgba(255,255,255,.15)}.iiix-card .steps i.on{background:#5b7cff}
.iiix-card table{width:100%;border-collapse:collapse;margin:4px 0}.iiix-card td{padding:5px 4px;border-top:1px solid rgba(255,255,255,.08);vertical-align:middle}.iiix-card td:last-child{text-align:right;white-space:nowrap}
.iiix-card td button{padding:3px 8px;font-size:12px;margin-left:4px}.iiix-card .seen{color:#7f8aa8;font-size:11px}
.iiix-ring{position:fixed;z-index:2147482980;pointer-events:none;border-radius:10px;box-shadow:0 0 0 3px #5b7cff,0 0 0 9999px rgba(5,8,20,.18);transition:left .45s cubic-bezier(.45,.05,.25,1),top .45s cubic-bezier(.45,.05,.25,1),width .45s cubic-bezier(.45,.05,.25,1),height .45s cubic-bezier(.45,.05,.25,1);animation:iiix-pulse 2.8s ease-in-out infinite}
@keyframes iiix-in{from{opacity:0}to{opacity:1}}
@keyframes iiix-up{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}
@keyframes iiix-pulse{0%,100%{box-shadow:0 0 0 3px #5b7cff,0 0 0 9999px rgba(5,8,20,.18)}50%{box-shadow:0 0 0 6px rgba(91,124,255,.55),0 0 0 9999px rgba(5,8,20,.18)}}
@media (prefers-reduced-motion:reduce){.iiix-ov,.iiix-card,.iiix-ring{animation:none;transition:none}}`;
    doc.head.appendChild(s);
  }

  /* ---------------- intro and presentation: the stage, embedded ---------------- */
  let stageOpen = false;
  /** plays an intro, a presentation, or both in one stage run ('both': no break between them, and a skip during the
   *  intro moves on to the presentation); resolves 'done' or 'skip' */
  function play(prod, paradigm) {
    if (!M.PRODUCTIONS[prod] || ['intro', 'presentation', 'both'].indexOf(paradigm) < 0) return Promise.resolve('skip');
    style();
    return new Promise(resolve => {
      stageOpen = true;
      const lang = root.I18N ? root.I18N.lang : '';
      const label = paradigm === 'both' ? _t(M.PARADIGMS.intro.label) + ' · ' + _t(M.PARADIGMS.presentation.label) : _t(M.PARADIGMS[paradigm].label);
      const ov = doc.createElement('div'); ov.className = 'iiix-ov'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-label', 'IIIX · ' + label);
      const fr = doc.createElement('iframe');
      fr.setAttribute('sandbox', 'allow-scripts'); // its own context: no access to the app, its storage or its session
      fr.setAttribute('title', _t(M.PRODUCTIONS[prod].label) + ' · ' + label);
      fr.src = `/iiix/stage?prod=${encodeURIComponent(prod)}&p=${paradigm}&lang=${encodeURIComponent(lang)}`;
      const skip = doc.createElement('button'); skip.className = 'iiix-skip'; skip.type = 'button'; skip.textContent = _t('건너뛰기 (Esc)');
      ov.append(fr, skip); doc.body.appendChild(ov);
      let ended = false, readyT = null, skipT = null;
      const end = how => {
        if (ended) return; ended = true; stageOpen = false;
        clearTimeout(readyT); clearTimeout(skipT); root.removeEventListener('message', onMsg); root.removeEventListener('keydown', onKey, true);
        fadeOut(ov, 1450);
        const marks = paradigm === 'both' ? ['intro', 'presentation'] : [paradigm];
        marks.reduce((p, pd) => p.then(() => change({ seen: { prod, paradigm: pd } })), Promise.resolve()).then(() => resolve(how));
      };
      // a skip goes to the stage: it moves from the intro to the presentation ('jump') or settles and ends ('skip'); if
      // it does not answer in time, the host closes it
      const askSkip = () => {
        if (skipT) return;
        try { fr.contentWindow.postMessage({ iiix: 'skip' }, '*'); } catch (er) { end('skip'); return; }
        skipT = setTimeout(() => end('skip'), 2500);
      };
      const onMsg = e => {
        if (e.source !== fr.contentWindow || !e.data || typeof e.data.iiix !== 'string') return;
        if (e.data.iiix === 'ready') { clearTimeout(readyT); try { fr.focus(); } catch (er) { /* fine */ } }
        else if (e.data.iiix === 'jump') { clearTimeout(skipT); skipT = null; }
        else if (e.data.iiix === 'done') end('done');
        else if (e.data.iiix === 'skip') end('skip');
      };
      // while the stage plays, keys belong to it, not to the app under it (ccws walks on window keys)
      const onKey = e => { e.stopImmediatePropagation(); if (e.key === 'Escape') { e.preventDefault(); askSkip(); } };
      root.addEventListener('message', onMsg);
      root.addEventListener('keydown', onKey, true);
      skip.onclick = () => askSkip();
      readyT = setTimeout(() => end('skip'), 15000); // the stage never came up (offline, blocked): back to the app
    });
  }

  /* ---------------- cards ---------------- */
  let cardEl = null;
  /** a card: { kicker, title, html, buttons: [{ label, value, primary }], wide, top, close } -> the pressed value (null: closed) */
  function card(o) {
    style();
    if (cardEl) fadeOut(cardEl, 650);
    return new Promise(resolve => {
      const el = cardEl = doc.createElement('div');
      el.className = 'iiix-card' + (o.wide ? ' wide' : '') + (o.top ? ' top' : '');
      el.setAttribute('role', 'dialog'); el.setAttribute('aria-live', 'polite');
      el.innerHTML = (o.close !== false ? `<button class="x" type="button" aria-label="${esc(_t('닫기'))}" data-v="">×</button>` : '')
        + (o.kicker ? `<div class="k">${esc(o.kicker)}</div>` : '') + (o.title ? `<h4>${esc(o.title)}</h4>` : '') + (o.html || '')
        + ((o.buttons || []).length ? `<div class="row">${o.buttons.map((b, i) => `<button type="button" data-i="${i}"${b.primary ? ' class="p"' : ''}>${esc(b.label)}</button>`).join('')}</div>` : '');
      const done = v => { if (el.parentNode) fadeOut(el, 650); if (cardEl === el) cardEl = null; resolve(v); };
      el.addEventListener('click', e => {
        const b = e.target.closest('button'); if (!b || !el.contains(b)) return;
        if (b.dataset.i != null) { const btn = o.buttons[+b.dataset.i]; if (btn.onPress) { btn.onPress(); return; } done(btn.value); }
        else if (b.dataset.v != null) done(null);
      });
      el.addEventListener('keydown', e => { if (e.key === 'Escape' && o.close !== false) { e.stopPropagation(); done(null); } });
      el.dismiss = () => done(null);
      doc.body.appendChild(el);
      if (o.mounted) o.mounted(el, done);
      const first = el.querySelector('button.p'); if (first && o.focus !== false) try { first.focus({ preventScroll: true }); } catch (e) { /* fine */ }
    });
  }

  /* ---------------- tutorials: in the app, on the user's own input ---------------- */
  let tutorialOn = false;
  function visible(el) { if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth; }
  function find(sel) { const all = doc.querySelectorAll(sel); for (const el of all) if (visible(el) && !el.closest('.iiix-card')) return el; return all[0] && !all[0].closest('.iiix-card') ? all[0] : null; }
  /** resolves when the step's input happens */
  function waitStep(step, abort) {
    return new Promise(resolve => {
      const off = [];
      const fin = () => { off.forEach(f => f()); resolve(true); };
      abort.on = () => { off.forEach(f => f()); resolve(false); };
      if (step.target) {
        const hit = e => { const el = e.target && e.target.closest ? e.target.closest(step.target) : null; return el && !el.closest('.iiix-card'); };
        const types = step.on === 'input' ? ['input', 'change'] : ['pointerup', 'click'];
        const h = e => { if (hit(e)) setTimeout(fin, 120); }; // after the app handled it
        const k = e => { if ((e.key === 'Enter' || e.key === ' ') && hit(e)) setTimeout(fin, 120); };
        types.forEach(ty => doc.addEventListener(ty, h, true)); doc.addEventListener('keydown', k, true);
        off.push(() => { types.forEach(ty => doc.removeEventListener(ty, h, true)); doc.removeEventListener('keydown', k, true); });
      }
      if (step.keys) {
        const want = step.keys.map(x => x.length === 1 ? x.toLowerCase() : x);
        const h = e => { if (e.target && e.target.closest && e.target.closest('input,textarea,[contenteditable="true"]')) return; const k = e.key.length === 1 ? e.key.toLowerCase() : e.key; if (want.indexOf(k) >= 0) setTimeout(fin, 150); };
        root.addEventListener('keydown', h, true); off.push(() => root.removeEventListener('keydown', h, true));
      }
      if (step.signal) { const w = name => { if (name === step.signal) fin(); }; waiters.add(w); off.push(() => waiters.delete(w)); }
    });
  }
  /** runs a feature's tutorial on this page; resolves true when finished */
  async function tutorial(feature) {
    const tut = M.tutorialFor(feature, host, !INST);
    if (!tut || tutorialOn) return false;
    tutorialOn = true;
    style();
    const prod = M.PRODUCTIONS[feature], steps = tut.steps;
    const ring = doc.createElement('div'); ring.className = 'iiix-ring'; ring.style.display = 'none'; doc.body.appendChild(ring);
    let target = null, raf = 0;
    const track = () => {
      const el = target && doc.contains(target) && visible(target) ? target : null;
      if (el) { const r = el.getBoundingClientRect(); Object.assign(ring.style, { display: 'block', left: r.left - 6 + 'px', top: r.top - 6 + 'px', width: r.width + 12 + 'px', height: r.height + 12 + 'px' }); if (cardEl) cardEl.classList.toggle('top', r.top + r.height / 2 > innerHeight * .55); }
      else ring.style.display = 'none';
      raf = requestAnimationFrame(track);
    };
    raf = requestAnimationFrame(track);
    let finished = true;
    try {
      for (let i = 0; i < steps.length; i++) {
        const s = steps[i];
        if (s.when && !doc.querySelector(s.when)) continue; // e.g. the drawer is open already
        const abort = {};
        const bar = `<div class="steps">${steps.map((x, k) => `<i${k <= i ? ' class="on"' : ''}></i>`).join('')}</div>`;
        let fallbackT = null;
        const shown = card({
          kicker: `${_t('튜토리얼')} · ${_t(prod.label)} · ${i + 1}/${steps.length}`, html: `${bar}<p>${esc(_t(s.text))}</p><p class="iiix-fb" hidden style="font-size:12px;color:#8b93ab">${esc(_t('이 단계의 화면을 찾지 못했거나 이미 해 두었다면 다음으로 넘어가세요.'))}</p>`,
          buttons: [{ label: _t('튜토리얼 끝내기'), value: 'quit' }, { label: _t('다음'), value: 'next' }], close: false, focus: false,
          mounted: el => {
            const nextBtn = el.querySelectorAll('.row button')[1]; nextBtn.hidden = true;
            const showNext = () => { nextBtn.hidden = false; el.querySelector('.iiix-fb').hidden = false; };
            if (s.target) {
              let tries = 0;
              const look = () => { target = find(s.target); if (!target || !visible(target)) { if (++tries === 3) showNext(); fallbackT = setTimeout(look, 500); } };
              look();
            } else { target = null; fallbackT = setTimeout(showNext, 8000); } // an app event or a key: the user may have done it already
          },
        });
        const r = await Promise.race([waitStep(s, abort).then(ok => ok ? 'step' : 'quit'), shown]);
        clearTimeout(fallbackT); target = null;
        if (abort.on) abort.on();
        if (cardEl) cardEl.dismiss();
        if (r === 'quit' || r === null) { finished = false; break; }
      }
    } finally { cancelAnimationFrame(raf); ring.remove(); tutorialOn = false; }
    if (!finished) return false;
    await change({ seen: { prod: feature, paradigm: 'tutorial' } });
    await card({ kicker: _t('튜토리얼') + ' · ' + _t(prod.label), title: _t('튜토리얼 완료'), html: `<p>${esc(_t(tut.done))}</p>`, buttons: [{ label: _t('닫기'), value: 'ok', primary: true }] });
    return true;
  }

  /* ---------------- the flow ---------------- */
  /** the first use of a feature: play its intro and presentation? (and its tutorial, where this page runs it) */
  async function offer(feature) {
    const p = M.PRODUCTIONS[feature]; if (!p) return;
    const tut = M.tutorialFor(feature, host, !INST);
    const ans = await card({
      kicker: 'IIIX', title: _t('처음 쓰는 기능이에요: {0}', _t(p.label)), html: `<p>${esc(_t('인트로와 프레젠테이션을 볼까요?'))}</p>`,
      buttons: [{ label: _t('건너뛰기'), value: 'skip' }].concat(tut ? [{ label: _t('튜토리얼만'), value: 'tutorial' }] : [], [{ label: _t('볼게요'), value: 'watch', primary: true }]),
    });
    await change({ asked: { feature, answer: ans || 'skip' } });
    if (ans === 'watch') {
      await play(feature, 'both');
      if (tut) {
        const go = await card({ kicker: 'IIIX · ' + _t(p.label), title: _t('튜토리얼로 직접 해 볼까요?'), html: `<p>${esc(_t('소개한 기능을 실제 화면에서 한 단계씩 써 봅니다.'))}</p>`,
          buttons: [{ label: _t('나중에'), value: 'later' }, { label: _t('튜토리얼 시작'), value: 'go', primary: true }] });
        if (go === 'go') await tutorial(feature);
      }
    } else if (ans === 'tutorial') await tutorial(feature);
  }

  /** a non-root instance's first visit: what this place is and what it can do here, then the solution's introduction on
   *  request; resolves true when that introduction was played */
  async function collabGuide() {
    let me = null;
    try { me = await api('GET', '/api/whoami'); } catch (e) { /* the guide without the details */ }
    const li = [];
    if (me && me.code) li.push(_t('이 화면은 인스턴스 {0}입니다.', me.code + (me.name ? ` (${me.name})` : '')));
    li.push(_t('루트 인스턴스가 연 협업 자리로, 같은 서버의 캔버스와 워크스페이스를 다른 사람들과 함께 씁니다.'));
    if (me && me.caps) li.push(_t('여기서 할 수 있는 일: {0}', me.caps.length ? me.caps.map(c => _t(M.CAP_LABELS[c] || c)).join(', ') : _t('보기만')));
    if (me && me.sessionMode) {
      li.push(_t('세션 모드가 켜져 있어 역할이 권한과 범위를 정합니다.'));
      if (me.role && me.role.preset) li.push(_t('내 역할: {0}', me.role.preset));
      if (me.parent) li.push(_t('상위 인스턴스: {0}', me.parent));
    }
    if (st && st.wspc) li.push(_t('워크스페이스에서는 문서, 채팅, 판서를 함께 고치고, 커밋할 때마다 버전이 남습니다.'));
    li.push(_t('커밋하기 전의 변경은 내 화면에만 있고, 커밋하면 모두에게 보입니다.'));
    const ans = await card({
      kicker: 'IIIX', title: _t('sboard 협업 환경에 오신 것을 환영해요'), wide: true,
      html: `<ul>${li.map(x => `<li>${esc(x)}</li>`).join('')}</ul><p>${esc(_t('sboard 전체 소개(인트로와 프레젠테이션)를 볼까요?'))}</p>`,
      buttons: [{ label: _t('건너뛰기'), value: 'skip' }, { label: _t('볼게요'), value: 'watch', primary: true }],
    });
    if (ans === 'watch') { await play('solution', 'both'); return true; }
    return false;
  }

  /** right after the solution's introduction the page's own feature is not offered again (it was just introduced): only its
   *  tutorial, if it has one here. Unanswered, the feature's own introduction is offered on a later visit. */
  async function tutorialOnly(feature) {
    const p = M.PRODUCTIONS[feature], tut = M.tutorialFor(feature, host, !INST);
    if (!p || !tut) return;
    const go = await card({ kicker: 'IIIX · ' + _t(p.label), title: _t('튜토리얼로 직접 해 볼까요?'), html: `<p>${esc(_t('소개한 기능을 실제 화면에서 한 단계씩 써 봅니다.'))}</p>`,
      buttons: [{ label: _t('나중에'), value: 'later' }, { label: _t('튜토리얼 시작'), value: 'go', primary: true }] });
    if (go === 'go') { await change({ asked: { feature, answer: 'tutorial' } }); await tutorial(feature); }
  }

  async function run(steps) {
    let introduced = false; // the solution's introduction played in this run
    for (let i = 0; i < steps.length; i++) {
      const s = steps[i], next = steps[i + 1];
      if (s.do === 'run' && s.paradigm === 'intro' && next && next.do === 'run' && next.prod === s.prod && next.paradigm === 'presentation') {
        await play(s.prod, 'both'); i++; // one stage run: no break between the intro and the presentation
        if (s.prod === 'solution') introduced = true;
      } else if (s.do === 'run') { await play(s.prod, s.paradigm); if (s.prod === 'solution') introduced = true; }
      else if (s.do === 'guide') { if (await collabGuide()) introduced = true; }
      else if (s.do === 'mark') await change({ firstVisit: true });
      else if (s.do === 'offer') {
        if (offered.has(s.feature) || !M.needsOffer(st, s.feature)) continue;
        offered.add(s.feature);
        if (introduced) await tutorialOnly(s.feature); else await offer(s.feature);
      }
    }
  }

  async function boot(opts) {
    host = (opts && opts.host) || host;
    if (!topLevel) return; // framed in another sboard page: that page runs IIIX
    for (let i = 0; i < 120; i++) { // a login screen first (401): try again until the user is in
      try { await loadState(); break; } catch (e) { if (e.status !== 401) return; await new Promise(r => setTimeout(r, 5000)); }
    }
    if (!st) return;
    await new Promise(r => setTimeout(r, (opts && opts.delay) != null ? opts.delay : 900)); // let the app paint first
    enqueue(() => run(M.plan(st, { features: M.pageFeatures(host, st.sessionMode) })));
  }

  function signal(name) { for (const w of [...waiters]) try { w(name); } catch (e) { /* fine */ } }
  function use(key) {
    signal('launch:' + key);
    const f = M.LAUNCH_FEATURE[key];
    if (!f || !st || !topLevel || st.enabled === false || st.disabled || offered.has(f) || !M.needsOffer(st, f)) return;
    if (!st.firstVisit) return; // the first visit's flow is still running: it covers this
    offered.add(f);
    enqueue(() => offer(f));
  }

  /** the IIIX list: every production's intro, presentation and (where it runs on this page) tutorial, on request */
  async function menu() {
    if (!st) { try { await loadState(); } catch (e) { st = Object.assign(M.emptyState(), { enabled: true, root: !INST }); } }
    const rows = Object.keys(M.PRODUCTIONS).map(id => {
      const p = M.PRODUCTIONS[id], tut = M.tutorialFor(id, host, !INST);
      const mark = pd => M.seen(st, id, pd) ? ' ✓' : '';
      return `<tr><td>${esc(_t(p.label))}</td><td>`
        + `<button type="button" data-p="${id}" data-pd="intro">${esc(_t('인트로'))}${mark('intro')}</button>`
        + `<button type="button" data-p="${id}" data-pd="presentation">${esc(_t('프레젠테이션'))}${mark('presentation')}</button>`
        + (tut ? `<button type="button" data-p="${id}" data-pd="tutorial">${esc(_t('튜토리얼'))}${mark('tutorial')}</button>` : '') + '</td></tr>';
    }).join('');
    const note = st.disabled ? _t('이 인스턴스에서는 IIIX 안내가 꺼져 있어 저절로 실행되지 않습니다. 여기서는 언제든 볼 수 있어요.')
      : _t('처음 쓰는 기능마다 IIIX가 먼저 물어봅니다. 여기서는 언제든 다시 볼 수 있어요.');
    let pick = null;
    await card({
      kicker: 'IIIX · Interactive Immersive Introduction eXperience', title: _t('IIIX 안내'), wide: true,
      html: `<table>${rows}</table>${INST ? `<p><button type="button" data-guide="1">${esc(_t('협업 환경 안내 다시 보기'))}</button></p>` : ''}<p class="seen">${esc(note)}</p>`,
      buttons: [{ label: _t('닫기'), value: null, primary: true }],
      mounted: (el, done) => el.addEventListener('click', e => {
        const b = e.target.closest('button[data-p],button[data-guide]'); if (!b) return;
        pick = b.dataset.guide ? { guide: true } : { prod: b.dataset.p, paradigm: b.dataset.pd }; done('pick');
      }),
    });
    if (!pick) return;
    enqueue(async () => {
      if (pick.guide) await collabGuide();
      else if (pick.paradigm === 'tutorial') await tutorial(pick.prod);
      else await play(pick.prod, pick.paradigm);
    });
  }

  /** the workspace settings' IIIX part (wspc-web): IIIX on/off for the current instance, the list, a fresh start */
  function settingsSection() {
    const box = doc.createElement('div');
    box.className = 'iiix-settings';
    const draw = () => {
      const on = !(st && st.disabled);
      box.innerHTML = `<h3>${esc(_t('IIIX 안내'))}</h3>`
        + `<label style="display:flex;gap:8px;align-items:center"><input type="checkbox" data-on${on ? ' checked' : ''}> ${esc(_t('이 인스턴스에서 IIIX 안내 쓰기'))}</label>`
        + `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px"><button class="btn" data-menu>${esc(_t('IIIX 안내 목록 열기'))}</button> <button class="btn" data-reset>${esc(_t('IIIX 기록 지우기'))}</button></div>`
        + `<p class="muted">${esc(_t('끄면 이 인스턴스({0})에서는 첫 접속 안내와 기능별 확인이 저절로 뜨지 않습니다. 다른 인스턴스에는 영향이 없고, 목록에서는 언제든 볼 수 있습니다. 기록을 지우면 처음 접속한 것처럼 다시 안내합니다.', INST || _t('루트')))}</p>`;
      box.querySelector('[data-on]').onchange = async e => {
        const want = e.target.checked;
        try { st = await api('POST', '/iiix/api/state', { disabled: !want }); }
        catch (er) { e.target.checked = !want; if (root.WSPC && root.WSPC.toast) root.WSPC.toast(er.message, 5000); return; }
        if (root.WSPC && root.WSPC.toast) root.WSPC.toast(want ? _t('IIIX 안내를 켰습니다') : _t('IIIX 안내를 껐습니다'));
      };
      box.querySelector('[data-menu]').onclick = () => menu();
      box.querySelector('[data-reset]').onclick = async () => {
        await change({ reset: true }); offered.clear();
        if (root.WSPC && root.WSPC.toast) root.WSPC.toast(_t('IIIX 기록을 지웠습니다. 다음 접속부터 처음처럼 안내합니다.'));
      };
    };
    if (st) draw(); else { box.textContent = '…'; loadState().then(draw, () => { box.textContent = ''; }); }
    return box;
  }

  root.IIIX = {
    boot, use, signal, menu, settingsSection, play: (p, pd) => enqueue(() => play(p, pd)), tutorial: f => enqueue(() => tutorial(f)),
    get state() { return st; }, get host() { return host; }, get busy() { return stageOpen || tutorialOn || !!cardEl; },
  };
})(typeof self !== 'undefined' ? self : window);
