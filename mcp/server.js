#!/usr/bin/env node
/*
 * sboard MCP server — lets an LLM draw on and inspect an sboard canvas.
 * Speaks MCP (JSON-RPC 2.0, newline-delimited) over stdio; no dependencies.
 * It is a client of the sboard output server's HTTP API, so the pad, the display and the LLM share one history.
 *
 *   SB_URL=http://localhost:8080 node mcp/server.js
 *   SB_PASSWORD=...        password of the root instance when it is protected
 * The MCP client always acts as the root instance (it can flip the display and manage instances, roles and session mode).
 *   claude mcp add sboard -- node /path/to/sboardapp/mcp/server.js
 */
'use strict';
const zlib = require('zlib');
const readline = require('readline');
const core = require('../shared/core.js');
const raster = require('../shared/raster.js');
const math = require('./math.js');

const SB_URL = (process.env.SB_URL || 'http://localhost:8080').replace(/\/+$/, '');
const SB_PASSWORD = process.env.SB_PASSWORD || '';
let sessionCookie = '';
const SERVER_INFO = { name: 'sboard', version: '0.1.0' };
const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const log = (...a) => process.stderr.write('[sboard-mcp] ' + a.join(' ') + '\n');

class ToolError extends Error {}

/* ---------------- HTTP client for the output server ---------------- */
async function login() {
  const res = await fetch(SB_URL + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ instance: null, password: SB_PASSWORD }) });
  if (!res.ok) throw new ToolError(`login to the root instance failed: ${(await res.json().catch(() => ({}))).error || res.status}`);
  sessionCookie = (res.headers.get('set-cookie') || '').split(';')[0];
}
async function http(method, p, body, raw, retried) {
  let res;
  try {
    const headers = body ? { 'Content-Type': 'application/json' } : {};
    if (sessionCookie) headers.Cookie = sessionCookie;
    res = await fetch(SB_URL + p, { method, headers, body: body ? JSON.stringify(body) : undefined });
  } catch (e) {
    throw new ToolError(`cannot reach the sboard server at ${SB_URL} (${e.cause ? e.cause.code || e.cause.message : e.message}). Start it with "npm start".`);
  }
  if (res.status === 401 && !SB_PASSWORD) throw new ToolError('the root instance is password protected: set SB_PASSWORD for the MCP server');
  if (res.status === 401 && !retried) { await login(); return http(method, p, body, raw, true); }
  if (raw && res.ok) return res;
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch (e) { data = { error: text }; }
  if (!res.ok) { const err = new ToolError(data.error || `HTTP ${res.status}`); err.status = res.status; throw err; }
  return data;
}

/** Resolves the canvas id: given id (following migrations) -> the one on the display -> the newest. */
async function resolveCanvas(id) {
  if (!id) {
    const info = await http('GET', '/api/info');
    id = info.front && info.front.canvasId;
    if (!id) {
      const list = await http('GET', '/api/canvases');
      if (!list.length) throw new ToolError('there are no canvases yet; call sboard_create_canvas first');
      id = list[0].id;
    }
  }
  let payload = await http('GET', '/api/canvases/' + encodeURIComponent(id));
  for (let k = 0; payload.migratedTo && k < 8; k++) payload = await http('GET', '/api/canvases/' + encodeURIComponent(payload.migratedTo));
  const model = new core.CanvasModel(payload);
  return { id: payload.id, payload, model, state: model.current() };
}

/**
 * Commit entries built from the latest canvas state, retrying when the pad (or anyone) committed in between.
 * build(cv) -> { entries:[entry], cursor?:number, note?:string }   (entries empty + cursor = undo/redo)
 */
async function commitWith(canvasId, build) {
  for (let attempt = 0; ; attempt++) {
    const cv = await resolveCanvas(canvasId);
    const plan = build(cv);
    const keep = cv.model.cursor;
    const body = plan.entries.length
      ? { version: cv.model.version, keep, entries: plan.entries.map(core.formatEntry), cursor: keep + plan.entries.length }
      : { version: cv.model.version, keep: cv.model.length, entries: [], cursor: plan.cursor };
    try {
      const after = await http('POST', `/api/canvases/${encodeURIComponent(cv.id)}/commit`, body);
      return { cv, plan, after };
    } catch (e) {
      if (e.status === 409 && attempt < 3) continue;
      throw e;
    }
  }
}

/* ---------------- raster -> NEW entry ---------------- */
function newEntryFromRaster(id, x, y, r) {
  const raw = Buffer.from(r.data.buffer, r.data.byteOffset, r.data.byteLength);
  const bytes = core.blobPack(r.w, r.h, zlib.deflateSync(raw, { level: 6 }));
  return core.makeEntry(id, 'NEW', [x, y, r.w, r.h, 'b64:' + core.b64encode(bytes)]);
}

/**
 * Commit one new segment built from the latest state: make(cv) -> { x, y, raster } | null.
 * merge_into (id or #n) merges it into an existing segment (NEW + MRG). Returns { r, seg, box }.
 */
