/*
 * IIIX stage — plays one intro or presentation (shared/iiix.js PRODUCTIONS) in its own page, which the app pages embed
 * in a sandboxed frame (iiix/web/host.js). /iiix/stage?prod=<production>&p=intro|presentation&lang=<lang>
 *
 * Both paradigms are passively interactive: the pointer leaves ink and a press makes a ripple, but nothing the user does
 * changes the timeline. Leaving early is the host's control (its skip button, or Esc, which the stage passes on).
 * Messages to the host (window.parent): { iiix: 'ready' | 'done' | 'skip', prod, p }.
 *
 * Pace and feel follow the idea of a device's first start-up: the stage wakes from black, light gathers before the first
 * words, each line has the screen to itself for a long beat, the name gets a slow sweep of light, and it all settles back
 * into black at the end. (Our own sequence and motifs; nothing is taken from any product.)
 */
(function (root) {
  'use strict';
  const M = root.IIIXModel, _t = root._t || (s => s);
  const qs = new URLSearchParams(location.search);
  const prodId = qs.get('prod'), para = qs.get('p') === 'presentation' ? 'presentation' : 'intro';
  const prod = M && M.PRODUCTIONS[prodId];
  const tell = what => { try { root.parent.postMessage({ iiix: what, prod: prodId, p: para }, '*'); } catch (e) { /* no host */ } };
  const reduce = root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches;
  // pace (shared/iiix.js): base lengths are stretched by TEMPO, and beats and slides crossfade over FADE ms
  const TEMPO = reduce ? 1 : (M && M.TEMPO) || 1, FADE = reduce ? 0 : (M && M.FADE) || 1200;
  const slow = ms => Math.round(ms * TEMPO);
  document.documentElement.style.setProperty('--fade', FADE + 'ms');
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const scene = document.getElementById('scene'), bar = document.getElementById('bar'), veil = document.getElementById('veil'), cv = document.getElementById('fx'), g = cv.getContext('2d');
  if (!prod) { tell('done'); return; }

  const MOODS = { dawn: ['#141b33', '#3b2a55', '#f0a868'], ink: ['#0f1115', '#1f2a44', '#7b9bff'], dusk: ['#1a1430', '#40305e', '#c9a0ff'],
    sky: ['#0f2340', '#2c4f8c', '#8fd0ff'], night: ['#0b0f1c', '#26203f', '#ffcc66'], warm: ['#22161a', '#5a3340', '#ffb3a7'] };
  const mood = MOODS[prod.mood] || MOODS.dawn, HI = mood[2];
  const rs = document.documentElement.style;
  rs.setProperty('--bg0', mood[0]); rs.setProperty('--bg1', mood[1]); rs.setProperty('--hi', HI);
  document.title = 'IIIX · ' + _t(prod.label);

  /* ---------------- the effects layer: motif + passive ink ---------------- */
  let W = 0, H = 0, dpr = 1;
  function size() { dpr = Math.min(2, root.devicePixelRatio || 1); W = cv.clientWidth; H = cv.clientHeight; cv.width = W * dpr; cv.height = H * dpr; g.setTransform(dpr, 0, 0, dpr, 0, 0); }
  root.addEventListener('resize', size); size();
  const ink = [], ripples = [], dust = [];
  // ambient light: a few large soft glows in the mood's colours, drifting slowly; `light` rises from 0 as the stage wakes
  const glows = [{ x: .28, y: .34, r: .55, c: 2, a: .16, sp: 1 }, { x: .74, y: .62, r: .6, c: 1, a: .5, sp: .7 }, { x: .5, y: .9, r: .45, c: 2, a: .1, sp: 1.3 }];
  let light = reduce ? 1 : 0, lightFrom = 0, lightTo = 1, lightAt = 0, lightLen = 1;
  function setLight(to, ms) { lightFrom = light; lightTo = to; lightAt = performance.now(); lightLen = Math.max(1, ms); }
  for (let i = 0; i < 46; i++) dust.push({ x: Math.random(), y: Math.random(), r: .6 + Math.random() * 1.8, v: .004 + Math.random() * .012, a: .15 + Math.random() * .35 });
  // passive interaction: decoration only — the timeline below never reads it
  root.addEventListener('pointermove', e => { if (!reduce) ink.push({ x: e.clientX, y: e.clientY, life: 1 }); if (ink.length > 120) ink.shift(); });
  root.addEventListener('pointerdown', e => ripples.push({ x: e.clientX, y: e.clientY, life: 1 }));
  root.addEventListener('keydown', e => { if (e.key === 'Escape') tell('skip'); });

  // motifs crossfade like the words above them: the one leaving fades out over FADE while the next fades in
  const layers = []; // { name, start, len, dying }
  function setMotif(name, len) {
    const now = performance.now(), live = layers.find(l => !l.dying);
    if (live && live.name === name) return; // the same motif carries on through the next beat
    if (live) live.dying = now;
    if (name) layers.push({ name, start: now, len, dying: 0 });
  }
  const ease = x => x <= 0 ? 0 : x >= 1 ? 1 : x * x * x * (x * (x * 6 - 15) + 10); // smootherstep: soft at both ends
  const rgba = (hex, a) => { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16 & 255},${n >> 8 & 255},${n & 255},${a})`; };
  // a handwriting-like curve: a sum of slow waves across the width (the same each time)
  const strokePt = (u, cx, cy, w, h) => ({ x: cx - w / 2 + u * w, y: cy + Math.sin(u * 11.3) * h * .22 + Math.sin(u * 4.1 + 1) * h * .3 + Math.sin(u * 23) * h * .05 });
  function drawStroke(p, cx, cy, w, h, lw) {
    g.lineCap = 'round'; g.lineJoin = 'round';
    for (let pass = 0; pass < 2; pass++) {
      g.beginPath();
      const n = Math.max(2, Math.floor(160 * p));
      for (let i = 0; i <= n; i++) { const q = strokePt(i / 160, cx, cy, w, h); i ? g.lineTo(q.x, q.y) : g.moveTo(q.x, q.y); }
      g.strokeStyle = pass ? '#ffffff' : rgba(HI, .35); g.lineWidth = pass ? lw : lw * 4; g.stroke();
    }
  }
  function box(x, y, w, h, r, fill, line) {
    g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
    if (fill) { g.fillStyle = fill; g.fill(); } if (line) { g.strokeStyle = line; g.lineWidth = 1.5; g.stroke(); }
  }
  const MOTIFS = {
    stroke(p) { drawStroke(ease(p * 1.3), W / 2, H * .66, Math.min(W * .7, 900), Math.min(H * .22, 180), 3.5); },
    flip(p) {
      const s = Math.min(W * .26, 300), y = H * .62 - s * .32, gap = s * .35;
      const lx = W / 2 - s - gap / 2, rx = W / 2 + gap / 2;
      box(lx, y, s, s * .64, 14, 'rgba(255,255,255,.06)', 'rgba(255,255,255,.25)');
      g.save(); g.beginPath(); g.rect(lx, y, s, s * .64); g.clip(); drawStroke(Math.min(1, p * 2), lx + s / 2, y + s * .32, s * .8, s * .3, 2.4); g.restore();
      const f = ease((p - .35) / .45), sx = Math.abs(Math.cos((1 - f) * Math.PI / 2));
      if (f > 0) {
        g.save(); g.translate(rx + s / 2, y + s * .32); g.scale(sx || .001, 1); g.translate(-(rx + s / 2), -(y + s * .32));
        box(rx, y, s, s * .64, 14, rgba(HI, .12), rgba(HI, .7));
        g.beginPath(); g.rect(rx, y, s, s * .64); g.clip(); drawStroke(1, rx + s / 2, y + s * .32, s * .8, s * .3, 2.4); g.restore();
      }
      g.fillStyle = rgba(HI, .9 * ease((p - .2) / .3)); g.beginPath();
      const ax = W / 2, ay = y + s * .32; g.moveTo(ax - 10, ay - 9); g.lineTo(ax + 8, ay); g.lineTo(ax - 10, ay + 9); g.fill();
    },
    tree(p) {
      const top = H * .5, lv = [[.5], [.3, .7], [.18, .34, .5, .66, .82]], ys = [top, top + H * .13, top + H * .26];
      const link = [[0, 0], [0, 1], [1, 0], [1, 1], [1, 2], [2, 3], [2, 4]]; // [child level index, parent] pairs below
      const pts = lv.map((row, i) => row.map(x => ({ x: W * x, y: ys[i] })));
      const edges = [[pts[0][0], pts[1][0]], [pts[0][0], pts[1][1]], [pts[1][0], pts[2][0]], [pts[1][0], pts[2][1]], [pts[1][0], pts[2][2]], [pts[1][1], pts[2][3]], [pts[1][1], pts[2][4]]];
      void link;
      edges.forEach(([a, b], i) => {
        const e = ease((p - .1 - i * .07) / .3); if (e <= 0) return;
        g.strokeStyle = rgba(HI, .55); g.lineWidth = 2; g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(a.x + (b.x - a.x) * e, a.y + (b.y - a.y) * e); g.stroke();
      });
      pts.flat().forEach((q, i) => {
        const e = ease((p - i * .06) / .25); if (e <= 0) return;
        g.fillStyle = i ? 'rgba(255,255,255,.85)' : HI; g.beginPath(); g.arc(q.x, q.y, (i ? 7 : 11) * e, 0, Math.PI * 2); g.fill();
      });
    },
    grid(p) {
      const cols = 7, rows = 3, s = Math.min(W / 11, 96), gx = W / 2 - (cols * s * 1.15) / 2, gy = H * .55;
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        const k = r * cols + c, e = ease((p - (k % 9) * .045 - r * .05) / .45);
        if (e <= 0) continue;
        const ox = Math.sin(k * 7.7) * W * .4 * (1 - e), oy = Math.cos(k * 3.3) * H * .4 * (1 - e);
        const x = gx + c * s * 1.15 + ox, y = gy + r * s * .8 + oy;
        box(x, y, s, s * .62, 8, k % 5 === 2 ? rgba(HI, .25 * e) : `rgba(255,255,255,${.07 * e})`, `rgba(255,255,255,${.22 * e})`);
        g.fillStyle = `rgba(255,255,255,${.35 * e})`; g.fillRect(x + 8, y + 9, s * .5, 3); g.fillRect(x + 8, y + 17, s * .35, 3);
      }
    },
    castle(p, now) {
      const base = H * .92, u = Math.max(6, Math.round(Math.min(W, 1400) / 120)), rise = ease(p / .55);
      const towers = [[.12, 10, 3], [.24, 16, 4], [.38, 12, 3], [.5, 22, 5], [.62, 12, 3], [.76, 16, 4], [.88, 10, 3]];
      g.fillStyle = 'rgba(8,10,22,.9)';
      g.fillRect(0, base - u * 6 * rise, W, u * 6 * rise + 4);
      for (const [x, hh, ww] of towers) {
        const h = hh * u * rise, cx = W * x - ww * u / 2;
        g.fillStyle = 'rgba(14,16,34,.96)'; g.fillRect(cx, base - h, ww * u, h);
        for (let i = 0; i < ww; i += 2) g.fillRect(cx + i * u, base - h - u, u, u); // crenellations
        for (let k = 0; k < Math.floor(hh / 4); k++) { const on = (Math.sin(k * 5 + x * 40 + now / 900) + 1) / 2 > .45 && p > .35; g.fillStyle = on ? rgba(HI, .85) : 'rgba(255,255,255,.08)'; g.fillRect(cx + Math.floor(ww / 2) * u - u / 2, base - h + u * (2 + k * 4), u, u * 1.4); }
      }
      if (p > .45) { const ax = W * (.05 + (p - .45) * 1.6), ay = base - u * 6 - u * 2 - Math.abs(Math.sin(now / 160)) * u * .6; g.fillStyle = HI; g.fillRect(ax, ay, u * 1.2, u * 2); g.fillStyle = '#fff'; g.fillRect(ax + u * .2, ay + u * .3, u * .8, u * .6); }
    },
    spark(p, now) {
      const cx = W / 2, cy = H * .6, r = Math.min(W, H) * .09 * (1 + .06 * Math.sin(now / 600)) * ease(p / .3);
      const gr = g.createRadialGradient(cx, cy, 0, cx, cy, r * 3); gr.addColorStop(0, rgba(HI, .9)); gr.addColorStop(.3, rgba(HI, .35)); gr.addColorStop(1, rgba(HI, 0));
      g.fillStyle = gr; g.beginPath(); g.arc(cx, cy, r * 3, 0, Math.PI * 2); g.fill();
      for (let i = 0; i < 9; i++) { const a = now / (1400 + i * 90) + i * .7, d = r * (1.8 + (i % 3) * .5); g.fillStyle = `rgba(255,255,255,${.5 + .4 * Math.sin(now / 300 + i)})`; g.beginPath(); g.arc(cx + Math.cos(a) * d, cy + Math.sin(a) * d * .6, 2.2, 0, Math.PI * 2); g.fill(); }
    },
    logo(p) { drawStroke(ease(p / .7), W / 2, H * .72, Math.min(W * .5, 640), Math.min(H * .08, 60), 2.5); },
  };

  function frame(now) {
    g.clearRect(0, 0, W, H);
    if (!reduce) light = lightFrom + (lightTo - lightFrom) * ease((now - lightAt) / lightLen);
    for (const o of glows) {
      const t = now / 1000 * o.sp, x = (o.x + Math.sin(t / 23) * .06) * W, y = (o.y + Math.cos(t / 29) * .05) * H, r = o.r * Math.max(W, H);
      const gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, rgba(mood[o.c], o.a * light)); gr.addColorStop(1, rgba(mood[o.c], 0));
      g.fillStyle = gr; g.fillRect(0, 0, W, H);
    }
    for (const d of dust) { if (!reduce) d.y -= d.v / 110; if (d.y < -.02) d.y = 1.02; g.fillStyle = `rgba(255,255,255,${d.a})`; g.beginPath(); g.arc(d.x * W, d.y * H, d.r, 0, Math.PI * 2); g.fill(); }
    for (let i = 0; i < layers.length; i++) {
      const l = layers[i];
      if (l.dying && (reduce || now - l.dying >= FADE)) { layers.splice(i--, 1); continue; }
      const a = reduce ? 1 : ease((now - l.start) / FADE) * (l.dying ? 1 - ease((now - l.dying) / FADE) : 1);
      if (!MOTIFS[l.name] || a <= 0) continue;
      g.save(); g.globalAlpha = a; MOTIFS[l.name](reduce ? 1 : Math.min(1, (now - l.start) / l.len), now); g.restore();
    }
    for (let i = ink.length - 1; i >= 0; i--) { const q = ink[i]; q.life -= .012; if (q.life <= 0) { ink.splice(i, 1); continue; } g.fillStyle = rgba(HI, q.life * .5); g.beginPath(); g.arc(q.x, q.y, 2 + q.life * 4, 0, Math.PI * 2); g.fill(); }
    for (let i = ripples.length - 1; i >= 0; i--) { const q = ripples[i]; q.life -= .009; if (q.life <= 0) { ripples.splice(i, 1); continue; } g.strokeStyle = rgba(HI, q.life * .8); g.lineWidth = 2; g.beginPath(); g.arc(q.x, q.y, (1 - q.life) * 160, 0, Math.PI * 2); g.stroke(); }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  /* ---------------- the timeline ---------------- */
  const wait = ms => new Promise(r => setTimeout(r, reduce ? Math.min(ms, 2500) : ms));
  const items = para === 'intro' ? prod.intro.beats : prod.presentation.slides;
  bar.innerHTML = items.map(() => '<i><b></b></i>').join('');
  const segs = [...bar.children];
  function progress(i, ms) {
    segs.forEach((s, k) => { s.classList.toggle('done', k < i); const b = s.firstChild; b.style.transition = 'none'; b.style.width = k < i ? '100%' : '0'; });
    const b = segs[i] && segs[i].firstChild; if (!b) return;
    void b.offsetWidth; b.style.transition = `width ${ms}ms linear`; b.style.width = '100%';
  }
  // a beat or slide fades out while the next fades in over it (both sit in the same grid cell of #scene)
  function leave(el) {
    if (el.classList.contains('off')) return;
    el.classList.remove('on'); el.classList.add('off');
    setTimeout(() => el.remove(), FADE + 300);
  }
  function show(html, cls) {
    const el = document.createElement('div'); el.className = cls; el.innerHTML = html;
    [...scene.children].forEach(leave);
    scene.appendChild(el);
    requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('on')));
    return el;
  }
  const NODE = (name, sub, hub, delay) => `<div class="n${hub ? ' hub' : ''}" style="animation-delay:${slow(delay)}ms"><b>${esc(name)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</div>`;
  const ARROW = delay => `<div class="ar" style="animation-delay:${slow(delay)}ms">↓</div>`;
  const DIAGRAMS = {
    solution: () => `<div class="dia"><div class="row">${NODE('skbd-web', _t('판서'), false, 100)}${NODE('skbd-session', _t('역할'), false, 300)}</div>${ARROW(500)}`
      + `<div class="row">${NODE('wspc-web', _t('워크스페이스'), true, 700)}</div>${ARROW(900)}<div class="row">${NODE('ccws-web', _t('성채'), false, 1100)}${NODE('odcs-web', _t('컴패니언'), false, 1300)}</div></div>`,
    session: () => `<div class="dia"><div class="row">${NODE(_t('진행자'), _t('루트 인스턴스'), true, 100)}</div>${ARROW(350)}`
      + `<div class="row">${NODE(_t('조장'), 'A', false, 600)}${NODE(_t('조장'), 'B', false, 750)}</div>${ARROW(1000)}`
      + `<div class="row">${NODE(_t('조원'), 'A1', false, 1200)}${NODE(_t('조원'), 'A2', false, 1300)}${NODE(_t('조원'), 'B1', false, 1400)}</div></div>`,
  };
  function slideHtml(s, i) {
    const kicker = `<div class="k">${esc(_t(prod.label))} · ${i + 1}/${items.length}</div>`;
    const text = `${kicker}<h1>${esc(_t(s.title))}</h1>${s.body ? `<p>${esc(_t(s.body))}</p>` : ''}`
      + (s.points ? `<ul>${s.points.map((p, k) => `<li style="animation-delay:${slow(500 + k * 700)}ms">${esc(_t(p))}</li>`).join('')}</ul>` : '')
      + (s.cta ? `<div class="go">${esc(_t('다음: 직접 해 보기'))} →</div>` : '');
    const vis = s.img ? `<img alt="" src="/about/img/${encodeURIComponent(s.img)}.webp">` : s.diagram && DIAGRAMS[s.diagram] ? DIAGRAMS[s.diagram]() : '';
    return vis ? `<div>${text}</div><div class="vis">${vis}</div>` : `<div>${text}</div>`;
  }

  async function play() {
    tell('ready');
    // wake: from black, the light gathers and the screen holds still for a moment before the first words
    setLight(1, FADE * 2);
    veil.classList.add('up');
    await wait(reduce ? 0 : Math.round(FADE * 1.2));
    for (let i = 0; i < items.length; i++) {
      const it = items[i], ms = slow(it.ms || 4000);
      progress(i, ms);
      if (para === 'intro') {
        setMotif(it.motif, ms * .85);
        const line = it.motif === 'logo' ? esc(it.text) : esc(_t(it.text)); // the logo is a name
        show(`<div class="line">${line}</div>${it.sub ? `<div class="sub">${esc(_t(it.sub))}</div>` : ''}`, 'beat' + (it.motif === 'logo' ? ' logo' : ''));
      } else {
        setMotif(null);
        show(slideHtml(it, i), 'slide' + (it.cta ? ' cta solo' : '') + (!it.img && !it.diagram && !it.cta ? ' solo' : ''));
      }
      await wait(ms);
    }
    // a quiet ending: the last words and the motif fade away before the host closes the stage
    segs.forEach(s => s.classList.add('done'));
    [...scene.children].forEach(leave); setMotif(null); setLight(0, FADE * 1.5);
    await wait(FADE + 400);
    veil.classList.remove('up'); // back to black, then the host closes the stage
    await wait(reduce ? 0 : FADE);
    tell('done');
  }
  play();
})(typeof self !== 'undefined' ? self : window);
