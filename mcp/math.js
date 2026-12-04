/*
 * Text and math rendering for the MCP server, without a browser canvas.
 * Uses the pad's calculator (client/calc.js: parser, evaluator, Simpson integration) so results match the pad,
 * the stroke font for glyphs and shared/raster.js for antialiased ink.
 *
 *   textStrokes(text, x, y, size, align)        -> { polys, width, height, missing }   (canvas px)
 *   renderGraph(w, h, o)                        -> { raster, integral, yr }            (same look as the pad's graph tool)
 */
'use strict';
require('../client/calc.js');
const Calc = globalThis.SBCalc;
const core = require('../shared/core.js');
const raster = require('../shared/raster.js');
const font = require('../shared/strokefont.js');

/** Pen radius that suits a font size (about the stroke weight of a regular sans face). */
const textRadius = (size, bold) => Math.max(0.5, size * (bold ? 0.062 : 0.048));

function textStrokes(text, x, y, size, align) {
  return font.layout(text, { size, x, y, align });
}

function paintStroke(dst, polys, r, color, alpha) {
  if (!polys.length) return;
  const st = raster.strokeRaster(polys, r, 0, color, dst.w, dst.h);
  if (st) core.blitOver(dst, raster.fade(st.raster, alpha == null ? 1 : alpha), st.x, st.y);
}
/** ha: left|center|right of x; va: top|middle of y. */
function paintText(dst, str, x, y, size, color, ha, va, bold, alpha) {
  const probe = font.layout(str, { size });
  const ox = ha === 'center' ? x - probe.width / 2 : ha === 'right' ? x - probe.width : x;
  const oy = va === 'middle' ? y - size * 0.5 : y - size * 0.1;
  paintStroke(dst, font.layout(str, { size, x: ox, y: oy }).polys, textRadius(size, bold), color, alpha);
}

/**
 * Graph of f(x) on a w x h raster (translucent white card, grid, axes, tick labels, optional shaded integral, curve, caption).
 * o: { expr, angle: 'rad'|'deg', xr: [a, b], yr: [a, b] | null (auto), integ: [a, b] | null, color }
 */
function renderGraph(w, h, o) {
  const f = Calc.compile(o.expr, { angle: o.angle });
  const [x0, x1] = o.xr;
  const N = Math.max(200, Math.min(4000, w * 2));
  const xs = [], ys = [];
  for (let i = 0; i <= N; i++) { const x = x0 + (x1 - x0) * i / N; let y; try { y = f(x); } catch (e) { y = NaN; } xs.push(x); ys.push(y); }
  let y0, y1;
  if (o.yr) [y0, y1] = o.yr;
  else {
    const fin = ys.filter(isFinite).sort((a, b) => a - b);
    if (!fin.length) { y0 = -1; y1 = 1; } else { y0 = fin[Math.floor(fin.length * 0.02)]; y1 = fin[Math.floor(fin.length * 0.98)]; }
    if (y0 > 0) y0 = Math.min(0, y0);
    if (y1 < 0) y1 = Math.max(0, y1);
    if (y1 - y0 < 1e-9) { y0 -= 1; y1 += 1; }
    const m = (y1 - y0) * 0.08; y0 -= m; y1 += m;
  }
  const PX = x => (x - x0) / (x1 - x0) * w, PY = y => h - (y - y0) / (y1 - y0) * h;
  const u = Math.max(1, Math.min(w, h) / 300);
  const out = raster.blank(w, h);
  for (let i = 0; i < out.data.length; i += 4) { out.data[i] = out.data[i + 1] = out.data[i + 2] = 255; out.data[i + 3] = 235; }

  const step = v => { const r = Math.pow(10, Math.floor(Math.log10(v / 8))); for (const m of [1, 2, 5, 10]) if (v / (r * m) <= 10) return r * m; return r * 10; };
  const sx = step(x1 - x0), sy = step(y1 - y0);
  const ticksX = [], ticksY = [];
  for (let x = Math.ceil(x0 / sx) * sx; x <= x1; x += sx) ticksX.push(x);
  for (let y = Math.ceil(y0 / sy) * sy; y <= y1; y += sy) ticksY.push(y);
  // grid
  paintStroke(out, ticksX.map(x => [[PX(x), 0], [PX(x), h]]).concat(ticksY.map(y => [[0, PY(y)], [w, PY(y)]])), u / 2, '#000000', 0.08);
  // axes + tick labels
  const ax = Math.min(Math.max(PY(0), 0), h), ay = Math.min(Math.max(PX(0), 0), w);
  paintStroke(out, [[[0, ax], [w, ax]], [[ay, 0], [ay, h]]], 0.6 * u, '#000000', 0.55);
  const ls = 10 * u;
  for (const x of ticksX) if (Math.abs(x) > sx / 2) paintText(out, Calc.fmt(+x.toPrecision(6)), PX(x), Math.min(ax + 3 * u, h - 12 * u), ls, '#000000', 'center', 'top', false, 0.6);
  for (const y of ticksY) if (Math.abs(y) > sy / 2) paintText(out, Calc.fmt(+y.toPrecision(6)), Math.max(ay - 3 * u, 28 * u), PY(y), ls, '#000000', 'right', 'middle', false, 0.6);
  // integral shading
  let integral = null;
  if (o.integ) {
    const [a, b] = o.integ;
    integral = Calc.integrate(f, a, b);
    const poly = [[PX(a), PY(0)]], M = 400;
    for (let i = 0; i <= M; i++) {
      const x = a + (b - a) * i / M; let y; try { y = f(x); } catch (e) { y = 0; }
      if (!isFinite(y)) y = 0;
      poly.push([PX(x), PY(Math.max(Math.min(y, y1 + (y1 - y0)), y0 - (y1 - y0)))]);
    }
    poly.push([PX(b), PY(0)]);
    core.blitOver(out, raster.fillPolygon(poly, '#3d6df2', w, h, 0.28), 0, 0);
  }
  // curve, broken at gaps and jumps (poles)
  const polys = []; let cur = null;
  for (let i = 0; i <= N; i++) {
    const y = ys[i];
    if (!isFinite(y) || y < y0 - (y1 - y0) * 4 || y > y1 + (y1 - y0) * 4) { cur = null; continue; }
    if (cur && i && Math.abs(y - ys[i - 1]) > (y1 - y0) * 2) cur = null;
    if (!cur) { cur = []; polys.push(cur); }
    cur.push([PX(xs[i]), PY(y)]);
  }
  paintStroke(out, polys, u, o.color || '#d6336c');
  paintText(out, 'f(x) = ' + o.expr, 6 * u, 6 * u, 12 * u, '#111111', 'left', 'top', true);
  if (integral != null) paintText(out, `∫[${Calc.fmt(o.integ[0])}, ${Calc.fmt(o.integ[1])}] f dx = ${Calc.fmt(integral)}`, 6 * u, 22 * u, 12 * u, '#111111', 'left', 'top', true);
  return { raster: out, integral, yr: [y0, y1] };
}

module.exports = { Calc, textStrokes, textRadius, renderGraph, PRESETS: Calc.PRESETS };
