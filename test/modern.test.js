// wspc-web modern dashboard hub, now panel: node test/modern.test.js
// Renders the modern hub's chrome (wm.js renderModern) into a tiny stand-in DOM and checks it against the display: none
// rules of wspc.css, so a class that a hiding rule also matches (as `.win` once did on the panel's title slot) fails here.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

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
    this.style = { setProperty() {}, removeProperty() {} };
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
  getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; }
  focus() {}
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
const w = makeWindow();
vm.createContext(w);
vm.runInContext(fs.readFileSync(path.join(WEB, 'wm.js'), 'utf8'), w, { filename: 'wm.js' });
const WM = w.WM;
assert.ok(WM && typeof WM.renderModern === 'function', 'wm.js exposes WM.renderModern');
const sels = hidingSelectors(fs.readFileSync(path.join(WEB, 'wspc.css'), 'utf8'));
assert.ok(sels.includes('.hub-modern .win'), 'wspc.css still hides the windows that are not tiles (.hub-modern .win)');

function render(state) {
  const chrome = new El('div'), desktop = new El('div');
  chrome.id = 'chrome';
  w.document.body.className = 'hub-modern';
  w.document.body.children = []; w.document.body.append(desktop, chrome);
  Object.assign(WM, { hub: 'modern', chrome, desktop, homeEl: null, prefs: {}, hooks: {}, moPanel: null, moHid: { now: false, dock: false },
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

const css = fs.readFileSync(path.join(WEB, 'wspc.css'), 'utf8');
assert.ok(/\.mo-now-hidden \.mo-now \{[^}]*translateY\(/.test(css) && /\.mo-dock-hidden \.mo-dock \{[^}]*translateY\(/.test(css), 'both panels slide when hidden');
console.log('all modern hub tests passed');
