// witmed (shared/witmed.js): the editing model outside a browser — modes, window placement, every standby key,
// the escape pattern, snippets and saving. node test/witmed.test.js
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const I18NENV = require('./i18n-env');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const win = {};
vm.runInNewContext(read('shared/witmed.js'), Object.assign({ window: win }, I18NENV.ctx()));
const { Model, inlineLeft, parseSettings, fmtSettings, cells, indexAtCell, nextToken, typeForExt, wordList, suggestions, around, textDiff, normPath, folderPathOf, entryPathOf, folderByPath, entryByPath } = win.SBWitmed;
const eq = (a, b, msg) => assert.strictEqual(JSON.stringify(a), JSON.stringify(b), msg);

let n = 0;
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

/** a model with a fake host that records what it was asked */
function mk(text, more) {
  const log = [], snips = [{ name: 'greet', text: 'hello world', store: 'root' }, { name: 'sig', text: '-- me', store: 'public' }];
  const host = {
    log, snips,
    snippets: async () => snips.slice(),
    saveSnippet: async (name, t) => { log.push(['snippet', name, t]); snips.push({ name, text: t, store: 'root' }); },
    deleteSnippet: async s => { log.push(['delete', s.name]); snips.splice(snips.findIndex(x => x.name === s.name), 1); },
    commit: async (t, msg) => { log.push(['commit', t, msg]); return { version: 2 }; },
    saveAs: async (name, ext, t, dir) => { log.push(['saveAs', name, ext, t, dir]); return { name, ext, eid: 'e2' }; },
    folders: () => ['/', '/docs', '/docs/old'], here: () => '/docs', paths: () => ['/docs/a.md', '/b.txt'],
    open: async p => { log.push(['open', p]); return p === '/b.txt' ? { text: 'bee', name: 'b', ext: 'txt', eid: 'e3' } : null; },
    reset: () => log.push(['reset']), quit: () => log.push(['quit']),
    saveSettings: s => log.push(['settings', fmtSettings(s)]),
  };
  const m = new Model(text, Object.assign({ name: 'note', ext: 'md', eid: 'e1', host, history: [], view: { rows: 20, cols: 60, gutter: 4 } }, more));
  return { m, host, log };
}
const keys = (m, ...ks) => { for (const k of ks) m.key(k, {}); };
/** a key that asks on the window's top row: answer it */
async function answer(m, k, value, mods) {
  const p = m.key(k, mods || {});
  assert.ok(m.prompt, `${k} asks on the window's top row`);
  if (value != null) { m.prompt.value = ''; m.prompt.caret = 0; m.type(value); }
  m.key(value == null ? 'Escape' : 'Enter', {});
  await p;
}
/** w (a window, active at once), the text typed and the escape pattern: a window in standby */
async function windowWith(m, text) {
  m.key('w', {}); assert.ok(m.win && m.win.state === 'active' && !m.prompt, 'w: a window ready for input');
  m.type(text + '\n' + m.settings.esc); m.key('Enter', {});
  assert.strictEqual(m.win.state, 'standby');
}

test('cells, columns and tokens', () => {
  assert.strictEqual(cells('ab한글'), 6, 'Hangul takes two cells');
  assert.strictEqual(cells('\t'), 4);
  assert.strictEqual(indexAtCell('a한b', 2), 1, 'a cell inside a wide character -> before it');
  assert.strictEqual(indexAtCell('a한b', 3), 2);
  eq(nextToken('foo bar  baz', 1), { from: 4, to: 7 }, 'the word after the one holding pos-1');
  eq(nextToken('foo.bar(baz)', 0), { from: 4, to: 7 }, 'punctuation splits words');
  eq(nextToken('a, 한글!', 1), { from: 3, to: 5 });
  assert.strictEqual(win.SBWitmed.findWord('concat cat, cat_x cat', 'cat', 0), 7, 'a whole word only (not inside concat or cat_x)');
  assert.strictEqual(win.SBWitmed.findWord('concat cat, cat_x cat', 'cat', 8), 18);
  assert.strictEqual(win.SBWitmed.findWord('catalog', 'cat', 0), -1);
  assert.ok(win.SBWitmed.isWordAt('a𠀋', 2) && win.SBWitmed.isWordAt('a𠀋', 1) && !win.SBWitmed.isWordAt('a.', 1), 'both halves of an astral letter');
  assert.strictEqual(nextToken('foo', 3), null);
  eq(parseSettings('20x5 ;;'), { w: 20, h: 5, esc: ';;' });
  eq(parseSettings(' 30 × 6 ', { esc: ':q' }), { w: 30, h: 6, esc: ':q' }, 'the escape pattern is kept when left out');
  eq(parseSettings('999x0 .'), { w: 240, h: 1, esc: '.' }, 'clamped');
  assert.strictEqual(parseSettings('big'), null);
  assert.strictEqual(typeForExt('md'), 'markdown'); assert.strictEqual(typeForExt('svg'), 'xml'); assert.strictEqual(typeForExt('sbml'), 'data'); assert.strictEqual(typeForExt('js'), 'text');
});

test('navigation mode: hjkl, arrows, 0 and -', () => {
  const { m } = mk('hello\nworld wide\n한글 줄');
  assert.strictEqual(m.mode, 'nav');
  keys(m, 'l', 'l'); eq(m.cur, { l: 0, c: 2 });
  keys(m, 'j'); eq(m.cur, { l: 1, c: 2 });
  keys(m, '-'); eq(m.cur, { l: 1, c: 10 }, '- = last character');
  keys(m, '0'); eq(m.cur, { l: 1, c: 0 }, '0 = first character');
  keys(m, 'ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowDown'); eq(m.cur, { l: 2, c: 2 }, 'the cell column is kept: 4 cells = after 한글');
  keys(m, 'k', 'h'); eq(m.cur, { l: 1, c: 3 });
  keys(m, 'ArrowUp', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'h'); eq(m.cur, { l: 0, c: 0 }, 'stops at the start');
  assert.strictEqual(m.key('z', {}), false, 'other keys are not taken');
  assert.strictEqual(m.key('c', { ctrl: true }), false, 'Ctrl keys stay with the browser');
  assert.ok(!m.dirty());
});

