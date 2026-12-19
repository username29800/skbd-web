// wspc-web ICT-UI (Interactive Clickable UI, wspc/web/ictui.js + ictui.css): node test/ictui.test.js
// The text-mode palettes of every sboard preset stay readable, every colour the stylesheet reads is set, the stylesheet
// only acts under body.hub-dash.ict-ui and leaves pictures and drawn areas alone, the page loads both files, and the
// settings section shows on the flat dashboard only.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const I18NENV = require('./i18n-env');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
let n = 0;
const ok = msg => { n++; console.log('ok ' + msg); };

// --- a small stand-in DOM, enough for the settings section --------------------------------------------------------
class El {
  constructor(tag, cls, html) { this.tag = tag; this.className = cls || ''; this.innerHTML = html || ''; this.children = []; this.attrs = {}; this.dataset = {}; this.style = {}; }
  append(...xs) { for (const x of xs) if (typeof x !== 'string') this.children.push(x); }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  all() { return this.children.flatMap(c => [c, ...c.all()]); }
  find(cls) { return this.all().filter(e => e.className.split(/\s+/).includes(cls)); }
}
const props = {};
const body = { style: { setProperty: (k, v) => { props[k] = v; }, removeProperty: k => { delete props[k]; } } };
const ctx = Object.assign({ console, Date, Math, JSON, Object, Array, String, Promise, document: { body }, matchMedia: () => ({ matches: false, addEventListener() {} }) }, I18NENV.ctx());
ctx.self = ctx; ctx.window = ctx; ctx.globalThis = ctx;
vm.createContext(ctx);
vm.runInContext(read('shared/ui.js'), ctx);
const prefs = { dashboard: {} };
const calls = [];
ctx.WM = {
  $: (t, c, h) => new El(t, c, h), esc: s => String(s), hub: 'dashboard', hooks: {},
  dashPref() { const d = Object.assign({ look: 'flat' }, prefs.dashboard); d.ictui = Object.assign({ on: false, theme: 'sboard', mode: 'dark' }, d.ictui); return d; },
  fdIct() { return this.hub === 'dashboard' && this.dashPref().ictui.on; },
  setDashIct(p) { calls.push(p); prefs.dashboard.ictui = Object.assign({}, this.dashPref().ictui, p); },
  applyPrefs() {}, renderChrome() {},
};
ctx.WSPC = { api: async () => ({ presets: [] }) };
vm.runInContext(read('wspc/web/ictui.js'), ctx);
const I = ctx.WSPC.ictui, S = ctx.SBUI;
assert.ok(I && typeof I.section === 'function' && ctx.WM.hooks.ictApply === I.apply, 'ictui.js: W.ictui and WM.hooks.ictApply');

// --- every preset's text-mode version reads, in both modes ---------------------------------------------------------
const C = S.contrast, hex = /^#[0-9a-f]{6}$/;
const keys = Object.keys(S.THEMES);
assert.ok(keys.length >= 15, 'the built-in presets');
for (const k of keys) for (const mode of ['dark', 'light']) {
  const t = I.textPalette(k, mode), at = `${k} ${mode}`;
  assert.strictEqual(t.key, k, at);
  assert.strictEqual(t.dark, mode === 'dark', at);
  for (const f of ['bg', 'panel', 'field', 'fg', 'dim', 'acc', 'accFg', 'hi', 'pt']) assert.ok(hex.test(t[f]), `${at}: ${f} is a solid colour (${t[f]})`);
  assert.ok(C(t.fg, t.bg) >= 4.5, `${at}: text on the background`);
  assert.ok(C(t.fg, t.panel) >= 4.5 && C(t.fg, t.field) >= 4.5, `${at}: text on panels and fields`);
  assert.ok(C(t.fg, t.hi) >= 4.5, `${at}: text on the highlight bar`);
  assert.ok(C(t.accFg, t.acc) >= 3, `${at}: reverse video`);
  assert.ok(C(t.dim, t.bg) >= 3, `${at}: dim text and lines`);
  assert.ok(C(t.pt, t.bg) >= 3, `${at}: warnings`);
}
assert.strictEqual(I.textPalette('no-such', 'dark').key, 'sboard', 'an unknown preset is sboard');
ok(`${keys.length} presets × 2 modes: solid, readable text-mode palettes`);

