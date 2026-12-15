/*
 * IIIX stage — plays an intro, a presentation, or both in one run (shared/iiix.js PRODUCTIONS) in its own page, which the
 * app pages embed in a sandboxed frame (iiix/web/host.js). /iiix/stage?prod=<production>&p=intro|presentation|both&lang=<lang>
 *
 * Both paradigms are passively interactive: the pointer leaves ink and a press makes a ripple, but nothing the user does
 * changes the timeline. Skipping is the host's control: its skip button or Esc sends { iiix: 'skip' } (Esc in the stage
 * does the same); in a 'both' run a skip during the intro moves on to the presentation ('jump'), otherwise the stage
 * settles quickly and ends ('skip').
 * Messages to the host (window.parent): { iiix: 'ready' | 'jump' | 'done' | 'skip', prod, p }.
 *
 * Timing comes from IIIXModel.pace(): each item's length (its bar segment fills over exactly that time, from the same
 * clock), its fade-in and its fade-out. Reduced motion keeps the same reading time and only drops the movement.
 *
 * Pace and feel follow the idea of a device's first start-up: the stage wakes from black, light gathers before the first
 * words, each line has the screen to itself for a long beat, the name gets a slow sweep of light, and it all settles back
 * into black at the end. The picture is built from flowing straight and curved lines and moving geometric solids:
 * wireframe polyhedra in perspective.
 *
 * The intro is cut like the first public teaser of a large piece of software: letterboxed, a cold open from black,
 * fleeting glimpses of the real screens, a title card whose words come in one by one, a build-up where the camera speeds
 * forward through a field of solids and light streaks toward the vanishing point, a flash and the name, then an end card.
 * The presentation is staged like a keynote that reveals the features: a dark stage, an opening reveal of the name, one
 * big number, numbered feature reveals with the real screen in a frame that slowly zooms in, examples of use as cards,
 * and a closing call to use it. (Our own sequences, words and motifs; nothing is taken from any product or event.)
 */
