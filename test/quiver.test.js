// quiver (quick function history): the last functions used from the pad's menu, newest first, at most six;
// a function is a menu item that does its work (not one that opens a submenu or goes back). The long button runs the
// last one again; the fold buttons at both ends open a scrolling, tiled drop-down that folds on a pick or a second press.
// node test/quiver.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const app = read('client/app.js').replace(/\r\n/g, '\n'), html = read('client/index.src.html');

// the history logic, run on its own against a small menu model
const logic = app.slice(app.indexOf('  const QUIVER_N'), app.indexOf('  const qSide'));
assert.ok(logic.length > 200, 'quiver block found');
const make = new Function('S', 'back', 'rootMenu', 'schedule', logic + '\nreturn { quiver, quiverRun, quiverUse, quiverItem, QUIVER_N };');
const S = { menu: [], kb: null, explorer: null, tool: 'draw' }, log = [];
let backs = 0;
function back() { if (Q.quiver.replaying) return; backs++; S.menu.pop(); }
const setTool = t => { S.tool = t; S.menu.length = 0; };
const it = (label, fn, x) => Object.assign({ label, fn }, x || {});
let auto = false;
const sub = () => ({ items: [it('◀', back), it('✎\ndraw', () => setTool('draw'), { active: S.tool === 'draw' }),
  it('auto\n' + (auto ? 'on' : 'off'), () => { auto = !auto; }), it('pick\n…', () => S.menu.push({ build: sub }))] });
const rootMenu = () => ({ items: [it('✎\ndraw…', () => S.menu.push({ build: sub })), it('↶\nundo', () => log.push('undo')), it('T\ntext', () => setTool('text'))] });
const Q = make(S, back, rootMenu, () => {});
const tapRoot = k => { const m = Object.assign(rootMenu(), { root: true }); Q.quiverRun(m, m.items[k]); };
const tapTop = k => { const m = S.menu[S.menu.length - 1].build(); Q.quiverRun(m, m.items[k]); };
const heads = () => Q.quiver.list.map(e => e.head);

tapRoot(0); assert.deepStrictEqual(heads(), [], 'opening a submenu is not a function');
tapTop(0); assert.deepStrictEqual(heads(), [], 'going back is not a function');
tapRoot(0); tapTop(3); assert.deepStrictEqual(heads(), [], 'a submenu from a submenu is not one either');
S.menu.length = 1; tapTop(2); assert.deepStrictEqual(heads(), ['auto'], 'a toggle that leaves its menu open is one');
tapTop(1); assert.deepStrictEqual(heads(), ['✎', 'auto'], 'a tool that closes the menu is one; newest first');
tapRoot(1); tapRoot(2); assert.deepStrictEqual(heads(), ['T', '↶', '✎', 'auto'], 'root items that do their work');
tapRoot(1); assert.deepStrictEqual(heads(), ['↶', 'T', '✎', 'auto'], 'used again: moved to the front, not repeated');
assert.strictEqual(Q.quiverItem(Q.quiver.list[3]).label, 'auto\non', 'the current label comes from the menu built now');

// six at most
const many = () => ({ items: 'abcdefgh'.split('').map(c => it(c + '\nx', () => log.push(c))) });
S.menu = [{ build: many }];
for (let k = 0; k < 8; k++) { const m = many(); Q.quiverRun(m, m.items[k]); }
assert.strictEqual(Q.QUIVER_N, 6); assert.deepStrictEqual(heads(), ['h', 'g', 'f', 'e', 'd', 'c'], 'the last six');

// running from the quiver: the current item, the drop-down folds, an item's own back keeps the menu that is open now
const picker = () => ({ items: [it('◀', back), it('red', () => { log.push('red'); back(); })] });
S.menu = [{ build: picker }]; { const m = picker(); Q.quiverRun(m, m.items[1]); }
assert.deepStrictEqual(S.menu, [], 'a picked value closes its picker'); assert.strictEqual(heads()[0], 'red');
S.menu = [{ build: sub }]; Q.quiver.open = true; backs = 0;
Q.quiverUse(0);
assert.strictEqual(log[log.length - 1], 'red', 'ran'); assert.strictEqual(backs, 0, 'its back is held');
assert.strictEqual(S.menu.length, 1, 'the open menu stays'); assert.strictEqual(Q.quiver.open, false, 'the drop-down folds');
Q.quiverUse(3); assert.strictEqual(log[log.length - 1], 'f', 'a tile runs its function'); assert.strictEqual(heads()[0], 'f', 'and moves to the front');
// keyboard and history explorer menus are not recorded
S.kb = {}; { const m = many(); Q.quiverRun(m, m.items[0]); } S.kb = null;
assert.notStrictEqual(heads()[0], 'a', 'the 6-key keyboard is not recorded');

// wiring
assert.ok(/if \(item && item\.fn\) quiverRun\(menu, item\)/.test(app), 'menu taps go through the quiver');
assert.ok(/if \(quiver\.replaying\) return;/.test(app.slice(app.indexOf('function back()'))), 'back is held while the quiver runs an item');
assert.ok(/renderQuiver\(\);/.test(app), 'drawn with the info panel');
assert.ok(/<div id="quiver" hidden><button class="qx" id="q-l"[^>]*>▾<\/button><button id="q-main"[^>]*><\/button><button class="qx" id="q-r"[^>]*>▾<\/button><div id="qdrop" hidden><\/div><\/div>/.test(html),
  'a long button between two fold buttons, with the drop-down');
assert.ok(/#qdrop \{[^}]*grid-template-columns: repeat\(3, 1fr\)[^}]*overflow-y: auto/.test(html), 'the drop-down tiles and scrolls vertically');
console.log('quiver: ok');