test('the inline window: under the cursor\'s line, two rows that grow with each line break, the rows below moved down', () => {
  eq([inlineLeft(10, 8, 4, 60), inlineLeft(56, 8, 4, 60), inlineLeft(2, 80, 4, 60)], [10, 52, 4], 'the cursor\'s column; moved left at the right edge; never into the gutter');
  const { m } = mk(Array.from({ length: 30 }, (_, i) => 'line ' + i).join('\n'), { settings: { w: 10, h: 3, esc: '.' } });
  m.key('j', {}); m.key('-', {}); m.key('w', {});
  const rows = () => m.visualRows().map(v => v.win != null ? 'w' + v.win : String(v.l));
  eq([m.win.at, m.win.left, m.win.w, m.win.h], [1, 10, 10, 3], 'under line 1, at the cursor\'s column (gutter 4 + 6 cells)');
  eq(rows().slice(0, 5), ['0', '1', 'w0', 'wstatus', '2'], 'two rows: one of text and its status row; line 2 moved down');
  eq(m.visualRows().length, 19, 'the screen keeps its rows (the last lines go out of view)');
  m.type('a\nb'); eq(rows().slice(0, 6), ['0', '1', 'w0', 'w1', 'wstatus', '2'], 'a line break: one row more');
  eq(m.winStatus(), { lines: 2, chars: 2, row: 2, col: 2 }, 'the status row: lines, characters, row and column');
  m.key('Backspace', {}); m.key('Backspace', {}); eq(m.win.lines, ['a']); eq(rows().slice(0, 6), ['0', '1', 'w0', 'w1', 'wstatus', '2'], 'it never shrinks');
  m.type('\nb\nc\nd'); m.winScroll(); eq([m.textRows(), m.win.scroll], [3, 1], 'at most h rows of text, then it scrolls');
  eq(m.posAt(2, 12), null, 'the window\'s rows are not the document'); eq(m.posAt(6, 4), { l: 2, c: 0 }, 'the row under the window: line 2');
  eq(m.cursorScreen(), { row: 1, col: 10 }, 'the document cursor stays on its line');
  m.type('\n.'); m.key('Enter', {}); eq([m.win.state, m.win.lines.length, m.textRows()], ['standby', 4, 3]);
  const p = m.key('b', {}); assert.ok(m.prompt, 'a prompt'); assert.strictEqual(m.winRows(), 4, 'it takes the status row: no row more'); m.key('Escape', {}); return p;
});

test('the inline window: kept on the screen while it takes input; near the bottom the screen scrolls', () => {
  const { m } = mk(Array.from({ length: 40 }, (_, i) => 'line ' + i).join('\n'), { settings: { w: 10, h: 5, esc: '.' } });
  for (let i = 0; i < 18; i++) m.key('j', {});
  eq(m.cursorScreen().row, 18, 'the last document row of 19');
  m.key('w', {});
  const vr = m.visualRows(), top = m.winTop();
  eq([vr[vr.length - 1].win, m.top], ['status', 2], 'scrolled two rows: the window\'s status row is the last row');
  eq(vr[top - 1].l, 18, 'under line 18');
  m.type('a\nb\nc'); const v2 = m.visualRows();
  eq([v2[v2.length - 1].win, m.top, m.textRows()], ['status', 4, 3], 'it grows: the screen scrolls on with it');
  m.type('\n.'); m.key('Enter', {}); // standby: the cursor is what has to show
  for (let i = 0; i < 5; i++) m.key('ArrowUp', {});
  m.visualRows(); eq([m.cur.l, m.top], [13, 4], 'standby: the arrows move the document cursor, the window stays under its line');
  for (let i = 0; i < 12; i++) m.key('ArrowUp', {});
  { const wt = m.winTop(); eq([m.cur.l, m.top, wt], [1, 1, 18], 'scrolled up: the window, still under line 18, at the bottom'); }
  m.key('f', {}); m.key('Escape', {}); { const wt = m.winTop(); eq([m.win.at, wt], [1, 1], 'f then Esc: shown again under the cursor\'s line as it is now'); }
});

test('w: a window at the cursor, active at once; c sets its size and escape pattern', async () => {
  const { m, log } = mk('abc');
  m.key('w', {});
  eq([m.mode, m.win.state, m.prompt, m.win.w, m.win.h, m.win.esc], ['window', 'active', null, 40, 8, '.'], 'no settings asked: the current ones');
  assert.ok(m.wantsText());
  m.type('x\n.'); m.key('Enter', {});
  const p = m.key('c', {});
  assert.strictEqual(m.prompt.value, '40x8 .', 'c: filled in with the current settings');
  m.key('Backspace', {}); m.type(';;'); m.key('Home', {}); m.key('Delete', {}); m.key('Delete', {}); m.type('12');
  assert.strictEqual(m.prompt.value, '12x8 ;;');
  m.key('Enter', {}); await p;
  eq([m.prompt, m.win.w, m.win.h, m.win.esc, m.win.state], [null, 12, 8, ';;', 'standby']);
  eq(log, [['settings', '12x8 ;;']], 'the settings are kept for the next window');
  m.key('d', {}); m.key('w', {}); eq([m.win.w, m.win.esc], [12, ';;'], 'the next window has them');
});

test('active window: free input, Ctrl+p/n/f/b/a/e, the escape pattern', async () => {
  const { m } = mk('doc', { settings: { w: 20, h: 4, esc: '.' } });
  m.key('w', {});
  m.type('first'); m.key('Enter', {}); m.type('second line');
  eq(m.win.lines, ['first', 'second line']);
  m.key('p', { ctrl: true }); eq([m.win.r, m.win.c], [0, 5], 'Ctrl+p: previous row');
  m.key('a', { ctrl: true }); eq(m.win.c, 0, 'Ctrl+a: line start');
  m.key('f', { ctrl: true }); m.key('f', { ctrl: true }); eq(m.win.c, 2, 'Ctrl+f: next column');
  m.key('b', { ctrl: true }); eq(m.win.c, 1, 'Ctrl+b: previous column');
  m.key('n', { ctrl: true }); eq([m.win.r, m.win.c], [1, 1], 'Ctrl+n: next row');
  m.key('e', { ctrl: true }); eq(m.win.c, 11, 'Ctrl+e: line end');
  m.key('h', {}); eq(m.win.lines[1], 'second lineh', 'letters are text here');
  m.key('Backspace', {});
  m.key('Enter', {}); m.type('a.'); m.key('Enter', {});
  assert.strictEqual(m.win.state, 'active', 'the pattern inside other text is text');
  m.type('.'); m.key('Escape', {});
  assert.strictEqual(m.win.state, 'active', 'Esc only explains');
  m.key('Enter', {});
  assert.strictEqual(m.win.state, 'standby', 'the pattern alone + Enter: standby');
  eq(m.win.lines, ['first', 'second line', 'a.'], 'the escape line is removed');
  assert.ok(!m.wantsText(), 'standby takes no text');
  assert.strictEqual(m.type('x'), false);
  assert.strictEqual(m.getText(), 'doc', 'the document is untouched so far');
  // a multi-character escape pattern
  const { m: m2 } = mk('', { settings: { w: 20, h: 4, esc: ':wq' } });
  m2.key('w', {});
  m2.type('x\n:wq'); m2.key('Enter', {});
  eq([m2.win.state, m2.win.lines], ['standby', ['x']]);
});