async function commitInk(canvas, make, mergeInto, prefix) {
  let seg, box;
  const r = await commitWith(canvas, cv => {
    const st = make(cv);
    if (!st) throw new ToolError('nothing lands inside the canvas (' + cv.model.width + 'x' + cv.model.height + ')');
    const id = core.randomId(prefix || 's'), es = [newEntryFromRaster(id, st.x, st.y, st.raster)];
    seg = mergeInto ? segRef(cv, mergeInto, 'merge_into') : id;
    if (mergeInto) es.push(core.makeEntry(seg, 'MRG', [id]));
    box = { x: st.x, y: st.y, w: st.raster.w, h: st.raster.h };
    return { entries: es };
  });
  return { r, seg, box };
}
const boxText = b => `x=${b.x} y=${b.y} w=${b.w} h=${b.h}`;
function range(v, name, opt) {
  if (v === undefined || v === null) return opt;
  if (!Array.isArray(v) || v.length !== 2 || !v.every(n => typeof n === 'number' && Number.isFinite(n)) || v[0] >= v[1]) throw new ToolError(`${name} must be [a, b] with a < b`);
  return [v[0], v[1]];
}

/* ---------------- argument checks ---------------- */
function num(v, name, opt) {
  if (v === undefined && opt !== undefined) return opt;
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new ToolError(`${name} must be a number`);
  return v;
}
function int(v, name, opt) { return Math.round(num(v, name, opt)); }
function points(list, name) {
  if (!Array.isArray(list) || !list.length) throw new ToolError(`${name} must be a non-empty array of [x, y] points`);
  return list.map((p, i) => {
    if (!Array.isArray(p) || p.length !== 2 || !p.every(v => typeof v === 'number' && Number.isFinite(v))) throw new ToolError(`${name}[${i}] must be [x, y]`);
    return [p[0], p[1]];
  });
}
function strokes(list) {
  if (!Array.isArray(list) || !list.length) throw new ToolError('strokes must be a non-empty array of polylines');
  if (list.length > 500) throw new ToolError('at most 500 strokes per call');
  const out = list.map((pl, i) => points(pl, `strokes[${i}]`));
  if (out.reduce((n, pl) => n + pl.length, 0) > 20000) throw new ToolError('at most 20000 points per call');
  return out;
}
function segRef(cv, id, name) {
  if (typeof id !== 'string' || !id) throw new ToolError(`${name} must be a segment id`);
  const m = /^#(\d+)$/.exec(id);
  if (m) { const s = cv.state.order[+m[1] - 1]; if (!s) throw new ToolError(`${name}: no segment ${id}`); return s; }
  if (!cv.state.segs[id]) throw new ToolError(`${name}: segment ${id} not found (call sboard_get_state)`);
  return id;
}

/* ---------------- descriptions of results ---------------- */
function segList(state) {
  return state.order.map((id, k) => { const g = state.segs[id]; return `#${k + 1} ${id}  x=${g.x} y=${g.y} w=${g.w} h=${g.h}`; });
}
function stateText(cv) {
  const m = cv.model, p = cv.payload;
  const lines = [
    `canvas ${cv.id}  ${m.width}x${m.height}  version ${m.version}  history cursor ${m.cursor}/${m.length}` +
      (m.cursor < m.length ? ` (${m.length - m.cursor} undone change(s) can be redone)` : '') +
      `  compactions ${m.compressCount}` + (p.migratedFrom ? `  (continued from ${p.migratedFrom})` : ''),
    `segments (bottom to top, ${cv.state.order.length}):`,
  ];
  const segs = segList(cv.state);
  lines.push(...(segs.length ? segs.map(s => '  ' + s) : ['  (empty canvas)']));
  return lines.join('\n');
}
function committed(r, extra) {
  const a = r.after;
  return `committed to ${a.id}: version ${a.version}, cursor ${a.cursor}/${a.backup.length + a.history.length}` +
    (a.id !== r.cv.id ? ` (history was full and the canvas continued as ${a.id})` : '') +
    (a.autoFlip === false ? '\nauto-flip is off, so the display was not updated; call sboard_flip to show it' : '') +
    (extra ? '\n' + extra : '');
}

/* ---------------- tools ---------------- */
const canvasProp = { type: 'string', description: 'Canvas id. Optional: defaults to the canvas on the display, else the newest one.' };
const pointSchema = { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 };
const polylineSchema = { type: 'array', items: pointSchema, minItems: 1 };
const colorProp = { type: 'string', description: `Ink color: #rrggbb or one of ${Object.keys(raster.NAMED_COLORS).join(', ')}. Default #111111.` };
const obj = (properties, required) => ({ type: 'object', properties, required: required || [], additionalProperties: false });

const scopeText = s => !s || !s.length ? 'no canvases' : s.indexOf('*') >= 0 ? 'all canvases' : s.join(', ');
const roleText = r => r ? `${r.preset ? r.preset + ': ' : ''}caps [${r.caps.join(', ')}] · ${scopeText(r.scope)}` : 'no role (nothing allowed)';
const instText = i => `${i.code}${i.name ? ` "${i.name}"` : ''}${i.protected ? ' [password]' : ''}` +
  (i.role !== undefined ? ` · ${roleText(i.role)}` : '') + (i.parent ? ` · parent ${i.parent}` : '');
