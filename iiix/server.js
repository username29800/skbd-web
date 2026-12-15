/*
 * IIIX (Interactive Immersive Introduction eXperience) — server side. Mounted by server.js whether or not wspc-web is
 * on (the pad has it too). The model and the flow are in shared/iiix.js; the pages run iiix/web/host.js.
 *
 *   GET  /iiix/api/state     the caller's IIIX state (root or the instance named by X-SB-Instance, as every API):
 *                            { enabled, root, inst, wspc, sessionMode, firstVisit, seen, asked, disabled }
 *   POST /iiix/api/state     a change, any of: { firstVisit: true } { seen: { prod, paradigm } }
 *                            { asked: { feature, answer: watch | tutorial | skip } } { disabled: bool } { reset: true }
 *                            An instance changes only its own state. "disabled" (IIIX off for this instance) is the
 *                            workspace settings' switch, so it is accepted only while wspc-web is on (409 otherwise).
 *   GET  /iiix/stage         the stage page: the separate context that plays intros and presentations, embedded by the
 *                            app pages in a sandboxed frame (?prod=<production>&p=intro|presentation&lang=<lang>)
 *   GET  /iiix/web/<f>.js|css  the stage's and the host's scripts and styles
 *
 * State: <data>/iiix/<root|code>.json; dropped when the instance ends (drop()). SB_IIIX=0 (off / false / no) turns the
 * automatic runs off for the whole server (enabled: false) — the IIIX menu still plays everything on request; the
 * screenshot script (about/make-shots.js) and throwaway servers use it.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const M = require('../shared/iiix.js');

module.exports = function mountIiix(ctx) {
  const { route, send, html, readJSONBody, readJSON, writeAtomic, unlinkQuiet, SBError, actorOf, sessionOn, DATA, ROOT, WSPC } = ctx;
  const DIR = path.join(DATA, 'iiix');
  fs.mkdirSync(DIR, { recursive: true });
  const WEB = path.join(ROOT, 'iiix', 'web');
  const ENABLED = !/^(0|false|off|no)$/i.test(process.env.SB_IIIX || '');
  const who = a => a.inst || 'root';
  const file = w => path.join(DIR, w + '.json');
  const load = w => Object.assign(M.emptyState(), readJSON(file(w), {}) || {});
  const view = (a, s) => ({ enabled: ENABLED, root: !a.inst, inst: a.inst || null, wspc: !!WSPC, sessionMode: !!sessionOn(),
    firstVisit: s.firstVisit || null, seen: s.seen || {}, asked: s.asked || {}, disabled: !!s.disabled });

  route('GET', /^\/iiix\/api\/state$/, (req, res) => {
    const a = actorOf(req, null);
    send(res, 200, view(a, load(who(a))));
  });
  route('POST', /^\/iiix\/api\/state$/, async (req, res) => {
    const b = await readJSONBody(req), a = actorOf(req, b);
    if (b.disabled != null && !WSPC) throw new SBError('IIIX is switched off in the workspace settings: start the server with wspc-web (--wspc)', 'conflict');
    let next;
    try { next = M.applyChange(load(who(a)), b); } catch (e) { throw new SBError(e.message); }
    writeAtomic(file(who(a)), JSON.stringify(next));
    send(res, 200, view(a, next));
  });

  /* the stage page and the static files (public, like the about pages: they hold nothing of any instance) */
  route('GET', /^\/iiix\/stage\/?$/, (req, res) => {
    fs.readFile(path.join(WEB, 'stage.html'), 'utf8', (err, page) => err ? send(res, 404, 'not found') : html(res, 200, page));
  });
  const TYPES = { js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8' };
  route('GET', /^\/iiix\/web\/([a-z-]+)\.(js|css)$/, (req, res, m) => {
    fs.readFile(path.join(WEB, `${m[1]}.${m[2]}`), 'utf8', (err, data) => err ? send(res, 404, 'not found') : send(res, 200, data, TYPES[m[2]]));
  });

  return {
    /** an instance ended: its IIIX state goes with it */
    drop: code => unlinkQuiet(file(code)),
  };
};