test('standby i and a: the window\'s text into the document, then navigation mode', async () => {
  const { m } = mk('hello world\nsecond');
  keys(m, 'l', 'l', 'l', 'l', 'l');
  await windowWith(m, ',');
  m.key('i', {});
  eq([m.getText(), m.mode, m.win], ['hello, world\nsecond', 'nav', null]);
  eq(m.cur, { l: 0, c: 6 }, 'the cursor after what was put in');
  keys(m, 'j');
  await windowWith(m, '!\nthird');
  m.key('a', {});
  assert.strictEqual(m.getText(), 'hello, world\nsecond!\nthird', 'a: at the end of the line');
  assert.strictEqual(m.mode, 'nav');
  assert.ok(m.dirty());
  m.key('u', {}); assert.strictEqual(m.getText(), 'hello, world\nsecond', 'u undoes');
});

test('standby f: chained keyword search', async () => {
  const { m } = mk('foo bar baz\nfoo bar qux foo');
  await windowWith(m, 'foo bar');
  const at = () => m.getText().slice(m.mark.from, m.mark.to) + '@' + m.mark.from;
  m.key('f', {}); assert.strictEqual(at(), 'foo@0', 'the first word from the cursor');
  m.key('f', {}); assert.strictEqual(at(), 'bar@4', 'the next word matches the window\'s next word');
  eq(m.cur, { l: 0, c: 4 }, 'the cursor goes to what is shown');
  m.key('f', {}); assert.strictEqual(at(), 'foo@12', 'no more window words: the first word after the one just found');
  m.key('f', {}); assert.strictEqual(at(), 'bar@16');
  m.key('f', {}); assert.strictEqual(at(), 'foo@24', '"qux" is not the next window word: the first word again');
  m.key('f', {}); assert.ok(/foo/.test(m.msg), 'nothing more: a message');
  // the window is hidden while searching: other keys wait, Esc or Shift+F shows it again
  assert.strictEqual(m.win.hidden, true, 'f hides the window');
  m.key('i', {}); assert.strictEqual(m.getText(), 'foo bar baz\nfoo bar qux foo', 'i does nothing while hidden');
  assert.ok(m.win && m.win.hidden && /Shift\+F/.test(m.msg), 'a hint instead');
  m.key('Escape', {}); eq([m.mode, m.win.state, m.win.hidden], ['window', 'standby', false], 'Esc: the window again, still standby');
  m.key('f', {}); assert.ok(m.win.hidden); m.key('F', {}); assert.strictEqual(m.win.hidden, false, 'Shift+F too');
  // hidden: hjkl 0 - move the document cursor; shown again, l is the snippet key and h j k do nothing
  m.cur = { l: 0, c: 0 }; m.key('f', {}); assert.ok(m.win.hidden); eq(m.cur, { l: 0, c: 0 }, 'found at the start');
  m.key('l', {}); eq(m.cur, { l: 0, c: 1 }, 'l: right');
  m.key('h', {}); eq(m.cur.c, 0, 'h: left');
  m.key('j', {}); eq(m.cur.l, 1, 'j: down'); m.key('k', {}); eq(m.cur.l, 0, 'k: up');
  m.key('-', {}); eq(m.cur.c, 11, '-: last character'); m.key('0', {}); eq(m.cur.c, 0, '0: first character');
  assert.ok(m.win.hidden && !m.prompt, 'still hidden, no prompt');
  m.key('l', {}); m.key('l', {}); m.key('j', {});
  m.key('Escape', {}); m.key('j', {}); eq(m.cur.l, 1, 'shown again: j is not a move');
  eq([m.win.at, m.win.col], [m.cur.l, m.view.gutter + m.curCell()], 'shown again under the cursor as it is now');
  // the end of the text: no wrapping round to the start
  const { m: e } = mk('x y x'); e.cur = { l: 0, c: 1 }; await windowWith(e, 'x');
  e.key('f', {}); eq(e.mark.from, 4); e.key('f', {}); eq(e.mark.from, 4, 'the last one stays shown'); assert.ok(e.msg);
  // another key breaks the chain: the search starts from the cursor again
  const { m: m2 } = mk('a b a c a b');
  await windowWith(m2, 'a b');
  m2.key('f', {}); m2.key('f', {}); assert.strictEqual(m2.mark.from, 2);
  m2.key('ArrowRight', {}); assert.strictEqual(m2.mark, null); assert.ok(m2.win.hidden, 'moving keeps the window hidden');
  m2.key('f', {}); assert.strictEqual(m2.mark.from, 4, 'from the cursor (3): the next "a"');
  m2.key('f', {}); assert.strictEqual(m2.mark.from, 8, '"c" after it is not "b": the next "a"');
  m2.key('f', {}); assert.strictEqual(m2.mark.from, 10, 'then "b" right after it');
});

test('standby r, b and d: moving text into the window and deleting', async () => {
  const { m } = mk('one\ntwo\nthree four');
  await windowWith(m, '');
  m.key('r', {});
  eq([m.lines, m.win.lines], [['', 'two', 'three four'], ['one']], 'r: the line into the window, an empty line left');
  m.key('ArrowDown', {}); m.key('r', {});
  eq([m.lines, m.win.lines], [['', '', 'three four'], ['one', 'two']], 'r again: a line of its own');
  m.key('ArrowDown', {});
  await answer(m, 'b', '5');
  eq([m.lines[2], m.win.lines], [' four', ['one', 'twothree']], 'b: K characters after the cursor to the end of the window');
  await answer(m, 'b', 'x'); assert.ok(m.msg, 'K must be a number');
  m.key('ArrowUp', {});
  assert.strictEqual(m.lines[m.cur.l], '');
  m.key('d', {});
  eq([m.lines, m.mode, m.win], [['', ' four'], 'nav', null], 'd on an empty line: the window and the line go');
  // d on a line with text keeps the line
  const { m: m2 } = mk('keep\nme');
  await windowWith(m2, 'gone');
  m2.key('d', {});
  eq([m2.lines, m2.mode], [['keep', 'me'], 'nav']);
});

test('u and Shift+U: undo and redo on a diff stack without branches', async () => {
  eq(textDiff('hello world', 'hello brave world'), { o: 6, del: '', ins: 'brave ' });
  eq(textDiff('abc', 'abc'), null);
  eq(textDiff('aXb', 'ab'), { o: 1, del: 'X', ins: '' });
  const { m } = mk('one\ntwo');
  await windowWith(m, 'A'); m.key('i', {});
  m.key('j', {}); m.key('0', {}); await windowWith(m, 'B'); m.key('i', {});
  eq(m.lines, ['Aone', 'Btwo']);
  assert.ok(m.undoStack.every(d => typeof d.o === 'number' && typeof d.ins === 'string' && !('text' in d)), 'diffs, not copies of the text');
  m.key('u', {}); eq([m.lines, m.cur], [['Aone', 'two'], { l: 1, c: 0 }], 'u: the last edit back, the cursor where it was');
  m.key('u', {}); eq(m.lines, ['one', 'two']);
  m.key('u', {}); assert.ok(m.msg, 'nothing more to undo');
  m.key('U', {}); eq([m.lines, m.cur], [['Aone', 'two'], { l: 0, c: 1 }], 'Shift+U: redo, the cursor after the edit');
  m.key('U', {}); eq(m.lines, ['Aone', 'Btwo']);
  m.key('U', {}); assert.ok(m.msg, 'nothing more to redo');
  m.key('u', {}); m.key('u', {});
  m.cur = { l: 1, c: 0 }; await windowWith(m, 'C'); m.key('i', {});
  eq(m.lines, ['one', 'Ctwo']);
  m.key('U', {}); eq(m.lines, ['one', 'Ctwo'], 'a new edit drops the redo side: no branches');
  m.key('u', {}); eq(m.lines, ['one', 'two']);
  // delete mode and a duplicate mode edit: one step each
  m.key('d', {}); m.key('x', {}); m.key('Enter', {}); eq(m.lines, ['one']); m.key('u', {}); eq(m.lines, ['one', 'two']);
});

