// wspc-web modern dashboard hub, now panel: node test/modern.test.js
// Renders the modern hub's chrome (wm.js renderModern) into a tiny stand-in DOM and checks it against the display: none
// rules of wspc.css, so a class that a hiding rule also matches (as `.win` once did on the panel's title slot) fails here.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const I18NENV = require('./i18n-env');

const WEB = path.join(__dirname, '..', 'wspc', 'web');

// --- a stand-in DOM: just what the render path touches ----------------------------------------------------------
class ClassList {
  constructor(el) { this.el = el; }
  get list() { return this.el._cls; }
  add(...c) { for (const x of c) if (x && !this.list.includes(x)) this.list.push(x); }
  remove(...c) { this.el._cls = this.list.filter(x => !c.includes(x)); }
  toggle(c, on) { on = on === undefined ? !this.contains(c) : !!on; if (on) this.add(c); else this.remove(c); return on; }
  contains(c) { return this.list.includes(c); }
}
const unesc = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
class El {
  constructor(tag) {
    this.tagName = tag.toUpperCase(); this._cls = []; this.classList = new ClassList(this); this.children = []; this.parentNode = null;
    this.attrs = {}; this.listeners = {}; this._text = ''; this.hidden = false; this.title = ''; this.nodeType = 1;
    this.style = { setProperty() {}, removeProperty() {} }; this.dataset = {}; this.disabled = false;
  }
  get className() { return this._cls.join(' '); }
  set className(v) { this._cls = String(v).split(/\s+/).filter(Boolean); }
  set innerHTML(v) {
    this.children = [];
    v = String(v);
    // nested <span class="x">text</span> pieces become children, so that classes inside can be checked too
    const re = /<(\w+)(?:\s+class="([^"]*)")?[^>]*>([^<]*)<\/\1>/g; let m, any = false;
    while ((m = re.exec(v))) { any = true; const c = new El(m[1]); if (m[2]) c.className = m[2]; c._text = unesc(m[3]); this.append(c); }
    this._text = any ? '' : unesc(v.replace(/<[^>]*>/g, ''));
  }
  get innerHTML() { return this._text; }
  set textContent(v) { this.children = []; this._text = String(v); }
  get textContent() { return this._text + this.children.map(c => c.textContent).join(''); }
  append(...xs) { for (const x of xs) { if (typeof x === 'string') { this._text += x; continue; } if (x.parentNode) x.remove(); x.parentNode = this; this.children.push(x); } }
  prepend(...xs) { this.append(...xs); }
  insertBefore(x, ref) { if (x.parentNode) x.remove(); x.parentNode = this; const i = this.children.indexOf(ref); if (i < 0) this.children.push(x); else this.children.splice(i, 0, x); return x; }
  get firstChild() { return this.children[0] || null; }
  dispatchEvent(ev) {
    ev.target = this; ev.currentTarget = this;
    if (typeof this.onclick === 'function' && ev.type === 'click') this.onclick(ev);
    for (const l of (this.listeners[ev.type] || [])) l.f.call(this, ev);
    return true;
  }
  remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter(c => c !== this); this.parentNode = null; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  addEventListener(t, f, cap) { (this.listeners[t] = this.listeners[t] || []).push({ f, cap: !!(cap && (cap === true || cap.capture)) }); }
  removeEventListener() {}
  contains(o) { for (let x = o; x; x = x.parentNode) if (x === this) return true; return false; }
  all() { return this.children.flatMap(c => [c, ...c.all()]); }
  querySelectorAll(sel) {
    const alts = sel.split(',').map(x => x.trim().replace(/^\./, '').split('.'));
    return this.all().filter(e => alts.some(cls => cls.every(c => e.classList.contains(c))));
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  closest(sel) { for (let x = this; x; x = x.parentNode) if (x.querySelectorAll && sel.replace(/^\./, '').split('.').every(c => x.classList.contains(c))) return x; return null; }
  matches() { return false; }
  getBoundingClientRect() { return this._rect || { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; }
  focus() { if (El.doc) El.doc.activeElement = this; }
}
function makeWindow() {
  const html = new El('html'), body = new El('body'); html.append(body);
  const document = { body, documentElement: html, createElement: t => new El(t), getElementById: () => null, listeners: {}, removeEventListener() {}, activeElement: body };
  document.addEventListener = El.prototype.addEventListener.bind(document);
  const win = { document, innerWidth: 1280, innerHeight: 800, addEventListener() {}, removeEventListener() {}, setTimeout: () => 0, clearTimeout() {},
    setInterval: () => 0, clearInterval() {}, requestAnimationFrame: f => 0, matchMedia: () => ({ matches: false, addEventListener() {} }),
    localStorage: { getItem: () => null, setItem() {} }, console, Date, Math, JSON, Object, Array, String, Map, Set, Promise };
  // style reads: each call is noted (which element, its inline transform, and whether the panels were hidden then)
  win.styleReads = [];
  win.getComputedStyle = el => {
    win.styleReads.push({ el, inline: el.style.transform || '', nowHidden: body.classList.contains('mo-now-hidden'), dockHidden: body.classList.contains('mo-dock-hidden') });
    return { transform: el.style.transform || 'matrix(1, 0, 0, 1, 0, -16)' };
  };
  win.MouseEvent = function (type, o) { Object.assign(this, o); this.type = type; };
  El.doc = document;
  win.window = win; win.self = win;
  return win;
}

// an event through the stand-in DOM: capture from the document down, then the target's onclick and bubbling back up
function dispatch(document, type, target, props) {
  let stopped = false, prevented = false;
  const e = Object.assign({ type, target, detail: 1, pointerType: 'mouse', clientX: 0, clientY: 0,
    stopPropagation() { stopped = true; }, preventDefault() { prevented = true; } }, props);
  const path = []; for (let x = target; x; x = x.parentNode) path.push(x);
  const nodes = [document, ...path.reverse()];
  const run = (n, cap) => { for (const l of (n.listeners[type] || [])) if (l.cap === cap && !stopped) l.f.call(n, e); };
  for (const n of nodes) { if (stopped) break; run(n, true); }
  if (!stopped && type === 'click' && typeof target.onclick === 'function') target.onclick(e);
  for (const n of nodes.slice().reverse()) { if (stopped) break; run(n, false); }
  return { prevented, stopped };
}

// --- the display: none rules of wspc.css (outside @media), as simple descendant selectors -------------------------
function hidingSelectors(css) {
  css = css.replace(/\/\*[\s\S]*?\*\//g, '');
  // drop @media / @supports blocks: those hold the narrow-screen variants
  let out = '', i = 0;
  while (i < css.length) {
    const at = css.indexOf('@', i);
    if (at < 0) { out += css.slice(i); break; }
    out += css.slice(i, at);
    const open = css.indexOf('{', at); if (open < 0) break;
    let depth = 1, j = open + 1;
    for (; j < css.length && depth; j++) { if (css[j] === '{') depth++; else if (css[j] === '}') depth--; }
    i = j;
  }
  const sels = [];
  for (const m of out.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!/display\s*:\s*none/.test(m[2])) continue;
    for (const s of m[1].split(',')) sels.push(s.trim());
  }
  return sels;
}
// does a descendant selector of compound class/tag parts match el (with its ancestors)? Others (pseudo, combinators) are skipped.
function matches(sel, el) {
  if (/[>+~:\[*]/.test(sel)) return false;
  const parts = sel.split(/\s+/).map(p => { const m = p.match(/^([a-z0-9]*)((?:\.[\w-]+)*)$/i); return m ? { tag: m[1].toUpperCase(), cls: m[2].split('.').filter(Boolean) } : null; });
  if (parts.some(p => !p)) return false;
  const fits = (p, e) => (!p.tag || e.tagName === p.tag) && p.cls.every(c => e.classList.contains(c));
  if (!fits(parts[parts.length - 1], el)) return false;
  let k = parts.length - 2;
  for (let a = el.parentNode; a && k >= 0; a = a.parentNode) if (fits(parts[k], a)) k--;
  return k < 0;
}
const hiddenBy = (sels, el) => { for (let x = el; x && x.tagName !== 'HTML'; x = x.parentNode) { const s = sels.find(s => matches(s, x)); if (s) return { el: x, sel: s }; } return null; };

// --- the test ------------------------------------------------------------------------------------------------------
const w = Object.assign(makeWindow(), I18NENV.ctx());
vm.createContext(w);
vm.runInContext(fs.readFileSync(path.join(WEB, 'wm.js'), 'utf8'), w, { filename: 'wm.js' });
const WM = w.WM;
const WM_ORIG = Object.assign({}, WM); // render() stubs some of these; the area tests use the real ones
assert.ok(WM && typeof WM.renderModern === 'function', 'wm.js exposes WM.renderModern');
const sels = hidingSelectors(fs.readFileSync(path.join(WEB, 'wspc.css'), 'utf8'));
assert.ok(sels.includes('.hub-modern .win'), 'wspc.css still hides the windows that are not tiles (.hub-modern .win)');

function render(state) {
  const chrome = new El('div'), desktop = new El('div');
  chrome.id = 'chrome';
  w.document.body.className = 'hub-modern';
  w.document.body.children = []; w.document.body.append(desktop, chrome);
  Object.assign(WM, { hub: 'modern', chrome, desktop, homeEl: null, deskEl: null, moArea: 'dash', focused: null, prefs: {}, hooks: {}, moPanel: null, moHid: { now: false, dock: false },
    tileLayout() {}, tileSplitters() {}, tileFind: x => x === state.cur }, state.wm);
  const clock = () => { const d = new El('div'); d.className = 'clock'; d.textContent = '15:24'; return d; };
  WM.renderModern(chrome, clock, { ws: 'my workspace' });
  return chrome.querySelector('.mo-now');
}

// a selected window: its name sits at the panel's left end, and nothing in the panel is hidden by the stylesheet
{
  const win = { id: 'w1', title: 'Notes <draft>', icon: '✎', min: false, el: new El('div') };
  const now = render({ cur: win, wm: { wins: [win], dashCur: win, moHome: false } });
  assert.ok(now, 'the now panel is drawn');
  const left = now.querySelector('.mo-now-l');
  assert.ok(left, 'the now panel has its left slot');
  assert.ok(left.textContent.includes('Notes <draft>'), `the left slot shows the window's name (got "${left.textContent}")`);
  for (const el of [now, ...now.all()]) {
    const h = hiddenBy(sels, el);
    assert.ok(!h, `"${el.className || el.tagName}" in the now panel is hidden by "${h && h.sel}" (on "${h && h.el.className}")`);
  }
  const btns = now.querySelectorAll('.mo-nbtn').map(b => b.getAttribute('aria-label'));
  assert.deepStrictEqual(btns, ['최소화', '창 닫기'], 'minimise and close sit in the panel');
  assert.ok(now.children[now.children.length - 1].contains(now.querySelectorAll('.mo-nbtn')[1]), 'the buttons sit at the right end');
}
// no window (home): the workspace's name at the left end, a tip in the middle, no buttons
{
  const now = render({ cur: null, wm: { wins: [], dashCur: null, moHome: true } });
  const left = now.querySelector('.mo-now-l');
  assert.ok(left.textContent.includes('my workspace'), 'with no window the left slot shows the workspace');
  assert.ok(now.querySelector('.mo-now-msg').textContent.length > 0, 'the middle shows a line or a tip');
  assert.strictEqual(now.querySelectorAll('.mo-nbtn').length, 0, 'no window, no buttons');
  for (const el of [now, ...now.all()]) assert.ok(!hiddenBy(sels, el), `"${el.className}" is hidden with no window`);
}
// hiding the now panel and the dock: a click anywhere on one (a button too) hides it after the button's own job; a
// keyboard click does not; a press in its original area brings it back (and does nothing else); so does the mouse
// leaving that area and coming back onto the half that stays; the windows keep their size throughout
{
  const doc = w.document, body = doc.body, H = w.innerHeight;
  const win = { id: 'w2', title: 'Sheet', icon: '▦', min: false, el: new El('div') };
  const calls = [];
  let now = render({ cur: win, wm: { wins: [win], dashCur: win, moHome: false, minimize: x => calls.push('min ' + x.id), focus: x => calls.push('focus ' + x.id), close() {} } });
  const area = JSON.stringify(WM.tileArea());
  assert.ok(!body.classList.contains('mo-now-hidden') && !body.classList.contains('mo-dock-hidden'), 'both panels start shown');

  // the minimise button: does its job, then the now panel hides
  const min = now.querySelectorAll('.mo-nbtn')[0];
  dispatch(doc, 'pointerdown', min, { clientX: 1100, clientY: 30 });
  dispatch(doc, 'click', min, { clientX: 1100, clientY: 30 });
  assert.deepStrictEqual(calls, ['min w2'], 'the minimise button still minimises');
  assert.ok(WM.moHid.now && body.classList.contains('mo-now-hidden'), 'a click on the now panel hides it');
  assert.strictEqual(JSON.stringify(WM.tileArea()), area, 'the windows keep their size while the now panel is hidden');

  // the mouse: still in the panel's area (where it clicked), it does not come back; out of the area and back onto the
  // half that stays, it does
  dispatch(doc, 'pointermove', body, { clientX: 600, clientY: 10 });
  assert.ok(WM.moHid.now, 'the mouse that never left the area does not bring it back');
  dispatch(doc, 'pointermove', body, { clientX: 600, clientY: 300 });
  assert.ok(WM.moHid.now, 'leaving the area alone does not bring it back');
  dispatch(doc, 'pointermove', body, { clientX: 600, clientY: 10 });
  assert.ok(!WM.moHid.now && !body.classList.contains('mo-now-hidden'), 'coming back onto the half that stays brings it back');

  // the dock: a keyboard click on a window icon does not hide it, a mouse click does
  let dock = WM.chrome.querySelector('.mo-dock');
  const icon = dock.querySelector('.mo-dwin');
  dispatch(doc, 'click', icon, { detail: 0 });
  assert.ok(!WM.moHid.dock, 'a click from the keyboard leaves the dock shown');
  dispatch(doc, 'pointerdown', icon, { clientX: 640, clientY: H - 40 });
  dispatch(doc, 'click', icon, { clientX: 640, clientY: H - 40 });
  assert.ok(WM.moHid.dock && body.classList.contains('mo-dock-hidden'), 'a click on the dock hides it');
  assert.strictEqual(JSON.stringify(WM.tileArea()), area, 'the windows keep their size while the dock is hidden');

  // a press in the dock's original area brings it back, and the click that follows does nothing else
  calls.length = 0;
  WM.renderModern(WM.chrome, () => new El('div'), {}); // a redraw keeps the state
  assert.ok(body.classList.contains('mo-dock-hidden'), 'a redraw keeps the dock hidden');
  dock = WM.chrome.querySelectorAll('.mo-dock').pop();
  const icon2 = dock.querySelector('.mo-dwin');
  const down = dispatch(doc, 'pointerdown', icon2, { clientX: 640, clientY: H - 50 });
  const click = dispatch(doc, 'click', icon2, { clientX: 640, clientY: H - 50 });
  assert.ok(!WM.moHid.dock && !body.classList.contains('mo-dock-hidden'), 'a press in the original area brings the dock back');
  assert.ok(down.prevented && click.stopped && calls.length === 0, 'that press only brings it back');

  // a press elsewhere does not bring a hidden panel back
  WM.moBarHide('now', true);
  dispatch(doc, 'pointerdown', body, { clientX: 600, clientY: 400 });
  assert.ok(WM.moHid.now, 'a press outside the area leaves the now panel hidden');
  WM.moBarHide('now', false);
}
// a button that draws the panels anew before the click reaches the panel (minimise, close): the new panel's style is
// read while it still stands shown, so that hiding it slides it; and a redraw while a panel slides starts the new
// panel from where the old one was
{
  const doc = w.document, body = doc.body;
  const win = { id: 'w3', title: 'Draw', icon: '✎', min: false, el: new El('div') };
  const clock = () => new El('div');
  let now = render({ cur: win, wm: { wins: [win], dashCur: win, moHome: false, moBarAt: 0,
    // like changed() → renderChrome(): the chrome is emptied and drawn again, synchronously, inside the click
    minimize: x => { x.min = true; WM.moCarryTake(); WM.chrome.children = []; WM.renderModern(WM.chrome, clock, {}); },
    focus() {}, close() {} } });
  const min = now.querySelectorAll('.mo-nbtn')[0];
  w.styleReads.length = 0;
  dispatch(doc, 'click', min, { clientX: 1100, clientY: 30 });
  assert.ok(WM.moHid.now, 'minimise hides the now panel');
  const fresh = WM.chrome.querySelector('.mo-now');
  assert.notStrictEqual(fresh, now, 'minimise drew the panels anew');
  const read = w.styleReads.find(r => r.el === fresh);
  assert.ok(read && !read.nowHidden, "the new now panel's style is read before it is marked hidden (so it slides)");

  // a redraw right after: the new panel starts from where the old one was, then the inline style goes
  w.styleReads.length = 0;
  WM.moCarryTake();
  WM.chrome.children = [];
  WM.renderModern(WM.chrome, clock, {});
  const again = WM.chrome.querySelector('.mo-now');
  const start = w.styleReads.find(r => r.el === again && r.inline);
  assert.ok(start, 'a redraw during the slide sets the new now panel off from the old one\'s place');
  assert.strictEqual(again.style.transform, '', 'then lets the class take it on');
  WM.moBarAt = 0;
  w.styleReads.length = 0;
  WM.moCarryTake(); WM.chrome.children = []; WM.renderModern(WM.chrome, clock, {});
  assert.ok(!w.styleReads.some(r => r.inline), 'a redraw long after the slide does not move the panels');
  WM.moBarHide('now', false);
}
// the dock's window icons: a click on the selected window's icon hides that app's ribbon (its .ribbon bars, through the
// window's no-ribbon class, which wspc.css hides), and the next click shows it again; a click on another window's
// icon (not selected, or minimised) brings that window up and leaves every ribbon as it was; a selected window with no
// ribbon only stays selected
{
  const doc = w.document;
  const mk = (id, title, ribbon) => {
    const el = new El('div'); el.className = 'win tile'; const body = new El('div'); body.className = 'body'; el.append(body);
    if (ribbon) { const bar = new El('div'); bar.className = 'toolbar ribbon'; body.append(bar); }
    const pane = new El('div'); pane.className = 'pad'; body.append(pane);
    return { id, title, icon: '▢', min: false, el, body };
  };
  const a = mk('wa', 'Editor', true), b = mk('wb', 'Explorer', true), c = mk('wc', 'Clipboards', false);
  const calls = [];
  const draw = (cur, extra) => {
    render({ cur, wm: Object.assign({ wins: [a, b, c], dashCur: cur, moHome: false, focus: x => calls.push('focus ' + x.id), close() {}, minimize() {} }, extra) });
    return WM.chrome.querySelectorAll('.mo-dwin');
  };
  const ribbonHidden = win => !!hiddenBy(sels, win.body.querySelector('.ribbon'));
  let icons = draw(a);
  assert.ok(!ribbonHidden(a), 'a ribbon starts shown');
  dispatch(doc, 'click', icons[0], { detail: 0 });
  assert.ok(a.ribbonOff && a.el.classList.contains('no-ribbon'), "a click on the selected window's icon hides its ribbon");
  assert.ok(ribbonHidden(a), 'wspc.css hides the ribbon of that window');
  assert.ok(!a.body.querySelector('.pad').classList.contains('no-ribbon') && !hiddenBy(sels, a.body.querySelector('.pad')), 'the rest of the window stays');
  assert.ok(icons[0].classList.contains('noribbon') && /리본 숨김/.test(icons[0].getAttribute('aria-label')), 'the icon shows that the ribbon is hidden');
  assert.deepStrictEqual(calls, [], 'the selected window is not brought up again');
  icons = draw(a);
  assert.ok(icons[0].classList.contains('noribbon'), 'a redraw keeps the mark');
  dispatch(doc, 'click', icons[0], { detail: 0 });
  assert.ok(!a.ribbonOff && !ribbonHidden(a) && !icons[0].classList.contains('noribbon'), 'the next click shows the ribbon again');

  // another window's icon: it comes up, nothing else changes
  dispatch(doc, 'click', icons[1], { detail: 0 });
  assert.deepStrictEqual(calls, ['focus wb'], "another window's icon brings that window up");
  assert.ok(!b.ribbonOff && !a.ribbonOff, '... and hides no ribbon');
  calls.length = 0;
  a.min = true;
  icons = draw(a);
  dispatch(doc, 'click', icons[0], { detail: 0 });
  assert.deepStrictEqual(calls, ['focus wa'], 'a minimised window comes back up');
  assert.ok(!a.ribbonOff, '... with its ribbon as it was');
  a.min = false; calls.length = 0;

  // no ribbon: the click does nothing more
  icons = draw(c);
  dispatch(doc, 'click', icons[2], { detail: 0 });
  assert.ok(!c.ribbonOff && !c.el.classList.contains('no-ribbon') && calls.length === 0, 'a window with no ribbon is left as it is');

  // the app hears about it (win.onRibbon), and setRibbon takes an explicit state
  const heard = []; b.onRibbon = show => heard.push(show);
  WM.setRibbon(b, false); WM.setRibbon(b, false); WM.setRibbon(b);
  assert.deepStrictEqual(heard, [false, false, true], 'the app is told each time, with the new state');
  WM.moBarHide('dock', false);
}

// every app's main bar is marked as its ribbon
{
  const src = f => fs.readFileSync(path.join(WEB, f), 'utf8');
  const count = (f, re) => (src(f).match(re) || []).length;
  assert.strictEqual(count('apps.js', /'toolbar ribbon'/g), 3, 'pad, web browser and chat room');
  assert.strictEqual(count('editor.js', /'toolbar ribbon'/g), 2, 'text editor and history');
  assert.strictEqual(count('explorer.js', /'toolbar ribbon'/g), 1, 'explorer');
  assert.strictEqual(count('tools.js', /class="toolbar ribbon"/g), 3, 'calculator, word cloud and diagram');
  assert.strictEqual(count('console.js', /class="toolbar ribbon"/g), 1, 'console');
  assert.strictEqual(count('desk.js', /class="toolbar ribbon"/g), 1, 'GNOME 2 appearance');
  const pad = fs.readFileSync(path.join(__dirname, '..', 'client', 'app.js'), 'utf8');
  assert.ok(/wspc: 'ribbon\?'/.test(pad) && /e\.data\.wspc !== 'ribbon'/.test(pad) && /ribbon-off/.test(pad), 'the sboard pad asks for the state and hides its menu panel');
}

// the ribbon as dropdown menus (modern hub): the app's buttons declare their groups (data-rg); rbBuild puts a strip of
// group buttons first in the bar; a group opens as a menu over the page (in the document's body, so no window edge clips
// it) whose items stand in for the app's buttons; mouse, touch and keys open, move and close it; a press outside closes it
{
  const doc = w.document, body = doc.body;
  body.children = []; body.className = 'hub-modern';
  const el = new El('div'); el.className = 'win tile'; const wbody = new El('div'); wbody.className = 'body'; el.append(wbody); body.append(el);
  const bar = new El('div'); bar.className = 'toolbar ribbon'; wbody.append(bar);
  const got = [];
  const mk = (text, rg, extra) => { const b = new El('button'); b.textContent = text; if (rg) b.dataset.rg = rg; Object.assign(b, extra || {}); bar.append(b); return b; };
  const bNew = mk('📄 새로 만들기', '파일', { onclick: e => got.push({ id: 'new', x: e.clientX, y: e.clientY, bottom: e.currentTarget.getBoundingClientRect().bottom }) });
  const bReload = mk('⟳', '파일', { title: 'reload', onclick: () => got.push({ id: 'reload' }) });
  const field = new El('input'); bar.append(field); // no group: stays in the bar
  const bDark = mk('◐', '보기', { onclick: () => got.push({ id: 'dark' }) }); bDark.dataset.rl = '◐ 다크 모드로'; bDark.classList.add('on');
  const bOff = mk('🕘', '보기', { disabled: true, title: 'history' });
  mk('숨은 단추', '파일', { hidden: true });
  const win = { id: 'wr', title: 'Editor', icon: '✎', min: false, el, body: wbody };
  WM.wins = [win];

  const strip = WM.rbBuild(bar);
  assert.strictEqual(bar.children[0], strip, 'the group strip comes first in the bar');
  const groups = strip.children.map(b => b.dataset.g);
  assert.deepStrictEqual(groups, ['파일', '보기'], 'one dropdown per group, in the order of the bar');
  assert.ok(strip.children.every(b => b.classList.contains('rb-g') && b.getAttribute('aria-haspopup') === 'menu'), 'group buttons say they open a menu');
  assert.strictEqual(WM.rbBuild(bar), strip, 'building again with the same groups keeps the strip');
  assert.ok(bar.children.includes(field) && !field.dataset.rg, 'a field with no group stays in the bar');
  const [gFile, gView] = strip.children;
  gFile._rect = { left: 100, top: 50, right: 160, bottom: 80, width: 60, height: 30 };

  // the mouse (or a finger): a click opens the group's menu in the document's body, outside the window
  dispatch(doc, 'click', gFile, { detail: 1 });
  let m = WM.rbCur && WM.rbCur.menu;
  assert.ok(m && m.classList.contains('rb-menu') && m.parentNode === body && !el.contains(m), 'the menu opens over the page, outside the window (no window edge clips it)');
  assert.strictEqual(gFile.getAttribute('aria-expanded'), 'true', 'the group button says it is open');
  const labels = m.children.map(i => i.querySelector('.rb-l').textContent);
  assert.deepStrictEqual(labels, ['📄 새로 만들기', '⟳ reload'], 'the items are the group\'s buttons, a hidden one left out, an icon-only one with its title');
  dispatch(doc, 'click', m.children[0], { detail: 1 });
  assert.ok(!WM.rbCur && !m.parentNode && gFile.getAttribute('aria-expanded') === 'false', 'a pick closes the menu');
  assert.deepStrictEqual(got, [{ id: 'new', x: 108, y: 74, bottom: 80 }], "the pick clicks the app's button, placed at the group button (for the app's own menus)");
  assert.ok(!Object.prototype.hasOwnProperty.call(bNew, 'getBoundingClientRect'), "the app's button gets its own place back");
  got.length = 0;

  // a second click on the open group closes it; a press outside closes it; a press in the menu does not
  dispatch(doc, 'click', gFile, { detail: 1 });
  dispatch(doc, 'click', gFile, { detail: 1 });
  assert.ok(!WM.rbCur, 'a second click on the group closes its menu');
  dispatch(doc, 'click', gFile, { detail: 1 }); m = WM.rbCur.menu;
  dispatch(doc, 'pointerdown', m.children[1]);
  assert.ok(WM.rbCur, 'a press in the menu keeps it open');
  dispatch(doc, 'pointerdown', wbody);
  assert.ok(!WM.rbCur && !m.parentNode, 'a press outside closes the menu');

  // keys: a keyboard click opens with the first item focused; ↓ moves; → goes to the next group; Escape closes and
  // gives the focus back to the group button
  dispatch(doc, 'click', gFile, { detail: 0 }); m = WM.rbCur.menu;
  assert.strictEqual(doc.activeElement, m.children[0], 'a keyboard click focuses the first item');
  dispatch(doc, 'keydown', doc.activeElement, { key: 'ArrowDown' });
  assert.strictEqual(doc.activeElement, m.children[1], '↓ moves to the next item');
  dispatch(doc, 'keydown', doc.activeElement, { key: 'ArrowDown' });
  assert.strictEqual(doc.activeElement, m.children[0], '... and wraps around');
  dispatch(doc, 'keydown', doc.activeElement, { key: 'ArrowRight' });
  m = WM.rbCur.menu;
  assert.strictEqual(WM.rbCur.btn, gView, '→ opens the next group');
  const items = m.children;
  assert.ok(items[0].classList.contains('on') && items[0].getAttribute('aria-checked') === 'true' && items[0].querySelector('.rb-ck').textContent === '✓', 'a button that is on shows a check');
  assert.strictEqual(items[0].querySelector('.rb-l').textContent, '◐ 다크 모드로', 'the app\'s menu label (data-rl) is used');
  assert.ok(items[1].disabled, 'a disabled button is a disabled item');
  assert.strictEqual(doc.activeElement, items[0], '... with its first usable item focused');
  dispatch(doc, 'keydown', doc.activeElement, { key: 'ArrowDown' });
  assert.strictEqual(doc.activeElement, items[0], 'a disabled item is skipped');
  dispatch(doc, 'keydown', doc.activeElement, { key: 'Escape' });
  assert.ok(!WM.rbCur && doc.activeElement === gView, 'Escape closes the menu and gives the focus back to its group');
  dispatch(doc, 'keydown', gView, { key: 'ArrowDown' });
  assert.ok(WM.rbCur && WM.rbCur.btn === gView && doc.activeElement === WM.rbCur.menu.children[0], '↓ on a group opens it');
  dispatch(doc, 'keydown', doc.activeElement, { key: 'Enter' }); // the browser turns Enter into a click on the item
  dispatch(doc, 'click', doc.activeElement, { detail: 0 });
  assert.deepStrictEqual(got, [{ id: 'dark' }], 'Enter picks the focused item');

  // inside the screen: under its button when it fits, above when there is more room there; never past an edge
  gView._rect = { left: 1250, top: 700, right: 1300, bottom: 730, width: 50, height: 30 };
  dispatch(doc, 'click', gView, { detail: 1 });
  WM.rbCur.menu._rect = { left: 0, top: 0, right: 200, bottom: 300, width: 200, height: 300 };
  WM.rbPlace();
  m = WM.rbCur.menu;
  assert.ok(m.classList.contains('up'), 'near the bottom it opens above its button');
  assert.strictEqual(m.style.left, (1280 - 200 - 6) + 'px', 'it stays inside the right edge');
  assert.strictEqual(m.style.top, (700 - 4 - 300) + 'px', 'it ends just above its button');
  // the dock's ribbon toggle closes it with the rest
  WM.setRibbon(win, false);
  assert.ok(!WM.rbCur, "hiding the window's ribbon closes its menu");
  WM.setRibbon(win, true);

  // new groups (an app redraws its bar): a new strip
  mk('⚙', '도구');
  const strip2 = WM.rbBuild(bar);
  assert.ok(strip2 !== strip && !strip.parentNode && strip2.children.length === 3 && bar.children[0] === strip2, 'a changed set of groups gets a new strip');
  WM.rbScan(body);
  assert.strictEqual(bar.children.filter(c => c.classList.contains('rb-strip')).length, 1, 'a scan keeps one strip per bar');
}
// the stylesheet: only the modern hub shows the strip and hides the grouped buttons; the menu lies over everything
{
  const css = fs.readFileSync(path.join(WEB, 'wspc.css'), 'utf8');
  assert.ok(/(^|\n)\.rb-strip \{ display: none; \}/.test(css), 'on the web desktop the strip is not shown');
  assert.ok(/\.hub-modern \.ribbon > \.rb-strip \{ display: inline-flex/.test(css), 'the modern hub shows it');
  assert.ok(/\.hub-dash \.ribbon > \.rb-strip \{ display: inline-flex/.test(css) && /\.hub-dash \.ribbon > \[data-rg\], \.hub-dash \.ribbon > \.sep \{ display: none !important; \}/.test(css), 'and so does the flat dashboard: the grouped buttons go into the menus');
  assert.ok(/\.hub-modern \.ribbon > \[data-rg\][^{]*\{ display: none/.test(css), 'and hides the grouped buttons there');
  assert.ok(/\.rb-menu \{ position: fixed; z-index: 60000/.test(css), 'the menu is fixed over the page');
  const wm = fs.readFileSync(path.join(WEB, 'wm.js'), 'utf8');
  assert.ok(/closest\('\.mo-panel, \.mo-scrim, \.rb-menu'\)/.test(wm), 'a press on a menu over a hidden panel does not bring the panel back');
}
// the apps declare their groups
{
  // group names are display text: read _t('보기') and ${_t('보기')} (shared/i18n.js) as the Korean source they look up
  const src = f => fs.readFileSync(path.join(WEB, f), 'utf8').replace(/\$\{_t\('([^']*)'\)\}/g, '$1').replace(/_t\(('[^']*')\)/g, '$1');
  const has = (f, ...gs) => { for (const g of gs) assert.ok(src(f).includes(g), `${f} declares the ribbon group ${g}`); };
  has('editor.js', "['파일'", "['기록'", "['창'", "['보기'", "['편집'", "dataset.rg = '버전'");
  has('editor.js', "wrap: ['보기'", "btns.wrap.classList.toggle('on'"); // line wrapping: a checkable item of the View menu
  has('explorer.js', "'이동'", "'새로 만들기'", "'항목'", "'창'", "'워크스페이스'");
  has('apps.js', "rg: '패드'", "'이동'", "'페이지'", "dataset.rg = '채널'");
  has('tools.js', 'data-rg="보기"', 'data-rg="설정"', 'data-rg="내보내기"', 'data-rg="텍스트"', 'data-rg="그리기"', 'data-rg="그래프"', 'data-rg="시간"');
  has('console.js', 'data-rg="보기"');
  has('desk.js', 'data-rg="보기"');
}

// the original sboard pad app (W.apps.sboard): its window opts out of the ribbon (noRibbon). The framed pad's ask
// { wspc: 'ribbon?' } goes unanswered and nothing is posted to it, so the pad keeps its menu panel as in a tab of its
// own; the dock's icon has no ribbon to fold; the embeddable pad's window is unchanged
{
  const handlers = [], posted = [];
  const prev = { add: w.addEventListener, loc: w.location, wins: WM.wins, watching: WM.ribbonWatching };
  w.addEventListener = (t, f) => { if (t === 'message') handlers.push(f); };
  w.location = { origin: 'http://sboard.test', pathname: '/wspc', search: '' };
  const mk = (id, noRibbon) => {
    const el = new El('div'); el.className = 'win tile'; const body = new El('div'); body.className = 'body'; el.append(body);
    const f = new El('iframe'); f.className = 'iframe'; // the stand-in DOM matches by class
    f.contentWindow = { postMessage: (m, o) => posted.push([id, JSON.parse(JSON.stringify(m)), o]) }; body.append(f); // a copy: the message comes from the vm's realm
    return { id, title: id, icon: '✍', min: false, el, body, frame: f, noRibbon: noRibbon || undefined };
  };
  const orig = mk('orig', true), emb = mk('emb', false);
  WM.wins = [orig, emb]; WM.ribbonWatching = false; WM.ribbonWatch();
  assert.strictEqual(handlers.length, 1, 'the ribbon watch listens for messages');
  const ask = (win, origin) => handlers[0]({ origin: origin || 'http://sboard.test', source: win.frame.contentWindow, data: { wspc: 'ribbon?' } });

  ask(emb);
  assert.ok(emb.ribbonFrame && WM.hasRibbon(emb), "the embeddable pad's window gets a ribbon from its frame's ask");
  assert.deepStrictEqual(posted, [['emb', { wspc: 'ribbon', show: true }, 'http://sboard.test']], '... and the frame is told the state');
  posted.length = 0;

  ask(orig);
  assert.ok(!orig.ribbonFrame && !WM.hasRibbon(orig), "the original pad's window has no ribbon, even after its frame asks");
  assert.deepStrictEqual(posted, [], '... and its frame hears nothing back');
  WM.setRibbon(orig, false); WM.setRibbon(orig); WM.ribbonPost(orig);
  assert.ok(!orig.ribbonOff && !orig.el.classList.contains('no-ribbon') && posted.length === 0, 'setRibbon and ribbonPost leave it alone');

  // the dock: a click on its (selected) icon folds nothing
  const calls = [];
  render({ cur: orig, wm: { wins: [orig], dashCur: orig, moHome: false, focus: x => calls.push('focus ' + x.id), close() {}, minimize() {} } });
  const icon = WM.chrome.querySelectorAll('.mo-dwin')[0];
  dispatch(w.document, 'click', icon, { detail: 0 });
  assert.ok(!orig.ribbonOff && !icon.classList.contains('noribbon') && calls.length === 0 && posted.length === 0, 'the dock icon of the original pad folds nothing');

  // the embeddable pad still folds its menu panel from the dock
  WM.setRibbon(emb, false);
  assert.deepStrictEqual(posted, [['emb', { wspc: 'ribbon', show: false }, 'http://sboard.test']], 'the embeddable pad still hears the ribbon state');

  // WM.open keeps the option on the window
  const wmSrc = fs.readFileSync(path.join(WEB, 'wm.js'), 'utf8');
  assert.ok(/if \(o\.noRibbon\) win\.noRibbon = true/.test(wmSrc), 'WM.open({ noRibbon: true }) marks the window');

  // the app itself: run apps.js with WM.open caught; one frame of this instance's pad, no bar, no ribbon, not embeddable
  const opened = [];
  const prevOpen = WM.open;
  WM.open = o => { const body = new El('div'); body.className = 'body'; const win = { body, noRibbon: !!o.noRibbon }; opened.push(o); return win; };
  w.WSPC = { apps: {}, INST: 'mango4821' };
  vm.runInContext(fs.readFileSync(path.join(WEB, 'apps.js'), 'utf8'), w, { filename: 'apps.js' });
  assert.strictEqual(typeof w.WSPC.apps.sboard, 'function', 'apps.js defines W.apps.sboard');
  const a1 = w.WSPC.apps.sboard();
  assert.strictEqual(opened.length, 1, 'it opens one window');
  assert.ok(opened[0].noRibbon === true && opened[0].icon === '✍', 'a window with no ribbon and its own icon');
  assert.strictEqual(opened[0].title, 'sboard 패드 (원본)', 'its title is the translated name');
  assert.strictEqual(a1.body.children.length, 1, 'the window holds the pad and nothing else');
  const fr = a1.body.children[0];
  assert.strictEqual(fr.tagName, 'IFRAME');
  assert.strictEqual(fr.src, '/mango4821/', "the frame is this instance's pad page, as it runs on its own");
  assert.strictEqual(fr.getAttribute('sandbox'), null, 'not sandboxed: same origin, like the pad tab');
  assert.ok(!a1.body.querySelector('.ribbon'), 'no ribbon bar of wspc');
  const a2 = w.WSPC.apps.sboard({ canvas: 'my board' });
  assert.strictEqual(a2.body.children[0].src, '/mango4821/?canvas=my%20board', 'a canvas can be named');
  const embedHost = new El('div');
  w.WSPC.apps.sboard({ embed: embedHost });
  assert.ok(embedHost.children.length === 0 && opened.length === 3, 'it never draws into a pane: always its own window');
  w.WSPC.INST = null;
  assert.strictEqual(w.WSPC.apps.sboard().body.children[0].src, '/', "the root instance's pad");
  WM.open = prevOpen;

  // the launcher list and the names
  const appSrc = fs.readFileSync(path.join(WEB, 'app.js'), 'utf8');
  assert.ok(/launch\('✍', _t\('sboard pad \(original\)'\), 'original pad', \(\) => W\.apps\.sboard\(\)\)/.test(appSrc), 'the dash / app list launches it');
  assert.ok(/launch\('🖊', _t\('sboard pad'\), 'pad', \(\) => W\.apps\.pad\(\)\)/.test(appSrc), 'the embeddable pad stays in the list');
  for (const k of ['sboard pad (original)', 'original pad']) {
    const row = w.I18N.row(k);
    assert.ok(row && row.src === 'en', `"${k}" is in the English-keyed wspc catalog`);
    for (const l of ['ko', 'ja', 'es', 'fr', 'de', 'pt']) assert.ok(row[l], `"${k}" has ${l}`);
  }

  w.addEventListener = prev.add; w.location = prev.loc; WM.wins = prev.wins; WM.ribbonWatching = prev.watching; delete w.WSPC;
}


// the floating window manager (prefs.modern.wm): the now panel's right end holds the snap buttons in place of minimise
// and close; snapping puts the window on a half or a quarter of the area between the panels
{
  const doc = w.document, body = doc.body;
  const mkWin = (id, title) => { const el = new El('div'); el.className = 'win'; el.style.left = '40px'; el.style.top = '90px'; el.style.width = '500px'; el.style.height = '300px'; return { id, title, icon: '▢', min: false, max: false, el, body: new El('div') }; };
  const win = mkWin('wf', 'Float me');
  const snaps = [];
  let now = render({ cur: null, wm: { wins: [win], dashCur: null, moHome: true, prefs: { modern: { wm: 'float' } }, focused: win, snap: (x, k) => snaps.push(x.id + ' ' + k), focus() {}, close() {}, minimize() {} } });
  assert.ok(body.classList.contains('mo-float'), 'the body is marked for the floating mode');
  assert.ok(now.querySelector('.mo-now-l').textContent.includes('Float me'), 'the focused window is named at the left end');
  const sb = now.querySelectorAll('.mo-nbtn');
  assert.deepStrictEqual(sb.map(b => b.dataset.snap), ['l', 'r', 't', 'b', 'tl', 'tr', 'bl', 'br'], 'eight snap buttons: halves, then quarters');
  assert.deepStrictEqual(sb.map(b => b.getAttribute('aria-label')), ['왼쪽 절반', '오른쪽 절반', '위쪽 절반', '아래쪽 절반', '왼쪽 위 1/4', '오른쪽 위 1/4', '왼쪽 아래 1/4', '오른쪽 아래 1/4']);
  assert.ok(!sb.some(b => /최소화|창 닫기/.test(b.getAttribute('aria-label'))), 'no minimise or close in the panel (the title bar has them)');
  assert.ok(now.children[now.children.length - 1].contains(sb[7]), 'the snap buttons sit at the right end');
  for (const el of [now, ...now.all()]) { const h = hiddenBy(sels, el); assert.ok(!h, `"${el.className}" in the floating now panel is hidden by "${h && h.sel}"`); }
  dispatch(doc, 'click', sb[5], { detail: 0 });
  assert.deepStrictEqual(snaps, ['wf tr'], 'a snap button snaps the focused window');
  assert.strictEqual(WM.chrome.querySelectorAll('.mo-split').length, 0, 'no tile splitters in the floating mode');
  // a narrow screen: one button that opens the list
  w.innerWidth = 600;
  now = render({ cur: null, wm: { wins: [win], dashCur: null, moHome: true, prefs: { modern: { wm: 'float' } }, focused: win, focus() {}, close() {}, minimize() {} } });
  const one = now.querySelectorAll('.mo-nbtn');
  assert.deepStrictEqual(one.map(b => b.getAttribute('aria-label')), ['창 스냅'], 'one snap button on a phone');
  w.innerWidth = 1280;
  // no focused window: nothing to snap
  now = render({ cur: null, wm: { wins: [win], dashCur: null, moHome: true, prefs: { modern: { wm: 'float' } }, focused: null } });
  assert.strictEqual(now.querySelectorAll('.mo-nbtn').length, 0);

  // the geometry: halves and quarters fill the area between the now panel and the dock, with gaps, and do not overlap
  const real = k => WM_ORIG[k].bind(WM);
  Object.assign(WM, { area: real('area'), moBands: real('moBands'), snapRect: real('snapRect') });
  const A = WM.area(), R = k => WM.snapRect(k);
  const inside = r => r.x >= A.x && r.y >= A.y && r.x + r.w <= A.x + A.w && r.y + r.h <= A.y + A.h;
  for (const k of ['l', 'r', 't', 'b', 'tl', 'tr', 'bl', 'br']) assert.ok(inside(R(k)) && R(k).w > 0 && R(k).h > 0, k + ' lies inside the area');
  const ov = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  assert.ok(!ov(R('l'), R('r')) && !ov(R('t'), R('b')), 'the halves do not overlap');
  for (const [a, b] of [['tl', 'tr'], ['tl', 'bl'], ['tr', 'br'], ['bl', 'br'], ['tl', 'br']]) assert.ok(!ov(R(a), R(b)), `${a} and ${b} do not overlap`);
  assert.strictEqual(R('l').h, R('r').h); assert.strictEqual(R('l').w, R('tl').w); assert.strictEqual(R('t').w, R('b').w);
  assert.strictEqual(R('tl').x, R('l').x); assert.strictEqual(R('br').x, R('r').x); assert.strictEqual(R('br').y, R('b').y);
  assert.strictEqual(WM.snapRect('middle'), null);

  // snap: the window takes the rectangle (a maximised one is restored first) and comes to the front
  const calls = [];
  Object.assign(WM, { snap: real('snap'), focus: x => calls.push('focus ' + x.id), changed: () => calls.push('changed') });
  win.max = true; win.el.classList.add('max'); win.min = true;
  WM.snap(win, 'tr');
  const r = R('tr');
  assert.deepStrictEqual([win.el.style.left, win.el.style.top, win.el.style.width, win.el.style.height], [r.x + 'px', r.y + 'px', r.w + 'px', r.h + 'px']);
  assert.ok(!win.max && !win.el.classList.contains('max') && !win.min, 'no longer maximised or minimised');
  assert.strictEqual(win.snapped, 'tr');
  assert.deepStrictEqual(calls, ['focus wf', 'changed']);
  now = render({ cur: null, wm: { wins: [win], dashCur: null, moHome: true, prefs: { modern: { wm: 'float' } }, focused: win, area: real('area'), moBands: real('moBands') } });
  assert.ok(now.querySelector('.snap-tr').classList.contains('on'), "the window's snap button shows it");
}
// moving between the two areas (the dash panel) and switching the window manager (the settings panel): floating windows
// stay inside the area, nothing is laid out as tiles, and the area's page lies under them; tiling brings the page to the
// front and tiles the window in front
{
  const doc = w.document;
  const picked = [];
  render({ cur: null, wm: { wins: [], dashCur: null, moHome: true, moArea: 'desk', moPanel: 'left', setArea: a => picked.push(a), moClose() {} } });
  WM.hooks.deskName = () => 'home desk';
  WM.chrome.children = []; WM.renderModern(WM.chrome, () => new El('div'), { ws: 'my workspace' });
  const rows = WM.chrome.querySelectorAll('.mo-item').filter(x => x.dataset.area);
  assert.deepStrictEqual(rows.map(x => x.dataset.area), ['dash', 'desk'], 'dash lists the two areas');
  assert.deepStrictEqual(rows.map(x => x.querySelector('.l').textContent), ['대시보드', '바탕 화면']);
  assert.ok(rows[0].querySelector('.m').textContent === 'my workspace' && rows[1].querySelector('.m').textContent === 'home desk', 'the workspace and the desktop in view as their notes');
  assert.deepStrictEqual(rows.map(x => x.classList.contains('on')), [false, true], 'the area in view is marked');
  dispatch(doc, 'click', rows[0], { detail: 0 });
  assert.deepStrictEqual(picked, ['dash'], 'a row moves to its area');
  assert.strictEqual(JSON.stringify(WM_ORIG.MO_AREAS), '["dash","desk"]', 'two areas: the dashboard and the desktop');

  const real = k => WM_ORIG[k].bind(WM);
  const win = { id: 'wa', title: 'A', icon: '▢', desk: 1, min: false, max: false, el: new El('div'), body: new El('div') };
  Object.assign(win.el.style, { left: '3000px', top: '-50px', width: '5000px', height: '300px' });
  win.el.className = 'win tile sel';
  const home = new El('div'), deskEl = new El('div'), shown = [], kept = [];
  home.hidden = false; deskEl.hidden = true;
  Object.assign(WM, { hub: 'modern', wins: [win], desk: 1, tiles: { win }, moHome: false, moArea: 'dash', focused: win, dashCur: win, homeEl: home, deskEl, prefs: {}, hooks: { dashHome: () => shown.push('dash'), deskShow: () => shown.push('desk') },
    area: real('area'), moBands: real('moBands'), setArea: real('setArea'), moClampWins: real('moClampWins'), tileLayout: real('tileLayout'), tilePrune() {}, moHomes: real('moHomes'),
    dashWm: real('dashWm'), moFloat: real('moFloat'), fdFloat: real('fdFloat'), dashFloat: real('dashFloat'), setDashWm: real('setDashWm'), visible: real('visible'),
    setPrefs(k, patch) { WM.prefs[k] = Object.assign({}, WM.prefs[k], patch); kept.push(k + ' ' + JSON.stringify(patch)); WM.changed(); },
    dashShow: real('dashShow'), changed() { WM.tileLayout(); }, tileShow(x) { WM.moHome = !x; WM.dashCur = x || null; WM.tileLayout(); }, focus: x => { WM.focused = x; if (!WM.dashFloat()) WM.dashShow(x); } });
  assert.ok(!WM.moFloat() && WM.dashWm() === 'tile', 'tiling is the default');
  WM.setDashWm('float');
  assert.ok(WM.moFloat() && WM.prefs.modern.wm === 'float', 'the floating window manager is on');
  assert.deepStrictEqual(kept, ['modern {"wm":"float"}'], 'and kept with the modern settings');
  const A = WM.area(), st = win.el.style;
  assert.ok(parseFloat(st.width) <= A.w && parseFloat(st.left) >= A.x && parseFloat(st.left) + parseFloat(st.width) <= A.x + A.w && parseFloat(st.top) >= A.y, 'a window off the area is brought inside it');
  assert.ok(!win.el.classList.contains('tile') && !win.el.classList.contains('sel'), 'no tiles while floating');
  assert.ok(!home.hidden && deskEl.hidden, 'the dashboard lies under the floating windows');
  assert.strictEqual(WM.focused, win, 'the selected window stays in front');
  WM.dashShow(win);
  assert.strictEqual(WM.dashCur, null, 'nothing is laid out as the dashboard window');
  WM.setArea('desk');
  assert.ok(WM.moFloat() && home.hidden && !deskEl.hidden, 'the desktop area: the grid desktop under the floating windows');
  assert.ok(!win.el.classList.contains('tile'), 'which stay floating');
  WM.setDashWm('tile');
  assert.ok(!WM.moFloat() && WM.prefs.modern.wm === 'tile', 'back to tiling');
  assert.ok(WM.dashCur === win && win.el.classList.contains('tile') && home.hidden && deskEl.hidden, 'the window in front is tiled over the area');
  WM.setArea('dash');
  assert.ok(WM.moArea === 'dash' && !home.hidden && deskEl.hidden, 'the dashboard shows its page');
  WM.setArea('nowhere');
  assert.ok(WM.moArea === 'dash' && !home.hidden && deskEl.hidden, 'an unknown area is the dashboard');
  WM.setArea('float');
  assert.ok(WM.moArea === 'dash' && !WM.moFloat(), 'floating is no area any more');
  WM.prefs.modern = { wm: 'float' }; WM.hub = 'dashboard';
  assert.ok(!WM.moFloat() && !WM.fdFloat(), "the modern hub's window manager belongs to it");
  WM.hub = 'modern'; WM.moArea = 'dash'; WM.prefs = {};
  for (const k of ['area', 'moBands', 'setArea', 'tileLayout', 'dashShow', 'moHomes', 'snap', 'focus', 'changed', 'snapRect', 'setPrefs', 'tileShow', 'moClampWins', 'visible', 'dashWm', 'moFloat', 'fdFloat', 'dashFloat', 'setDashWm', 'tilePrune']) WM[k] = WM_ORIG[k];
}
// the modern tiling: at most two windows on screen; a new window halves the selected window's tile along its longer side
// (side by side when it is wider than tall, else one above the other), and with two on screen the one not selected
// makes way
{
  const keep = Object.assign({}, WM);
  for (const k in WM_ORIG) if (typeof WM_ORIG[k] === 'function') WM[k] = WM_ORIG[k];
  Object.assign(WM, { hub: 'modern', prefs: {}, tiles: null, dashCur: null, focused: null, moHome: true, moArea: 'dash', homeEl: null, deskEl: null, desk: 1, wins: [], changed() {} });
  const mk = id => { const x = { id, title: id, icon: '▢', desk: 1, min: false, el: new El('div'), body: new El('div') }; WM.wins.push(x); return x; };
  const [a, b, c] = ['a', 'b', 'c'].map(mk);
  const leaves = () => WM.tileLeaves().map(l => l.win.id).join(',');
  assert.strictEqual(WM.TILE_MAX, 2, 'two windows at most');
  WM.tileShow(a);
  WM.tileShow(b);
  assert.strictEqual(leaves(), 'a,b', 'the second window shares the area');
  assert.strictEqual(WM.tiles.dir, 'row', 'a wide tile is split side by side');
  assert.strictEqual(WM.dashCur, b, 'the new window is selected');
  WM.tileShow(c);
  assert.strictEqual(leaves(), 'b,c', 'a third window: the one not selected makes way and the selected one is split');
  assert.ok(WM.wins.includes(a) && WM.dashCur === c, 'the window that made way stays open');
  const iw = w.innerWidth, ih = w.innerHeight;
  w.innerWidth = 700; w.innerHeight = 1200;
  WM.tiles = { win: a }; WM.dashCur = a; WM.tileShow(b);
  assert.strictEqual(WM.tiles.dir, 'col', 'a tall tile is split one above the other');
  w.innerWidth = iw; w.innerHeight = ih;
  WM.tileRemove(b);
  assert.ok(WM.tiles.win === a && WM.dashCur === a, 'closing one gives its place to the other');
  for (const k in WM) if (!(k in keep)) delete WM[k];
  Object.assign(WM, keep);
}
// the flat dashboard: themes (flat, or one of twenty-one skeuomorphic ones), the settings app's button, and tiling of at most
// two windows (prefs.dashboard: look, split, ratio, backdrop)
{
  const doc = w.document, body = doc.body, saved = [], drawn = [], opened = [];
  const desktop = new El('div'), chrome = new El('div');
  body.className = 'hub-dash'; body.children = []; body.append(desktop, chrome);
  const keep = Object.assign({}, WM); // earlier blocks stub some methods: this one uses the real ones
  for (const k in WM_ORIG) if (typeof WM_ORIG[k] === 'function') WM[k] = WM_ORIG[k];
  Object.assign(WM, { hub: 'dashboard', theme: 'kde3', wins: [], launchers: [], dashCur: null, dashPair: [], focused: null, tiles: null, homeEl: new El('div'), desktop, chrome,
    hooks: { dashSettings: () => opened.push('settings') }, prefs: {},
    renderChrome() { drawn.push('chrome'); }, fitMax() {}, onPrefs: p => saved.push(JSON.parse(JSON.stringify(p))) });
  const draw = () => { chrome.children = []; WM.renderDash(chrome, () => new El('div'), { ws: 'my workspace' }); };
  const same = (x, y, m) => assert.deepStrictEqual(JSON.parse(JSON.stringify(x)), y, m);
  const looks = Object.keys(WM.DASH_LOOKS);
  assert.deepStrictEqual(looks, ['metal', 'notepad', 'glass', 'frost', 'wood', 'tatami', 'paper', 'grass', 'fantasy', 'treehouse', 'candy', 'fresh', 'cozy', 'nebula', 'garden', 'palace', 'palacein', 'suit', 'meal', 'cafe', 'dining'], 'twenty-one skeuomorphic themes, in the spec\'s order');
  assert.strictEqual(JSON.stringify(WM.DASH_LIGHT), '["fantasy"]', 'the fantasy forest has dynamic lighting');
  // the categories the settings show the looks in: every look (flat too) in exactly one, in this order
  const GR = JSON.parse(JSON.stringify(WM.DASH_GROUPS));
  assert.deepStrictEqual(GR.map(g => [g.key, g.looks]), [['noble', ['dining', 'tatami', 'suit']], ['progressive', ['nebula', 'fantasy']], ['advanced', ['palace', 'palacein', 'garden']],
    ['humane', ['treehouse', 'meal', 'cafe']], ['pastel', ['candy', 'cozy']], ['office', ['flat', 'paper', 'fresh']], ['glass', ['glass', 'frost']], ['legacy', ['metal', 'notepad', 'wood', 'grass']]], 'eight categories');
  assert.deepStrictEqual(GR.flatMap(g => g.looks).sort(), ['flat'].concat(looks).sort(), 'every look in exactly one');
  assert.ok(GR.every(g => g.tag), 'each with its line');
  assert.ok(WM.dashGroupOf('suit') === 'noble' && WM.dashGroupOf('flat') === 'office' && WM.dashGroupOf('nope') === 'noble', 'a look\'s category');
  const deskJs = fs.readFileSync(path.join(WEB, 'desk.js'), 'utf8');
  assert.ok((deskJs.match(/lookPicker\(p, '(ds|fd)'/g) || []).length === 2 && !/Object\.entries\(WM\.DASH_LOOKS\)/.test(deskJs), 'the settings app and the settings panel both pick themes within categories');
  WM.applyPrefs();
  assert.ok(WM.dashPref().look === 'flat' && !body.classList.contains('dash-skeuo'), 'the flat look is the default');
  draw();
  // the panels: the now panel, the dock, and the dash and settings panels that the dock's ☰ and ⚙ slide in
  const now = chrome.querySelector('.fd-now'), dock = chrome.querySelector('.fd-dock');
  assert.ok(now && now.querySelector('.dash-title') && now.querySelector('.fd-tip') && now.querySelector('.fd-now-r'), 'the now panel: the name, a tip, the clock');
  assert.ok(WM.FD_TIPS.includes(now.querySelector('.fd-tip').textContent), 'the tip is one of the flat dashboard\'s');
  const dbtn = dock.querySelectorAll('.fd-dbtn');
  assert.deepStrictEqual(dbtn.map(b => b.querySelector('.i').textContent), ['☰', '⌂', '▦', '⚙'], 'the dock: dash, home, the widget desktop, settings');
  assert.ok(dbtn.every(b => b.getAttribute('aria-label') && !hiddenBy(sels, b)), 'with their names, never hidden');
  // ▦: the widget desktop (griddesk.js, hooks.fdDeskShow; desktop/flat/) in place of the home page, ⌂ back
  const deskShown = []; WM.hooks.fdDeskShow = el => deskShown.push(el);
  assert.ok(WM.fdDeskEl && WM.fdDeskEl.hidden && !WM.homeEl.hidden, 'the home page first, the desktop hidden');
  dispatch(doc, 'click', dbtn[2], {});
  assert.ok(WM.fdDesk && !WM.fdDeskEl.hidden && WM.homeEl.hidden && deskShown.length === 1 && deskShown[0] === WM.fdDeskEl, '▦ shows the widget desktop instead of the home page');
  draw();
  assert.ok(chrome.querySelector('.fd-dock').querySelectorAll('.fd-dbtn')[2].classList.contains('on') && !chrome.querySelector('.fd-dock').querySelectorAll('.fd-dbtn')[1].classList.contains('on'), 'and is the pressed one');
  dispatch(doc, 'click', chrome.querySelector('.fd-dock').querySelectorAll('.fd-dbtn')[1], {});
  assert.ok(!WM.fdDesk && WM.fdDeskEl.hidden && !WM.homeEl.hidden, '⌂ goes back to the home page');
  draw();
  assert.ok(!chrome.querySelector('.dash-look') && !chrome.querySelector('.fd-panel'), 'no panel is open to begin with');
  dispatch(doc, 'click', dbtn[0], {});
  assert.strictEqual(WM.fdPanel, 'left', '☰ opens the dash panel');
  draw();
  const left = chrome.querySelector('.fd-panel.left');
  assert.ok(left && left.classList.contains('dash-side') && chrome.querySelector('.fd-scrim'), 'it slides in over a scrim');
  assert.ok(left.querySelectorAll('.fd-seg').length === 1 && left.querySelector('.fd-seg').children.length === 3, 'the hubs are there');
  const si = left.querySelectorAll('.dash-item').find(x => /대시보드 설정/.test(x.textContent));
  assert.ok(si, 'the dash panel opens the settings app too');
  dispatch(doc, 'click', si, {});
  assert.deepStrictEqual(opened, ['settings'], 'which opens');
  assert.ok(WM.fdShut, 'and the panel slides out');
  Object.assign(WM, { fdPanel: null, fdShut: false });
  let got = null; WM.hooks.dashPanel = el => { got = el; el.append(new El('div')); };
  WM.fdToggle('right'); draw();
  assert.ok(chrome.querySelector('.fd-panel.right.fd-set') && got, '⚙ opens the settings panel (desk.js hooks.dashPanel fills it)');
  WM.fdToggle('right');
  assert.ok(WM.fdShut, 'pressed again, it closes');
  Object.assign(WM, { fdPanel: null, fdShut: false });
  WM.setHub('dashboard'); WM.fdPanel = 'left'; WM.setHub('modern');
  assert.strictEqual(WM.fdPanel, null, 'another hub closes it');
  WM.hub = 'dashboard'; body.className = 'hub-dash';
  same(WM.area(), { x: 0, y: WM.FD_NOW_H, w: 1280, h: 800 - WM.FD_NOW_H - WM.FD_DOCK_H }, 'the windows go between the now panel and the dock');
  for (const k of looks) {
    WM.setDashLook(k);
    assert.ok(body.classList.contains('dash-skeuo') && body.classList.contains('dash-look-' + k), k + ' is on');
    assert.ok(looks.filter(o => o !== k).every(o => !body.classList.contains('dash-look-' + o)), 'one theme at a time');
  }
  assert.strictEqual(saved[saved.length - 1].dashboard.look, 'dining', 'the theme is saved with the other settings');
  // the suit theme's two fabrics (prefs.dashboard.suit): light (the default) or dark
  WM.setDashLook('suit');
  assert.strictEqual(WM.dashPref().suit, 'light', 'a light cloth behind by default');
  assert.ok(!body.classList.contains('dash-suit-dark'));
  WM.setPrefs('dashboard', { suit: 'dark' });
  assert.ok(body.classList.contains('dash-suit-dark'), 'the dark fabric');
  WM.setPrefs('dashboard', { suit: 'tweed' });
  assert.ok(WM.dashPref().suit === 'light' && !body.classList.contains('dash-suit-dark'), 'an unknown fabric is light');
  WM.setPrefs('dashboard', { suit: 'dark' }); WM.setDashLook('palace');
  assert.ok(!body.classList.contains('dash-suit-dark'), 'the fabric belongs to the suit theme only');
  WM.setDashLook('fantasy');
  assert.ok(body.classList.contains('dash-fx-light'), 'the fantasy forest turns its wandering light on');
  WM.setDashLook('grass');
  assert.ok(!body.classList.contains('dash-fx-light'), 'and other themes off');
  WM.hub = 'modern'; WM.applyPrefs();
  assert.ok(!body.classList.contains('dash-skeuo') && !body.classList.contains('dash-look-grass'), 'the themes belong to the flat dashboard only');
  WM.hub = 'dashboard'; WM.applyPrefs();
  assert.ok(body.classList.contains('dash-look-grass'), 'and come back with it');
  WM.setDashLook('flat');
  assert.ok(!body.classList.contains('dash-skeuo') && looks.every(o => !body.classList.contains('dash-look-' + o)), 'back to flat');
  // the glass theme is Aero-like, in two kinds (prefs.dashboard.aero): clear (Windows 7-like, the default) or opaque (Vista-like)
  same(WM.DASH_AERO, ['clear', 'opaque']);
  assert.strictEqual(WM.dashPref().aero, 'clear', 'clear glass by default');
  WM.setDashLook('glass');
  assert.ok(body.classList.contains('dash-look-glass') && !body.classList.contains('dash-aero-opaque'), 'the clear glass has no class of its own');
  assert.ok(!body.classList.contains('aero-refract'), 'no SVG refraction where the browser cannot take it');
  WM.setPrefs('dashboard', { aero: 'opaque' });
  assert.ok(body.classList.contains('dash-aero-opaque') && saved[saved.length - 1].dashboard.aero === 'opaque', 'the opaque glass: chosen and saved');
  WM.setDashLook('frost');
  assert.ok(!body.classList.contains('dash-aero-opaque'), 'the kind is the glass theme\'s alone');
  WM.setDashLook('glass');
  assert.ok(body.classList.contains('dash-aero-opaque'), 'and comes back with it');
  WM.hub = 'modern'; WM.applyPrefs();
  assert.ok(!body.classList.contains('dash-aero-opaque'), 'never on the modern hub');
  WM.hub = 'dashboard';
  WM.prefs.dashboard.aero = 'vista';
  assert.strictEqual(WM.dashPref().aero, 'clear', 'an unknown kind is clear');
  const fx = [], gid = doc.getElementById;
  doc.getElementById = id => fx.find(x => x.id === id) || null;
  const bodyAppend = body.append; body.append = function (...xs) { for (const x of xs) if (x.id === 'fd-aero-fx') fx.push(x); return bodyAppend.apply(this, xs); };
  WM.fdAeroOk = true; WM.applyPrefs(); WM.applyPrefs();
  assert.ok(body.classList.contains('aero-refract') && fx.length === 1 && /<filter id="fd-aero-refract"[^]*feDisplacementMap/.test(fs.readFileSync(path.join(WEB, 'wm.js'), 'utf8')), 'where it can (Chromium), the refraction filter is put in the page once');
  WM.setDashLook('metal');
  assert.ok(!body.classList.contains('aero-refract'), 'and used by the glass theme only');
  doc.getElementById = gid; body.append = bodyAppend; delete WM.fdAeroOk;
  WM.setDashLook('flat');
  WM.setDashLook('neon');
  assert.strictEqual(WM.dashPref().look, 'flat', 'an unknown look is flat');
  WM.prefs.dashboard = { look: 'skeuo' };
  assert.strictEqual(WM.dashPref().look, 'metal', 'the old single skeuomorphic look opens as metal');
  WM.prefs.dashboard = { ratio: 3, split: 'diagonal' };
  assert.ok(WM.dashPref().ratio === 0.85 && WM.dashPref().split === 'auto', 'the ratio and the split are checked');
  WM.prefs.dashboard = {};
  // ICT-UI (Interactive Clickable UI, prefs.dashboard.ictui): the flat dashboard's text mode; the look rests while it is on
  same(WM.dashPref().ictui, { on: false, theme: 'sboard', mode: 'dark' }, 'off by default, sboard in dark');
  const ictCalls = []; WM.hooks.ictApply = on => ictCalls.push(on);
  WM.setDashLook('metal');
  assert.ok(!body.classList.contains('ict-ui') && body.classList.contains('dash-look-metal') && WM.dashLook() === 'metal', 'off: the look shows');
  WM.setDashIct({ on: true });
  assert.ok(WM.fdIct() && body.classList.contains('ict-ui'), 'on: body.ict-ui');
  assert.ok(!body.classList.contains('dash-skeuo') && !body.classList.contains('dash-look-metal') && WM.dashLook() === 'flat' && !WM.dashSkeuo(), 'the skeuomorphic look rests');
  assert.ok(WM.dashPref().look === 'metal' && saved[saved.length - 1].dashboard.look === 'metal' && saved[saved.length - 1].dashboard.ictui.on === true, 'but is kept, and ICT-UI is saved');
  assert.strictEqual(ictCalls[ictCalls.length - 1], true, 'ictui.js is told to put its palette on');
  WM.setDashLook('fantasy');
  assert.ok(!body.classList.contains('dash-fx-light') && !body.classList.contains('dash-look-fantasy'), 'a look picked meanwhile waits too');
  WM.setDashIct({ theme: 'neon', mode: 'light' });
  same(WM.dashPref().ictui, { on: true, theme: 'neon', mode: 'light' }, 'the theme and mode are kept with the switch');
  WM.prefs.dashboard.ictui = { on: 'yes', theme: 7, mode: 'sepia' };
  same(WM.dashPref().ictui, { on: false, theme: 'sboard', mode: 'dark' }, 'bad values fall back');
  WM.setDashIct({ on: true });
  WM.hub = 'modern'; WM.applyPrefs();
  assert.ok(!WM.fdIct() && !body.classList.contains('ict-ui') && ictCalls[ictCalls.length - 1] === false, 'the modern hub does not support ICT-UI');
  WM.hub = 'desktop'; WM.applyPrefs();
  assert.ok(!WM.fdIct() && !body.classList.contains('ict-ui'), 'nor does the web desktop (the main hub)');
  WM.hub = 'dashboard'; WM.applyPrefs();
  assert.ok(body.classList.contains('ict-ui'), 'it comes back with the flat dashboard');
  WM.setDashIct({ on: false });
  assert.ok(!body.classList.contains('ict-ui') && body.classList.contains('dash-look-fantasy') && body.classList.contains('dash-fx-light'), 'off: the look comes back');
  delete WM.hooks.ictApply;
  WM.prefs.dashboard = {}; WM.applyPrefs();

  // tiling: at most two windows on screen
  const mk = name => { const x = { id: name, title: name, el: new El('div'), body: new El('div'), desk: WM.desk, min: false }; WM.wins.push(x); return x; };
  const [a, b, c] = ['a', 'b', 'c'].map(mk);
  const A = JSON.parse(JSON.stringify(WM.area())), G = WM.DASH_GAP;
  const pair = () => WM.dashPair.map(x => x.id);
  WM.focus(a);
  assert.ok(WM.dashCur === a && a.el.classList.contains('dash-on') && !a.el.classList.contains('dash-sel'), 'one window takes the area');
  same(a.dashRect, A);
  WM.focus(b);
  assert.deepStrictEqual(pair(), ['a', 'b'], 'a second window shares it');
  assert.strictEqual(WM.dashDir(), 'row', 'side by side on a wide screen');
  const w1 = Math.round((A.w - G) * 0.5);
  same([a.dashRect, b.dashRect], [{ x: A.x, y: A.y, w: w1, h: A.h }, { x: A.x + w1 + G, y: A.y, w: A.w - w1 - G, h: A.h }]);
  assert.ok(b.el.classList.contains('dash-sel') && !a.el.classList.contains('dash-sel'), 'the selected one is marked');
  draw();
  const dw = chrome.querySelectorAll('.fd-dwin');
  assert.deepStrictEqual(dw.map(d => d.getAttribute('aria-label')), ['a', 'b', 'c'], 'the dock shows the open windows');
  assert.ok(dw[1].classList.contains('on') && dw[0].classList.contains('vis') && !dw[2].classList.contains('vis') && !dw[2].classList.contains('on'), 'the selected one, the other one on screen, one off screen');
  dispatch(doc, 'click', dw[2], {});
  assert.ok(WM.dashCur === c, 'a click on a window off screen brings it up');
  assert.ok(WM.fdMin.dock && !WM.fdMin.now, 'and the click shrinks the dock (fdBarMin; tested below)');
  WM.fdBarMin('dock', false);
  WM.focus(b);
  WM.focus(a);
  assert.deepStrictEqual(pair(), ['a', 'b'], 'selecting a shown window keeps both in place');
  WM.focus(c);
  assert.deepStrictEqual(pair(), ['a', 'c'], 'a third window takes the place of the one not selected');
  assert.ok(!b.el.classList.contains('dash-on') && WM.wins.includes(b), 'which stays open, off the screen');
  WM.prefs.dashboard = { split: 'col', ratio: 0.3 };
  WM.dashLayout();
  const h1 = Math.round((A.h - G) * 0.3);
  same([a.dashRect, c.dashRect], [{ x: A.x, y: A.y, w: A.w, h: h1 }, { x: A.x, y: A.y + h1 + G, w: A.w, h: A.h - h1 - G }], 'one above the other at the chosen ratio');
  WM.prefs.dashboard = {};
  w.innerWidth = 600;
  assert.strictEqual(WM.dashDir(), 'col', 'always stacked on a narrow screen');
  w.innerWidth = 1280;
  draw();
  assert.ok(chrome.querySelector('.dash-split') && chrome.querySelector('.dash-split').getAttribute('role') === 'separator', 'a handle sits between the two');
  WM.dashShow(null);
  assert.ok(!a.el.classList.contains('dash-on') && !c.el.classList.contains('dash-on') && !WM.homeEl.hidden, 'the home page covers the area');
  WM.focus(c);
  assert.deepStrictEqual(pair(), ['a', 'c'], 'and the pair comes back after it');
  WM.close(c);
  assert.ok(WM.dashCur === a && WM.dashPair.length === 1 && a.dashRect.w === A.w, 'closing the selected window gives the area to the other');
  WM.focus(b);
  assert.deepStrictEqual(pair(), ['a', 'b']);
  WM.minimize(b);
  assert.ok(WM.dashCur === a && WM.dashPair.length === 1, 'minimising one does too');
  WM.close(a);
  assert.ok(!WM.dashCur && !WM.homeEl.hidden, 'with none left, the home page shows');
  // the window manager (prefs.dashboard.wm): the web desktop's floating windows, switched in the settings panel, and back
  assert.strictEqual(WM.dashPref().wm, 'tile', 'tiling is the default window manager');
  const [f1, f2] = ['f1', 'f2'].map(mk);
  for (const x of [f1, f2]) Object.assign(x.el.style, { left: '4000px', top: '-80px', width: '6000px', height: '300px' });
  WM.focus(f1); WM.focus(f2);
  assert.deepStrictEqual(pair(), ['f1', 'f2']);
  saved.length = 0;
  WM.setDashWm('float');
  assert.ok(WM.fdFloat() && WM.dashWm() === 'float' && body.classList.contains('fd-float'), 'the switch floats the windows (body.fd-float)');
  assert.strictEqual(saved[saved.length - 1].dashboard.wm, 'float', 'and is kept with the flat dashboard settings');
  assert.ok(![f1, f2].some(x => x.el.classList.contains('dash-on')), 'nothing is laid out by the tiling');
  const FA = WM.area();
  for (const x of [f1, f2]) assert.ok(parseFloat(x.el.style.width) <= FA.w && parseFloat(x.el.style.left) >= FA.x && parseFloat(x.el.style.left) + parseFloat(x.el.style.width) <= FA.x + FA.w && parseFloat(x.el.style.top) >= FA.y, x.id + ' comes inside the area');
  assert.ok(WM.focused === f2 && WM.dashCur === f2, 'the selected window stays in front and is the now panel\'s');
  assert.ok(!WM.homeEl.hidden, 'the home page lies under the windows');
  draw();
  assert.ok(!chrome.querySelector('.dash-split'), 'no handle between floating windows');
  const fdw = chrome.querySelectorAll('.fd-dwin').filter(d => /^f\d/.test(d.getAttribute('aria-label')));
  assert.ok(fdw[1].classList.contains('on') && fdw[0].classList.contains('vis'), 'the dock: the one in front, the other one on screen');
  assert.ok(chrome.querySelector('.fd-dock').querySelectorAll('.fd-dbtn')[1].classList.contains('on'), 'the home page is the page under them');
  WM.minimize(f2);
  assert.ok(f2.min && WM.dashCur === f1 && WM.focused === f1, 'minimising brings the next window to the front');
  WM.focus(f2);
  assert.ok(!f2.min && WM.dashCur === f2 && WM.focused === f2, 'the dock (focus) brings a minimised window back');
  WM.toggleMax(f2);
  assert.ok(f2.max, 'a floating window maximises');
  WM.toggleMax(f2);
  WM.fdShowPage(true);
  assert.ok(!WM.fdDeskEl.hidden && WM.homeEl.hidden && WM.dashCur === f2 && !f2.min, 'the widget desktop lies under the windows, which stay');
  WM.fdShowPage(false);
  WM.setDashWm('tile');
  assert.ok(!WM.fdFloat() && !body.classList.contains('fd-float') && f2.el.classList.contains('dash-on') && WM.dashCur === f2, 'back to tiling: the window in front is tiled');
  WM.close(f1); WM.close(f2);
  WM.prefs.dashboard = { wm: 'grid' };
  assert.strictEqual(WM.dashPref().wm, 'tile', 'an unknown window manager is tiling');
  WM.prefs.dashboard = {};
  const s = mk('settings'); s.dashOnly = true;
  WM.setHub('modern');
  assert.ok(!WM.wins.includes(s), 'the settings app closes when the flat dashboard is left');
  for (const k in WM) if (!(k in keep)) delete WM[k];
  Object.assign(WM, keep);

  const css = fs.readFileSync(path.join(WEB, 'wspc.css'), 'utf8');
  for (const part of ['#desktop', '.dash-side', '.dash-top', '.dash-btn', '.dash-card', '.dash-search', '.win .tb']) assert.ok(css.includes('.hub-dash.dash-skeuo ' + part + ' {'), 'the skeuomorphic themes style ' + part);
  for (const k of looks) assert.ok(css.includes('.hub-dash.dash-look-' + k + ' {') && css.includes('.ds-prev.look-' + k + ' {'), k + ' has its styles and a sample in the settings app');
  for (const k of ['fantasy', 'nebula', 'palace']) assert.ok(new RegExp('\\.hub-dash\\.dash-look-' + k + ' #desktop::after \\{[^}]*animation:').test(css) && css.includes('.hub-dash.dash-look-' + k + ' #desktop::before {'), k + ' has a live background');
  assert.ok(!/prefers-reduced-motion[^{]*\{[^@]*dash-look-(fantasy|nebula) #desktop/.test(css), 'the live backgrounds keep moving: they are what those themes are');
  assert.ok(/--fx-light: radial-gradient\([^;]*var\(--fx-x[^;]*var\(--fx-y[^;]*var\(--fx-a[^;]*fixed;/.test(css), 'the wandering light falls on the desk and the panels alike');
  const wmSrc = fs.readFileSync(path.join(WEB, 'wm.js'), 'utf8'), fdl = wmSrc.slice(wmSrc.indexOf('fdLight(on) {'), wmSrc.indexOf('fdLight(on) {') + 1500);
  assert.ok(/Math\.random/.test(fdl) && /requestAnimationFrame/.test(fdl) && !/pointermove/.test(fdl), 'the light moves by itself, at random, not after the pointer');
  assert.ok(/#desktop::after \{[^}]*animation: nb-drift/.test(css) && /@keyframes nb-drift \{[^\n]*translate/.test(css), 'the nebulae move');
  assert.ok(/dash-look-palace #desktop::before \{[^}]*mask-image[^}]*animation: pl-ripple[^}]*pl-sway/.test(css), 'the palace banners flutter');
  assert.ok(/dash-look-palace #desktop::after \{[^}]*animation: pl-garland[^}]*linear infinite/.test(css), 'the palace garland moves at a steady pace');
  assert.ok(css.includes('.hub-dash.dash-look-suit.dash-suit-dark {') && css.includes('.dash-suit-dark .ds-prev.look-suit {'), 'the suit theme has its dark fabric and a sample of it');
  // the food themes: PNG pictures (not SVG) drawn by tools/make-food.js, served from wspc/web/food, laid on the tables
  const FOODDIR = path.join(WEB, 'food'), food = require('../tools/make-food.js');
  const pngs = fs.readdirSync(FOODDIR).filter(f => f.endsWith('.png')).sort();
  assert.deepStrictEqual(pngs, food.FOOD.map(n => n + '.png').sort(), 'every drawing is in wspc/web/food, and nothing else');
  for (const f of pngs) {
    const b = fs.readFileSync(path.join(FOODDIR, f));
    assert.ok(b.slice(1, 4).toString() === 'PNG' && b.readUInt32BE(16) === food.N && b.readUInt32BE(20) === food.N && b[25] === 6, f + ' is a ' + food.N + ' px RGBA PNG');
  }
  assert.ok(food.draw('cafe-latte').equals(fs.readFileSync(path.join(FOODDIR, 'cafe-latte.png'))), 'the committed pictures are what tools/make-food.js draws (run it again)');
  for (const [look, prefix] of [['meal', 'table-'], ['cafe', 'cafe-'], ['dining', 'dine-']]) {
    const rule = (css.match(new RegExp('\\.hub-dash\\.dash-look-' + look + ' \\{[^}]*')) || [''])[0];
    const want = food.FOOD.filter(n => n.startsWith(prefix));
    assert.ok(want.length >= 3 && want.every(n => rule.includes('url(food/' + n + '.png)')), look + ' lays its food (' + want.join(', ') + ') on the table');
    assert.ok(!/\.svg|data:image\/svg/.test(rule), look + ' uses PNG pictures, not SVG');
  }
  assert.ok(/linear-gradient\(135deg, #040507[^)]*#111c38/.test(css), 'the fine dining table goes from black to deep navy');
  assert.ok(fs.readFileSync(path.join(WEB, '..', 'server.js'), 'utf8').includes("route('GET', /^\\/wspc\\/web\\/(food|scene)\\/([a-z0-9-]+)\\.png$/"), 'the server hands out the pictures (food and scenes)');
  // the garden and the palaces: PNG scenes from tools/make-scenes.js (wspc/web/scene), not CSS drawings
  const scenes = require('../tools/make-scenes.js'), SCDIR = path.join(WEB, 'scene');
  assert.deepStrictEqual(fs.readdirSync(SCDIR).filter(f => f.endsWith('.png')).sort(), scenes.SCENES.map(n => n + '.png').sort(), 'every scene is in wspc/web/scene');
  for (const n of scenes.SCENES) { const b = fs.readFileSync(path.join(SCDIR, n + '.png')); assert.ok(b.slice(1, 4).toString() === 'PNG' && b[25] === 6, n + ' is an RGBA PNG'); }
  assert.ok(scenes.draw('palace-garland').equals(fs.readFileSync(path.join(SCDIR, 'palace-garland.png'))), 'the committed scenes are what tools/make-scenes.js draws (run it again)');
  for (const [look, pics] of [['garden', ['garden']], ['palace', ['palace', 'palace-sky']], ['palacein', ['palacein', 'palace-sky']]]) {
    const deskVal = ((css.match(new RegExp('\\.hub-dash\\.dash-look-' + look + ' \\{[^}]*?--sk-desk:([^;]*);')) || [])[1] || '');
    assert.ok(pics.every(n => deskVal.includes('url(scene/' + n + '.png)')) && !/gradient/.test(deskVal.replace(/var\(--dash-backdrop, url\([^)]*\)[^)]*\)/, '')), look + ' draws its scene from PNG pictures: ' + deskVal);
  }
  assert.ok(/dash-look-palace #desktop::before \{[^}]*url\(scene\/palace-banners\.png\)[^}]*mask-image: url\(scene\/palace-banners\.png\)/.test(css) && /dash-look-palace #desktop::after \{[^}]*url\(scene\/palace-garland\.png\)/.test(css), 'the live banners and garland are pictures too');
  // the palaces' own backdrop (prefs.dashboard.palaceBackdrop): behind the palace (the sky) and through the windows inside
  assert.strictEqual(JSON.stringify(WM.PREFS.dashboard.palaceBackdrop), JSON.stringify({ kind: 'theme', value: '', fit: 'cover' }), 'the palaces keep their own clear sky by default');
  for (const k of ['palace', 'palacein']) assert.ok(new RegExp('\\.hub-dash\\.dash-look-' + k + ' \\{[^}]*var\\(--dash-backdrop, ').test(css), k + ' puts the backdrop behind its scene, its sky as the default');
  const deskSrc = fs.readFileSync(path.join(WEB, 'desk.js'), 'utf8');
  assert.ok(/DASH_PALACE = \['palace', 'palacein'\]/.test(deskSrc) && /bs\.setProperty\('--dash-backdrop', css\)/.test(deskSrc) && /bp\.kind === 'theme'\) \{ bs\.removeProperty\('--dash-backdrop'\)/.test(deskSrc), 'applyWallpaper hands the palace backdrop to --dash-backdrop (none: the theme\'s sky)');
  assert.ok((deskSrc.match(/_t\('궁전 테마 배경'\)/g) || []).length >= 2 && (deskSrc.match(/dataset\.backdrop = 'theme'/g) || []).length === 2, 'the settings app and panel set the palace backdrop, the default sky among the choices');
  assert.ok(!/set\(\{ backdrop: /.test(deskSrc), 'the backdrop choices set the backdrop of the look (bkey)');
  for (const k of ['dataset.suit', "aria-label', _t('정장 원단')"]) assert.ok(fs.readFileSync(path.join(WEB, 'desk.js'), 'utf8').includes(k), 'the settings offer the suit fabric: ' + k);
  assert.ok(/if \(p\.look === 'suit'\) th\.append/.test(fs.readFileSync(path.join(WEB, 'desk.js'), 'utf8')) && /if \(p\.look === 'suit'\) \{ sec\(/.test(fs.readFileSync(path.join(WEB, 'desk.js'), 'utf8')), 'both in the settings app and in the settings panel');
  assert.ok(/--nb-grad: linear-gradient\(90deg, #e0374f/.test(css), 'the nebula UI has red-to-green gradients');
  assert.ok(/\.hub-dash \.win\.dash-on \{[^}]*var\(--dw/.test(css), 'shown windows take the place the tiling gives them');
  assert.ok(/--sk-blur: blur\(/.test(css) && /backdrop-filter: var\(--sk-blur\)/.test(css), 'the glass themes blur what is behind them');
  assert.ok(css.includes('.hub-dash.dash-look-glass.dash-aero-opaque {') && /\.hub-dash\.dash-look-glass\.aero-refract \{ --sk-blur: url\(#fd-aero-refract\)/.test(css), 'the glass: an opaque kind and the refraction');
  const glassBlur = (css.match(/\.hub-dash\.dash-look-glass \{[^}]*--sk-blur: blur\((\d+)px\)/) || [])[1];
  assert.ok(+glassBlur > 0 && +glassBlur <= 6, 'a weak blur behind the glass');
  for (const k of ['dataset.aero', 'of aeroKinds()']) assert.strictEqual(fs.readFileSync(path.join(WEB, 'desk.js'), 'utf8').split(k).length - 1 >= 2, true, 'the settings app and the settings panel both offer the glass kind: ' + k);
  assert.ok(/@media \(max-width: 640px\) \{[^\n]*\.dash-btn \.l \{ display: none; \}/.test(css), 'narrow screens keep only the buttons\' icons');
  assert.ok(!sels.some(s => s.includes('dash-skeuo') || s.includes('dash-look') || s.includes('.ds-')), 'the themes and the settings app hide nothing');
}
// the flat dashboard's now panel and dock shrink to a third of their height (fdBarMin, fdBarWatch) and come back
{
  const doc = w.document, body = doc.body;
  const desktop = new El('div'), chrome = new El('div');
  body.className = 'hub-dash'; body.children = []; body.append(desktop, chrome);
  const keep = Object.assign({}, WM);
  for (const k in WM_ORIG) if (typeof WM_ORIG[k] === 'function') WM[k] = WM_ORIG[k];
  Object.assign(WM, { hub: 'dashboard', theme: 'kde3', wins: [], dashCur: null, dashPair: [], focused: null, tiles: null, homeEl: new El('div'), desktop, chrome, fdPanel: null, fdShut: false,
    fdMin: { now: false, dock: false }, fdBarWatching: true, fdAway: { now: false, dock: false }, // the theme block's watcher is still on this document: one, as in the page launchers: [], hooks: { dashSettings() {}, currentWorkspace: () => 'w1', useWorkspace() {}, workspaces: () => [] },
    prefs: {}, renderChrome() {}, fitMax() {}, onPrefs() {} });
  const draw = () => { chrome.children = []; WM.renderDash(chrome, () => new El('div'), { ws: 'One' }); };
  const mk = name => { const x = { id: name, title: name, icon: '▢', el: new El('div'), body: new El('div'), desk: WM.desk, min: false }; WM.wins.push(x); return x; };
  const H = 800, NOW = WM.FD_NOW_H, DOCK = WM.FD_DOCK_H, NOWM = WM.FD_NOW_MIN, DOCKM = WM.FD_DOCK_MIN;
  const st = () => (WM.fdMin.now ? 'N' : 'n') + (WM.fdMin.dock ? 'D' : 'd');
  assert.ok(NOWM === Math.round(NOW / 3) && DOCKM === Math.round(DOCK / 3), 'a third of their height');

  draw();
  dispatch(doc, 'click', chrome.querySelector('.fd-now'), {});
  dispatch(doc, 'click', desktop, { clientY: 400 });
  assert.strictEqual(st(), 'nd', 'no open window: nothing shrinks');
  const a = mk('a'); WM.focus(a); draw();
  assert.ok(a.dashRect.y === NOW && a.dashRect.h === H - NOW - DOCK, 'the window between the panels');
  dispatch(doc, 'click', chrome.querySelector('.fd-now').querySelector('.dash-title'), { clientY: 20 });
  assert.ok(st() === 'Nd' && body.classList.contains('fd-now-min'), 'a click anywhere on the now panel shrinks it');
  assert.ok(a.dashRect.y === NOWM && a.dashRect.h === H - NOWM - DOCK, 'and the window reaches the shrunk panel');
  const ds = chrome.querySelector('.fd-dock').querySelectorAll('.fd-dbtn');
  dispatch(doc, 'click', ds[1], { clientY: 780 });
  assert.ok(st() === 'nd' && !WM.dashCur, 'the dock\'s home button shows the home page: with no window on screen both panels open, and the dock stays open');
  WM.focus(a); draw(); WM.fdBarAll(true);
  dispatch(doc, 'click', ds[0], { clientY: 780 });
  assert.strictEqual(st(), 'ND', 'a click on another dock button does its job and shrinks the dock');
  WM.fdBarAll(false);

  // no window on screen (the home page: every window minimised, or none open): the panels always stay open
  WM.fdBarAll(true); WM.minimize(a);
  assert.ok(st() === 'nd' && !WM.dashCur && !body.classList.contains('fd-now-min'), 'the last shown window minimised: both open at once');
  draw();
  dispatch(doc, 'click', chrome.querySelector('.fd-now').querySelector('.dash-title'), { clientY: 20 });
  dispatch(doc, 'click', desktop, { clientY: 400 }); dispatch(doc, 'keydown', desktop, { key: 'x' }); dispatch(doc, 'input', desktop, {});
  WM.fdBarAll(true); WM.fdBarMin('now', true, {});
  assert.strictEqual(st(), 'nd', 'and no click, key or input shrinks them while only the home page shows');
  WM.focus(a); draw();
  assert.ok(WM.dashCur === a, 'the window back on screen');
  dispatch(doc, 'click', chrome.querySelector('.fd-dock'), { clientY: 790 });
  assert.strictEqual(st(), 'nD', 'so does a click on the dock between its buttons, and only the dock');
  WM.fdBarAll(false);
  dispatch(doc, 'click', chrome.querySelector('.fd-now').querySelector('.dash-title'), { detail: 0 });
  assert.strictEqual(st(), 'Nd', 'a click from the keyboard shrinks the panel too');
  assert.match(fs.readFileSync(path.join(WEB, 'wm.js'), 'utf8'), /if \(this\.fdBarDone !== e\) this\.fdBarMin\(which, true, e\)/, 'a button that stops its click still shrinks its panel, after the click');
  WM.fdBarAll(false);
  dispatch(doc, 'pointerdown', a.el, { clientX: 300, clientY: 400 });
  assert.strictEqual(st(), 'nd', 'a press is not yet a click');
  dispatch(doc, 'click', a.el, { clientX: 300, clientY: 400 });
  assert.ok(st() === 'ND' && a.dashRect.y === NOWM && a.dashRect.h === H - NOWM - DOCKM, 'a click outside the panels shrinks both; the window takes the room');

  // coming back
  dispatch(doc, 'pointermove', desktop, { clientX: 300, clientY: 5 });
  assert.strictEqual(st(), 'nD', 'the mouse coming back onto the shrunk strip brings it back');
  WM.fdBarMin('now', true, { clientX: 300, clientY: 8 });
  dispatch(doc, 'pointermove', desktop, { clientX: 300, clientY: 10 });
  assert.strictEqual(st(), 'ND', 'not while the mouse has not left the strip yet');
  dispatch(doc, 'pointermove', desktop, { clientX: 300, clientY: 400 });
  dispatch(doc, 'pointermove', desktop, { clientX: 300, clientY: 12, pointerType: 'pen' });
  assert.strictEqual(st(), 'ND', 'only the mouse hovers');
  dispatch(doc, 'pointermove', desktop, { clientX: 300, clientY: 12 });
  assert.strictEqual(st(), 'nD', 'once it has left, it comes back');
  const pd = dispatch(doc, 'pointerdown', desktop, { clientX: 300, clientY: H - 5, pointerType: 'touch' });
  const ck = dispatch(doc, 'click', desktop, { clientX: 300, clientY: H - 5 });
  assert.ok(st() === 'nd' && pd.prevented && ck.stopped, 'a press on the shrunk strip brings it back and does nothing else');
  assert.ok(!body.classList.contains('fd-now-min') && !body.classList.contains('fd-dock-min') && a.dashRect.h === H - NOW - DOCK, 'the window gives the room back');
  const kb = new El('button'); chrome.querySelector('.fd-dock').append(kb); kb.matches = () => true;
  WM.fdBarAll(true); dispatch(doc, 'focusin', kb, {});
  assert.strictEqual(st(), 'Nd', 'keyboard focus coming into a shrunk panel brings it back');
  WM.fdBarAll(false);

  // input
  for (const key of ['Shift', 'Control', 'Alt', 'Meta']) dispatch(doc, 'keydown', a.el, { key });
  assert.strictEqual(st(), 'nd', 'a modifier alone is no input');
  dispatch(doc, 'keydown', a.el, { key: 'x' });
  assert.strictEqual(st(), 'ND', 'a key outside the panels shrinks both');
  WM.fdBarAll(false);
  dispatch(doc, 'keydown', a.el, { key: 'Tab' });
  assert.strictEqual(st(), 'ND', 'Tab too');
  WM.fdBarAll(false);
  dispatch(doc, 'input', a.el, {});
  assert.strictEqual(st(), 'ND', 'and an input event (pasting, IME)');
  WM.fdBarAll(false);
  for (const k of ['fd-panel', 'fd-scrim', 'fd-pal-back', 'rb-menu', 'menu']) {
    const o = new El('div'); o.classList.add(k); const i = new El('button'); o.append(i); body.append(o);
    dispatch(doc, 'click', i, { clientY: 400 });
    assert.strictEqual(st(), 'ND', `a click in .${k} is outside the two panels`);
    WM.fdBarAll(false);
    dispatch(doc, 'keydown', i, { key: 'a' });
    assert.strictEqual(st(), 'ND', `so is a key in .${k}`);
    WM.fdBarAll(true);
    const pd = dispatch(doc, 'pointerdown', i, { clientX: 300, clientY: 5 });
    assert.ok(st() === 'ND' && !pd.prevented, `but a press on .${k} lying over a shrunk strip is its own`);
    WM.fdBarAll(false);
    o.remove();
  }
  dispatch(doc, 'keydown', chrome.querySelector('.fd-dock').querySelectorAll('.fd-dbtn')[0], { key: 'Enter' });
  dispatch(doc, 'input', chrome.querySelector('.fd-now'), {});
  assert.strictEqual(st(), 'nd', 'a key on a panel is not outside');

  // a window's title bar: with a panel shrunk, a click there brings them back (its buttons still work)
  const tb = new El('div'); tb.classList.add('tb'); const tbTitle = new El('span'), tbMin = new El('button'); tb.append(tbTitle, tbMin); a.el.append(tb);
  let minned = 0; tbMin.addEventListener('click', e => { e.stopPropagation(); minned++; });
  const tap = (t, props) => { dispatch(doc, 'pointerdown', t, props); dispatch(doc, 'click', t, props); };
  WM.fdBarAll(true);
  tap(tbTitle, { clientX: 300, clientY: 70 });
  assert.strictEqual(st(), 'nd', 'a click on a title bar brings both panels back');
  dispatch(doc, 'click', tbTitle, { clientX: 300, clientY: 70, detail: 2 });
  assert.strictEqual(st(), 'nd', 'and the second click of a double-click leaves them be');
  WM.fdBarMin('dock', true);
  tap(tbMin, { clientX: 600, clientY: 70 });
  assert.ok(st() === 'nd' && minned === 1, 'one shrunk panel is enough; a title bar button does its job too');
  tap(tbTitle, { clientX: 300, clientY: 70 });
  assert.strictEqual(st(), 'ND', 'with nothing shrunk, a title bar click is a click outside the panels');
  dispatch(doc, 'keydown', tbMin, { key: 'Enter' }); dispatch(doc, 'click', tbMin, { detail: 0 });
  assert.ok(st() === 'nd' && minned === 2, 'a title bar button pressed from the keyboard brings them back the same way');
  const stray = new El('div'); stray.classList.add('tb'); const strayIn = new El('span'); stray.append(strayIn); body.append(stray);
  WM.fdBarAll(true); tap(strayIn, { clientY: 400 });
  assert.strictEqual(st(), 'ND', 'a .tb outside any window is not a title bar');
  stray.remove();
  // the floating window manager: a title bar that is not maximised is a trigger only when the press came up less than
  // prefs.dashboard.hideMove px (default 10) from where it went down; a drag is no trigger
  const wasPrefs = WM.prefs.dashboard;
  WM.prefs.dashboard = Object.assign({}, WM.prefs.dashboard, { wm: 'float' });
  assert.ok(WM.fdFloat() && !a.max, 'floating, the window not maximised');
  assert.strictEqual(WM.fdTitleMove(), 10, 'the allowance is 10 px by default');
  const press = (t, from, to, props) => {
    dispatch(doc, 'pointerdown', t, Object.assign({ pointerId: 1, clientX: from[0], clientY: from[1] }, props));
    dispatch(doc, 'pointerup', t, Object.assign({ pointerId: 1, clientX: to[0], clientY: to[1] }, props));
    dispatch(doc, 'click', t, Object.assign({ clientX: to[0], clientY: to[1] }, props));
  };
  WM.fdBarAll(false);
  press(tbTitle, [300, 70], [300, 70]);
  assert.strictEqual(st(), 'ND', 'floating: a click on a title bar that is not maximised shrinks the panels');
  press(tbTitle, [300, 70], [306, 74]);
  assert.strictEqual(st(), 'nd', 'and one that moved a little (7.2 px) brings them back');
  press(tbTitle, [300, 70], [306, 78]);
  assert.strictEqual(st(), 'nd', 'a press that came up 10 px away (the allowance) is a drag: the panels stay');
  WM.fdBarAll(true);
  press(tbTitle, [300, 70], [420, 160]);
  assert.strictEqual(st(), 'ND', 'nor does a drag that moved the window bring them back');
  press(tbTitle, [300, 70], [300, 70], { pointerType: 'touch' });
  assert.strictEqual(st(), 'nd', 'a tap (touch) that stayed put brings them back');
  press(tbTitle, [300, 70], [300, 140], { pointerType: 'touch' });
  assert.strictEqual(st(), 'nd', 'and a touch drag leaves them be');
  dispatch(doc, 'pointerdown', tbTitle, { pointerId: 2, clientX: 300, clientY: 70 });
  dispatch(doc, 'pointerup', tbTitle, { pointerId: 3, clientX: 500, clientY: 70 });
  dispatch(doc, 'click', tbTitle, { clientX: 300, clientY: 70 });
  assert.strictEqual(st(), 'ND', 'another pointer coming up far away does not count for the press');
  dispatch(doc, 'click', tbTitle, { clientX: 0, clientY: 0, detail: 0 });
  assert.strictEqual(st(), 'nd', 'a click from the keyboard (no press) did not move: it is a trigger');
  dispatch(doc, 'pointerdown', tbTitle, { pointerId: 4, clientX: 300, clientY: 70 });
  dispatch(doc, 'pointercancel', tbTitle, { pointerId: 4, clientX: 300, clientY: 70 });
  dispatch(doc, 'pointerup', tbTitle, { pointerId: 4, clientX: 500, clientY: 70 });
  dispatch(doc, 'click', tbTitle, { clientX: 500, clientY: 70 });
  assert.strictEqual(st(), 'ND', 'a cancelled press is forgotten');
  press(tbTitle, [300, 70], [300, 70]);
  dispatch(doc, 'click', tbTitle, { clientX: 300, clientY: 70, detail: 2 });
  assert.strictEqual(st(), 'nd', 'floating: the second click of a double-click (it maximises the window) does nothing either way');
  press(tbTitle, [300, 70], [300, 70]);
  press(tbTitle, [300, 70], [300, 70], { detail: 2 });
  assert.strictEqual(st(), 'ND', 'not even after the first click shrank them');
  WM.setDashHideMove(30);
  assert.ok(WM.prefs.dashboard.hideMove === 30 && WM.fdTitleMove() === 30, 'the allowance is a setting (prefs.dashboard.hideMove)');
  press(tbTitle, [300, 70], [320, 70]);
  assert.strictEqual(st(), 'nd', 'a 20 px press is a trigger with a 30 px allowance');
  press(tbTitle, [300, 70], [330, 70]);
  assert.strictEqual(st(), 'nd', 'a 30 px one is not');
  WM.setDashHideMove(0); assert.strictEqual(WM.fdTitleMove(), 1, 'the allowance is 1 px at least');
  WM.setDashHideMove(500); assert.strictEqual(WM.fdTitleMove(), 100, 'and 100 px at most');
  for (const v of ['x', null, -Infinity]) { WM.prefs.dashboard = Object.assign({}, WM.prefs.dashboard, { hideMove: v }); assert.strictEqual(WM.fdTitleMove(), 10, `a saved ${v} is the default`); }
  WM.prefs.dashboard = Object.assign({}, WM.prefs.dashboard, { hideMove: 2.6 }); assert.strictEqual(WM.fdTitleMove(), 3, 'a saved fraction is rounded');
  WM.prefs.dashboard = Object.assign({}, WM.prefs.dashboard, { hideMove: 10 });
  WM.fdBarAll(true);
  press(tbMin, [600, 70], [600, 70]);
  assert.ok(st() === 'nd' && minned === 3, 'its buttons do their job and bring the panels back too');
  dispatch(doc, 'click', a.el, { clientX: 300, clientY: 400 });
  assert.strictEqual(st(), 'ND', 'a click in the window itself is still a click outside the panels');
  a.max = true;
  press(tbTitle, [300, 70], [300, 70]);
  assert.strictEqual(st(), 'nd', 'floating and maximised: a title bar click brings them back');
  press(tbTitle, [300, 70], [380, 70]);
  assert.strictEqual(st(), 'ND', 'and shrinks them, however far the press moved (a maximised window does not move)');
  a.tapMaxAt = Date.now(); WM.fdBarAll(false);
  press(tbTitle, [300, 70], [300, 70]);
  assert.strictEqual(st(), 'nd', 'not the click that follows the double tap that maximised it');
  a.max = false;
  press(tbTitle, [300, 70], [300, 70]);
  assert.strictEqual(st(), 'nd', 'nor the one that follows the double tap that restored it');
  a.max = false; a.tapMaxAt = 0; WM.prefs.dashboard = wasPrefs;
  assert.ok(!WM.fdFloat(), 'tiling again');
  tb.remove(); WM.fdBarAll(false);

  // the hiding can be turned off (prefs.dashboard.hide, on by default); pro mode keeps it on
  assert.ok(WM.dashPref().hide === true && WM.fdHideOn(), 'hiding is on by default');
  WM.fdBarAll(true);
  WM.setDashHide(false);
  assert.ok(WM.prefs.dashboard.hide === false && st() === 'nd' && !body.classList.contains('fd-now-min') && !body.classList.contains('fd-dock-min'), 'turned off: the shrunk panels come back at once');
  draw();
  assert.ok(a.dashRect.y === NOW && a.dashRect.h === H - NOW - DOCK, 'and the window goes back between the full panels');
  dispatch(doc, 'click', chrome.querySelector('.fd-now').querySelector('.dash-title'), { clientY: 20 });
  dispatch(doc, 'click', a.el, { clientX: 300, clientY: 400 }); dispatch(doc, 'keydown', a.el, { key: 'x' }); dispatch(doc, 'input', a.el, {});
  WM.fdBarAll(true);
  assert.strictEqual(st(), 'nd', 'off: no click, key or input shrinks a panel');
  WM.prefs.dashboard = Object.assign({}, WM.prefs.dashboard, { pro: true });
  assert.ok(WM.fdHideOn(), 'pro mode: always on');
  dispatch(doc, 'click', a.el, { clientX: 300, clientY: 400 });
  assert.strictEqual(st(), 'ND', 'pro mode shrinks the panels even with the setting off');
  WM.applyPrefs();
  assert.strictEqual(st(), 'ND', 'and drawing the settings again keeps them shrunk');
  WM.prefs.dashboard = Object.assign({}, WM.prefs.dashboard, { pro: false }); WM.applyPrefs();
  assert.strictEqual(st(), 'nd', 'pro mode off with the setting off: they come back');
  WM.setDashHide(true);
  assert.ok(WM.fdHideOn() && st() === 'nd', 'turned on again: nothing shrinks until the next click');
  const deskSrc = fs.readFileSync(path.join(WEB, 'desk.js'), 'utf8');
  assert.ok(/if \(p\.pro\) hide\.disabled = true; else hide\.onclick = \(\) => WM\.setDashHide\(!p\.hide\)/.test(deskSrc) && /const hideOn = p\.pro \|\| p\.hide/.test(deskSrc), 'the settings panel: a switch, shown on and fixed in pro mode');
  assert.ok(/type="range" min="1" max="100" step="1" value="\$\{p\.hideMove\}" data-hm/.test(deskSrc) && /hm\.onchange = \(\) => WM\.setDashHideMove\(\+hm\.value\)/.test(deskSrc), 'and a slider for the title bar allowance (1–100 px), kept when it is let go');

  // no window, another hub
  WM.fdBarAll(true);
  WM.close(a); draw();
  assert.ok(st() === 'nd' && !body.classList.contains('fd-now-min'), 'the last window closed: both come back');
  const b = mk('b'); WM.focus(b); draw(); WM.fdBarAll(true);
  WM.setHub('modern');
  assert.ok(st() === 'nd' && !body.classList.contains('fd-dock-min'), 'another hub: shrinking is over');
  dispatch(doc, 'click', desktop, { clientY: 400 }); dispatch(doc, 'keydown', desktop, { key: 'x' }); dispatch(doc, 'input', desktop, {});
  assert.strictEqual(st(), 'nd', 'and the modern hub is left alone');
  for (const k in WM) if (!(k in keep)) delete WM[k];
  Object.assign(WM, keep);

  const css = fs.readFileSync(path.join(WEB, 'wspc.css'), 'utf8');
  assert.ok(css.includes(`.hub-dash.fd-now-min { --fd-now: ${NOWM}px; }`) && css.includes(`.hub-dash.fd-dock-min { --fd-dock: ${DOCKM}px; }`), 'the CSS heights match');
  assert.ok(sels.filter(s => /fd-now|fd-dock/.test(s)).every(s => /fd-(now|dock)-min/.test(s)), 'only a shrunk panel hides its content');
}
// the flat dashboard's pro mode (prefs.dashboard.pro): off by default; the settings panel's switch turns it on and adds the
// command palette (Ctrl+K), the shortcuts, workspace contexts and the recent entries; nothing of it reaches the modern hub
const proDone = (async () => {
  const same = (a, b, m) => assert.strictEqual(JSON.stringify(a), JSON.stringify(b), m);
  const doc = w.document, body = doc.body, saved = [], opened = [], switched = [];
  const desktop = new El('div'), chrome = new El('div');
  body.className = 'hub-dash'; body.children = []; body.append(desktop, chrome);
  const keep = Object.assign({}, WM);
  for (const k in WM_ORIG) if (typeof WM_ORIG[k] === 'function') WM[k] = WM_ORIG[k];
  let ws = 'w1';
  Object.assign(WM, { hub: 'dashboard', theme: 'kde3', wins: [], dashCur: null, dashPair: [], focused: null, tiles: null, homeEl: new El('div'), desktop, chrome, fdPanel: null, fdShut: false,
    launchers: [{ icon: '✎', label: 'Text editor', fn: () => opened.push('app') }],
    hooks: { dashSettings: () => opened.push('settings'), currentWorkspace: () => ws, useWorkspace: id => { switched.push(id); ws = id; return Promise.resolve(); },
      workspaces: () => [{ id: 'w1', name: 'One' }, { id: 'w2', name: 'Two' }],
      entries: () => [{ id: 'e1', name: 'notes.txt', meta: 'docs' }, { id: 'e2', name: 'plan.md', meta: 'docs' }],
      openEntry: id => opened.push('entry:' + id), recentEntries: () => [{ id: 'e2', name: 'plan.md', meta: 'docs' }] },
    prefs: {}, renderChrome() {}, fitMax() {}, onPrefs: p => saved.push(JSON.parse(JSON.stringify(p))) });
  const draw = () => { chrome.children = []; WM.renderDash(chrome, () => new El('div'), { ws: 'One' }); };
  const key = (code, mods) => { const e = Object.assign({ code, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, prevented: false, preventDefault() { this.prevented = true; }, stopPropagation() {} }, mods); WM.fdKey(e); return e; };
  const alt = code => key(code, { altKey: true });
  const mk = name => { const x = { id: name, title: name, icon: '▢', el: new El('div'), body: new El('div'), desk: WM.desk, min: false }; WM.wins.push(x); return x; };

  WM.applyPrefs();
  assert.ok(WM.dashPref().pro === false && !WM.fdPro() && !body.classList.contains('dash-pro'), 'pro mode is off by default');
  draw();
  assert.ok(chrome.querySelector('.fd-tip') && !chrome.querySelector('.fd-palbtn'), 'without it the now panel shows a tip');
  assert.ok(!key('KeyK', { ctrlKey: true }).prevented && !WM.fdPalEl && !alt('Digit1').prevented, 'and no key is taken');
  WM.setDashPro(true);
  assert.ok(WM.fdPro() && body.classList.contains('dash-pro') && saved[saved.length - 1].dashboard.pro === true, 'the switch turns it on; it is saved');
  WM.prefs.dashboard.pro = 'yes';
  assert.strictEqual(WM.dashPref().pro, false, 'only true turns it on');
  WM.prefs.dashboard.pro = true;
  draw();
  const pb = chrome.querySelector('.fd-palbtn');
  assert.ok(pb && !chrome.querySelector('.fd-tip') && /Ctrl\+K/.test(pb.getAttribute('aria-label')), 'the palette field takes the tip\'s place');

  // the palette
  assert.ok(key('KeyK', { ctrlKey: true }).prevented && WM.fdPalEl && body.contains(WM.fdPalEl), 'Ctrl+K opens the command palette');
  const hits = () => WM.fdPalHits.map(h => h.group + h.label);
  assert.ok(hits()[0] === 'rplan.md' && WM.fdPalEl.querySelectorAll('.fd-pal-it')[0].classList.contains('on'), 'nothing typed: the recent entries first');
  WM.fdPalIn.value = 'notes'; WM.fdPalDraw();
  same(hits(), ['/notes.txt'], 'typing finds the entries');
  WM.fdPalRun(0);
  assert.ok(opened.includes('entry:e1') && !WM.fdPalEl && !body.contains(chrome.querySelector('.fd-pal')), 'Enter opens it and closes the palette');
  WM.fdPalOpen(); WM.fdPalIn.value = '>text'; WM.fdPalDraw();
  same(hits(), ['>Text editor'], '> keeps to the commands: the apps are there');
  WM.fdPalRun(0);
  assert.ok(opened.includes('app'), 'and start');
  const [a, b, c] = ['a', 'b', 'c'].map(mk);
  const bar = new El('div'); bar.classList.add('ribbon'); b.body.append(bar);
  const save = new El('button'); save.dataset.rg = '파일'; save.dataset.rl = '저장'; save.onclick = () => opened.push('save'); bar.append(save);
  const off = new El('button'); off.dataset.rg = '파일'; off.dataset.rl = '내보내기'; off.disabled = true; bar.append(off);
  WM.focus(a); WM.focus(b);
  WM.fdPalOpen(); WM.fdPalIn.value = '저장'; WM.fdPalDraw();
  same(hits(), ['>파일 › 저장'], 'the selected window\'s ribbon items are commands too (not a disabled one)');
  WM.fdPalRun(0);
  assert.ok(opened.includes('save'), 'and run the app\'s own button');
  WM.fdPalOpen(); WM.fdPalIn.value = '@'; WM.fdPalDraw();
  same(hits(), ['@a', '@b', '@c'], '@ lists the open windows');
  WM.fdPalClose();

  // the keys
  draw();
  assert.ok(chrome.querySelectorAll('.fd-nbtn').some(x => x.querySelector('.i').textContent === '⇄'), 'two windows on screen: the now panel swaps them');
  assert.ok(chrome.querySelectorAll('.fd-dwin')[0].getAttribute('aria-label').endsWith('(Alt+1)'), 'the dock names each window\'s key');
  dispatch(doc, 'click', chrome.querySelectorAll('.fd-dwin')[1], {});
  assert.ok(!b.ribbonOff && WM.dashCur === b, 'a click on the selected window\'s icon leaves its ribbon alone');
  alt('KeyR');
  assert.ok(b.ribbonOff, 'Alt+R hides it');
  alt('KeyR');
  assert.ok(!b.ribbonOff, 'and shows it');
  alt('Digit1'); draw();
  assert.ok(WM.dashCur === a, 'Alt+1 brings up the dock\'s first window');
  alt('Backquote'); draw();
  assert.ok(WM.dashCur === b, 'Alt+` the one before');
  alt('KeyO');
  assert.ok(WM.dashCur === a, 'Alt+O the other one on screen');
  const before = WM.dashPair.map(x => x.id);
  alt('KeyX');
  same(WM.dashPair.map(x => x.id), before.slice().reverse(), 'Alt+X swaps them');
  alt('Digit0');
  assert.ok(!WM.dashCur && !WM.homeEl.hidden, 'Alt+0 goes home');
  alt('Digit0');
  assert.ok(WM.dashCur === a, 'and back');
  assert.ok(alt('KeyQ').prevented === false && !key('Digit1', { altKey: true, ctrlKey: true }).prevented, 'other keys are left to the apps');

  // workspace contexts
  WM.focus(b);
  const pairW1 = WM.dashPair.map(x => x.id);
  await WM.fdUseWorkspace('w2');
  same(switched, ['w2'], 'the workspace changes');
  assert.ok([a, b, c].every(x => x.fdStash === 'w1' && x.min && x.el.classList.contains('hidden')) && !WM.fdWins().length && !WM.dashCur, 'its windows are put away');
  draw();
  assert.ok(!chrome.querySelectorAll('.fd-dwin').length && chrome.querySelector('.fd-dempty'), 'the dock shows none of them');
  const d = mk('d'); WM.focus(d);
  await WM.fdUseWorkspace('w1');
  assert.ok(d.fdStash === 'w2' && !a.fdStash && !b.fdStash && !c.fdStash, 'going back puts the other one\'s away and brings these back');
  assert.ok(WM.dashCur === b && JSON.stringify(WM.dashPair.map(x => x.id)) === JSON.stringify(pairW1) && !c.min, 'in their layout, minimised or not as they were');
  WM.minimize(c); WM.focus(b);
  WM.setDashPro(false);
  assert.ok(!d.fdStash && d.min && WM.wins.includes(d) && !body.classList.contains('dash-pro'), 'pro mode off: windows put away come back minimised');
  draw();
  assert.ok(chrome.querySelector('.fd-tip') && chrome.querySelectorAll('.fd-dwin').length === 4, 'and the dock lists every window again');
  await WM.fdUseWorkspace('w2');
  assert.ok(!WM.wins.some(x => x.fdStash) && switched[switched.length - 1] === 'w2', 'without pro mode switching keeps every window');
  WM.setDashPro(true); ws = 'w2';
  await WM.fdUseWorkspace('w1');
  WM.fdPalOpen();
  WM.setHub('modern');
  assert.ok(!WM.wins.some(x => x.fdStash) && !WM.fdPalEl && !WM.fdPro() && !body.classList.contains('dash-pro'), 'leaving the hub gives every window back and closes the palette');
  assert.ok(!key('KeyK', { ctrlKey: true }).prevented && !alt('Digit1').prevented, 'the modern hub keeps its own keys');
  for (const k in WM) if (!(k in keep)) delete WM[k];
  Object.assign(WM, keep);

  const css = fs.readFileSync(path.join(WEB, 'wspc.css'), 'utf8');
  assert.ok(!sels.some(s => s.includes('fd-pal') || s.includes('fd-pro') || s.includes('fd-keys')), 'the pro mode\'s styles hide nothing');
  assert.ok(/\.hub-dash\.dash-skeuo \.fd-pal \{/.test(css), 'the themes style the palette');
})();
// wspc-web boots into the modern hub's dashboard: no explorer window on top of it
{
  const appSrc = fs.readFileSync(path.join(WEB, 'app.js'), 'utf8');
  assert.ok(/if \(WM\.hub !== 'modern'\) W\.apps\.explorer\(\);/.test(appSrc), 'the explorer opens by itself only outside the modern hub');
  const idx = fs.readFileSync(path.join(WEB, 'index.html'), 'utf8');
  assert.ok(idx.indexOf('/shared/desktop.js') > 0 && idx.indexOf('/wspc/web/griddesk.js') > idx.indexOf('/wspc/web/desk.js'), 'the page loads the grid desktop');
}

const css = fs.readFileSync(path.join(WEB, 'wspc.css'), 'utf8');
assert.ok(/\.mo-now-hidden \.mo-now \{[^}]*translateY\(/.test(css) && /\.mo-dock-hidden \.mo-dock \{[^}]*translateY\(/.test(css), 'both panels slide when hidden');
proDone.then(() => console.log('all modern hub tests passed'), e => { console.error(e); process.exit(1); });