/** The instance tree under the root (normal mode: a flat list with each instance's capabilities). */
function treeText(list, session) {
  if (!list.length) return 'root (no other instances)';
  if (!session) return 'root\n' + list.map(i => `  ${i.code}${i.name ? ` "${i.name}"` : ''} · caps [${i.caps.join(', ')}]`).join('\n');
  const kids = p => list.filter(i => (i.parent || null) === p);
  const out = ['root'];
  const walk = (p, depth) => { for (const i of kids(p)) { out.push('  '.repeat(depth) + instText(i).replace(/ · parent \S+$/, '')); walk(i.code, depth + 1); } };
  walk(null, 1);
  return out.join('\n');
}

const TOOLS = [
  {
    name: 'sboard_list_canvases',
    description: 'List the canvases stored on the sboard server (newest first) and which one is on the display.',
    inputSchema: obj({}),
    annotations: { readOnlyHint: true },
    async run() {
      const [list, info] = await Promise.all([http('GET', '/api/canvases'), http('GET', '/api/info')]);
      if (!list.length) return text('no canvases yet');
      const front = info.front && info.front.canvasId;
      return text(list.map(c => `${c.id}  ${c.width}x${c.height}  version ${c.version}  compactions ${c.compressCount}` +
        (c.id === front ? '  [on display]' : '') + (c.migratedTo ? `  (continued as ${c.migratedTo})` : '')).join('\n'));
    },
  },
  {
    name: 'sboard_create_canvas',
    description: 'Create a new empty canvas. Coordinates on a canvas are pixels with the origin at the top-left.',
    inputSchema: obj({
      id: { type: 'string', description: 'Optional id (letters, digits, _ and -). Generated when omitted.' },
      width: { type: 'integer', description: 'Width in px, 64-8192. Default 1600.' },
      height: { type: 'integer', description: 'Height in px, 64-8192. Default 1000.' },
    }),
    async run(a) {
      const p = await http('POST', '/api/canvases', { id: a.id, width: a.width, height: a.height });
      await http('POST', '/api/flip', { canvasId: p.id });
      return text(`created canvas ${p.id} (${p.width}x${p.height}) and put it on the display`);
    },
  },
  {
    name: 'sboard_get_state',
    description: 'Describe a canvas: size, version, history cursor, and every segment (id, position, size) in z-order. ' +
      'Segments are the movable pieces of the drawing; each draw call creates one.',
    inputSchema: obj({ canvas: canvasProp }),
    annotations: { readOnlyHint: true },
    async run(a) { return text(stateText(await resolveCanvas(a.canvas))); },
  },
  {
    name: 'sboard_render',
    description: 'Look at the canvas: returns a PNG image. With grid on (default), blue lines and labels mark canvas ' +
      'coordinates so you can read positions off the image; with boxes on, every segment gets a dashed outline labelled ' +
      '#n (its z-order number, also accepted wherever a segment id is expected). Call this before and after drawing.',
    inputSchema: obj({
      canvas: canvasProp,
      grid: { type: 'integer', description: 'Grid spacing in canvas px; 0 turns it off. Default 100.' },
      boxes: { type: 'boolean', description: 'Outline and number the segments. Default false.' },
      max_size: { type: 'integer', description: 'Longest edge of the image in px (the canvas is scaled down to fit). Default 1568.' },
      cursor: { type: 'integer', description: 'Render an earlier point of the history instead of the current state.' },
    }),
    annotations: { readOnlyHint: true },
    async run(a) {
      const cv = await resolveCanvas(a.canvas);
      const q = new URLSearchParams({ grid: String(int(a.grid, 'grid', 100)), boxes: a.boxes ? '1' : '0', max: String(int(a.max_size, 'max_size', 1568)) });
      if (a.cursor !== undefined) q.set('cursor', String(int(a.cursor, 'cursor')));
      const res = await http('GET', `/api/canvases/${encodeURIComponent(cv.id)}/render.png?${q}`, null, true);
      const png = Buffer.from(await res.arrayBuffer());
      const scale = +res.headers.get('x-sb-scale') || 1;
      const head = `canvas ${cv.id} ${cv.model.width}x${cv.model.height}, cursor ${res.headers.get('x-sb-cursor')}/${cv.model.length}` +
        (scale < 1 ? `, image scaled by ${scale.toFixed(3)} (grid labels are canvas coordinates)` : '');
      const segs = a.boxes ? '\n' + (segList(cv.state).join('\n') || '(no segments)') : '';
      return { content: [{ type: 'image', data: png.toString('base64'), mimeType: 'image/png' }, { type: 'text', text: head + segs }] };
    },
  },
  {
    name: 'sboard_draw',
    description: 'Draw freehand strokes. Each stroke is a polyline of [x, y] canvas points (a single point draws a dot); ' +
      'use many closely spaced points for curves. All strokes of one call become one new segment, recorded in the history ' +
      'as NEW (or NEW + MRG when merge_into is given) and committed to the output.',
    inputSchema: obj({
      canvas: canvasProp,
      strokes: { type: 'array', items: polylineSchema, minItems: 1, description: 'Polylines: [[[x,y],[x,y],...], ...]' },
      radius: { type: 'number', description: 'Pen radius in px (line width = 2 x radius). Default 2.' },
      inner_radius: { type: 'number', description: 'Hollow (di-radial) pen: pixels closer than this to the path stay empty, giving an outlined stroke. Default 0.' },
      color: colorProp,
      merge_into: { type: 'string', description: 'Merge the new ink into this existing segment instead of keeping it separate.' },
    }, ['strokes']),
    async run(a) {
      const polys = strokes(a.strokes);
      const rOut = num(a.radius, 'radius', 2), rIn = num(a.inner_radius, 'inner_radius', 0);
      if (rOut <= 0 || rOut > 500) throw new ToolError('radius must be in (0, 500]');
      raster.parseColor(a.color);
      const { r, seg } = await commitInk(a.canvas, cv => raster.strokeRaster(polys, rOut, rIn, a.color, cv.model.width, cv.model.height), a.merge_into);
      return text(committed(r, `ink is in segment ${seg}`));
    },
  },
  {
    name: 'sboard_draw_lines',
    description: 'The pad\'s line tool. src/dst mode: a straight line from every src point to every dst point (|src| x |dst| lines, ' +
      'e.g. one src and many dst = a fan, 2 src x 2 dst = a box with crossing diagonals). cont mode: one continuous line through ' +
      'the cont points in order (closed: true joins the last point back to the first, for polygons). Both may be given in one call; ' +
      'everything becomes one new segment.',
    inputSchema: obj({
      canvas: canvasProp,
      src: { type: 'array', items: pointSchema, minItems: 1, description: 'Source points (with dst).' },
      dst: { type: 'array', items: pointSchema, minItems: 1, description: 'Destination points (with src).' },
      cont: { type: 'array', items: pointSchema, minItems: 2, description: 'Points of one continuous line, in order.' },
      closed: { type: 'boolean', description: 'Close the cont line into a polygon. Default false.' },
      radius: { type: 'number', description: 'Pen radius in px. Default 2.' },
      color: colorProp,
      merge_into: { type: 'string', description: 'Merge the lines into this existing segment.' },
    }),
    async run(a) {
      const polys = [];
      if (a.src !== undefined || a.dst !== undefined) {
        const src = points(a.src, 'src'), dst = points(a.dst, 'dst');
        if (src.length * dst.length > 2000) throw new ToolError('at most 2000 lines per call');
        for (const p of src) for (const q of dst) polys.push([p, q]);
      }
      if (a.cont !== undefined) {
        const c = points(a.cont, 'cont');
        if (c.length < 2) throw new ToolError('cont needs at least 2 points');
        if (a.closed) c.push(c[0]);
        polys.push(c);
      }
      if (!polys.length) throw new ToolError('give src + dst, or cont');
      const n = polys.length - (a.cont !== undefined ? 1 : 0);
      const res = await TOOLS_BY_NAME.sboard_draw.run({ canvas: a.canvas, strokes: polys, radius: a.radius, color: a.color, merge_into: a.merge_into });
      res.content[0].text += `\n${n ? n + ' straight line(s)' : ''}${n && a.cont ? ' + ' : ''}${a.cont ? `a continuous ${a.closed ? 'closed ' : ''}line through ${a.cont.length} points` : ''}`;
      return res;
    },
  },
  {
    name: 'sboard_text',
    description: 'Write text, like the pad\'s text tool: (x, y) is the top-left of the text box, size is the font size in px ' +
      '(cap height is about 0.68 x size, each line is 1.35 x size tall). Drawn with a single-stroke font: printable ASCII and ' +
      'math symbols (π √ ∫ × ÷ · ± ≤ ≥ ≠ ≈ ° ∞ θ Δ → ² ³ ¹ ⁰ ⁿ); other characters (e.g. Hangul) appear as empty boxes. ' +
      'Use \\n for more lines. The text becomes one new segment unless merge_into is given.',
    inputSchema: obj({
      canvas: canvasProp,
      text: { type: 'string' },
      x: { type: 'number' }, y: { type: 'number' },
      size: { type: 'number', description: 'Font size in px, 6-400. Default 36 (the pad default).' },
      align: { type: 'string', enum: ['left', 'center', 'right'], description: 'Alignment of multi-line text inside its box. Default left.' },
      weight: { type: 'number', description: 'Pen radius in px. Default about size / 21.' },
      color: colorProp,
      merge_into: { type: 'string', description: 'Merge the text into this existing segment.' },
    }, ['text', 'x', 'y']),
    async run(a) {
      return placeText(a, a.text);
    },
  },
  {
    name: 'sboard_calc',
    description: 'The pad\'s engineering calculator. Evaluates an expression (no code execution): + - * / % ^ !, implicit ' +
      'multiplication (2pi, 3x), |x|, constants pi e tau phi, functions sin cos tan asin acos atan sinh cosh tanh asinh acosh atanh ' +
      'sqrt cbrt abs exp ln log(x[,base]) log10 log2 floor ceil round sign min max gamma fact ncr npr mod hypot atan2. ' +
      'Optionally writes the result (or "expression = result") on the canvas at place.',
    inputSchema: obj({
      expr: { type: 'string' },
      angle: { type: 'string', enum: ['rad', 'deg'], description: 'Unit for trig functions. Default rad.' },
      vars: { type: 'object', additionalProperties: { type: 'number' }, description: 'Extra variables, e.g. {"x": 2}.' },
      place: obj({ x: { type: 'number' }, y: { type: 'number' } }, ['x', 'y']),
      show: { type: 'string', enum: ['expression', 'result'], description: 'What to write when placing. Default expression ("expr = result").' },
      canvas: canvasProp,
      size: { type: 'number', description: 'Font size when placing. Default 36.' },
      color: colorProp,
      merge_into: { type: 'string' },
    }, ['expr']),
    async run(a) {
      if (typeof a.expr !== 'string' || !a.expr.trim()) throw new ToolError('expr must be a non-empty string');
      let v;
      try { v = math.Calc.evaluate(math.Calc.parse(a.expr), { angle: a.angle === 'deg' ? 'deg' : 'rad', vars: Object.assign({}, a.vars) }); }
      catch (e) { throw new ToolError('cannot evaluate: ' + e.message); }
      const result = math.Calc.fmt(v);
      if (!a.place) return text(`${a.expr} = ${result}`);
      const line = a.show === 'result' ? result : `${a.expr} = ${result}`;
      const res = await placeText(Object.assign({}, a, { x: a.place.x, y: a.place.y }), line);
      res.content[0].text = `${a.expr} = ${result}\n` + res.content[0].text;
      return res;
    },
  },
  {
    name: 'sboard_graph',
    description: 'The pad\'s graphing tool: plots y = f(x) into the box (x, y, w, h) as one new segment — a translucent white card ' +
      'with grid, axes, tick labels, the curve and the caption "f(x) = ...". With integrate: [a, b] the area under the curve is ' +
      'shaded and the integral (Simpson) is printed and returned. Same expression syntax as sboard_calc, with x as the variable.',
    inputSchema: obj({
      canvas: canvasProp,
      expr: { type: 'string', description: 'f(x), e.g. "sin(x)/x" or "x^3-3x".' },
      x: { type: 'number' }, y: { type: 'number' },
      w: { type: 'number', description: 'Width in px. Default 600.' }, h: { type: 'number', description: 'Height in px. Default 400.' },
      x_range: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2, description: '[a, b]. Default [-10, 10].' },
      y_range: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2, description: '[a, b]. Default: fit the curve.' },
      angle: { type: 'string', enum: ['rad', 'deg'] },
      integrate: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2, description: 'Shade and integrate over [a, b].' },
      color: { type: 'string', description: 'Curve color. Default #d6336c (as on the pad).' },
    }, ['expr', 'x', 'y']),
    async run(a) {
      if (typeof a.expr !== 'string' || !a.expr.trim()) throw new ToolError('expr must be a non-empty string');
      try { math.Calc.parse(a.expr); } catch (e) { throw new ToolError('bad expression: ' + e.message); }
      const gx = int(a.x, 'x'), gy = int(a.y, 'y'), w = int(a.w, 'w', 600), h = int(a.h, 'h', 400);
      if (w < 40 || h < 40 || w > 4096 || h > 4096) throw new ToolError('w and h must be 40-4096');
      const xr = range(a.x_range, 'x_range', [-10, 10]), yr = range(a.y_range, 'y_range', null);
      const integ = a.integrate === undefined ? null : range(a.integrate, 'integrate');
      raster.parseColor(a.color || '#d6336c');
      let info;
      const { r, seg, box } = await commitInk(a.canvas, cv => {
        const g = math.renderGraph(w, h, { expr: a.expr, angle: a.angle === 'deg' ? 'deg' : 'rad', xr, yr, integ, color: a.color || '#d6336c' });
        info = g;
        return clipToCanvas(g.raster, gx, gy, cv.model.width, cv.model.height);
      }, null, 'g');
      const fmt = math.Calc.fmt;
      return text(committed(r, `graph of f(x) = ${a.expr} is segment ${seg} (${boxText(box)}), x in [${xr.map(fmt).join(', ')}], ` +
        `y in [${info.yr.map(v => fmt(+v.toPrecision(6))).join(', ')}]` + (info.integral != null ? `\nintegral over [${integ.map(fmt).join(', ')}] = ${fmt(info.integral)}` : '')));
    },
  },
  {
    name: 'sboard_erase',
    description: 'Erase along strokes. Ink within radius of the path is cut out of the target segments (recorded as NEW + SUB ' +
      'per segment). Targets default to every segment the eraser touches.',
    inputSchema: obj({
      canvas: canvasProp,
      strokes: { type: 'array', items: polylineSchema, minItems: 1 },
      radius: { type: 'number', description: 'Eraser radius in px. Default 8.' },
      segments: { type: 'array', items: { type: 'string' }, description: 'Only erase from these segments (ids or #n).' },
    }, ['strokes']),
    async run(a) {
      const polys = strokes(a.strokes), rOut = num(a.radius, 'radius', 8);
      if (rOut <= 0 || rOut > 1000) throw new ToolError('radius must be in (0, 1000]');
      let hit;
      const r = await commitWith(a.canvas, cv => {
        const st = raster.strokeRaster(polys, rOut, 0, '#000000', cv.model.width, cv.model.height);
        if (!st) throw new ToolError('eraser path is outside the canvas');
        hit = a.segments ? a.segments.map((s, i) => segRef(cv, s, `segments[${i}]`))
          : core.segmentsIntersecting(cv.state, { x: st.x, y: st.y, w: st.raster.w, h: st.raster.h });
        if (!hit.length) throw new ToolError('nothing to erase there: no segment overlaps the eraser path');
        const es = [];
        for (const t of hit) { const id = core.randomId('e'); es.push(newEntryFromRaster(id, st.x, st.y, st.raster), core.makeEntry(t, 'SUB', [id])); }
        return { entries: es };
      });
      return text(committed(r, `erased from ${hit.join(', ')}`));
    },
  },
  {
    name: 'sboard_segment',
    description: 'Edit segments. op: delete (segment), move (segment to x,y = new top-left), resize (segment to w,h; ' +
      'top-left anchored, shrinking crops), duplicate (copy segment to x,y; returns the new id), merge (others into segment), ' +
      'subtract (cut the ink of others out of segment). merge and subtract consume the other segments.',
    inputSchema: obj({
      canvas: canvasProp,
      op: { type: 'string', enum: ['delete', 'move', 'resize', 'duplicate', 'merge', 'subtract'] },
      segment: { type: 'string', description: 'Segment id or #n from sboard_render boxes / sboard_get_state.' },
      x: { type: 'integer' }, y: { type: 'integer' }, w: { type: 'integer' }, h: { type: 'integer' },
      others: { type: 'array', items: { type: 'string' }, description: 'For merge / subtract.' },
    }, ['op', 'segment']),
    async run(a) {
      let note = '';
      const r = await commitWith(a.canvas, cv => {
        const seg = segRef(cv, a.segment, 'segment');
        switch (a.op) {
          case 'delete': note = `deleted ${seg}`; return { entries: [core.makeEntry(seg, 'DEL', [])] };
          case 'move': note = `moved ${seg}`; return { entries: [core.makeEntry(seg, 'POS', [int(a.x, 'x'), int(a.y, 'y')])] };
          case 'resize': note = `resized ${seg}`; return { entries: [core.makeEntry(seg, 'RSZ', [int(a.w, 'w'), int(a.h, 'h')])] };
          case 'duplicate': {
            const id = core.randomId('s'); note = `duplicated ${seg} as ${id}`;
            return { entries: [core.makeEntry(id, 'DUP', [seg, int(a.x, 'x'), int(a.y, 'y')])] };
          }
          case 'merge': case 'subtract': {
            if (!Array.isArray(a.others) || !a.others.length) throw new ToolError(`${a.op} needs others`);
            const os = a.others.map((s, i) => segRef(cv, s, `others[${i}]`));
            note = `${a.op === 'merge' ? 'merged' : 'subtracted'} ${os.join(', ')} ${a.op === 'merge' ? 'into' : 'from'} ${seg}`;
            return { entries: [core.makeEntry(seg, a.op === 'merge' ? 'MRG' : 'SUB', os)] };
          }
        }
        throw new ToolError('unknown op ' + a.op);
      });
      return text(committed(r, note));
    },
  },
  {
    name: 'sboard_history',
    description: 'Read the change history (newest last). Lines use the sboard format "<compactions>:<index> = <segment>+<OP>:<params>"; ' +
      'the marker shows the cursor (entries after it are undone).',
    inputSchema: obj({ canvas: canvasProp, last: { type: 'integer', description: 'How many entries to show. Default 30.' } }),
    annotations: { readOnlyHint: true },
    async run(a) {
      const cv = await resolveCanvas(a.canvas), m = cv.model, n = Math.max(1, Math.min(1024, int(a.last, 'last', 30)));
      const out = [`canvas ${cv.id}: ${m.length} entries (${m.backup.length} in the backup buffer), cursor ${m.cursor}`];
      for (let t = Math.max(0, m.length - n); t < m.length; t++) {
        if (t === m.cursor) out.push('---- cursor ----');
        const e = m.entryAt(t);
        out.push(`${t}${t < m.backup.length ? ' (backup)' : ''}  ${core.formatEntry(e).replace(/src:[nd][0-9a-f]+$/, 'src:…')}   # ${core.describeEntry(e)}`);
      }
      if (m.cursor === m.length) out.push('---- cursor ----');
      return text(out.join('\n'));
    },
  },
  {
    name: 'sboard_undo',
    description: 'Move the history cursor back (undo) or forward (redo) without branching. A later draw or edit discards the undone entries.',
    inputSchema: obj({
      canvas: canvasProp,
      steps: { type: 'integer', description: 'Negative = undo that many, positive = redo. Default -1.' },
      cursor: { type: 'integer', description: 'Absolute cursor instead of steps (0 = before the first entry).' },
    }),
    async run(a) {
      let from;
      const r = await commitWith(a.canvas, cv => {
        const m = cv.model; from = m.cursor;
        const to = a.cursor !== undefined ? int(a.cursor, 'cursor') : m.cursor + int(a.steps, 'steps', -1);
        return { entries: [], cursor: Math.max(0, Math.min(m.length, to)) };
      });
      return text(committed(r, `cursor ${from} -> ${r.after.cursor}`));
    },
  },
  {
    name: 'sboard_flip',
    description: 'Show the canvas on the output display now (commits already flip automatically while auto-flip is on).',
    inputSchema: obj({ canvas: canvasProp }),
    async run(a) {
      const cv = await resolveCanvas(a.canvas);
      const f = await http('POST', '/api/flip', { canvasId: cv.id });
      return text(`display now shows ${f.canvasId} at cursor ${f.cursor}`);
    },
  },
  /* ---- session mode: instance management (the MCP client always acts as the root instance) ---- */
  {
    name: 'sboard_session',
    description: 'Session mode (hierarchical operation) status and switch, plus the instance tree. ' +
      'In session mode roles (capabilities + canvas scope) replace per-instance capabilities, instances form a tree under the root, ' +
      'and snippets are stored per instance. You act as the root instance: parent of every instance, holding every capability.',
    inputSchema: obj({ mode: { type: 'string', enum: ['status', 'on', 'off'], description: 'status (default) shows the tree; on / off switches session mode.' } }),
    async run(a) {
      const mode = a.mode || 'status';
      if (mode !== 'status') await http('POST', '/api/settings', { sessionMode: mode === 'on' });
      const [me, list] = await Promise.all([http('GET', '/api/whoami'), http('GET', '/api/instances')]);
      return text(`session mode: ${me.sessionMode ? 'on' : 'off'}\n` + treeText(list, me.sessionMode));
    },
  },
  {
    name: 'sboard_instance',
    description: 'Manage one pad instance as the root. create (optionally under a parent and with a role), rename, end, ' +
      'and — session mode only — assign_role (a role preset id, or null to clear; masking never trims the root) and delegate (move it under another parent, or null = root only). ' +
      'Instances are addressed by their code (e.g. mango4821); their pad is <server>/<code>.',
    inputSchema: obj({
      action: { type: 'string', enum: ['create', 'rename', 'assign_role', 'delegate', 'end'] },
      code: { type: 'string', description: 'Instance code (all actions but create).' },
      name: { type: 'string', description: 'create / rename: display name (also the prefix of role presets the instance builds).' },
      parent: { type: ['string', 'null'], description: 'create / delegate (session mode): effective parent code; null = directly under the root.' },
      role: { type: ['string', 'null'], description: 'create / assign_role (session mode): role preset id, e.g. root_editor; null clears it.' },
    }, ['action']),
    async run(a) {
      const code = () => { if (!a.code) throw new ToolError(`${a.action} needs code`); return encodeURIComponent(a.code); };
      let i;
      switch (a.action) {
        case 'create': i = await http('POST', '/api/instances', { name: a.name, parent: a.parent || undefined, role: a.role || undefined }); break;
        case 'rename': i = await http('POST', `/api/instances/${code()}`, { name: a.name || '' }); break;
        case 'assign_role': i = await http('POST', `/api/instances/${code()}/role`, { role: a.role == null ? null : a.role }); break;
        case 'delegate': i = await http('POST', `/api/instances/${code()}/parent`, { parent: a.parent || null }); break;
        case 'end': await http('POST', `/api/instances/${code()}/term`, { force: true }); return text(`ended ${a.code}; its role space and snippet store are gone, its children now sit under the root`);
        default: throw new ToolError('unknown action: ' + a.action);
      }
      return text(`${a.action === 'create' ? 'created' : 'updated'} ${instText(i)}\npad: ${SB_URL}/${i.code}`);
    },
  },
  {
    name: 'sboard_role',
    description: 'Session-mode role presets. list: source role tags (cap:<capability>, canvas:<id>, canvas:*, saved presets). ' +
      'preview / build: start from an empty role space, merge commits of tags (add only), apply override {add, remove}; build saves it as root_<name>. ' +
      'delete: remove a preset (roles already assigned from it stay).',
    inputSchema: obj({
      action: { type: 'string', enum: ['list', 'preview', 'build', 'delete'] },
      name: { type: 'string', description: 'build: role name (letters, digits, -); delete: preset id.' },
      commits: { type: 'array', items: { type: 'array', items: { type: 'string' } }, description: 'preview / build: commits, each a list of tag ids, merged in order. E.g. [["cap:sync/read"], ["cap:sync/write", "canvas:c2612"]].' },
      override: obj({
        add: obj({ caps: { type: 'array', items: { type: 'string' } }, scope: { type: 'array', items: { type: 'string' } } }),
        remove: obj({ caps: { type: 'array', items: { type: 'string' } }, scope: { type: 'array', items: { type: 'string' } } }),
      }),
    }, ['action']),
    async run(a) {
      const body = () => ({ commits: a.commits || [], override: a.override || {} });
      switch (a.action) {
        case 'list': {
          const tags = await http('GET', '/api/roles');
          return text(tags.map(t => `${t.id}${t.kind === 'preset' ? `   ${roleText(t)}   (by ${t.creator})` : ''}`).join('\n'));
        }
        case 'preview': { const r = await http('POST', '/api/roles/preview', body()); return text('role: ' + roleText(r.role)); }
        case 'build': {
          if (!a.name) throw new ToolError('build needs name');
          const p = await http('POST', '/api/roles', Object.assign({ name: a.name }, body()));
          return text(`saved role ${p.id}: ${roleText(p)}`);
        }
        case 'delete':
          if (!a.name) throw new ToolError('delete needs name (the preset id)');
          await http('DELETE', '/api/roles/' + encodeURIComponent(a.name));
          return text(`deleted role ${a.name}`);
        default: throw new ToolError('unknown action: ' + a.action);
      }
    },
  },
];
const TOOLS_BY_NAME = Object.fromEntries(TOOLS.map(t => [t.name, t]));