test('Shift+O opens a file by its path, Shift+N a scratch buffer, Shift+Q quits', async () => {
  eq([normPath('docs//a.md'), normPath(' / '), normPath('/a/b/')], ['/docs/a.md', '/', '/a/b']);
  const folders = [{ id: 'root', name: 'ws' }, { id: 'f1', name: 'docs', parent: 'root' }, { id: 'f2', name: 'old', parent: 'f1' }];
  eq(folders.map(f => folderPathOf(folders, f.id)), ['/', '/docs', '/docs/old']);
  eq(folderByPath(folders, 'docs/old').id, 'f2'); eq(folderByPath(folders, '/nope'), null); eq(folderByPath([], '/').id, 'root');
  const listing = { folders, entries: [{ id: 'e1', name: 'a', ext: 'md', type: 'markdown', folder: 'f1' }, { id: 'e9', name: 'pic', ext: 'png', type: 'image', folder: 'root' }] };
  eq(entryPathOf(folders, listing.entries[0]), '/docs/a.md');
  eq(entryByPath(listing, 'docs/a.md').id, 'e1'); eq(entryByPath(listing, '/pic.png', ['text', 'markdown']), null, 'only the types asked for');
  const { m, log } = mk('mine');
  const ask = async (k, answers) => { const p = m.key(k, {}); for (const a of answers) { await new Promise(r => setTimeout(r, 0)); assert.ok(m.prompt, k + ' asks'); m.prompt.value = ''; m.prompt.caret = 0; m.type(a); m.key('Enter', {}); } await p; };
  { const p = m.key('O', {}); await new Promise(r => setTimeout(r, 0)); assert.ok(m.prompt && !m.win, 'asked on the status line');
    m.type('/b'); m.key('Tab', {}); assert.strictEqual(m.prompt.value, '/b.txt', 'Tab completes the path'); m.key('Enter', {}); await p; }
  eq([m.getText(), m.name, m.ext, m.eid, m.dirty(), log.pop()], ['bee', 'b', 'txt', 'e3', false, ['open', '/b.txt']], 'the file is open');
  await ask('O', ['/nope.txt']); assert.ok(/nope/.test(m.msg), 'no such file: a message'); eq(m.getText(), 'bee');
  m.key('j', {}); await windowWith(m, 'z'); m.key('a', {}); assert.ok(m.dirty());
  await ask('O', ['/b.txt', 'n']); eq(m.getText(), 'beez', 'unsaved changes: asked, kept on no');
  await ask('N', ['y']); eq([m.getText(), m.name, m.eid, m.dirty(), m.undoStack.length, log.pop()], ['', '', null, false, 0, ['reset']], 'Shift+N: a new scratch buffer');
  await ask('Q', []); eq([m.closed, log.pop()], [true, ['quit']], 'Shift+Q: no changes, no question');
  // in standby too (the bar's Shift then q / n / o)
  const { m: s, log: sl } = mk('t');
  await windowWith(s, 'w'); s.key('q', {}); assert.ok(/Shift\+Q/.test(s.msg), 'q alone: a hint');
  const p = s.key('Q', {}); await p; eq(sl.pop(), ['quit']);
});

test('snippets: s saves, l replaces, p adds, Shift+D looks and deletes', async () => {
  const { m, log, host } = mk('x');
  await windowWith(m, 'my text');
  await answer(m, 's', 'mine');
  eq(log.pop(), ['snippet', 'mine', 'my text']);
  // l with Tab completion
  const p = m.key('l', {});
  await new Promise(r => setTimeout(r, 0));
  m.type('gr'); m.key('Tab', {}); assert.strictEqual(m.prompt.value, 'greet', 'Tab completes the name');
  m.key('Enter', {}); await p;
  eq(m.win.lines, ['hello world'], 'l: the window holds the snippet');
  const p2 = m.key('p', {}); await new Promise(r => setTimeout(r, 0));
  m.type('sig'); m.key('Enter', {}); await p2;
  eq(m.win.lines, ['hello world-- me'], 'p: the snippet at the end');
  const p3 = m.key('p', {}); await new Promise(r => setTimeout(r, 0));
  m.type('nope'); m.key('Enter', {}); await p3;
  assert.ok(/nope/.test(m.msg), 'an unknown name: a message');
  // the menu
  await m.key('D', {});
  assert.ok(m.menu && m.menu.items.length === 3);
  m.key('j', {}); m.key('Enter', {}); assert.strictEqual(m.menu.view.name, 'sig', 'Enter shows a snippet');
  m.key('q', {}); assert.ok(m.menu && !m.menu.view, 'any key closes the view');
  const d = m.key('x', {}); assert.ok(m.prompt);
  m.type('y'); m.key('Enter', {}); await d;
  eq(log.pop(), ['delete', 'sig']);
  eq(host.snips.map(s => s.name), ['greet', 'mine']); eq(m.menu.items.length, 2);
  m.key('Escape', {}); assert.strictEqual(m.menu, null);
  assert.strictEqual(m.win.state, 'standby');
});

test('standby e and c: input again, new settings', async () => {
  const { m } = mk('');
  await windowWith(m, 'ab');
  m.key('e', {});
  eq([m.win.state, m.win.r, m.win.c], ['active', 0, 2]);
  m.type('c\n.'); m.key('Enter', {});
  eq(m.win.lines, ['abc']);
  await answer(m, 'c', '16x3 ##');
  eq([m.win.w, m.win.h, m.win.esc, m.win.state], [16, 3, '##', 'standby']);
  await answer(m, 'c', 'nonsense'); assert.ok(m.msg); eq(m.win.w, 16, 'a bad answer keeps the settings');
  await answer(m, 'c', null); eq(m.win.w, 16);
});

