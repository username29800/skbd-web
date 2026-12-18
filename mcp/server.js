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
const fs = require('fs');
const path = require('path');
const font = require('../shared/strokefont.js');
const Shapes = require('../shared/shapes.js');
const X = require('../shared/exchange.js');
const D = require('../shared/diff.js');
const Ttf = require('../shared/ttf.js');
const Hangul = require('../shared/hangul.js');
const CC = require('../shared/ccws.js');

const SB_URL = (process.env.SB_URL || 'http://localhost:8080').replace(/\/+$/, '');
const SB_PASSWORD = process.env.SB_PASSWORD || '';
const COMPRESS_MIN = 1024; // JSON bodies this large are sent gzipped (the server decodes Content-Encoding)
const COMMIT_BATCH = 24; // commit entries per batch (server.js "batched transfer")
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
async function http(method, p, body, raw, retried, gzip) {
  let res;
  try {
    const headers = body ? { 'Content-Type': 'application/json' } : {};
    if (sessionCookie) headers.Cookie = sessionCookie;
    let data = body ? JSON.stringify(body) : undefined;
    if (data && (gzip || data.length >= COMPRESS_MIN)) { data = zlib.gzipSync(data); headers['Content-Encoding'] = 'gzip'; } // commits travel compressed
    res = await fetch(SB_URL + p, { method, headers, body: data }); // fetch asks for and unpacks gzipped answers
  } catch (e) {
    throw new ToolError(`cannot reach the sboard server at ${SB_URL} (${e.cause ? e.cause.code || e.cause.message : e.message}). Start it with "npm start".`);
  }
  if (res.status === 401 && !SB_PASSWORD) throw new ToolError('the root instance is password protected: set SB_PASSWORD for the MCP server');
  if (res.status === 401 && !retried) { await login(); return http(method, p, body, raw, true, gzip); }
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
 * Commit entries built from the latest canvas state, following the server's commit procedure: request an approval
 * id for the version just read (step 1), then send the entries with it (step 3). A 409 — behind (someone committed in
 * between) or another commit holding the current approval — re-reads the canvas and tries again, up to 3 times.
 * build(cv) -> { entries:[entry], cursor?:number, note?:string }   (entries empty + cursor = undo/redo)
 */
async function commitWith(canvasId, build) {
  for (let attempt = 0; ; attempt++) {
    const cv = await resolveCanvas(canvasId);
    const plan = build(cv);
    const keep = cv.model.cursor, base = `/api/canvases/${encodeURIComponent(cv.id)}`;
    const body = plan.entries.length
      ? { version: cv.model.version, keep, entries: plan.entries.map(core.formatEntry), cursor: keep + plan.entries.length }
      : { version: cv.model.version, keep: cv.model.length, entries: [], cursor: plan.cursor };
    try {
      body.approval = (await http('POST', `${base}/approval`, { version: cv.model.version })).approval;
      // the entries go COMMIT_BATCH at a time (wait for each answer, gzip, send); the last batch commits them all
      const parts = Math.max(0, Math.ceil(body.entries.length / COMMIT_BATCH) - 1);
      for (let k = 0; k < parts; k++) await http('POST', `${base}/commit/part`, { approval: body.approval, part: k, entries: body.entries.slice(k * COMMIT_BATCH, (k + 1) * COMMIT_BATCH) }, false, false, true);
      const after = await http('POST', `${base}/commit`, Object.assign({}, body, { entries: body.entries.slice(parts * COMMIT_BATCH), staged: parts }), false, false, true);
      return { cv, plan, after };
    } catch (e) {
      if (e.status === 409 && attempt < 3) { await new Promise(r => setTimeout(r, 250 * attempt)); continue; }
      throw e;
    }
  }
}

/* ---------------- raster -> NEW entry ---------------- */
function blobOf(r) {
  const raw = Buffer.from(r.data.buffer, r.data.byteOffset, r.data.byteLength);
  return core.blobPack(r.w, r.h, zlib.deflateSync(raw, { level: 6 }));
}
function newEntryFromRaster(id, x, y, r, bytes) {
  bytes = bytes || blobOf(r);
  return core.makeEntry(id, 'NEW', [x, y, r.w, r.h, 'b64:' + core.b64encode(bytes)]);
}
function rasterOfBlob(bytes) {
  const { w, h } = core.blobHeader(bytes);
  const d = zlib.inflateSync(Buffer.from(bytes.buffer, bytes.byteOffset + 8, bytes.byteLength - 8));
  return { w, h, data: new Uint8ClampedArray(d.buffer, d.byteOffset, d.length) };
}
/** segment dynamics: the default segment is a blank, canvas-sized segment with the fixed id "default" (as on the pad) */
const DEFAULT_SEG = 'default';
const defaultSegEntry = cv => newEntryFromRaster(DEFAULT_SEG, 0, 0, raster.blank(cv.model.width, cv.model.height));

/**
 * Commit one new segment built from the latest state: make(cv) -> { x, y, raster } | null.
 * merge_into (id or #n) merges it into an existing segment (NEW + MRG). Returns { r, seg, box }.
 */
async function commitInk(canvas, make, mergeInto, prefix) {
  let seg, box;
  const r = await commitWith(canvas, cv => {
    const st = make(cv);
    if (!st) throw new ToolError('nothing lands inside the canvas (' + cv.model.width + 'x' + cv.model.height + ')');
    const id = core.randomId(prefix || 's'), es = [];
    if (mergeInto === DEFAULT_SEG && !cv.state.segs[DEFAULT_SEG]) es.push(defaultSegEntry(cv)); // segment dynamics: made on first use
    es.push(newEntryFromRaster(id, st.x, st.y, st.raster));
    seg = mergeInto === DEFAULT_SEG ? DEFAULT_SEG : mergeInto ? segRef(cv, mergeInto, 'merge_into') : id;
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
const wsProp = { type: 'string', description: 'Workspace id or name. Optional when there is only one workspace.' };
const canvasProp = { type: 'string', description: 'Canvas id. Optional: defaults to the canvas on the display, else the newest one.' };
const pointSchema = { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 };
const polylineSchema = { type: 'array', items: pointSchema, minItems: 1 };
const colorProp = { type: 'string', description: `Ink color: #rrggbb or one of ${Object.keys(raster.NAMED_COLORS).join(', ')}. Default #111111.` };
const floorProp = { type: 'string', description: 'ccws floor: its number (1 = lobby) or its name (= the workspace name). Default: the lobby.' };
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
      return text(list.map(c => `${c.id}${c.name ? `  "${c.name}"` : ''}  ${c.width}x${c.height}  version ${c.version}  compactions ${c.compressCount}` +
        (c.id === front ? '  [on display]' : '') + (c.migratedTo ? `  (continued as ${c.migratedTo})` : '')).join('\n'));
    },
  },
  {
    name: 'sboard_create_canvas',
    description: 'Create a new empty canvas. Coordinates on a canvas are pixels with the origin at the top-left.',
    inputSchema: obj({
      id: { type: 'string', description: 'Optional id (letters, digits, _ and -). Generated when omitted.' },
      name: { type: 'string', description: 'The canvas name shown to people (one line, at most 60 characters). Omit for a random name: a US or European place + a time of day + 3 digits.' },
      width: { type: 'integer', description: 'Width in px, at least 64 (no upper limit). Default 1600.' },
      height: { type: 'integer', description: 'Height in px, at least 64 (no upper limit). Default 1000.' },
    }),
    async run(a) {
      const p = await http('POST', '/api/canvases', { id: a.id, width: a.width, height: a.height, name: a.name || undefined });
      await http('POST', '/api/flip', { canvasId: p.id });
      return text(`created canvas ${p.id} "${p.name}" (${p.width}x${p.height}) and put it on the display`);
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
      merge_into: { type: 'string', description: 'Merge the new ink into this existing segment instead of keeping it separate. "default" = the default segment of segment dynamics (created when missing).' },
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
      'math symbols (π √ ∫ × ÷ · ± ≤ ≥ ≠ ≈ ° ∞ θ Δ → ² ³ ¹ ⁰ ⁿ); other characters appear as empty boxes (for Hangul use sboard_hangul_compose). ' +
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
    name: 'sboard_hangul_segment',
    description: 'Hangul IME, step 1 (분절): prints each Hangul syllable (or jamo) of the text in an ordinary system font, cuts its ' +
      'square into 14 tokens (9 rows x 3 columns; rows 1-3 and 7-9 merged per column; row 5 merged and halved: tokens 1-3 top, ' +
      '4-6 row 4, 7|8 row 5, 9-11 row 6, 12-14 bottom) and matches combinations of 2+ adjacent tokens against images of the jamo ' +
      'printed alone; a fit at or above the threshold becomes a part (jamo, role, tokens, box) and its tokens are taken out. ' +
      'By default the syllable\'s own jamo (Unicode) are placed by the image; blind: true recognises them from the image alone ' +
      '(experimental). Returns the glyph structure JSON to pass to sboard_hangul_compose (other characters pass through as { char }). ' +
      'Font: SB_HANGUL_FONT or a system TrueType Korean font (Malgun Gothic, Gulim, Apple SD Gothic Neo, Nanum Gothic...).',
    inputSchema: obj({
      text: { type: 'string', description: 'Up to 60 characters; Hangul syllables and jamo are segmented.' },
      blind: { type: 'boolean', description: 'Recognise the jamo from the image alone instead of the Unicode decomposition (experimental). Default false.' },
      threshold: { type: 'number', description: 'Fit needed to accept a part, 0.3-0.99. Default 0.75.' },
      font: { type: 'string', description: 'Path of a TrueType (.ttf / .ttc) Korean font to print with. Default: SB_HANGUL_FONT, else a system font.' },
    }, ['text']),
    async run(a) {
      const chars = [...String(a.text || '')];
      if (!chars.length) throw new ToolError('text must be a non-empty string');
      if (chars.length > 60) throw new ToolError('at most 60 characters per call');
      const th = a.threshold == null ? undefined : num(a.threshold, 'threshold');
      if (th !== undefined && (th < 0.3 || th > 0.99)) throw new ToolError('threshold must be 0.3-0.99');
      const seg = hangulSegmenter(a.font);
      const glyphs = [], lines = [];
      for (const ch of chars) {
        if (!Hangul.isSyllable(ch) && !Hangul.isJamo(ch)) { glyphs.push({ char: ch }); continue; }
        const g = seg.s.segment(ch, { blind: !!a.blind, threshold: th });
        glyphs.push(g);
        lines.push(`${ch}  ${g.complete ? 'ok' : 'partial'}  ` + g.parts.map(p => `${p.jamo}${p.of ? `(${p.of})` : ''} ${p.role}` +
          (p.matched ? ` tokens ${p.tokens.join(',')} fit ${p.score}` : ' not matched: default layout')).join(' · ') +
          (g.unmatchedInk ? ` · unmatched ink ${Math.round(g.unmatchedInk * 100)}%` : '') + (g.expected ? ` · Unicode says ${g.expected}` : '') +
          `\n    tokens: ${tokenPicture(seg.s.tokenMap(g))}`);
      }
      if (!lines.length) throw new ToolError('no Hangul in the text');
      return text(`font: ${seg.name}\n${lines.join('\n')}\n\nglyphs (pass to sboard_hangul_compose):\n${JSON.stringify(glyphs)}`);
    },
  },
  {
    name: 'sboard_hangul_compose',
    description: 'Hangul IME, step 2 (조합): draws complete characters from the single-stroke jamo vector font — each part\'s jamo ' +
      'stretched into its box — as one new segment (like sboard_text). Give glyphs (the JSON from sboard_hangul_segment, possibly ' +
      'edited: { char, parts: [{ jamo, box: [x0, y0, x1, y1] in 0..1 of the character square }] }, or { char } for other ' +
      'characters, "\\n" for a new line), or text to segment and draw in one go (without a usable font, Hangul falls back to a ' +
      'default layout). (x, y) is the top-left; size is the character square in px.',
    inputSchema: obj({
      canvas: canvasProp,
      glyphs: { type: 'array', items: { type: 'object' }, description: 'Glyph structures from sboard_hangul_segment.' },
      text: { type: 'string', description: 'Instead of glyphs: text to segment and draw (up to 60 characters).' },
      x: { type: 'number' }, y: { type: 'number' },
      size: { type: 'number', description: 'Character square in px, 8-400. Default 48.' },
      weight: { type: 'number', description: 'Pen radius in px. Default about size / 24.' },
      color: colorProp,
      merge_into: { type: 'string', description: 'Merge the text into this existing segment.' },
    }, ['x', 'y']),
    async run(a) {
      const x = num(a.x, 'x'), y = num(a.y, 'y'), size = num(a.size, 'size', 48);
      if (size < 8 || size > 400) throw new ToolError('size must be 8-400');
      const rad = num(a.weight, 'weight', Math.max(0.8, size / 24));
      if (rad <= 0 || rad > 100) throw new ToolError('weight must be in (0, 100]');
      raster.parseColor(a.color);
      let items, note = '';
      if (a.glyphs != null) {
        if (a.text != null) throw new ToolError('give glyphs or text, not both');
        items = checkGlyphs(a.glyphs);
      } else {
        const chars = [...String(a.text || '')];
        if (!chars.length) throw new ToolError('give glyphs (from sboard_hangul_segment) or text');
        if (chars.length > 60) throw new ToolError('at most 60 characters per call');
        let seg = null;
        try { seg = hangulSegmenter(); } catch (e) { note = `\nno usable font (${e.message}): Hangul drawn from the default layout`; }
        items = chars.map(ch => !(Hangul.isSyllable(ch) || Hangul.isJamo(ch)) ? { char: ch } : seg ? seg.s.segment(ch) : Hangul.defaultLayout(ch));
      }
      const L = Hangul.compose(items, { size, x, y, radius: rad });
      if (!L.polys.length) throw new ToolError('nothing to draw (only spaces?)');
      const { r, seg, box } = await commitInk(a.canvas, cv => raster.strokeRaster(L.polys, rad, 0, a.color, cv.model.width, cv.model.height), a.merge_into, 't');
      const partial = items.filter(g => g.parts && g.parts.some(p => p.matched === false)).map(g => g.char);
      return text(committed(r, `text is in segment ${seg}; its ink spans ${boxText(box)} (text box ${L.width}x${L.height} at ${Math.round(x)},${Math.round(y)})` +
        (partial.length ? `\nplaced (in part) by the default layout: ${partial.join(' ')}` : '') +
        (L.missing.length ? `\nnot in the fonts, drawn as boxes / skipped: ${L.missing.join(' ')}` : '') + note));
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
    description: 'Show the canvas on the output display now (commits already flip automatically while auto-flip is on). ' +
      'viewport [x, y, w, h] (canvas px) shows only that part of the canvas, enlarged (unversioned, like the pad\'s viewport); omit it for the whole canvas.',
    inputSchema: obj({ canvas: canvasProp, viewport: { type: 'array', items: { type: 'integer' }, description: '[x, y, w, h]: top-left and size of the viewport.' } }),
    async run(a) {
      const cv = await resolveCanvas(a.canvas);
      let ui = null;
      if (a.viewport != null) {
        if (!Array.isArray(a.viewport) || a.viewport.length !== 4) throw new ToolError('viewport is [x, y, w, h]');
        const [x, y, w, h] = a.viewport.map((v, k) => int(v, 'viewport[' + k + ']'));
        if (w < 16 || h < 16) throw new ToolError('a viewport is at least 16 x 16');
        const W = cv.model.width, H = cv.model.height, vw = Math.min(w, W), vh = Math.min(h, H);
        ui = { viewport: { x: Math.max(0, Math.min(W - vw, x)), y: Math.max(0, Math.min(H - vh, y)), w: vw, h: vh } };
      }
      const f = await http('POST', '/api/flip', { canvasId: cv.id, ui });
      return text(`display now shows ${f.canvasId} at cursor ${f.cursor}${ui ? ` (viewport ${ui.viewport.x},${ui.viewport.y} ${ui.viewport.w}x${ui.viewport.h})` : ''}`);
    },
  },
  {
    name: 'sboard_shape',
    description: 'The pad\'s shape tool: a predefined shape from 2-3 reference points, drawn as one new segment. Some points ' +
      'only lend one component (x only / y only). Kinds and their points, in order: ' +
      Object.keys(Shapes.KINDS).map(k => `${k} (${Shapes.KINDS[k].label}): ${Shapes.KINDS[k].steps.join('; ')}`).join(' | ') +
      '. angle: the first side runs horizontally from the start point to the vertex; the second side turns by the angle, up when ' +
      'the end point is above the start point, else down, and ends at the end point\'s x.',
    inputSchema: obj({
      canvas: canvasProp,
      kind: { type: 'string', enum: Object.keys(Shapes.KINDS) },
      points: { type: 'array', items: pointSchema, minItems: 2, maxItems: 3, description: 'The reference points in the order listed for the kind.' },
      angle: { type: 'number', description: 'angle kind only: the angle between the sides (0 < angle < 360 deg / 2 pi).' },
      angle_unit: { type: 'string', enum: ['deg', 'rad'], description: 'Unit of angle. Default deg.' },
      radius: { type: 'number', description: 'Pen radius in px. Default 2 (the pad\'s line radius).' },
      color: colorProp,
      merge_into: { type: 'string', description: 'Merge the shape into this segment ("default" = the default segment).' },
    }, ['kind', 'points']),
    async run(a) {
      const K = Shapes.KINDS[a.kind];
      if (!K) throw new ToolError('kind must be one of ' + Object.keys(Shapes.KINDS).join(', '));
      const pts = points(a.points, 'points');
      if (pts.length !== K.steps.length) throw new ToolError(`${a.kind} needs ${K.steps.length} points: ${K.steps.join('; ')}`);
      if (a.kind === 'angle' && a.angle === undefined) throw new ToolError('angle needs angle');
      let polys;
      try { polys = Shapes.build(a.kind, pts, { angle: a.angle, unit: a.angle_unit === 'rad' ? 'rad' : 'deg' }); } catch (e) { throw new ToolError(e.message); }
      const res = await TOOLS_BY_NAME.sboard_draw.run({ canvas: a.canvas, strokes: polys, radius: a.radius, color: a.color, merge_into: a.merge_into });
      res.content[0].text += `\n${K.label} drawn`;
      return res;
    },
  },
  {
    name: 'sboard_dynamics',
    description: 'Segment dynamics (the pad\'s dynamics menu). The default segment is a blank, canvas-sized segment with the ' +
      'id "default"; pads with dynamics on put new ink into it while nothing is selected (you can too: merge_into "default"). ' +
      'actions: clear_default (delete + recreate blank), detach_default (the default becomes a common segment in place, a new ' +
      'blank default is made), merge_all (every other segment into the default), merge_small (segments whose longest side is ' +
      '<= max_size), capture (the content of segments inside the ink of region, copied into a new segment; nothing else ' +
      'changes; op CAP), extract (the area x,y,w,h cut out of segments into a new segment: filled segment + CAP + SUB), ' +
      'top / bottom (z-order of segments; op ORD). The default segment is created when an action needs it.',
    inputSchema: obj({
      canvas: canvasProp,
      action: { type: 'string', enum: ['clear_default', 'detach_default', 'merge_all', 'merge_small', 'capture', 'extract', 'top', 'bottom'] },
      max_size: { type: 'integer', description: 'merge_small: longest side in px. Default 64.' },
      region: { type: 'string', description: 'capture: the segment whose ink is the region.' },
      segments: { type: 'array', items: { type: 'string' }, description: 'capture: the content segments (required). extract: the targets (default: every segment overlapping the area). top / bottom: the segments to move (default: the default segment).' },
      x: { type: 'integer' }, y: { type: 'integer' }, w: { type: 'integer' }, h: { type: 'integer' },
    }, ['action']),
    async run(a) {
      let note = '';
      const r = await commitWith(a.canvas, cv => {
        const st = cv.state, segs = () => (a.segments || []).map((x, i) => segRef(cv, x, `segments[${i}]`));
        const ensure = () => st.segs[DEFAULT_SEG] ? [] : [defaultSegEntry(cv)];
        switch (a.action) {
          case 'clear_default':
            note = `default segment cleared (${cv.model.width}x${cv.model.height})`;
            return { entries: (st.segs[DEFAULT_SEG] ? [core.makeEntry(DEFAULT_SEG, 'DEL', [])] : []).concat([defaultSegEntry(cv)]) };
          case 'detach_default': {
            const d = st.segs[DEFAULT_SEG]; if (!d) throw new ToolError('there is no default segment yet');
            const id = core.randomId('g'); note = `default segment detached as ${id}; a new blank default segment was made`;
            return { entries: [core.makeEntry(id, 'DUP', [DEFAULT_SEG, d.x, d.y]), core.makeEntry(id, 'ORD', ['below', DEFAULT_SEG]), core.makeEntry(DEFAULT_SEG, 'DEL', []), defaultSegEntry(cv)] };
          }
          case 'merge_all': case 'merge_small': {
            const n = int(a.max_size, 'max_size', 64);
            const ids = st.order.filter(id => id !== DEFAULT_SEG && (a.action === 'merge_all' || Math.max(st.segs[id].w, st.segs[id].h) <= n));
            if (!ids.length) throw new ToolError(a.action === 'merge_all' ? 'no other segment to merge' : `no segment of ${n}px or less`);
            note = `merged ${ids.length} segment(s) into the default segment: ${ids.join(', ')}`;
            return { entries: ensure().concat([core.makeEntry(DEFAULT_SEG, 'MRG', ids)]) };
          }
          case 'capture': {
            const region = segRef(cv, a.region, 'region'), content = segs();
            if (!content.length) throw new ToolError('capture needs segments (the content)');
            const id = core.randomId('c'); note = `captured ${content.join(', ')} inside ${region} into ${id}`;
            return { entries: [core.makeEntry(id, 'CAP', [region].concat(content))] };
          }
          case 'extract': {
            const x = int(a.x, 'x'), y = int(a.y, 'y'), w = int(a.w, 'w'), h = int(a.h, 'h');
            if (w < 1 || h < 1) throw new ToolError('w and h must be at least 1');
            const hit = id => { const g = st.segs[id]; return g.x < x + w && g.y < y + h && x < g.x + g.w && y < g.y + g.h; };
            const targets = (a.segments ? segs() : st.order).filter(hit);
            if (!targets.length) throw new ToolError('no segment in that area');
            const full = raster.blank(w, h); full.data.fill(255);
            const f = core.randomId('f'), id = core.randomId('x');
            const es = [newEntryFromRaster(f, x, y, full), core.makeEntry(id, 'CAP', [f].concat(targets))];
            for (const t of targets) { const k = core.randomId('f'); es.push(core.makeEntry(k, 'DUP', [f, x, y]), core.makeEntry(t, 'SUB', [k])); }
            es.push(core.makeEntry(f, 'DEL', []));
            note = `extracted ${w}x${h} at ${x},${y} from ${targets.join(', ')} into ${id}`;
            return { entries: es };
          }
          case 'top': case 'bottom': {
            let ids = a.segments ? segs() : st.segs[DEFAULT_SEG] ? [DEFAULT_SEG] : [];
            if (!ids.length) throw new ToolError('give segments (there is no default segment)');
            ids = ids.slice().sort((p, q) => st.order.indexOf(p) - st.order.indexOf(q));
            if (a.action === 'bottom') ids.reverse();
            note = `${ids.join(', ')} -> ${a.action}`;
            return { entries: ids.map(id => core.makeEntry(id, 'ORD', [a.action])) };
          }
        }
        throw new ToolError('unknown action ' + a.action);
      });
      return text(committed(r, note));
    },
  },
  {
    name: 'sboard_exchange',
    description: 'Export and import files on the machine running this MCP server. export: a canvas, a segment (committed state) ' +
      'or a snippet as .skbd (sboard JSON) / .sbml (sboard XML) — full data, re-importable — or as a png / pdf picture ' +
      '(jpeg and webp are written by the browser pad only). import: .skbd / .sbml files (a canvas file becomes a new canvas, a ' +
      'segment or snippet file becomes a snippet); png / jpeg / webp / pdf files only come in as an attachment segment at x,y on ' +
      'a canvas (preview: the PNG image fitted into 60% of the canvas, or a card with the file name; the original is kept on ' +
      'the server).',
    inputSchema: obj({
      action: { type: 'string', enum: ['export', 'import'] },
      path: { type: 'string', description: 'File to write (export; folders are created) or read (import). Relative to the MCP server\'s working directory.' },
      what: { type: 'string', enum: ['canvas', 'segment', 'snippet'], description: 'export: what to export. Default canvas.' },
      format: { type: 'string', enum: ['skbd', 'sbml', 'png', 'pdf'], description: 'export format. Default: from the path extension, else skbd.' },
      canvas: canvasProp,
      segment: { type: 'string', description: 'export what=segment: segment id or #n.' },
      snippet: { type: 'string', description: 'export what=snippet: snippet name.' },
      store: { type: 'string', description: 'Snippet store (session mode): "root", an instance code or "public".' },
      x: { type: 'integer', description: 'import of an image / pdf: top-left of the attachment segment. Default 0.' },
      y: { type: 'integer' },
      name: { type: 'string', description: 'import: name of the new snippet, or id of the new canvas.' },
    }, ['action', 'path']),
    async run(a) {
      const file = path.resolve(String(a.path || ''));
      return a.action === 'export' ? exportFile(a, file) : a.action === 'import' ? importFile(a, file) : Promise.reject(new ToolError('action must be export or import'));
    },
  },
  {
    name: 'sboard_canvas',
    description: 'Canvas-level operations. rename: a new name (name), or a random one when name is omitted; the id stays. resize: new width / height (committed to the history as tmp NEW + CSZ + DEL, like the pad). ' +
      'continue: copy the current state as a compacted snapshot into a new canvas (<id>~n) and continue there. ' +
      'to_snippet: merge all segments (temporarily, not in the history) into one raster and save it as a snippet. ' +
      'cleanup: remove segment sources no state refers to any more. delete: remove the canvas and its history for good.',
    inputSchema: obj({
      action: { type: 'string', enum: ['rename', 'resize', 'continue', 'to_snippet', 'cleanup', 'delete'] },
      canvas: canvasProp,
      width: { type: 'integer' }, height: { type: 'integer' },
      name: { type: 'string', description: 'rename: the new canvas name (omit for a random one). to_snippet: the snippet name.' },
      store: { type: 'string', description: 'to_snippet: snippet store (session mode: "root" or "public" is not allowed for saving; default the own store).' },
    }, ['action']),
    async run(a) {
      const cv = await resolveCanvas(a.canvas), base = `/api/canvases/${encodeURIComponent(cv.id)}`;
      switch (a.action) {
        case 'resize': {
          for (let k = 0; ; k++) {
            const c = await resolveCanvas(cv.id);
            try {
              const ap = await http('POST', `${base}/approval`, { version: c.model.version });
              const r = await http('POST', `${base}/resize`, { version: c.model.version, width: int(a.width, 'width'), height: int(a.height, 'height'), approval: ap.approval });
              return text(`${cv.id} is now ${r.width || a.width} x ${r.height || a.height} (version ${r.version})`);
            } catch (e) { if (e.status === 409 && k < 3) continue; throw e; }
          }
        }
        case 'rename': { const r = await http('POST', `${base}/rename`, a.name ? { name: a.name } : { random: true }); return text(`renamed ${cv.id} to "${r.name}"`); }
        case 'continue': { const r = await http('POST', `${base}/migrate`, {}); return text(`continued ${cv.id} on the new canvas ${r.id} (compacted snapshot, compress count 0)`); }
        case 'cleanup': { const r = await http('POST', `${base}/gc`, {}); return text(`removed ${Array.isArray(r.removed) ? r.removed.length : r.removed} unreferenced sources of ${cv.id}`); }
        case 'delete': await http('DELETE', base); return text(`deleted canvas ${cv.id} and its history`);
        case 'to_snippet': {
          if (!a.name) throw new ToolError('to_snippet needs name');
          const S = cv.state, W = cv.model.width, H = cv.model.height, out = core.blankRaster(W, H);
          let x0 = W, y0 = H, x1 = 0, y1 = 0;
          for (const id of S.order) {
            const g = S.segs[id], bytes = new Uint8Array(await (await http('GET', `${base}/src/${g.src}`, null, true)).arrayBuffer());
            core.blitOver(out, rasterOfBlob(bytes), g.x, g.y);
          }
          for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (out.data[(y * W + x) * 4 + 3]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
          if (x1 < x0) throw new ToolError('the canvas has no ink inside it');
          const crop = core.blankRaster(x1 - x0 + 1, y1 - y0 + 1);
          core.blitCopy(crop, out, -x0, -y0);
          const r = await http('POST', `/api/snippets/${encodeURIComponent(a.name)}`, { b64: core.b64encode(blobOf(crop)), store: a.store });
          return text(`saved snippet "${r.name}" in the ${r.store} store (${crop.w} x ${crop.h}, all segments of ${cv.id} merged)`);
        }
      }
      throw new ToolError('unknown action ' + a.action);
    },
  },
  {
    name: 'sboard_snippet',
    description: 'Snippets (rasters kept apart from canvases). list: the stores you can see (session mode: your own, your direct children\'s, public). ' +
      'save: a committed segment as a snippet. load: place a snippet as a new segment at (x, y) (committed). publish (session mode): copy a ' +
      'snippet from your store or a direct child\'s into the public store, with a comment. delete.',
    inputSchema: obj({
      action: { type: 'string', enum: ['list', 'save', 'load', 'publish', 'delete'] },
      canvas: canvasProp,
      name: { type: 'string' },
      store: { type: 'string', description: 'the snippet store: "public", "root" or an instance code (default: own store in session mode, public otherwise).' },
      segment: { type: 'string', description: 'save: the segment (id or #n).' },
      x: { type: 'integer' }, y: { type: 'integer' },
      comment: { type: 'string', description: 'publish: the comment shown with the public snippet.' },
      as: { type: 'string', description: 'publish: the public name (default the same name).' },
    }, ['action']),
    async run(a) {
      const q = a.store ? '?store=' + encodeURIComponent(a.store) : '';
      switch (a.action) {
        case 'list': { const l = await http('GET', '/api/snippets'); return text(l.length ? l.map(x => `${x.name}  [${x.store || 'public'}]${x.w ? ` ${x.w}x${x.h}` : ''}${x.comment ? ' · ' + x.comment : ''}${x.by ? ' · by ' + x.by : ''}`).join('\n') : 'no snippets'); }
        case 'save': {
          const cv = await resolveCanvas(a.canvas), seg = segRef(cv, a.segment, 'segment');
          const r = await http('POST', `/api/snippets/${encodeURIComponent(a.name || seg)}`, { canvasId: cv.id, seg, store: a.store });
          return text(`saved segment ${seg} of ${cv.id} as snippet "${r.name}" in the ${r.store} store`);
        }
        case 'load': {
          if (!a.name) throw new ToolError('load needs name');
          const bytes = new Uint8Array(await (await http('GET', `/api/snippets/${encodeURIComponent(a.name)}${q}`, null, true)).arrayBuffer());
          core.blobHeader(bytes);
          let id;
          const r = await commitWith(a.canvas, () => { id = core.randomId('p'); return { entries: [newEntryFromRaster(id, int(a.x, 'x', 0), int(a.y, 'y', 0), rasterOfBlob(bytes), bytes)] }; });
          return text(committed(r, `placed snippet ${a.name} as segment ${id}`));
        }
        case 'publish': { const r = await http('POST', `/api/snippets/${encodeURIComponent(a.name || '')}/publish`, { store: a.store, comment: a.comment, as: a.as }); return text(`published "${r.name}" in the public store`); }
        case 'delete': await http('DELETE', `/api/snippets/${encodeURIComponent(a.name || '')}${q}`); return text(`deleted snippet ${a.name}`);
      }
      throw new ToolError('unknown action ' + a.action);
    },
  },
  {
    name: 'sboard_settings',
    description: 'Server settings (root only): auto_flip (the display flips after every commit), instance_caps (capabilities a new instance gets in normal mode), ' +
      'cloud_min / cloud_max (wspc-web: the size range of cloud objects, in bytes). ' +
      'Without arguments it shows the current settings. Session mode is switched with sboard_session.',
    inputSchema: obj({
      auto_flip: { type: 'boolean' },
      instance_caps: { type: 'array', items: { type: 'string', enum: ['sync/read', 'sync/write', 'sys/segment', 'sys/canvas', 'sys/destructive'] } },
      cloud_min: { type: 'integer', description: 'wspc-web: smallest cloud object in bytes (files this large or larger upload as cloud objects).' },
      cloud_max: { type: 'integer', description: 'wspc-web: largest cloud object in bytes.' },
    }),
    async run(a) {
      const b = {};
      if (typeof a.auto_flip === 'boolean') b.autoFlip = a.auto_flip;
      if (Array.isArray(a.instance_caps)) b.instanceCaps = a.instance_caps;
      const s2 = Object.keys(b).length ? await http('POST', '/api/settings', b) : await http('GET', '/api/settings');
      let cloud = '';
      if ((await http('GET', '/api/info')).wspc) {
        const cb = {};
        if (a.cloud_min != null) cb.cloudMin = int(a.cloud_min, 'cloud_min');
        if (a.cloud_max != null) cb.cloudMax = int(a.cloud_max, 'cloud_max');
        const c = Object.keys(cb).length ? await http('POST', '/wspc/api/settings', cb) : await http('GET', '/wspc/api/settings');
        cloud = ` · cloud objects ${c.cloudMin}-${c.cloudMax} bytes`;
      } else if (a.cloud_min != null || a.cloud_max != null) throw new ToolError('cloud object sizes are wspc-web settings: start the server with --wspc');
      return text(`auto flip ${s2.autoFlip ? 'on' : 'off'} · session mode ${s2.sessionMode ? 'on' : 'off'} · new-instance capabilities: ${(s2.instanceCaps || []).join(', ') || 'none'}${cloud}`);
    },
  },
  /* ---- wspc-web workspaces (only when the server was started with --wspc / SB_WSPC=1) ---- */
  {
    name: 'sboard_wspc_workspace',
    description: 'wspc-web workspaces: list them, create one, show one as a tree (folders and entries with type, version and size), ' +
      'delete a whole workspace (action delete; the MCP server acts as the root, which holds owner rights everywhere), ' +
      'manage folders, their permission mode and the instance index (members). Folders and entries can be named by id, by path ("docs/notes") or by ' +
      'name notation (fd:<name>++<workspace>, en:<name.ext>++<workspace>+<folder path>, ws:<name>); resolve shows what a notation names. ' +
      'Workspaces exist only when the sboard server was started with --wspc (or SB_WSPC=1).',
    inputSchema: obj({
      action: { type: 'string', enum: ['list', 'create', 'show', 'delete', 'resolve', 'folder_create', 'folder_rename', 'folder_move', 'folder_delete', 'folder_perm', 'member_add', 'member_remove'] },
      workspace: wsProp,
      name: { type: 'string', description: 'create / folder_create / folder_rename: the name.' },
      folder: { type: 'string', description: 'folder_*: the folder (id or path). folder_create: the parent (default the root folder).' },
      parent: { type: 'string', description: 'folder_move: the new parent folder (id or path).' },
      code: { type: 'string', description: 'member_*: the instance code.' },
      notation: { type: 'string', description: 'resolve: a name notation (ws:<name>, fd:<name>++<workspace>[+<parents>], en:<name.ext>++<workspace>+<folder path>).' },
      perm: { type: 'string', enum: ['inherit', 'session', 'wspc-public', 'wspc-alwlist', 'wspc-blklist'], description: 'folder_perm: the permission mode for everything below the folder.' },
      list: { type: 'array', items: { type: 'string' }, description: 'folder_perm: instance codes for the allowlist / blocklist.' },
      caps: { type: 'array', items: { type: 'string', enum: ['sync/read', 'sync/write', 'sys/canvas', 'sys/destructive'] }, description: 'folder_perm: the permissions a public / allowlist mode opens (default sync/read + sync/write; sys/canvas = create inside, rename, move; sys/destructive = delete).' },
    }, ['action']),
    async run(a) {
      if (a.action === 'list') {
        const list = await wsHttp('GET', '/wspc/api/ws');
        return text(list.length ? list.map(w => `${w.id}  "${w.name}"  owner ${w.owner}  members ${w.members}`).join('\n') : 'no workspaces yet (action create makes one)');
      }
      if (a.action === 'create') { const w = await wsHttp('POST', '/wspc/api/ws', { name: a.name }); return text(`created workspace ${w.id} "${w.name}"`); }
      if (a.action === 'resolve') { const u = await wsHttp('GET', '/wspc/api/resolve?name=' + encodeURIComponent(a.notation || '')); return text(`${u.notation} = ${u.kind} ${u.id} (workspace ${u.ws}${u.folder ? ', folder ' + u.folder : ''})`); }
      const ws = await wsResolve(a.workspace), L = await wsListing(ws), B = `/wspc/api/ws/${ws}`;
      switch (a.action) {
        case 'show': return text(wsTree(L));
        case 'delete': { const r = await wsHttp('DELETE', B); return text(`deleted workspace ${r.id} "${r.name}" (${r.entries} entries) — this cannot be undone`); }
        case 'folder_create': { const f = await wsHttp('POST', `${B}/folders`, { name: a.name, parent: wsFolder(L, a.folder || '') }); return text(`created folder ${wsFolderPath(L, f.parent)}/${f.name} (${f.id})`); }
        case 'folder_rename': { const id = wsFolder(L, a.folder); await wsHttp('POST', `${B}/folders/${id}`, { name: a.name }); return text(`renamed folder ${id} to ${a.name}`); }
        case 'folder_move': { const id = wsFolder(L, a.folder), to = wsFolder(L, a.parent || ''); await wsHttp('POST', `${B}/folders/${id}`, { parent: to }); return text(`moved folder ${id} into ${wsFolderPath(L, to) || '/'}`); }
        case 'folder_delete': { const id = wsFolder(L, a.folder); await wsHttp('DELETE', `${B}/folders/${id}`); return text(`deleted folder ${id}`); }
        case 'folder_perm': { const id = wsFolder(L, a.folder || ''); const p = await wsHttp('POST', `${B}/folders/${id}/perm`, { perm: a.perm, list: a.list || [], caps: a.caps }); return text(`folder ${wsFolderPath(L, id) || '/'}: mode ${p.perm} (effective ${p.effective})${p.caps.length ? ' opens ' + p.caps.join(', ') : ''}${p.list.length ? ' [' + p.list.join(', ') + ']' : ''}`); }
        case 'member_add': { const r = await wsHttp('POST', `${B}/members`, { code: a.code }); return text('members: ' + Object.keys(r.members).join(', ')); }
        case 'member_remove': { const r = await wsHttp('DELETE', `${B}/members/${encodeURIComponent(a.code || '')}`); return text('members: ' + Object.keys(r.members).join(', ')); }
      }
      throw new ToolError('unknown action ' + a.action);
    },
  },
  {
    name: 'sboard_wspc_entry',
    description: 'wspc-web entries (the files of a workspace). read: the body of the current or an earlier version (text; binary ' +
      'entries can be saved with save_to). create: types text, markdown, xml (xml/html/svg), canvas (blank, or from a pad canvas), ' +
      'data (.skbd/.sbml file), pdf, image (png/jpg/webp; from a local file with path), entryref, folderref, link, comment, cloudobj (any local file, ' +
      'download only: it cannot be read inside the workspace; read with save_to downloads it). A local file (path) is uploaded as it is and its entry ' +
      'type comes from its extension and content; regular entries have no size limit. With the cloud sizes the root sets (sboard_settings): a file ' +
      'no entry type fits is always a cloudobj (up to the maximum); a supported file under the minimum is a regular entry; between minimum and ' +
      'maximum give type (a regular entry) or type cloudobj; over the maximum it is a regular entry and needs sys/destructive. ' +
      'rename / move / delete. perm: show or set the permission mode (session = skbd-session scope; wspc-public / wspc-alwlist = the chosen caps opened to ' +
      'every / only the listed instances, on top of the scope; wspc-blklist = the listed instances lose every permission, the others get the enclosing mode; ' +
      'inherit = the folder\'s; the workspace owner always holds everything). Name an entry by id, by path ("docs/notes.md"; the extension may be ' +
      'left out when unique) or by notation (en:<name.ext>++<workspace>+<folder path>).',
    inputSchema: obj({
      action: { type: 'string', enum: ['read', 'create', 'rename', 'move', 'delete', 'perm'] },
      workspace: wsProp,
      entry: { type: 'string', description: 'read / rename / move / delete: entry id or path.' },
      version: { type: 'integer', description: 'read: a commit version (default: the current head).' },
      save_to: { type: 'string', description: 'read: write the raw file here (any type).' },
      type: { type: 'string', enum: ['text', 'markdown', 'xml', 'canvas', 'data', 'pdf', 'image', 'entryref', 'folderref', 'link', 'comment', 'cloudobj'] },
      name: { type: 'string', description: 'create / rename: the entry name (without extension).' },
      ext: { type: 'string', description: 'create: extension (text: any; xml: xml, html, svg; image: png, jpg, webp; data: skbd, sbml).' },
      folder: { type: 'string', description: 'create / move: the folder (id or path; default the root folder).' },
      body: { type: 'string', description: 'create: the text body (text, markdown, xml, data).' },
      path: { type: 'string', description: 'create: read the body from this local file instead (required for pdf / image).' },
      target: { type: 'string', description: 'create entryref: the target entry; folderref: the target folder (id or path).' },
      url: { type: 'string', description: 'create link: http(s) url.' },
      title: { type: 'string', description: 'create entryref / folderref / link: display name.' },
      text: { type: 'string', description: 'create comment: one line.' },
      width: { type: 'integer' }, height: { type: 'integer' },
      from_canvas: { type: 'string', description: 'create canvas: start from the current state of this pad canvas.' },
      perm: { type: 'string', enum: ['inherit', 'session', 'wspc-public', 'wspc-alwlist', 'wspc-blklist'], description: 'create / perm: the permission mode (perm without it shows the current one).' },
      list: { type: 'array', items: { type: 'string' }, description: 'create / perm: instance codes for the allowlist / blocklist.' },
      caps: { type: 'array', items: { type: 'string', enum: ['sync/read', 'sync/write', 'sys/canvas', 'sys/destructive'] }, description: 'create / perm: the permissions a public / allowlist mode opens (default sync/read + sync/write).' },
    }, ['action']),
    async run(a) {
      const ws = await wsResolve(a.workspace), L = await wsListing(ws), B = `/wspc/api/ws/${ws}`;
      if (a.action === 'create') {
        const b = { type: a.type, name: a.name, ext: a.ext, folder: wsFolder(L, a.folder || ''), perm: a.perm, list: a.list, caps: a.caps };
        if (!b.type && !a.path) throw new ToolError('create needs type');
        if (a.path) { // the raw file (streamed): the server picks the entry type and applies the upload rules (wspc/server.js uploadPlan)
          const file = path.resolve(a.path); let st;
          try { st = fs.statSync(file); } catch (e) { throw new ToolError(`cannot read ${file}: ${e.code || e.message}`); }
          const q = new URLSearchParams({ folder: b.folder, name: a.name || path.basename(file).replace(/\.[^.]+$/, '') });
          const ext = a.ext || path.extname(file).slice(1).toLowerCase(); if (ext) q.set('ext', ext);
          const as = a.type === 'cloudobj' ? 'cloud' : a.type ? 'entry' : ''; if (as) q.set('as', as);
          if (a.perm) { q.set('perm', a.perm); if (a.list) q.set('list', a.list.join(',')); if (a.caps) q.set('caps', a.caps.join(',')); }
          let m;
          try { m = await uploadFile(`${B}/upload?${q}`, file, st.size); } catch (e) {
            throw new ToolError(/choose with/.test(e.message) ? `${file} (${st.size} bytes) is in the cloud object size range: give type (a regular entry) or type cloudobj` : e.message);
          }
          if (m.type === 'cloudobj') return text(`created cloud object ${m.id}: ${wsFolderPath(L, m.folder)}/${m.name}.${m.ext} (${m.size} bytes, sha256 ${m.sha256}) — download only (read with save_to)${a.type && a.type !== 'cloudobj' ? ' [no entry type fits this file]' : ''}`);
          return text(`created ${m.type} entry ${m.id}: ${wsFolderPath(L, m.folder)}/${m.name}.${m.ext} (${m.size} bytes, version 0)${a.type && a.type !== m.type ? ` [the file reads as ${m.type}]` : ''}`);
        }
        if (!b.type) throw new ToolError('create needs type');
        if (a.body != null) b.body = a.body;
        if (a.type === 'entryref') Object.assign(b, { workspace: ws, entry: wsEntry(L, a.target), title: a.title });
        if (a.type === 'folderref') Object.assign(b, { workspace: ws, target: wsFolder(L, a.target), title: a.title });
        if (a.type === 'link') Object.assign(b, { url: a.url, title: a.title });
        if (a.type === 'comment') b.text = a.text;
        if (a.type === 'canvas') Object.assign(b, { width: a.width, height: a.height, fromCanvas: a.from_canvas });
        if ((a.type === 'pdf' || a.type === 'image') && !b.b64) throw new ToolError(`${a.type} entries come from a local file: give path`);
        const m = await wsHttp('POST', `${B}/entries`, b);
        return text(`created ${m.type} entry ${m.id}: ${wsFolderPath(L, m.folder)}/${m.name}.${m.ext} (version 0)`);
      }
      const eid = wsEntry(L, a.entry), meta = L.entries.find(e => e.id === eid);
      switch (a.action) {
        case 'read': {
          if (meta.type === 'cloudobj') { // download only
            if (!a.save_to) return text(`${meta.notation}: cloud object, ${meta.size} bytes, sha256 ${meta.sha256 || '?'} — it cannot be read inside the workspace; give save_to to download it`);
            const out = path.resolve(a.save_to);
            fs.mkdirSync(path.dirname(out), { recursive: true });
            const res = await http('GET', `${B}/entries/${eid}/raw`, null, true);
            await require('stream/promises').pipeline(require('stream').Readable.fromWeb(res.body), fs.createWriteStream(out));
            return text(`downloaded the cloud object ${meta.name}.${meta.ext} (${fs.statSync(out).size} bytes) to ${out}`);
          }
          const r = await wsHttp('GET', `${B}/entries/${eid}${a.version != null ? '?version=' + int(a.version, 'version') : ''}`);
          const m = r.meta, bin = m.type === 'pdf' || m.type === 'image';
          const head = `${wsFolderPath(L, m.folder)}/${m.name}.${m.ext}  (${m.type}, ${eid})  version ${r.version}${r.version !== m.head ? ` (head is ${m.head})` : ''} of ${m.latest} · stamp ${m.stamp} · ${m.size} bytes`;
          let saved = '';
          if (a.save_to) {
            const file = path.resolve(a.save_to);
            fs.mkdirSync(path.dirname(file), { recursive: true });
            fs.writeFileSync(file, bin ? Buffer.from(r.body, 'base64') : r.body);
            saved = `\nsaved to ${file}`;
          }
          if (bin) return text(head + `\n(binary ${m.mime}; use save_to to get the file)` + saved);
          const LIM = 100000, body = r.body.length > LIM ? r.body.slice(0, LIM) + `\n… (${r.body.length - LIM} more characters; use save_to for the whole body)` : r.body;
          return text(head + saved + '\n----\n' + body);
        }
        case 'rename': await wsHttp('POST', `${B}/entries/${eid}`, { name: a.name }); return text(`renamed ${eid} to ${a.name}.${meta.ext}`);
        case 'move': { const to = wsFolder(L, a.folder || ''); await wsHttp('POST', `${B}/entries/${eid}`, { folder: to }); return text(`moved ${meta.name}.${meta.ext} into ${wsFolderPath(L, to) || '/'}`); }
        case 'delete': await wsHttp('DELETE', `${B}/entries/${eid}`); return text(`deleted ${meta.name}.${meta.ext} and its versions`);
        case 'perm': {
          const p = a.perm ? await wsHttp('POST', `${B}/entries/${eid}/perm`, { perm: a.perm, list: a.list || [], caps: a.caps }) : await wsHttp('GET', `${B}/entries/${eid}/perm`);
          return text(`${meta.notation}: mode ${p.perm} (effective ${p.effective}${p.perm === 'inherit' && p.from ? ', from folder ' + p.from : ''})${p.caps && p.caps.length ? ' opens ' + p.caps.join(', ') : ''}${p.list.length ? ' [' + p.list.join(', ') + ']' : ''}`);
        }
      }
      throw new ToolError('unknown action ' + a.action);
    },
  },
  {
    name: 'sboard_wspc_commit',
    description: 'Change wspc-web entries by commit (the approval procedure, with the change sent as an .sbml line diff). ' +
      'write: the whole new text. edit: exact find / replace edits on the current text (each find must match once, or set all). ' +
      'replace_file: a new pdf / image from a local file. history: the versions. diff: what changed between two versions. ' +
      'undo / redo / goto: move the head between commits (commit-level history; a new commit after undo drops the redo tail). ' +
      'pad: open a canvas entry as a pad canvas (then draw with the sboard_* tools, canvas = the returned id); from_pad: commit ' +
      'that pad canvas\'s current state as the entry\'s next version.',
    inputSchema: obj({
      action: { type: 'string', enum: ['write', 'edit', 'replace_file', 'history', 'diff', 'undo', 'redo', 'goto', 'pad', 'from_pad'] },
      workspace: wsProp,
      entry: { type: 'string', description: 'entry id or path' },
      text: { type: 'string', description: 'write: the complete new text.' },
      edits: { type: 'array', items: obj({ find: { type: 'string' }, replace: { type: 'string' }, all: { type: 'boolean' } }, ['find', 'replace']), description: 'edit: applied in order.' },
      path: { type: 'string', description: 'replace_file: local file.' },
      message: { type: 'string', description: 'commit message' },
      version: { type: 'integer', description: 'goto: the version to move the head to. diff: the newer version (default the head).' },
      from: { type: 'integer', description: 'diff: the older version (default version - 1).' },
      fresh: { type: 'boolean', description: 'pad: replace an existing pad copy with the committed state.' },
    }, ['action', 'entry']),
    async run(a) {
      const ws = await wsResolve(a.workspace), L = await wsListing(ws), B = `/wspc/api/ws/${ws}`, eid = wsEntry(L, a.entry);
      const meta = L.entries.find(e => e.id === eid), label = `${meta.name}.${meta.ext}`;
      switch (a.action) {
        case 'write': case 'edit': {
          if (meta.type === 'pdf' || meta.type === 'image') throw new ToolError('binary entries change with replace_file');
          const r = await wsCommit(B, eid, cur => {
            let next;
            if (a.action === 'write') { if (typeof a.text !== 'string') throw new ToolError('write needs text'); next = a.text; }
            else {
              if (!Array.isArray(a.edits) || !a.edits.length) throw new ToolError('edit needs edits');
              next = cur.body;
              a.edits.forEach((ed, k) => {
                const n = next.split(ed.find).length - 1;
                if (!ed.find || !n) throw new ToolError(`edits[${k}]: "${String(ed.find).slice(0, 60)}" is not in the text`);
                if (n > 1 && !ed.all) throw new ToolError(`edits[${k}]: "${String(ed.find).slice(0, 60)}" occurs ${n} times — make it unique or set all`);
                next = ed.all ? next.split(ed.find).join(ed.replace) : next.replace(ed.find, () => ed.replace);
              });
            }
            if (next === cur.body) throw new ToolError('nothing changed');
            return { diff: D.toSBML({ entry: eid, from: cur.version, to: cur.version + 1, hunks: D.diffText(cur.body, next) }), message: a.message };
          });
          return text(`committed ${label} version ${r.version} (+${r.stats.add} −${r.stats.del} lines)`);
        }
        case 'replace_file': {
          if (!a.path) throw new ToolError('replace_file needs path');
          const b64 = fs.readFileSync(path.resolve(a.path)).toString('base64');
          const r = await wsCommit(B, eid, () => ({ replace: b64, message: a.message }));
          return text(`committed ${label} version ${r.version} (file replaced)`);
        }
        case 'history': {
          const v = await wsHttp('GET', `${B}/entries/${eid}/versions`);
          return text(`${label}: head ${v.head}, latest ${v.latest}, stamp ${v.stamp}\n` + v.versions.map(x => `${x.n === v.head ? '●' : ' '} v${x.n}  ${new Date(x.at).toISOString().slice(0, 19).replace('T', ' ')}  ${x.by || ''}  ${x.stats ? (x.stats.replaced ? 'file' : `+${x.stats.add} −${x.stats.del}`) : ''}  ${x.message || ''}`).join('\n'));
        }
        case 'diff': {
          const to = a.version != null ? int(a.version, 'version') : meta.head, from = a.from != null ? int(a.from, 'from') : Math.max(0, to - 1);
          const res = await http('GET', `${B}/entries/${eid}/diff?from=${from}&to=${to}`, null, true);
          const d = D.fromSBML(await res.text());
          if (d.replace != null) return text(`${label} v${from} → v${to}: the file was replaced`);
          const lines = d.hunks.map(h => `@@ line ${h.at + 1}\n` + h.del.map(l => '- ' + l).concat(h.add.map(l => '+ ' + l)).join('\n'));
          return text(`${label} v${from} → v${to}\n` + (lines.join('\n') || '(no change)'));
        }
        case 'undo': case 'redo': case 'goto': {
          const to = a.action === 'goto' ? int(a.version, 'version') : meta.head + (a.action === 'undo' ? -1 : 1);
          if (to < 0 || to > meta.latest) throw new ToolError(a.action === 'undo' ? 'nothing to undo' : a.action === 'redo' ? 'nothing to redo' : `version must be 0-${meta.latest}`);
          await wsCommit(B, eid, () => ({ head: to }));
          return text(`${label}: head ${meta.head} → ${to} (of ${meta.latest})`);
        }
        case 'pad': {
          if (meta.type !== 'canvas') throw new ToolError('only canvas entries open in the pad');
          const r = await wsHttp('POST', `${B}/entries/${eid}/pad`, { fresh: !!a.fresh });
          return text(`pad canvas ${r.canvas} holds ${label}. Draw on it with the sboard_* tools (canvas: "${r.canvas}"), then commit it back with action from_pad.`);
        }
        case 'from_pad': {
          if (meta.type !== 'canvas') throw new ToolError('only canvas entries take a pad state');
          const r = await wsCommit(B, eid, () => ({ message: a.message || 'from the pad' }), 'from-pad');
          return text(`committed ${label} version ${r.version} from pad canvas w_${eid} (+${r.stats.add} −${r.stats.del} lines of .sbml)`);
        }
      }
      throw new ToolError('unknown action ' + a.action);
    },
  },
  {
    name: 'sboard_wspc_snippet',
    description: 'wspc-web snippets (.sbml): the workspace\'s public store and the root instance\'s own store. list, get (the text, ' +
      'or the .sbml of a raster snippet), save a text snippet (or a pad segment with from_canvas + segment), delete.',
    inputSchema: obj({
      action: { type: 'string', enum: ['list', 'get', 'save', 'delete'] },
      workspace: wsProp,
      store: { type: 'string', description: '"public" (default) or "root" (this MCP client\'s instance store).' },
      name: { type: 'string' },
      text: { type: 'string', description: 'save: the snippet text.' },
      comment: { type: 'string' },
      from_canvas: { type: 'string', description: 'save: pad canvas id of a segment to keep as a snippet.' },
      segment: { type: 'string', description: 'save: the segment id (with from_canvas).' },
    }, ['action']),
    async run(a) {
      const ws = await wsResolve(a.workspace), B = `/wspc/api/ws/${ws}/snippets`, st = a.store || 'public';
      switch (a.action) {
        case 'list': { const l = await wsHttp('GET', `${B}?store=${encodeURIComponent(st)}`); return text(l.length ? l.map(x => `${x.name}  (${x.type}${x.comment ? ' · ' + x.comment : ''})`).join('\n') : `no snippets in the ${st} store`); }
        case 'get': {
          const res = await http('GET', `${B}/${encodeURIComponent(a.name || '')}?store=${encodeURIComponent(st)}`, null, true), xml = await res.text();
          const t = X.parseXML(xml).children.find(c => c.name === 'text');
          return text(t ? t.text : xml);
        }
        case 'save': { const r = await wsHttp('POST', B, { name: a.name, store: st, text: a.text, comment: a.comment, fromCanvas: a.from_canvas, seg: a.segment }); return text(`saved ${r.type} snippet "${r.name}" in the ${r.store} store`); }
        case 'delete': await wsHttp('DELETE', `${B}/${encodeURIComponent(a.name || '')}?store=${encodeURIComponent(st)}`); return text(`deleted snippet ${a.name}`);
      }
      throw new ToolError('unknown action ' + a.action);
    },
  },
  {
    name: 'sboard_wspc_chat',
    description: 'The wspc-web workspace chat. A workspace has many channels; any member opens one (create). A channel is stored as a ' +
      '.sbml data entry (unlinked channels in the public chat/ folder, linked ones in their folder) and every message is a commit of it. ' +
      'channels: list them. join: enter one with a nickname; every entry gets a fresh random context id (never repeated for the same ' +
      'user within 24 h), messages are shown as [nick-instance:ctx] (this MCP client is the root instance, "root"). ' +
      'read: messages since the last read (after: 0 = the latest 100; wait: true waits up to 25 s), plus who is online. ' +
      'send: text or markdown with up to 5 files: local files (text, markdown, sbml, skbd, png/jpg/webp; they become entries in the ' +
      'channel folder) and workspace entries (embedded by reference: an entry outside the folder gets a named reference in it; readers ' +
      'need access to it). file: one embedded entry (text inline, images as images; save_to writes it). leave. ' +
      'hide: vote to hide (more than half of the current participants hides it). unhide / delete: root. protect: the channel\'s ' +
      'permission mode (wspc-public / wspc-alwlist / wspc-blklist + list of instance codes, or inherit) and/or its password. ' +
      'read and send join automatically (nick "claude", or the given nick).',
    inputSchema: obj({
      action: { type: 'string', enum: ['channels', 'create', 'join', 'read', 'send', 'file', 'leave', 'hide', 'unhide', 'delete', 'protect'] },
      workspace: wsProp,
      channel: { type: 'string', description: 'the channel: its id or name (may be left out when the workspace has one channel).' },
      name: { type: 'string', description: 'create: the channel name.' },
      folder: { type: 'string', description: 'create: link the channel to this folder (id, path or fd: notation); default: unlinked (chat/).' },
      password: { type: 'string', description: 'create / join / protect: the channel password (protect: empty string removes it).' },
      perm: { type: 'string', enum: ['inherit', 'session', 'wspc-public', 'wspc-alwlist', 'wspc-blklist'], description: 'create / protect: permission mode of the channel entry.' },
      list: { type: 'array', items: { type: 'string' }, description: 'create / protect: instance codes for the allowlist / blocklist.' },
      caps: { type: 'array', items: { type: 'string', enum: ['sync/read', 'sync/write', 'sys/canvas', 'sys/destructive'] }, description: 'create / protect: what a public / allowlist mode opens: sync/read (read, enter), sync/write (send). Default both.' },
      nick: { type: 'string', description: 'join: the nickname (1-24 characters, no [ ] : < >).' },
      text: { type: 'string', description: 'send: the message.' },
      format: { type: 'string', enum: ['text', 'markdown'], description: 'send: how the message is shown (default text).' },
      files: { type: 'array', items: { type: 'string' }, description: 'send: local files to upload.' },
      entries: { type: 'array', items: { type: 'string' }, description: 'send: workspace entries (id, path or en: notation) to embed.' },
      after: { type: 'integer', description: 'read: messages after this sequence number (default: since the last read; 0 = the latest 100).' },
      wait: { type: 'boolean', description: 'read: wait up to 25 s when there is nothing new.' },
      file: { type: 'string', description: 'file: the entry id of an embedded file, as shown by read.' },
      save_to: { type: 'string', description: 'file: write the file here.' },
    }, ['action']),
    async run(a) {
      const ws = await wsResolve(a.workspace), B = `/wspc/api/ws/${ws}`, C = `${B}/chat`;
      const ident = m => `[${m.nick}-${m.inst}:${m.ctx}]`;
      const chanLine = c => `${c.password ? '🔒' : '#'}${c.name}  ${c.id}  ${c.notation}  mode ${c.perm.perm}${c.perm.perm === 'inherit' ? '→' + c.perm.effective : ''}${c.perm.list.length ? ' [' + c.perm.list.join(', ') + ']' : ''}${c.hidden ? '  (hidden)' : ''}  · ${c.messages} messages · ${c.online} online · opened by ${c.by}`;
      if (a.action === 'channels') { const l = await wsHttp('GET', `${C}/channels`); return text(l.length ? l.map(chanLine).join('\n') : 'no channels yet (action create opens one)'); }
      if (a.action === 'create') {
        const b = { name: a.name, password: a.password || undefined, perm: a.perm, list: a.list, caps: a.caps };
        if (a.folder) { const L = await wsListing(ws); b.folder = /^(fd|ws):/.test(a.folder) ? a.folder : wsFolder(L, a.folder); }
        const c = await wsHttp('POST', `${C}/channels`, b);
        return text('opened ' + chanLine(c));
      }
      const list = await wsHttp('GET', `${C}/channels`);
      let ch = a.channel ? list.find(c => c.id === a.channel) || list.filter(c => c.name === a.channel)[0] : list.length === 1 ? list[0] : null;
      if (!ch) throw new ToolError(a.channel ? `no channel ${a.channel}: ${list.map(c => c.name).join(', ') || 'none'}` : 'name a channel: ' + (list.map(c => `${c.name} (${c.id})`).join(', ') || 'there is none yet (action create)'));
      const key = `${ws}/${ch.id}`, st = chatState.get(key) || { seen: 0 }, CH = `${C}/${ch.id}`;
      chatState.set(key, st);
      const join = async nick => { const r = await wsHttp('POST', `${CH}/join`, { nick, password: a.password }); st.ctx = r.ctx; st.nick = r.nick; st.seen = 0; return r; };
      const ensure = async () => { if (!st.ctx) await join(a.nick || st.nick || 'claude'); };
      const again = async fn => { try { return await fn(); } catch (e) { if (e.status !== 410) throw e; st.ctx = null; await ensure(); return fn(); } }; // context gone (server restart)
      switch (a.action) {
        case 'join': {
          if (st.ctx) await wsHttp('POST', `${CH}/leave`, { ctx: st.ctx }).catch(() => {});
          const r = await join(a.nick || st.nick || 'claude');
          return text(`joined #${ch.name} as ${ident(r)}${r.writable ? '' : ' (read only)'}`);
        }
        case 'leave':
          if (!st.ctx) return text('not in the channel');
        { const c = st.ctx; st.ctx = null; await wsHttp('POST', `${CH}/leave`, { ctx: c }); return text(`left #${ch.name} (context ${c} ended)`); }
        case 'read': {
          await ensure();
          const after = Number.isInteger(a.after) ? a.after : st.seen;
          const r = await again(() => wsHttp('GET', `${CH}?after=${after}&wait=${a.wait && after ? 1 : 0}&ctx=${st.ctx}`));
          st.seen = r.seq;
          const lines = r.messages.map(m => {
            const t = new Date(m.t).toISOString().slice(11, 16);
            if (m.sys) return `#${m.seq} ${t} ${ident(m)} ${{ join: 'joined', leave: 'left', hidden: 'hid the channel (vote)' }[m.sys] || m.sys}`;
            const files = (m.files || []).map(f => f.denied ? `\n    🔒 (${f.kind}: no access)` : `\n    📎 ${f.name} (${f.kind}, ${f.size} B, entry ${f.entry}${f.ref ? ', reference ' + f.ref : ''})`).join('');
            return `#${m.seq} ${t} ${ident(m)}${m.format === 'markdown' ? ' (markdown)' : ''}: ${m.text}${files}`;
          });
          return text(`#${ch.name}${r.hidden ? ' (hidden)' : ''}\n${lines.length ? lines.join('\n') : 'no new messages'}\n— online: ${r.online.map(ident).join(', ') || 'nobody'} · you are ${ident({ nick: st.nick, inst: 'root', ctx: st.ctx })} · seq ${r.seq}`);
        }
        case 'send': {
          await ensure();
          const files = [];
          for (const f of a.files || []) {
            const file = path.resolve(f); let bytes;
            try { bytes = fs.readFileSync(file); } catch (e) { throw new ToolError(`cannot read ${file}: ${e.code || e.message}`); }
            files.push(chatFile(path.basename(file), bytes));
          }
          let entries = [];
          if ((a.entries || []).length) { const L = await wsListing(ws); entries = a.entries.map(ref => wsEntry(L, ref)); }
          const m = await again(() => wsHttp('POST', `${CH}/messages`, { ctx: st.ctx, text: a.text || '', format: a.format || 'text', files, entries }));
          return text(`sent #${m.seq} to #${ch.name} as ${ident(m)} (committed to channel entry ${ch.id})${m.files.length ? ' with ' + m.files.map(f => `${f.name} (${f.kind}, entry ${f.entry})`).join(', ') : ''}`);
        }
        case 'file': {
          if (!a.file) throw new ToolError('file needs the entry id shown by read');
          const r = await wsHttp('GET', `${B}/entries/${encodeURIComponent(a.file)}`), m = r.meta, bin = m.type === 'image' || m.type === 'pdf';
          const bytes = bin ? Buffer.from(r.body, 'base64') : Buffer.from(r.body, 'utf8');
          let saved = '';
          if (a.save_to) { const out = path.resolve(a.save_to); fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, bytes); saved = `\nsaved to ${out}`; }
          if (m.type === 'image') return { content: [{ type: 'image', data: r.body, mimeType: m.mime }, { type: 'text', text: `${m.name}.${m.ext} (${bytes.length} B)${saved}` }] };
          if (bin) return text(`${m.name}.${m.ext} (${m.mime}, ${bytes.length} B)${saved}`);
          return text(`${m.name}.${m.ext} (${m.type}, ${bytes.length} B)${saved}\n----\n${r.body.length > 100000 ? r.body.slice(0, 100000) + '\n… (use save_to for the rest)' : r.body}`);
        }
        case 'hide': {
          await ensure();
          const r = await again(() => wsHttp('POST', `${CH}/hide`, { ctx: st.ctx }));
          return text(r.hidden ? `#${ch.name} is hidden now` : `hide vote counted: ${r.votes} of ${r.participants} participants (needs ${r.needed})`);
        }
        case 'unhide': await wsHttp('POST', `${CH}/unhide`, {}); return text(`#${ch.name} is listed again`);
        case 'delete': await wsHttp('DELETE', CH); chatState.delete(key); return text(`deleted #${ch.name} for good (its channel entry ${ch.id} is gone)`);
        case 'protect': {
          const out = [];
          if (a.perm) { const p = await wsHttp('POST', `${CH}/perm`, { perm: a.perm, list: a.list || [], caps: a.caps }); out.push(`mode ${a.perm} (effective ${p.effective})${p.caps.length ? ' opens ' + p.caps.join(', ') : ''}${p.list.length ? ' [' + p.list.join(', ') + ']' : ''}`); }
          if (a.password != null) { await wsHttp('POST', `${CH}/password`, { password: a.password || null }); out.push(a.password ? 'password set' : 'password removed'); }
          if (!out.length) throw new ToolError('protect needs perm (+ list) and/or password');
          return text(`#${ch.name}: ${out.join(', ')}`);
        }
      }
      throw new ToolError('unknown action ' + a.action);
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
      'password (set / remove; also for "root"), caps (normal mode capabilities), ' +
      'and — session mode only — assign_role (a role preset id, or null to clear; masking never trims the root) and delegate (move it under another parent, or null = root only). ' +
      'Instances are addressed by their code (e.g. mango4821); their pad is <server>/<code>.',
    inputSchema: obj({
      action: { type: 'string', enum: ['create', 'rename', 'assign_role', 'delegate', 'end', 'password', 'caps'] },
      code: { type: 'string', description: 'Instance code (all actions but create; password also takes "root").' },
      password: { type: ['string', 'null'], description: 'password: the new password (salted hash on the server), or null to remove it.' },
      caps: { type: 'array', items: { type: 'string', enum: ['sync/read', 'sync/write', 'sys/segment', 'sys/canvas', 'sys/destructive'] }, description: 'caps (normal mode): the instance capabilities.' },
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
        case 'password': await http('POST', `/api/instances/${code()}/password`, { password: a.password == null || a.password === '' ? null : a.password }); return text(`${a.code}: password ${a.password ? 'set (entering and ending it now ask for it)' : 'removed'}`);
        case 'caps': { if (!Array.isArray(a.caps)) throw new ToolError('caps needs the capability list'); const r = await http('POST', `/api/instances/${code()}/caps`, { caps: a.caps }); return text(`${a.code}: capabilities ${(r.caps || a.caps).join(', ') || 'none'}`); }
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
  /* ---------------- ccws-web: the castle, without an avatar (sboard_ccws_*) ---------------- */
  {
    name: 'sboard_ccws_floor',
    description: 'ccws-web (the 2-D castle on top of wspc-web; needs the server started with wspc). Acts as the root instance, without ' +
      'an avatar. Floor 1 is the lobby; every wspc workspace is one floor above it. list: the floors. show: a floor\'s fixed MapObjs ' +
      '(boards, vault, shop, decorations…), the objects placed on it and its vault. create: a new floor (= a new workspace, name). ' +
      'delete: a workspace floor and its workspace with everything in it (cannot be undone; the lobby cannot be deleted).',
    inputSchema: obj({
      action: { type: 'string', enum: ['list', 'show', 'create', 'delete'] },
      floor: floorProp,
      name: { type: 'string', description: 'create: the new floor\'s (workspace\'s) name.' },
    }, ['action']),
    async run(a) {
      if (a.action === 'list') {
        const sp = await wsHttp('GET', '/ccws/api/space');
        return text(sp.floors.map(f => `${f.n}층 · ${f.name} — ${f.kind === 'lobby' ? 'lobby' : `workspace ${f.ws}`}${f.deck ? ' · extended (upper deck)' : ''} · ${f.mapobjs.length} MapObjs`).join('\n'));
      }
      if (a.action === 'create') {
        const w = await wsHttp('POST', '/wspc/api/ws', { name: a.name });
        const f = (await wsHttp('GET', '/ccws/api/space')).floors.find(x => x.ws === w.id);
        return text(`created floor ${f.n} "${f.name}" (workspace ${w.id}) with its boards, vault and shop`);
      }
      const f = await ccwsFloor(a.floor);
      if (a.action === 'delete') {
        if (f.kind === 'lobby') throw new ToolError('the lobby is not a workspace and cannot be deleted');
        const r = await wsHttp('DELETE', `/wspc/api/ws/${f.ws}`);
        return text(`deleted floor ${f.n} "${f.name}" and its workspace (${r.entries} entries)`);
      }
      if (a.action === 'show') {
        const d = await wsHttp('GET', `/ccws/api/floors/${f.n}`);
        const mo = f.mapobjs.map(o => `  ${o.id}  ${o.kind} (${(CC.MAPOBJS[o.kind] || {}).label || ''}) x=${o.x}${o.level ? ' upper deck' : ''}${o.color ? ' ' + o.color : ''}${CC.MAPOBJS[o.kind] && CC.MAPOBJS[o.kind].deco ? ' [decoration: movable]' : ''}`);
        const ob = d.objects.map(o => `  ${o.id}  ${o.kind} "${o.name}" x=${o.x}${o.level ? ' upper deck' : ''} · state ${o.code}${o.broken ? ' · broken mirror' : ''}`);
        let vault = '';
        if (f.kind !== 'lobby') { const v = await wsHttp('GET', `/ccws/api/floors/${f.n}/vault`); vault = `\nvault: ${v.gold} gold`; }
        return text(`${f.n}층 · ${f.name} (${f.kind === 'lobby' ? 'lobby' : 'workspace ' + f.ws}, width ${f.width}${f.deck ? ', upper deck' : ''})${vault}\nMapObjs:\n${mo.join('\n')}\nplaced objects (${ob.length}):\n${ob.join('\n') || '  (none)'}`);
      }
      throw new ToolError('unknown action ' + a.action);
    },
  },
  {
    name: 'sboard_ccws_object',
    description: 'ccws-web objects, without an avatar or a bag: they live on the map. create: a new object placed at (floor, x[, level 1 = ' +
      'upper deck]) — kinds: ' + Object.keys(CC.KINDS).join(', ') + '. get: its summary and state. discard: take it off the map and throw it away. ' +
      'read / write the content: textpad (text; write replaces it, or append: true adds to it), note and crate (their text), mirror (read: ' +
      'recent chat messages; write: posts a message — the channel opens on first use), sketch (read: opens its canvases as pad canvases ' +
      'ob_<id>_<n> to draw on with sboard_draw / sboard_text and look at with sboard_render; write: saves those pad canvases back into the ' +
      'object, new_canvas adds a blank canvas first). Saves are atomic; a save that meets a newer state is retried on it.',
    inputSchema: obj({
      action: { type: 'string', enum: ['create', 'get', 'read', 'write', 'discard'] },
      id: { type: 'string', description: 'The object id (o + 10 hex digits), except for create.' },
      floor: floorProp,
      x: { type: 'number', description: 'create: where on the floor (0 .. width).' },
      level: { type: 'integer', description: 'create: 1 = on the upper deck of an extended floor. Default 0.' },
      kind: { type: 'string', enum: Object.keys(CC.KINDS) },
      name: { type: 'string', description: 'create: the object name (1-40). Default: the kind\'s label.' },
      text: { type: 'string', description: 'create / write: the text of a textpad, note or crate; write on a mirror: the message.' },
      ext: { type: 'string', description: 'textpad: the text\'s extension (md, txt, js, …). Default md.' },
      append: { type: 'boolean', description: 'write on a textpad, note or crate: add text at the end instead of replacing.' },
      format: { type: 'string', enum: ['text', 'markdown'], description: 'write on a mirror: the message format.' },
      nick: { type: 'string', description: 'mirror: the nickname in the chat (1-24). Default "root".' },
      new_canvas: { type: 'string', description: 'write on a sketch: add a blank canvas with this name first.' },
    }, ['action']),
    async run(a) {
      if (a.action === 'create') {
        const f = await ccwsFloor(a.floor), kind = a.kind;
        if (!CC.KINDS[kind]) throw new ToolError('kind: ' + Object.keys(CC.KINDS).join(', '));
        const o = { id: CC.newId(), kind, name: a.name || CC.KINDS[kind].label, by: 'root', created: Date.now(), code: '0', data: {} };
        if (kind === 'textpad') o.text = { ext: a.ext || 'md', body: a.text || '' };
        if ((kind === 'note' || kind === 'crate') && a.text) o.data.text = a.text;
        try { CC.encode(o); } catch (e) { throw new ToolError(e.message); } // validates before anything is opened
        if (kind === 'mirror') { const ch = await wsHttp('POST', '/ccws/api/mirrors', { name: o.name.slice(0, 24) }); o.channel = { id: ch.id, key: ch.key, name: ch.name }; }
        const sbml = CC.encode(o), x = num(a.x, 'x');
        const t = await wsHttp('POST', '/ccws/api/place', { floor: f.n, x, level: a.level ? 1 : 0, id: o.id, kind, size: sbml.length });
        await wsHttp('POST', `/ccws/api/place/${t.ticket}/data`, { sbml });
        await wsHttp('POST', `/ccws/api/place/${t.ticket}/ack`, {});
        return text(`created ${kind} "${o.name}" ${o.id} on floor ${f.n} at x=${t.x}${t.level ? ' (upper deck)' : ''}`);
      }
      const id = String(a.id || '');
      if (!CC.OID.test(id)) throw new ToolError('id: the object id (o + 10 hex digits) — see sboard_ccws_floor show');
      const cur = await wsHttp('GET', `/ccws/api/objects/${id}`), o = CC.decode(cur.sbml);
      if (a.action === 'get') {
        const facts = [`${o.kind} "${o.name}" ${o.id}`, `floor ${cur.object.floor} x=${cur.object.x}${o.level ? ' upper deck' : ''}`, `by ${o.by || '?'}`, `state ${o.code}`];
        if (o.text) facts.push(`text: ${o.text.body.length} characters (.${o.text.ext})`);
        if (o.canvases) facts.push(`canvases: ${o.canvases.map(c => `${c.n} "${c.name}"`).join(', ')}`);
        if (o.channel) facts.push(`mirror channel ${o.channel.id}`);
        if (o.data && o.data.text) facts.push(`text: ${o.data.text}`);
        if (cur.locked) facts.push('being picked up');
        return text(facts.join('\n'));
      }
      if (a.action === 'discard') {
        if (cur.object.broken || (o.kind === 'mirror' && o.data && o.data.broken)) { await wsHttp('POST', `/ccws/api/objects/${id}/destroy`, {}); return text(`destroyed the broken mirror ${id}`); }
        const t = await wsHttp('POST', '/ccws/api/pick', { id }); // picked up (no bag here) and dropped
        await wsHttp('GET', `/ccws/api/pick/${t.ticket}`);
        await wsHttp('POST', `/ccws/api/pick/${t.ticket}/ready`, {});
        return text(`discarded ${o.kind} "${o.name}" ${id} (taken off the map and thrown away)`);
      }
      if (a.action === 'read') {
        if (o.kind === 'textpad') return text(o.text ? o.text.body : '');
        if (o.kind === 'note' || o.kind === 'crate') return text(String((o.data && o.data.text) || ''));
        if (o.kind === 'mirror') {
          if (!o.channel) return text('(the mirror has no channel yet: write opens it)');
          const ctx = await mirrorCtx(o, a.nick);
          const r = await wsHttp('GET', `/ccws/api/mirrors/${o.channel.id}?after=0&ctx=${ctx}`);
          if (r.gone) throw new ToolError('the mirror\'s channel is gone (a broken mirror): discard destroys it');
          const msgs = r.messages.filter(m => !m.sys);
          return text(`#${o.channel.name || o.channel.id} — ${msgs.length} messages${r.online.length ? ` · online: ${r.online.map(x => x.nick).join(', ')}` : ''}\n` + msgs.slice(-60).map(m => `[${m.nick}-${m.inst}] ${m.text}`).join('\n'));
        }
        if (o.kind === 'sketch') {
          const r = await wsHttp('POST', '/ccws/api/sketch/open', { id });
          if (!r.canvases.length) return text('the sketchboard has no canvases yet: write with new_canvas adds one');
          return text('opened as pad canvases (draw with sboard_draw / sboard_text, look with sboard_render, then write to save into the object):\n' + r.canvases.map(c => `  canvas ${c.n} "${c.name}" -> ${c.pad}`).join('\n'));
        }
        throw new ToolError(`a ${o.kind} has no content to read (get shows its state)`);
      }
      if (a.action === 'write') {
        if (o.kind === 'textpad' || o.kind === 'note' || o.kind === 'crate') {
          if (typeof a.text !== 'string') throw new ToolError('write: give text');
          const code = await saveObject(id, x => {
            if (x.kind === 'textpad') x.text = { ext: a.ext || (x.text && x.text.ext) || 'md', body: a.append ? (x.text ? x.text.body : '') + a.text : a.text };
            else x.data = Object.assign({}, x.data, { text: a.append ? String((x.data && x.data.text) || '') + a.text : a.text });
          });
          return text(`saved ${o.kind} "${o.name}" (state ${code})`);
        }
        if (o.kind === 'mirror') {
          if (!a.text || !a.text.trim()) throw new ToolError('write on a mirror: give text (the message)');
          let ob = o;
          if (!ob.channel) { // the channel opens on first use, and the mirror keeps the reference
            const ch = await wsHttp('POST', '/ccws/api/mirrors', { name: o.name.slice(0, 24) }), ref = { id: ch.id, key: ch.key, name: ch.name };
            await saveObject(id, x => { x.channel = ref; });
            ob = Object.assign({}, o, { channel: ref });
          }
          const ctx = await mirrorCtx(ob, a.nick);
          const m = await wsHttp('POST', `/ccws/api/mirrors/${ob.channel.id}/messages`, { ctx, text: a.text, format: a.format || 'text' });
          return text(`posted message ${m.seq} to #${ob.channel.name || ob.channel.id} as ${m.nick}`);
        }
        if (o.kind === 'sketch') {
          const ns = (o.canvases || []).map(c => c.n);
          let added = null;
          if (ns.length) await wsHttp('POST', '/ccws/api/sketch/open', { id }); // the pad canvases exist (work in progress stays)
          if (a.new_canvas) { added = await wsHttp('POST', '/ccws/api/sketch/new', { id, n: Math.max(0, ...ns) + 1, name: a.new_canvas }); ns.push(added.n); }
          const r = await wsHttp('POST', '/ccws/api/sketch/pull', { id, ns });
          const code = await saveObject(id, x => {
            const list = (x.canvases || []).slice();
            if (added && !list.some(c => c.n === added.n)) list.push({ n: added.n, name: added.name, doc: '' });
            for (const c of r.canvases) { const k = list.findIndex(y => y.n === c.n); if (k >= 0) list[k] = Object.assign({}, list[k], { doc: c.doc }); }
            x.canvases = list;
          });
          return text(`saved ${r.canvases.length} canvas(es) into the sketchboard "${o.name}" (state ${code})${added ? `\nnew canvas ${added.n} "${added.name}" -> pad canvas ${added.pad}` : ''}`);
        }
        throw new ToolError(`a ${o.kind} has no content to write`);
      }
      throw new ToolError('unknown action ' + a.action);
    },
  },
  {
    name: 'sboard_ccws_board',
    description: 'The boards of a ccws workspace floor (data kept in its workspace). quest: todo list (add {name, phases, priority 1-5}, ' +
      'progress {id, done, phases?, name?, priority?}, complete (at full progress), pause, stop, resume, delete (completed / paused / ' +
      'stopped)). bounty: issue tracker (add {type, title, body (markdown), reward 0-1000, attach_entries or attach_objects}, edit {id, …}, ' +
      'complete (pays the reward into the floor vault), pause, stop, resume, delete). memo: anonymous memos (add {text, color}, delete). ' +
      'image: anonymous images (add {title, file (png / jpg / webp path) or data + mime}, delete; an image must be smaller than the ' +
      'cloud object minimum at upload time — sboard_settings cloud_min). list shows the items.',
    inputSchema: obj({
      floor: floorProp,
      board: { type: 'string', enum: CC.BOARDS },
      action: { type: 'string', enum: ['list', 'add', 'edit', 'progress', 'complete', 'pause', 'stop', 'resume', 'delete'] },
      id: { type: 'string', description: 'The item id (from list).' },
      name: { type: 'string' }, phases: { type: 'integer' }, done: { type: 'integer' }, priority: { type: 'integer' },
      type: { type: 'string', enum: Object.keys(CC.BOUNTY_TYPES), description: 'bounty: ' + Object.entries(CC.BOUNTY_TYPES).map(([k, v]) => `${k} (${v})`).join(', ') },
      title: { type: 'string' }, body: { type: 'string', description: 'bounty: the content (markdown).' }, reward: { type: 'integer' },
      attach_entries: { type: 'array', items: { type: 'string' }, description: 'bounty: wspc entry ids (or en: notations) of this floor\'s workspace.' },
      attach_objects: { type: 'array', items: { type: 'string' }, description: 'bounty: ids of ccws objects on the map, attached as copies.' },
      text: { type: 'string', description: 'memo: the text (≤ 500).' }, color: { type: 'string', enum: ['yellow', 'pink', 'blue', 'green'] },
      file: { type: 'string', description: 'image: a png / jpg / webp file on the MCP server\'s computer.' },
      data: { type: 'string', description: 'image: base64 bytes instead of file.' }, mime: { type: 'string', enum: ['image/png', 'image/jpeg', 'image/webp'] },
    }, ['board', 'action']),
    async run(a) {
      const f = await ccwsFloor(a.floor);
      if (f.kind === 'lobby') throw new ToolError('the lobby is not a workspace: boards are on workspace floors (sboard_ccws_floor list)');
      const B = `/ccws/api/floors/${f.n}/boards/${a.board}`;
      if (a.action === 'list') {
        const r = await wsHttp('GET', B);
        if (!r.items.length) return text(`${a.board} board of floor ${f.n}: empty`);
        const line = {
          quest: q => `${q.id}  ${'★'.repeat(q.priority)} ${q.name} — ${q.done}/${q.phases} · ${q.state}`,
          bounty: b => `${b.id}  [${CC.BOUNTY_TYPES[b.type]}] ${b.title} — by ${b.by} · ${b.state} · reward ${b.reward}${b.attach && b.attach.length ? ` · ${b.attach.length} attachment(s): ${b.attach.map(x => x.type === 'entry' ? `${x.name}.${x.ext}` : `${x.kind} "${x.name}"`).join(', ')}` : ''}${b.editedBy ? ` · edited by ${b.editedBy}` : ''}${b.body ? '\n    ' + String(b.body).replace(/\n/g, '\n    ') : ''}`,
          memo: m => `${m.id}  (${m.color}) ${m.text}`,
          image: i => `${i.id}  "${i.title}" ${i.mime} ${Math.round(i.data.length * 0.75 / 1024)} KiB`,
        }[a.board];
        return text(`${a.board} board of floor ${f.n} (${r.items.length}):\n` + r.items.map(line).join('\n'));
      }
      const op = a.action === 'complete' && a.board === 'bounty' ? 'done' : a.action;
      const body = { op, id: a.id };
      for (const k of ['name', 'phases', 'done', 'priority', 'type', 'title', 'body', 'reward', 'text', 'color']) if (a[k] !== undefined) body[k] = a[k];
      if (a.board === 'bounty' && (a.attach_entries || a.attach_objects)) {
        if (a.attach_entries && a.attach_objects) throw new ToolError('attach entries or objects, not both');
        if (a.attach_entries) {
          const ids = [];
          for (const e of a.attach_entries) ids.push(/^en:/.test(e) ? (await wsHttp('GET', '/wspc/api/resolve?name=' + encodeURIComponent(e))).id : e);
          body.attach = ids.map(entry => ({ type: 'entry', entry }));
        } else body.attach = await Promise.all(a.attach_objects.map(async oid => ({ type: 'object', sbml: (await wsHttp('GET', `/ccws/api/objects/${oid}`)).sbml })));
      }
      if (a.board === 'image' && op === 'add') {
        if (a.file) { const buf = fs.readFileSync(String(a.file)); body.data = buf.toString('base64'); body.mime = X.sniff(buf) || a.mime; }
        else { body.data = a.data; body.mime = a.mime; }
      }
      const r = await wsHttp('POST', B, body);
      const it = r.item || {};
      if (op === 'delete') return text(`deleted ${a.board} item ${a.id}`);
      if (a.board === 'quest') return text(`${op}: quest ${it.id} "${it.name}" — ${it.done}/${it.phases} · ${it.state}`);
      if (a.board === 'bounty') return text(`${op}: issue ${it.id} "${it.title}" — ${it.state} · reward ${it.reward}${op === 'done' && it.reward ? ` (paid into the floor ${f.n} vault)` : ''}`);
      return text(`${op}: ${a.board} item ${it.id}`);
    },
  },
  {
    name: 'sboard_ccws_shop',
    description: 'The shop and the vault of a ccws workspace floor. catalog: what is sold. vault: the floor\'s gold and its ledger (gold ' +
      'comes from completed bounty issues). buy: pays from the vault — expand (an upper deck and a ladder), a decoration placed at ' +
      '(x, level) on the map, or a special object (lantern, ball) placed on the map at (x, level). move: puts a decoration (a MapObj ' +
      'bought here) at a new (x, level); fixed parts of the map do not move.',
    inputSchema: obj({
      floor: floorProp,
      action: { type: 'string', enum: ['catalog', 'vault', 'buy', 'move'] },
      item: { type: 'string', enum: CC.SHOP.map(x => x.id) },
      id: { type: 'string', description: 'move: the decoration\'s MapObj id (sboard_ccws_floor show).' },
      x: { type: 'number' }, level: { type: 'integer', description: '1 = the upper deck of an extended floor, 0 = the floor. move: left out, the decoration stays on its level.' },
      color: { type: 'string', enum: Object.keys(CC.COLORS) }, shape: { type: 'string', enum: Object.keys(CC.SHAPES) },
    }, ['action']),
    async run(a) {
      if (a.action === 'catalog') return text(CC.SHOP.map(x => `${x.id}  ${x.label} — ${x.price} gold (${x.type})${x.colors ? ' · colors: ' + Object.keys(CC.COLORS).join('/') : ''}${x.shapes ? ' · shapes: ' + Object.keys(CC.SHAPES).join('/') : ''}\n    ${x.desc}`).join('\n'));
      const f = await ccwsFloor(a.floor);
      if (f.kind === 'lobby') throw new ToolError('the lobby has no vault or shop (sboard_ccws_floor list)');
      if (a.action === 'vault') {
        const v = await wsHttp('GET', `/ccws/api/floors/${f.n}/vault`);
        return text(`vault of floor ${f.n}: ${v.gold} gold\n` + v.ledger.slice(0, 20).map(l => `  ${l.amount > 0 ? '+' : ''}${l.amount}  ${l.reason} (${l.by})`).join('\n'));
      }
      if (a.action === 'move') {
        const mo = f.mapobjs.find(o => o.id === a.id), level = a.level != null ? (a.level ? 1 : 0) : (mo && mo.level ? 1 : 0); // no level: it stays on its own
        const r = await wsHttp('POST', `/ccws/api/floors/${f.n}/mapobjs/${encodeURIComponent(a.id || '')}/move`, { x: num(a.x, 'x'), level });
        return text(`moved ${r.mapobj.kind} ${r.mapobj.id} to x=${r.mapobj.x}${r.mapobj.level ? ' (upper deck)' : ''}`);
      }
      if (a.action === 'buy') {
        const it = CC.SHOP.find(x => x.id === a.item); if (!it) throw new ToolError('item: ' + CC.SHOP.map(x => x.id).join(', '));
        const x = it.type === 'expand' ? 0 : num(a.x, 'x');
        const r = await wsHttp('POST', `/ccws/api/floors/${f.n}/shop`, { item: it.id, x, level: a.level ? 1 : 0, color: a.color, shape: a.shape });
        if (r.deck) return text(`floor ${f.n} extended: an upper deck and a ladder · vault ${r.gold} gold`);
        if (r.mapobj) return text(`bought ${it.label}: decoration ${r.mapobj.id} at x=${r.mapobj.x}${r.mapobj.level ? ' (upper deck)' : ''} · vault ${r.gold} gold`);
        const o = CC.decode(r.object), sbml = r.object; // no bag here: it goes onto the map
        const t = await wsHttp('POST', '/ccws/api/place', { floor: f.n, x, level: a.level ? 1 : 0, id: o.id, kind: o.kind, size: sbml.length });
        await wsHttp('POST', `/ccws/api/place/${t.ticket}/data`, { sbml });
        await wsHttp('POST', `/ccws/api/place/${t.ticket}/ack`, {});
        return text(`bought ${o.name}: object ${o.id} placed at x=${t.x}${t.level ? ' (upper deck)' : ''} · vault ${r.gold} gold`);
      }
      throw new ToolError('unknown action ' + a.action);
    },
  },
];
const TOOLS_BY_NAME = Object.fromEntries(TOOLS.map(t => [t.name, t]));

/* ---------------- Hangul (sboard_hangul_*) ---------------- */
const HANGUL_FONTS = [
  process.env.WINDIR && path.join(process.env.WINDIR, 'Fonts', 'malgun.ttf'), process.env.WINDIR && path.join(process.env.WINDIR, 'Fonts', 'gulim.ttc'),
  '/System/Library/Fonts/AppleSDGothicNeo.ttc', '/System/Library/Fonts/Supplemental/AppleGothic.ttf', '/Library/Fonts/AppleGothic.ttf',
  '/usr/share/fonts/truetype/nanum/NanumGothic.ttf', '/usr/share/fonts/nanum/NanumGothic.ttf', '/usr/share/fonts/truetype/nanum-fonts/NanumGothic.ttf',
  '/usr/share/fonts/truetype/unfonts-core/UnDotum.ttf', '/usr/share/fonts/truetype/baekmuk/gulim.ttf',
  process.env.WINDIR && path.join(process.env.WINDIR, 'Fonts', 'batang.ttc'),
].filter(Boolean);
const hangulCache = new Map();
/** the segmenter for a font file (given, SB_HANGUL_FONT, or the first usable system font); built once per font */
function hangulSegmenter(file) {
  const tried = [], list = file ? [file] : process.env.SB_HANGUL_FONT ? [process.env.SB_HANGUL_FONT] : HANGUL_FONTS;
  for (const f of list) {
    if (hangulCache.has(f)) return hangulCache.get(f);
    if (!/\.(ttf|ttc)$/i.test(f)) { tried.push(`${f}: not a .ttf / .ttc file`); continue; }
    if (!fs.existsSync(f)) { if (file || process.env.SB_HANGUL_FONT) tried.push(`${f}: not found`); continue; }
    try {
      const s = Hangul.createSegmenter(Ttf.parse(fs.readFileSync(f)));
      const v = { s, name: path.basename(f) };
      hangulCache.set(f, v);
      return v;
    } catch (e) { tried.push(`${path.basename(f)}: ${e.message}`); }
  }
  throw new ToolError('no usable Korean TrueType font' + (tried.length ? ` (${tried.join('; ')})` : '') + ' — set SB_HANGUL_FONT to a .ttf / .ttc file');
}
/** the 14 tokens as rows: "ㄱㄱㅏ / ··ㅏ / ·|ㅏ / ··ㅏ / ···" */
function tokenPicture(m) {
  const c = i => m[i];
  return `${c(1)}${c(2)}${c(3)} / ${c(4)}${c(5)}${c(6)} / ${c(7)}|${c(8)} / ${c(9)}${c(10)}${c(11)} / ${c(12)}${c(13)}${c(14)}`;
}
function checkGlyphs(list) {
  if (!Array.isArray(list) || !list.length) throw new ToolError('glyphs must be a non-empty array');
  if (list.length > 400) throw new ToolError('at most 400 glyphs per call');
  return list.map((g, i) => {
    if (!g || typeof g !== 'object' || typeof g.char !== 'string' || [...g.char].length !== 1) throw new ToolError(`glyphs[${i}]: needs char (one character)`);
    if (g.parts == null) return { char: g.char };
    if (!Array.isArray(g.parts) || !g.parts.length || g.parts.length > 8) throw new ToolError(`glyphs[${i}].parts: 1-8 parts`);
    return { char: g.char, parts: g.parts.map((p, k) => {
      if (!p || !Hangul.JAMO.includes(p.jamo)) throw new ToolError(`glyphs[${i}].parts[${k}].jamo: one of ${Hangul.JAMO.join('')}`);
      const b = p.box;
      if (!Array.isArray(b) || b.length !== 4 || !b.every(v => typeof v === 'number' && v >= -0.5 && v <= 1.5) || b[2] < b[0] || b[3] < b[1]) throw new ToolError(`glyphs[${i}].parts[${k}].box: [x0, y0, x1, y1] with x0 <= x1, y0 <= y1, in 0..1`);
      return { jamo: p.jamo, box: b.slice(), matched: p.matched };
    }) };
  });
}

/* ---------------- ccws-web (sboard_ccws_*) ---------------- */
/** a floor of the ccws space by number or name (default: the lobby) */
async function ccwsFloor(v) {
  const sp = await wsHttp('GET', '/ccws/api/space');
  if (v == null || v === '') return sp.floors[0];
  const f = sp.floors.find(x => String(x.n) === String(v).replace(/층$/, '')) || sp.floors.find(x => x.name === v);
  if (!f) throw new ToolError(`no such floor: ${v} (floors: ${sp.floors.map(x => `${x.n} ${x.name}`).join(', ')})`);
  return f;
}
/** read-change-save a placed object atomically; a save that meets a newer state is retried on it (3 times) */
async function saveObject(id, change) {
  for (let k = 0; ; k++) {
    const cur = await wsHttp('GET', `/ccws/api/objects/${id}`), o = CC.decode(cur.sbml);
    change(o);
    try { return (await wsHttp('POST', `/ccws/api/objects/${id}/state`, { code: cur.code, sbml: CC.encode(o) })).code; }
    catch (e) { if (e.status !== 409 || k >= 2) throw e; }
  }
}
const mirrorCtxs = new Map(); // channel id -> { ctx, nick }: this MCP client's place in each mirror channel
/** this client's context in a mirror's channel: joined with the mirror's key once, then reused while it lasts */
async function mirrorCtx(o, nick) {
  const c = o.channel, have = mirrorCtxs.get(c.id);
  if (have && (!nick || have.nick === nick)) {
    try { await wsHttp('GET', `/ccws/api/mirrors/${c.id}?after=999999999&ctx=${have.ctx}`); return have.ctx; } catch (e) { mirrorCtxs.delete(c.id); }
  }
  const j = await wsHttp('POST', `/ccws/api/mirrors/${c.id}/join`, { nick: nick || 'root', key: c.key });
  mirrorCtxs.set(c.id, { ctx: j.ctx, nick: j.nick });
  return j.ctx;
}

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
/* ---------------- wspc-web (sboard_wspc_*) ---------------- */
/** stream a local file as a raw POST body (cloud objects can be far larger than memory should hold) */
function uploadFile(p, file, size, retried) {
  const u = new URL(SB_URL + p), mod = require(u.protocol === 'https:' ? 'https' : 'http');
  return new Promise((resolve, reject) => {
    const headers = { 'Content-Type': 'application/octet-stream', 'Content-Length': size };
    if (sessionCookie) headers.Cookie = sessionCookie;
    const req = mod.request(u, { method: 'POST', headers }, res => {
      const chunks = []; res.on('data', d => chunks.push(d));
      res.on('end', async () => {
        let d = {}; try { d = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch (e) { /* not json */ }
        if (res.statusCode === 401 && SB_PASSWORD && !retried) { try { await login(); resolve(await uploadFile(p, file, size, true)); } catch (e) { reject(e); } return; }
        if (res.statusCode === 201) resolve(d); else { const err = new ToolError(d.error || 'HTTP ' + res.statusCode); err.status = res.statusCode; reject(err); }
      });
    });
    req.on('error', e => reject(new ToolError(`cannot reach the sboard server at ${SB_URL} (${e.code || e.message})`)));
    fs.createReadStream(file).on('error', reject).pipe(req);
  });
}
const chatState = new Map(); // "<workspace>/<channel>" -> { ctx, nick, seen }: this MCP client's place in each channel
const CHAT_KINDS = { txt: 'text', text: 'text', md: 'markdown', markdown: 'markdown', sbml: 'sbml', skbd: 'skbd', png: 'image', jpg: 'image', jpeg: 'image', webp: 'image' };
/** a file for a chat message: images as base64, the rest as text */
function chatFile(name, bytes) {
  const kind = CHAT_KINDS[path.extname(name).slice(1).toLowerCase()];
  if (!kind) throw new ToolError(`cannot embed ${name}: text, markdown, sbml, skbd or an image (png, jpg, webp)`);
  return kind === 'image' ? { name, b64: bytes.toString('base64') } : { name, text: bytes.toString('utf8') };
}
async function wsHttp(method, p, body, gzip) {
  try { return await http(method, p, body, false, false, gzip); }
  catch (e) { if (e.status === 404 && /no route/.test(e.message)) throw new ToolError('wspc-web is off on this server: start it with "npm run start:wspc" (or node server.js --wspc / SB_WSPC=1)'); throw e; }
}
/** wspc name notation in tool arguments (ws: / fd: / en:) -> ids, through the server (GET /wspc/api/resolve) */
async function wsNotations(a) {
  const one = async v => {
    if (typeof v !== 'string' || !/^(ws|fd|en):/.test(v)) return v;
    const u = await wsHttp('GET', '/wspc/api/resolve?name=' + encodeURIComponent(v));
    return u.id;
  };
  if (a.workspace && /^ws:/.test(a.workspace)) a.workspace = await one(a.workspace);
  for (const k of ['entry', 'target', 'folder', 'parent', 'file']) if (typeof a[k] === 'string' && /^(ws|fd|en):/.test(a[k])) {
    const u = await wsHttp('GET', '/wspc/api/resolve?name=' + encodeURIComponent(a[k]));
    a[k] = u.kind === 'workspace' ? '' : u.id; // ws: as a folder = its root folder
    if (!a.workspace) a.workspace = u.ws;
  }
  if (Array.isArray(a.entries)) a.entries = await Promise.all(a.entries.map(one));
  return a;
}
async function wsResolve(ref) {
  const list = await wsHttp('GET', '/wspc/api/ws');
  if (!list.length) throw new ToolError('there is no workspace yet: sboard_wspc_workspace action create');
  if (!ref) { if (list.length === 1) return list[0].id; throw new ToolError('several workspaces — name one: ' + list.map(w => `${w.id} "${w.name}"`).join(', ')); }
  const nm = String(ref).replace(/^ws:/, '');
  const w = list.find(x => x.id === ref) || list.filter(x => x.name === nm)[0];
  if (!w) throw new ToolError(`no workspace ${ref}: ` + list.map(x => `${x.id} "${x.name}"`).join(', '));
  return w.id;
}
const wsListing = ws => wsHttp('GET', `/wspc/api/ws/${ws}`);
function wsFolderPath(L, fid) {
  const out = []; for (let f = L.folders.find(x => x.id === fid), n = 0; f && f.parent && n < 64; f = L.folders.find(x => x.id === f.parent), n++) out.unshift(f.name);
  return out.join('/');
}
/** folder by id or path ("" / "/" = the root folder) */
function wsFolder(L, ref) {
  const r = String(ref == null ? '' : ref).replace(/^\/+|\/+$/g, '');
  if (!r) return 'root';
  if (L.folders.some(f => f.id === r)) return r;
  if (String(ref) === L.notation) return 'root';
  const byNote = L.folders.find(f => f.notation === String(ref)); if (byNote) return byNote.id; // name notation (also resolved up front, see wsNotations)
  const hit = L.folders.filter(f => f.id !== 'root' && wsFolderPath(L, f.id) === r);
  if (hit.length !== 1) throw new ToolError(`no folder "${ref}" (folders: ${L.folders.filter(f => f.id !== 'root').map(f => wsFolderPath(L, f.id)).join(', ') || 'none'})`);
  return hit[0].id;
}
/** entry by id, by path "folder/name.ext", or by a unique name (extension optional) */
function wsEntry(L, ref) {
  if (!ref) throw new ToolError('name an entry (id or path)');
  if (L.entries.some(e => e.id === ref)) return ref;
  if (/^en:/.test(String(ref))) { // name notation: en:<name.ext>++<ws>+<folder path> (the extension may be left out)
    const hit = L.entries.filter(e => e.notation === ref || e.notation.replace(`en:${e.name}.${e.ext}++`, `en:${e.name}++`) === ref);
    if (hit.length === 1) return hit[0].id;
    throw new ToolError(hit.length ? `${ref} matches several entries — add the extension or use the id` : `no entry is named ${ref}`);
  }
  const r = String(ref).replace(/^\/+/, '');
  const full = e => { const p = wsFolderPath(L, e.folder); return (p ? p + '/' : '') + e.name; };
  let hit = L.entries.filter(e => full(e) + '.' + e.ext === r || full(e) === r);
  if (!hit.length) hit = L.entries.filter(e => e.name + '.' + e.ext === r || e.name === r);
  if (hit.length === 1) return hit[0].id;
  if (hit.length > 1) throw new ToolError(`"${ref}" matches several entries: ${hit.map(e => full(e) + '.' + e.ext).join(', ')} — use a path or id`);
  throw new ToolError(`no entry "${ref}" (use sboard_wspc_workspace action show)`);
}
function wsTree(L) {
  const lines = [`workspace ${L.id} "${L.name}" (${L.notation}) · owner ${L.owner} · members ${Object.keys(L.members).join(', ')}`];
  const walk = (fid, depth) => {
    const pm = x => x.effective && x.effective !== 'session' ? ` · ${x.effective}` : '';
    for (const f of L.folders.filter(x => x.parent === fid).sort((a, b) => a.name.localeCompare(b.name))) { lines.push(`${'  '.repeat(depth)}${f.name}/  (${f.id}${pm(f)}) ${f.notation || ''}`); walk(f.id, depth + 1); }
    for (const e of L.entries.filter(x => x.folder === fid).sort((a, b) => a.name.localeCompare(b.name)))
      lines.push(`${'  '.repeat(depth)}${e.name}.${e.ext}  ${e.chat === 'channel' ? 'chat channel' : e.type} · v${e.head}${e.head < e.latest ? '/' + e.latest : ''} · ${e.size} B${pm(e)}  (${e.id}) ${e.notation || ''}`);
  };
  walk('root', 1);
  if (lines.length === 1) lines.push('  (empty)');
  return lines.join('\n');
}
/**
 * Commit to an entry: read the current version, request an approval for its stamp (step 1), send the change (step 3).
 * make(cur = { body, version, stamp }) -> commit body fields ({ diff } | { replace } | { head } plus message).
 * A 409 (behind, or another approval is current) re-reads and retries up to 3 times.
 */
async function wsCommit(B, eid, make, route) {
  for (let attempt = 0; ; attempt++) {
    const cur = await wsHttp('GET', `${B}/entries/${eid}`);
    const fields = make({ body: cur.body, version: cur.version, stamp: cur.meta.stamp });
    try {
      const ap = await wsHttp('POST', `${B}/entries/${eid}/approval`, { stamp: cur.meta.stamp });
      // a wspc-web commit goes in one gzipped request (not split like canvas commits)
      return await wsHttp('POST', `${B}/entries/${eid}/${route || 'commit'}`, Object.assign({ approval: ap.approval, stamp: cur.meta.stamp }, fields), true);
    } catch (e) {
      if (e.status === 409 && attempt < 3) { await new Promise(r => setTimeout(r, 250 * (attempt + 1))); continue; }
      throw e;
    }
  }
}

/* ---------------- export / import (sboard_exchange) ---------------- */
/** PNG -> RGBA raster: 8-bit, non-interlaced, any colour type. null for anything else (the preview becomes a card). */
function decodePNG(buf) {
  if (buf.length < 8 || buf.readUInt32BE(0) !== 0x89504e47) return null;
  let o = 8, w = 0, h = 0, depth = 0, ct = 0, il = 0, pal = null, trns = null; const idat = [];
  while (o + 8 <= buf.length) {
    const len = buf.readUInt32BE(o), type = buf.toString('ascii', o + 4, o + 8), d = buf.subarray(o + 8, o + 8 + len);
    if (type === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); depth = d[8]; ct = d[9]; il = d[12]; }
    else if (type === 'PLTE') pal = d; else if (type === 'tRNS') trns = d; else if (type === 'IDAT') idat.push(d);
    else if (type === 'IEND') break;
    o += 12 + len;
  }
  const ch = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[ct];
  if (!ch || depth !== 8 || il || !w || !h || w * h > 64e6 || (ct === 3 && !pal)) return null;
  let raw; try { raw = zlib.inflateSync(Buffer.concat(idat)); } catch (e) { return null; }
  const stride = w * ch; if (raw.length < h * (stride + 1)) return null;
  const px = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1, cur = y * stride, prev = cur - stride;
    for (let i = 0; i < stride; i++) {
      const x = raw[src + i], a = i >= ch ? px[cur + i - ch] : 0, b = y ? px[prev + i] : 0, c = y && i >= ch ? px[prev + i - ch] : 0;
      let v;
      switch (f) {
        case 0: v = x; break;
        case 1: v = x + a; break;
        case 2: v = x + b; break;
        case 3: v = x + ((a + b) >> 1); break;
        case 4: { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c); break; }
        default: return null;
      }
      px[cur + i] = v & 255;
    }
  }
  const r = raster.blank(w, h), d = r.data;
  for (let i = 0, j = 0; i < w * h; i++, j += ch) {
    let R, G, B, A = 255;
    if (ct === 0) R = G = B = px[j];
    else if (ct === 4) { R = G = B = px[j]; A = px[j + 1]; }
    else if (ct === 2) { R = px[j]; G = px[j + 1]; B = px[j + 2]; }
    else if (ct === 6) { R = px[j]; G = px[j + 1]; B = px[j + 2]; A = px[j + 3]; }
    else { const k = px[j]; R = pal[k * 3]; G = pal[k * 3 + 1]; B = pal[k * 3 + 2]; A = trns && k < trns.length ? trns[k] : 255; }
    d[i * 4] = R; d[i * 4 + 1] = G; d[i * 4 + 2] = B; d[i * 4 + 3] = A;
  }
  return r;
}
/** Attachment preview card (as on the pad): a coloured badge with the type, the file name and its size. */
function cardRaster(name, mime, size) {
  const W = 320, H = 96, r = raster.blank(W, H), d = r.data;
  const fill = (x0, y0, w, h, c) => { for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) d.set(c, (y * W + x) * 4); };
  fill(0, 0, W, H, [134, 142, 150, 255]); fill(2, 2, W - 4, H - 4, [255, 255, 255, 255]);
  fill(14, 14, 52, 68, mime === X.MIME.pdf ? [224, 49, 49, 255] : [25, 113, 194, 255]);
  const put = (str, size, x, y, color, rad) => {
    const L = font.layout(str, { size, x, y }), st = raster.strokeRaster(L.polys, rad, 0, color, W, H);
    if (st) core.blitOver(r, st.raster, st.x, st.y);
  };
  const badge = X.EXT[mime].toUpperCase();
  put(badge, badge.length > 3 ? 13 : 17, 40 - badge.length * (badge.length > 3 ? 4 : 5.5), 38, '#ffffff', 1.4);
  put(name.length > 24 ? name.slice(0, 23) + '~' : name, 16, 80, 26, '#111111', 1);
  const kb = size < 1024 ? size + ' B' : size < 1048576 ? (size / 1024).toFixed(1) + ' KiB' : (size / 1048576).toFixed(1) + ' MiB';
  put(`${kb} - attachment`, 13, 80, 54, '#495057', 0.9);
  return r;
}
function pdfOf(r) {
  const rgb = Buffer.alloc(r.w * r.h * 3), d = r.data;
  for (let i = 0, j = 0; i < d.length; i += 4, j += 3) { // white under transparency
    const a = d[i + 3] / 255; rgb[j] = d[i] * a + 255 * (1 - a); rgb[j + 1] = d[i + 1] * a + 255 * (1 - a); rgb[j + 2] = d[i + 2] * a + 255 * (1 - a);
  }
  return Buffer.from(X.pdfFromRGB(r.w, r.h, zlib.deflateSync(rgb, { level: 6 })));
}
async function getBytes(p) { const res = await http('GET', p, null, true); return Buffer.from(await res.arrayBuffer()); }
async function exportFile(a, file) {
  const ext = path.extname(file).slice(1).toLowerCase();
  const fmt = a.format || (['skbd', 'sbml', 'png', 'pdf', 'jpg', 'jpeg', 'webp'].includes(ext) ? ext : 'skbd'); // a .jpg path must not get an .skbd inside
  if (['jpg', 'jpeg', 'webp'].includes(fmt)) throw new ToolError('jpeg and webp are written by the browser pad only; use png or pdf here');
  if (!['skbd', 'sbml', 'png', 'pdf'].includes(fmt)) throw new ToolError('format must be skbd, sbml, png or pdf');
  const what = a.what || 'canvas', doc = X.DOC_FORMATS.includes(fmt);
  let bytes, label;
  if (what === 'canvas') {
    const cv = await resolveCanvas(a.canvas), base = `/api/canvases/${encodeURIComponent(cv.id)}`; label = `canvas ${cv.id}`;
    if (doc) bytes = await getBytes(`${base}/export?format=${fmt}`);
    else {
      const png = await getBytes(`${base}/render.png?max=${core.LIMITS.RENDER_MAX}&grid=0`);
      bytes = fmt === 'png' ? png : pdfOf(decodePNG(png));
    }
  } else if (what === 'segment') {
    const cv = await resolveCanvas(a.canvas), seg = segRef(cv, a.segment, 'segment'); label = `segment ${seg} of ${cv.id}`;
    const url = `/api/canvases/${encodeURIComponent(cv.id)}/segments/${encodeURIComponent(seg)}/export`;
    if (doc) bytes = await getBytes(`${url}?format=${fmt}`);
    else {
      const r = rasterOfBlob(core.b64decode(X.decode((await getBytes(`${url}?format=skbd`)).toString('utf8')).raster));
      bytes = fmt === 'png' ? Buffer.from(raster.encodePNG(r, b => zlib.deflateSync(b))) : pdfOf(r);
    }
  } else if (what === 'snippet') {
    if (typeof a.snippet !== 'string' || !a.snippet) throw new ToolError('what=snippet needs snippet (its name)');
    const q = a.store ? `store=${encodeURIComponent(a.store)}` : '', enc = encodeURIComponent(a.snippet); label = `snippet ${a.snippet}`;
    if (doc) bytes = await getBytes(`/api/snippets/${enc}/export?format=${fmt}${q ? '&' + q : ''}`);
    else {
      const r = rasterOfBlob(new Uint8Array(await getBytes(`/api/snippets/${enc}${q ? '?' + q : ''}`)));
      bytes = fmt === 'png' ? Buffer.from(raster.encodePNG(r, b => zlib.deflateSync(b))) : pdfOf(r);
    }
  } else throw new ToolError('what must be canvas, segment or snippet');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, bytes);
  return text(`exported ${label} as ${fmt} to ${file} (${bytes.length} bytes)` + (doc ? '' : '; uncommitted pad changes are not included'));
}
async function importFile(a, file) {
  let bytes;
  try { bytes = fs.readFileSync(file); } catch (e) { throw new ToolError(`cannot read ${file}: ${e.code || e.message}`); }
  const mime = X.sniff(bytes);
  if (!mime) {
    const r = await http('POST', '/api/import', { data: bytes.toString('utf8'), id: a.name, name: a.name, store: a.store });
    return text(r.kind === 'canvas' ? `imported ${r.format} canvas ${r.from} as canvas ${r.id} (${r.segments} segments)`
      : `imported ${r.format} ${r.from} as snippet "${r.name}" in the ${r.store} store`);
  }
  // image / pdf -> attachment segment
  const cv0 = await resolveCanvas(a.canvas), W = cv0.model.width, H = cv0.model.height;
  let prev = mime === X.MIME.png ? decodePNG(bytes) : null;
  if (prev) prev = raster.scaleRaster(prev, Math.min(1, W * 0.6 / prev.w, H * 0.6 / prev.h));
  else prev = cardRaster(path.basename(file), mime, bytes.length);
  const blob = blobOf(prev), src = core.sourceIdForBlob(blob);
  const meta = await http('POST', `/api/canvases/${encodeURIComponent(cv0.id)}/attachments`, { src, name: path.basename(file), mime, b64: core.b64encode(bytes) });
  const x = int(a.x, 'x', 0), y = int(a.y, 'y', 0), id = core.randomId('a');
  const r = await commitWith(cv0.id, () => ({ entries: [newEntryFromRaster(id, x, y, prev, blob)] }));
  return text(committed(r, `attached ${meta.name} (${meta.mime}, ${meta.size} bytes) as segment ${id} at ${x},${y} (${prev.w}x${prev.h} preview)`));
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
  'sboard_shape draws predefined shapes; sboard_dynamics works with the default segment, capture, extract and z-order; ' +
  'sboard_exchange exports / imports files (.skbd / .sbml, png / pdf, attachments); sboard_canvas resizes, continues, deletes and snapshots canvases; ' +
  'sboard_snippet saves, places and publishes snippets; sboard_flip can show a viewport. ' +
  'sboard_wspc_workspace / sboard_wspc_entry / sboard_wspc_commit / sboard_wspc_snippet / sboard_wspc_chat work with wspc-web workspaces (server started with --wspc); ' +
  'units can be named by notation (ws:<name>, fd:<name>++<workspace>, en:<name.ext>++<workspace>+<folders>). ' +
  'sboard_ccws_floor / sboard_ccws_object / sboard_ccws_board / sboard_ccws_shop use ccws-web, the 2-D castle on those workspaces (one floor ' +
  'per workspace), without an avatar: floors, objects on the map and their content (textpad, sketchboard, mirror chat), the boards, the vault and the shop. ' +
  'sboard_hangul_segment / sboard_hangul_compose write Hangul on a canvas. ' +
  'You act as the root instance: sboard_session / sboard_instance / sboard_role / sboard_settings manage pad instances, roles, settings and session mode.';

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
        try { const args = (params && params.arguments) || {}; result = await tool.run(tool.name.startsWith('sboard_wspc_') ? await wsNotations(args) : args); }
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
module.exports = { TOOLS, handle, cardRaster, decodePNG };
