// quiver (quick function history): the long button at the bottom of the canvas shows the function selected last and
// switches back to it; the fold buttons at its ends open the last function used in each area (drawing; drawing tools:
// line, shape, text; canvas / segment with dynamics; viewport; exchange; calc), with undo and redo always there. A function
// is a menu item that does its work (not one that opens a submenu or goes back). The drop-down folds on a pick or a
// second press of a fold button.
// node test/quiver.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const app = read('client/app.js').replace(/\r\n/g, '\n'), html = read('client/index.src.html');

// the areas, as the pad maps them
assert.ok(/const QUIVER_AREAS = \[\['draw', _t\('drawing'\)\], \['tools', _t\('drawing tools'\)\], \['canvas', _t\('canvas \/ segment'\)\],\s*\['viewport', _t\('viewport'\)\], \['exchange', _t\('exchange'\)\], \['calc', _t\('calc'\)\]\];/.test(app), 'six areas');
const areaMap = app.slice(app.indexOf('const AREA_OF_MENU'), app.indexOf('const quiverAreaOf'));
for (const [m, a] of [['drawMenu', 'draw'], ['lineMenu', 'tools'], ['shapeMenu', 'tools'], ['segMenu', 'canvas'], ['canvasMenu', 'canvas'],
  ['dynamicsMenu', 'canvas'], ['viewportMenu', 'viewport'], ['exchangeMenu', 'exchange'], ['calcMenu', 'calc']]) assert.ok(areaMap.includes(`[${m}, '${a}']`), `${m} is ${a}`);

// the history logic, run on its own against a small menu model
const logic = app.slice(app.indexOf('  const QUIVER_N'), app.indexOf('  const qSide'));
assert.ok(logic.length > 200, 'quiver block found');
const make = new Function('S', 'back', 'rootMenu', 'schedule', 'quiverAreaOf', logic + '\nreturn { quiver, quiverRun, quiverUse, quiverItem };');
const S = { menu: [], kb: null, explorer: null, tool: 'draw' }, log = [];
let backs = 0;
function back() { if (Q.quiver.replaying) return; backs++; S.menu.pop(); }
const setTool = t => { S.tool = t; S.menu.length = 0; };
const it = (label, fn, x) => Object.assign({ label, fn }, x || {});
let auto = false;
const sub = () => ({ items: [it('◀', back), it('✎\ndraw', () => setTool('draw'), { active: S.tool === 'draw' }),
  it('auto\n' + (auto ? 'on' : 'off'), () => { auto = !auto; }), it('pick\n…', () => S.menu.push({ build: sub }))] });
const lines = () => ({ items: [it('◀', back), it('╱\nsrc', () => log.push('src')), it('red', () => { log.push('red'); back(); })] });
const settings = () => ({ items: [it('◀', back), it('theme', () => log.push('theme'))] });
const rootMenu = () => ({ items: [it('✎\ndraw…', () => S.menu.push({ build: sub })), it('↶\nundo', () => log.push('undo')), it('T\ntext', () => setTool('text')),
  it('╱\nline', () => S.menu.push({ build: lines })), it('⚙\nsettings', () => S.menu.push({ build: settings }))] });
const AREA = new Map([[sub, 'draw'], [lines, 'tools']]);
const areaOf = (first, head) => first ? AREA.get(first) || null : head === 'T' ? 'tools' : null;
const Q = make(S, back, rootMenu, () => {}, areaOf);
const tapRoot = k => { const m = Object.assign(rootMenu(), { root: true }); Q.quiverRun(m, m.items[k]); };
const tapTop = k => { const m = S.menu[S.menu.length - 1].build(); Q.quiverRun(m, m.items[k]); };
const last = () => Object.fromEntries(Object.entries(Q.quiver.last).map(([a, e]) => [a, e.head]));
const cur = () => Q.quiver.current && Q.quiver.current.head;

