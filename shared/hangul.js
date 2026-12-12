/*
 * sboard Hangul vector font and jamo-decomposing IME (MCP).
 *
 * Segmentation ("분절") — turns a syllable printed in an ordinary font into jamo + placement:
 *   1. every compatibility jamo (ㄱ…ㅣ, 51) is printed alone in the font once and kept as a template image;
 *   2. the syllable is printed into the font's square frame (N x N px) and cut into tokens:
 *        9 rows x 3 columns; rows 1-3 and 7-9 merged per column; row 5 merged across, then halved left / right.
 *        That makes 14 tokens (the spec's summary line says 13 / middle 4-10, which predates the halving):
 *          ┌───┬───┬───┐ rows 1-3   tokens  1   2   3
 *          ├───┼───┼───┤ row 4              4   5   6
 *          ├───┴─┬─┴───┤ row 5                7 | 8
 *          ├───┬─┴─┬───┤ row 6              9  10  11
 *          ├───┼───┼───┤ rows 7-9          12  13  14
 *          └───┴───┴───┘
 *   3. every connected combination of 2+ adjacent tokens is a candidate; its ink (the strokes, i.e. connected ink
 *      components, that lie mostly inside it) is fitted to the templates; the best fit at or above the threshold
 *      becomes a part (jamo, role, tokens, box, score) and its tokens and strokes are taken out; repeat.
 *      By default the candidates are the syllable's own jamo (Unicode decomposition: the image decides where each
 *      sits); blind mode tries all 51. A compound jamo that does not fit as a whole is tried as its pieces.
 *      A jamo that still does not fit is placed by the default layout (matched: false).
 * Composition ("조합") — draws each part's jamo from the single-stroke jamo font into its box:
 *   compose(items, { size, x, y }) -> { polys, width, height, missing }
 *
 *   decompose(ch) -> { cho, jung, jong } (compatibility jamo; jong '' when none) | null
 *   createSegmenter(font, { N, threshold }) -> { segment(ch, { blind, threshold }), frame, templates }
 *        font: an SBTtf font (shared/ttf.js)
 *   defaultLayout(ch) -> glyph structure from the default layout (no font needed)
 *   glyphPolys(jamo) -> polylines in a 0..10 box, JAMO (the 51 jamo), TOKENS (14 rects: [row0, rows, x0, w] in 9 rows x 6 sixths)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./ttf.js'), require('./strokefont.js'));
  else root.SBHangul = factory(root.SBTtf, root.SBFont);
})(typeof self !== 'undefined' ? self : this, function (Ttf, SBFont) {
  'use strict';

  /* ---------------- jamo ---------------- */
  const CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
  const JUNG = 'ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ';
  const JONG = ['', ...'ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ'];
  const JAMO = [...'ㄱㄲㄳㄴㄵㄶㄷㄸㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅃㅄㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ'];
  const VOWELS = new Set(JUNG);
  /** compound jamo -> pieces (side by side for consonants, horizontal + vertical for vowels) */
  const PIECES = {
    'ㄲ': 'ㄱㄱ', 'ㄸ': 'ㄷㄷ', 'ㅃ': 'ㅂㅂ', 'ㅆ': 'ㅅㅅ', 'ㅉ': 'ㅈㅈ',
    'ㄳ': 'ㄱㅅ', 'ㄵ': 'ㄴㅈ', 'ㄶ': 'ㄴㅎ', 'ㄺ': 'ㄹㄱ', 'ㄻ': 'ㄹㅁ', 'ㄼ': 'ㄹㅂ', 'ㄽ': 'ㄹㅅ', 'ㄾ': 'ㄹㅌ', 'ㄿ': 'ㄹㅍ', 'ㅀ': 'ㄹㅎ', 'ㅄ': 'ㅂㅅ',
    'ㅘ': 'ㅗㅏ', 'ㅙ': 'ㅗㅐ', 'ㅚ': 'ㅗㅣ', 'ㅝ': 'ㅜㅓ', 'ㅞ': 'ㅜㅔ', 'ㅟ': 'ㅜㅣ', 'ㅢ': 'ㅡㅣ',
  };
  const isSyllable = ch => { const c = ch.codePointAt(0); return c >= 0xac00 && c <= 0xd7a3; };
  const isJamo = ch => JAMO.includes(ch);
  function decompose(ch) {
    if (!ch || !isSyllable(ch)) return null;
    const s = ch.codePointAt(0) - 0xac00;
    return { cho: CHO[Math.floor(s / 588)], jung: JUNG[Math.floor(s % 588 / 28)], jong: JONG[s % 28] };
  }
  const vowelClass = v => 'ㅗㅛㅜㅠㅡ'.includes(v) ? 'H' : 'ㅘㅙㅚㅝㅞㅟㅢ'.includes(v) ? 'M' : 'V';

  /* ---------------- tokens ---------------- */
  // [row0, rows, x0, w]: rows of the 9-row grid, x in sixths of the width (a column is 2 sixths, half a row is 3)
  const TOKENS = [null, [0, 3, 0, 2], [0, 3, 2, 2], [0, 3, 4, 2], [3, 1, 0, 2], [3, 1, 2, 2], [3, 1, 4, 2], [4, 1, 0, 3], [4, 1, 3, 3],
    [5, 1, 0, 2], [5, 1, 2, 2], [5, 1, 4, 2], [6, 3, 0, 2], [6, 3, 2, 2], [6, 3, 4, 2]];
  const NT = TOKENS.length - 1, ALL = (1 << NT + 1) - 2;
  const ADJ = TOKENS.map((a, i) => {
    if (!a) return 0;
    let m = 0;
    TOKENS.forEach((b, j) => {
      if (!b || i === j) return;
      const rowTouch = a[0] + a[1] === b[0] || b[0] + b[1] === a[0], colOverlap = Math.min(a[2] + a[3], b[2] + b[3]) - Math.max(a[2], b[2]) > 0;
      const colTouch = a[2] + a[3] === b[2] || b[2] + b[3] === a[2], rowOverlap = Math.min(a[0] + a[1], b[0] + b[1]) - Math.max(a[0], b[0]) > 0;
      if (rowTouch && colOverlap || colTouch && rowOverlap) m |= 1 << j;
    });
    return m;
  });
  const tokensOf = mask => { const t = []; for (let i = 1; i <= NT; i++) if (mask & 1 << i) t.push(i); return t; };
  /** all connected combinations of 2+ adjacent tokens, as bit masks (bit i = token i) */
  const GROUPS = (() => {
    const out = [];
    for (let m = 1; m < 1 << NT; m++) {
      const mask = m << 1, t = tokensOf(mask);
      if (t.length < 2) continue;
      let seen = 1 << t[0], grow = true;
      while (grow) { grow = false; for (const i of t) if (seen & 1 << i) { const nx = (seen | ADJ[i]) & mask; if (nx !== seen) { seen = nx; grow = true; } } }
      if (seen === mask) out.push(mask);
    }
    return out;
  })();
  /** token of pixel (x, y) in an N x N frame */
  function tokenAt(x, y, N) {
    const r = Math.min(8, Math.floor(y * 9 / N)), c = Math.min(2, Math.floor(x * 3 / N));
    if (r < 3) return 1 + c;
    if (r === 3) return 4 + c;
    if (r === 4) return x * 2 < N ? 7 : 8;
    if (r === 5) return 9 + c;
    return 12 + c;
  }

  /* ---------------- default layout (boxes in the 0..1 frame) ---------------- */
  const LAYOUT = {
    V: { cho: [0.06, 0.12, 0.58, 0.88], jung: [0.66, 0.03, 0.94, 0.97] },
    VF: { cho: [0.06, 0.06, 0.58, 0.52], jung: [0.66, 0.02, 0.94, 0.62], jong: [0.14, 0.68, 0.86, 0.97] },
    H: { cho: [0.22, 0.05, 0.78, 0.5], jung: [0.05, 0.56, 0.95, 0.9] },
    HF: { cho: [0.24, 0.02, 0.76, 0.34], jung: [0.05, 0.38, 0.95, 0.62], jong: [0.18, 0.68, 0.82, 0.97] },
    M: { cho: [0.08, 0.06, 0.58, 0.46], jung: [0.03, 0.02, 0.96, 0.95] },
    MF: { cho: [0.08, 0.03, 0.56, 0.3], jung: [0.03, 0.02, 0.96, 0.62], jong: [0.16, 0.7, 0.84, 0.97] },
  };
  const ROLE_OF = { cho: 'initial', jung: 'medial', jong: 'final' };
  function defaultBox(d, key) { return LAYOUT[vowelClass(d.jung) + (d.jong ? 'F' : '')][key].slice(); }
  function defaultLayout(ch) {
    if (isJamo(ch)) return { char: ch, parts: [{ jamo: ch, role: VOWELS.has(ch) ? 'medial' : 'initial', box: [0.1, 0.05, 0.9, 0.95], matched: false }], complete: false, source: 'layout' };
    const d = decompose(ch);
    if (!d) return null;
    const parts = ['cho', 'jung', 'jong'].filter(k => d[k]).map(k => ({ jamo: d[k], role: ROLE_OF[k], box: defaultBox(d, k), matched: false }));
    return { char: ch, parts, complete: false, source: 'layout' };
  }

  /* ---------------- segmentation ---------------- */
  const REF = '갊뷁쀍힣똠앎꿿뾟';
  function createSegmenter(font, opts) {
    opts = opts || {};
    const N = opts.N || 90, THRESHOLD = opts.threshold != null ? opts.threshold : 0.75, INSIDE = 0.4;
    // the frame: the square around the ink of a few full syllables, so every syllable sits where the font puts it
    let fx0 = Infinity, fy0 = Infinity, fx1 = -Infinity, fy1 = -Infinity;
    for (const ch of REF) for (const ct of font.outline(ch.codePointAt(0)) || []) for (const [x, y] of ct) { fx0 = Math.min(fx0, x); fx1 = Math.max(fx1, x); fy0 = Math.min(fy0, y); fy1 = Math.max(fy1, y); }
    if (!isFinite(fx0)) throw new Error('the font has no Hangul syllables');
    const side = Math.max(fx1 - fx0, fy1 - fy0) * 1.03, cx = (fx0 + fx1) / 2, cy = (fy0 + fy1) / 2;
    const frame = { x0: cx - side / 2, y1: cy + side / 2, side };
    const tf = { s: N / side, ox: -(cx - side / 2) * (N / side), oy: (cy + side / 2) * (N / side) };

    // templates: each jamo printed alone, cropped to its ink, longer side 60 px (more variants are added below)
    const templates = {};
    const toTemplate = (bits, w, h, src) => ({ w, h, bits, ar: w / h, src });
    for (const j of JAMO) {
      const ol = font.outline(j.codePointAt(0));
      if (!ol || !ol.length) continue;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const ct of ol) for (const [x, y] of ct) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
      const s = 60 / Math.max(x1 - x0, y1 - y0), w = Math.max(1, Math.ceil((x1 - x0) * s)), h = Math.max(1, Math.ceil((y1 - y0) * s));
      const cov = Ttf.rasterize(ol, { s, ox: -x0 * s, oy: y1 * s }, w, h);
      const bits = new Uint8Array(w * h); for (let i = 0; i < bits.length; i++) bits[i] = cov[i] >= 0.5 ? 1 : 0;
      templates[j] = [toTemplate(bits, w, h, j)];
    }
    if (Object.keys(templates).length < 40) throw new Error('the font lacks Hangul compatibility jamo (U+3131-U+3163)');

    function render(ch) {
      const cov = Ttf.rasterize(font.outline(ch.codePointAt(0)), tf, N, N), bits = new Uint8Array(N * N);
      for (let i = 0; i < bits.length; i++) bits[i] = cov[i] >= 0.5 ? 1 : 0;
      return bits;
    }
    /** 8-connected ink components with their pixel count per token */
    function components(bits) {
      const lab = new Int32Array(N * N).fill(-1), comps = [];
      for (let i = 0; i < N * N; i++) {
        if (!bits[i] || lab[i] >= 0) continue;
        const id = comps.length, px = [], stack = [i]; lab[i] = id;
        while (stack.length) {
          const p = stack.pop(); px.push(p);
          const x = p % N, y = (p - x) / N;
          for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx, ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= N || ny >= N) continue;
            const q = ny * N + nx;
            if (bits[q] && lab[q] < 0) { lab[q] = id; stack.push(q); }
          }
        }
        if (px.length < 4) continue; // specks
        const per = new Array(NT + 1).fill(0);
        for (const p of px) per[tokenAt(p % N, Math.floor(p / N), N)]++;
        comps.push({ id: comps.length, px, n: px.length, per });
      }
      return comps;
    }
    /**
     * Soft Dice between ink pixels `px` and a jamo's template images, each stretched over the ink's box; compared at
     * most 32 px on a side with 1 px tolerance, aspect-penalised; the best variant counts.
     */
    const FIT = 32, prepCache = new WeakMap();
    function prep(px) {
      if (prepCache.has(px)) return prepCache.get(px);
      let x0 = N, y0 = N, x1 = -1, y1 = -1;
      for (const p of px) { const x = p % N, y = (p - x) / N; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      const bw = x1 - x0 + 1, bh = y1 - y0 + 1, k = Math.min(1, FIT / Math.max(bw, bh)), w = Math.max(1, Math.round(bw * k)), h = Math.max(1, Math.round(bh * k));
      const A = new Uint8Array(w * h);
      for (const p of px) { const x = p % N, y = (p - x) / N; A[Math.min(h - 1, Math.floor((y - y0) * k)) * w + Math.min(w - 1, Math.floor((x - x0) * k))] = 1; }
      let na = 0; for (const v of A) na += v;
      const r = { box: [x0, y0, x1 + 1, y1 + 1], ar: bw / bh, w, h, A, Ad: dilate(A, w, h), na };
      prepCache.set(px, r);
      return r;
    }
    function dilate(M, w, h) {
      const H1 = new Uint8Array(w * h), D = new Uint8Array(w * h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; H1[i] = M[i] | (x > 0 && M[i - 1]) | (x < w - 1 && M[i + 1]); }
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; D[i] = H1[i] | (y > 0 && H1[i - w]) | (y < h - 1 && H1[i + w]); }
      return D;
    }
    function fit(px, list) {
      const P = prep(px), { w, h, A, Ad, na } = P;
      let best = 0;
      for (const t of Array.isArray(list) ? list : [list]) {
        const f = Math.abs(Math.log(P.ar / t.ar));
        if (f > Math.log(4)) continue;
        // the template at this size (sizes are at most 32 x 32, so they repeat a lot)
        const key = w * 64 + h;
        let rs = t.sized && t.sized.get(key);
        if (!rs) {
          const B = new Uint8Array(w * h);
          for (let y = 0; y < h; y++) { const ty = Math.min(t.h - 1, Math.floor((y + 0.5) * t.h / h)); for (let x = 0; x < w; x++) B[y * w + x] = t.bits[ty * t.w + Math.min(t.w - 1, Math.floor((x + 0.5) * t.w / w))]; }
          let nb = 0; for (const v of B) nb += v;
          rs = { B, Bd: dilate(B, w, h), nb };
          (t.sized || (t.sized = new Map())).set(key, rs);
        }
        const { B, Bd, nb } = rs;
        let ha = 0, hb = 0;
        for (let i = 0; i < w * h; i++) { if (A[i] && Bd[i]) ha++; if (B[i] && Ad[i]) hb++; }
        const score = (na + nb ? (ha + hb) / (na + nb) : 0) * (1 - 0.12 * Math.max(0, f - Math.log(1.6)));
        if (score > best) best = score;
      }
      return { score: best, box: P.box };
    }

    /*
     * More template images: a font reshapes a jamo by where it sits (ㄱ in 가 slants, in 고 it is flat). Simple
     * syllables are printed whose other jamo are easy to tell (ㅏ ㅗ ㅜ ㅣ ㅡ ㅇ, each one stroke); what is left
     * after taking those out is kept as another image of the jamo. A syllable whose strokes do not come apart
     * cleanly is skipped.
     */
    const syl = (c, v, t) => String.fromCodePoint(0xac00 + (CHO.indexOf(c) * 21 + JUNG.indexOf(v)) * 28 + JONG.indexOf(t || ''));
    function variant(ch, known, target) {
      const cs = components(render(ch)), need = [...known], rest = [];
      for (const c of cs) {
        let bi = -1, bs = 0.88;
        need.forEach((j, i) => { const r = fit(c.px, templates[j][0]).score; if (r >= bs) { bs = r; bi = i; } });
        if (bi >= 0) need.splice(bi, 1); else rest.push(...c.px);
      }
      if (need.length || rest.length < 12) return;
      let x0 = N, y0 = N, x1 = -1, y1 = -1;
      for (const p of rest) { const x = p % N, y = (p - x) / N; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      const w = x1 - x0 + 1, h = y1 - y0 + 1, bits = new Uint8Array(w * h);
      for (const p of rest) { const x = p % N, y = (p - x) / N; bits[(y - y0) * w + x - x0] = 1; }
      templates[target].push(toTemplate(bits, w, h, ch));
    }
    if (opts.variants !== false) {
      for (const c of CHO) if (c !== 'ㅇ') {
        variant(syl(c, 'ㅏ'), ['ㅏ'], c); variant(syl(c, 'ㅣ'), ['ㅣ'], c); variant(syl(c, 'ㅗ'), ['ㅗ'], c); variant(syl(c, 'ㅜ'), ['ㅜ'], c);
        variant(syl(c, 'ㅏ', 'ㅇ'), ['ㅏ', 'ㅇ'], c); variant(syl(c, 'ㅗ', 'ㅇ'), ['ㅗ', 'ㅇ'], c); variant(syl(c, 'ㅘ'), ['ㅗ', 'ㅏ'], c); variant(syl(c, 'ㅢ'), ['ㅡ', 'ㅣ'], c);
      }
      for (const t of JONG) if (t && t !== 'ㅇ') { variant(syl('ㅇ', 'ㅏ', t), ['ㅇ', 'ㅏ'], t); variant(syl('ㅇ', 'ㅗ', t), ['ㅇ', 'ㅗ'], t); variant(syl('ㅇ', 'ㅘ', t), ['ㅇ', 'ㅗ', 'ㅏ'], t); }
      for (const v of JUNG) { variant(syl('ㅇ', v), ['ㅇ'], v); variant(syl('ㅇ', v, 'ㅇ'), ['ㅇ', 'ㅇ'], v); }
    }

    const cache = new Map();
    function segment(ch, o) {
      o = o || {};
      const threshold = o.threshold != null ? o.threshold : THRESHOLD, blind = !!o.blind;
      const key = ch + '|' + threshold + '|' + blind;
      if (cache.has(key)) return JSON.parse(JSON.stringify(cache.get(key)));
      const d = decompose(ch);
      if (!d && !isJamo(ch)) throw new Error(`"${ch}" is not a Hangul syllable or jamo`);
      if (!font.glyphIndex(ch.codePointAt(0))) throw new Error(`the font has no glyph for "${ch}"`);
      const bits = render(ch), comps = components(bits);
      const compOf = new Int32Array(N * N).fill(-1), tokOf = new Uint8Array(N * N);
      let total = 0;
      for (const c of comps) for (const p of c.px) { compOf[p] = c.id; tokOf[p] = tokenAt(p % N, (p - p % N) / N, N); total++; }
      const claimed = new Uint8Array(N * N);
      let freeTokens = ALL;
      const cellOf = p => compOf[p] * 16 + tokOf[p]; // ink cell = (stroke, token)
      /**
       * candidate ink for the free connected token groups, two kinds:
       *   strokes — the strokes (connected ink) lying at least 40 % inside the group, whole;
       *   region  — the unclaimed ink inside the group's tokens, as cut (for strokes of two jamo that touch).
       * Each distinct ink set keeps its best few token groups (least foreign ink, fewest tokens).
       */
      function candidates(withRegion) {
        const live = comps.filter(c => c.px.some(p => !claimed[p]));
        let inkTok = 0; const tokPx = Array.from({ length: NT + 1 }, () => []);
        for (const c of live) for (const p of c.px) if (!claimed[p]) { tokPx[tokOf[p]].push(p); inkTok |= 1 << tokOf[p]; }
        const strokes = new Map(), region = new Map();
        for (const g of GROUPS) {
          if ((g & freeTokens) !== g) continue;
          const n = tokensOf(g).length, inc = []; let imp = 0;
          for (const c of live) {
            if (c.px.some(p => claimed[p])) continue;
            let inside = 0; for (let t = 1; t <= NT; t++) if (g & 1 << t) inside += c.per[t];
            if (inside >= INSIDE * c.n) inc.push(c.id); else imp += inside;
          }
          if (inc.length) { const k = inc.join(','); if (!strokes.has(k)) strokes.set(k, { inc, masks: [] }); strokes.get(k).masks.push({ mask: g, imp, n }); }
          const ne = g & inkTok;
          if (withRegion && ne && (ne & ne - 1)) { if (!region.has(ne)) region.set(ne, { ne, masks: [] }); region.get(ne).masks.push({ mask: g, imp: 0, n }); }
        }
        const out = [];
        for (const c of strokes.values()) { const px = []; for (const id of c.inc) for (const p of comps[id].px) px.push(p); out.push({ kind: 'strokes', px, masks: c.masks }); }
        for (const c of region.values()) { const px = []; for (const t of tokensOf(c.ne)) for (const p of tokPx[t]) px.push(p); out.push({ kind: 'region', px, masks: c.masks }); }
        for (const c of out) {
          c.masks.sort((a, b) => a.imp - b.imp || a.n - b.n); c.masks.length = Math.min(c.masks.length, 3);
          c.cells = [...new Set(c.px.map(cellOf))];
          c.key = c.cells.slice().sort((a, b) => a - b).join(',');
        }
        const seen = new Set(); // the same ink by both kinds: keep one
        return out.filter(c => !seen.has(c.key) && seen.add(c.key));
      }
      const parts = [];
      const record = (w, c, mask, r) => {
        for (const p of c.px) claimed[p] = 1;
        freeTokens &= ~mask; w.done = true;
        const [x0, y0, x1, y1] = r.box;
        parts.push({ jamo: w.jamo, role: w.role, tokens: tokensOf(mask), box: [x0 / N, y0 / N, x1 / N, y1 / N].map(v => +v.toFixed(3)), score: +r.score.toFixed(3), matched: true, of: w.of });
      };
      /** hint mode: the best set of disjoint choices (tokens and ink cells) for the wanted jamo — most jamo placed, then
       *  the highest total fit plus ink covered (taking the best fit first can take tokens another jamo needs) */
      function search(want, withRegion) {
        const cands = candidates(withRegion), COVER = 0.5, opts = want.map(w => {
          const t = templates[w.jamo], list = [];
          // where the role usually sits (default layout): a jamo far from it is less likely (two ㄱ in 각)
          const exp = d && w.key ? defaultBox(d, w.key) : [0, 0, 1, 1], ex = (exp[0] + exp[2]) / 2, ey = (exp[1] + exp[3]) / 2;
          if (t) for (const c of cands) {
            const [x0, y0, x1, y1] = prep(c.px).box, dist = Math.hypot((x0 + x1) / 2 / N - ex, (y0 + y1) / 2 / N - ey);
            if (w.key && dist > 0.42) continue; // nowhere near where this role goes
            const r = fit(c.px, t);
            if (r.score < threshold) continue;
            list.push({ c, r, v: r.score + COVER * c.px.length / Math.max(1, total) - 0.5 * dist });
          }
          return list.sort((a, b) => b.r.score - a.r.score).slice(0, 20);
        });
        let best = { k: 0, v: -1, pick: [] };
        const cur = [], mark = new Uint8Array(comps.length * 16 + 16);
        (function dfs(i, toks, k, v) {
          if (i === want.length) { if (k > best.k || k === best.k && v > best.v) best = { k, v, pick: cur.slice() }; return; }
          if (k + want.length - i < best.k) return;
          for (const o of opts[i]) {
            if (o.c.cells.some(x => mark[x])) continue;
            for (const m of o.c.masks) {
              if (m.mask & toks) continue;
              cur.push({ w: want[i], o, m }); for (const x of o.c.cells) mark[x] = 1;
              dfs(i + 1, toks | m.mask, k + 1, v + o.v - 0.02 * m.imp / Math.max(1, o.c.px.length));
              for (const x of o.c.cells) mark[x] = 0; cur.pop();
            }
          }
          dfs(i + 1, toks, k, v);
        })(0, ~freeTokens & ALL, 0, 0);
        for (const p of best.pick) record(p.w, p.o.c, p.m.mask, p.o.r);
      }
      function take(withRegion) { // blind: the best fit (with a bonus for covering more ink) first, again and again
        for (;;) {
          let top = null;
          for (const c of candidates(withRegion)) {
            const cover = c.px.length / Math.max(1, total);
            for (const j of JAMO) {
              const t = templates[j]; if (!t) continue;
              const r = fit(c.px, t);
              if (r.score < threshold) continue;
              const rank = r.score + 0.25 * cover - 0.01 * c.masks[0].imp / Math.max(1, c.px.length);
              if (!top || rank > top.rank) top = { rank, c, w: { jamo: j }, r };
            }
          }
          if (!top) return;
          record(top.w, top.c, top.c.masks[0].mask, top.r);
        }
      }
      if (blind) { take(false); take(true); }
      else {
        const want = d ? ['cho', 'jung', 'jong'].filter(k => d[k]).map(k => ({ jamo: d[k], role: ROLE_OF[k], key: k })) : [{ jamo: ch, role: VOWELS.has(ch) ? 'medial' : 'initial' }];
        // strokes first; ink cut by tokens only for what is left (strokes of two jamo that touch)
        search(want, false);
        if (want.some(w => !w.done)) { // start over with both kinds
          claimed.fill(0); freeTokens = ALL; parts.length = 0; want.forEach(w => { w.done = false; });
          search(want, true);
        }
        // a compound that did not fit as a whole: try its pieces
        const pieces = [];
        for (const w of want) if (!w.done && PIECES[w.jamo]) for (const p of PIECES[w.jamo]) pieces.push({ jamo: p, role: w.role, of: w.jamo, parent: w });
        if (pieces.length) { for (const p of pieces) p.key = p.parent.key; search(pieces, false); if (pieces.some(p => !p.done)) search(pieces.filter(p => !p.done), true); }
        for (const w of want) {
          if (w.done) continue;
          const mine = pieces.filter(p => p.parent === w);
          if (mine.length && mine.every(p => p.done)) continue;
          // a compound fits only in part: the whole takes the default layout instead
          for (const p of mine.filter(q => q.done)) { const i = parts.findIndex(x => x.of === w.jamo && x.jamo === p.jamo && x.role === w.role); if (i >= 0) parts.splice(i, 1); }
          parts.push({ jamo: w.jamo, role: w.role, tokens: [], box: d ? defaultBox(d, w.key) : [0.1, 0.05, 0.9, 0.95], score: 0, matched: false });
        }
        const order = { initial: 0, medial: 1, final: 2 };
        parts.sort((a, b) => order[a.role] - order[b.role]);
      }
      if (blind) { // roles from the positions: vowels are medial, a consonant under the vowel is the final
        const v = parts.filter(p => VOWELS.has(p.jamo)), vb = v.length ? Math.max(...v.map(p => p.box[3])) : 1;
        for (const p of parts) p.role = VOWELS.has(p.jamo) ? 'medial' : p.box[1] >= vb - 0.12 && v.length ? 'final' : 'initial';
        const order = { initial: 0, medial: 1, final: 2 };
        parts.sort((a, b) => order[a.role] - order[b.role] || a.box[1] - b.box[1] || a.box[0] - b.box[0]);
      }
      for (const p of parts) if (!p.of) delete p.of;
      let left = 0; for (const c of comps) for (const p of c.px) if (!claimed[p]) left++;
      const out = { char: ch, parts, complete: parts.every(p => p.matched) && left <= 0.1 * total, unmatchedInk: +(left / Math.max(1, total)).toFixed(3), source: 'segment' };
      if (blind && d) out.expected = [d.cho, d.jung, d.jong].join('');
      cache.set(key, out);
      return JSON.parse(JSON.stringify(out));
    }
    /** the token map of a character: which token each part took (for a text picture) */
    function tokenMap(res) {
      const m = new Array(NT + 1).fill('·');
      for (const p of res.parts) for (const t of p.tokens || []) m[t] = p.jamo;
      return m;
    }
    return { segment, frame, templates, render, tokenMap, N, fit, components };
  }

  /* ---------------- the jamo vector font (0..10 box, y down) ---------------- */
  const V = {
    'ㄱ': ['0,0 10,0 10,10'], 'ㄴ': ['0,0 0,10 10,10'], 'ㄷ': ['10,0 0,0 0,10 10,10'], 'ㄹ': ['0,0 10,0 10,5 0,5 0,10 10,10'],
    'ㅁ': ['0,0 10,0 10,10 0,10 0,0'], 'ㅂ': ['0,0 0,10 10,10 10,0', '0,5 10,5'], 'ㅅ': ['5,0 0,10', '5,2.5 10,10'],
    'ㅇ': ['a:5,5,5,5,0,360'], 'ㅈ': ['0,0 10,0', '5,0 0,10', '5,3 10,10'], 'ㅊ': ['5,0 5,2', '0,2.5 10,2.5', '5,2.5 0,10', '5,5 10,10'],
    'ㅋ': ['0,0 10,0 10,10', '0,5 10,5'], 'ㅌ': ['10,0 0,0 0,10 10,10', '0,5 10,5'], 'ㅍ': ['0,0 10,0', '3,0 3,10', '7,0 7,10', '0,10 10,10'],
    'ㅎ': ['5,0 5,1.6', '0.5,2.6 9.5,2.6', 'a:5,6.9,3.4,3.1,0,360'],
    'ㅏ': ['0,0 0,10', '0,5 10,5'], 'ㅐ': ['0,0 0,10', '0,5 10,5', '10,0 10,10'], 'ㅑ': ['0,0 0,10', '0,3.5 10,3.5', '0,6.5 10,6.5'],
    'ㅒ': ['0,0 0,10', '0,3.5 10,3.5', '0,6.5 10,6.5', '10,0 10,10'], 'ㅓ': ['10,0 10,10', '0,5 10,5'], 'ㅔ': ['0,5 6,5', '6,0 6,10', '10,0 10,10'],
    'ㅕ': ['10,0 10,10', '0,3.5 10,3.5', '0,6.5 10,6.5'], 'ㅖ': ['0,3.5 6,3.5', '0,6.5 6,6.5', '6,0 6,10', '10,0 10,10'],
    'ㅗ': ['5,0 5,10', '0,10 10,10'], 'ㅛ': ['3.5,0 3.5,10', '6.5,0 6.5,10', '0,10 10,10'], 'ㅜ': ['0,0 10,0', '5,0 5,10'],
    'ㅠ': ['0,0 10,0', '3.5,0 3.5,10', '6.5,0 6.5,10'], 'ㅡ': ['0,5 10,5'], 'ㅣ': ['5,0 5,10'],
  };
  // where the pieces of a compound sit in its box
  const SUB = {
    pair: [[0, 0, 0.46, 1], [0.54, 0, 1, 1]],
    'ㅘ': [[0, 0.44, 0.7, 0.92], [0.74, 0, 1, 1]], 'ㅙ': [[0, 0.44, 0.64, 0.92], [0.68, 0, 1, 1]], 'ㅚ': [[0, 0.44, 0.74, 0.92], [0.86, 0, 0.94, 1]],
    'ㅝ': [[0, 0.46, 0.7, 0.88], [0.6, 0, 1, 1]], 'ㅞ': [[0, 0.46, 0.64, 0.88], [0.56, 0, 1, 1]], 'ㅟ': [[0, 0.46, 0.74, 0.88], [0.86, 0, 0.94, 1]],
    'ㅢ': [[0, 0.56, 0.74, 0.72], [0.86, 0, 0.94, 1]],
  };
  function parsePoly(s) {
    const pts = [];
    for (const tok of s.trim().split(/\s+/)) {
      if (tok.startsWith('a:')) {
        const [cx, cy, rx, ry, d0, d1] = tok.slice(2).split(',').map(Number), n = Math.max(12, Math.ceil(Math.abs(d1 - d0) / 10));
        for (let i = 0; i <= n; i++) { const t = (d0 + (d1 - d0) * i / n) * Math.PI / 180; pts.push([cx + rx * Math.cos(t), cy + ry * Math.sin(t)]); }
      } else pts.push(tok.split(',').map(Number));
    }
    return pts;
  }
  /** polylines of a jamo in the 0..10 box (compounds from their pieces) */
  function glyphPolys(j) {
    if (V[j]) return V[j].map(parsePoly);
    const pc = PIECES[j];
    if (!pc) return null;
    const boxes = SUB[j] || SUB.pair, out = [];
    [...pc].forEach((p, i) => { const b = boxes[i]; for (const pl of glyphPolys(p)) out.push(pl.map(([x, y]) => [b[0] * 10 + x * (b[2] - b[0]), b[1] * 10 + y * (b[3] - b[1])])); });
    return out;
  }

  /**
   * Draws glyph structures. items: [{ char, parts:[{ jamo, box:[x0,y0,x1,y1] (0..1) }] } | { char }] — an item without
   * parts is drawn from the stroke font (Latin, digits, symbols), ' ' advances, '\n' starts a new line.
   * o: { size (frame px, default 48), x, y (top-left), radius (pen) } -> { polys, width, height, missing }
   */
  function compose(items, o) {
    o = o || {};
    const S = o.size || 48, r = o.radius || Math.max(0.8, S / 24), gap = S * 0.06, lineH = S * 1.3;
    const ox = o.x || 0, oy = o.y || 0, polys = [], missing = new Set();
    let cx = 0, line = 0, maxW = 0;
    for (const it of items) {
      const ch = it.char;
      if (ch === '\n') { maxW = Math.max(maxW, cx - (cx ? gap : 0)); cx = 0; line++; continue; }
      const top = oy + line * lineH + (lineH - S) / 2;
      if (it.parts) {
        for (const p of it.parts) {
          const g = glyphPolys(p.jamo);
          if (!g) { missing.add(p.jamo); continue; }
          let [x0, y0, x1, y1] = p.box.map(v => v * S);
          // keep the pen inside the box; a box thinner than the pen collapses to its centre line
          if (x1 - x0 > 2.5 * r) { x0 += r; x1 -= r; } else { x0 = x1 = (x0 + x1) / 2; }
          if (y1 - y0 > 2.5 * r) { y0 += r; y1 -= r; } else { y0 = y1 = (y0 + y1) / 2; }
          for (const pl of g) polys.push(pl.map(([x, y]) => [ox + cx + x0 + x / 10 * (x1 - x0), top + y0 + y / 10 * (y1 - y0)]));
        }
        cx += S + gap;
      } else if (ch === ' ') cx += S * 0.4;
      else {
        const g = SBFont.glyph(ch), u = S * 0.72 / 6, base = top + S * 0.9;
        if (g.missing) missing.add(ch);
        for (const pl of g.polys) polys.push(pl.map(([x, y]) => [ox + cx + x * u, base - (6 - y) * u]));
        cx += g.adv * u + gap * 2;
      }
    }
    maxW = Math.max(maxW, cx - (cx ? gap : 0));
    return { polys, width: Math.ceil(maxW), height: Math.ceil((line + 1) * lineH), radius: r, missing: [...missing] };
  }

  return { decompose, isSyllable, isJamo, vowelClass, JAMO, PIECES, TOKENS, NT, GROUPS, tokenAt, createSegmenter, defaultLayout, glyphPolys, compose, LAYOUT };
});