test('Shift+S: the same name saves the file, another name asks for the path of a new file', async () => {
  const { m, log } = mk('v1');
  await windowWith(m, '');
  await answer(m, 'S', 'note.md'); assert.ok(/바뀐/.test(m.msg), 'nothing to save');
  m.key('r', {}); // the line into the window: the document changed
  const p = m.key('S', {});
  assert.strictEqual(m.prompt.value, 'note.md', 'filled in with the opened file');
  m.key('Enter', {}); await p;
  eq(log.pop(), ['commit', '', 'witmed: note.md'], 'saved at once, no message asked');
  assert.ok(!m.dirty(), 'saved: clean');
  m.key('i', {}); // the line back in
  await windowWith(m, '');
  const q = m.key('S', {}); m.prompt.value = 'other.txt'; m.key('Enter', {});
  await new Promise(r => setTimeout(r, 0));
  assert.strictEqual(m.prompt.value, '/docs', 'the path asked, filled in with the file\'s folder');
  m.prompt.value = '/docs/o'; m.prompt.caret = 7; m.key('Tab', {}); assert.strictEqual(m.prompt.value, '/docs/old', 'Tab completes folders');
  m.key('Enter', {}); await q;
  eq(log.pop(), ['saveAs', 'other', 'txt', 'v1', '/docs/old']);
  eq([m.name, m.ext, m.eid, m.dirty()], ['other', 'txt', 'e2', false], 'now bound to the new file');
  { const r = m.key('S', {}); m.prompt.value = 'plain'; m.key('Enter', {}); await new Promise(x => setTimeout(x, 0)); m.key('Enter', {}); await r; }
  eq(log.pop(), ['saveAs', 'plain', 'txt', 'v1', '/docs'], 'no extension: the current one');
  // a scratch buffer has no name to fill in
  const { m: s } = mk('t', { name: '', eid: null, ext: 'txt' });
  s.key('w', {}); s.type('.'); s.key('Enter', {}); const r = s.key('S', {}); assert.strictEqual(s.prompt.value, ''); s.key('Escape', {}); await r;
});

test('active window: completion from the keyword history and the document', async () => {
  eq(wordList('a bb cc bb 한글 한글 x_1'), ['bb', '한글', 'cc', 'x_1'], 'words: most frequent first, one-letter words left out');
  // a word is a run of word characters (letters of any script, digits, _): spaces, punctuation and symbols split them
  eq(wordList('foo(bar), foo.bar;\tbaz-qux\nfoo 한글,한글 x_1+x_1'), ['foo', 'bar', '한글', 'x_1', 'baz', 'qux'], 'punctuation splits words');
  eq(wordList('naïve café Ωmega данные 𠀋𠀋'), ['naïve', 'café', 'Ωmega', 'данные', '𠀋𠀋'], 'letters of every script (and astral ones) make words');
  eq(around('aa bb cc dd', 5, 3), ' bb cc', '3 bytes each way, the words cut at the edges left out');
  eq(around('가나 다', 3, 3), ' 다', 'bytes in UTF-8: a Hangul syllable is 3');
  const far = 'farword ' + 'x '.repeat(600) + '\nnear', fm = mk(far).m; fm.cur = { l: 1, c: 0 }; fm.key('w', {}); fm.type('fa');
  eq(fm.suggest(), null, 'a word over 1 kB away from the cursor is not suggested'); fm.type('\nne'); eq(fm.suggest().items, ['near'], 'a near one is');
  eq(suggestions('b', ['bar', 'baz'], ['bb', 'bar', 'cc']), ['baz', 'bar', 'bb'], 'history latest first, then the document');
  const { m } = mk('alpha beta alphabet\nalpine');
  m.key('w', {});
  m.type('al');
  let ac = m.suggest();
  eq([ac.prefix, ac.items, ac.i], ['al', ['alpha', 'alphabet', 'alpine'], -1], 'document words; none chosen at first');
  m.key('Backspace', {}); eq(m.win.lines, ['a'], 'Backspace before choosing deletes as usual');
  m.type('l');
  m.key('Enter', {}); eq([m.suggest().i, m.win.lines], [0, ['al']], 'Enter: the next suggestion (no new line)');
  m.key('Enter', {}); m.key('Enter', {}); m.key('Enter', {}); eq(m.suggest().i, 0, 'Enter wraps round');
  m.key('Tab', {}); eq(m.suggest().i, 2, 'Tab: the previous suggestion');
  m.key('Tab', {}); eq(m.suggest().i, 1);
  m.key('Backspace', {}); eq([m.win.lines, m.win.c], [['alphabet'], 8], 'Backspace types the chosen one');
  eq(m.suggest(), null, 'the list goes once a word is typed');
  m.key('Enter', {}); eq(m.win.lines, ['alphabet', ''], 'Enter is a new line again');
  // Shift+Enter: a new line past the list, chosen or not
  m.type('alp'); assert.ok(m.suggest()); m.key('Enter', {}); eq(m.suggest().i, 0);
  m.key('Enter', { shift: true }); eq(m.win.lines, ['alphabet', 'alp', ''], 'Shift+Enter: a new line, nothing typed');
  m.key('Backspace', {}); eq(m.win.lines, ['alphabet', 'alp'], 'the chosen one is gone with it: Backspace deletes');
  m.key('Enter', { shift: true }); m.type('alp'); m.key('Enter', {}); m.key('Enter', { ctrl: true }); eq(m.win.lines, ['alphabet', 'alp', 'alp', ''], 'Mod+Enter (Ctrl) too');
  m.key('Backspace', {}); m.key('Enter', {}); m.key('Enter', { alt: true }); eq(m.win.lines.length, 4, 'and Alt');
  m.key('Backspace', {}); m.key('Backspace', {}); m.key('Backspace', {}); m.key('Backspace', {}); m.key('Backspace', {}); eq(m.win.lines, ['alphabet', 'alp']);
  m.key('Enter', { shift: true }); m.type('.'); m.key('Enter', { shift: true });
  eq([m.win.state, m.win.lines], ['standby', ['alphabet', 'alp']], 'with no list, Shift+Enter is Enter (the escape pattern too)');
  m.key('e', {}); m.key('Enter', {});
  // a word typed in this session comes first
  m.type('alto zeta '); m.type('al');
  eq(m.suggest().items[0], 'alto', 'the history (latest first) before the document');
  eq(m.history.slice(-2), ['alto', 'zeta'], 'finished words go into the history');
  m.key('Escape', {}); eq(m.suggest(), null, 'Esc hides the list');
  m.type('p'); eq(m.suggest().items, ['alphabet', 'alpha', 'alpine'], 'typing shows it again');
  m.key('Tab', {}); m.key('ArrowLeft', {}); eq(m.suggest() && m.suggest().i, -1, 'another key: none chosen');
  // no prefix, no list; the escape pattern still wins over Enter
  m.key('End', {}); m.type(' '); eq(m.suggest(), null);
  m.key('Enter', {}); m.type('.'); m.key('Enter', {});
  assert.strictEqual(m.win.state, 'standby');
  // Tab with no list is two spaces
  const { m: m2 } = mk(''); m2.key('w', {}); m2.key('Tab', {}); eq(m2.win.lines, ['  ']);
});

