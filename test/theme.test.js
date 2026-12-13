// Colour themes: the pad / display palettes (shared/ui.js) and the wspc-web editor schemes (wspc/web/syntax.js).
'use strict';
const assert = require('assert');
const I18NENV = require('./i18n-env');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

require('../shared/core.js');
require('../shared/ui.js');
const UI = globalThis.SBUI;

const hex = /^#[0-9a-f]{6}$/;
const lum = h => {
  const c = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

// pad / display: a preset is accent + accent effect + secondary + point colour, grouped by mood
assert.deepStrictEqual(UI.THEME_MODES, ['dark', 'light', 'system']);
assert.deepStrictEqual(UI.MOODS.map(m => m.id), ['warm', 'cool', 'creative', 'calm', 'clean']);
assert.deepStrictEqual(UI.MOODS.map(m => m.ko), ['따뜻함', '시원함', '창작과 열정', '차분한 집중', '정갈함']);
assert.deepStrictEqual(Object.keys(UI.ALTERS), ['flat', 'lift', 'deep', 'glow', 'shift', 'soft']);
const builtin = Object.keys(UI.THEMES);
for (const k of ['sboard', 'ocean', 'forest', 'ember', 'dusk', 'solarized', 'nord', 'mono']) assert.ok(UI.THEMES[k], 'earlier preset kept: ' + k);
for (const g of UI.themeGroups()) assert.ok(g.themes.length >= 3, `mood ${g.id} has presets`);
for (const k of builtin) {
  const t = UI.THEMES[k];
  assert.ok(t.builtin && !t.custom);
  assert.deepStrictEqual(Object.keys(UI.normTheme(t)), ['label', 'mood', 'accent', 'alter', 'secondary', 'point']);
}
// every effect is used by some built-in preset, and every one changes something
assert.deepStrictEqual([...new Set(builtin.map(k => UI.THEMES[k].alter))].sort(), Object.keys(UI.ALTERS).sort());

/** the palette checks; also run on odd custom colours below (text colours are pushed until readable) */
function checkPalette(p, lbl, mode) {
    for (const k of ['bg', 'surface', 'btn', 'fg', 'mute', 'line', 'accent', 'accent2', 'accentFg', 'sess', 'warn', 'paper', 'trail', 'btnLine', 'on', 'hiLine'])
      assert.ok(hex.test(p[k]), `${lbl} ${k}: ${p[k]}`);
    assert.ok(contrast(p.fg, p.surface) >= 7, `${lbl}: menu text`);
    assert.ok(contrast(p.fg, p.bg) >= 7, `${lbl}: page text`);
    assert.ok(contrast(p.mute, p.surface) >= 3, `${lbl}: muted text`);
    assert.ok(contrast(p.accentFg, p.accent) >= 3 && contrast(p.accentFg, p.accent2) >= 3, `${lbl}: text on the accent (active tiles, hot buttons)`);
    assert.ok(contrast(p.sess, p.surface) >= 4.5, `${lbl}: session text (secondary)`);
    assert.ok(contrast(p.warn, p.surface) >= 3 && contrast(p.point, p.bg) >= 3, `${lbl}: pending mark (point)`);
    assert.ok(contrast(p.fg, p.btn) >= 7 && contrast(p.mute, p.btn) >= 3, `${lbl}: text on buttons and idle tiles (secondary steps)`);
    assert.ok(contrast(p.trail, p.paper) >= 7, `${lbl}: pen trail on the paper`);
    assert.ok(lum(p.paper) > 0.8, `${lbl}: the paper stays light (ink is dark)`);
    assert.strictEqual(lum(p.bg) < 0.2, mode === 'dark', `${lbl}: background matches the mode`);
    const css = UI.themeCss(p);
    for (const k of ['--bg', '--fg', '--btn', '--btn-hi', '--btn-hi-bg', '--hi-glow', '--point', '--panel', '--toast']) assert.ok(css[k], `${lbl} ${k}`);
}
for (const name of builtin) {
  for (const mode of ['dark', 'light']) {
    const p = UI.palette(name, mode);
    assert.strictEqual(p.name, name); assert.strictEqual(p.mode, mode); assert.strictEqual(p.dark, mode === 'dark');
    assert.strictEqual(p.label, UI.THEMES[name].label); assert.strictEqual(p.mood, UI.THEMES[name].mood);
    checkPalette(p, `${name} ${mode}`, mode);
  }
}
// the accent effects: gradient stops, halo
const fx = a => UI.palette({ label: 'fx', mood: 'cool', accent: '#3d6df2', alter: a, secondary: '#5b6b8c', point: '#ffb84d' }, 'dark');
assert.strictEqual(fx('flat').accent2, fx('flat').accent); assert.strictEqual(fx('flat').glow, '');
assert.ok(fx('lift').accent2 !== fx('lift').accent && UI.themeCss(fx('lift'))['--btn-hi-bg'].startsWith('linear-gradient(180deg'));
assert.ok(UI.themeCss(fx('shift'))['--btn-hi-bg'].startsWith('linear-gradient(135deg'));
assert.ok(fx('glow').glow.startsWith('rgba(') && UI.themeCss(fx('glow'))['--hi-glow'] !== 'none');
assert.strictEqual(UI.themeCss(fx('flat'))['--hi-glow'], 'none');
assert.ok(lum(fx('deep').accent2) < lum(fx('deep').accent));

// colour roles: accent = main theme colour, secondary = background and supporting colour, point = emphasis colour
const META = ['name', 'label', 'mood', 'alter', 'mode', 'dark'];
const roleKeys = [].concat(...Object.values(UI.THEME_ROLES));
assert.deepStrictEqual(Object.keys(UI.THEME_ROLES), ['accent', 'secondary', 'point']);
assert.strictEqual(new Set(roleKeys).size, roleKeys.length, 'a palette colour has one role');
assert.deepStrictEqual(Object.keys(UI.palette('sboard', 'dark')).filter(k => !META.includes(k)).sort(), roleKeys.slice().sort(), 'every palette colour has a role');
const base = { label: 'r', mood: 'calm', accent: '#3d6df2', alter: 'flat', secondary: '#5b6b8c', point: '#ffb84d' };
const changed = (a, b) => Object.keys(a).filter(k => !META.includes(k) && a[k] !== b[k]);
for (const mode of ['dark', 'light']) {
  const p0 = UI.palette(base, mode);
  // changing one colour changes only the palette colours of its role
  for (const [role, k, v] of [['accent', 'accent', '#e0368a'], ['point', 'point', '#22d3ee']]) {
    const d = changed(p0, UI.palette(Object.assign({}, base, { [k]: v }), mode));
    assert.ok(d.length && d.every(x => UI.THEME_ROLES[role].includes(x)), `${mode}: ${k} only changes ${role} colours (${d})`);
  }
  const d = changed(p0, UI.palette(Object.assign({}, base, { secondary: '#8f6248' }), mode));
  for (const k of UI.THEME_ROLES.secondary.filter(x => x !== 'shadow')) assert.ok(d.includes(k), `${mode}: secondary decides ${k}`);
  // the secondary colour is the background: its hue shows in the page, menu screen, panels and buttons
  for (const [sec, ch] of [['#c03030', 0], ['#2f9e3f', 1], ['#3060c0', 2]]) {
    const p = UI.palette(Object.assign({}, base, { secondary: sec }), mode);
    for (const k of ['bg', 'surface', 'btn', 'menuBg', 'line']) {
      const c = [1, 3, 5].map(i => parseInt(p[k].slice(i, i + 2), 16));
      assert.ok(c[ch] > c[(ch + 1) % 3] && c[ch] > c[(ch + 2) % 3], `${mode} ${sec}: ${k} ${p[k]} carries the secondary hue`);
    }
    assert.ok(mode === 'dark' ? lum(p.surface) < lum(p.bg) && lum(p.bg) < lum(p.btn) : lum(p.surface) > lum(p.bg) && lum(p.bg) > lum(p.btn), `${mode}: background steps`);
  }
  // accent: the main colour on active parts; point: emphasis, readable where it is used
  const css = UI.themeCss(p0);
  assert.strictEqual(css['--btn-hi'], p0.accent); assert.strictEqual(css['--ring'], p0.hiLine);
  assert.strictEqual(css['--bg'], p0.bg); assert.strictEqual(css['--point'], p0.point); assert.strictEqual(css['--warn'], p0.point);
  assert.ok(contrast(p0.point, p0.toast.slice(0, 7)) >= 3 && contrast(p0.point, p0.menuBg) >= 3, `${mode}: point on toasts and panels`);
  assert.ok(contrast(p0.pointOnPaper, p0.paper) >= 3, `${mode}: point on the paper (display labels)`);
}

// custom presets: checked, any colours still give readable palettes
const odd = [['#ffff00', '#ffffff', '#ffff66'], ['#000000', '#000000', '#111111'], ['#7f7f7f', '#ff00ff', '#00ff00'], ['#ffffff', '#00ffff', '#000000']];
for (const [accent, secondary, point] of odd) for (const alter of Object.keys(UI.ALTERS)) for (const mode of ['dark', 'light'])
  checkPalette(UI.palette({ label: 'odd', mood: 'clean', accent, alter, secondary, point }, mode), `odd ${accent}/${secondary}/${point} ${alter} ${mode}`, mode);
assert.deepStrictEqual(UI.normTheme({ label: '  My  theme ', mood: 'warm', accent: '#ABC', secondary: 'ff8800', point: '#123456' }),
  { label: 'My theme', mood: 'warm', accent: '#aabbcc', alter: 'flat', secondary: '#ff8800', point: '#123456' });
for (const bad of [{}, { label: '', mood: 'warm', accent: '#000000', secondary: '#000000', point: '#000000' },
  { label: 'x', mood: 'hot', accent: '#000000', secondary: '#000000', point: '#000000' },
  { label: 'x', mood: 'warm', accent: 'red', secondary: '#000000', point: '#000000' },
  { label: 'x', mood: 'warm', alter: 'sparkle', accent: '#000000', secondary: '#000000', point: '#000000' },
  { label: 'x'.repeat(25), mood: 'warm', accent: '#000000', secondary: '#000000', point: '#000000' }]) assert.throws(() => UI.normTheme(bad));
UI.setCustomThemes([{ id: 'my-a', label: 'Mine', mood: 'warm', accent: '#ff0000', alter: 'glow', secondary: '#884400', point: '#00ffaa', creator: 'kiwi1234' },
  { id: 'sboard', label: 'clash', mood: 'warm', accent: '#ff0000', secondary: '#884400', point: '#00ffaa' }, // built-in names stay
  { id: 'my-bad', label: 'bad', mood: 'nope', accent: '#ff0000', secondary: '#884400', point: '#00ffaa' }]);
assert.ok(UI.THEMES['my-a'].custom); assert.strictEqual(UI.THEMES['my-a'].creator, 'kiwi1234');
assert.ok(!UI.THEMES['my-bad']); assert.strictEqual(UI.THEMES.sboard.label, 'sboard');
assert.deepStrictEqual(UI.themeGroups().find(g => g.id === 'warm').themes.slice(-1), ['my-a'], 'custom presets come after the built-in ones of their mood');
assert.strictEqual(UI.palette('my-a', 'light').name, 'my-a');
UI.setCustomThemes([]);
assert.ok(!UI.THEMES['my-a']); assert.strictEqual(UI.palette('my-a', 'dark').name, 'sboard', 'a deleted preset falls back');
assert.strictEqual(UI.palette({ key: 'preview', label: 'p', mood: 'calm', accent: '#336699', secondary: '#557788', point: '#cc8833' }, 'dark').name, 'preview');
// unknown names / modes fall back; 'system' resolves to a concrete mode (no matchMedia in node: dark)
assert.strictEqual(UI.palette('nope', 'light').name, 'sboard');
assert.strictEqual(UI.palette('nord', 'bogus').mode, 'dark');
assert.strictEqual(UI.palette('nord', 'system').dark, true);
assert.strictEqual(UI.setTheme('ocean', 'light'), UI.pal);
assert.strictEqual(UI.pal.name, 'ocean');
UI.setTheme('sboard', 'dark');
assert.strictEqual(UI.pal.accent, '#3d6df2', 'the default keeps the sboard blue');

// editor: every scheme colours every token in both modes, readably
const win = { WSPC: {} };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'wspc', 'web', 'syntax.js'), 'utf8'), Object.assign({ window: win }, I18NENV.ctx()));
const S = win.WSPC.Syntax;
for (const name of Object.keys(S.THEMES)) {
  for (const dark of [false, true]) {
    const v = S.themeVars(name, dark), lbl = `editor ${name} ${dark ? 'dark' : 'light'}`;
    assert.ok(contrast(v['--ed-fg'], v['--ed-bg']) >= 4.5, `${lbl}: text`);
    assert.strictEqual(lum(v['--ed-bg']) < 0.2, dark, `${lbl}: background matches the mode`);
    for (const t of S.TOKENS) {
      if (t === 'comment' || t === 'meta' || t === 'punctuation') continue; // dimmed on purpose
      assert.ok(contrast(v['--tk-' + t], v['--ed-bg']) >= 3, `${lbl}: ${t} ${v['--tk-' + t]} (${contrast(v['--tk-' + t], v['--ed-bg']).toFixed(2)})`);
    }
  }
}