tapRoot(0); assert.deepStrictEqual(last(), {}, 'opening a submenu is not a function');
tapTop(0); assert.deepStrictEqual(last(), {}, 'going back is not a function');
tapRoot(0); tapTop(3); assert.deepStrictEqual(last(), {}, 'a submenu from a submenu is not one either');
S.menu.length = 1; tapTop(2); assert.deepStrictEqual(last(), { draw: 'auto' }, 'a toggle that leaves its menu open is one, in the area of its menu path');
assert.strictEqual(cur(), 'auto', 'and it is the current function');
tapTop(1); assert.deepStrictEqual(last(), { draw: '✎' }, 'one per area: the last one used');
tapRoot(2); assert.deepStrictEqual(last(), { draw: '✎', tools: 'T' }, 'the text tool on the first screen is a drawing tool');
assert.strictEqual(cur(), 'T');
tapRoot(1); assert.deepStrictEqual(last(), { draw: '✎', tools: 'T' }, 'undo is no area function (it is always in the drop-down)');
assert.strictEqual(cur(), 'T', 'and does not replace the current function');
tapRoot(4); tapTop(1); assert.deepStrictEqual(last(), { draw: '✎', tools: 'T' }, 'settings are no area');
S.menu.length = 0; tapRoot(3); tapTop(1); assert.deepStrictEqual(last(), { draw: '✎', tools: '╱' }, 'line is a drawing tool, replacing text');
assert.strictEqual(Q.quiverItem(Q.quiver.last.draw).label, '✎\ndraw', 'the current label comes from the menu built now');

// running from the quiver: the item's own back keeps the menu that is open now, the drop-down folds
S.menu = [{ build: lines }]; { const m = lines(); Q.quiverRun(m, m.items[2]); }
assert.deepStrictEqual(S.menu, [], 'a picked value closes its picker'); assert.strictEqual(Q.quiver.last.tools.head, 'red');
S.menu = [{ build: sub }]; Q.quiver.open = true; backs = 0;
Q.quiverUse(Q.quiver.current);
assert.strictEqual(log[log.length - 1], 'red', 'the long button runs the current function'); assert.strictEqual(backs, 0, 'its back is held');
assert.strictEqual(S.menu.length, 1, 'the open menu stays'); assert.strictEqual(Q.quiver.open, false, 'the drop-down folds');
S.tool = 'text'; Q.quiverUse(Q.quiver.last.draw); assert.strictEqual(S.tool, 'draw', 'an area tile switches to its function');
assert.strictEqual(cur(), '✎', 'which becomes the current one');
// keyboard and history explorer menus are not recorded
S.kb = {}; S.menu = [{ build: sub }]; { const m = sub(); Q.quiverRun(m, m.items[2]); } S.kb = null;
assert.strictEqual(cur(), '✎', 'the 6-key keyboard is not recorded');

// wiring
assert.ok(/if \(item && item\.fn\) quiverRun\(menu, item\)/.test(app), 'menu picks go through the quiver');
assert.ok(/if \(quiver\.replaying\) return;/.test(app.slice(app.indexOf('function back()'))), 'back is held while the quiver runs an item');
assert.ok(/renderQuiver\(\);/.test(app), 'drawn with the info panel');
assert.ok(/key: 'undo'[^\n]*key: 'redo'/.test(app) && /k === 'undo' \? undoLocal : redoLocal/.test(app), 'undo and redo are always in the drop-down');
assert.ok(/<div id="quiver" hidden><button class="qx" id="q-l"[^>]*>▾<\/button><button id="q-main"[^>]*><\/button><button class="qx" id="q-r"[^>]*>▾<\/button><div id="qdrop" hidden><\/div><\/div>/.test(html),
  'a long button between two fold buttons, with the drop-down');
assert.ok(/#quiver \{[^}]*bottom: 102px/.test(html) && /body\.drawer-closed #quiver \{ bottom: 12px; \}/.test(html), 'at the bottom of the canvas, over the drawer while it is open');
assert.ok(/#qdrop \{ grid-row: 1;[^}]*grid-template-columns: repeat\(4, 1fr\)/.test(html), 'the drop-down opens above the button, in tiles');
console.log('quiver: ok');
