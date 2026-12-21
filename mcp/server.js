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
const Ttf = require('../shared/ttf.js');
const Hangul = require('../shared/hangul.js');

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
  if (!res.ok) {
    const j = await res.json().catch(() => ({}));
    if (j.code === 'setup') throw new ToolError(`the root instance has no password yet: open ${SB_URL}/gas2 in a browser to set one, then set SB_PASSWORD for the MCP server`);
    throw new ToolError(`login to the root instance failed: ${j.error || res.status}`); // a 429 says how long to wait
  }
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
  if (res.status === 403 && (res.headers.get('content-type') || '').includes('json')) {
    const j = await res.clone().json().catch(() => ({}));
    if (j.code === 'setup') throw new ToolError(`the root instance has no password yet: open ${SB_URL}/gas2 in a browser to set one, then set SB_PASSWORD for the MCP server`);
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
    description: 'Server settings (root only): auto_flip (the display flips after every commit), instance_caps (capabilities a new instance gets in normal mode). ' +
      'Without arguments it shows the current settings. Session mode is switched with sboard_session.',
    inputSchema: obj({
      auto_flip: { type: 'boolean' },
      instance_caps: { type: 'array', items: { type: 'string', enum: ['sync/read', 'sync/write', 'sys/segment', 'sys/canvas', 'sys/destructive'] } },
    }),
    async run(a) {
      const b = {};
      if (typeof a.auto_flip === 'boolean') b.autoFlip = a.auto_flip;
      if (Array.isArray(a.instance_caps)) b.instanceCaps = a.instance_caps;
      const s2 = Object.keys(b).length ? await http('POST', '/api/settings', b) : await http('GET', '/api/settings');
      return text(`auto flip ${s2.autoFlip ? 'on' : 'off'} · session mode ${s2.sessionMode ? 'on' : 'off'} · new-instance capabilities: ${(s2.instanceCaps || []).join(', ') || 'none'}`);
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
        try { const args = (params && params.arguments) || {}; result = await tool.run(args); }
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
