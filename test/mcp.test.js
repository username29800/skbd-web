// End-to-end test of the MCP server: node test/mcp.test.js
// Starts the output server on a temp data dir, drives mcp/server.js over stdio like an MCP client would.
'use strict';
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const zlib = require('zlib');
const assert = require('assert');
const readline = require('readline');

const PORT = 19000 + Math.floor(Math.random() * 1000);
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'sboard-mcp-'));
const BASE = `http://127.0.0.1:${PORT}`;
const OUT = process.env.SB_TEST_OUT; // optional dir to keep rendered PNGs

/** Minimal PNG reader for 8-bit RGBA, filter 0 (what render.png writes). */
function readPNG(buf) {
  assert.deepStrictEqual([...buf.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  let o = 8, w, h; const idat = [];
  while (o < buf.length) {
    const len = buf.readUInt32BE(o), type = buf.toString('ascii', o + 4, o + 8), d = buf.subarray(o + 8, o + 8 + len);
    if (type === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); }
    if (type === 'IDAT') idat.push(d);
    o += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat)), px = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) raw.copy(px, y * w * 4, y * (w * 4 + 1) + 1, (y + 1) * (w * 4 + 1));
  return { w, h, at: (x, y) => [...px.subarray((y * w + x) * 4, (y * w + x) * 4 + 4)] };
}

