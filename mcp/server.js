#!/usr/bin/env node
/*
 * sboard MCP server — lets an LLM draw on and inspect an sboard canvas.
 * Speaks MCP (JSON-RPC 2.0, newline-delimited) over stdio; no dependencies.
 * It is a client of the sboard output server's HTTP API, so the pad, the display and the LLM share one history.
 *
 *   SB_URL=http://localhost:8080 node mcp/server.js
 *   claude mcp add sboard -- node /path/to/sboardapp/mcp/server.js
 */
'use strict';
const zlib = require('zlib');
const readline = require('readline');
const core = require('../shared/core.js');
const raster = require('../shared/raster.js');

const SB_URL = (process.env.SB_URL || 'http://localhost:8080').replace(/\/+$/, '');
const SERVER_INFO = { name: 'sboard', version: '0.1.0' };
const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const log = (...a) => process.stderr.write('[sboard-mcp] ' + a.join(' ') + '\n');

class ToolError extends Error {}

/* ---------------- HTTP client for the output server ---------------- */
async function http(method, p, body, raw) {
  let res;
  try {
    res = await fetch(SB_URL + p, {
      method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined,
    });
  } catch (e) {
    throw new ToolError(`cannot reach the sboard server at ${SB_URL} (${e.cause ? e.cause.code || e.cause.message : e.message}). Start it with "npm start".`);
  }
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
      let made;
      const r = await commitWith(a.canvas, cv => {
        const st = raster.strokeRaster(polys, rOut, rIn, a.color, cv.model.width, cv.model.height);
        if (!st) throw new ToolError('every point is outside the canvas (' + cv.model.width + 'x' + cv.model.height + ')');
        const id = core.randomId('s'), es = [newEntryFromRaster(id, st.x, st.y, st.raster)];
        made = a.merge_into ? segRef(cv, a.merge_into, 'merge_into') : id;
        if (a.merge_into) es.push(core.makeEntry(made, 'MRG', [id]));
        return { entries: es };
      });
      return text(committed(r, `ink is in segment ${made}`));
    },
  },
  {
    name: 'sboard_draw_lines',
    description: 'Straight lines from every source point to every destination point (|src| x |dst| lines), as one new segment. ' +
      'For a polygon or connected path use sboard_draw with one polyline instead.',
    inputSchema: obj({
      canvas: canvasProp,
      src: { type: 'array', items: pointSchema, minItems: 1 },
      dst: { type: 'array', items: pointSchema, minItems: 1 },
      radius: { type: 'number', description: 'Pen radius in px. Default 2.' },
      color: colorProp,
    }, ['src', 'dst']),
    async run(a) {
      const src = points(a.src, 'src'), dst = points(a.dst, 'dst');
      if (src.length * dst.length > 2000) throw new ToolError('at most 2000 lines per call');
      const polys = []; for (const p of src) for (const q of dst) polys.push([p, q]);
      return TOOLS_BY_NAME.sboard_draw.run({ canvas: a.canvas, strokes: polys, radius: a.radius, color: a.color });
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
];
const TOOLS_BY_NAME = Object.fromEntries(TOOLS.map(t => [t.name, t]));
function text(s) { return { content: [{ type: 'text', text: s }] }; }

const INSTRUCTIONS = 'sboard is a handwriting board. Coordinates are canvas pixels, origin top-left. ' +
  'Typical loop: sboard_render (grid on) to see the board, draw with sboard_draw / sboard_draw_lines, then sboard_render again to check. ' +
  'Every change is committed to a shared history that a human may also be editing; use sboard_undo to step back.';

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
  log(`ready, sboard server ${SB_URL}`);
}
module.exports = { TOOLS, handle };
