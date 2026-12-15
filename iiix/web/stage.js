/*
 * IIIX stage — plays an intro, a presentation, or both in one run (shared/iiix.js PRODUCTIONS) in its own page, which the
 * app pages embed in a sandboxed frame (iiix/web/host.js). /iiix/stage?prod=<production>&p=intro|presentation|both&lang=<lang>
 *
 * Both paradigms are passively interactive: the pointer leaves a trail of ink and a press makes a ripple, but nothing the
 * user does changes the timeline. Skipping is the host's control: its skip button or Esc sends { iiix: 'skip' } (Esc in the
 * stage does the same); in a 'both' run a skip during the intro moves on to the presentation ('jump'), otherwise the stage
 * settles quickly and ends ('skip').
 * Messages to the host (window.parent): { iiix: 'ready' | 'jump' | 'done' | 'skip', prod, p }.
 *
 * Timing comes from IIIXModel.pace(): each item's length (its bar segment fills over exactly that time, from the same
 * clock), its fade-in and its fade-out. Reduced motion keeps the same reading time and only drops the movement.
 *
 * The look is the about pages' (about/index.html with about/sboard-theme.css): the sboard colour scheme's soft neumorphic
 * surface (light or dark with the system), their sticky header — here with the production's name and the three paradigms,
 * the one playing pressed in, and the progress as a reading line under it — the hero's type, raised cards and screenshots,
 * pressed-in callouts, pills, numbered steps, and a handwritten pen stroke in the accent colour.
 * The intro is cut like the first public teaser of a large piece of software, in those pieces: a quiet hero line (cold),
 * real screens in raised frames panning slowly (glimpse), big words coming in one by one (card), a line that grows under a
 * highlighter while pills pour in (rush), the wordmark with the pen under it (logo), a closing callout (end).
 * The presentation is staged like a keynote that reveals the features, as a page that scrolls one section at a time: the
 * hero with the name, the whole picture as the about page's stack of cards, numbered feature reveals with the text beside
 * the real screen (zooming slowly toward its focus) or a wall of them, examples of use as cards, steps as the workflow's
 * numbered steps, and a closing call to use it. (Our own sequences, words and pictures; nothing is taken from any product
 * or event.)
 */