test('navigation e: line wrapping on the screen only', () => {
  const { m, log } = mk('0123456789abcdefghij\nshort\n가나다라마바사');
  m.host.saveWrap = on => log.push(['wrap', on]);
  m.view = { rows: 6, cols: 14, gutter: 4 }; // 10 text columns, 5 document rows
  eq(m.visualRows().map(r => r.l), [0, 1, 2], 'not wrapping: a row a line');
  m.key('e', {});
  eq([m.wrap, log.pop()], [true, ['wrap', true]], 'e: on, remembered through the host');
  eq(m.wrapStarts(0), [0, 10], 'a line broken at the text width');
  eq(m.wrapStarts(2), [0, 5], 'wide characters: 5 in 10 columns');
  eq(m.visualRows().map(r => [r.l, r.sub, r.start, r.end]), [[0, 0, 0, 10], [0, 1, 10, 20], [1, 0, 0, 5], [2, 0, 0, 5], [2, 1, 5, 7]]);
  eq(m.getText(), '0123456789abcdefghij\nshort\n가나다라마바사', 'the text is untouched');
  m.key('-', {}); eq([m.cur, m.cursorScreen()], [{ l: 0, c: 20 }, { row: 1, col: 4 + 10 }], 'the end of a wrapped line: its last row');
  m.key('0', {}); m.key('l', {}); eq(m.cursorScreen(), { row: 0, col: 5 });
  m.key('j', {}); m.key('j', {}); m.key('-', {}); eq(m.cursorScreen(), { row: 4, col: 4 + 4 }, 'wide characters counted in cells');
  eq(m.posAt(1, 4 + 3), { l: 0, c: 13 }, 'a click on a wrapped row');
  eq(m.posAt(0, 40), { l: 0, c: 9 }, 'past a wrapped row: its last character');
  // scrolling keeps the cursor's row on the screen
  m.setText(Array.from({ length: 8 }, (_, i) => 'x'.repeat(25) + i).join('\n')); m.cur = { l: 0, c: 0 }; m.top = 0;
  m.key('j', {}); m.key('j', {}); m.key('-', {});
  assert.ok(m.cursorScreen().row < m.docRows(), 'in view');
  eq([m.top, m.cursorScreen()], [2, { row: 2, col: 4 + 6 }], 'three rows a line, five on the screen: the lines above scrolled away');
  m.key('e', {}); eq([m.wrap, m.visualRows().length], [false, 5], 'e again: off');
});

test('navigation r: the last navigation move again, the count asked on the status line', async () => {
  const { m } = mk('abcdefgh\n1\n2\n3\n4\n5\n6');
  const rep = async (n) => { const p = m.key('r', {}); assert.ok(m.prompt && !m.win, 'asked without a window'); m.prompt.value = ''; m.prompt.caret = 0; m.type(String(n)); m.key('Enter', {}); await p; };
  { const p = m.key('r', {}); await p; assert.ok(/반복|repeat/i.test(m.msg) && !m.prompt, 'nothing yet: a message'); }
  m.key('l', {}); await rep(3); eq(m.cur, { l: 0, c: 4 }, 'a move: 3 more');
  m.key('j', {}); await rep(2); eq(m.cur.l, 3, 'j: 2 more lines');
  // an edit in between is not a navigation: r still repeats the move
  await windowWith(m, 'x'); m.key('i', {}); m.key('u', {});
  await rep(2); eq(m.cur.l, 5, 'the last move (j), not the edit or the undo');
  eq(m.getText(), 'abcdefgh\n1\n2\n3\n4\n5\n6', 'nothing edited');
  // a bad count, and Esc
  { const p = m.key('r', {}); m.prompt.value = 'x'; m.key('Enter', {}); await p; assert.ok(/1/.test(m.msg)); }
  { const p = m.key('r', {}); m.key('Escape', {}); await p; eq(m.cur.l, 5, 'Esc: nothing'); }
});

test('the key button bar: the keys of the state', async () => {
  const { m } = mk('foo bar\nfoo bar');
  const keys = sh => m.barKeys(sh).map(x => x.key || x.action + (x.on ? '+' : ''));
  eq(keys(), ['w', 'e', 'r', 'd', 'm', 'u', 'U', 'h', 'j', 'k', 'l', '0', '-'], 'navigation: w e r d m u Shift+U and hjkl0-');
  eq(m.barKeys().find(x => x.key === 'U').label, 'Shift+U');
  m.key('w', {});
  const EDIT = ['input', 'Tab', 'Enter', 'Enter', 'Backspace', 'Escape', 'ArrowLeft', 'ArrowUp', 'ArrowDown', 'ArrowRight', 'a', 'e'];
  eq(keys(), EDIT, 'the active window: the input mode switch, Tab, Enter, Mod+Enter, Backspace, Esc, the arrows, Ctrl+A, Ctrl+E');
  eq(m.barKeys().slice(1).map(x => [x.label, x.mods ? Object.keys(x.mods)[0] : '']),
    [['Tab', ''], ['⏎', ''], ['Mod+⏎', 'ctrl'], ['⌫', ''], ['Esc', ''], ['←', ''], ['↑', ''], ['↓', ''], ['→', ''], ['Ctrl+A', 'ctrl'], ['Ctrl+E', 'ctrl']]);
  const press = label => { const it = m.barKeys().find(x => x.label === label); return m.key(it.key, it.mods || {}); };
  m.type('ab'); press('Ctrl+A'); eq(m.win.c, 0, 'Ctrl+A: line start'); press('Ctrl+E'); eq(m.win.c, 2, 'Ctrl+E: line end');
  press('←'); eq(m.win.c, 1); press('→'); eq(m.win.c, 2); press('⌫'); eq(m.win.lines, ['a']); press('⌫');
  m.type('fo'); m.setText('foo bar\nfoo bar\nfoo'); // a suggestion for "fo": Enter chooses, Shift+Enter breaks the line
  assert.ok(m.suggest()); press('Mod+⏎'); eq(m.win.lines, ['fo', ''], 'the bar\'s Mod+Enter: a new line');
  m.win.lines = ['']; m.win.r = 0; m.win.c = 0;
  m.type('foo bar\n.'); m.key('Enter', {});
  eq(keys(), ['i', 'a', 'f', 'r', 'b', 'd', 's', 'p', 'e', 'c', 'l', 'q', 'n', 'o', 'shift'], 'standby');
  eq(keys(true), ['I', 'A', 'F', 'R', 'B', 'D', 'S', 'P', 'E', 'C', 'L', 'Q', 'N', 'O', 'shift+'], 'standby with the bar\'s Shift: the capitals (Shift+D, Shift+S, Shift+Q / N / O)');
  // the buttons are the keys: what they send does what the key does
  for (const k of m.barKeys(true).filter(x => x.key === 'D')) { await m.key(k.key, {}); }
  assert.ok(m.menu, 'Shift then d: the snippet menu');
  eq(keys(), ['k', 'j', 'Enter', 'x', 'Escape'], 'the menu: up, down, look, delete, close');
  m.key('Escape', {});
  m.key('f', {}); assert.ok(m.win.hidden);
  eq(keys(), ['f', 'F', 'h', 'j', 'k', 'l', '0', '-'], 'the chained search: f, Shift+F and hjkl0-');
  eq(m.barKeys().find(x => x.key === 'F').label, 'Shift+F');
  m.key('F', {});
  const p = m.key('b', {});
  eq(keys(), EDIT, 'a prompt: the same editing keys');
  m.prompt.value = ''; m.prompt.caret = 0; m.type('12'); press('Ctrl+A'); eq(m.prompt.caret, 0, 'Ctrl+A in a prompt'); press('Ctrl+E'); eq(m.prompt.caret, 2, 'Ctrl+E in a prompt');
  press('←'); press('⌫'); eq([m.prompt.value, m.prompt.caret], ['2', 0], '← and ⌫ in a prompt');
  m.key('Escape', {}); await p;
  const q = m.key('p', {}); await new Promise(r => setTimeout(r, 0));
  eq(keys(), EDIT, 'a prompt with completion: the same');
  m.key('Escape', {}); await q;
  // text field mode turns witmed's completion off (noAc)
  m.key('e', {}); m.type(' fo'); assert.ok(m.suggest(), 'a suggestion'); m.noAc = true; eq(m.suggest(), null);
});