async function placeText(a, str) {
  if (typeof str !== 'string' || !str.length) throw new ToolError('text must be a non-empty string');
  if (str.length > 4000) throw new ToolError('at most 4000 characters per call');
  const x = num(a.x, 'x'), y = num(a.y, 'y'), size = num(a.size, 'size', 36);
  if (size < 6 || size > 400) throw new ToolError('size must be 6-400');
  const rad = num(a.weight, 'weight', math.textRadius(size));
  if (rad <= 0 || rad > 100) throw new ToolError('weight must be in (0, 100]');
  raster.parseColor(a.color);
  const L = math.textStrokes(str, x, y, size, a.align);
  if (!L.polys.length) throw new ToolError('nothing to draw (only spaces?)');
  const { r, seg, box } = await commitInk(a.canvas, cv => raster.strokeRaster(L.polys, rad, 0, a.color, cv.model.width, cv.model.height), a.merge_into, 't');
  return text(committed(r, `text is in segment ${seg}; its ink spans ${boxText(box)} (text box ${L.width}x${L.height} at ${Math.round(x)},${Math.round(y)})` +
    (L.missing.length ? `\nnot in the stroke font, drawn as boxes: ${L.missing.join(' ')}` : '')));
}
/** Crop a raster placed at (x, y) to the canvas. */
function clipToCanvas(r, x, y, W, H) {
  const x0 = Math.max(0, x), y0 = Math.max(0, y), x1 = Math.min(W, x + r.w), y1 = Math.min(H, y + r.h);
  if (x1 <= x0 || y1 <= y0) return null;
  if (x0 === x && y0 === y && x1 - x0 === r.w && y1 - y0 === r.h) return { x, y, raster: r };
  const out = raster.blank(x1 - x0, y1 - y0);
  for (let row = 0; row < out.h; row++) {
    const s = ((row + y0 - y) * r.w + (x0 - x)) * 4;
    out.data.set(r.data.subarray(s, s + out.w * 4), row * out.w * 4);
  }
  return { x: x0, y: y0, raster: out };
}
function text(s) { return { content: [{ type: 'text', text: s }] }; }