// --- the stylesheet reads only colours that are set -----------------------------------------------------------------
const css = read('wspc/web/ictui.css');
const vars = I.cssVars(I.textPalette('sboard', 'dark'));
const used = new Set([...css.matchAll(/var\((--ict-[a-z0-9-]+)/g)].map(m => m[1]));
const own = new Set([...css.matchAll(/(--ict-[a-z0-9-]+)\s*:/g)].map(m => m[1])); // set in the stylesheet itself (font, size)
for (const v of used) assert.ok(v in vars || own.has(v), `${v} is set`);
for (const t of I.TOKENS) assert.ok(css.includes(`--tk-${t}: var(--ict-tk-${t}) !important`), `the editor token ${t} follows the preset`);
ok(`${used.size} colours used by ictui.css, all set by ictui.js`);

// --- the stylesheet acts only under body.hub-dash.ict-ui, apart from its own settings tiles ---------------------------
const rules = css.replace(/\/\*[^]*?\*\//g, '').split('}').map(r => r.split('{')[0].trim()).filter(Boolean);
for (const sel of rules) for (const one of sel.split(/,(?![^(]*\))/).map(x => x.trim())) {
  assert.ok(one.startsWith('body.hub-dash.ict-ui') || /^\.ict-(themes|mood|tile|prev)\b/.test(one), `scoped: ${one}`);
}
const generic = css.slice(css.indexOf('body.hub-dash.ict-ui :where(*:not('), css.indexOf('{', css.indexOf('body.hub-dash.ict-ui :where(*:not(')));
for (const m of ['svg', 'svg *', 'img', 'canvas', 'video', 'iframe', 'picture', 'object', 'embed', '.ed *', '.witmed *', '[style*="background"]']) assert.ok(generic.includes(m), `pictures and drawn areas stay as they are: ${m}`);
ok(`${rules.length} rules, all scoped; pictures, canvases, SVG, video, frames and inline backgrounds are left alone`);

// --- the apps' own colour variables yield, and an embedded wspc-sliss component covers what is under it ---------------
// An app sets its variables on an element of its own (the editor window's --ed-* inline, sliss's .sliss-t-<k> class with
// its --sl-*): a value set on body alone would lose to those, so the mapping is on every element.
const ruleOf = sel => { const i = css.indexOf(sel + ' {'); assert.ok(i >= 0, 'rule ' + sel); return css.slice(i, css.indexOf('}', i)); };
const mapping = ruleOf('body.hub-dash.ict-ui, body.hub-dash.ict-ui *');
for (const v of ['--ed-bg', '--ed-fg', '--tk-keyword', '--sl-bg', '--sl-fg', '--sl-sel', '--sl-field', '--sl-line', '--sl-shade', '--dash-acc']) assert.ok(new RegExp(v + ': [^;]*!important').test(mapping), `${v} is mapped on every element`);
assert.ok(!/--(ed|tk|sl)-[a-z-]+:/.test(ruleOf('body.hub-dash.ict-ui')), 'and not on body alone');
// the generic rule makes backgrounds transparent: an embedded card (sliss.js mount: .sliss-card over the host window's
// body, .sliss-inline drawn into an element) and the list's sticky header row must be opaque again, or the app under
// them shows through
const opaque = ruleOf('body.hub-dash.ict-ui :is(.sliss-card, .sliss-inline, .sliss-grid th)');
assert.ok(/background: var\(--ict-bg\) !important/.test(opaque), 'embedded sliss cards and the list header are opaque');
assert.ok(css.indexOf(opaque) > css.indexOf('body.hub-dash.ict-ui :where(*:not('), 'after the generic rule');
assert.ok(/background: var\(--sl-shade\) !important/.test(ruleOf('body.hub-dash.ict-ui .sliss-center')), 'a centred card dims what is behind it');
ok('the editor\'s and wspc-sliss\'s own colours follow the preset; embedded sliss components are opaque');

// --- the page loads both files, after the dashboard code ----------------------------------------------------------------
const html = read('wspc/web/index.html');
assert.ok(html.indexOf('/wspc/web/ictui.css') > html.indexOf('/wspc/web/wspc.css'), 'ictui.css after wspc.css');
assert.ok(html.indexOf('/wspc/web/ictui.js') > html.indexOf('/wspc/web/desk.js') && html.indexOf('/wspc/web/ictui.js') > html.indexOf('/wspc/web/sliss.js'), 'ictui.js after desk.js and sliss.js');
const desk = read('wspc/web/desk.js');
assert.strictEqual((desk.match(/W\.ictui\.section\((body|el), '(ds|fd)'\)/g) || []).length, 2, 'the settings app and the settings panel both show the section');
ok('wspc-web loads ICT-UI; both settings places show it');

// --- the palette goes on body while it is on, and off again --------------------------------------------------------------
I.apply(false);
assert.ok(!Object.keys(props).length, 'off: nothing on body');
prefs.dashboard.ictui = { on: true, theme: 'forest', mode: 'light' };
I.apply(true);
assert.strictEqual(props['--ict-bg'], I.textPalette('forest', 'light').bg, 'on: the chosen preset in the chosen mode');
assert.strictEqual(props['--ict-scheme'], 'light');
I.apply(false);
assert.ok(!Object.keys(props).length, 'and taken off');
ok('the palette on body follows the switch');

// --- the settings section ---------------------------------------------------------------------------------------------
prefs.dashboard = { look: 'metal' };
let el = new El('div');
I.section(el, 'fd');
let sw = el.find('ict-switch')[0];
assert.ok(sw && sw.attrs['aria-checked'] === 'false' && !el.find('ict-tile').length, 'off: just the switch');
sw.onclick();
assert.deepStrictEqual(JSON.parse(JSON.stringify(calls.pop())), { on: true }, 'the switch turns it on');
el = new El('div');
I.section(el, 'ds');
const box = el.find('ict-set')[0];
assert.ok(box && box.find('ict-switch')[0].attrs['aria-checked'] === 'true', 'the settings app: its own section');
const tiles = box.find('ict-tile');
assert.strictEqual(tiles.length, keys.length, 'a tile for every preset');
assert.ok(tiles.filter(t => t.attrs['aria-checked'] === 'true').length === 1 && tiles.find(t => t.attrs['aria-checked'] === 'true').dataset.ictTheme === 'sboard', 'the current one is marked');
assert.ok(tiles.every(t => /class="ict-prev" style="background:#[0-9a-f]{6}/.test(t.innerHTML)), 'each with its text-mode sample');
tiles.find(t => t.dataset.ictTheme === 'neon').onclick();
assert.deepStrictEqual(JSON.parse(JSON.stringify(calls.pop())), { theme: 'neon' }, 'a tile picks its preset');
const modes = box.all().filter(e => e.dataset.ictMode);
assert.deepStrictEqual(modes.map(m => m.dataset.ictMode), ['dark', 'light', 'system'], 'dark, light, system');
modes[2].onclick();
assert.deepStrictEqual(JSON.parse(JSON.stringify(calls.pop())), { mode: 'system' });
assert.ok(box.all().some(e => /대시보드 테마가 쉬고/.test(e.innerHTML)), 'it says the skeuomorphic look rests');
ctx.WM.hub = 'modern';
el = new El('div'); I.section(el, 'fd');
assert.strictEqual(el.children.length, 0, 'not on the modern hub');
ctx.WM.hub = 'desktop';
el = new El('div'); I.section(el, 'ds');
assert.strictEqual(el.children.length, 0, 'nor on the web desktop');
ok('the settings: a switch, the mode and every preset, on the flat dashboard only');

console.log(`ictui: ${n} tests passed`);
