/* odcs-web: the companion's avatars, drawn as SVG in the browser.
 *
 *   mascot  the sboard mascot: a blue parallelogram body, a little wider than tall, with two eyes that make its faces.
 *           It blinks now and then; it is not rigged (it does not bob, lean, turn or squash).
 *   human   an anime-style (subculture motif) character in one of the looks drawn for the gender picked at setup
 *           (look: shared/odcs.js HUMAN_LOOKS). classic: the 16 portraits of the expression sheet of the gender picked
 *           at setup (odcs/web/img), shown as drawn — each expression is one of the sheet's drawings, and a change of
 *           expression cross-fades to the other drawing. Nothing is drawn over the face, warped or moved: there is no
 *           rigging (no lean, breathing, turning or squash), only whole drawings. There is no customization either:
 *           no recolouring and no accessories, the drawings are shown with their own colours. sd: true marks the small use
 *           (now panel, dash menu); the classic look shows its portrait there too.
 *           street / pastel: a full body, four expression busts and an SD drawing (LOOKS below): the full body for the
 *           calm faces, a bust for the others; sd: true shows the SD drawing whole, sd: 'face' its head (the now
 *           panel's round button). The SD drawing is one drawing: it does not change with the expression.
 * Expression groups: an expression names a group of one or more similar drawings (ART[g].groups, LOOKS[…].show).
 *   The live avatar picks one of the group at random each time the expression is shown (express, or a new
 *   expression), and never the drawing already on screen when the group has another; a group of one always shows
 *   that drawing. The string functions (humanSVG, sdSVG, portraitSVG without a drawing) show the group's first
 *   drawing, the expression's own.
 * SBOdcsAvatar.create(el, { kind, gender, look, expression, cue, sd, still, rand }) -> { set(opts), express(expr, ms, cue), destroy() }
 *   — express(expr, ms, cue): show a face for ms, then back (no ms: it stays). cue: a moment (CUES: night, idle) for
 *   which the look may keep some drawings of the expression's group; set({ cue }) gives the cue of the face at rest.
 *   rand: the random source (() -> [0, 1), Math.random by default).
 * SBOdcsAvatar.drawingsOf(gender, look, ex, sd, cue) -> the group (first = the expression's own drawing), or the cue's;
 *   pickDrawing(gender, look, ex, sd, prev, rand, cue) -> one of it, not prev when the group has another.
 * SBOdcsAvatar.regionAt(kind, gender, x, y, look, drawing) -> the spot of the avatar at a point of its drawing (viewBox
 *   units), or null; drawing = the drawing shown (drawingOf) for the street / pastel looks;
 * SBOdcsAvatar.regionAtClient(wrapEl, clientX, clientY, kind, gender) -> the same for a press on the page (the look and
 *   the drawing are read from the avatar shown).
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
    const { lx, rx, y, s, col, kind, female } = o;
    const w = 11 * s, h = (kind === 'sharp' ? 9.5 : kind === 'gentle' ? 11 : 13) * s;
    const arc = (x, up) => `<path d="M${r2(x - w)} ${r2(y + (up ? 2 : -2) * s)} Q${x} ${r2(y + (up ? -9 : 7) * s)} ${r2(x + w)} ${r2(y + (up ? 2 : -2) * s)}" fill="none" stroke="${LINE}" stroke-width="${r2(2.6 * s)}" stroke-linecap="round"/>`;
    if (ex === 'joy') return `<g class="eo">${arc(lx, true)}${arc(rx, true)}</g>`;
    const one = (x, side) => {
      const wide = ex === 'surprise' ? 1.12 : 1, hh = h * wide, ww = w * wide;
      const dx = (ex === 'shy' ? 3.5 * s : ex === 'thinking' ? 2.5 * s : 0), dy = ex === 'thinking' ? -3 * s : ex === 'sad' ? 1.5 * s : 0;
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

  /* ---------------- the humanoid: the expression sheets, shown as drawn ----------------
   * odcs/web/img/<gender>-faces.webp are the 16 cells of the high-definition expression sheet of each gender (background
   * removed): portraits stacked top to bottom (female 168 x 207 px, male 179 x 211 px). The avatar shows the cell drawn
   * for the current expression as it is — nothing is drawn over the face and nothing is warped. Each expression drawn
   * for the gender has its own cell; the three drawn only for the other gender show this gender's nearest face
   * (ART[g].alt). A change of face cross-fades between the two drawings. Nothing is recoloured and nothing is added (no
   * customization): the sheet's own colours are shown. ART coordinates are the cell's own pixels; the portrait shows a cell 120 units wide.
   * Female cells (the sheet's numbers 01-16): neutral, smile, joy (laughter), smug, serious (determined), pout (annoyed),
   * angry (fierce), irritated, surprise, shy (blushing), confused, tired, wink, sad, crying, excited (sparkle).
   * Male: neutral, smile, joy (laughter), smug, serious (determined), angry (grit), irritated, frustrated, surprise,
   * shy (embarrassed), confused, tired, wink, sad, horrified, gentle (compassionate).
   * groups: the similar drawings an expression may show (its own first; an expression with no group shows only its own
   * cell, or the alt one). */
  const IMG = '/odcs/web/img/';
  const OLD = { sleepy: 'tired', thinking: 'confused' }; // names stored before the expression sheets
  const ART = {
    female: { cell: [168, 207],
      faces: ['neutral', 'smile', 'joy', 'smug', 'serious', 'pout', 'angry', 'irritated', 'surprise', 'shy', 'confused', 'tired', 'wink', 'sad', 'crying', 'excited'],
      alt: { frustrated: 'irritated', horrified: 'surprise', gentle: 'smile' },
      groups: { smile: ['smile', 'joy', 'wink'], joy: ['joy', 'excited'], excited: ['excited', 'joy'], smug: ['smug', 'wink'],
        angry: ['angry', 'irritated', 'pout'], irritated: ['irritated', 'pout'], pout: ['pout', 'irritated'], frustrated: ['irritated', 'pout'],
        sad: ['sad', 'crying'] } },
    male: { cell: [179, 211],
      faces: ['neutral', 'smile', 'joy', 'smug', 'serious', 'angry', 'irritated', 'frustrated', 'surprise', 'shy', 'confused', 'tired', 'wink', 'sad', 'horrified', 'gentle'],
      alt: { pout: 'irritated', crying: 'sad', excited: 'joy' },
      groups: { smile: ['smile', 'joy', 'wink'], joy: ['joy', 'smile'], smug: ['smug', 'wink'], gentle: ['gentle', 'smile'],
        angry: ['angry', 'irritated', 'frustrated'], irritated: ['irritated', 'frustrated'], frustrated: ['frustrated', 'irritated'],
        pout: ['irritated', 'frustrated'] } },
  };
  const VIEW = 120; // a cell as the portrait shows it: 120 units wide
  const viewH = A => r2(VIEW * A.cell[1] / A.cell[0]);
  const artOf = gender => ART[gender === 'male' ? 'male' : 'female'];
  /** the cells of an expression's group (its own first) */
  function cellsOf(gender, ex) {
    const A = artOf(gender), out = [];
    ex = OLD[ex] || ex;
    for (const n of A.groups[ex] || [A.alt[ex] || ex]) { const f = A.faces.indexOf(n); if (f >= 0 && out.indexOf(f) < 0) out.push(f); }
    return out.length ? out : [0];
  }
  /** the cell shown for an expression (its own: the first of its group) */
  const faceOf = (gender, ex) => cellsOf(gender, ex)[0];
  /** the art's version: raise it when a drawing is redrawn at the same size */
  const IMG_V = 2;
  /** an image of the art at the size it is drawn in (w x h: the file's own pixels). The address carries the version and
   *  that size, so a browser never shows a cached older file (the server lets it keep one for an hour) stretched to
   *  the new layout: a sheet that gained drawings is a new address. */
  const imgHref = (src, w, h) => `${IMG}${src}.webp?v=${IMG_V}-${w}x${h}`;
  const img = (src, x, y, w, h, extra) => `<image href="${imgHref(src, w, h)}" x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="none"${extra || ''}/>`;
  /** one portrait of the sheet (cell i), as drawn */
  function cellSVG(g, i) {
    const A = ART[g], [w, h] = A.cell;
    return `<svg class="cell" data-i="${i}" x="0" y="0" width="${VIEW}" height="${viewH(A)}" viewBox="0 ${i * h} ${w} ${h}">${img(`${g}-faces`, 0, 0, w, h * A.faces.length)}</svg>`;
  }
  /* ---------------- the street and pastel looks: a full body, four busts and an SD drawing ----------------
   * odcs/web/img/<gender>-<look>-stand.webp (the full body), -faces.webp (the four busts stacked top to bottom, every
   * bust framed alike) and -sd.webp (the SD drawing), cut from the reference sheets with the background removed. The
   * portrait is a box 120 units wide and as tall as a bust at that width; a bust fills it, the full body stands in it
   * at its whole height (feet at the bottom, centred). show maps each expression to a drawing or a group of similar
   * drawings (its own first): 'stand' (the full body, whose own face is the calm one) or a bust (busts names what each
   * bust shows); expressions with no drawing of their own show the nearest. The street female has four busts; the
   * pastel female has fifty-two (the first four and four extended sheets of twelve, framed alike with the face at the
   * same place: the forty-eight stop a little above the bottom and fade out; the fourth sheet, 40-51, is everyday
   * moments shown mostly through cues) and the street male twelve (four and eight).
   * cues: drawings of a group kept for one moment (CUES): when the avatar is told the cue, the expression shows only
   * those (the pastel female: late at night her tired face is sleepy or yawning, after a long quiet spell bored; asleep,
   * eating or busy with an everyday activity, the drawing of that moment). In
   * small places (sd) the SD drawing is shown for every expression. sdFace is the
   * square [x, y, w, h] of the SD drawing that holds its head (the now panel's round button).
   * spots: the touch spots of each drawing, in that drawing's own pixels (stand, bust: every bust alike, sd). */
  const LOOKS = {
    'male street': { stand: [231, 702], bust: [186, 253], sd: [199, 384], sdFace: [12, 5, 170, 170],
      busts: ['grin', 'surprised (blush)', 'serious', 'angry (teeth)', 'gentle smile', 'laugh (eyes shut)', 'embarrassed (hand behind head)',
        'stern', 'shouting', 'surprised (blush, open mouth)', 'worried', 'smirk'],
      show: { neutral: 'stand', smile: ['stand', 4], gentle: [4, 'stand'], joy: [0, 5], excited: [5, 0], wink: [11, 0], smug: [11],
        surprise: [1, 9], horrified: [9, 1], shy: [6], serious: [2, 7], confused: [10, 2], tired: [10, 2], sad: [10], crying: [10],
        angry: [3, 8], irritated: [7, 3], pout: [7, 3], frustrated: [8, 3] },
      spots: {
        bust: [
          { r: 'cheek', e: [66, 145, 9, 8] }, { r: 'cheek', e: [119, 145, 9, 8] },
          { r: 'face', e: [92, 125, 38, 50] },
          { r: 'head', e: [92, 30, 42, 22] },
          { r: 'torso', box: [55, 200, 130, 253] },
          { r: 'shoulder', box: [0, 185, 55, 253] }, { r: 'shoulder', box: [130, 185, 186, 253] }, { r: 'shoulder', box: [55, 176, 130, 200] },
          { r: 'hair', e: [92, 75, 88, 74] },
        ],
        stand: [
          { r: 'cheek', e: [92, 82, 6, 5] }, { r: 'cheek', e: [120, 82, 6, 5] },
          { r: 'face', e: [106, 72, 21, 30] },
          { r: 'head', e: [100, 16, 42, 16] },
          { r: 'shoulder', box: [72, 104, 150, 128] }, { r: 'shoulder', box: [15, 120, 70, 190] }, { r: 'shoulder', box: [155, 120, 220, 190] },
          { r: 'shoulder', box: [0, 190, 62, 400] }, { r: 'shoulder', box: [168, 190, 231, 370] }, // the arms and hands
          { r: 'torso', box: [62, 125, 168, 360] },
          { r: 'hair', e: [102, 48, 52, 50] },
        ],
        sd: [
          { r: 'cheek', e: [52, 142, 10, 7] }, { r: 'cheek', e: [140, 140, 10, 7] },
          { r: 'face', e: [100, 128, 58, 42] },
          { r: 'head', e: [95, 20, 55, 20] },
          { r: 'shoulder', box: [158, 135, 199, 190] }, // the hand making the V
          { r: 'shoulder', box: [60, 165, 150, 188] }, { r: 'shoulder', box: [15, 180, 62, 290] }, { r: 'shoulder', box: [145, 188, 199, 240] },
          { r: 'torso', box: [55, 185, 150, 290] },
          { r: 'hair', e: [100, 75, 100, 75] },
        ],
      } },
    'female street': { stand: [258, 698], bust: [170, 221], sd: [249, 379], sdFace: [27, 0, 190, 190],
      busts: ['open-mouthed smile', 'surprised', 'serious', 'pout (blush)'],
      show: { neutral: 'stand', smile: 'stand', gentle: 'stand', joy: 0, excited: 0, wink: 0, smug: 0, surprise: 1, horrified: 1,
        serious: 2, confused: 2, tired: 2, sad: 2, crying: 2, pout: 3, shy: 3, angry: 3, irritated: 3, frustrated: 3 },
      spots: {
        bust: [
          { r: 'cheek', e: [58, 112, 8, 7] }, { r: 'cheek', e: [110, 112, 8, 7] },
          { r: 'face', e: [83, 104, 33, 40] },
          { r: 'head', e: [84, 18, 38, 16] },
          { r: 'torso', box: [45, 180, 125, 221] },
          { r: 'shoulder', box: [0, 170, 45, 221] }, { r: 'shoulder', box: [125, 170, 170, 221] }, { r: 'shoulder', box: [45, 145, 125, 180] },
          { r: 'hair', e: [84, 82, 80, 86] },
        ],
        stand: [
          { r: 'cheek', e: [112, 100, 6, 5] }, { r: 'cheek', e: [142, 100, 6, 5] },
          { r: 'face', e: [126, 92, 23, 31] },
          { r: 'head', e: [120, 15, 45, 16] },
          { r: 'shoulder', box: [95, 125, 165, 158] }, { r: 'shoulder', box: [40, 150, 100, 215] }, { r: 'shoulder', box: [165, 150, 240, 215] },
          { r: 'shoulder', box: [0, 215, 70, 400] }, { r: 'shoulder', box: [190, 215, 258, 360] }, // the arms and hands
          { r: 'torso', box: [70, 150, 195, 360] },
          { r: 'hair', e: [123, 75, 58, 74] },
        ],
        sd: [
          { r: 'cheek', e: [88, 135, 9, 7] }, { r: 'cheek', e: [158, 130, 9, 7] },
          { r: 'face', e: [125, 115, 50, 42] },
          { r: 'head', e: [120, 20, 55, 20] },
          { r: 'shoulder', box: [188, 112, 249, 180] }, // the hand making the V
          { r: 'shoulder', box: [90, 158, 160, 185] }, { r: 'shoulder', box: [15, 182, 95, 265] }, { r: 'shoulder', box: [160, 165, 235, 235] },
          { r: 'torso', box: [90, 180, 190, 285] },
          { r: 'hair', e: [118, 98, 92, 98] },
        ],
      } },
    'female pastel': { stand: [420, 699], bust: [177, 220], sd: [300, 380], sdFace: [50, 0, 210, 210],
      busts: ['laugh (eyes shut)', 'surprised (blush)', 'determined (fist)', 'pout (blush)', 'gentle smile (headphones)', 'laugh (eyes shut)',
        'excited (fists)', 'flustered (sweat)', 'shy (fidgeting)', 'pout (puffed cheeks)', 'displeased', 'shouting', 'tearful',
        'thinking (finger to lips)', 'sigh', 'teasing',
        'sleepy (bubbles)', 'yawning (rubbing an eye)', 'bored (chin on hand)', 'hungry (drooling, spoon)', 'curious (finger to chin)',
        'eating (a cookie)', 'cold (shivering in a scarf)', 'hot (sweating, fanning)', 'blank (puzzled)', 'awkward laugh (scratching head)',
        'cheering (arms up, wink)', 'feverish (cold towel)',
        'content smile (thumbs up, headphones)', 'panicked (pale, shaking)', 'pleading (hands together)', 'wink (tongue out)',
        'happy blush (hands on chest)', 'disgusted', 'sad (downcast)', 'deadpan', 'scheming grin (steepled fingers)',
        'dizzy (spiral eyes, flustered)', 'cheering (fist)', 'sipping a drink',
        'asleep (pillow, bubble)', 'eating (spoon)', 'blank stare', 'brushing teeth (wink)', 'bubble tea', 'listening to music (headphones)',
        'studying (glasses, pencil)', 'looking at a phone', 'working out (headband)', 'warm drink (mug)', 'blowing her nose (a cold)',
        'hugging a pillow (smile)',
        'polite smile (headphones)', 'flustered (finger to cheek, sweat)', 'wary (sweat, headphones)', 'worried (small frown)',
        'waving (open smile)', 'smile (eyes shut)', 'pout (puffed cheeks)', 'happy (fists at chest)',
        'overjoyed (fists, teary blush)', 'blushing (hands on cheeks)', 'moved to tears (hand on chest)', 'tender smile',
        'nervous grin (gritted teeth, blush)', 'content smile', 'wink (tongue out)', 'relaxed smile (eyes shut)'],
      show: { neutral: 'stand', smile: ['stand', 4, 28, 65], gentle: [4, 'stand', 39, 65, 67], joy: [0, 5, 21, 32, 38, 67], excited: [6, 5, 26, 19, 38],
        wink: [15, 0, 26, 31, 66], smug: [15, 36, 31, 66], surprise: [1, 7, 37], horrified: [7, 1, 22, 29, 64], shy: [8, 25, 23, 32, 64],
        serious: [2, 10], confused: [13, 20, 24, 35, 37, 42], tired: [14, 16, 17, 18, 27, 50], sad: [12, 34, 30], crying: [12],
        pout: [3, 9, 18], angry: [11], irritated: [10, 3, 33, 35], frustrated: [10, 9, 33] },
      cues: { night: [16, 17], idle: [18], sleep: [40, 16], wake: [51, 43], groggy: [17], eat: [41, 21, 44], full: [44, 49, 39],
        read: [46], doodle: [46], music: [45], daydream: [42, 's4'], exercise: [48], game: [47], window: [49],
        stretch: [65], tidy: [67], stumble: [64], outing: ['s0'], walk: ['s1'], shopping: ['s2'], selfie: ['s3'] },
      scene: [250, 464],
      scenes: ['hurrying out (phone, backpack)', 'walking in the rain (umbrella)', 'back from shopping (bags)', 'taking a selfie (V, wink)',
        'resting on a bench (a drink)'],
      bond: { // the affection sheet (52-63), by the companion's affinity (BONDS): cool and fond show only these
        cool: { neutral: [52], smile: [52], gentle: [52], surprise: [53], shy: [53], confused: [53, 54], serious: [54], irritated: [54],
          sad: [55], pout: [55] },
        fond: { neutral: ['stand', 63], smile: [63, 61], gentle: [63], joy: [60, 63], excited: [60], shy: [61], crying: [62] } },
      bondAdd: { // … warm (the usual, from the start) adds these to the groups
        warm: { smile: [57, 59], gentle: [57], joy: [56, 57], excited: [56, 59], pout: [58] } },
      spots: {
        bust: [
          { r: 'cheek', e: [62, 108, 8, 7] }, { r: 'cheek', e: [117, 108, 8, 7] },
          { r: 'face', e: [88, 100, 34, 42] },
          { r: 'head', e: [88, 18, 38, 16] },
          { r: 'torso', box: [55, 180, 135, 220] },
          { r: 'shoulder', box: [0, 165, 55, 220] }, { r: 'shoulder', box: [135, 165, 177, 220] }, { r: 'shoulder', box: [55, 145, 135, 180] },
          { r: 'hair', e: [88, 76, 86, 76] },
        ],
        stand: [
          { r: 'cheek', e: [232, 105, 7, 6] }, { r: 'cheek', e: [278, 103, 7, 6] },
          { r: 'face', e: [252, 95, 30, 35] },
          { r: 'head', e: [255, 15, 45, 16] },
          { r: 'shoulder', box: [318, 115, 385, 210] }, // the waving hand
          { r: 'shoulder', box: [200, 130, 290, 172] }, { r: 'shoulder', box: [140, 150, 200, 220] }, { r: 'shoulder', box: [290, 170, 360, 290] },
          { r: 'shoulder', box: [0, 200, 150, 345] }, // the arm held out
          { r: 'torso', box: [150, 170, 300, 400] },
          { r: 'hair', e: [255, 80, 65, 75] },
        ],
        sd: [
          { r: 'cheek', e: [100, 140, 10, 7] }, { r: 'cheek', e: [195, 135, 10, 7] },
          { r: 'face', e: [148, 125, 58, 45] },
          { r: 'head', e: [150, 15, 60, 18] },
          { r: 'shoulder', box: [60, 168, 112, 215] }, { r: 'shoulder', box: [210, 158, 265, 210] }, // the hands making the Vs
          { r: 'shoulder', box: [112, 170, 200, 198] }, { r: 'shoulder', box: [60, 215, 118, 262] }, { r: 'shoulder', box: [192, 210, 250, 262] },
          { r: 'torso', box: [112, 195, 215, 300] },
          { r: 'hair', e: [150, 100, 110, 100] },
        ],
        scenes: [ // one list per scene (s0…), in the scene's own pixels (its frame: scene)
          [ // s0 hurrying out
            { r: 'cheek', e: [152, 112, 7, 5] }, { r: 'cheek', e: [182, 110, 6, 5] },
            { r: 'face', e: [166, 102, 24, 27] }, { r: 'head', e: [150, 55, 38, 12] },
            { r: 'shoulder', box: [180, 120, 250, 235] }, { r: 'shoulder', box: [25, 115, 75, 235] }, // the hand with the phone, the backpack side
            { r: 'torso', box: [70, 125, 185, 300] }, { r: 'hair', e: [155, 92, 55, 52] },
          ],
          [ // s1 walking in the rain
            { r: 'cheek', e: [117, 128, 7, 5] }, { r: 'cheek', e: [146, 128, 7, 5] },
            { r: 'face', e: [131, 118, 24, 27] }, { r: 'head', e: [130, 82, 36, 12] },
            { r: 'shoulder', box: [60, 155, 95, 270] }, { r: 'shoulder', box: [175, 150, 225, 315] }, // the hand on the umbrella, the bag
            { r: 'torso', box: [95, 150, 180, 320] }, { r: 'hair', e: [130, 115, 48, 46] },
          ],
          [ // s2 back from shopping
            { r: 'cheek', e: [100, 128, 7, 5] }, { r: 'cheek', e: [130, 128, 7, 5] },
            { r: 'face', e: [115, 117, 24, 27] }, { r: 'head', e: [114, 78, 36, 12] },
            { r: 'shoulder', box: [10, 175, 80, 355] }, { r: 'shoulder', box: [150, 160, 235, 340] }, // the arms and the bags
            { r: 'torso', box: [80, 150, 150, 330] }, { r: 'hair', e: [114, 112, 48, 46] },
          ],
          [ // s3 taking a selfie
            { r: 'cheek', e: [125, 115, 7, 5] }, { r: 'cheek', e: [155, 113, 7, 5] },
            { r: 'face', e: [140, 104, 24, 27] }, { r: 'head', e: [140, 64, 36, 12] },
            { r: 'shoulder', box: [25, 70, 105, 205] }, { r: 'shoulder', box: [175, 120, 230, 215] }, // the phone, the V
            { r: 'torso', box: [80, 135, 200, 320] }, { r: 'hair', e: [140, 100, 48, 46] },
          ],
          [ // s4 resting on a bench
            { r: 'cheek', e: [116, 160, 7, 5] }, { r: 'cheek', e: [144, 158, 7, 5] },
            { r: 'face', e: [130, 148, 24, 26] }, { r: 'head', e: [127, 110, 36, 12] },
            { r: 'shoulder', box: [150, 185, 205, 300] }, // the arm
            { r: 'torso', box: [70, 185, 175, 320] }, { r: 'hair', e: [127, 145, 48, 46] },
          ],
        ],
      } },
  };
  /** the moments a cue names, and the expression each belongs to: night (a tired face late at night), idle (a tired
   *  face after a long quiet spell: bored). A look's cues name drawings of that expression's group; a look without
   *  them, or another expression, shows the group as usual.
   *  The daily-life cues ('*': whatever the expression, since the drawing shows what the companion does) are the
   *  moments of the daily-life interactions (shared/odcs.js "daily life"): sleep (asleep), wake (woke up on its own),
   *  groggy (woken by the user), eat (a meal), full (a meal when already full: a drink), and the everyday activities
   *  by their ids (read, doodle, music, daydream, exercise, game, window; the others show the expression's group).
   *  Their drawings need not be in any group: some are only for that moment (a spoon, a phone, a toothbrush). */
  const CUES = { night: 'tired', idle: 'tired', sleep: '*', wake: '*', groggy: '*', eat: '*', full: '*',
    read: '*', doodle: '*', music: '*', daydream: '*', exercise: '*', game: '*', window: '*',
    stretch: '*', tidy: '*', stumble: '*', outing: '*', walk: '*', shopping: '*', selfie: '*' };
  /** the companion's affinity as the drawings see it (shared/odcs.js bondTier): cool (below EMOTE_COOL), warm (the
   *  usual, where it starts), fond (EMOTE_FOND and above). A look's bond[tier][ex] is the group the expression shows at
   *  that tier (in place of its usual one), bondAdd[tier][ex] drawings added to the usual group; a cue comes first. */
  const BONDS = ['cool', 'warm', 'fond'];
  /** a full-body scene (the everyday moments: s0, s1…), drawn from <look>-scenes.webp */
  const sceneOf = d => { const m = /^s(\d+)$/.exec(String(d)); return m ? Number(m[1]) : -1; };
  /** the drawings of a look of this gender, or null for the classic look */
  const lookArt = (gender, look) => LOOKS[(gender === 'male' ? 'male' : 'female') + ' ' + look] || null;
  /** the drawings an expression may show (its group, its own first): cells of the classic sheet (0-15), or for the other
   *  looks 'stand' and busts (0…), or ['sd'] in small places. cue: a moment (CUES) the look keeps drawings for: only
   *  those, when ex is the cue's expression. bond: the affinity tier (BONDS: cool | warm | fond), whose drawings take the
   *  place of the group (bond) or join it (bondAdd) */
  function drawingsOf(gender, look, ex, sd, cue, bond) {
    const L = lookArt(gender, look);
    if (!L) return cellsOf(gender, ex);
    if (sd) return ['sd'];
    ex = OLD[ex] || ex;
    if (cue && (CUES[cue] === ex || CUES[cue] === '*') && L.cues && L.cues[cue]) return L.cues[cue].slice();
    const only = bond && L.bond && L.bond[bond] && L.bond[bond][ex];
    if (only) return only.slice();
    const v = L.show[ex], out = v == null ? ['stand'] : Array.isArray(v) ? v.slice() : [v];
    const add = bond && L.bondAdd && L.bondAdd[bond] && L.bondAdd[bond][ex];
    if (add) for (const d of add) if (out.indexOf(d) < 0) out.push(d);
    return out;
  }
  /** the drawing shown when no choice is made: the expression's own (the first of its group) */
  const drawingOf = (gender, look, ex, sd) => drawingsOf(gender, look, ex, sd)[0];
  /** one drawing of the expression's group at random (rand() in [0, 1), Math.random by default); when the group has
   *  more than one, never prev (the drawing on screen), so the same reaction looks different the next time */
  function pickDrawing(gender, look, ex, sd, prev, rand, cue, bond) {
    const all = drawingsOf(gender, look, ex, sd, cue, bond);
    const pool = all.length > 1 && prev != null ? all.filter(d => String(d) !== String(prev)) : all;
    if (pool.length === 1) return pool[0];
    const r = Number((typeof rand === 'function' ? rand : Math.random)());
    return pool[Math.min(pool.length - 1, Math.max(0, Math.floor((Number.isFinite(r) ? r : 0) * pool.length)))];
  }
  const lookH = L => r2(VIEW * L.bust[1] / L.bust[0]); // the portrait's height (a bust at 120 wide)
  /** one drawing of a look, placed in the portrait (or the SD drawing in its own pixels) */
  function lookCell(g, look, L, i) {
    const src = `${g}-${look}`, H = lookH(L);
    if (i === 'sd') return `<svg class="cell" data-i="sd" x="0" y="0" width="${L.sd[0]}" height="${L.sd[1]}" viewBox="0 0 ${L.sd[0]} ${L.sd[1]}">${img(src + '-sd', 0, 0, L.sd[0], L.sd[1])}</svg>`;
    if (i === 'stand') {
      const w = r2(H * L.stand[0] / L.stand[1]);
      return `<svg class="cell" data-i="stand" x="${r2((VIEW - w) / 2)}" y="0" width="${w}" height="${H}" viewBox="0 0 ${L.stand[0]} ${L.stand[1]}">${img(src + '-stand', 0, 0, L.stand[0], L.stand[1])}</svg>`;
    }
    const n = sceneOf(i);
    if (n >= 0 && L.scene) { // a full-body scene: like the full body, at the portrait's whole height
      const [sw, sh] = L.scene, w = r2(H * sw / sh);
      return `<svg class="cell" data-i="s${n}" x="${r2((VIEW - w) / 2)}" y="0" width="${w}" height="${H}" viewBox="0 ${n * sh} ${sw} ${sh}">${img(src + '-scenes', 0, 0, sw, sh * L.scenes.length)}</svg>`;
    }
    const [w, h] = L.bust;
    return `<svg class="cell" data-i="${i}" x="0" y="0" width="${VIEW}" height="${H}" viewBox="0 ${i * h} ${w} ${h}">${img(src + '-faces', 0, 0, w, h * L.busts.length)}</svg>`;
  }
  /** the drawing i of the gender's look, as a cell of the portrait */
  const cellFor = (g, look, i) => { const L = lookArt(g, look); return L ? lookCell(g, look, L, i) : cellSVG(g, i); };
  /** the humanoid: the drawing for the face shown. classic: viewBox 0 0 120 (the cell's height at 120 wide), the sheet's
   *  portrait (sd: true only changes the class). Other looks: the portrait box (lookH), or with sd the SD drawing in its
   *  own pixels (sd: 'face' frames its head). drawing: one of the expression's group to show (default: its own). */
  function portraitSVG(gender, ex, sd, look, drawing) {
    const g = gender === 'male' ? 'male' : 'female', L = lookArt(g, look), group = drawingsOf(g, look, ex, sd);
    // the drawing asked for: one of the group, or (for the drawn looks, not in small places) any drawing of the look, as a
    // cue or the affinity may pick one from outside the usual group
    const own = L && !sd ? (drawing === 'stand' ? 'stand' : sceneOf(drawing) >= 0 ? (L.scenes && sceneOf(drawing) < L.scenes.length ? 's' + sceneOf(drawing) : null)
      : /^\d+$/.test(String(drawing)) && Number(drawing) < L.busts.length ? Number(drawing) : null) : null;
    const i = drawing != null && group.some(d => String(d) === String(drawing)) ? group.find(d => String(d) === String(drawing)) : own != null ? own : group[0];
    if (!L) return `<svg xmlns="${NS}" viewBox="0 0 ${VIEW} ${viewH(ART[g])}" class="odcs-av human art ${sd ? 'sd' : 'portrait'}"><g class="rb">` +
      `<g class="pf">${cellSVG(g, i)}</g></g></svg>`;
    const vb = sd === 'face' ? L.sdFace.join(' ') : sd ? `0 0 ${L.sd[0]} ${L.sd[1]}` : `0 0 ${VIEW} ${lookH(L)}`;
    return `<svg xmlns="${NS}" viewBox="${vb}" class="odcs-av human art ${sd ? 'sd' : 'portrait'}" data-look="${look}"><g class="rb">` +
      `<g class="pf">${lookCell(g, look, L, i)}</g></g></svg>`;
  }
  const humanSVG = (gender, ex, look) => portraitSVG(gender, ex, false, look);
  const sdSVG = (gender, ex, look, face) => portraitSVG(gender, ex, face ? 'face' : true, look);
  /** the mascot: viewBox 0 0 160 132 — a blue parallelogram, a little wider than tall, with two eyes */
  const MASCOT = { smug: 'smile', serious: 'neutral', angry: 'pout', irritated: 'pout', frustrated: 'pout', confused: 'thinking', tired: 'sleepy',
    wink: 'joy', crying: 'sad', excited: 'joy', horrified: 'surprise', gentle: 'shy' };
  function mascotSVG(u, ex) {
    ex = MASCOT[ex] || ex;
    const eo = { lx: 66, rx: 98, y: 60, s: 0.95, col: '#24305a', kind: 'round', female: false };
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
  const FADE_MS = 220; // the cross-fade between two drawn faces
  /** the live avatar: no rigging — a change of expression shows another whole drawing (the humanoid's sheet cell, the
   *  mascot's drawn face); only the mascot blinks now and then */
  function create(el, opts) {
    const u = 'od' + (++uidN) + 'x';
    const o = Object.assign({ kind: 'mascot', gender: 'female', look: 'classic', expression: 'smile', cue: null, bond: null, sd: false, still: false, rand: null }, opts || {});
    let base = o.expression, shown = base, cue = o.cue, tmr = null, raf = 0, blinkAt = 0, key = '';
    let pick = null, pickKey = '', pickAt = ''; // the drawing chosen for what is shown, and for which expression / look
    /** choose the drawing of the expression shown: again when asked (fresh), or when the expression or the look changed */
    function choose(fresh) {
      if (o.kind !== 'human') { pick = null; pickKey = pickAt = ''; return; }
      const g = o.gender === 'male' ? 'male' : 'female', at = JSON.stringify([g, o.look, o.sd || false]), k = at + '|' + shown + '|' + (cue || '') + '|' + (o.bond || '');
      if (!fresh && k === pickKey) return;
      pick = pickDrawing(g, o.look, shown, o.sd, at === pickAt ? pick : null, o.rand, cue, o.bond);
      pickKey = k; pickAt = at;
    }
    const wrap = document.createElement('div'); wrap.className = 'odcs-av-wrap';
    el.append(wrap);
    const q = s => wrap.querySelector(s);
    const calm = () => o.still || reduce();
    /** the humanoid's face: show the drawing for the expression; a new drawing fades in over the old one */
    function face() {
      const pf = q('.pf'), g = o.gender === 'male' ? 'male' : 'female', i = pick;
      if (!pf) return;
      const cells = pf.querySelectorAll('svg.cell'), top = cells[cells.length - 1];
      if (top && top.dataset.i === String(i)) return;
      if (top && top.getAnimations) top.getAnimations().forEach(a => a.finish()); // a fade still running ends at once
      for (let n = 0; n < cells.length - 1; n++) cells[n].remove();
      pf.insertAdjacentHTML('beforeend', cellFor(g, o.look, i));
      const fresh = pf.lastElementChild, drop = () => { if (top && top.parentNode) top.remove(); };
      if (!top || calm() || typeof fresh.animate !== 'function') return drop();
      const an = fresh.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FADE_MS, easing: 'ease-out' });
      an.onfinish = an.oncancel = drop;
    }
    function draw(fresh) {
      choose(fresh);
      if (o.kind === 'human') { // the portrait: built once, then only the drawing for the face changes (no rebuild)
        const k = JSON.stringify([o.gender, o.look, o.sd || false]);
        if (k === key && q('.pf')) face();
        else wrap.innerHTML = portraitSVG(o.gender, shown, o.sd, o.look, pick);
        key = k;
      } else { wrap.innerHTML = mascotSVG(u, shown); key = ''; }
      wrap.dataset.expr = shown;
    }
    function frame(ts) { // the mascot's blink
      raf = 0;
      if (!wrap.isConnected) return;
      const eb = q('.eb'), eo = q('.eo');
      if (eb && eo) { const on = ts < blinkAt + 130; eb.style.display = on ? '' : 'none'; eo.style.display = on ? 'none' : ''; if (ts > blinkAt + 2600 + Math.random() * 3000) blinkAt = ts; }
      schedule();
    }
    function schedule() { if (!raf && o.kind !== 'human' && !calm() && !document.hidden && wrap.isConnected) raf = requestAnimationFrame(frame); }
    const onVis = () => schedule();
    document.addEventListener('visibilitychange', onVis);
    draw(); schedule();
    return {
      el: wrap,
      set(n) { Object.assign(o, n || {}); if (n && n.expression) { base = n.expression; if (!tmr) { shown = base; cue = o.cue; } } draw(); schedule(); },
      express(ex, ms, c) {
        shown = ex; cue = c || null; clearTimeout(tmr); tmr = null;
        if (ms) tmr = setTimeout(() => { tmr = null; shown = base; cue = o.cue; draw(); }, ms); else { base = ex; o.cue = cue; }
        draw(true); schedule();
      },
      destroy() { cancelAnimationFrame(raf); clearTimeout(tmr); document.removeEventListener('visibilitychange', onVis); wrap.remove(); },
    };
  }
  root.SBOdcsAvatar = { create, humanSVG, sdSVG, portraitSVG, mascotSVG, faceOf, drawingOf, drawingsOf, pickDrawing, lookArt, cellFor, ART, LOOKS, CUES, BONDS, MASCOT, FADE_MS, IMG_V };

  /* ---------------- the touch spots (건드리기): where on the drawing a press lands ----------------
   * Shapes are tried in order and the first that holds the point wins. A shape is any of: e [cx, cy, rx, ry] (an
   * ellipse), box [x0, y0, x1, y1], poly (the point is inside), near [[x, y]…] with d (within d of one of them); all the
   * tests a shape has must hold. The mascot's shapes are in its viewBox (0 0 160 132); the humanoid's are in the
   * pixels of one cell of odcs/web/img/<gender>-faces.webp (ART[g].cell; the cell is drawn 120 wide at the top of the
   * viewBox), laid on its drawings (every cell of a sheet frames the head the same way). A point on none of them is off the avatar (null). The spot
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
      { r: 'cheek', e: [77, 124, 10, 8] }, { r: 'cheek', e: [125, 126, 9, 8] },
      { r: 'face', e: [98, 112, 38, 42] },
      { r: 'head', e: [100, 40, 38, 18] },
      { r: 'torso', box: [55, 172, 150, 207] },
      { r: 'shoulder', box: [0, 160, 55, 207] }, { r: 'shoulder', box: [150, 165, 168, 207] }, { r: 'shoulder', box: [55, 150, 150, 172] },
      { r: 'hair', e: [98, 80, 58, 74] }, { r: 'hair', box: [0, 10, 62, 160] },
    ],
    male: [
      { r: 'cheek', e: [70, 127, 9, 8] }, { r: 'cheek', e: [120, 125, 9, 8] },
      { r: 'face', e: [93, 123, 37, 40] },
      { r: 'head', e: [84, 34, 40, 18] },
      { r: 'torso', box: [60, 177, 153, 211] },
      { r: 'shoulder', box: [0, 158, 60, 211] }, { r: 'shoulder', box: [153, 158, 179, 211] }, { r: 'shoulder', box: [60, 162, 153, 177] },
      { r: 'hair', e: [90, 75, 76, 66] },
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
  function regionAt(kind, gender, x, y, look, drawing) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    const L = kind === 'human' && lookArt(gender, look);
    if (L) { // the street / pastel looks: the spots of the drawing shown, in its own pixels
      const d = drawing == null ? 'stand' : String(drawing);
      let list = L.spots.bust;
      if (d === 'sd') list = L.spots.sd; // the SD drawing's viewBox is its own pixels
      else if (d === 'stand') { const H = lookH(L), k = H / L.stand[1]; x = (x - (VIEW - L.stand[0] * k) / 2) / k; y /= k; list = L.spots.stand; }
      else if (sceneOf(d) >= 0) { // a full-body scene: framed like the full body, its own spots
        if (!L.scene || !L.spots.scenes || !L.spots.scenes[sceneOf(d)]) return null;
        const H = lookH(L), k = H / L.scene[1]; x = (x - (VIEW - L.scene[0] * k) / 2) / k; y /= k; list = L.spots.scenes[sceneOf(d)];
      }
      else { const k = VIEW / L.bust[0]; x /= k; y /= k; }
      for (const sp of list) if (holds(sp, x, y)) return sp.r;
      return null;
    }
    const list = kind === 'human' ? SPOTS[gender === 'male' ? 'male' : 'female'] : SPOTS.mascot;
    if (kind === 'human') { const k = VIEW / artOf(gender).cell[0]; x /= k; y /= k; } // the cell's own pixels
    for (const sp of list) if (holds(sp, x, y)) return sp.r;
    return null;
  }
  /** a press on the page -> the spot under it: the point is taken into the drawing's own units (the .rb group) */
  function regionAtClient(wrap, cx, cy, kind, gender) {
    const svg = wrap && wrap.querySelector && wrap.querySelector('svg.odcs-av');
    if (!svg) return null;
    const g = svg.querySelector('.rb') || svg;
    let p = null;
    try {
      const m = g.getScreenCTM().inverse();
      p = { x: m.a * cx + m.c * cy + m.e, y: m.b * cx + m.d * cy + m.f };
    } catch (e) { // no geometry: the box of the drawing
      const r = svg.getBoundingClientRect(), vb = (svg.getAttribute('viewBox') || '0 0 1 1').split(/\s+/).map(Number), k = Math.min(r.width / vb[2], r.height / vb[3]) || 1;
      p = { x: vb[0] + (cx - r.left - (r.width - vb[2] * k) / 2) / k, y: vb[1] + (cy - r.top - (r.height - vb[3] * k) / 2) / k };
    }
    // the look and the drawing on top (the one a fade brings in) say which spots apply
    const look = svg.getAttribute ? svg.getAttribute('data-look') : null, cells = look && svg.querySelectorAll ? svg.querySelectorAll('svg.cell') : [];
    const top = cells.length ? cells[cells.length - 1] : null, d = top ? (top.dataset ? top.dataset.i : top.getAttribute('data-i')) : null;
    return regionAt(kind, gender, p.x, p.y, look, d);
  }
  root.SBOdcsAvatar.regionAt = regionAt;
  root.SBOdcsAvatar.regionAtClient = regionAtClient;
  root.SBOdcsAvatar.SPOTS = SPOTS;
})(typeof self !== 'undefined' ? self : this);
