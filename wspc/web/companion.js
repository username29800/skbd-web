/* wspc-web: the odcs-web companion in the workspace (odcs/web/ui.js). One store per page follows the workspace in
 * use; every place shows the same companion:
 *   - the modern hub's now panel, right end (WM.hooks.nowCompanionEnd; prefs.modern.companionNow)
 *   - the modern hub's dash panel, top or bottom (WM.hooks.dashCompanion; prefs.modern.companionDash)
 *   - a grid-desktop widget (WM.hooks.companionWidget; shared/desktop.js WIDGETS.companion)
 *   - its own window (W.apps.companion; the "Companion" launcher) — the setup and the settings live there and on
 *     the page /odcs (/<instance>/odcs)
 * and the companion debug panel (odcs/web/debug.js), a separate app on the same store: W.apps.companionDebug (the
 * "Companion debug" launcher) and the page /odcs/debug (/<instance>/odcs/debug) */
(function () {
  'use strict';
  if (!window.SBOdcsUI || !window.WSPC) return;
  const W = window.WSPC, UI = window.SBOdcsUI;
  const S = W.odcs = UI.store({ ws: () => W.ws, call: (m, p, b) => W.api(m, p, b) });
  const opts = mode => ({ mode, toast: m => W.toast(m, 4000), openFull: () => W.apps.companion() });
  let win = null;
  W.apps.companion = function () {
    if (win && WM.wins.includes(win)) { WM.focus(win); return win; }
    win = WM.open({ title: _t('컴패니언'), icon: '✦', width: 760, height: 620 });
    win.body.classList.add('odcs-wspc-win');
    const v = UI.mount(win.body, S, opts('full'));
    const prev = win.onClose;
    win.onClose = () => { if (prev && prev() === false) return false; v.destroy(); win = null; };
    return win;
  };
  let dbg = null;
  W.apps.companionDebug = function () {
    if (!window.SBOdcsDebug) return null;
    if (dbg && WM.wins.includes(dbg)) { WM.focus(dbg); return dbg; }
    dbg = WM.open({ title: _t('컴패니언 디버그'), icon: '🛠', width: 820, height: 680 });
    dbg.body.classList.add('odcs-wspc-win');
    const v = window.SBOdcsDebug.mount(dbg.body, S, { toast: m => W.toast(m, 4000) });
    const prev = dbg.onClose;
    dbg.onClose = () => { if (prev && prev() === false) return false; v.destroy(); dbg = null; };
    return dbg;
  };
  WM.hooks.nowCompanionEnd = el => { UI.mount(el, S, opts('now')); };
  WM.hooks.dashCompanion = el => { UI.mount(el, S, opts('dash')); };
  WM.hooks.companionWidget = el => { UI.mount(el, S, opts('widget')); };
  // another workspace: the companion of that one (each workspace keeps its own in its odcs folder)
  const use = W.useWorkspace;
  W.useWorkspace = async function (id) { const r = await use.apply(this, arguments); if (S.ws !== W.ws) { S.data = null; S.unread = 0; S.load(); } return r; };
})();