// sboard presets in the editor (opt-in "sb:<preset>"): readable like the editor's own schemes, roles kept
const win2 = { WSPC: {}, SBUI: UI };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'wspc', 'web', 'syntax.js'), 'utf8'), Object.assign({ window: win2 }, I18NENV.ctx()));
const S2 = win2.WSPC.Syntax;
assert.strictEqual(S2.sboardKey('sb:neon'), 'neon'); assert.strictEqual(S2.sboardKey('neon'), null); assert.strictEqual(S2.sboardKey('sb:nope'), null);
assert.strictEqual(S2.themeLabel('sb:neon'), 'sboard · neon'); assert.strictEqual(S2.themeLabel('monokai'), 'Monokai');
assert.deepStrictEqual(S2.themeVars('sb:nope', true), S2.themeVars('paper', true), 'a missing sboard preset falls back to Paper');
assert.deepStrictEqual(S.themeVars('sb:neon', true), S.themeVars('paper', true), 'without SBUI (no sboard themes loaded): Paper');
for (const name of builtin) {
  for (const dark of [false, true]) {
    const v = S2.themeVars('sb:' + name, dark), lbl = `editor sb:${name} ${dark ? 'dark' : 'light'}`, p = UI.palette(name, dark ? 'dark' : 'light');
    assert.strictEqual(v['--ed-bg'], p.surface, `${lbl}: the secondary colour is the editor background`);
    assert.strictEqual(v['--ed-gut-bg'], p.bg, `${lbl}: gutter`);
    assert.ok(contrast(v['--ed-fg'], v['--ed-bg']) >= 7, `${lbl}: text`);
    assert.ok(contrast(v['--ed-gut-fg'], v['--ed-gut-bg']) >= 3, `${lbl}: line numbers`);
    assert.strictEqual(lum(v['--ed-bg']) < 0.2, dark, `${lbl}: background matches the mode`);
    for (const t of S2.TOKENS) assert.ok(contrast(v['--tk-' + t], v['--ed-bg']) >= (['comment', 'meta', 'punctuation'].includes(t) ? 3 : 4.5), `${lbl}: ${t}`);
  }
}
// roles: the accent colours the structure tokens, the point colours the literals
const edOf = d => UI.editorScheme(Object.assign({ label: 'e', mood: 'cool', accent: '#3d6df2', alter: 'flat', secondary: '#5b6b8c', point: '#ffb84d' }, d), true);
const e0 = edOf({}), diff = (a, b) => Object.keys(a).filter(k => a[k] !== b[k]).sort();
assert.deepStrictEqual(diff(e0, edOf({ point: '#22d3ee' })), ['attr', 'constant', 'emphasis', 'number', 'string', 'variable']);
const ea = diff(e0, edOf({ accent: '#e0368a' }));
for (const k of ['keyword', 'function', 'heading', 'tag', 'type', 'builtin', 'link', 'caret', 'sel']) assert.ok(ea.includes(k), 'accent decides ' + k);
assert.ok(!ea.some(k => ['number', 'string', 'constant', 'bg', 'gutBg', 'comment'].includes(k)), 'accent leaves literals and the background');
const es = diff(e0, edOf({ secondary: '#8f6248' }));
for (const k of ['bg', 'gutBg', 'comment', 'meta']) assert.ok(es.includes(k), 'secondary decides ' + k);
console.log('themes: ok');