(function (root) {
  'use strict';
  const M = root.IIIXModel, _t = root._t || (s => s);
  const qs = new URLSearchParams(location.search);
  const prodId = qs.get('prod'), para = ['presentation', 'both'].indexOf(qs.get('p')) >= 0 ? qs.get('p') : 'intro';
  const prod = M && M.PRODUCTIONS[prodId];
  const tell = what => { try { root.parent.postMessage({ iiix: what, prod: prodId, p: para }, '*'); } catch (e) { /* no host */ } };
  const reduce = root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches;
  // pace (shared/iiix.js pace()): base lengths are stretched by TEMPO; FADE is the long fade of the stage (waking, the
  // end); reduced motion keeps the timing and uses short opacity-only fades
  const TEMPO = reduce ? 1 : (M && M.TEMPO) || 1, FADE = reduce ? (M && M.REDUCED_FADE) || 450 : (M && M.FADE) || 1200;
  const slow = ms => Math.round(ms * TEMPO);
  document.documentElement.style.setProperty('--fade', FADE + 'ms');
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const scene = document.getElementById('scene'), bar = document.getElementById('bar'), veil = document.getElementById('veil'), lb = document.getElementById('lb'), cv = document.getElementById('fx'), g = cv.getContext('2d');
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
  root.addEventListener('keydown', e => { if (e.key === 'Escape') skipReq(); });
  root.addEventListener('message', e => { if (e.source === root.parent && e.data && e.data.iiix === 'skip') skipReq(); });

  // motifs crossfade like the words above them: the one leaving fades out over FADE while the next fades in
  const layers = []; // { name, start, lead, len, dying }
  /** a motif over len ms (its drawing starts after lead ms); a run of beats with the same motif shares one, so the
   *  caller gives the whole run's length and the drawing goes on developing under the next line */
  function setMotif(name, len, lead) {
    const now = performance.now(), live = layers.find(l => !l.dying);
    if (live && live.name === name) return; // the same motif carries on through the next beat
    if (live) live.dying = now;
    if (name) layers.push({ name, start: now, lead: lead || 0, len, dying: 0 });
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
  /* geometry: wireframe solids in perspective, and lines that flow across the stage */
  const PHI = (1 + Math.sqrt(5)) / 2;
  function mkSolid(vs) {
    const r = Math.max(...vs.map(v => Math.hypot(v[0], v[1], v[2]))), v = vs.map(q => q.map(c => c / r));
    const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    let min = Infinity; for (let i = 0; i < v.length; i++) for (let j = i + 1; j < v.length; j++) min = Math.min(min, d(v[i], v[j]));
    const e = []; for (let i = 0; i < v.length; i++) for (let j = i + 1; j < v.length; j++) if (d(v[i], v[j]) < min * 1.01) e.push([i, j]);
    return { v, e };
  }
  const pm = [1, -1];
  const SOLIDS = {
    cube: mkSolid(pm.flatMap(x => pm.flatMap(y => pm.map(z => [x, y, z])))),
    octa: mkSolid([[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]),
    tetra: mkSolid([[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]]),
    icosa: mkSolid(pm.flatMap(a => pm.flatMap(b => [[0, a, b * PHI], [a, b * PHI, 0], [b * PHI, 0, a]]))),
  };
  function rot(q, ax, ay, az) {
    let [x, y, z] = q, c = Math.cos(ax), s = Math.sin(ax);
    [y, z] = [y * c - z * s, y * s + z * c]; c = Math.cos(ay); s = Math.sin(ay);
    [x, z] = [x * c + z * s, -x * s + z * c]; c = Math.cos(az); s = Math.sin(az);
    return [x * c - y * s, x * s + y * c, z];
  }
  /** one solid: edges brighter when near, an accent glow when hi */
  function drawSolid(name, cx, cy, size, ax, ay, az, alpha, hi) {
    const S = SOLIDS[name]; if (!S || alpha <= 0 || size <= 0) return;
    const P = S.v.map(v => { const [x, y, z] = rot(v, ax, ay, az), k = 3 / (3 + z); return { x: cx + x * size * k, y: cy + y * size * k, z }; });
    g.lineCap = 'round';
    for (const [i, j] of S.e) {
      const a = P[i], b = P[j], near = .3 + .7 * (1 - (a.z + b.z + 2) / 4);
      if (hi) { g.strokeStyle = rgba(HI, .22 * alpha * near); g.lineWidth = 6; g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke(); }
      g.strokeStyle = hi ? rgba(HI, .95 * alpha * near) : `rgba(255,255,255,${.8 * alpha * near})`; g.lineWidth = 1.5;
      g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke();
    }
    g.fillStyle = `rgba(255,255,255,${.7 * alpha})`;
    for (const q of P) if (q.z < 0) { g.beginPath(); g.arc(q.x, q.y, 1.6, 0, Math.PI * 2); g.fill(); }
  }
  /** a ring in 3D (an orbit), tilted; returns the point at angle t */
  function ring3(cx, cy, r, ax, az, alpha, t) {
    const at = u => { const [x, y, z] = rot([Math.cos(u), 0, Math.sin(u)], ax, 0, az), k = 3 / (3 + z); return { x: cx + x * r * k, y: cy + y * r * k }; };
    g.strokeStyle = rgba(HI, .35 * alpha); g.lineWidth = 1.2; g.beginPath();
    for (let i = 0; i <= 72; i++) { const q = at(i / 72 * Math.PI * 2); i ? g.lineTo(q.x, q.y) : g.moveTo(q.x, q.y); } g.stroke();
    return at(t);
  }
  const line = (x1, y1, x2, y2, a, w, hi) => { g.strokeStyle = hi ? rgba(HI, a) : `rgba(255,255,255,${a})`; g.lineWidth = w; g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); };

  // the ambient field: a few solids drifting at the edges and straight and curved lines flowing across. They live on
  // through every beat and slide; each change of beat or slide turns the field one step (eased, see turnTo).
  const FIELD = [{ n: 'icosa', x: .16, y: .28, s: .085, sp: .7, ph: 0 }, { n: 'octa', x: .85, y: .24, s: .055, sp: 1.1, ph: 2 },
    { n: 'cube', x: .8, y: .8, s: .06, sp: .8, ph: 4 }, { n: 'tetra', x: .12, y: .8, s: .05, sp: 1.3, ph: 1 }];
  const FLOWS = Array.from({ length: 7 }, (_, i) => ({ curve: i % 2 === 1, a: -.32 + i * .1, off: (i - 3) * .1, sp: 1 / (16 + i * 3), ph: i * .37, w: i % 3 ? 1 : 1.6 }));
  let turnFrom = 0, turnTo = 0, turnAt = 0;
  function turnStep() { const now = performance.now(); turnFrom = turnNow(now); turnTo += 1; turnAt = now; }
  const turnNow = now => reduce ? turnTo : turnFrom + (turnTo - turnFrom) * ease((now - turnAt) / (FADE * 1.6 || 1));
  function flowPt(f, u, turn) {
    const x = -.1 * W + u * 1.2 * W;
    let y = H * (.5 + f.off) + (x - W / 2) * Math.tan(f.a + Math.sin(turn * .5 + f.ph) * .06);
    if (f.curve) y += Math.sin(u * Math.PI * 2 + f.ph + turn * .6) * H * .08 + Math.sin(u * 5.1 + f.ph) * H * .025;
    return { x, y };
  }
  function ambient(now) {
    if (light <= 0) return;
    const t = reduce ? 0 : now / 1000, turn = turnNow(now);
    g.lineCap = 'round';
    for (const f of FLOWS) {
      g.strokeStyle = `rgba(255,255,255,${.05 * light})`; g.lineWidth = f.w; g.beginPath();
      for (let i = 0; i <= 60; i++) { const q = flowPt(f, i / 60, turn); i ? g.lineTo(q.x, q.y) : g.moveTo(q.x, q.y); } g.stroke();
      if (reduce) continue;
      const head = (t * f.sp + f.ph) % 1; // a bright run travels along the line
      for (let i = 0; i < 24; i++) {
        const u0 = head - .22 + i * .22 / 24, u1 = u0 + .22 / 24; if (u1 < 0) continue;
        const a = flowPt(f, u0, turn), b = flowPt(f, u1, turn);
        g.strokeStyle = f.curve ? rgba(HI, .55 * light * (i / 24)) : `rgba(255,255,255,${.45 * light * (i / 24)})`; g.lineWidth = f.w + 1;
        g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke();
      }
    }
    const m = Math.min(W, H);
    for (const o of FIELD) {
      const x = (o.x + Math.sin(t / 17 + o.ph) * .02 + Math.sin(turn * 1.7 + o.ph) * .03) * W, y = (o.y + Math.cos(t / 21 + o.ph) * .02) * H;
      drawSolid(o.n, x, y, o.s * m, .4 + t * .05 * o.sp, t * .08 * o.sp + turn * Math.PI / 4, o.ph, .28 * light, false);
    }
  }

  // the teaser's camera: solids in depth that come toward the viewer at the current speed (drive). Slow drifting in the
  // cold open and the glimpses, a rush in the build-up (their paths stretch into streaks of light that run to the
  // vanishing point), a stop on the name. The presentation keeps the camera still (the field is gone at speed 0).
  const DEPTH = Array.from({ length: 18 }, (_, i) => ({ x: Math.random() * 2 - 1, y: (Math.random() * 2 - 1) * .7, z: .5 + i / 18 * 2.6,
    n: ['cube', 'octa', 'tetra', 'icosa'][i % 4], s: .5 + Math.random() * .7, ph: Math.random() * 6 }));
  let speed = 0, speedFrom = 0, speedTo = 0, speedAt = 0, speedLen = 1, lastNow = 0, flashAt = 0;
  function drive(to, ms) { if (reduce) return; const now = performance.now(); speedFrom = speed; speedTo = to; speedAt = now; speedLen = Math.max(1, ms); }
  const easeIn = x => x <= 0 ? 0 : x >= 1 ? 1 : x * x * x;
  const proj = (o, z) => { const f = Math.min(W, H) * .55; return { x: W / 2 + o.x / z * f, y: H / 2 + o.y / z * f }; };
  function depth(now) {
    const dt = Math.max(0, Math.min(100, now - lastNow)); lastNow = now;
    if (reduce) return;
    // a rise in speed builds slowly (ease in, the rush); a fall settles softly
    const k = (now - speedAt) / speedLen;
    speed = speedFrom + (speedTo - speedFrom) * (speedTo > speedFrom ? easeIn(k) : ease(k));
    const vis = Math.min(1, speed / .12) * light; if (vis <= .001) return;
    const m = Math.min(W, H);
    if (speed > .5) { // the vanishing point gathers light as the camera speeds up
      const r = m * .35 * Math.min(1, (speed - .5) / 1.1), gr = g.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, Math.max(1, r));
      gr.addColorStop(0, rgba(HI, .4 * vis)); gr.addColorStop(1, rgba(HI, 0)); g.fillStyle = gr; g.fillRect(0, 0, W, H);
    }
    g.lineCap = 'round';
    for (const o of DEPTH) {
      o.z -= speed * dt / 1000;
      if (o.z < .3) { o.z += 2.8; o.x = Math.random() * 2 - 1; o.y = (Math.random() * 2 - 1) * .7; }
      const near = Math.min(1, (3.2 - o.z) / 1.2) * Math.min(1, (o.z - .3) / .25), a = vis * .6 * Math.max(0, near);
      if (a <= 0) continue;
      const q = proj(o, o.z);
      if (speed > .35) { // the streak: where this solid was a moment ago, stretched by the speed
        const b = proj(o, o.z + Math.min(.9, speed * .35));
        g.strokeStyle = rgba(HI, a * Math.min(1, (speed - .35) / .6)); g.lineWidth = 1.4; g.beginPath(); g.moveTo(b.x, b.y); g.lineTo(q.x, q.y); g.stroke();
      }
      drawSolid(o.n, q.x, q.y, m * .035 * o.s / o.z, now / 2400 + o.ph, now / 3100 + o.ph, o.ph, a, o.n === 'icosa');
    }
  }
  function flash(now) {
    if (!flashAt || reduce) return;
    const a = .5 * (1 - ease((now - flashAt) / 1400)); if (a <= 0) { flashAt = 0; return; }
    g.fillStyle = `rgba(255,255,255,${a})`; g.fillRect(0, 0, W, H);
  }

  // the motifs: drawn with lines and solids, under the intro's cold open and build-up and under the keynote's slides
  const MOTIFS = {
    stroke(p, now) {
      const u = ease(p * 1.3), cx = W / 2, cy = H * .66, w = Math.min(W * .7, 900), h = Math.min(H * .22, 180);
      drawStroke(u, cx, cy, w, h, 3.5);
      const q = strokePt(Math.max(2, Math.floor(160 * u)) / 160, cx, cy, w, h); // where the line has got to
      drawSolid('tetra', q.x, q.y - 26, 16, now / 1300, now / 900, 0, ease(p / .2), true); // riding the tip of the line
    },
    flip(p, now) {
      const cx = W / 2, cy = H * .64, s = Math.min(W, H) * .11, e = ease(p);
      for (let i = 0; i < 5; i++) { // straight lines carry it outward on both sides
        const a = (i - 2) * .12, l = ease((p - .25 - i * .04) / .5) * W * .42;
        if (l > 0) { line(cx + s * 1.3, cy, cx + s * 1.3 + Math.cos(a) * l, cy + Math.sin(a) * l, .3, 1.2, i === 2); line(cx - s * 1.3, cy, cx - s * 1.3 - Math.cos(a) * l, cy + Math.sin(a) * l, .3, 1.2, i === 2); }
      }
      drawSolid('cube', cx, cy, s, .45, -.6 + e * Math.PI / 2 + now / 9000, 0, ease(p / .25), true); // a quarter turn
    },
    tree(p, now) {
      const top = H * .5, lv = [[.5], [.3, .7], [.18, .34, .5, .66, .82]], ys = [top, top + H * .13, top + H * .26];
      const pts = lv.map((row, i) => row.map(x => ({ x: W * x, y: ys[i] })));
      const edges = [[pts[0][0], pts[1][0]], [pts[0][0], pts[1][1]], [pts[1][0], pts[2][0]], [pts[1][0], pts[2][1]], [pts[1][0], pts[2][2]], [pts[1][1], pts[2][3]], [pts[1][1], pts[2][4]]];
      edges.forEach(([a, b], i) => { const e = ease((p - .1 - i * .07) / .3); if (e > 0) line(a.x, a.y, a.x + (b.x - a.x) * e, a.y + (b.y - a.y) * e, .5, 1.6, true); });
      pts.flat().forEach((q, i) => { const e = ease((p - i * .06) / .25); if (e > 0) drawSolid('octa', q.x, q.y, (i ? 9 : 15) * e, .5, now / (1600 + i * 120) + i, 0, e, !i); });
    },
    grid(p, now) {
      const cols = 7, rows = 3, s = Math.min(W / 11, 96), gx = W / 2 - (cols - 1) * s * 1.15 / 2, gy = H * .58;
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        const k = r * cols + c, e = ease((p - (k % 9) * .045 - r * .05) / .45); if (e <= 0) continue;
        const x = gx + c * s * 1.15 + Math.sin(k * 7.7) * W * .4 * (1 - e), y = gy + r * s * .85 + Math.cos(k * 3.3) * H * .4 * (1 - e);
        drawSolid('cube', x, y, s * .3, .5 + (1 - e) * k, .6 + (1 - e) * k * 1.3 + now / 12000, 0, .85 * e, k % 5 === 2); // they fly in and settle
      }
    },
    castle(p, now) {
      const hz = H * .86, vx = W / 2, rise = ease(p / .6);
      line(vx - W * .5 * rise, hz, vx + W * .5 * rise, hz, .45, 1.4, true); // the horizon, then a floor in perspective
      for (let i = -6; i <= 6; i++) { const e = ease((p - .1 - Math.abs(i) * .03) / .4); if (e > 0) line(vx, hz, vx + (vx + i * W * .16 - vx) * e, hz + (H * 1.05 - hz) * e, .12, 1, false); }
      const u = Math.min(W, H) * .028, towers = [[.16, 3], [.3, 4], [.42, 3], [.5, 5], [.58, 3], [.7, 4], [.84, 3]];
      towers.forEach(([x, n], ti) => {
        for (let k = 0; k < n; k++) {
          const e = ease((p - .15 - ti * .03 - k * .07) / .3); if (e <= 0) continue;
          drawSolid('cube', W * x, hz - u * (1.2 + k * 2.1) - (1 - e) * H * .12, u, .32, now / 14000 + x * 3, 0, e * .9, k === n - 1 && p > .5);
        }
      });
    },
    spark(p, now) {
      const cx = W / 2, cy = H * .6, r = Math.min(W, H) * .1 * ease(p / .3);
      const gr = g.createRadialGradient(cx, cy, 0, cx, cy, r * 2.4); gr.addColorStop(0, rgba(HI, .35)); gr.addColorStop(1, rgba(HI, 0));
      g.fillStyle = gr; g.beginPath(); g.arc(cx, cy, r * 2.4, 0, Math.PI * 2); g.fill();
      drawSolid('icosa', cx, cy, r, now / 5000, now / 3800, .3, 1, true);
      for (let i = 0; i < 3; i++) { // orbits as tilted rings, a point travelling on each
        const q = ring3(cx, cy, r * (1.7 + i * .45), .5 + i * .5, i * 1.1, ease((p - .15 - i * .1) / .3), now / (2600 + i * 700) + i * 2);
        g.fillStyle = 'rgba(255,255,255,.9)'; g.beginPath(); g.arc(q.x, q.y, 2.4, 0, Math.PI * 2); g.fill();
      }
    },
    logo(p, now) { // p starts once the name has come in (the layer's lead): the solid rises behind it, one stroke underlines it
      drawSolid('icosa', W / 2, H * .5, Math.min(W, H) * .24, now / 9000, now / 7000, .2, .22 * ease(p / .35), true);
      drawStroke(ease((p - .08) / .5), W / 2, H * .72, Math.min(W * .5, 640), Math.min(H * .08, 60), 2.5);
    },
    // the keynote: a dark stage with a lit edge in front, a large solid rising behind the name, orbits around a number
    floor(p) {
      const hz = H * .88, vx = W / 2, e = ease(p / .5);
      const gr = g.createRadialGradient(vx, H * .2, 0, vx, H * .2, Math.max(W, H) * .6); // the spot from above
      gr.addColorStop(0, rgba(HI, .1)); gr.addColorStop(1, rgba(HI, 0)); g.fillStyle = gr; g.fillRect(0, 0, W, H);
      line(vx - W * .46 * e, hz, vx + W * .46 * e, hz, .35, 1.2, true);
      for (let i = -5; i <= 5; i++) { const f = ease((p - .1 - Math.abs(i) * .03) / .4); if (f > 0) line(vx + i * W * .05, hz, vx + i * W * .05 + i * W * .07 * f, hz + H * .12 * f, .08, 1, false); }
    },
    reveal(p, now) {
      const m = Math.min(W, H), e = ease(p / .6);
      drawSolid('icosa', W / 2, H * (.56 - .08 * e), m * (.16 + .12 * e), now / 9000, now / 6500, .2, .3 * e, true);
      line(W / 2 - W * .3 * ease((p - .15) / .5), H * .76, W / 2 + W * .3 * ease((p - .15) / .5), H * .76, .4, 1.2, true);
    },
    orbit(p, now) {
      const cx = W / 2, cy = H * .36, r = Math.min(W, H) * .13 * ease(p / .3);
      drawSolid('octa', cx, cy, r * .55, now / 6000, now / 4200, .2, .35, true);
      for (let i = 0; i < 3; i++) {
        const q = ring3(cx, cy, r * (1.5 + i * .45), .9 + i * .4, i * 1.2, .6 * ease((p - .1 - i * .1) / .3), now / (3400 + i * 900) + i * 2);
        g.fillStyle = 'rgba(255,255,255,.85)'; g.beginPath(); g.arc(q.x, q.y, 2.2, 0, Math.PI * 2); g.fill();
      }
    },
  };

  function frame(now) {
    g.clearRect(0, 0, W, H);
    if (!reduce) light = lightFrom + (lightTo - lightFrom) * ease((now - lightAt) / lightLen);
    for (const o of glows) {
      const t = now / 1000 * o.sp, x = (o.x + Math.sin(t / 23) * .06) * W, y = (o.y + Math.cos(t / 29) * .05) * H, r = o.r * Math.max(W, H);
      const gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, rgba(mood[o.c], o.a * light)); gr.addColorStop(1, rgba(mood[o.c], 0));
      g.fillStyle = gr; g.fillRect(0, 0, W, H);
    }
    ambient(now);
    depth(now);
    for (const d of dust) { if (!reduce) d.y -= d.v / 110; if (d.y < -.02) d.y = 1.02; g.fillStyle = `rgba(255,255,255,${d.a})`; g.beginPath(); g.arc(d.x * W, d.y * H, d.r, 0, Math.PI * 2); g.fill(); }
    for (let i = 0; i < layers.length; i++) {
      const l = layers[i];
      if (l.dying && (reduce || now - l.dying >= FADE)) { layers.splice(i--, 1); continue; }
      const a = reduce ? 1 : ease((now - l.start) / FADE) * (l.dying ? 1 - ease((now - l.dying) / FADE) : 1);
      if (!MOTIFS[l.name] || a <= 0) continue;
      g.save(); g.globalAlpha = a; MOTIFS[l.name](reduce ? 1 : Math.max(0, Math.min(1, (now - l.start - l.lead) / l.len)), now); g.restore();
    }
    for (let i = ink.length - 1; i >= 0; i--) { const q = ink[i]; q.life -= .012; if (q.life <= 0) { ink.splice(i, 1); continue; } g.fillStyle = rgba(HI, q.life * .5); g.beginPath(); g.arc(q.x, q.y, 2 + q.life * 4, 0, Math.PI * 2); g.fill(); }
    for (let i = ripples.length - 1; i >= 0; i--) { const q = ripples[i]; q.life -= .009; if (q.life <= 0) { ripples.splice(i, 1); continue; } g.strokeStyle = rgba(HI, q.life * .8); g.lineWidth = 2; g.beginPath(); g.arc(q.x, q.y, (1 - q.life) * 160, 0, Math.PI * 2); g.stroke(); }
    flash(now);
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
  const NODE = (name, sub, hub, delay) => `<div class="n${hub ? ' hub' : ''}" style="animation-delay:${slow(delay)}ms"><b>${esc(name)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</div>`;
  const ARROW = delay => `<div class="ar" style="animation-delay:${slow(delay)}ms">↓</div>`;
  const DIAGRAMS = {
    solution: () => `<div class="dia"><div class="row">${NODE('skbd-web', _t('판서'), false, 100)}${NODE('skbd-session', _t('역할'), false, 300)}</div>${ARROW(500)}`
      + `<div class="row">${NODE('wspc-web', _t('워크스페이스'), true, 700)}</div>${ARROW(900)}<div class="row">${NODE('ccws-web', _t('성채'), false, 1100)}${NODE('odcs-web', _t('컴패니언'), false, 1300)}</div></div>`,
    session: () => `<div class="dia"><div class="row">${NODE(_t('진행자'), _t('루트 인스턴스'), true, 100)}</div>${ARROW(350)}`
      + `<div class="row">${NODE(_t('조장'), 'A', false, 600)}${NODE(_t('조장'), 'B', false, 750)}</div>${ARROW(1000)}`
      + `<div class="row">${NODE(_t('조원'), 'A1', false, 1200)}${NODE(_t('조원'), 'A2', false, 1300)}${NODE(_t('조원'), 'B1', false, 1400)}</div></div>`,
  };
  const pct = v => Math.round(Math.max(0, Math.min(1, v)) * 100) + '%';
  /** a slide's kind (shared/iiix.js): open, stat, overview, or from its content: feature (a picture or a diagram), uses,
   *  cta, plain */
  const kindOf = s => s.kind || (s.cta ? 'cta' : s.points && !s.img && !s.diagram ? 'uses' : s.img || s.diagram ? 'feature' : 'plain');
  function slideHtml(s, i, slides) {
    const kind = kindOf(s), title = `<h1>${esc(_t(s.title))}</h1>`, body = s.body ? `<p>${esc(_t(s.body))}</p>` : '';
    if (kind === 'open') return { cls: 'open solo', html: `<div><div class="k">${esc(_t('소개합니다'))}</div><div class="name">${esc(s.name || '')}</div>${title}</div>` };
    if (kind === 'stat') return { cls: 'stat solo', html: `<div><div class="num">${esc(s.value || '')}</div>${title}${body}</div>` };
    if (kind === 'uses') return { cls: 'uses solo', html: `<div>${title}<div class="cards">${(s.points || []).map((p, k) => `<div class="c" style="animation-delay:${slow(700 + k * 900)}ms"><i>${k + 1}</i>${esc(_t(p))}</div>`).join('')}</div></div>` };
    if (kind === 'cta') return { cls: 'cta solo', html: `<div>${title}${body}<div class="go">${esc(_t('다음: 직접 해 보기'))} →</div></div>` };
    // a feature reveal: its number among the features, the name of what it shows, then the real screen in a frame
    const no = slides.slice(0, i + 1).filter(x => kindOf(x) === 'feature').length;
    const kicker = kind === 'overview' ? '' : `<div class="k">${kind === 'feature' ? String(no).padStart(2, '0') + ' · ' : ''}${esc(_t(prod.label))}</div>`;
    const points = s.points ? `<ul>${s.points.map((p, k) => `<li style="animation-delay:${slow(500 + k * 700)}ms">${esc(_t(p))}</li>`).join('')}</ul>` : '';
    const f = s.focus || [.5, .5];
    const vis = s.img ? `<div class="frame" style="--fx:${pct(f[0])};--fy:${pct(f[1])}"><i class="tb"></i><img alt="" src="/about/img/${encodeURIComponent(s.img)}.webp"></div>`
      : s.diagram && DIAGRAMS[s.diagram] ? DIAGRAMS[s.diagram]() : '';
    if (!vis) return { cls: 'solo', html: `<div>${kicker}${title}${body}${points}</div>` };
    return { cls: 'feature' + (kind === 'overview' ? ' overview' : '') + (s.points ? ' split' : ''), html: `<div class="txt">${kicker}${title}${body}${points}</div><div class="vis">${vis}</div>` };
  }
  // the intro's shots (shared/iiix.js): their words, and the camera's speed under them
  function beatHtml(it, i) {
    const words = it.shot === 'logo' ? esc(it.text) : esc(_t(it.text)); // the logo is a name
    const sub = it.sub ? `<div class="sub">${esc(_t(it.sub))}</div>` : '';
    if (it.shot === 'card') { // one word (or phrase up to its full stop) at a time, also where words have no spaces between them
      const t = _t(it.text), ws = t.match(/[^\s。、]+[。、]?/g) || [t];
      return `<div class="line">${ws.map((w, k) => `<span class="w" style="--d:${slow(400 + k * 520)}ms">${esc(w)}</span>`).join(/\s/.test(t) ? ' ' : '')}</div>`;
    }
    if (it.shot === 'glimpse' && it.img) return `<div class="glimpse ${i % 2 ? 'pan-b' : 'pan-a'}"><img alt="" src="/about/img/${encodeURIComponent(it.img)}.webp"></div><div class="line">${words}</div>`;
    return `<div class="line">${words}</div>${sub}`;
  }
  const SPEED = { cold: .06, glimpse: .14, card: .22, rush: 1.7, logo: 0, end: .03 };
  // the pictures (the intro's glimpses, the slides' screens) load while the stage wakes, so none pops in late
  const pics = {};
  const want = parts.flatMap(p => p === 'intro' ? prod.intro.beats : prod.presentation.slides).filter(x => x.img);
  if (typeof root.Image === 'function') for (const x of want) if (!pics[x.img]) {
    const im = new root.Image();
    pics[x.img] = new Promise(r => { im.onload = im.onerror = r; });
    im.src = `/about/img/${encodeURIComponent(x.img)}.webp`;
  }
  const picReady = name => !pics[name] ? null : Promise.race([pics[name], new Promise(r => setTimeout(r, 1500))]);
  // the teaser is letterboxed; the bars draw in as it starts and open out before the keynote
  const cine = on => { if (lb) lb.classList[on ? 'add' : 'remove']('on'); };

  async function playPart(p) {
    part = p;
    const items = p === 'intro' ? prod.intro.beats : prod.presentation.slides, sched = M.pace(items, p, reduce);
    barFor(sched);
    cine(p === 'intro');
    for (let i = 0; i < items.length && !skipping; i++) {
      const it = items[i], sc = sched[i];
      if (it.img && pics[it.img]) await picReady(it.img);
      progress(i, sc.len);
      let el;
      if (p === 'intro') {
        const logo = it.shot === 'logo', motif = logo ? 'logo' : it.motif || null;
        // a run of beats with the same motif shares one drawing that keeps developing until near the run's end
        let run = sc.len; for (let k = i + 1; k < items.length && motif && (items[k].shot === 'logo' ? 'logo' : items[k].motif) === motif; k++) run += sched[k].len;
        setMotif(motif, run * .9 - (logo ? sc.in : 0), logo ? sc.in : 0);
        // the camera: the build-up speeds up over most of its beat, the name stops it as the flash comes
        if (it.shot === 'rush') drive(SPEED.rush, sc.len * .85); else drive(SPEED[it.shot] || 0, logo ? 900 : sc.in);
        el = show(beatHtml(it, i), 'beat shot-' + (it.shot || 'cold') + (logo ? ' logo' : ''), sc);
        if (logo && !reduce) {
          setTimeout(() => { flashAt = performance.now(); }, Math.round(sc.out * .6));
          // the name's sweep of light starts once it has fully come in, and fits in the time left before it leaves
          setTimeout(() => { el.style.setProperty('--shine', Math.round(Math.min(2800, (sc.len - sc.in) * .6)) + 'ms'); el.classList.add('lit'); }, Math.round(sc.out * .6) + sc.in);
        }
      } else {
        const sl = slideHtml(it, i, items), kind = kindOf(it);
        drive(0, sc.in);
        setMotif(kind === 'open' ? 'reveal' : kind === 'stat' ? 'orbit' : 'floor', sc.len * .9, 0);
        el = show(sl.html, 'slide ' + sl.cls, sc);
      }
      el.style.setProperty('--len', sc.len + 'ms'); // the glimpse's pan and the feature screen's zoom run over the item
      await wait(sc.len);
    }
    if (!skipping) segs.forEach(full);
    return sched;
  }

  async function play() {
    tell('ready');
    // wake: from black, the light gathers and the screen holds still for a moment before the first words
    setLight(parts[0] === 'presentation' ? .75 : 1, FADE * 2);
    if (parts[0] === 'intro') cine(true);
    veil.classList.add('up');
    await wait(reduce ? 0 : Math.round(FADE * 1.2));
    let last = { out: FADE * .55 };
    for (let k = 0; k < parts.length; k++) {
      if (skipping === 'all') break;
      const sched = await playPart(parts[k]);
      last = sched[sched.length - 1] || last;
      if (k < parts.length - 1 && skipping !== 'all') {
        // between the intro and the presentation: the name settles, the light dims a little, the slides begin
        part = 'between';
        if (skipping === 'part') { skipping = ''; tell('jump'); }
        [...scene.children].forEach(c => leave(c, last.out)); setMotif(null); drive(0, last.out); setLight(.5, FADE); cine(false);
        await wait(last.out + (reduce ? 150 : FADE * .5));
        setLight(.75, FADE * 1.5); // the keynote's stage is darker than the teaser
      }
    }
    // the end: the last words and the motif fade away, the light goes, the screen returns to black, then the host closes
    const quick = skipping === 'all', out = quick ? Math.min(600, last.out) : last.out;
    skipping = ''; // the closing waits run in full
    [...scene.children].forEach(c => leave(c, out)); setMotif(null); drive(0, out); cine(false); setLight(0, quick ? 600 : FADE * 1.5);
    await wait(out + (quick ? 100 : 400));
    if (quick) veil.style.transitionDuration = '600ms';
    veil.classList.remove('up');
    await wait(reduce ? 0 : quick ? 600 : Math.round(FADE * 1.6)); // the veil's own transition (stage.css), in full
    tell(quick ? 'skip' : 'done');
  }
  play();
})(typeof self !== 'undefined' ? self : window);