(function (root) {
  'use strict';
  const M = root.IIIXModel, _t = root._t || (s => s);
  const qs = new URLSearchParams(location.search);
  const prodId = qs.get('prod'), para = ['presentation', 'both'].indexOf(qs.get('p')) >= 0 ? qs.get('p') : 'intro';
  const prod = M && M.PRODUCTIONS[prodId];
  const tell = what => { try { root.parent.postMessage({ iiix: what, prod: prodId, p: para }, '*'); } catch (e) { /* no host */ } };
  const reduce = root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const dark = root.matchMedia && root.matchMedia('(prefers-color-scheme: dark)').matches;
  // pace (shared/iiix.js pace()): base lengths are stretched by TEMPO; FADE is the long fade of the stage (waking, the
  // end); reduced motion keeps the timing and uses short opacity-only fades
  const TEMPO = reduce ? 1 : (M && M.TEMPO) || 1, FADE = reduce ? (M && M.REDUCED_FADE) || 450 : (M && M.FADE) || 1200;
  const slow = ms => Math.round(ms * TEMPO);
  document.documentElement.style.setProperty('--fade', FADE + 'ms');
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const scene = document.getElementById('scene'), bar = document.getElementById('bar'), veil = document.getElementById('veil'), hd = document.getElementById('hd'), cv = document.getElementById('fx'), g = cv.getContext('2d');
  if (!prod) { tell('done'); return; }

  // the accent: the sboard colour scheme's blue for the solution and the pad, a hue of its own for each other component
  const ACCENTS = { dawn: '#3d6df2', ink: '#3d6df2', dusk: '#7a5af0', sky: '#0f9f79', night: '#c9861a', warm: '#e0607e' };
  const HI = ACCENTS[prod.mood] || ACCENTS.dawn;
  document.documentElement.style.setProperty('--hi', HI);
  document.title = 'IIIX · ' + _t(prod.label);

  /* ---------------- the header: the production's name and the paradigms ---------------- */
  const brand = document.createElement('div'); brand.className = 'brand';
  brand.innerHTML = 'sboard' + (prodId === 'solution' ? '' : `<span>${esc(_t(prod.label))}</span>`);
  const nav = document.createElement('nav');
  const tabs = M.PARADIGM_IDS.map(id => { const t = document.createElement('span'); t.textContent = _t(M.PARADIGMS[id].label); nav.appendChild(t); return t; });
  hd.appendChild(brand); hd.appendChild(nav);
  /** press in the paradigm that plays (null: none); at the end the tutorial, if this production has one, is what comes next */
  const mark = (id, next) => tabs.forEach((t, k) => { const p = M.PARADIGM_IDS[k]; t.classList[p === id ? 'add' : 'remove']('on'); t.classList[p === next ? 'add' : 'remove']('next'); });

  /* ---------------- the surface: soft light in the accent colour + passive ink ---------------- */
  let W = 0, H = 0, dpr = 1;
  function size() { dpr = Math.min(2, root.devicePixelRatio || 1); W = cv.clientWidth; H = cv.clientHeight; cv.width = W * dpr; cv.height = H * dpr; g.setTransform(dpr, 0, 0, dpr, 0, 0); }
  root.addEventListener('resize', size); size();
  const ink = [], ripples = [];
  // the about hero's glow (top right), and a fainter one low on the left; `light` rises from 0 as the stage wakes and each
  // change of beat or slide lets them drift a little further
  const glows = [{ x: .82, y: .08, r: .5, a: dark ? .22 : .16, sp: 1 }, { x: .1, y: .92, r: .42, a: dark ? .12 : .08, sp: .7 }];
  let light = reduce ? 1 : 0, lightFrom = 0, lightTo = 1, lightAt = 0, lightLen = 1;
  function setLight(to, ms) { lightFrom = light; lightTo = to; lightAt = performance.now(); lightLen = Math.max(1, ms); }
  let turnFrom = 0, turnTo = 0, turnAt = 0;
  const ease = x => x <= 0 ? 0 : x >= 1 ? 1 : x * x * x * (x * (x * 6 - 15) + 10); // smootherstep: soft at both ends
  const turnNow = now => reduce ? turnTo : turnFrom + (turnTo - turnFrom) * ease((now - turnAt) / (FADE * 1.6 || 1));
  function turnStep() { const now = performance.now(); turnFrom = turnNow(now); turnTo += 1; turnAt = now; }
  const rgba = (hex, a) => { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16 & 255},${n >> 8 & 255},${n & 255},${a})`; };
  // passive interaction: decoration only — the timeline below never reads it. The pointer writes like a pen on the pad.
  root.addEventListener('pointermove', e => {
    if (reduce) return;
    const now = performance.now(), last = ink[ink.length - 1];
    ink.push({ x: e.clientX, y: e.clientY, life: 1, join: !!last && now - last.at < 90, at: now });
    if (ink.length > 160) ink.shift();
  });
  root.addEventListener('pointerdown', e => ripples.push({ x: e.clientX, y: e.clientY, life: 1 }));
  root.addEventListener('keydown', e => { if (e.key === 'Escape') skipReq(); });
  root.addEventListener('message', e => { if (e.source === root.parent && e.data && e.data.iiix === 'skip') skipReq(); });

  function frame(now) {
    g.clearRect(0, 0, W, H);
    if (!reduce) light = lightFrom + (lightTo - lightFrom) * ease((now - lightAt) / lightLen);
    const turn = turnNow(now), t = reduce ? 0 : now / 1000;
    for (const o of glows) {
      const x = (o.x + Math.sin(t / 23 * o.sp + turn * .35) * .05) * W, y = (o.y + Math.cos(t / 29 * o.sp + turn * .3) * .05) * H, r = o.r * Math.max(W, H);
      const gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, rgba(HI, o.a * light)); gr.addColorStop(1, rgba(HI, 0));
      g.fillStyle = gr; g.fillRect(0, 0, W, H);
    }
    g.lineCap = 'round'; g.lineJoin = 'round';
    for (let i = ink.length - 1; i >= 0; i--) {
      const q = ink[i]; q.life -= .01; if (q.life <= 0) { ink.splice(i, 1); continue; }
      const p = ink[i - 1];
      if (q.join && p) { g.strokeStyle = rgba(HI, q.life * .55); g.lineWidth = 1.5 + q.life * 2; g.beginPath(); g.moveTo(p.x, p.y); g.lineTo(q.x, q.y); g.stroke(); }
    }
    for (let i = ripples.length - 1; i >= 0; i--) { const q = ripples[i]; q.life -= .009; if (q.life <= 0) { ripples.splice(i, 1); continue; } g.strokeStyle = rgba(HI, q.life * .7); g.lineWidth = 2; g.beginPath(); g.arc(q.x, q.y, (1 - q.life) * 150, 0, Math.PI * 2); g.stroke(); }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  /* ---------------- the timeline ---------------- */
  // waits can be cut short by a skip; the loop looks at `skipping` after each one
  let cut = null, skipping = '', part = '';
  const wait = ms => new Promise(r => { cut = r; setTimeout(r, Math.max(0, ms)); });
  const parts = para === 'both' ? ['intro', 'presentation'] : [para];
  function skipReq() {
    if (skipping || part === 'between') return; // between the intro and the presentation the slides are already on their way
    skipping = part === 'intro' && parts.length > 1 ? 'part' : 'all';
    if (cut) cut();
  }
  // the progress bar: one segment per item, as wide as its length. A segment fills over its item's length (a composited
  // transform, so a busy frame never holds it back) and is full a moment before the next item comes, never after.
  const BAR_EARLY = 200;
  let segs = [];
  const fill = (b, len) => { b.style.transition = 'none'; b.style.transform = 'scaleX(0)'; void b.offsetWidth; b.style.transition = `transform ${Math.max(0, len - BAR_EARLY)}ms linear`; b.style.transform = 'scaleX(1)'; };
  const full = sg => { sg.classList.add('done'); const b = sg.firstChild; b.style.transition = 'none'; b.style.transform = 'scaleX(1)'; };
  function barFor(sched) {
    bar.innerHTML = sched.map(() => '<i><b></b></i>').join('');
    segs = [...bar.children];
    segs.forEach((sg, k) => { sg.style.flex = String(sched[k].len); });
  }
  function progress(i, len) {
    segs.forEach((sg, k) => { if (k < i) full(sg); });
    if (segs[i]) fill(segs[i].firstChild, len);
  }
  // the item on screen leaves first (over its out time); the next comes in over most of that, never on top of it
  function leave(el, out) {
    if (el.classList.contains('off')) return;
    el.style.setProperty('--out', out + 'ms');
    el.classList.remove('on'); el.classList.add('off');
    setTimeout(() => el.remove(), out + 300);
  }
  function show(html, cls, sc) {
    const el = document.createElement('div'); el.className = cls; el.innerHTML = html;
    el.style.setProperty('--in', sc.in + 'ms');
    const before = [...scene.children].filter(c => !c.classList.contains('off'));
    before.forEach(c => leave(c, sc.out));
    turnStep();
    scene.appendChild(el);
    setTimeout(() => requestAnimationFrame(() => el.classList.add('on')), before.length && !reduce ? Math.round(sc.out * .6) : 0);
    return el;
  }

  /* the pieces of the about pages */
  // the pen: one handwritten stroke (pathLength 1: stage.css draws it by its dash offset)
  const PEN = '<svg class="pen" viewBox="0 0 600 40" aria-hidden="true"><path pathLength="1" d="M8 27 C 90 13, 168 33, 258 22 S 428 9, 518 20 S 578 27, 592 18"/></svg>';
  const d = ms => `style="--d:${slow(ms)}ms"`;
  const pills = (list, at, step) => list && list.length ? `<div class="pills">${list.map((p, k) => `<span class="pill" ${d(at + k * step)}>${esc(_t(p))}</span>`).join('')}</div>` : '';
  const img = name => `<img alt="" src="/about/img/${encodeURIComponent(name)}.webp">`;
  /** a point as a card's or a step's text: "Title: text" gives it a title (also after translation) */
  const titled = p => { const t = _t(p), m = /^([^:：]{1,24})[:：]\s*(.+)$/.exec(t); return m ? `<h3>${esc(m[1])}</h3><p>${esc(m[2])}</p>` : `<p>${esc(t)}</p>`; };
  const ICON = { 'skbd-web': '✍️', 'skbd-session': '♙', 'wspc-web': '🗂', 'ccws-web': '🏰', 'odcs-web': '✦' };
  const NODE = (icon, name, sub, hub, at) => `<div class="card n${hub ? ' hub' : ''}" ${d(at)}><div class="icon">${icon}</div><h3>${esc(name)}</h3>${sub ? `<p>${esc(sub)}</p>` : ''}</div>`;
  const ARROW = at => `<div class="ar" ${d(at)}></div>`;
  const DIAGRAMS = {
    // the about page's stack: the five systems as cards, the workspace that holds them together marked
    solution: () => `<div class="dia stack">${[['skbd-web', _t('판서')], ['skbd-session', _t('역할')], ['wspc-web', _t('워크스페이스')], ['ccws-web', _t('성채')], ['odcs-web', _t('컴패니언')]]
      .map(([n, s], k) => NODE(ICON[n], n, s, n === 'wspc-web', 300 + k * 260)).join('')}</div>`,
    session: () => `<div class="dia tree"><div class="row">${NODE('♔', _t('진행자'), _t('루트 인스턴스'), true, 200)}</div>${ARROW(450)}`
      + `<div class="row">${NODE('♖', _t('조장'), 'A', false, 650)}${NODE('♖', _t('조장'), 'B', false, 800)}</div>${ARROW(1000)}`
      + `<div class="row">${NODE('♙', _t('조원'), 'A1', false, 1200)}${NODE('♙', _t('조원'), 'A2', false, 1300)}${NODE('♙', _t('조원'), 'B1', false, 1400)}</div></div>`,
  };
  const pct = v => Math.round(Math.max(0, Math.min(1, v)) * 100) + '%';
  /** a slide's kind (shared/iiix.js): open, stat, overview, flow, or from its content: feature (a picture, a wall of them
   *  or a diagram), uses, cta, plain */
  const kindOf = s => s.kind || (s.cta ? 'cta' : s.points && !s.img && !s.gallery && !s.diagram ? 'uses' : s.img || s.gallery || s.diagram ? 'feature' : 'plain');
  function slideHtml(s, i, slides) {
    const kind = kindOf(s), body = s.body ? `<p class="lead">${esc(_t(s.body))}</p>` : '';
    // the eyebrow: the feature's number, what it stands for (k) and the components behind it (names), else the production
    const no = kind === 'feature' ? slides.slice(0, i + 1).filter(x => kindOf(x) === 'feature').length : 0;
    const bits = [no ? String(no).padStart(2, '0') : '', s.k ? esc(_t(s.k)) : '', s.names ? s.names.map(esc).join(' + ') : ''].filter(Boolean);
    if (!s.k && !s.names) bits.push(esc(_t(prod.label)));
    const title = _t(s.title), eyebrow = `<div class="eyebrow">${bits.join(' · ')}</div>`, h2 = `<h2${title.length > 34 ? ' class="long"' : ''}>${esc(title)}</h2>`;
    if (kind === 'open') return { cls: 'open', html: `<div class="eyebrow">${esc(_t('소개합니다'))}</div><h1>${esc(s.name || '')}</h1>${PEN}<p class="lead">${esc(_t(s.title))}</p>${pills(s.tags, 900, 260)}` };
    if (kind === 'stat') return { cls: 'stat', html: `${eyebrow}<div class="big">${esc(s.value || '')}</div>${h2}${body}` };
    if (kind === 'uses') return { cls: 'uses', html: `${eyebrow}${h2}${body}<div class="grid">${s.points.map((p, k) => `<div class="card" ${d(500 + k * 700)}><div class="icon">${k + 1}</div>${titled(p)}</div>`).join('')}</div>` };
    if (kind === 'flow') return { cls: 'steps', html: `${eyebrow}${h2}${body}<div class="flow">${(s.points || []).map((p, k) => `<div class="step" ${d(500 + k * 650)}><div class="num">${String(k + 1).padStart(2, '0')}</div>${titled(p)}</div>`).join('')}</div>` };
    if (kind === 'cta') return { cls: 'cta', html: `<div class="callout">${eyebrow}${h2}${body}<span class="btn">${esc(_t('다음: 직접 해 보기'))} →</span></div>` };
    const points = s.points ? `<div class="grid">${s.points.map((p, k) => `<div class="card" ${d(600 + k * 600)}>${titled(p)}</div>`).join('')}</div>` : '';
    const text = `<div class="txt">${eyebrow}${h2}${body}${pills(s.tags, 600, 220)}${points}</div>`;
    const f = s.focus || [.5, .5];
    const vis = s.img ? `<figure class="shot" style="--fx:${pct(f[0])};--fy:${pct(f[1])}"><div class="crop">${img(s.img)}</div></figure>`
      : s.gallery ? `<div class="gallery${s.gallery.length > 4 ? ' many' : ''}">${s.gallery.map((x, k) => `<figure class="shot" ${d(400 + k * 240)}><div class="crop">${img(x)}</div></figure>`).join('')}</div>`
      : s.diagram && DIAGRAMS[s.diagram] ? DIAGRAMS[s.diagram]() : '';
    if (!vis) return { cls: 'plain', html: `<div class="callout">${eyebrow}${h2}${body}${points}</div>` };
    if (kind === 'overview') return { cls: 'overview', html: `${text}<div class="vis">${vis}</div>` };
    return { cls: 'two' + (s.img ? ' zoomed' : ''), html: `${text}<div class="vis">${vis}</div>` };
  }
  // the intro's shots (shared/iiix.js)
  function beatHtml(it, i) {
    const words = it.shot === 'logo' ? esc(it.text) : esc(_t(it.text)); // the logo is a name
    const sub = it.sub ? `<p class="lead sub">${esc(_t(it.sub))}</p>` : '';
    if (it.shot === 'cold') return `<div class="eyebrow">${esc(_t(prod.label))}</div><div class="line">${words}</div>${PEN}`;
    if (it.shot === 'card') { // one word (or phrase up to its full stop) at a time, also where words have no spaces between them
      const t = _t(it.text), ws = t.match(/[^\s。、]+[。、]?/g) || [t];
      return `<div class="line">${ws.map((w, k) => `<span class="w" style="--d:${slow(400 + k * 520)}ms">${esc(w)}</span>`).join(/\s/.test(t) ? ' ' : '')}</div>`;
    }
    if (it.shot === 'glimpse' && it.img) return `<figure class="shot ${i % 2 ? 'pan-b' : 'pan-a'}"><div class="crop">${img(it.img)}</div></figure><div class="line">${words}</div>`;
    if (it.shot === 'rush') return `<div class="line"><mark>${words}</mark></div>${pills(it.pills, 300, 200)}`;
    if (it.shot === 'logo') return `<div class="line">${words}</div>${PEN}${sub}`;
    if (it.shot === 'end') return `<div class="callout"><div class="line">${words}</div>${sub}</div>`;
    return `<div class="line">${words}</div>${sub}`;
  }
  // the pictures (the intro's glimpses, the slides' screens and walls) load while the stage wakes, so none pops in late
  const pics = {};
  const want = parts.flatMap(p => p === 'intro' ? prod.intro.beats : prod.presentation.slides).flatMap(x => [x.img].concat(x.gallery || [])).filter(Boolean);
  if (typeof root.Image === 'function') for (const name of want) if (!pics[name]) {
    const im = new root.Image();
    pics[name] = new Promise(r => { im.onload = im.onerror = r; });
    im.src = `/about/img/${encodeURIComponent(name)}.webp`;
  }
  const picsReady = it => { const ps = [it.img].concat(it.gallery || []).filter(n => pics[n]).map(n => pics[n]); return ps.length ? Promise.race([Promise.all(ps), new Promise(r => setTimeout(r, 1500))]) : null; };

  async function playPart(p) {
    part = p;
    const items = p === 'intro' ? prod.intro.beats : prod.presentation.slides, sched = M.pace(items, p, reduce);
    barFor(sched);
    mark(p);
    for (let i = 0; i < items.length && !skipping; i++) {
      const it = items[i], sc = sched[i], ready = picsReady(it);
      if (ready) await ready;
      progress(i, sc.len);
      let el;
      if (p === 'intro') {
        const logo = it.shot === 'logo';
        el = show(beatHtml(it, i), 'beat shot-' + (it.shot || 'cold') + (logo ? ' logo' : ''), sc);
        // the pen underlines the name once it has fully come in
        if (logo && !reduce) setTimeout(() => el.classList.add('lit'), Math.round(sc.out * .6) + sc.in);
      } else {
        const sl = slideHtml(it, i, items);
        el = show(sl.html, 'slide ' + sl.cls, sc);
      }
      el.style.setProperty('--len', sc.len + 'ms'); // the glimpse's pan, the build-up and the feature screen's zoom run over the item
      await wait(sc.len);
    }
    if (!skipping) segs.forEach(full);
    return sched;
  }

  async function play() {
    tell('ready');
    // wake: the surface comes up, the light gathers and the screen holds still for a moment before the first words
    setLight(1, FADE * 2);
    mark(parts[0]);
    veil.classList.add('up');
    await wait(reduce ? 0 : Math.round(FADE * 1.2));
    let last = { out: FADE * .55 };
    for (let k = 0; k < parts.length; k++) {
      if (skipping === 'all') break;
      const sched = await playPart(parts[k]);
      last = sched[sched.length - 1] || last;
      if (k < parts.length - 1 && skipping !== 'all') {
        // between the intro and the presentation: the last card settles, the light dims a little, the page begins
        part = 'between';
        if (skipping === 'part') { skipping = ''; tell('jump'); }
        [...scene.children].forEach(c => leave(c, last.out)); setLight(.5, FADE); mark(parts[k + 1]);
        await wait(last.out + (reduce ? 150 : FADE * .5));
        setLight(.85, FADE * 1.5);
      }
    }
    // the end: the last words fade away with the light, the surface covers the stage, then the host closes
    const quick = skipping === 'all', out = quick ? Math.min(600, last.out) : last.out;
    skipping = ''; // the closing waits run in full
    [...scene.children].forEach(c => leave(c, out)); setLight(0, quick ? 600 : FADE * 1.5);
    mark(null, prod.tutorial ? 'tutorial' : null);
    await wait(out + (quick ? 100 : 400));
    if (quick) veil.style.transitionDuration = '600ms';
    veil.classList.remove('up');
    await wait(reduce ? 0 : quick ? 600 : Math.round(FADE * 1.6)); // the veil's own transition (stage.css), in full
    tell(quick ? 'skip' : 'done');
  }
  play();
})(typeof self !== 'undefined' ? self : window);