async function main() {
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: Object.assign({}, process.env, { PORT, SB_DATA: DATA, SB_WSPC: '1', SB_APPLY_MS: '0' }), stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise(r => setTimeout(r, 600));
  const mcp = spawn(process.execPath, [path.join(__dirname, '..', 'mcp', 'server.js')], {
    env: Object.assign({}, process.env, { SB_URL: BASE }), stdio: ['pipe', 'pipe', process.env.VERBOSE ? 'inherit' : 'ignore'],
  });
  const pending = new Map(); let nextId = 1;
  readline.createInterface({ input: mcp.stdout }).on('line', l => {
    const m = JSON.parse(l); const p = pending.get(m.id); if (p) { pending.delete(m.id); p(m); }
  });
  const rpc = (method, params) => new Promise(res => { const id = nextId++; pending.set(id, res); mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
  const call = async (name, args) => (await rpc('tools/call', { name, arguments: args || {} })).result;
  const txt = r => r.content.filter(c => c.type === 'text').map(c => c.text).join('\n');
  const render = async (args) => {
    const r = await call('sboard_render', Object.assign({ grid: 0 }, args));
    assert.ok(!r.isError, txt(r));
    const img = r.content.find(c => c.type === 'image');
    const buf = Buffer.from(img.data, 'base64');
    if (OUT) fs.writeFileSync(path.join(OUT, `render-${nextId}.png`), buf);
    return readPNG(buf);
  };

  try {
    // handshake
    const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } });
    assert.strictEqual(init.result.protocolVersion, '2025-06-18');
    assert.ok(init.result.capabilities.tools);
    mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    const list = await rpc('tools/list', {});
    const names = list.result.tools.map(t => t.name);
    for (const n of ['sboard_render', 'sboard_draw', 'sboard_erase', 'sboard_segment', 'sboard_undo', 'sboard_session', 'sboard_instance', 'sboard_role', 'sboard_wspc_chat', 'sboard_canvas', 'sboard_snippet', 'sboard_settings', 'sboard_ccws_floor', 'sboard_ccws_object', 'sboard_ccws_board', 'sboard_ccws_shop']) assert.ok(names.includes(n), n);
    for (const t of list.result.tools) assert.strictEqual(t.inputSchema.type, 'object');
    assert.strictEqual((await rpc('nope', {})).error.code, -32601);

    // no canvas yet -> tool error, not a crash
    let r = await call('sboard_get_state');
    assert.ok(r.isError && /create_canvas/.test(txt(r)));

    r = await call('sboard_create_canvas', { id: 'llm', width: 400, height: 300 });
    assert.ok(!r.isError, txt(r));

    // draw a solid red horizontal bar, default canvas = the one on the display
    r = await call('sboard_draw', { strokes: [[[50, 100], [350, 100]]], radius: 10, color: 'red' });
    assert.ok(!r.isError, txt(r));
    let img = await render();
    assert.strictEqual(img.w, 400);
    assert.deepStrictEqual(img.at(200, 100), [224, 49, 49, 255]);
    assert.deepStrictEqual(img.at(200, 130), [255, 255, 255, 255]);
    assert.deepStrictEqual(img.at(200, 115), [255, 255, 255, 255]); // just outside radius 10 (+aa)

    // hollow (di-radial) pen: centre stays empty, ring is inked
    r = await call('sboard_draw', { strokes: [[[200, 220]]], radius: 30, inner_radius: 20, color: '#1971c2' });
    assert.ok(!r.isError, txt(r));
    img = await render();
    assert.deepStrictEqual(img.at(200, 220), [255, 255, 255, 255]);
    assert.deepStrictEqual(img.at(225, 220), [25, 113, 194, 255]);

    // lines: 2 src x 2 dst
    r = await call('sboard_draw_lines', { src: [[20, 20], [20, 60]], dst: [[380, 20]], radius: 1 });
    assert.ok(!r.isError, txt(r));

    let st = txt(await call('sboard_get_state', { canvas: 'llm' }));
    assert.match(st, /segments \(bottom to top, 3\)/);

    // erase through the middle of the bar: cut from the intersecting segment only
    r = await call('sboard_erase', { strokes: [[[200, 80], [200, 120]]], radius: 6 });
    assert.ok(!r.isError, txt(r));
    img = await render();
    assert.deepStrictEqual(img.at(200, 100), [255, 255, 255, 255]);
    assert.deepStrictEqual(img.at(150, 100), [224, 49, 49, 255]);

    // segment ops by #n, then merge
    r = await call('sboard_segment', { op: 'move', segment: '#1', x: 40, y: 140 });
    assert.ok(!r.isError, txt(r));
    img = await render();
    // bar's box started at y=88 (100 - r 10 - 2), so its centre line is now at 140 + 12
    assert.deepStrictEqual(img.at(150, 152), [224, 49, 49, 255]);
    assert.deepStrictEqual(img.at(150, 100), [255, 255, 255, 255]);
    r = await call('sboard_segment', { op: 'merge', segment: '#1', others: ['#2'] });
    assert.ok(!r.isError, txt(r));
    st = txt(await call('sboard_get_state'));
    assert.match(st, /segments \(bottom to top, 2\)/);

    // bad input comes back as a tool error
    r = await call('sboard_draw', { strokes: [[[1, 2, 3]]] });
    assert.ok(r.isError && /strokes\[0\]\[0\]/.test(txt(r)), txt(r));
    r = await call('sboard_draw', { strokes: [[[1, 2]]], color: 'chartreuse-ish' });
    assert.ok(r.isError && /bad color/.test(txt(r)));
    r = await call('sboard_segment', { op: 'delete', segment: 'zzz' });
    assert.ok(r.isError && /not found/.test(txt(r)));

    // undo / redo / history
    const hist = txt(await call('sboard_history'));
    assert.match(hist, /\+MRG:/);
    r = await call('sboard_undo', { steps: -2 });
    assert.ok(!r.isError && /cursor 7 -> 5/.test(txt(r)), txt(r));
    st = txt(await call('sboard_get_state'));
    assert.match(st, /2 undone change\(s\)/);
    r = await call('sboard_undo', { steps: 1 });
    assert.match(txt(r), /cursor 5 -> 6/);
    // drawing now discards the remaining redo entry (no branching)
    await call('sboard_draw', { strokes: [[[10, 290]]], radius: 3 });
    st = txt(await call('sboard_get_state'));
    assert.match(st, /cursor 7\/7/);

    // a human commit in between -> version conflict is retried transparently
    const cvp = await (await fetch(`${BASE}/api/canvases/llm`)).json();
    const post = (u, b) => fetch(`${BASE}/api/canvases/llm/${u}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then(x => x.json());
    const { approval } = await post('approval', { version: cvp.version });
    const human = await post('commit', { version: cvp.version, keep: cvp.history.length, entries: [], cursor: cvp.history.length, approval });
    assert.strictEqual(human.version, cvp.version + 1, 'the human commit went through');
    // a human holding the current approval: the LLM's commit is refused (not validSyncHead) and retried until it times out or is used
    const hold = await post('approval', { version: human.version });
    setTimeout(() => post('commit', { version: human.version, keep: human.history.length, entries: [], cursor: human.history.length, approval: hold.approval }), 300);
    r = await call('sboard_draw', { strokes: [[[390, 290]]], radius: 3 });
    assert.ok(!r.isError, txt(r));

    // line tool: continuous closed polygon (cont mode)
    r = await call('sboard_draw_lines', { cont: [[300, 200], [380, 200], [380, 280], [300, 280]], closed: true, radius: 1, color: 'blue' });
    assert.ok(!r.isError && /continuous closed line through 4 points/.test(txt(r)), txt(r));
    img = await render();
    assert.deepStrictEqual(img.at(300, 240), [25, 113, 194, 255]); // the closing edge
    assert.deepStrictEqual(img.at(340, 240), [255, 255, 255, 255]);
    r = await call('sboard_draw_lines', { radius: 1 });
    assert.ok(r.isError && /src \+ dst, or cont/.test(txt(r)));

    // text tool
    const inkIn = (im, b) => { let n = 0; for (let y = b.y; y < b.y + b.h; y++) for (let x = b.x; x < b.x + b.w; x++) if (im.at(x, y)[0] < 128) n++; return n; };
    r = await call('sboard_text', { text: 'Hi 2', x: 20, y: 180, size: 36 });
    assert.ok(!r.isError, txt(r));
    let m = /spans x=(\d+) y=(\d+) w=(\d+) h=(\d+)/.exec(txt(r));
    const tbox = { x: +m[1], y: +m[2], w: +m[3], h: +m[4] };
    assert.ok(tbox.x >= 15 && tbox.y >= 180 && tbox.w > 40 && tbox.h > 20 && tbox.h < 40, JSON.stringify(tbox));
    img = await render();
    assert.ok(inkIn(img, tbox) > 100);
    r = await call('sboard_text', { text: 'ok 가', x: 20, y: 10, size: 12 });
    assert.ok(!r.isError && /drawn as boxes: 가/.test(txt(r)), txt(r));

    // Hangul IME: compose from explicit glyph structures (no font needed), then segment + compose with a font if there is one
    const hg = [{ char: '가', parts: [{ jamo: 'ㄱ', box: [0.06, 0.12, 0.58, 0.88] }, { jamo: 'ㅏ', box: [0.66, 0.03, 0.94, 0.97] }] }, { char: '!' }];
    r = await call('sboard_hangul_compose', { glyphs: hg, x: 200, y: 180, size: 40 });
    assert.ok(!r.isError && /text is in segment t/.test(txt(r)), txt(r));
    m = /spans x=(\d+) y=(\d+) w=(\d+) h=(\d+)/.exec(txt(r));
    const hbox = { x: +m[1], y: +m[2], w: +m[3], h: +m[4] };
    assert.ok(hbox.x >= 200 && hbox.y >= 180 && hbox.w > 40 && hbox.h > 25, JSON.stringify(hbox));
    assert.ok(inkIn(await render(), hbox) > 60);
    r = await call('sboard_hangul_compose', { glyphs: [{ char: '가', parts: [{ jamo: 'Q', box: [0, 0, 1, 1] }] }], x: 0, y: 0 });
    assert.ok(r.isError && /jamo: one of/.test(txt(r)), txt(r));
    r = await call('sboard_hangul_compose', { x: 0, y: 0 });
    assert.ok(r.isError && /glyphs .*or text/.test(txt(r)), txt(r));
    r = await call('sboard_hangul_segment', { text: '한글 A' });
    if (/no usable Korean/.test(txt(r))) assert.ok(r.isError);
    else {
      assert.ok(!r.isError, txt(r));
      assert.match(txt(r), /^font: /);
      assert.match(txt(r), /한 {2}ok {2}ㅎ initial tokens [\d,]+ fit/);
      assert.match(txt(r), /tokens: .{3} \/ .{3} \/ .\|. \/ .{3} \/ .{3}/);
      const glyphs = JSON.parse(txt(r).split('sboard_hangul_compose):\n')[1]);
      assert.deepStrictEqual(glyphs.map(g => g.char), ['한', '글', ' ', 'A']);
      assert.deepStrictEqual(glyphs[1].parts.map(p => p.jamo), ['ㄱ', 'ㅡ', 'ㄹ']);
      r = await call('sboard_hangul_compose', { glyphs, x: 200, y: 240, size: 28, color: 'blue' });
      assert.ok(!r.isError && !/default layout/.test(txt(r)), txt(r));
      r = await call('sboard_hangul_compose', { text: '닭', x: 360, y: 260, size: 30 });
      assert.ok(!r.isError, txt(r));
      r = await call('sboard_hangul_segment', { text: 'abc' });
      assert.ok(r.isError && /no Hangul/.test(txt(r)), txt(r));
    }
    r = await call('sboard_hangul_segment', { text: '가', font: 'C:/nope/x.ttf' });
    assert.ok(r.isError && /not found/.test(txt(r)), txt(r));

    // calculator
    assert.match(txt(await call('sboard_calc', { expr: '2^10 + 3!' })), /= 1030$/);
    assert.match(txt(await call('sboard_calc', { expr: 'sin(90) + x', angle: 'deg', vars: { x: 1 } })), /= 2$/);
    r = await call('sboard_calc', { expr: '2*(3' });
    assert.ok(r.isError && /cannot evaluate/.test(txt(r)));
    r = await call('sboard_calc', { expr: '1/4', place: { x: 120, y: 10 }, size: 20 });
    assert.ok(!r.isError && /1\/4 = 0\.25/.test(txt(r)) && /text is in segment t/.test(txt(r)), txt(r));

    // graph (clipped to the canvas) with an integral
    r = await call('sboard_graph', { expr: 'x^2', x: 250, y: 0, w: 200, h: 150, x_range: [-2, 2], integrate: [0, 2] });
    assert.ok(!r.isError, txt(r));
    assert.match(txt(r), /integral over \[0, 2\] = 2\.66666666667/);
    assert.match(txt(r), /x=250 y=0 w=150 h=150/); // cropped at the right edge of the 400px canvas
    img = await render();
    assert.notDeepStrictEqual(img.at(325, 75), [255, 255, 255, 255]);
    r = await call('sboard_graph', { expr: 'sin(', x: 0, y: 0 });
    assert.ok(r.isError && /bad expression/.test(txt(r)));
    r = await call('sboard_graph', { expr: 'x', x: 0, y: 0, x_range: [3, 1] });
    assert.ok(r.isError && /x_range/.test(txt(r)));

    // render with grid + boxes and scaling
    r = await call('sboard_render', { boxes: true, max_size: 200 });
    assert.match(txt(r), /scaled by 0\.500/);
    assert.match(txt(r), /#1 s/);
    img = readPNG(Buffer.from(r.content[0].data, 'base64'));
    assert.strictEqual(img.w, 200); assert.strictEqual(img.h, 150);
    if (OUT) fs.writeFileSync(path.join(OUT, 'render-annotated.png'), Buffer.from(r.content[0].data, 'base64'));

    // session-mode instance management (the MCP server is the root instance)
    const ok = async (name, args) => { const x = await call(name, args); assert.ok(!x.isError, txt(x)); return txt(x); };
    assert.match(await ok('sboard_session'), /session mode: off\nroot/);
    assert.match(await ok('sboard_session', { mode: 'on' }), /session mode: on/);
    let t = await ok('sboard_role', { action: 'list' });
    assert.match(t, /cap:sync\/read/); assert.match(t, /canvas:\*/);
    assert.match(await ok('sboard_role', { action: 'preview', commits: [['cap:sync/read'], ['canvas:*']], override: { add: { caps: ['sync/write'] } } }),
      /caps \[sync\/read, sync\/write\] · all canvases/);
    assert.match(await ok('sboard_role', { action: 'build', name: 'lead', commits: [['cap:sync/read', 'cap:sync/write', 'cap:sys/destructive', 'canvas:*']] }), /saved role root_lead/);
    t = await ok('sboard_instance', { action: 'create', name: 'lead', role: 'root_lead' });
    const lead = /created (\w+)/.exec(t)[1];
    assert.match(t, /root_lead: caps \[sync\/read, sync\/write, sys\/destructive\]/);
    const member = /created (\w+)/.exec(await ok('sboard_instance', { action: 'create', parent: lead }))[1];
    const other = /created (\w+)/.exec(await ok('sboard_instance', { action: 'create' }))[1];
    assert.match(await ok('sboard_instance', { action: 'delegate', code: other, parent: member }), new RegExp('parent ' + member));
    t = await ok('sboard_session');
    assert.match(t, new RegExp(`root\n  ${lead} "lead".*\n    ${member} · no role.*\n      ${other}`), t);
    r = await call('sboard_instance', { action: 'delegate', code: lead, parent: other });
    assert.ok(r.isError && /descendant/.test(txt(r)), 'no cycles');
    assert.match(await ok('sboard_instance', { action: 'assign_role', code: member, role: null }), /no role/);
    assert.match(await ok('sboard_instance', { action: 'end', code: member }), /ended/);
    assert.match(await ok('sboard_session'), new RegExp(`\n  ${other}`), 'orphan moves under the root');
    assert.match(await ok('sboard_role', { action: 'delete', name: 'root_lead' }), /deleted/);
    assert.match(await ok('sboard_session', { mode: 'off' }), /session mode: off/);

    // ---- shape / dynamics / exchange ----
    assert.match(await ok('sboard_create_canvas', { id: 'mx', width: 400, height: 300 }), /created canvas mx/);
    assert.match(await ok('sboard_shape', { kind: 'circle', points: [[100, 100], [140, 100]], radius: 2, merge_into: 'default' }), /segment default/);
    img = await render({ canvas: 'mx' });
    assert.ok(img.at(140, 100)[0] < 100, 'circle drawn through the radius point');
    assert.ok(img.at(100, 100)[0] > 200, 'circle is hollow');
    r = await call('sboard_shape', { kind: 'angle', points: [[0, 0], [10, 0], [5, 5]] });
    assert.ok(r.isError && /needs angle/.test(txt(r)));
    r = await call('sboard_shape', { kind: 'rect', points: [[0, 0], [10, 0]] });
    assert.ok(r.isError && /needs 3 points/.test(txt(r)));
    assert.match(await ok('sboard_shape', { kind: 'angle', points: [[200, 200], [300, 50], [250, 120]], angle: 45 }), /angle drawn/);
    assert.match(await ok('sboard_shape', { kind: 'square', points: [[20, 220], [40, 230]] }), /square drawn/); // 20px: small
    let state = await ok('sboard_get_state', { canvas: 'mx' });
    assert.match(state, /#1 default\s+x=0 y=0 w=400 h=300/, 'default segment created on first use');
    assert.match(await ok('sboard_dynamics', { canvas: 'mx', action: 'merge_small', max_size: 30 }), /merged 1 segment/);
    assert.match(await ok('sboard_dynamics', { canvas: 'mx', action: 'extract', x: 120, y: 60, w: 40, h: 80 }), /extracted 40x80 at 120,60 from default into x/);
    assert.ok((await render({ canvas: 'mx' })).at(140, 100)[0] < 100, 'extract keeps the picture in place');
    state = await ok('sboard_get_state', { canvas: 'mx' });
    const ext = /(x[a-z0-9]{7})\s+x=120 y=60 w=40 h=80/.exec(state)[1];
    assert.match(await ok('sboard_segment', { canvas: 'mx', op: 'move', segment: ext, x: 300, y: 200 }), /moved/);
    img = await render({ canvas: 'mx' });
    assert.ok(img.at(140, 100)[0] > 200, 'extracted part left the default segment');
    assert.ok(img.at(320, 240)[0] < 100, 'and moved with its segment');
    assert.match(await ok('sboard_dynamics', { canvas: 'mx', action: 'capture', region: ext, segments: ['default'] }), /captured default inside x/);
    r = await call('sboard_dynamics', { canvas: 'mx', action: 'capture', region: ext });
    assert.ok(r.isError && /needs segments/.test(txt(r)));
    assert.match(await ok('sboard_dynamics', { canvas: 'mx', action: 'bottom', segments: [ext] }), /-> bottom/);
    state = await ok('sboard_get_state', { canvas: 'mx' });
    assert.match(state, new RegExp(`#1 ${ext}`), 'moved to the bottom');
    assert.match(await ok('sboard_dynamics', { canvas: 'mx', action: 'top' }), /default -> top/);
    assert.match(await ok('sboard_dynamics', { canvas: 'mx', action: 'detach_default' }), /detached as g/);
    assert.match(await ok('sboard_dynamics', { canvas: 'mx', action: 'clear_default' }), /cleared \(400x300\)/);
    assert.match(await ok('sboard_history', { canvas: 'mx', last: 12 }), /\+ORD:below,default/);

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sboard-mcpx-'));
    try {
      const f = n => path.join(tmp, n);
      assert.match(await ok('sboard_exchange', { action: 'export', canvas: 'mx', path: f('out/mx.skbd') }), /exported canvas mx as skbd/);
      assert.ok(fs.readFileSync(f('out/mx.skbd'), 'utf8').startsWith('{"format":"skbd"'));
      assert.match(await ok('sboard_exchange', { action: 'export', canvas: 'mx', path: f('mx.sbml') }), /as sbml/);
      assert.match(await ok('sboard_exchange', { action: 'export', canvas: 'mx', path: f('mx.png') }), /as png/);
      const png = readPNG(fs.readFileSync(f('mx.png')));
      assert.deepStrictEqual([png.w, png.h], [400, 300]);
      assert.match(await ok('sboard_exchange', { action: 'export', canvas: 'mx', path: f('mx.pdf') }), /as pdf/);
      assert.ok(fs.readFileSync(f('mx.pdf')).toString('latin1').includes('/Width 400 /Height 300'));
      assert.match(await ok('sboard_exchange', { action: 'export', what: 'segment', canvas: 'mx', segment: ext, path: f('seg.png') }), /segment x/);
      assert.deepStrictEqual([readPNG(fs.readFileSync(f('seg.png'))).w], [40]);
      r = await call('sboard_exchange', { action: 'export', canvas: 'mx', path: f('mx.jpg') });
      assert.ok(r.isError && /browser pad only/.test(txt(r)));
      assert.match(await ok('sboard_exchange', { action: 'import', path: f('out/mx.skbd') }), /as canvas mx_2/);
      assert.match(await ok('sboard_exchange', { action: 'import', path: f('mx.sbml'), name: 'fromxml' }), /as canvas fromxml/);
      assert.match(await ok('sboard_exchange', { action: 'export', what: 'segment', canvas: 'mx', segment: ext, path: f('seg.skbd') }), /as skbd/);
      assert.match(await ok('sboard_exchange', { action: 'import', path: f('seg.skbd') }), new RegExp(`as snippet "${ext}"`));
      assert.match(await ok('sboard_exchange', { action: 'export', what: 'snippet', snippet: ext, path: f('snip.pdf') }), /snippet x.* as pdf/);
      // attachments: a PNG gets an image preview, a PDF a card
      assert.match(await ok('sboard_exchange', { action: 'import', canvas: 'mx', path: f('seg.png'), x: 10, y: 10 }), /attached seg.png \(image\/png.*40x80 preview/);
      assert.match(await ok('sboard_exchange', { action: 'import', canvas: 'mx', path: f('snip.pdf'), x: 60, y: 10 }), /attached snip.pdf \(application\/pdf.*320x96 preview/);
      const p = await fetch(`${BASE}/api/canvases/mx`).then(x => x.json());
      assert.deepStrictEqual(Object.values(p.attachments).map(x => x.mime).sort(), ['application/pdf', 'image/png']);
      fs.writeFileSync(f('note.txt'), 'hello');
      r = await call('sboard_exchange', { action: 'import', path: f('note.txt') });
      assert.ok(r.isError && /not an sboard file/.test(txt(r)));
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }

    // canvas-level operations, snippets, viewport flips, settings, instance passwords
    assert.match(await ok('sboard_canvas', { canvas: 'mx', action: 'to_snippet', name: 'whole' }), /saved snippet "whole" in the public store \(\d+ x \d+, all segments of mx merged\)/);
    assert.match(await ok('sboard_snippet', { action: 'list' }), /whole  \[public\] \d+x\d+/);
    assert.match(await ok('sboard_snippet', { canvas: 'mx', action: 'load', name: 'whole', x: 5, y: 5 }), /placed snippet whole as segment p[a-z0-9]+/);
    assert.match(await ok('sboard_snippet', { canvas: 'mx', action: 'save', name: 'def', segment: 'default' }), /saved segment default of mx as snippet "def"/);
    assert.match(await ok('sboard_snippet', { action: 'delete', name: 'def' }), /deleted/);
    assert.match(await ok('sboard_canvas', { canvas: 'mx', action: 'resize', width: 500, height: 320 }), /mx is now 500 x 320/);
    assert.strictEqual((await fetch(`${BASE}/api/canvases/mx`).then(x => x.json())).width, 500);
    assert.match(await ok('sboard_flip', { canvas: 'mx', viewport: [10, 10, 200, 100] }), /viewport 10,10 200x100/);
    assert.deepStrictEqual((await fetch(`${BASE}/api/display`).then(x => x.json())).ui.viewport, { x: 10, y: 10, w: 200, h: 100 });
    assert.match(await ok('sboard_canvas', { canvas: 'mx', action: 'cleanup' }), /removed \d+ unreferenced sources/);
    assert.match(await ok('sboard_canvas', { canvas: 'mx', action: 'continue' }), /continued mx on the new canvas mx~1/);
    assert.match(await ok('sboard_settings', {}), /auto flip (on|off) · session mode (on|off)/);
    assert.match(await ok('sboard_settings', { instance_caps: ['sync/read', 'sync/write'] }), /new-instance capabilities: sync\/read, sync\/write/);
    const pwCode = /created ([a-z]+\d{4})/.exec(await ok('sboard_instance', { action: 'create' }))[1];
    assert.match(await ok('sboard_instance', { action: 'password', code: pwCode, password: 'secret' }), /password set/);
    assert.strictEqual((await fetch(`${BASE}/${pwCode}`)).status, 401, 'the instance now asks for its password');
    assert.match(await ok('sboard_instance', { action: 'password', code: pwCode, password: null }), /removed/);
    assert.match(await ok('sboard_canvas', { canvas: 'mx~1', action: 'delete' }), /deleted canvas mx~1/);

    // ---- wspc-web ----
    const wtmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sboard-mcpw-'));
    try {
      assert.match(await ok('sboard_wspc_workspace', { action: 'list' }), /no workspaces yet/);
      r = await call('sboard_wspc_entry', { action: 'read', entry: 'x' });
      assert.ok(r.isError && /no workspace yet/.test(txt(r)));
      assert.match(await ok('sboard_wspc_workspace', { action: 'create', name: 'Docs' }), /created workspace w[0-9a-f]+ "Docs"/);
      assert.match(await ok('sboard_wspc_workspace', { action: 'folder_create', name: 'notes' }), /created folder \/notes/);
      assert.match(await ok('sboard_wspc_workspace', { action: 'folder_create', name: 'old', folder: 'notes' }), /created folder notes\/old/);
      assert.match(await ok('sboard_wspc_entry', { action: 'create', type: 'markdown', name: 'plan', folder: 'notes', body: '# Plan\n- one\n- two' }), /created markdown entry e[0-9a-f]+: notes\/plan.md/);
      assert.match(await ok('sboard_wspc_entry', { action: 'read', entry: 'notes/plan.md' }), /version 0 of 0[\s\S]*----\n# Plan\n- one\n- two$/);
      assert.match(await ok('sboard_wspc_commit', { action: 'edit', entry: 'plan', edits: [{ find: '- two', replace: '- two\n- three' }], message: 'add three' }), /version 1 \(\+1 −0 lines\)/);
      r = await call('sboard_wspc_commit', { action: 'edit', entry: 'plan', edits: [{ find: '- t', replace: '- T' }] });
      assert.ok(r.isError && /occurs 2 times/.test(txt(r)), 'ambiguous edits are refused');
      r = await call('sboard_wspc_commit', { action: 'edit', entry: 'plan', edits: [{ find: 'zzz', replace: 'x' }] });
      assert.ok(r.isError && /not in the text/.test(txt(r)));
      assert.match(await ok('sboard_wspc_commit', { action: 'write', entry: 'notes/plan', text: '# Plan v2' }), /version 2/);
      let h = await ok('sboard_wspc_commit', { action: 'history', entry: 'plan' });
      assert.match(h, /head 2, latest 2/); assert.match(h, /v1 .* \+1 −0  add three/);
      assert.match(await ok('sboard_wspc_commit', { action: 'diff', entry: 'plan', version: 1 }), /v0 → v1\n@@ line 4\n\+ - three/);
      assert.match(await ok('sboard_wspc_commit', { action: 'undo', entry: 'plan' }), /head 2 → 1/);
      assert.match(await ok('sboard_wspc_entry', { action: 'read', entry: 'plan' }), /- three$/);
      assert.match(await ok('sboard_wspc_commit', { action: 'redo', entry: 'plan' }), /head 1 → 2/);
      assert.match(await ok('sboard_wspc_commit', { action: 'goto', entry: 'plan', version: 0 }), /head 2 → 0/);
      assert.match(await ok('sboard_wspc_entry', { action: 'read', entry: 'plan', version: 2 }), /version 2 \(head is 0\)[\s\S]*# Plan v2/);
      // other entry types, from fields or local files
      const pngFile = path.join(wtmp, 'dot.png');
      fs.writeFileSync(pngFile, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), Buffer.alloc(24)]));
      assert.match(await ok('sboard_wspc_entry', { action: 'create', type: 'image', path: pngFile, folder: 'notes' }), /created image entry .*notes\/dot.png/);
      assert.match(await ok('sboard_wspc_entry', { action: 'read', entry: 'dot.png', save_to: path.join(wtmp, 'out', 'dot.png') }), /binary image\/png[\s\S]*saved to/);
      assert.deepStrictEqual(fs.readFileSync(path.join(wtmp, 'out', 'dot.png')), fs.readFileSync(pngFile));
      assert.match(await ok('sboard_wspc_entry', { action: 'create', type: 'entryref', name: 'see plan', target: 'notes/plan.md', title: 'the plan' }), /entryref/);
      assert.match(await ok('sboard_wspc_entry', { action: 'create', type: 'folderref', name: 'to notes', target: 'notes' }), /folderref entry .*: \/to notes.sbml/);
      assert.match(await ok('sboard_wspc_entry', { action: 'read', entry: 'to notes' }), /kind="folder-ref"[\s\S]*folder="f[0-9a-f]+"/);
      assert.match(await ok('sboard_wspc_entry', { action: 'create', type: 'link', name: 'site', url: 'https://example.com', title: 'Example' }), /link/);
      assert.match(await ok('sboard_wspc_entry', { action: 'create', type: 'comment', name: 'note', text: 'one line' }), /comment/);
      r = await call('sboard_wspc_entry', { action: 'create', type: 'pdf', name: 'x' });
      assert.ok(r.isError && /local file/.test(txt(r)));
      // a canvas entry, drawn on through its pad copy and committed back as a state version
      assert.match(await ok('sboard_wspc_entry', { action: 'create', type: 'canvas', name: 'board', width: 300, height: 200 }), /canvas entry/);
      const padText = await ok('sboard_wspc_commit', { action: 'pad', entry: 'board' });
      const padId = /pad canvas (w_e[0-9a-f]+)/.exec(padText)[1];
      await ok('sboard_shape', { canvas: padId, kind: 'circle', points: [[150, 100], [190, 100]] });
      assert.match(await ok('sboard_wspc_commit', { action: 'from_pad', entry: 'board' }), /version 1 from pad canvas/);
      assert.match(await ok('sboard_wspc_entry', { action: 'read', entry: 'board.sbml' }), /<seg id="s[a-z0-9]+"/);
      // snippets, tree, rename / move / delete
      assert.match(await ok('sboard_wspc_snippet', { action: 'save', name: 'sig', text: 'Best,\n${1:name}' }), /saved text snippet "sig" in the public store/);
      assert.match(await ok('sboard_wspc_snippet', { action: 'list' }), /sig  \(text\)/);
      assert.strictEqual(await ok('sboard_wspc_snippet', { action: 'get', name: 'sig' }), 'Best,\n${1:name}');
      assert.match(await ok('sboard_wspc_snippet', { action: 'delete', name: 'sig' }), /deleted/);
      // local files: the entry type from the file; no entry type fits -> a cloud object (download only); the cloud size range asks for a choice
      assert.match(await ok('sboard_settings', { cloud_min: 2000, cloud_max: 100000 }), /cloud objects 2000-100000 bytes/);
      const bigFile = path.join(wtmp, 'data.bin'); fs.writeFileSync(bigFile, Buffer.alloc(3000, 7));
      r = await call('sboard_wspc_entry', { action: 'create', type: 'text', path: bigFile, folder: 'notes' });
      assert.ok(r.isError && /no entry type fits/.test(txt(r)), 'binary bytes are not a text entry');
      assert.match(await ok('sboard_wspc_entry', { action: 'create', path: bigFile, folder: 'notes' }), /created cloud object e[0-9a-f]+: notes\/data\.bin \(3000 bytes, sha256 [0-9a-f]{64}\)/);
      const midFile = path.join(wtmp, 'mid.txt'); fs.writeFileSync(midFile, 'text line\n'.repeat(300));
      r = await call('sboard_wspc_entry', { action: 'create', path: midFile, folder: 'notes' });
      assert.ok(r.isError && /give type \(a regular entry\) or type cloudobj/.test(txt(r)), 'the cloud size range asks for a choice');
      assert.match(await ok('sboard_wspc_entry', { action: 'create', type: 'text', path: midFile, folder: 'notes' }), /created text entry e[0-9a-f]+: notes\/mid\.txt \(3000 bytes, version 0\)/);
      assert.match(await ok('sboard_wspc_entry', { action: 'delete', entry: 'mid.txt' }), /deleted/);
      assert.match(await ok('sboard_wspc_entry', { action: 'read', entry: 'data.bin' }), /cloud object, 3000 bytes[\s\S]*give save_to/);
      assert.match(await ok('sboard_wspc_entry', { action: 'read', entry: 'data.bin', save_to: path.join(wtmp, 'out', 'data.bin') }), /downloaded the cloud object data\.bin \(3000 bytes\)/);
      assert.deepStrictEqual(fs.readFileSync(path.join(wtmp, 'out', 'data.bin')), fs.readFileSync(bigFile));
      r = await call('sboard_wspc_commit', { action: 'write', entry: 'data.bin', text: 'x' });
      assert.ok(r.isError && /cloud object/.test(txt(r)), 'cloud objects are not committed');
      assert.match(await ok('sboard_wspc_entry', { action: 'delete', entry: 'data.bin' }), /deleted/);
      assert.match(await ok('sboard_settings', { cloud_min: 8388608, cloud_max: 4294967296 }), /cloud objects 8388608-4294967296 bytes/);
      // name notation and permission modes
      assert.match(await ok('sboard_wspc_workspace', { action: 'resolve', notation: 'fd:notes++Docs' }), /= folder f[0-9a-f]+/);
      assert.match(await ok('sboard_wspc_entry', { action: 'read', entry: 'en:plan.md++Docs+notes' }), /# Plan/, 'entries by notation');
      assert.match(await ok('sboard_wspc_entry', { action: 'perm', entry: 'plan', perm: 'wspc-alwlist', list: ['mango1234'] }), /mode wspc-alwlist \(effective wspc-alwlist\) opens sync\/read, sync\/write \[mango1234\]/);
      assert.match(await ok('sboard_wspc_entry', { action: 'perm', entry: 'plan' }), /en:plan\.md\+\+Docs\+notes: mode wspc-alwlist/);
      assert.match(await ok('sboard_wspc_workspace', { action: 'folder_perm', folder: 'fd:old++Docs', perm: 'wspc-public', caps: ['sync/read'] }), /notes\/old: mode wspc-public \(effective wspc-public\) opens sync\/read/);
      await ok('sboard_wspc_entry', { action: 'perm', entry: 'plan', perm: 'inherit' });
      // workspace chat: channels as entries, messages as commits
      assert.match(await ok('sboard_wspc_chat', { action: 'channels' }), /no channels yet/);
      assert.match(await ok('sboard_wspc_chat', { action: 'create', name: 'team' }), /opened #team  e[0-9a-f]+  en:team\.sbml\+\+Docs\+chat  mode inherit→wspc-public/);
      let j = await ok('sboard_wspc_chat', { action: 'join', nick: 'helper' });
      const ctx1 = /\[helper-root:([0-9a-f]{6})\]/.exec(j)[1];
      fs.writeFileSync(path.join(wtmp, 'memo.md'), '# memo\nhello');
      let sent = await ok('sboard_wspc_chat', { action: 'send', text: '**hi** all', format: 'markdown', files: [path.join(wtmp, 'memo.md')], entries: ['dot.png'] });
      assert.match(sent, new RegExp(`sent #\\d+ to #team as \\[helper-root:${ctx1}\\] \\(committed to channel entry e[0-9a-f]+\\) with memo.md \\(markdown, entry e[0-9a-f]+\\), dot.png \\(image, entry e[0-9a-f]+\\)`));
      let rd = await ok('sboard_wspc_chat', { action: 'read', after: 0 });
      assert.match(rd, new RegExp(`\\[helper-root:${ctx1}\\] joined[\\s\\S]*\\[helper-root:${ctx1}\\] \\(markdown\\): \\*\\*hi\\*\\* all`));
      assert.match(rd, /online: \[helper-root:/);
      assert.match(rd, /dot\.png \(image, \d+ B, entry e[0-9a-f]+, reference e[0-9a-f]+\)/, 'an entry from outside the channel folder gets a reference there');
      assert.match(await ok('sboard_wspc_chat', { action: 'read' }), /no new messages/, 'read continues from the last read');
      const mdId = /memo\.md \(markdown, \d+ B, entry (e[0-9a-f]+)\)/.exec(rd)[1], imgId = /dot\.png \(image, \d+ B, entry (e[0-9a-f]+)/.exec(rd)[1];
      assert.match(await ok('sboard_wspc_chat', { action: 'file', file: mdId }), /----\n# memo\nhello$/);
      r = await call('sboard_wspc_chat', { action: 'file', file: imgId, save_to: path.join(wtmp, 'out', 'chat.png') });
      assert.strictEqual(r.content[0].type, 'image'); assert.ok(fs.existsSync(path.join(wtmp, 'out', 'chat.png')));
      assert.match(await ok('sboard_wspc_commit', { action: 'history', entry: 'en:team.sbml++Docs+chat' }), /message/, 'the channel entry has a version per message');
      r = await call('sboard_wspc_chat', { action: 'send', text: 'x', files: [pngFile.replace(/png$/, 'exe')] });
      assert.ok(r.isError, 'unreadable / unsupported files are refused');
      assert.match(await ok('sboard_wspc_chat', { action: 'leave' }), new RegExp(`context ${ctx1} ended`));
      sent = await ok('sboard_wspc_chat', { action: 'send', text: 'back' });
      assert.ok(!sent.includes(ctx1), 'sending after leaving joins again with a new context id');
      assert.match(await ok('sboard_wspc_chat', { action: 'create', name: 'side', folder: 'notes', password: 'pw' }), /🔒side  e[0-9a-f]+  en:side\.sbml\+\+Docs\+notes/);
      assert.match(await ok('sboard_wspc_chat', { action: 'protect', channel: 'side', perm: 'wspc-blklist', list: ['mango1234'], password: '' }), /mode wspc-blklist .*\[mango1234\], password removed/);
      assert.match(await ok('sboard_wspc_chat', { action: 'hide', channel: 'side' }), /hidden now/, 'the only participant is a majority');
      assert.match(await ok('sboard_wspc_chat', { action: 'unhide', channel: 'side' }), /listed again/);
      assert.match(await ok('sboard_wspc_chat', { action: 'delete', channel: 'side' }), /deleted #side for good/);
      let tree = await ok('sboard_wspc_workspace', { action: 'show' });
      assert.match(tree, /notes\/[\s\S]*old\/[\s\S]*plan\.md  markdown · v0\/2/);
      assert.match(await ok('sboard_wspc_entry', { action: 'move', entry: 'plan', folder: 'notes/old' }), /into notes\/old/);
      assert.match(await ok('sboard_wspc_entry', { action: 'rename', entry: 'notes/old/plan.md', name: 'roadmap' }), /roadmap.md/);
      assert.match(await ok('sboard_wspc_entry', { action: 'delete', entry: 'roadmap' }), /deleted roadmap.md/);
      assert.match(await ok('sboard_wspc_workspace', { action: 'folder_delete', folder: 'notes/old' }), /deleted folder/);
      const code = /created ([a-z]+\d{4})/.exec(await ok('sboard_instance', { action: 'create' }))[1];
      assert.match(await ok('sboard_wspc_workspace', { action: 'member_add', code }), new RegExp(`members: root, ${code}`));
      assert.match(await ok('sboard_wspc_workspace', { action: 'create', name: 'Second' }), /Second/);
      r = await call('sboard_wspc_workspace', { action: 'show' });
      assert.ok(r.isError && /several workspaces/.test(txt(r)), 'several workspaces: name one');
      assert.match(await ok('sboard_wspc_workspace', { action: 'show', workspace: 'Second' }), /"Second" \(ws:Second\)[\s\S]*chat\/  \(f[0-9a-f]+ · wspc-public\) fd:chat\+\+Second/, 'a new workspace has only its public chat/ folder');
      assert.match(await ok('sboard_wspc_workspace', { action: 'delete', workspace: 'Second' }), /deleted workspace w[0-9a-f]+ "Second"/, 'the root (MCP) deletes a workspace');
      assert.doesNotMatch(await ok('sboard_wspc_workspace', { action: 'list' }), /Second/);
    } finally { fs.rmSync(wtmp, { recursive: true, force: true }); }

    // ccws-web without an avatar: floors, objects and their content, boards, the vault and the shop (as the root)
    {
      assert.match(await ok('sboard_ccws_floor', { action: 'list' }), /^1층 · 로비 — lobby/);
      const made = await ok('sboard_ccws_floor', { action: 'create', name: '공방' });
      const FN = /created floor (\d+) "공방"/.exec(made)[1];
      let s = await ok('sboard_ccws_floor', { action: 'show', floor: '공방' });
      assert.match(s, /quest \(퀘스트 게시판\)[\s\S]*shop \(상점\)/);
      assert.match(s, /vault: 0 gold/);
      r = await call('sboard_ccws_floor', { action: 'show', floor: '없는 층' });
      assert.ok(r.isError && /no such floor/.test(txt(r)));
      // boards
      let q = await ok('sboard_ccws_board', { floor: FN, board: 'quest', action: 'add', name: '지도 그리기', phases: 2, priority: 4 });
      const qid = /quest (q[0-9a-f]+)/.exec(q)[1];
      assert.match(await ok('sboard_ccws_board', { floor: FN, board: 'quest', action: 'progress', id: qid, done: 2 }), /2\/2 · active/);
      assert.match(await ok('sboard_ccws_board', { floor: FN, board: 'quest', action: 'complete', id: qid }), /completed/);
      assert.match(await ok('sboard_ccws_board', { floor: FN, board: 'quest', action: 'list' }), /★★★★ 지도 그리기 — 2\/2 · completed/);
      assert.match(await ok('sboard_ccws_board', { floor: FN, board: 'quest', action: 'delete', id: qid }), /deleted quest item/);
      const b = await ok('sboard_ccws_board', { floor: FN, board: 'bounty', action: 'add', type: 'milestone', title: '공방 열기', body: '**첫** 목표', reward: 600 });
      const bid = /issue (b[0-9a-f]+)/.exec(b)[1];
      assert.match(await ok('sboard_ccws_board', { floor: FN, board: 'bounty', action: 'edit', id: bid, title: '공방 열기 (1단계)' }), /"공방 열기 \(1단계\)"/);
      assert.match(await ok('sboard_ccws_board', { floor: FN, board: 'bounty', action: 'complete', id: bid }), /done · reward 600 \(paid into the floor \d+ vault\)/);
      assert.match(await ok('sboard_ccws_board', { floor: FN, board: 'bounty', action: 'list' }), /\[마일스톤\] 공방 열기 \(1단계\) — by root · done · reward 600 · edited by root\n    \*\*첫\*\* 목표/);
      assert.match(await ok('sboard_ccws_board', { floor: FN, board: 'memo', action: 'add', text: '익명 메모', color: 'pink' }), /add: memo item m/);
      const R = require('../shared/raster.js'), png = Buffer.from(R.encodePNG(R.blank(2, 2), zlib.deflateSync)).toString('base64');
      assert.match(await ok('sboard_ccws_board', { floor: FN, board: 'image', action: 'add', title: '점', data: png, mime: 'image/png' }), /add: image item i/);
      assert.match(await ok('sboard_ccws_board', { floor: FN, board: 'image', action: 'list' }), /"점" image\/png/);
      r = await call('sboard_ccws_board', { floor: 1, board: 'memo', action: 'list' });
      assert.ok(r.isError && /lobby is not a workspace/.test(txt(r)));
      // the shop and the vault
      assert.match(await ok('sboard_ccws_shop', { action: 'catalog' }), /expand  층 확장 — 300 gold/);
      assert.match(await ok('sboard_ccws_shop', { floor: FN, action: 'buy', item: 'expand' }), /extended: an upper deck and a ladder · vault 300 gold/);
      const deco = await ok('sboard_ccws_shop', { floor: FN, action: 'buy', item: 'plant', x: 600, level: 1 });
      const did = /decoration (d[0-9a-f]+) at x=600 \(upper deck\)/.exec(deco)[1];
      assert.match(await ok('sboard_ccws_shop', { floor: FN, action: 'move', id: did, x: 720 }), /moved plant d[0-9a-f]+ to x=720 \(upper deck\)$/);
      r = await call('sboard_ccws_shop', { floor: FN, action: 'move', id: `m${FN}-1`, x: 700 });
      assert.ok(r.isError && /fixed part/.test(txt(r)), 'the elevator does not move');
      assert.match(await ok('sboard_ccws_shop', { floor: FN, action: 'buy', item: 'lantern', x: 900, color: 'blue', shape: 'star' }), /bought 푸른 별 장식 랜턴: object o[0-9a-f]+ placed at x=900/);
      assert.match(await ok('sboard_ccws_shop', { floor: FN, action: 'vault' }), /vault of floor \d+: 265 gold\n  -15  구입: 장식 랜턴/);
      // objects and their content
      const tp = /(o[0-9a-f]{10})/.exec(await ok('sboard_ccws_object', { action: 'create', floor: FN, x: 500, kind: 'textpad', name: '노트', text: '# 노트\n' }))[1];
      await ok('sboard_ccws_object', { action: 'write', id: tp, text: '- 둘째 줄\n', append: true });
      assert.strictEqual(await ok('sboard_ccws_object', { action: 'read', id: tp }), '# 노트\n- 둘째 줄\n');
      assert.match(await ok('sboard_ccws_object', { action: 'get', id: tp }), /textpad "노트"[\s\S]*text: 12 characters \(\.md\)/);
      const mi = /(o[0-9a-f]{10})/.exec(await ok('sboard_ccws_object', { action: 'create', floor: FN, x: 560, kind: 'mirror', name: '공방 거울' }))[1];
      assert.match(await ok('sboard_ccws_object', { action: 'write', id: mi, text: '안녕하세요', nick: '도우미' }), /posted message \d+ to #공방 거울 as 도우미/);
      assert.match(await ok('sboard_ccws_object', { action: 'read', id: mi, nick: '도우미' }), /1 messages[\s\S]*\[도우미-root\] 안녕하세요/);
      const sk = /(o[0-9a-f]{10})/.exec(await ok('sboard_ccws_object', { action: 'create', floor: FN, x: 620, level: 1, kind: 'sketch', name: '스케치' }))[1];
      assert.match(await ok('sboard_ccws_object', { action: 'read', id: sk }), /no canvases yet/);
      const saved = await ok('sboard_ccws_object', { action: 'write', id: sk, new_canvas: '첫 장' });
      const pad = /-> pad canvas (ob_o[0-9a-f]{10}_1)/.exec(saved)[1];
      await ok('sboard_draw', { canvas: pad, strokes: [[[10, 10], [200, 120]]], radius: 4 });
      assert.match(await ok('sboard_ccws_object', { action: 'write', id: sk }), /saved 1 canvas\(es\)/);
      assert.match(await ok('sboard_ccws_object', { action: 'get', id: sk }), /canvases: 1 "첫 장"/);
      assert.match(await ok('sboard_ccws_object', { action: 'read', id: sk }), new RegExp(`canvas 1 "첫 장" -> ${pad}`));
      assert.match(await ok('sboard_ccws_object', { action: 'discard', id: tp }), /discarded textpad "노트"/);
      r = await call('sboard_ccws_object', { action: 'get', id: tp });
      assert.ok(r.isError && /no such object/.test(txt(r)), 'gone from the map');
      r = await call('sboard_ccws_object', { action: 'create', floor: FN, x: 500, kind: 'note', name: '<bad>' });
      assert.ok(r.isError && /object name/.test(txt(r)));
      assert.match(await ok('sboard_ccws_floor', { action: 'show', floor: FN }), /upper deck[\s\S]*plant \(화분\) x=720 upper deck \[decoration: movable\][\s\S]*placed objects \(3\)/);
      assert.match(await ok('sboard_ccws_floor', { action: 'delete', floor: '공방' }), /deleted floor \d+ "공방" and its workspace/);
      assert.doesNotMatch(await ok('sboard_ccws_floor', { action: 'list' }), /공방/);
      r = await call('sboard_ccws_floor', { action: 'delete', floor: 1 });
      assert.ok(r.isError && /lobby/.test(txt(r)));
    }

    console.log('all mcp tests passed');
  } finally {
    mcp.stdin.end(); mcp.kill(); srv.kill();
    fs.rmSync(DATA, { recursive: true, force: true });
  }
}
main().catch(e => { console.error(e); process.exit(1); });