test('the key button bar: its position cycles top, bottom, right, left', () => {
  const { BAR_POS, nextBarPos } = win.SBWitmed;
  eq(BAR_POS, ['top', 'bottom', 'right', 'left']);
  eq(['top', 'bottom', 'right', 'left'].map(nextBarPos), ['bottom', 'right', 'left', 'top'], 'the next in the circular list');
  eq(nextBarPos(undefined), 'top', 'an unknown position: top');
});

test('delete mode: d enters, x / d mark lines, Enter deletes them (one undo), Esc leaves', () => {
  const { m } = mk('one\ntwo\nthree\nfour\nfive');
  m.key('d', {}); assert.strictEqual(m.mode, 'del');
  const keys = () => m.barKeys().map(x => x.key);
  eq(keys(), ['x', 'd', 'q', 'Enter', 'h', 'j', 'k', 'l', '0', '-'], 'the bar: x d q Enter hjkl0-');
  m.key('x', {}); m.key('j', {}); m.key('j', {}); m.key('d', {}); m.key('j', {}); m.key('x', {}); m.key('x', {}); // lines 1 and 3 marked, 4 marked then unmarked
  eq([...m.del].sort(), [0, 2], 'x and d toggle the current line');
  eq(m.lines.length, 5, 'nothing deleted before Enter');
  m.key('Enter', {});
  eq(m.lines, ['two', 'four', 'five']); assert.strictEqual(m.mode, 'nav'); assert.strictEqual(m.del, null);
  eq(m.cur, { l: 0, c: 0 }, 'the cursor at the first deleted line\'s place');
  m.key('u', {}); eq(m.lines, ['one', 'two', 'three', 'four', 'five'], 'one undo step');
  m.key('d', {}); m.key('x', {}); m.key('Escape', {});
  assert.strictEqual(m.mode, 'nav'); eq(m.lines.length, 5, 'Esc leaves without deleting');
  m.key('d', {}); m.key('x', {}); m.key('q', {});
  assert.strictEqual(m.mode, 'nav'); eq(m.lines.length, 5, 'q leaves without deleting too');
  m.key('d', {}); m.key('Enter', {}); assert.strictEqual(m.mode, 'del', 'Enter with nothing marked stays'); assert.ok(m.msg);
  m.key('w', {}); assert.strictEqual(m.mode, 'del', 'no window from delete mode'); assert.strictEqual(m.win, null);
  m.key('Escape', {});
  const one = mk('only').m; one.key('d', {}); one.key('x', {}); one.key('Enter', {}); eq(one.lines, [''], 'every line deleted: one empty line left');
});

test('duplicate mode: markers, a src-dst pair, the window\'s edits at every marker, q back', async () => {
  const { m } = mk('alpha\nbeta\ngamma\ndelta');
  m.key('m', {}); assert.strictEqual(m.mode, 'dup');
  eq(m.barKeys().map(x => x.key), ['r', 's', 'd', 'w', 'q', 'h', 'j', 'k', 'l', '0', '-'], 'the bar: r s d w q hjkl0-');
  m.key('l', {}); m.key('r', {}); m.key('j', {}); m.key('j', {}); m.key('r', {}); // markers at (0,1) and (2,1)
  m.key('r', {}); eq(m.dup.marks, [{ l: 0, c: 1 }], 'r again on a marker takes it away'); m.key('r', {});
  m.key('l', {}); m.key('s', {}); eq(m.dup.src, 2, 's: the src marker on the line (its start)');
  m.key('s', {}); m.key('k', {}); m.key('s', {}); eq(m.dup.src, 1, 'one src marker: placed again, it moves');
  // the window: i puts its text at every marker and comes back to duplicate mode
  await windowWith(m, 'XY');
  m.key('i', {});
  eq(m.lines, ['aXYlpha', 'beta', 'gXYamma', 'delta']); assert.strictEqual(m.mode, 'dup', 'back in duplicate mode'); assert.strictEqual(m.win, null);
  eq(m.dup.marks, [{ l: 0, c: 3 }, { l: 2, c: 3 }], 'the markers after what was put in');
  m.key('u', {}); eq(m.lines[0], 'aXYlpha', 'u is not a duplicate mode key');
  await windowWith(m, '!'); m.key('a', {});
  eq(m.lines, ['aXYlpha!', 'beta', 'gXYamma!', 'delta'], 'a: at the end of every marker\'s line');
  // no range yet: b deletes K characters after every marker; the window keeps nothing
  await windowWith(m, 'w');
  await answer(m, 'b', '2');
  eq(m.lines, ['aXYha!', 'beta', 'gXYma!', 'delta'], 'b: K characters at every marker'); eq(m.winText(), 'w', 'nothing taken into the window');
  m.key('d', {}); assert.strictEqual(m.mode, 'dup', 'd closes the window, duplicate mode stays');
  // the range: lines 2-3 (src 1, dst 2), a marker at the start of each; r empties the marked lines inside it
  m.key('j', {}); m.key('d', {}); eq([m.dup.src, m.dup.dst], [1, 2]);
  eq(m.rangeMarks(), [{ l: 1, c: 0 }, { l: 2, c: 0 }], 'the range places a marker at the start of its every line');
  await windowWith(m, 'w'); m.key('r', {});
  eq(m.lines, ['aXYha!', '', '', 'delta'], 'r: only the characters inside the range go (line 1 untouched)');
  eq(m.winText(), 'w'); m.key('d', {});
  m.key('q', {}); assert.strictEqual(m.mode, 'nav'); assert.strictEqual(m.dup, null, 'q: navigation mode, the markers gone');
  m.key('u', {}); eq(m.lines, ['aXYha!', 'beta', 'gXYma!', 'delta'], 'each window edit is one undo step');
});

