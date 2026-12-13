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
  addEventListener(t, f) { (this.listeners[t] = this.listeners[t] || []).push(f); }
  removeEventListener() {}
  contains(o) { for (let x = o; x; x = x.parentNode) if (x === this) return true; return false; }
  all() { return this.children.flatMap(c => [c, ...c.all()]); }
  querySelectorAll(sel) { const cls = sel.replace(/^\./, '').split('.'); return this.all().filter(e => cls.every(c => e.classList.contains(c))); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  closest(sel) { for (let x = this; x; x = x.parentNode) if (x.querySelectorAll && sel.replace(/^\./, '').split('.').every(c => x.classList.contains(c))) return x; return null; }
  matches() { return false; }
  getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; }
  focus() {}
}
function makeWindow() {
  const html = new El('html'), body = new El('body'); html.append(body);
  const document = { body, documentElement: html, createElement: t => new El(t), getElementById: () => null, addEventListener() {}, removeEventListener() {}, activeElement: body };
  const win = { document, innerWidth: 1280, innerHeight: 800, addEventListener() {}, removeEventListener() {}, setTimeout: () => 0, clearTimeout() {},
    setInterval: () => 0, clearInterval() {}, requestAnimationFrame: f => 0, matchMedia: () => ({ matches: false, addEventListener() {} }),
    localStorage: { getItem: () => null, setItem() {} }, console, Date, Math, JSON, Object, Array, String, Map, Set, Promise };
  win.window = win; win.self = win;
  return win;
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
  Object.assign(WM, { hub: 'modern', chrome, desktop, homeEl: null, prefs: {}, hooks: {}, moPanel: null, moNowHid: false, moNowGrown: false,
    tileLayout() {}, tileSplitters() {}, tileFind: x => x === state.cur, moNowWatch() {} }, state.wm);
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
console.log('all modern hub tests passed');
