// Colour themes: the pad / display palettes (shared/ui.js) and the wspc-web editor schemes (wspc/web/syntax.js).
'use strict';
const assert = require('assert');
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

// pad / display: every theme has both modes, the dark flag matches the mode, and text stays readable
assert.deepStrictEqual(UI.THEME_MODES, ['dark', 'light', 'system']);
assert.ok(Object.keys(UI.THEMES).length >= 8);
for (const name of Object.keys(UI.THEMES)) {
  for (const mode of ['dark', 'light']) {
    const p = UI.palette(name, mode);
    assert.strictEqual(p.name, name); assert.strictEqual(p.mode, mode); assert.strictEqual(p.dark, mode === 'dark');
    for (const k of ['bg', 'surface', 'btn', 'fg', 'mute', 'line', 'accent', 'accentFg', 'sess', 'warn', 'paper', 'trail', 'btnLine', 'on', 'hiLine'])
      assert.ok(hex.test(p[k]), `${name} ${mode} ${k}: ${p[k]}`);
    const lbl = `${name} ${mode}`;
    assert.ok(contrast(p.fg, p.surface) >= 7, `${lbl}: menu text`);
    assert.ok(contrast(p.fg, p.bg) >= 7, `${lbl}: page text`);
    assert.ok(contrast(p.mute, p.surface) >= 3, `${lbl}: muted text`);
    assert.ok(contrast(p.accentFg, p.accent) >= 3, `${lbl}: text on the accent (active tiles, hot buttons)`);
    assert.ok(contrast(p.trail, p.paper) >= 7, `${lbl}: pen trail on the paper`);
    assert.ok(lum(p.paper) > 0.8, `${lbl}: the paper stays light (ink is dark)`);
    assert.strictEqual(lum(p.bg) < 0.2, mode === 'dark', `${lbl}: background matches the mode`);
    const css = UI.themeCss(p);
    for (const k of ['--bg', '--fg', '--btn', '--btn-hi', '--panel', '--toast']) assert.ok(css[k], `${lbl} ${k}`);
  }
}
// unknown names / modes fall back; 'system' resolves to a concrete mode (no matchMedia in node: dark)
assert.strictEqual(UI.palette('nope', 'light').name, 'sboard');
assert.strictEqual(UI.palette('nord', 'bogus').mode, 'dark');
assert.strictEqual(UI.palette('nord', 'system').dark, true);
assert.strictEqual(UI.setTheme('ocean', 'light'), UI.pal);
assert.strictEqual(UI.pal.name, 'ocean');
UI.setTheme('sboard', 'dark');
assert.strictEqual(UI.pal.bg, '#16181d', 'the default keeps the original pad colours');

// editor: every scheme colours every token in both modes, readably
const win = { WSPC: {} };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'wspc', 'web', 'syntax.js'), 'utf8'), { window: win });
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
console.log('themes: ok');
