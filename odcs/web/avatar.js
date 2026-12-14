/* odcs-web: the companion's avatars, drawn as SVG in the browser.
 *
 *   mascot  the sboard mascot: a blue parallelogram body, a little wider than tall, with two eyes. It bobs, blinks,
 *           squashes when poked and turns (rotates and swings round) when dragged in the window.
 *   human   an anime-style (subculture motif) character: the EXPRESSION SET portraits of the reference sprite sheet of
 *           the gender picked at setup (odcs/web/img), shown as drawn — each expression is one of the sheet's drawings,
 *           and a change of expression cross-fades to the other drawing. Nothing is drawn over the face or warped; the
 *           whole portrait breathes, leans and squashes. Hair colour (and the male shirt) are recoloured through masks
 *           (shared/odcs.js HUMAN_PARTS), accessories sit on top. sd: true marks the small use (now panel, dash menu).
 *
 * SBOdcsAvatar.create(el, { kind, human, gender, expression, sd, still }) -> { set(opts), express(expr, ms), turn(v),
 *   poke(), destroy() }  — turn(v): -1 (left) … 1 (right); express(expr, ms): show a face for ms, then back.
 * SBOdcsAvatar.regionAt(kind, gender, x, y) -> the spot of the avatar at a point of its drawing (viewBox units), or null;
 * SBOdcsAvatar.regionAtClient(wrapEl, clientX, clientY, kind, gender) -> the same for a press on the page.
 */
