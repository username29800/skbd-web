/* odcs-web: the companion's avatars, drawn as SVG in the browser (no image files).
 *
 *   mascot  the sboard mascot: a blue parallelogram body, a little wider than tall, with two eyes. It bobs, blinks,
 *           squashes when poked and turns (rotates and swings round) when dragged in the window.
 *   human   an anime-style (subculture motif) character built from parts — hair (back and front), face, eyes, brows,
 *           mouth, neck, outfit, arms, accessory — each part a group of its own. The rig: the head turns and tilts on the
 *           neck, the shoulders and elbows are joints (the arms move with the expressions: a wave for joy, a hand to the
 *           chin for thinking), the hair sways, the eyes blink and look where the head turns. The look (hair style and
 *           colour, eyes, skin, outfit, accessory) comes from shared/odcs.js HUMAN_PARTS; the gender picked at setup
 *           sets the face and body shape. Vector art, so it stays sharp at any size; sd: true draws the small
 *           super-deformed (SD) version for narrow places (the now panel, the dash menu, small widgets).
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

  /* ---------------- the humanoid ---------------- */
  function hairBack(st, c, female, sd) {
    const d = shade(c, -0.25);
    if (sd) {
      const low = st === 'long' ? 104 : st === 'bob' ? 78 : 62;
      const base = `<path d="M18 52 C14 14 106 14 102 52 L104 ${low} L16 ${low} Z" fill="${d}"/>`;
      if (st === 'twin') return base + `<path d="M16 50 C-4 62 2 96 12 110 C16 92 22 72 24 56 Z M104 50 C124 62 118 96 108 110 C104 92 98 72 96 56 Z" fill="${d}"/>`;
      if (st === 'pony') return base + `<path d="M98 30 C124 40 120 80 110 98 C106 80 104 58 94 44 Z" fill="${d}"/>`;
      return base;
    }
    switch (st) {
      case 'long': return `<path d="M52 86 C44 30 156 30 148 86 C156 140 160 196 150 232 C128 214 72 214 50 232 C40 196 44 140 52 86 Z" fill="${d}"/>`;
      case 'twin': return `<path d="M54 84 C48 40 152 40 146 84 L148 128 L52 128 Z" fill="${d}"/><path d="M52 70 C20 86 18 170 34 222 C44 188 52 140 58 96 Z M148 70 C180 86 182 170 166 222 C156 188 148 140 142 96 Z" fill="${d}"/>`;
      case 'bob': return `<path d="M52 86 C44 30 156 30 148 86 C152 112 154 140 150 152 C120 160 80 160 50 152 C46 140 48 112 52 86 Z" fill="${d}"/>`;
      case 'pony': return `<path d="M54 86 C48 36 152 36 146 86 L146 118 L54 118 Z" fill="${d}"/><path d="M140 52 C186 64 182 150 168 196 C160 160 158 110 136 82 Z" fill="${d}"/>`;
      default: return `<path d="M56 88 C50 38 150 38 144 88 L${female ? 146 : 142} 118 L${female ? 54 : 58} 118 Z" fill="${d}"/>`;
    }
  }
  function hairFront(st, c, sd) {
    const hl = `<path d="${sd ? 'M34 30 Q60 22 86 30' : 'M70 52 Q100 42 130 52'}" fill="none" stroke="${shade(c, 0.3)}" stroke-width="${sd ? 3 : 4}" stroke-linecap="round" opacity=".7"/>`;
    if (sd) {
      const spiky = st === 'spiky' || st === 'messy' || st === 'short';
      return `<path d="M14 54 C10 12 110 12 106 54 C${spiky ? '98 40 92 46 86 36 C82 48 74 40 66 46 C60 34 52 46 44 38 C38 50 28 40 24 50' : '98 34 82 30 76 44 C70 32 58 30 52 44 C46 30 28 32 22 50'} Z" fill="${c}"/>` + hl;
    }
    const P = {
      spiky: 'M50 96 C40 30 160 30 150 96 C148 80 146 74 140 64 C138 80 132 70 126 84 C122 68 112 72 108 60 C104 76 96 70 90 82 C86 66 76 72 70 62 C66 76 60 74 56 84 C54 76 52 80 50 96 Z',
      messy: 'M50 100 C40 28 160 28 150 100 C146 84 144 76 138 68 C134 84 126 74 120 90 C116 70 104 76 98 66 C94 84 84 76 78 88 C74 70 62 78 58 72 C58 86 52 88 50 100 Z',
      short: 'M52 92 C44 30 156 30 148 92 C144 74 132 62 116 60 C112 72 100 70 92 62 C82 72 70 64 62 70 C58 80 54 84 52 92 Z',
      bob: 'M50 110 C38 28 162 28 150 110 C146 92 144 78 138 70 C128 84 118 82 110 74 C100 88 90 84 82 76 C74 88 64 84 60 74 C56 84 52 96 50 110 Z',
    };
    const p = P[st] || 'M50 104 C38 26 162 26 150 104 C146 86 142 76 136 68 C126 86 116 80 108 72 C100 88 88 82 82 74 C74 90 64 84 60 72 C56 84 52 94 50 104 Z';
    const side = st === 'long' || st === 'twin' || st === 'pony' ? `<path d="M52 84 C46 110 48 140 56 156 C58 132 60 108 62 90 Z M148 84 C154 110 152 140 144 156 C142 132 140 108 138 90 Z" fill="${c}"/>` : '';
    return `<path d="${p}" fill="${c}"/>${side}${hl}`;
  }
  function accessory(kind, h, sd) {
    const c = h.outfitColor, dk = shade(c, -0.25);
    if (sd) return ({
      ribbon: '<path d="M88 20 l14 -8 l-2 16 Z M88 20 l-6 -12 l14 4 Z" fill="#ff5d8f"/><circle cx="90" cy="19" r="3" fill="#e0406f"/>',
      hairpin: '<rect x="30" y="26" width="14" height="3" rx="1.5" fill="#ffd23f" transform="rotate(-20 37 27)"/>',
      glasses: '<g fill="none" stroke="#3a3a48" stroke-width="2"><circle cx="44" cy="64" r="11"/><circle cx="76" cy="64" r="11"/><path d="M55 64 h10"/></g>',
      headphones: `<path d="M14 58 C10 6 110 6 106 58" fill="none" stroke="#3a3a48" stroke-width="5"/><rect x="6" y="50" width="12" height="20" rx="5" fill="${c}"/><rect x="102" y="50" width="12" height="20" rx="5" fill="${c}"/>`,
      cap: `<path d="M14 40 C14 6 106 6 106 40 Z" fill="${c}"/><path d="M60 40 L118 44 L106 34 Z" fill="${dk}"/>`,
    })[kind] || '';
    return ({
      ribbon: '<g transform="rotate(14 136 54)"><path d="M136 54 l22 -14 l-2 26 Z M136 54 l-20 -12 l2 26 Z" fill="#ff5d8f"/><circle cx="136" cy="54" r="5" fill="#e0406f"/></g>',
      hairpin: '<g transform="rotate(-24 70 62)"><rect x="60" y="58" width="22" height="4" rx="2" fill="#ffd23f"/><rect x="62" y="66" width="22" height="4" rx="2" fill="#ffb020"/></g>',
      glasses: '<g fill="rgba(200,220,255,.18)" stroke="#3a3a48" stroke-width="2.2"><rect x="64" y="88" width="30" height="24" rx="9"/><rect x="106" y="88" width="30" height="24" rx="9"/></g><path d="M94 98 h12" stroke="#3a3a48" stroke-width="2.2"/>',
      headphones: `<path d="M50 92 C42 18 158 18 150 92" fill="none" stroke="#3a3a48" stroke-width="7"/><rect x="40" y="84" width="16" height="30" rx="7" fill="${c}"/><rect x="144" y="84" width="16" height="30" rx="7" fill="${c}"/>`,
      cap: `<path d="M50 72 C50 24 150 24 150 72 Z" fill="${c}"/><path d="M98 70 L176 76 L160 62 Z" fill="${dk}"/><circle cx="100" cy="28" r="4" fill="${shade(c, -0.3)}"/>`,
    })[kind] || '';
  }
  function outfit(h, male) {
    const c = h.outfitColor, d = shade(c, -0.22), l = shade(c, 0.25), w = male ? 6 : 0;
    const body = `<path d="M${70 - w} 156 Q100 166 ${130 + w} 156 L${158 + w} 184 L${166 + w} 262 L${34 - w} 262 L${42 - w} 184 Z" fill="${c}"/>`;
    switch (h.outfit) {
      case 'uniform': return body + `<path d="M${66 - w} 158 L100 204 L${134 + w} 158 L${150 + w} 176 L100 222 L${50 - w} 176 Z" fill="#f4f6fb"/><path d="M${60 - w} 168 L100 212 L${140 + w} 168" fill="none" stroke="${d}" stroke-width="4"/><path d="M100 204 l-12 14 l12 6 l12 -6 Z" fill="#e0406f"/>`;
      case 'blazer': return body + `<path d="M86 160 L100 200 L114 160 Z" fill="#f4f6fb"/><path d="M98 170 l-4 30 l6 8 l6 -8 l-4 -30 Z" fill="#c0392b"/><path d="M${72 - w} 158 L96 214 L92 262 M${128 + w} 158 L104 214 L108 262" fill="none" stroke="${d}" stroke-width="4"/>`;
      case 'dress': return `<path d="M${74 - w} 160 Q100 172 ${126 + w} 160 L${150 + w} 196 L${170 + w} 262 L${30 - w} 262 L${50 - w} 196 Z" fill="${c}"/><path d="M80 164 Q100 184 120 164" fill="none" stroke="${l}" stroke-width="3"/><path d="M${78 - w} 158 l-4 -12 M${122 + w} 158 l4 -12" stroke="${d}" stroke-width="3"/>`;
      case 'jacket': return body + `<path d="M88 160 L100 172 L112 160 L114 262 L86 262 Z" fill="#f4f6fb"/><path d="M${70 - w} 158 L90 206 L88 262 M${130 + w} 158 L110 206 L112 262" fill="none" stroke="${d}" stroke-width="3.5"/><circle cx="92" cy="226" r="2" fill="${d}"/>`;
      default: return body + `<path d="M${66 - w} 152 Q100 184 ${134 + w} 152 Q100 172 ${66 - w} 152 Z" fill="${d}"/><path d="M92 176 l-2 22 M108 176 l2 22" stroke="#f4f6fb" stroke-width="2.4" stroke-linecap="round"/><path d="M76 236 h48" stroke="${d}" stroke-width="3"/>`; // hoodie
    }
  }
  const irisDefs = (u, col, skin) => `<linearGradient id="${u}iris" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${shade(col, -0.45)}"/><stop offset=".55" stop-color="${col}"/><stop offset="1" stop-color="${shade(col, 0.55)}"/></linearGradient><linearGradient id="${u}skin" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${skin}"/><stop offset="1" stop-color="${skin}"/></linearGradient>`;
  /** the full humanoid: viewBox 0 0 200 262 (a bust: head, shoulders, arms) */
  function humanSVG(u, h, gender, ex, look) {
    const male = gender === 'male', female = !male, skin = h.skin, sk2 = shade(skin, -0.12);
    const face = male ? 'M58 86 C58 54 142 54 142 86 C142 110 132 126 116 136 L100 142 L84 136 C68 126 58 110 58 86 Z'
      : 'M58 86 C58 54 142 54 142 86 C142 112 128 130 100 144 C72 130 58 112 58 86 Z';
    const eo = { lx: 80, rx: 120, y: 100, s: 1, col: h.eyeColor, kind: h.eyes, female, look };
    const arm = side => { // shoulder joint -> elbow joint -> hand
      const sx = side < 0 ? 58 - (male ? 6 : 0) : 142 + (male ? 6 : 0), ex2 = sx + side * 10, k = side < 0 ? 'l' : 'r';
      return `<g class="ar-${k}" data-px="${sx}" data-py="170"><path d="M${sx - side * 4} 162 Q${sx + side * 14} 176 ${ex2 + side * 6} 214 L${ex2 - side * 8} 216 Q${sx - side * 2} 184 ${sx - side * 12} 172 Z" fill="${h.outfitColor}"/>` +
        `<g class="fa-${k}" data-px="${ex2}" data-py="214"><path d="M${ex2 + side * 6} 212 L${ex2 + side * 2} 252 L${ex2 - side * 10} 252 L${ex2 - side * 8} 214 Z" fill="${shade(h.outfitColor, -0.1)}"/><ellipse cx="${ex2 - side * 4}" cy="258" rx="8" ry="9" fill="${skin}"/></g></g>`;
    };
    return `<svg xmlns="${NS}" viewBox="0 0 200 262" class="odcs-av human"><defs>${irisDefs(u, h.eyeColor, skin)}</defs><g class="rb">` +
      `<g class="hb-wrap" data-px="100" data-py="70">${hairBack(h.hair, h.hairColor, female, false)}</g>${arm(-1)}${arm(1)}` +
      `<path d="M${male ? 88 : 90} 130 L${male ? 88 : 90} 160 Q100 168 ${male ? 112 : 110} 160 L${male ? 112 : 110} 130 Z" fill="${sk2}"/>${outfit(h, male)}` +
      `<g class="hd" data-px="100" data-py="146"><ellipse cx="57" cy="102" rx="6" ry="9" fill="${sk2}"/><ellipse cx="143" cy="102" rx="6" ry="9" fill="${sk2}"/><path d="${face}" fill="${skin}"/>` +
      `<g class="fc">${cheeks(ex, 80, 120, 116, 1)}${eyes(u, ex, eo)}${brows(ex, Object.assign({}, eo, { col: h.hairColor }))}` +
      `<path d="M100 116 l-1.5 4 l2 0.5" fill="none" stroke="${shade(skin, -0.3)}" stroke-width="1.2" stroke-linecap="round"/>${mouth(ex, 100, 128, 1)}${ex === 'sad' ? tear(70, 114, 1) : ''}</g>` +
      `<g class="hf">${hairFront(h.hair, h.hairColor, false)}</g>${accessory(h.accessory, h, false)}${extras(ex, 150, 60, 1)}</g></g></svg>`;
  }
  /** the SD (super-deformed) humanoid: viewBox 0 0 120 132 */
  function sdSVG(u, h, gender, ex, look) {
    const skin = h.skin, male = gender === 'male';
    const eo = { lx: 44, rx: 76, y: 64, s: 0.95, col: h.eyeColor, kind: h.eyes, female: !male, look };
    return `<svg xmlns="${NS}" viewBox="0 0 120 132" class="odcs-av human sd"><defs>${irisDefs(u, h.eyeColor, skin)}</defs>` +
      '<ellipse cx="60" cy="128" rx="26" ry="3.5" fill="rgba(0,0,0,.15)"/><g class="rb">' +
      `<g class="hb-wrap" data-px="60" data-py="40">${hairBack(h.hair, h.hairColor, !male, true)}</g>` +
      `<path d="M${male ? 42 : 44} 96 Q60 92 ${male ? 78 : 76} 96 L82 124 L38 124 Z" fill="${h.outfitColor}"/>` +
      `<g class="ar-l" data-px="44" data-py="100"><ellipse cx="38" cy="110" rx="6" ry="9" fill="${h.outfitColor}"/><circle cx="36" cy="118" r="4.5" fill="${skin}"/></g>` +
      `<g class="ar-r" data-px="76" data-py="100"><ellipse cx="82" cy="110" rx="6" ry="9" fill="${h.outfitColor}"/><circle cx="84" cy="118" r="4.5" fill="${skin}"/></g>` +
      `<g class="hd" data-px="60" data-py="96"><path d="${male ? 'M16 56 C16 14 104 14 104 56 C104 82 88 96 60 98 C32 96 16 82 16 56 Z' : 'M16 56 C16 14 104 14 104 56 C104 84 86 98 60 98 C34 98 16 84 16 56 Z'}" fill="${skin}"/>` +
      `<g class="fc">${cheeks(ex, 44, 76, 78, 0.8)}${eyes(u, ex, eo)}${mouth(ex, 60, 84, 0.75)}</g>` +
      `<g class="hf">${hairFront(h.hair, h.hairColor, true)}</g>${accessory(h.accessory, h, true)}${extras(ex, 96, 30, 0.8)}</g></g></svg>`;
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
    let base = o.expression, shown = base, tmr = null, raf = 0, turnV = 0, turnT = 0, drawnLook = 0, pokeAt = -1e9, blinkAt = 0, last = 0;
    const cur = Object.assign({}, POSES[shown] || POSES.smile);
    const wrap = document.createElement('div'); wrap.className = 'odcs-av-wrap';
    el.append(wrap);
    function draw() {
      drawnLook = Math.round(turnV * 10) / 10;
      wrap.innerHTML = o.kind === 'human' ? (o.sd ? sdSVG(u, o.human || {}, o.gender, shown, drawnLook) : humanSVG(u, o.human || {}, o.gender, shown, drawnLook)) : mascotSVG(u, shown, drawnLook);
      wrap.dataset.expr = shown;
      pose(performance.now());
    }
    const q = s => wrap.querySelector(s);
    const rot = (g, deg) => { if (g) g.setAttribute('transform', `rotate(${r2(deg)} ${g.dataset.px} ${g.dataset.py})`); };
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
      if (rb) rb.setAttribute('transform', `translate(0 ${r2(Math.sin(t * Math.PI / 2) * 1.4 + squash * 20)})`);
      rot(q('.hd'), cur.head + turnV * 7 + Math.sin(t * 0.9) * 1.4);
      const fc = q('.hd .fc'); if (fc) fc.setAttribute('transform', `translate(${r2(turnV * (o.sd ? 4 : 6))} 0)`);
      rot(q('.hb-wrap'), -Math.sin(t * 1.3) * 1.4 - turnV * 4);
      rot(q('.ar-l'), cur.al + Math.sin(t * 1.7) * 2);
      rot(q('.ar-r'), cur.ar - Math.sin(t * 1.7 + 1) * 2);
      rot(q('.fa-l'), cur.fl);
      rot(q('.fa-r'), cur.fr + (P.wave ? Math.sin(t * 9) * 16 : 0));
    }
    function frame(ts) {
      raf = 0;
      if (!wrap.isConnected) return;
      const dt = Math.min(0.1, (ts - (last || ts)) / 1000); last = ts;
      turnV += (turnT - turnV) * Math.min(1, dt * 8);
      const P = POSES[shown] || POSES.neutral, k = Math.min(1, dt * 6);
      for (const n of ['head', 'al', 'ar', 'fl', 'fr']) cur[n] += (P[n] - cur[n]) * k;
      if (Math.abs(Math.round(turnV * 10) / 10 - drawnLook) >= 0.1) draw(); else pose(ts);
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
  root.SBOdcsAvatar = { create, humanSVG, sdSVG, mascotSVG, POSES };
})(typeof self !== 'undefined' ? self : this);