test('duplicate mode: the range clips b, markers follow edits above them, no marker = no window', async () => {
  const { m } = mk('abcdef\nabcdef\nabcdef');
  m.key('m', {}); m.key('j', {}); m.key('s', {}); m.key('d', {}); // range: line 2 only
  m.key('k', {}); m.key('r', {}); m.key('j', {}); m.key('l', {}); m.key('l', {}); m.key('r', {}); // markers (0,0), (1,2)
  await windowWith(m, 'z'); await answer(m, 'b', '3');
  eq(m.lines, ['abcdef', 'f', 'abcdef'], 'the marker outside the range deletes nothing; the range\'s marker and (1,2) overlap and go once'); m.key('d', {});
  await windowWith(m, 'new\n'); m.key('i', {});
  eq(m.lines, ['new', 'abcdef', 'new', 'f', 'abcdef']);
  eq([m.dup.src, m.dup.dst], [3, 3], 'src / dst follow the lines added above'); eq(m.dup.marks, [{ l: 1, c: 0 }, { l: 3, c: 0 }]);
  const o = mk('xy\nxy').m; o.key('m', {}); o.key('l', {});
  o.key('w', {}); eq([o.mode, o.win], ['dup', null], 'no marker: the window does not open'); assert.ok(o.msg);
  o.key('s', {}); o.key('w', {}); eq([o.mode, o.win], ['dup', null], 'src alone is no range either');
  o.key('d', {}); o.key('w', {}); assert.strictEqual(o.mode, 'window', 'a range: it opens');
});

test('duplicate mode: the range\'s markers at its line starts, placed again as the range changes', async () => {
  const { m } = mk('a1\nb2\nc3\nd4\ne5');
  m.key('m', {}); m.key('j', {}); m.key('s', {});
  eq(m.rangeMarks(), [], 'src alone: no range, no markers');
  m.key('j', {}); m.key('j', {}); m.key('d', {});
  eq(m.rangeMarks().map(p => p.l), [1, 2, 3], 'src 1, dst 3: markers on lines 1-3');
  m.key('k', {}); m.key('k', {}); m.key('k', {}); m.key('s', {});
  eq(m.rangeMarks().map(p => p.l), [0, 1, 2, 3], 'src moved up: the markers placed again');
  m.key('j', {}); m.key('d', {});
  eq(m.rangeMarks().map(p => p.l), [0, 1], 'dst moved: lines 0-1 only');
  await windowWith(m, '> '); m.key('i', {});
  eq(m.lines, ['> a1', '> b2', 'c3', 'd4', 'e5'], 'i: at the start of every line in the range (no cursor marker needed)');
  eq(m.rangeMarks().map(p => [p.l, p.c]), [[0, 0], [1, 0]], 'the range\'s markers stay at the line starts');
  await windowWith(m, '-'); m.key('a', {});
  eq(m.lines, ['> a1-', '> b2-', 'c3', 'd4', 'e5'], 'a: at the end of every line in the range');
  await windowWith(m, 'x'); await answer(m, 'b', '2');
  eq(m.lines, ['a1-', 'b2-', 'c3', 'd4', 'e5'], 'b: K characters at every line start in the range');
  m.key('d', {}); m.key('j', {}); m.key('l', {}); m.key('r', {}); // a cursor marker outside the range, on c3
  await windowWith(m, '*'); m.key('i', {});
  eq(m.lines, ['*a1-', '*b2-', 'c*3', 'd4', 'e5'], 'cursor markers and the range\'s markers together');
});

test('the pad draws witmed (client/witmed.js): its script, its menu item, its data kept with the pad\'s', () => {
  const html = read('client/index.src.html'), app = read('client/app.js'), ui = read('client/witmed.js');
  const order = ['../shared/i18n-witmed.js', '../shared/syntax.js', '../shared/witmed.js', 'witmed.js', 'app.js'].map(f => html.indexOf(`<script src="${f}"></script>`));
  assert.ok(order.every(i => i > 0) && order.every((x, i) => !i || order[i - 1] < x), 'the scripts, in order: ' + order);
  assert.ok(/<section id="witmed" hidden/.test(html), 'its screen over the pad');
  assert.ok(/witmed: WITMED_KEY/.test(app) && /it\(\('⌨\\n' \+ _t\('witmed'\)\), openWitmed/.test(app), 'a STORE item and a root menu item');
  assert.ok(/stopPropagation/.test(ui) && /help: \(\) => openDocs\('witmed'\)/.test(app), 'keys stay in the editor; ? opens its guide');
  // the data: only well-formed files and snippets are kept
  const w2 = { SBWitmed: win.SBWitmed };
  vm.runInNewContext(ui, Object.assign({ window: w2 }, I18NENV.ctx()));
  const d = w2.SBWitmedUI.cleanData({ prefs: { w: 20 }, files: { 'a//b.md': { text: 'x', v: 3 }, '/bad': { text: 1 } }, snippets: [{ name: 's', text: 't' }, { name: 2 }], rules: [{ name: 'Mini', extensions: ['mini'] }, 7, { extensions: [] }] });
  eq(d, { prefs: { w: 20 }, files: { '/a/b.md': { text: 'x', v: 3, at: null } }, snippets: [{ name: 's', text: 't' }], rules: [{ name: 'Mini', extensions: ['mini'] }] });
  eq(w2.SBWitmedUI.cleanData(null), { prefs: {}, files: {}, snippets: [], rules: [] });
  // a text segObj opens as the document; Shift+S with the same name saves it back through doc.save; rule files load
  assert.ok(/if \(path === DOC\) return doc\.save\(text\);/.test(ui) && /useRules\(data, keep\);/.test(ui), 'witmed: the segObj document and the rule files');
  assert.ok(/function editObject\(seg\)/.test(app) && /function saveObject\(seg, text\)/.test(app) && /core\.makeEntry\(seg, 'DEL', \[\]\), await newEntry\(seg, g\.x, g\.y, raster, rb\)/.test(app), 'the pad: edit a text segObj, save it as a new card for the same segment');
  assert.ok(/const rulesMenu = \(\) =>/.test(app) && /SX\.parseRuleFile\(await file\.text\(\)\)/.test(app), 'the pad: syntax rule files (settings)');
});

(async () => {
  for (const [name, fn] of tests) { await fn(); n++; console.log('ok', name); }
  console.log(`witmed: ${n} tests passed`);
})().catch(e => { console.error(e); process.exit(1); });
