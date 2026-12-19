/* wspc-web: ICT-UI — Interactive Clickable UI, the flat dashboard's text-mode UI
 * A mode of the flat dashboard hub (prefs.dashboard.ictui = { on, theme, mode }; WM.fdIct, WM.setDashIct): every
 * wspc-web and wspc-sliss app is shown as a text-mode UI (ictui.css, body.ict-ui) in the text-mode version of an sboard
 * colour preset (shared/ui.js — the built-in presets and the server's custom ones), dark, light or following the system.
 * The UI is still worked with the mouse; pictures and drawn areas (canvas, SVG, video, framed pages) show inline as they
 * are. While it is on the flat dashboard's look rests (WM.dashLook: flat) and comes back when it is off. The web desktop
 * hub (the main hub) and the modern dashboard don't support it: body.ict-ui is only ever on the flat dashboard.
 *
 * The text-mode version of a preset: a handful of solid colours, as a terminal has — the background, a panel and a field
 * step of it, the text, a dim text (also the lines), the accent with the text that reads on it (reverse video for what is
 * selected or chosen), a highlight bar for what is under the pointer, and the point colour for warnings. Editors take
 * the preset's editor scheme (SBUI.editorScheme), as the editor's own "sboard" schemes do.
 */
(function (root) {
  'use strict';
  const W = root.WSPC, { $, esc } = root.WM;
  const WM = root.WM;
  const SB = () => root.SBUI;
  const TOKENS = ['keyword', 'type', 'constant', 'builtin', 'string', 'number', 'comment', 'operator', 'punctuation', 'function', 'tag', 'attr', 'heading', 'emphasis', 'link', 'meta', 'variable'];

  /* ---------- colours (pure: also used by test/ictui.test.js) ---------- */
  const rgbOf = h => { const m = /^#?([0-9a-f]{6})/i.exec(h || ''); const n = m ? parseInt(m[1], 16) : 0; return [n >> 16 & 255, n >> 8 & 255, n & 255]; };
  const hex6 = h => '#' + rgbOf(h).map(c => c.toString(16).padStart(2, '0')).join('');
  const mix = (a, b, t) => '#' + rgbOf(a).map((c, k) => Math.round(c + (rgbOf(b)[k] - c) * t).toString(16).padStart(2, '0')).join('');
  /** the highlight bar under the pointer: the accent over the background, as far as the text still reads on it (4.5:1) */
  function hiBar(bg, fg, acc) {
    for (let t = 0.32; t > 0.02; t -= 0.02) { const c = mix(bg, acc, t); if (SB().contrast(fg, c) >= 4.5) return c; }
    return mix(bg, fg, 0.12);
  }
  /** the preset a key names (built-in or custom), else sboard */
  const keyOf = theme => SB().THEMES[theme] ? theme : 'sboard';
  /** the text-mode version of an sboard preset in a mode (dark | light | system) */
  function textPalette(theme, mode) {
    const S = SB(), key = keyOf(theme), p = S.palette(key, mode), ed = S.editorScheme(key, p.dark);
    const bg = hex6(p.bg), fg = hex6(p.fg), acc = hex6(p.accent);
    return {
      key, label: S.THEMES[key].label, dark: p.dark,
      bg, panel: hex6(p.surface), field: hex6(p.btn), fg, dim: hex6(p.mute), acc, accFg: hex6(p.accentFg), hi: hiBar(bg, fg, acc), pt: hex6(p.point), ed,
    };
  }
  /** the CSS variables ictui.css reads (put on body while ICT-UI is on) */
  function cssVars(t) {
    const v = {
      '--ict-bg': t.bg, '--ict-panel': t.panel, '--ict-field': t.field, '--ict-fg': t.fg, '--ict-dim': t.dim, '--ict-acc': t.acc, '--ict-acc-fg': t.accFg,
      '--ict-hi': t.hi, '--ict-pt': t.pt, '--ict-scheme': t.dark ? 'dark' : 'light',
      '--ict-ed-bg': t.ed.bg, '--ict-ed-fg': t.ed.fg, '--ict-ed-gut-bg': t.ed.gutBg, '--ict-ed-gut-fg': t.ed.gutFg, '--ict-ed-sel': t.ed.sel, '--ict-ed-caret': t.ed.caret, '--ict-ed-cur': t.ed.cur,
    };
    for (const k of TOKENS) v['--ict-tk-' + k] = t.ed[k];
    return v;
  }

  /* ---------- on the page ---------- */
  let set = null; // the variables on body now
  /** WM.hooks.ictApply (wm.js applyPrefs): the palette on body while ICT-UI is on, none otherwise */
  function apply(on) {
    const st = document.body.style;
    if (set) { for (const k of Object.keys(set)) st.removeProperty(k); set = null; }
    if (!on) return;
    const p = WM.dashPref().ictui;
    set = cssVars(textPalette(p.theme, p.mode));
    for (const k of Object.keys(set)) st.setProperty(k, set[k]);
    loadCustomThemes();
  }
  let customAt = 0;
  /** the server's custom sboard presets join the built-in ones (once a minute at most) */
  async function loadCustomThemes() {
    if (Date.now() - customAt < 60000 || !W || !W.api) return;
    customAt = Date.now();
    try {
      const l = await W.api('GET', '/api/themes');
      SB().setCustomThemes(l && l.presets || []);
      if (WM.fdIct() && SB().THEMES[WM.dashPref().ictui.theme]) { apply(true); WM.renderChrome(); }
    } catch (e) { /* the built-in presets stay */ }
  }
  if (SB() && SB().onSystemTheme) SB().onSystemTheme(() => { if (WM.fdIct() && WM.dashPref().ictui.mode === 'system') WM.applyPrefs(); });

  /* ---------- its settings: in the flat dashboard's settings panel (k 'fd') and settings app (k 'ds') ---------- */
  /** the switch, then (while it is on) the mode and the colour theme, by mood; appended to el */
  function section(el, k) {
    if (WM.hub !== 'dashboard') return; // the other hubs don't support ICT-UI
    loadCustomThemes();
    const d = WM.dashPref(), p = d.ictui, on = p.on;
    let box = el;
    const hint = t => $('p', k === 'ds' ? 'ds-hint' : 'fd-hint', esc(t));
    if (k === 'ds') { box = $('section', 'ds-sec ict-set'); box.append($('h3', '', esc(_t('ICT-UI 텍스트 모드')))); el.append(box); }
    else el.append($('div', 'dash-sec', `<span class="l">${esc(_t('ICT-UI 텍스트 모드'))}</span>`));
    const sw = $('button', 'fd-pro ict-switch' + (on ? ' on' : ''), `<span class="fd-sw" aria-hidden="true"><i></i></span><span class="l">${esc(on ? _t('ICT-UI 켜짐') : _t('ICT-UI 꺼짐'))}</span>`);
    sw.type = 'button'; sw.setAttribute('role', 'switch'); sw.setAttribute('aria-checked', on ? 'true' : 'false'); sw.setAttribute('aria-label', 'ICT-UI (Interactive Clickable UI)');
    sw.onclick = () => WM.setDashIct({ on: !on });
    box.append(sw, hint(_t('Interactive Clickable UI: 모든 앱을 sboard 색 테마의 텍스트 모드로 보여 줘요. 마우스로 그대로 누를 수 있고, 그림과 그려지는 영역은 그대로 보여요.')));
    if (!on) return;
    if (d.look !== 'flat') box.append(hint(_t('켜져 있는 동안에는 대시보드 테마가 쉬고, 끄면 돌아와요.')));
    // the mode: dark (the default), light, or the system's
    const md = $('div', k === 'ds' ? 'ds-seg' : 'fd-seg'); md.setAttribute('aria-label', _t('모드'));
    for (const [v, l] of [['dark', '☾ ' + _t('다크')], ['light', '☀ ' + _t('라이트')], ['system', '◑ ' + _t('시스템')]]) {
      const b = $('button', v === p.mode ? 'on' : '', esc(l)); b.type = 'button'; b.dataset.ictMode = v; b.setAttribute('aria-pressed', v === p.mode ? 'true' : 'false');
      b.onclick = () => WM.setDashIct({ mode: v }); md.append(b);
    }
    box.append(md);
    // the colour theme: every sboard preset, by mood, each tile a sample of its text-mode version in the chosen mode
    const cur = keyOf(p.theme);
    for (const g of SB().themeGroups()) {
      if (!g.themes.length) continue;
      box.append($('div', 'ict-mood', esc(_t(g.ko))));
      const row = $('div', 'ict-themes'); row.setAttribute('role', 'radiogroup'); row.setAttribute('aria-label', _t(g.ko));
      for (const key of g.themes) {
        const t = textPalette(key, p.mode), mine = key === cur;
        const prev = `<span class="ict-prev" style="background:${t.bg};color:${t.fg}">A<b style="background:${t.acc};color:${t.accFg}">a</b><u style="background:${t.bg};color:${t.pt}">!</u></span>`;
        const b = $('button', 'ict-tile' + (mine ? ' on' : ''), prev + `<span class="l">${esc(t.label)}</span>`);
        b.type = 'button'; b.dataset.ictTheme = key; b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', mine ? 'true' : 'false');
        b.title = t.label + (SB().THEMES[key].custom ? ' (' + _t('사용자 프리셋') + ')' : '');
        b.onclick = () => WM.setDashIct({ theme: key });
        row.append(b);
      }
      box.append(row);
    }
  }

  WM.hooks.ictApply = apply;
  if (W) W.ictui = { section, apply, textPalette, cssVars, hiBar, TOKENS };
})(window);