const INSTRUCTIONS = 'sboard is a handwriting board. Coordinates are canvas pixels, origin top-left. ' +
  'Typical loop: sboard_render (grid on) to see the board, draw with sboard_draw / sboard_draw_lines / sboard_text / sboard_graph, ' +
  'then sboard_render again to check. sboard_calc evaluates math (and can write the result on the board). ' +
  'Every change is committed to a shared history that a human may also be editing; use sboard_undo to step back. ' +
  'You act as the root instance: sboard_session / sboard_instance / sboard_role manage pad instances, roles and session mode.';

/* ---------------- MCP / JSON-RPC over stdio ---------------- */
function reply(msg) { process.stdout.write(JSON.stringify(msg) + '\n'); }
async function handle(msg) {
  const { id, method, params } = msg;
  const isRequest = id !== undefined && id !== null;
  try {
    let result;
    switch (method) {
      case 'initialize': {
        const want = params && params.protocolVersion;
        result = { protocolVersion: PROTOCOLS.includes(want) ? want : PROTOCOLS[0], capabilities: { tools: {} }, serverInfo: SERVER_INFO, instructions: INSTRUCTIONS };
        break;
      }
      case 'ping': result = {}; break;
      case 'tools/list':
        result = { tools: TOOLS.map(t => Object.assign({ name: t.name, description: t.description, inputSchema: t.inputSchema }, t.annotations ? { annotations: t.annotations } : {})) };
        break;
      case 'tools/call': {
        const tool = TOOLS_BY_NAME[params && params.name];
        if (!tool) { if (isRequest) reply({ jsonrpc: '2.0', id, error: { code: -32602, message: 'unknown tool: ' + (params && params.name) } }); return; }
        try { result = await tool.run((params && params.arguments) || {}); }
        catch (e) {
          if (!(e instanceof ToolError) && !(e instanceof core.SBError) && !/^bad color/.test(e.message)) log(e.stack);
          result = { content: [{ type: 'text', text: 'error: ' + e.message }], isError: true };
        }
        break;
      }
      default:
        if (!isRequest) return; // notifications (initialized, cancelled, ...) need no answer
        reply({ jsonrpc: '2.0', id, error: { code: -32601, message: 'method not found: ' + method } });
        return;
    }
    if (isRequest) reply({ jsonrpc: '2.0', id, result });
  } catch (e) {
    log(e.stack);
    if (isRequest) reply({ jsonrpc: '2.0', id, error: { code: -32603, message: e.message } });
  }
}

if (require.main === module) {
  const rl = readline.createInterface({ input: process.stdin });
  let chain = Promise.resolve();
  rl.on('line', line => {
    if (!line.trim()) return;
    let msg;
    try { msg = JSON.parse(line); } catch (e) { reply({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } }); return; }
    // one call at a time keeps commits from the same client in order
    chain = chain.then(() => Promise.all((Array.isArray(msg) ? msg : [msg]).map(handle)));
  });
  rl.on('close', () => chain.then(() => process.exit(0)));
  if (process.env.SB_INSTANCE) log('SB_INSTANCE is ignored: the MCP server always acts as the root instance');
  log(`ready, sboard server ${SB_URL}`);
}
module.exports = { TOOLS, handle };
