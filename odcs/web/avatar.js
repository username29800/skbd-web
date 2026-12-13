/* odcs-web: the companion's avatars, drawn as SVG in the browser.
 *
 *   mascot  the sboard mascot: a blue parallelogram body, a little wider than tall, with two eyes. It bobs, blinks,
 *           squashes when poked and turns (rotates and swings round) when dragged in the window.
 *   human   an anime-style (subculture motif) character: the reference illustration of the gender picked at setup
 *           (odcs/web/img), cut into layers and rigged — the head turns and tilts on the neck, the female art's raised
 *           hand waves on the wrist, the body breathes, the eyes blink. Faces change with overlays on the painted face;
 *           hair, eye and outfit colour are recoloured through masks (shared/odcs.js HUMAN_PARTS), accessories are drawn
 *           on top. sd: true draws the small version for narrow places (the now panel, the dash menu, small widgets):
 *           the expression busts from the reference sprite sheets.
 *
 * SBOdcsAvatar.create(el, { kind, human, gender, expression, sd, still }) -> { set(opts), express(expr, ms), turn(v),
 *   poke(), destroy() }  — turn(v): -1 (left) … 1 (right); express(expr, ms): show a face for ms, then back.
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

  /* ---------------- the humanoid: the reference illustration of its gender, cut into layers ----------------
   * odcs/web/img/<gender>-*.webp were cut from the two reference illustrations (background removed): body, head (it
   * turns and tilts on the neck; the seams are feathered so the layers blend), and for the female art the raised hand
   * (it waves on the wrist). <gender>-m-{hair,eye,wear}.webp are masks for recolouring: the layer is drawn again through
   * a gradient-map filter (its brightness -> the chosen colour's dark … light) inside the mask, so the drawn shading
   * stays. The faces change with vector overlays on the painted face (eyelids, closed eyes, mouths, blush, tears,
   * marks); 'smile' is the face as drawn. The small (SD) avatar uses the expression busts from the reference sprite
   * sheets (<gender>-sd.webp: five 120 x 120 cells, one per drawn expression). Coordinates are the art's own pixels. */
  const IMG = '/odcs/web/img/';
  const ART = {
    female: { w: 406, h: 1052, bust: 534, neck: [220, 205], wrist: [356, 308], eyes: [[192, 131, 16, 12], [248, 140, 16, 12]], mouth: [212, 171, 12, 6], skin: '#fbdece',
      layers: { body: [8, 8, 390, 1036], hand: [344, 234, 54, 86], head: [122, 8, 165, 189] },
      masks: { hair: [8, 8, 279, 463], eye: [187, 124, 64, 26], wear: [40, 200, 337, 335] },
      tone: { hair: [0.433, 0.751, 0.949, 0.3, 0.55], eye: [0.18, 0.408, 0.816, 0.3, 0.55], wear: [0.533, 0.853, 0.964, 0.12, 0.3] },
      on: { body: ['hair', 'wear'], hand: ['wear'], head: ['hair', 'eye'] }, ribbon: [176, 30, 0.9], pin: [150, 98, 0.9],
      sd: { tone: { hair: [0.488, 0.746, 0.901, 0.3, 0.55] }, face: { neutral: 0, smile: 0, joy: 1, surprise: 3, sad: 2, shy: 3, pout: 2, sleepy: 0, thinking: 4 } } },
    male: { w: 384, h: 1073, bust: 505, neck: [175, 182], eyes: [[144, 111, 17, 11], [193, 109, 15, 10]], mouth: [173, 151, 13, 6], skin: '#f7e0c8',
      layers: { body: [8, 8, 368, 1057], head: [94, 8, 160, 170] },
      masks: { hair: [96, 8, 155, 159], eye: [129, 103, 73, 18], wear: [99, 194, 183, 377] },
      tone: { hair: [0.102, 0.267, 0.426, 0.3, 0.55], eye: [0.102, 0.373, 0.86, 0.3, 0.55], wear: [0.2, 0.307, 0.386, 0.12, 0.3] },
      on: { body: ['hair', 'wear'], head: ['hair', 'eye'] }, ribbon: [228, 28, 0.8], pin: [120, 78, 0.8],
      sd: { tone: { hair: [0.141, 0.256, 0.347, 0.3, 0.55], wear: [0.181, 0.319, 0.395, 0.12, 0.3] }, face: { neutral: 0, smile: 1, joy: 4, surprise: 3, sad: 0, shy: 1, pout: 2, sleepy: 0, thinking: 2 } } },
  };
  const SD_CELL = 120;
  const PART_OF = { hair: 'hairColor', eye: 'eyeColor', wear: 'outfitColor' };
  const artOf = gender => ART[gender === 'male' ? 'male' : 'female'];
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
  /** one layer of the full art, with its recoloured copies on top */
  function layer(u, g, A, name, tints) {
    const [x, y, w, h] = A.layers[name], one = extra => img(`${g}-${name}`, x, y, w, h, extra);
    return one() + A.on[name].filter(k => tints[k]).map(k => `<g mask="url(#${u}m${k})">${one(` filter="url(#${u}t${k})"`)}</g>`).join('');
  }
  /** the face over the painted one: eyelids / closed eyes, a mouth, blush, a tear (A = the art; s = its scale vs. the vector faces) */
  const FACE = { neutral: { lid: 0.12, mouth: 1 }, smile: {}, joy: { shut: 'up', mouth: 1, blush: 1 }, surprise: { mouth: 1 }, sad: { lid: 0.34, mouth: 1 },
    shy: { lid: 0.14, mouth: 1, blush: 1 }, pout: { lid: 0.24, mouth: 1, blush: 1 }, sleepy: { lid: 0.6, mouth: 1 }, thinking: { lid: 0.2, mouth: 1 } };
  function artFace(u, A, ex) {
    const F = FACE[ex] || {}, [L, R] = A.eyes, sk = A.skin, ln = '#3a2630', s = A.mouth[2] / 7;
    const cover = (e, i, f) => { const [cx, cy, rx, ry] = e; return `<clipPath id="${u}e${i}"><ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}"/></clipPath><rect clip-path="url(#${u}e${i})" x="${cx - rx}" y="${cy - ry - 1}" width="${rx * 2}" height="${r2(ry * 2 * f + 1)}" fill="${sk}"/>`; };
    const lash = (e, f) => { const [cx, cy, rx, ry] = e, y = r2(cy - ry + ry * 2 * f); return `<path d="M${r2(cx - rx * 0.92)} ${y} Q${cx} ${r2(y + ry * 0.2)} ${r2(cx + rx * 0.92)} ${y}" fill="none" stroke="${ln}" stroke-width="${r2(2.4 * s / 1.6)}" stroke-linecap="round"/>`; };
    const arc = (e, up) => { const [cx, cy, rx, ry] = e; return up ? `<path d="M${r2(cx - rx * 0.8)} ${r2(cy + ry * 0.3)} Q${cx} ${r2(cy - ry * 0.8)} ${r2(cx + rx * 0.8)} ${r2(cy + ry * 0.3)}" fill="none" stroke="${ln}" stroke-width="${r2(2.6 * s / 1.6)}" stroke-linecap="round"/>`
      : `<path d="M${r2(cx - rx * 0.85)} ${cy} Q${cx} ${r2(cy + ry * 0.6)} ${r2(cx + rx * 0.85)} ${cy}" fill="none" stroke="${ln}" stroke-width="${r2(2.4 * s / 1.6)}" stroke-linecap="round"/>`; };
    const soft = x => `<g filter="url(#${u}soft)">${x}</g>`;
    let open = '', shut = '';
    if (F.shut) open = soft(cover(L, 0, 1) + cover(R, 1, 1)) + arc(L, true) + arc(R, true);
    else {
      if (F.lid) open = soft(cover(L, 0, F.lid) + cover(R, 1, F.lid)) + lash(L, F.lid) + lash(R, F.lid);
      shut = soft(cover(L, 2, 1) + cover(R, 3, 1)) + arc(L, false) + arc(R, false); // the blink
    }
    let out = `<g class="eo">${open}</g>` + (shut ? `<g class="eb" style="display:none">${shut}</g>` : '');
    const [mx, my, mrx, mry] = A.mouth;
    if (F.mouth) out += soft(`<ellipse cx="${mx}" cy="${my}" rx="${r2(mrx * 1.2)}" ry="${r2(mry * 1.5)}" fill="${sk}"/>`) + mouth(ex, mx, r2(my - 2 * s), s);
    if (F.blush) out += cheeks(ex, L[0] + 4 * s, R[0] - 4 * s, r2((L[1] + R[1]) / 2 + L[3] * 1.9), s);
    if (ex === 'sad') out += tear(r2(L[0] - L[2] * 0.5), r2(L[1] + L[3]), s);
    return out + extras(ex, r2(R[0] + R[2] * 2.6), r2(R[1] - R[3] * 5), s * 1.3);
  }
  function artAccessory(A, kind) {
    const [L, R] = A.eyes;
    if (kind === 'glasses') {
      const box = e => `<rect x="${r2(e[0] - e[2] * 1.3)}" y="${r2(e[1] - e[3] * 1.35)}" width="${r2(e[2] * 2.6)}" height="${r2(e[3] * 2.5)}" rx="${r2(e[3] * 0.8)}"/>`;
      return `<g fill="rgba(200,220,255,.16)" stroke="#3a3a48" stroke-width="2.4">${box(L)}${box(R)}</g><path d="M${r2(L[0] + L[2] * 1.3)} ${r2((L[1] + R[1]) / 2 - 2)} L${r2(R[0] - R[2] * 1.3)} ${r2((L[1] + R[1]) / 2 - 2)}" stroke="#3a3a48" stroke-width="2.4"/>`;
    }
    const at = (p, cx, cy, body) => `<g transform="translate(${r2(p[0] - cx * p[2])} ${r2(p[1] - cy * p[2])}) scale(${p[2]})">${body}</g>`;
    if (kind === 'ribbon') return at(A.ribbon, 136, 54, '<path d="M136 54 l22 -14 l-2 26 Z M136 54 l-20 -12 l2 26 Z" fill="#ff5d8f"/><circle cx="136" cy="54" r="5" fill="#e0406f"/>');
    if (kind === 'hairpin') return at(A.pin, 70, 62, '<g transform="rotate(-24 70 62)"><rect x="60" y="58" width="22" height="4" rx="2" fill="#ffd23f"/><rect x="62" y="66" width="22" height="4" rx="2" fill="#ffb020"/></g>');
    return '';
  }
  const softDef = u => `<filter id="${u}soft" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation=".7"/></filter>`;
  /** the full humanoid: viewBox = the art's pixels; frame 'bust' (head to hips, about the old 200 x 262 shape) or 'full' */
  function humanSVG(u, h, gender, ex, look, frame) {
    const g = gender === 'male' ? 'male' : 'female', A = ART[g], tints = tintsOf(h, A.tone), H = frame === 'full' ? A.h : A.bust;
    let defs = softDef(u);
    for (const k of Object.keys(tints)) {
      const [x, y, w, hh] = A.masks[k];
      defs += tintFilter(`${u}t${k}`, tints[k], A.tone[k]) + `<mask id="${u}m${k}" maskUnits="userSpaceOnUse" x="${x}" y="${y}" width="${w}" height="${hh}">${img(`${g}-m-${k}`, x, y, w, hh)}</mask>`;
    }
    const [nx, ny] = A.neck;
    return `<svg xmlns="${NS}" viewBox="0 0 ${A.w} ${H}" class="odcs-av human art ${frame === 'full' ? 'full' : 'bust'}"><defs>${defs}</defs><g class="rb">` +
      layer(u, g, A, 'body', tints) + (A.layers.hand ? `<g class="ha" data-px="${A.wrist[0]}" data-py="${A.wrist[1]}">${layer(u, g, A, 'hand', tints)}</g>` : '') +
      `<g class="hd" data-px="${nx}" data-py="${ny}">${layer(u, g, A, 'head', tints)}<g class="fc">${artFace(u, A, ex)}</g>${artAccessory(A, h && h.accessory)}</g></g></svg>`;
  }
  /** what the SD avatar shows over its bust for an expression the busts do not have */
  function sdExtra(ex) {
    let out = '';
    if (ex === 'shy' || ex === 'pout') out += cheeks(ex, 46, 76, 76, 0.6);
    if (ex === 'sad') out += tear(44, 74, 0.8);
    return out + extras(ex, 92, 34, 0.8);
  }
  /** the SD (small) humanoid: viewBox 0 0 120 132 — the reference sheet's expression bust for the face shown */
  function sdSVG(u, h, gender, ex) {
    const g = gender === 'male' ? 'male' : 'female', A = ART[g], tints = tintsOf(h, A.sd.tone), i = A.sd.face[ex] || 0, C = SD_CELL;
    let defs = '';
    for (const k of Object.keys(tints)) defs += tintFilter(`${u}t${k}`, tints[k], A.sd.tone[k]) + `<mask id="${u}m${k}" maskUnits="userSpaceOnUse" x="0" y="0" width="${C}" height="${C * 5}">${img(`${g}-sd-m-${k}`, 0, 0, C, C * 5)}</mask>`;
    const sheet = extra => img(`${g}-sd`, 0, 0, C, C * 5, extra);
    return `<svg xmlns="${NS}" viewBox="0 0 120 132" class="odcs-av human sd art"><defs>${defs}</defs><g class="rb">` +
      `<svg class="cell" x="0" y="12" width="120" height="120" viewBox="0 ${i * C} ${C} ${C}">${sheet()}${Object.keys(tints).map(k => `<g mask="url(#${u}m${k})">${sheet(` filter="url(#${u}t${k})"`)}</g>`).join('')}</svg>` +
      `<g class="fc">${sdExtra(ex)}</g></g></svg>`;
  }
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
  /** poses per expression (degrees): head tilt, upper arms (al, ar), forearms (fl, fr), wave = the right hand waves */
  const POSES = {
    neutral: { head: 0, al: 0, ar: 0, fl: 0, fr: 0 }, smile: { head: 3, al: 0, ar: 0, fl: 0, fr: 0 },
    joy: { head: -4, al: 8, ar: -30, fl: 0, fr: -60, wave: 1 }, surprise: { head: -6, al: 14, ar: -14, fl: -20, fr: 20 },
    sad: { head: 7, al: -3, ar: 3, fl: 0, fr: 0 }, shy: { head: 9, al: -10, ar: 10, fl: 30, fr: -30 },
    pout: { head: -5, al: 6, ar: -6, fl: 18, fr: -18 }, sleepy: { head: 10, al: 0, ar: 0, fl: 0, fr: 0 },
    thinking: { head: 6, al: 0, ar: -38, fl: 0, fr: -112 },
  };
  function create(el, opts) {
    const u = 'od' + (++uidN) + 'x';
    const o = Object.assign({ kind: 'mascot', human: null, gender: 'female', expression: 'smile', sd: false, still: false }, opts || {});
    let base = o.expression, shown = base, tmr = null, raf = 0, turnV = 0, turnT = 0, drawnLook = 0, pokeAt = -1e9, blinkAt = 0, last = 0, key = '';
    const cur = Object.assign({}, POSES[shown] || POSES.smile);
    const wrap = document.createElement('div'); wrap.className = 'odcs-av-wrap';
    el.append(wrap);
    const q = s => wrap.querySelector(s);
    const frameOf = () => (el.clientHeight > el.clientWidth * 1.7 ? 'full' : 'bust'); // a tall, narrow place shows the whole figure
    function draw() {
      drawnLook = Math.round(turnV * 10) / 10;
      if (o.kind === 'human') { // the art: build the layers once, then only the face changes (no image reloads)
        const frame = o.sd ? 'sd' : frameOf(), k = JSON.stringify([o.gender, frame, o.human]), fc = q('.fc');
        if (k === key && fc) {
          if (o.sd) { const A = artOf(o.gender), cell = q('svg.cell'); if (cell) cell.setAttribute('viewBox', `0 ${(A.sd.face[shown] || 0) * SD_CELL} ${SD_CELL} ${SD_CELL}`); fc.innerHTML = sdExtra(shown); }
          else fc.innerHTML = artFace(u, artOf(o.gender), shown);
        } else wrap.innerHTML = o.sd ? sdSVG(u, o.human || {}, o.gender, shown) : humanSVG(u, o.human || {}, o.gender, shown, 0, frame);
        key = k;
      } else { wrap.innerHTML = mascotSVG(u, shown, drawnLook); key = ''; }
      wrap.dataset.expr = shown;
      pose(performance.now());
    }
    const rot = (g, deg, dx) => { if (g) g.setAttribute('transform', `${dx ? `translate(${r2(dx)} 0) ` : ''}rotate(${r2(deg)} ${g.dataset.px} ${g.dataset.py})`); };
    function pose(ts) {
      const t = ts / 1000, P = POSES[shown] || POSES.neutral;
      const poke = Math.max(0, 1 - (ts - pokeAt) / 450), squash = Math.sin(poke * Math.PI) * 0.12;
      const rb = q('.rb');
      if (o.kind === 'mascot') {
        const bob = Math.sin(t * 2.2) * 3, yaw = Math.cos(turnV * 1.2), tilt = turnV * 14 + Math.sin(t * 1.1) * 2;
        if (rb) rb.setAttribute('transform', `translate(80 ${r2(104 + bob)}) rotate(${r2(tilt)}) scale(${r2(yaw * (1 + squash))} ${r2(1 - squash)}) translate(-80 -104)`);
        const fc = q('.fc'); if (fc) fc.setAttribute('transform', `translate(${r2(turnV * 10)} 0)`);
        return;
      }
      if (o.sd) { // the bust sways on its base, leans the way it turns and squashes when poked
        const tilt = turnV * 5 + Math.sin(t * 1.1) * 1.2 + cur.head * 0.3, bob = Math.sin(t * 2) * 1.2;
        if (rb) rb.setAttribute('transform', `translate(${r2(60 + turnV * 4)} ${r2(132 + bob)}) rotate(${r2(tilt)}) scale(${r2(1 + squash * 0.6)} ${r2(1 - squash)}) translate(-60 -132)`);
        return;
      }
      const svg = q('svg'), vb = svg ? svg.viewBox.baseVal : null, k = vb && vb.width ? vb.width / 200 : 2, foot = vb ? vb.height : 534;
      // breathing, and a squash from the bottom of the frame when poked
      if (rb) rb.setAttribute('transform', `translate(0 ${r2(foot)}) scale(${r2(1 + squash * 0.3)} ${r2(1 - squash * 0.5)}) translate(0 ${r2(-foot + Math.sin(t * Math.PI / 2) * 1.4 * k)})`);
      // the head turns and tilts on the neck (small angles: the seams of the cut art stay hidden)
      rot(q('.hd'), cur.head * 0.22 + turnV * 1.6 + Math.sin(t * 0.9) * 0.4, turnV * 1.5 * k);
      // the raised hand waves on the wrist for joy, and moves a little otherwise
      rot(q('.ha'), P.wave ? Math.sin(t * 9) * 13 : Math.sin(t * 1.7) * 1.5 + cur.fr * 0.05);
    }
    function frame(ts) {
      raf = 0;
      if (!wrap.isConnected) return;
      const dt = Math.min(0.1, (ts - (last || ts)) / 1000); last = ts;
      turnV += (turnT - turnV) * Math.min(1, dt * 8);
      const P = POSES[shown] || POSES.neutral, k = Math.min(1, dt * 6);
      for (const n of ['head', 'al', 'ar', 'fl', 'fr']) cur[n] += (P[n] - cur[n]) * k;
      if (o.kind !== 'human' && Math.abs(Math.round(turnV * 10) / 10 - drawnLook) >= 0.1) draw(); else pose(ts);
      const eb = q('.eb'), eo = q('.eo'); // a blink every few seconds (eyes that are closed already do not)
      if (eb && eo) { const on = ts < blinkAt + 130; eb.style.display = on ? '' : 'none'; eo.style.display = on ? 'none' : ''; if (ts > blinkAt + 2600 + Math.random() * 3000) blinkAt = ts; }
      schedule();
    }
    function schedule() { if (!raf && !o.still && !reduce() && !document.hidden && wrap.isConnected) raf = requestAnimationFrame(frame); }
    const onVis = () => schedule();
    document.addEventListener('visibilitychange', onVis);
    draw(); schedule();
    return {
      el: wrap,
      set(n) { Object.assign(o, n || {}); if (n && n.expression) { base = n.expression; if (!tmr) shown = base; } draw(); schedule(); },
      express(ex, ms) { shown = ex; clearTimeout(tmr); tmr = null; if (ms) tmr = setTimeout(() => { tmr = null; shown = base; draw(); }, ms); else base = ex; draw(); schedule(); },
      turn(v) { turnT = Math.max(-1, Math.min(1, v)); if (o.still || reduce()) { turnV = turnT; draw(); } schedule(); },
      poke() { pokeAt = performance.now(); schedule(); },
      destroy() { cancelAnimationFrame(raf); clearTimeout(tmr); document.removeEventListener('visibilitychange', onVis); wrap.remove(); },
    };
  }
  root.SBOdcsAvatar = { create, humanSVG, sdSVG, mascotSVG, POSES, ART };
})(typeof self !== 'undefined' ? self : this);