(function (root) {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';
  let uidN = 0;
  const reduce = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; } };
  const shade = (hex, f) => { // f < 0 darker, > 0 lighter
    const n = parseInt(String(hex || '#888888').slice(1), 16), c = [n >> 16, (n >> 8) & 255, n & 255].map(v => Math.round(f < 0 ? v * (1 + f) : v + (255 - v) * f));
    return '#' + c.map(v => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0')).join('');
  };
  const LINE = '#2b2230';
  const r2 = v => Math.round(v * 100) / 100;

  /* ---------------- the face parts (shared by the three drawings; lx, rx, y = the eye centres, s = scale) ---------------- */
  function eyes(u, ex, o) {
    const { lx, rx, y, s, col, kind, female, look } = o;
    const w = 11 * s, h = (kind === 'sharp' ? 9.5 : kind === 'gentle' ? 11 : 13) * s;
    const arc = (x, up) => `<path d="M${r2(x - w)} ${r2(y + (up ? 2 : -2) * s)} Q${x} ${r2(y + (up ? -9 : 7) * s)} ${r2(x + w)} ${r2(y + (up ? 2 : -2) * s)}" fill="none" stroke="${LINE}" stroke-width="${r2(2.6 * s)}" stroke-linecap="round"/>`;
    if (ex === 'joy') return `<g class="eo">${arc(lx, true)}${arc(rx, true)}</g>`;
    const one = (x, side) => {
      const wide = ex === 'surprise' ? 1.12 : 1, hh = h * wide, ww = w * wide;
      const dx = look * 3 * s + (ex === 'shy' ? 3.5 * s : ex === 'thinking' ? 2.5 * s : 0), dy = ex === 'thinking' ? -3 * s : ex === 'sad' ? 1.5 * s : 0;
      const outer = side < 0 ? x - ww : x + ww, inner = side < 0 ? x + ww : x - ww;
      const tilt = ex === 'sad' ? 3 * s : ex === 'pout' ? -3 * s : kind === 'sharp' ? -2 * s : 0; // the outer end of the upper lid
      const top = y - hh, white = `M${r2(inner)} ${y} C${r2(inner)} ${r2(top + 2 * s)} ${r2(outer)} ${r2(top + tilt)} ${r2(outer)} ${r2(y + tilt / 2)} C${r2(outer)} ${r2(y + hh * 0.9)} ${r2(inner)} ${r2(y + hh * 0.9)} ${r2(inner)} ${y} Z`;
      const cid = `${u}c${side < 0 ? 'l' : 'r'}`, pr = ex === 'surprise' ? 2.4 : 3.6, ix = r2(x + dx), iy = r2(y + dy);
      let out = `<clipPath id="${cid}"><path d="${white}"/></clipPath><path d="${white}" fill="#fff"/>`;
      out += `<g clip-path="url(#${cid})"><ellipse cx="${ix}" cy="${r2(iy + s)}" rx="${r2(8 * s * wide)}" ry="${r2(10.5 * s * wide)}" fill="url(#${u}iris)"/>` +
        `<ellipse cx="${ix}" cy="${r2(iy + 2 * s)}" rx="${r2(pr * s)}" ry="${r2((pr + 1.6) * s)}" fill="${shade(col, -0.65)}"/>` +
        `<circle cx="${r2(ix - 3 * s)}" cy="${r2(iy - 3.5 * s)}" r="${r2(2.6 * s)}" fill="#fff"/><circle cx="${r2(ix + 3 * s)}" cy="${r2(iy + 4.5 * s)}" r="${r2(1.3 * s)}" fill="#fff" opacity=".85"/>`;
      if (ex === 'sleepy') out += `<rect x="${r2(x - ww - 2)}" y="${r2(top - 2)}" width="${r2(ww * 2 + 4)}" height="${r2(hh + s)}" fill="url(#${u}skin)"/>`;
      out += '</g>';
      const lidY = ex === 'sleepy' ? y - s : top;
      out += `<path d="M${r2(inner - side * s)} ${r2(ex === 'sleepy' ? lidY : y - hh * 0.35)} C${r2(inner)} ${r2(lidY - s)} ${r2(outer)} ${r2(lidY + tilt - s)} ${r2(outer + side * 2 * s)} ${r2(y + tilt / 2 - s)}" fill="none" stroke="${LINE}" stroke-width="${r2((female ? 3.4 : 2.6) * s)}" stroke-linecap="round"/>`;
      if (female) out += `<path d="M${r2(outer)} ${r2(y + tilt / 2 - 2 * s)} l${r2(side * 4 * s)} ${r2(-3 * s)}" stroke="${LINE}" stroke-width="${r2(1.8 * s)}" stroke-linecap="round"/>`;
      return out;
    };
    return `<g class="eo">${one(lx, -1)}${one(rx, 1)}</g><g class="eb" style="display:none">${arc(lx, false)}${arc(rx, false)}</g>`;
  }
  function brows(ex, o) {
    const { lx, rx, y, s, col } = o, by = y - 19 * s;
    const t = { sad: [3, -3], pout: [-3, 3], surprise: [-4, -4], thinking: [-3, 1], shy: [1, -1] }[ex] || [0, 0]; // inner, outer lift
    const one = (x, side) => `<path d="M${r2(x - side * 9 * s)} ${r2(by - t[0] * s)} Q${x} ${r2(by - 3 * s - (t[0] + t[1]) / 2 * s)} ${r2(x + side * 9 * s)} ${r2(by - t[1] * s)}" fill="none" stroke="${shade(col, -0.35)}" stroke-width="${r2(2.2 * s)}" stroke-linecap="round"/>`;
    return one(lx, -1) + one(rx, 1);
  }
  function mouth(ex, x, y, s) {
    const st = `stroke="${LINE}" stroke-width="${r2(1.8 * s)}" stroke-linecap="round" fill="none"`, p = (...v) => v.map(r2).join(' ');
    switch (ex) {
      case 'joy': return `<path d="M${p(x - 8 * s, y - s)} Q${p(x, y + 11 * s, x + 8 * s, y - s)} Z" fill="#b8405a" stroke="${LINE}" stroke-width="${r2(1.4 * s)}"/><path d="M${p(x - 4 * s, y + 5 * s)} Q${p(x, y + 2 * s, x + 4 * s, y + 5 * s)}" fill="#f08aa0"/>`;
      case 'smile': return `<path d="M${p(x - 6 * s, y)} Q${p(x, y + 6 * s, x + 6 * s, y)}" ${st}/>`;
      case 'surprise': return `<ellipse cx="${x}" cy="${r2(y + 2 * s)}" rx="${r2(3.6 * s)}" ry="${r2(4.6 * s)}" fill="#b8405a" stroke="${LINE}" stroke-width="${r2(1.3 * s)}"/>`;
      case 'sad': return `<path d="M${p(x - 6 * s, y + 4 * s)} Q${p(x, y - 2 * s, x + 6 * s, y + 4 * s)}" ${st}/>`;
      case 'shy': return `<path d="M${p(x - 6 * s, y + s)} q${p(3 * s, -3 * s, 6 * s, 0)} q${p(3 * s, 3 * s, 6 * s, 0)}" ${st}/>`;
      case 'pout': return `<path d="M${p(x - 2 * s, y - 2 * s)} q${p(4 * s, 2 * s, 0, 3 * s)} q${p(4 * s, s, 0, 3 * s)}" ${st}/>`;
      case 'sleepy': return `<ellipse cx="${x}" cy="${r2(y + 2 * s)}" rx="${r2(2.6 * s)}" ry="${r2(2 * s)}" fill="#b8405a"/>`;
      case 'thinking': return `<path d="M${p(x - 5 * s, y + 2 * s)} L${p(x + 5 * s, y)}" ${st}/>`;
      default: return `<path d="M${p(x - 4 * s, y + s)} Q${p(x, y + 2.5 * s, x + 4 * s, y + s)}" ${st}/>`;
    }
  }
  function cheeks(ex, lx, rx, y, s) {
    const strong = ex === 'shy' || ex === 'pout', op = strong ? 0.75 : ex === 'joy' || ex === 'smile' ? 0.4 : 0.18;
    let out = '';
    for (const cx of [lx - 4 * s, rx + 4 * s]) {
      out += `<ellipse cx="${r2(cx)}" cy="${y}" rx="${r2(7 * s)}" ry="${r2(3.6 * s)}" fill="#ff8fa3" opacity="${op}"/>`;
      if (strong) for (const d of [-3, 0, 3]) out += `<path d="M${r2(cx + d * s - s)} ${r2(y + 1.6 * s)} l${r2(2 * s)} ${r2(-3.2 * s)}" stroke="#e0607a" stroke-width="${r2(0.9 * s)}" opacity=".8"/>`;
    }
    return out;
  }
  function extras(ex, x, y, s) {
    if (ex === 'sleepy') return `<text x="${x}" y="${y}" font-size="${r2(12 * s)}" font-weight="700" fill="#7b8cff" font-family="sans-serif">z</text><text x="${r2(x + 8 * s)}" y="${r2(y - 9 * s)}" font-size="${r2(9 * s)}" font-weight="700" fill="#7b8cff" font-family="sans-serif">z</text>`;
    if (ex === 'surprise') return `<path d="M${x} ${y} l${r2(3 * s)} ${r2(-7 * s)} M${r2(x + 6 * s)} ${r2(y + 2 * s)} l${r2(6 * s)} ${r2(-5 * s)}" stroke="#ffb020" stroke-width="${r2(2 * s)}" stroke-linecap="round"/>`;
    if (ex === 'pout') return `<path d="M${x} ${r2(y + 4 * s)} l${r2(5 * s)} ${r2(5 * s)} M${r2(x + 5 * s)} ${r2(y + 4 * s)} l${r2(-5 * s)} ${r2(5 * s)}" stroke="#e0533f" stroke-width="${r2(2 * s)}" stroke-linecap="round"/>`;
    return '';
  }
  const tear = (x, y, s) => `<path d="M${x} ${y} q${r2(-2.4 * s)} ${r2(5 * s)} 0 ${r2(6.4 * s)} q${r2(2.4 * s)} ${r2(-1.4 * s)} 0 ${r2(-6.4 * s)}" fill="#8fd0ff" opacity=".9"/>`;

  /* ---------------- the humanoid: the expression set of the reference sprite sheets, shown as drawn ----------------
   * odcs/web/img/<gender>-sd.webp are the EXPRESSION SET cells of the two reference sprite sheets (background removed):
   * five 120 x 120 portraits stacked top to bottom. The avatar shows the cell drawn for the current expression as it is —
   * nothing is drawn over the face and nothing is warped. Nine expressions share the five drawings (ART[g].face); a few get
   * a small mark beside the head (zz, !, an anger mark, …, a drop) so they read apart. A change of face cross-fades
   * between the two drawings. Hair (and the male shirt) are recoloured through masks (<gender>-sd-m-*.webp): the cell
   * is drawn again through a gradient-map filter inside the mask, so the drawn shading stays. Coordinates are the cell's
   * own pixels. Female cells: 0 neutral / pleasant smile, 1 excited / happy wink, 2 determined / serious, 3 flustered /
   * surprised, 4 confident / smug. Male: 0 neutral / calm, 1 cheerful / smug smile, 2 determined / serious,
   * 3 surprised / shocked, 4 relaxed / laughing. */
  const IMG = '/odcs/web/img/';
  const ART = {
    female: { tone: { hair: [0.485, 0.751, 0.948, 0.3, 0.55] },
      face: { neutral: 0, smile: 0, joy: 1, surprise: 3, sad: 2, shy: 3, pout: 2, sleepy: 0, thinking: 4 },
      eyes: [[59, 61], [81, 64]], ribbon: [52, 14, 0.42], pin: [86, 30, 0.42], mark: [100, 22] },
    male: { tone: { hair: [0.137, 0.266, 0.529, 0.3, 0.55], wear: [0.162, 0.316, 0.394, 0.12, 0.3] },
      face: { neutral: 0, smile: 1, joy: 4, surprise: 3, sad: 0, shy: 1, pout: 2, sleepy: 0, thinking: 2 },
      eyes: [[43, 62], [69, 60]], ribbon: [74, 14, 0.4], pin: [36, 34, 0.4], mark: [100, 24] },
  };
  const CELL = 120, CELLS = 5;
  const PART_OF = { hair: 'hairColor', eye: 'eyeColor', wear: 'outfitColor' };
  const artOf = gender => ART[gender === 'male' ? 'male' : 'female'];
  /** the cell shown for an expression */
  const faceOf = (gender, ex) => { const f = artOf(gender).face[ex]; return f >= 0 ? f : 0; };
  /** the humanoid parts that change the drawing for this gender (hair / eye / outfit colour, accessory) */
  const partsOf = gender => Object.keys(PART_OF).filter(k => artOf(gender).tone[k]).map(k => PART_OF[k]).concat('accessory');
  /** the colours that replace the drawn ones: { hair: '#rrggbb', … } ('original' and bad values = as drawn) */
  const tintsOf = (h, tone) => {
    const out = {};
    for (const k of Object.keys(PART_OF)) { const c = h && h[PART_OF[k]]; if (tone[k] && typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c)) out[k] = c.toLowerCase(); }
    return out;
  };
  /** a gradient map: brightness (0…1, 17 steps) -> the colour, anchored so the art's own darks, mid tones and lights
   *  (tone = [5th, 50th, 95th percentile, light, top]) land on dark, the colour itself and light */
  function tintFilter(id, hex, tone) {
    const n = parseInt(hex.slice(1), 16), t = [n >> 16, (n >> 8) & 255, n & 255].map(v => v / 255);
    const mix = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k), sh = f => t.map(v => f < 0 ? v * (1 + f) : v + (1 - v) * f);
    const [p5, p50, p95, lf, tf] = tone, dark = sh(-0.55), light = sh(lf), top = sh(tf), rows = [[], [], []];
    for (let i = 0; i <= 16; i++) {
      const l = i / 16;
      const c = l < p5 ? mix(dark.map(v => v * 0.55), dark, l / Math.max(p5, 1e-3)) : l < p50 ? mix(dark, t, (l - p5) / Math.max(p50 - p5, 1e-3))
        : l < p95 ? mix(t, light, (l - p50) / Math.max(p95 - p50, 1e-3)) : mix(light, top, (l - p95) / Math.max(1 - p95, 1e-3));
      c.forEach((v, j) => rows[j].push(Math.round(Math.max(0, Math.min(1, v)) * 1000) / 1000));
    }
    const lum = '.2126 .7152 .0722 0 0 ';
    return `<filter id="${id}" x="0" y="0" width="1" height="1" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="${lum + lum + lum}0 0 0 1 0"/>` +
      `<feComponentTransfer>${['R', 'G', 'B'].map((ch, j) => `<feFunc${ch} type="table" tableValues="${rows[j].join(' ')}"/>`).join('')}</feComponentTransfer></filter>`;
  }
  const img = (src, x, y, w, h, extra) => `<image href="${IMG}${src}.webp" x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="none"${extra || ''}/>`;
  /** one portrait of the sheet (cell i), with its recoloured copies on top */
  function cellSVG(u, g, i, tints) {
    const sheet = extra => img(`${g}-sd`, 0, 0, CELL, CELL * CELLS, extra);
    return `<svg class="cell" data-i="${i}" x="0" y="0" width="${CELL}" height="${CELL}" viewBox="0 ${i * CELL} ${CELL} ${CELL}">${sheet()}` +
      Object.keys(tints).map(k => `<g mask="url(#${u}m${k})">${sheet(` filter="url(#${u}t${k})"`)}</g>`).join('') + '</svg>';
  }
  /** an accessory, on the portrait (it does not change with the face) */
  function artAccessory(A, kind) {
    const [L, R] = A.eyes;
    if (kind === 'glasses') {
      const box = e => `<rect x="${r2(e[0] - 8)}" y="${r2(e[1] - 6)}" width="16" height="12" rx="4"/>`;
      return `<g fill="rgba(200,220,255,.16)" stroke="#3a3a48" stroke-width="1.3">${box(L)}${box(R)}</g><path d="M${L[0] + 8} ${r2((L[1] + R[1]) / 2 - 1)} L${R[0] - 8} ${r2((L[1] + R[1]) / 2 - 1)}" stroke="#3a3a48" stroke-width="1.3"/>`;
    }
    const at = (p, cx, cy, body) => `<g transform="translate(${r2(p[0] - cx * p[2])} ${r2(p[1] - cy * p[2])}) scale(${p[2]})">${body}</g>`;
    if (kind === 'ribbon') return at(A.ribbon, 136, 54, '<path d="M136 54 l22 -14 l-2 26 Z M136 54 l-20 -12 l2 26 Z" fill="#ff5d8f"/><circle cx="136" cy="54" r="5" fill="#e0406f"/>');
    if (kind === 'hairpin') return at(A.pin, 70, 62, '<g transform="rotate(-24 70 62)"><rect x="60" y="58" width="22" height="4" rx="2" fill="#ffd23f"/><rect x="62" y="66" width="22" height="4" rx="2" fill="#ffb020"/></g>');
    return '';
  }
  /** the mark beside the head for an expression the five drawings do not show on their own (not on the face) */
  function artMark(A, ex) {
    const [x, y] = A.mark, s = 0.8;
    if (ex === 'sad') return `<path d="M${x} ${y} q-3 6 0 8 q3 -2 0 -8" fill="#8fd0ff" stroke="#5aa6dc" stroke-width=".6"/>`;
    if (ex === 'thinking') return [0, 5, 10].map(d => `<circle cx="${x - 6 + d}" cy="${y + 4}" r="1.6" fill="#7b8cff"/>`).join('');
    return extras(ex, x - 6, y + 6, s);
  }
  /** the humanoid: viewBox 0 0 120 132 — the sheet's portrait for the face shown, with room above it for the marks.
   *  sd: true is the small one (no difference in the drawing, only the class); look and frame are kept for callers. */
  function portraitSVG(u, h, gender, ex, sd) {
    const g = gender === 'male' ? 'male' : 'female', A = ART[g], tints = tintsOf(h, A.tone);
    let defs = '';
    for (const k of Object.keys(tints)) defs += tintFilter(`${u}t${k}`, tints[k], A.tone[k]) + `<mask id="${u}m${k}" maskUnits="userSpaceOnUse" x="0" y="0" width="${CELL}" height="${CELL * CELLS}">${img(`${g}-sd-m-${k}`, 0, 0, CELL, CELL * CELLS)}</mask>`;
    return `<svg xmlns="${NS}" viewBox="0 0 120 132" class="odcs-av human art ${sd ? 'sd' : 'portrait'}">${defs ? `<defs>${defs}</defs>` : ''}<g class="rb"><g transform="translate(0 12)">` +
      `<g class="pf">${cellSVG(u, g, faceOf(g, ex), tints)}</g><g class="ac">${artAccessory(A, h && h.accessory)}</g></g>` +
      `<g class="fc">${artMark(A, ex)}</g></g></svg>`;
  }
  const humanSVG = (u, h, gender, ex) => portraitSVG(u, h, gender, ex, false);
  const sdSVG = (u, h, gender, ex) => portraitSVG(u, h, gender, ex, true);
  /** the mascot: viewBox 0 0 160 132 — a blue parallelogram, a little wider than tall, with two eyes */
  function mascotSVG(u, ex, look) {
    const eo = { lx: 66, rx: 98, y: 60, s: 0.95, col: '#24305a', kind: 'round', female: false, look };
    const face = ex === 'joy' || ex === 'smile' || ex === 'shy' || ex === 'pout' ? cheeks(ex, 64, 100, 78, 0.8) : '';
    const mth = ex === 'joy' || ex === 'surprise' || ex === 'sad' || ex === 'pout' || ex === 'sleepy' ? mouth(ex, 82, 82, 0.8) : '';
    return `<svg xmlns="${NS}" viewBox="0 0 160 132" class="odcs-av mascot"><defs>` +
      `<linearGradient id="${u}body" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#6aa8ff"/><stop offset="1" stop-color="#2f6be0"/></linearGradient>` +
      `<linearGradient id="${u}iris" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#151b33"/><stop offset="1" stop-color="#3b4b8a"/></linearGradient>` +
      `<linearGradient id="${u}skin" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5b9bff"/><stop offset="1" stop-color="#4a88f0"/></linearGradient></defs>` +
      '<ellipse class="sh" cx="80" cy="122" rx="52" ry="6" fill="rgba(0,0,0,.16)"/>' +
      `<g class="rb"><polygon points="46,22 148,22 120,102 18,102" fill="url(#${u}body)" stroke="#2f6be0" stroke-width="8" stroke-linejoin="round"/>` +
      '<polygon points="50,28 140,28 136,38 46,38" fill="#fff" opacity=".18"/>' +
      `<g class="hd"><g class="fc">${face}${eyes(u, ex, eo)}${mth}${ex === 'sad' ? tear(58, 70, 0.8) : ''}</g>${extras(ex, 130, 30, 0.9)}</g></g></svg>`;
  }

  /* ---------------- the live avatar ---------------- */
  /** the head tilt per expression (degrees): the mascot tilts its face, the humanoid leans its whole portrait a little */
  const POSES = { neutral: { head: 0 }, smile: { head: 3 }, joy: { head: -4 }, surprise: { head: -6 }, sad: { head: 7 }, shy: { head: 9 }, pout: { head: -5 }, sleepy: { head: 10 }, thinking: { head: 6 } };
  const FADE_MS = 220; // the cross-fade between two drawn faces
  function create(el, opts) {
    const u = 'od' + (++uidN) + 'x';
    const o = Object.assign({ kind: 'mascot', human: null, gender: 'female', expression: 'smile', sd: false, still: false }, opts || {});
    let base = o.expression, shown = base, tmr = null, raf = 0, turnV = 0, turnT = 0, drawnLook = 0, pokeAt = -1e9, blinkAt = 0, last = 0, key = '';
    const cur = { head: (POSES[shown] || POSES.smile).head };
    const wrap = document.createElement('div'); wrap.className = 'odcs-av-wrap';
    el.append(wrap);
    const q = s => wrap.querySelector(s);
    const calm = () => o.still || reduce();
    /** the humanoid's face: show the sheet's drawing for the expression; a new drawing fades in over the old one */
    function face() {
      const pf = q('.pf'), fc = q('.fc'), g = o.gender === 'male' ? 'male' : 'female', A = ART[g], i = faceOf(g, shown);
      if (fc) fc.innerHTML = artMark(A, shown);
      if (!pf) return;
      const cells = pf.querySelectorAll('svg.cell'), top = cells[cells.length - 1];
      if (top && +top.dataset.i === i) return;
      if (top && top.getAnimations) top.getAnimations().forEach(a => a.finish()); // a fade still running ends at once
      for (let n = 0; n < cells.length - 1; n++) cells[n].remove();
      pf.insertAdjacentHTML('beforeend', cellSVG(u, g, i, tintsOf(o.human || {}, A.tone)));
      const fresh = pf.lastElementChild, drop = () => { if (top && top.parentNode) top.remove(); };
      if (!top || calm() || typeof fresh.animate !== 'function') return drop();
      const an = fresh.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FADE_MS, easing: 'ease-out' });
      an.onfinish = an.oncancel = drop;
    }
    function draw() {
      drawnLook = Math.round(turnV * 10) / 10;
      if (o.kind === 'human') { // the portrait: built once, then only the drawing for the face changes (no rebuild)
        const k = JSON.stringify([o.gender, !!o.sd, o.human]);
        if (k === key && q('.pf')) face();
        else wrap.innerHTML = portraitSVG(u, o.human || {}, o.gender, shown, o.sd);
        key = k;
      } else { wrap.innerHTML = mascotSVG(u, shown, drawnLook); key = ''; }
      wrap.dataset.expr = shown;
      pose(performance.now());
    }
    function pose(ts) {
      const t = ts / 1000;
      const poke = Math.max(0, 1 - (ts - pokeAt) / 450), squash = Math.sin(poke * Math.PI) * 0.12;
      const rb = q('.rb');
      if (!rb) return;
      if (o.kind === 'mascot') {
        const bob = Math.sin(t * 2.2) * 3, yaw = Math.cos(turnV * 1.2), tilt = turnV * 14 + Math.sin(t * 1.1) * 2;
        rb.setAttribute('transform', `translate(80 ${r2(104 + bob)}) rotate(${r2(tilt)}) scale(${r2(yaw * (1 + squash))} ${r2(1 - squash)}) translate(-80 -104)`);
        const fc = q('.fc'); if (fc) fc.setAttribute('transform', `translate(${r2(turnV * 10)} 0)`);
        return;
      }
      // the humanoid: the whole portrait breathes, leans the way it turns and squashes when poked (the face is not moved apart)
      const tilt = turnV * 4 + Math.sin(t * 1.1) * 0.8 + cur.head * 0.25, bob = Math.sin(t * Math.PI / 2) * 1;
      rb.setAttribute('transform', `translate(${r2(60 + turnV * 4)} ${r2(132 + bob)}) rotate(${r2(tilt)}) scale(${r2(1 + squash * 0.5)} ${r2(1 - squash * 0.8)}) translate(-60 -132)`);
    }
    function frame(ts) {
      raf = 0;
      if (!wrap.isConnected) return;
      const dt = Math.min(0.1, (ts - (last || ts)) / 1000); last = ts;
      turnV += (turnT - turnV) * Math.min(1, dt * 8);
      cur.head += ((POSES[shown] || POSES.neutral).head - cur.head) * Math.min(1, dt * 6);
      if (o.kind !== 'human' && Math.abs(Math.round(turnV * 10) / 10 - drawnLook) >= 0.1) draw(); else pose(ts);
      const eb = q('.eb'), eo = q('.eo'); // the mascot blinks every few seconds (the humanoid's drawings are shown as they are)
      if (eb && eo) { const on = ts < blinkAt + 130; eb.style.display = on ? '' : 'none'; eo.style.display = on ? 'none' : ''; if (ts > blinkAt + 2600 + Math.random() * 3000) blinkAt = ts; }
      schedule();
    }
    function schedule() { if (!raf && !calm() && !document.hidden && wrap.isConnected) raf = requestAnimationFrame(frame); }
    const onVis = () => schedule();
    document.addEventListener('visibilitychange', onVis);
    draw(); schedule();
    return {
      el: wrap,
      set(n) { Object.assign(o, n || {}); if (n && n.expression) { base = n.expression; if (!tmr) shown = base; } draw(); schedule(); },
      express(ex, ms) { shown = ex; clearTimeout(tmr); tmr = null; if (ms) tmr = setTimeout(() => { tmr = null; shown = base; draw(); }, ms); else base = ex; draw(); schedule(); },
      turn(v) { turnT = Math.max(-1, Math.min(1, v)); if (calm()) { turnV = turnT; draw(); } schedule(); },
      poke() { pokeAt = performance.now(); schedule(); },
      destroy() { cancelAnimationFrame(raf); clearTimeout(tmr); document.removeEventListener('visibilitychange', onVis); wrap.remove(); },
    };
  }
  root.SBOdcsAvatar = { create, humanSVG, sdSVG, portraitSVG, mascotSVG, faceOf, partsOf, POSES, ART, FADE_MS };

  /* ---------------- the touch spots (건드리기): where on the drawing a press lands ----------------
   * Shapes are tried in order and the first that holds the point wins. A shape is any of: e [cx, cy, rx, ry] (an
   * ellipse), box [x0, y0, x1, y1], poly (the point is inside), near [[x, y]…] with d (within d of one of them); all the
   * tests a shape has must hold. The mascot's shapes are in its viewBox (0 0 160 132); the humanoid's are in the
   * sheet's 120 x 120 cell (the cell sits at y 12 of the viewBox), laid on the drawings of odcs/web/img/<gender>-sd.webp
   * (every cell of a sheet frames the head the same way). A point on none of them is off the avatar (null). The spot
   * ids are shared/odcs.js TOUCH_REGIONS. */
  const MASCOT_BODY = [[46, 22], [148, 22], [120, 102], [18, 102]];
  const SPOTS = {
    mascot: [
      { r: 'face', e: [66, 60, 13, 13] }, { r: 'face', e: [98, 60, 13, 13] },
      { r: 'cheek', e: [60, 79, 10, 7] }, { r: 'cheek', e: [104, 79, 10, 7] },
      { r: 'corner', poly: MASCOT_BODY, near: [[148, 22], [18, 102]], d: 30 },
      { r: 'head', poly: MASCOT_BODY, box: [0, 0, 160, 40] },
      { r: 'body', poly: MASCOT_BODY },
    ],
    female: [
      { r: 'cheek', e: [57, 78, 7, 6] }, { r: 'cheek', e: [86, 80, 6, 6] },
      { r: 'face', e: [71, 66, 20, 27] },
      { r: 'head', e: [68, 22, 28, 15] },
      { r: 'torso', box: [46, 104, 84, 120] },
      { r: 'shoulder', box: [0, 96, 46, 120] }, { r: 'shoulder', box: [84, 96, 120, 120] }, { r: 'shoulder', box: [46, 88, 84, 104] },
      { r: 'hair', e: [66, 44, 40, 48] }, { r: 'hair', box: [2, 14, 52, 100] },
    ],
    male: [
      { r: 'cheek', e: [45, 77, 6, 6] }, { r: 'cheek', e: [73, 76, 6, 6] },
      { r: 'face', e: [59, 72, 22, 25] },
      { r: 'head', e: [60, 26, 30, 17] },
      { r: 'torso', box: [40, 104, 82, 120] },
      { r: 'shoulder', box: [0, 92, 40, 120] }, { r: 'shoulder', box: [82, 92, 120, 120] }, { r: 'shoulder', box: [40, 96, 82, 104] },
      { r: 'hair', e: [60, 46, 46, 46] },
    ],
  };
  const inPoly = (P, x, y) => { let inside = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const [xi, yi] = P[i], [xj, yj] = P[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside; } return inside; };
  function holds(sp, x, y) {
    if (sp.e && ((x - sp.e[0]) / sp.e[2]) ** 2 + ((y - sp.e[1]) / sp.e[3]) ** 2 > 1) return false;
    if (sp.box && (x < sp.box[0] || y < sp.box[1] || x > sp.box[2] || y > sp.box[3])) return false;
    if (sp.poly && !inPoly(sp.poly, x, y)) return false;
    if (sp.near && !sp.near.some(p => Math.hypot(x - p[0], y - p[1]) <= sp.d)) return false;
    return true;
  }
  /** the spot at (x, y) of the avatar's drawing (viewBox units), or null off the avatar */
  function regionAt(kind, gender, x, y) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    const list = kind === 'human' ? SPOTS[gender === 'male' ? 'male' : 'female'] : SPOTS.mascot;
    if (kind === 'human') y -= 12; // the cell's own pixels
    for (const sp of list) if (holds(sp, x, y)) return sp.r;
    return null;
  }
  /** a press on the page -> the spot under it: the point is taken into the drawing through the avatar's current
   *  sway, lean and squash (the .rb group), so the spot follows the moving drawing */
  function regionAtClient(wrap, cx, cy, kind, gender) {
    const svg = wrap && wrap.querySelector && wrap.querySelector('svg.odcs-av');
    if (!svg) return null;
    const g = svg.querySelector('.rb') || svg;
    let p = null;
    try {
      const m = g.getScreenCTM().inverse();
      p = { x: m.a * cx + m.c * cy + m.e, y: m.b * cx + m.d * cy + m.f };
    } catch (e) { // no geometry: the box of the drawing, without the sway
      const r = svg.getBoundingClientRect(), vb = (svg.getAttribute('viewBox') || '0 0 1 1').split(/\s+/).map(Number), k = Math.min(r.width / vb[2], r.height / vb[3]) || 1;
      p = { x: vb[0] + (cx - r.left - (r.width - vb[2] * k) / 2) / k, y: vb[1] + (cy - r.top - (r.height - vb[3] * k) / 2) / k };
    }
    return regionAt(kind, gender, p.x, p.y);
  }
  root.SBOdcsAvatar.regionAt = regionAt;
  root.SBOdcsAvatar.regionAtClient = regionAtClient;
  root.SBOdcsAvatar.SPOTS = SPOTS;
})(typeof self !== 'undefined' ? self : this);
