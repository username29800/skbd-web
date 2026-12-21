/*
 * gas2-mdl (greeter / authenticator screen service) — server side. Mounted by server.js on every server: the user's entry point to a session of the sboard solution and the authentication interface of the instances
 * protected by a password. Always on, for every instance (the root one included); it replaces the old plain login page.
 *
 *   gate(req, res, code)  the entry check of an app page (the pad /, /<code>; the display).
 *                         true = serve the page; false = the greeter was sent instead:
 *                           - the instance has a password and this browser is not logged in: the greeter with the
 *                             password form (401), as the old login page did, for every client;
 *                           - no password: the start screen (the greeter with a "start" button, 200), once per browser
 *                             session, only to a top-level page load of a browser (Sec-Fetch-Dest: document) — frames
 *                             (a pad in a frame), scripts and other clients go straight to the page.
 *   page(code, opts)      the greeter's HTML for an instance (null = root). opts: { purpose: 'display' | 'create', note,
 *                         entered (no password needed any more: a start button instead of the form), direct }
 *   GET  /gas2, /<code>/gas2      the greeter on request (a lock / start screen with a link to share); after the start or
 *                                 the login it goes to the instance's pad
 *   POST /gas2/api/start          { instance } "start" on a passwordless instance: sets the session cookie sb_go_<who>
 *                                 (no secret — it only says the start screen was passed); 401 when it has a password
 *   GET  /gas2/api/settings       the caller's greeter settings (X-SB-Instance, as every API)
 *   POST /gas2/api/settings       a change of the caller's own greeter: { mode, palette, message, tips } (any of them)
 *   GET  /gas2/web/<f>.js|css     the greeter's script and style (public)
 *   POST /gas2/api/setup          { password } the first root password, only while the root instance has none: sets it
 *                                 and logs this browser in as root (4 to 200 characters; 409 once a password exists)
 *
 * Root password first: while the root instance has no password (and SB_REQUIRE_ROOT_PW is not 0), setupGate() answers
 * every request before the routes do. Page loads get the greeter's setup form (403); the greeter's files, the shared
 * scripts it loads, /about and POST /gas2/api/setup go on to their routes; everything else is 403 with code "setup".
 *
 * Password attempts (POST /api/login, here from the password form) are limited in server.js (gas2/limit.js): two per
 * 10-second window. The greeter tells the person how long to wait and keeps the form off until then.
 *
 * Settings (<data>/gas2/<root|code>.json, dropped when the instance ends): the greeter's defaults for every browser —
 *   mode     'system' (default) | 'light' | 'dark' — the colour mode
 *   palette  an sboard colour theme preset (built-in or custom; default 'sboard') — the colours (the sboard style)
 *   message  a greeting line (at most 120 characters; empty = the greeting by time of day)
 *   tips     show the one-line tips (default true)
 * The person at the greeter can switch the colour theme and the dark mode with its buttons; that choice is kept in the browser
 * (localStorage 'sboard.gas2@<who>') and wins over the defaults.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const MODES = ['system', 'light', 'dark'];
const DEFAULTS = { mode: 'system', palette: 'sboard', message: '', tips: true };
const MSG_MAX = 120;
const PW_MIN = 4, PW_MAX = 200; // the first root password (setup)
/** what may answer while the root password is still to be set: the greeter's own files and setup, the about pages */
const SETUP_OPEN = [
  ['GET', /^\/gas2\/web\/[a-z-]+\.(js|css)$/],
  ['GET', /^\/shared\/(i18n|i18n-gas2|ui)\.js$/],
  ['GET', /^\/about(\/.*)?$/],
  ['POST', /^\/gas2\/api\/setup$/],
];

/** the stored settings with only the fields there are now (older files may still hold look and skin) */
function known(cur) {
  const out = Object.assign({}, DEFAULTS);
  for (const k of Object.keys(DEFAULTS)) if (cur && cur[k] != null) out[k] = cur[k];
  return out;
}
/** a settings change checked against the current settings; throws Error with the reason */
function applySettings(cur, b, themeExists) {
  const out = known(cur);
  if (b.mode != null) { if (!MODES.includes(b.mode)) throw new Error('mode is system, light or dark'); out.mode = b.mode; }
  if (b.palette != null) {
    if (typeof b.palette !== 'string' || !themeExists(b.palette)) throw new Error('no such sboard colour theme: ' + b.palette);
    out.palette = b.palette;
  }
  if (b.message != null) {
    if (typeof b.message !== 'string') throw new Error('message is a string');
    const m = b.message.replace(/[\x00-\x1f\x7f]+/g, ' ').trim();
    if (m.length > MSG_MAX) throw new Error(`message is at most ${MSG_MAX} characters`);
    out.message = m;
  }
  if (b.tips != null) { if (typeof b.tips !== 'boolean') throw new Error('tips is true or false'); out.tips = b.tips; }
  return out;
}

module.exports = function mountGas2(ctx) {
  const { route, send, html, readJSONBody, readJSON, writeAtomic, unlinkQuiet, SBError, actorOf, DATA, ROOT, instances,
    hasPassword, mayEnter, themeDef, themes, setupPending, setRootPassword } = ctx;
  const DIR = path.join(DATA, 'gas2');
  fs.mkdirSync(DIR, { recursive: true });
  const WEB = path.join(ROOT, 'gas2', 'web');
  const file = w => path.join(DIR, w + '.json');
  const load = w => known(readJSON(file(w), {}));
  const who = code => code || 'root';

  function cookies(req) {
    const out = {};
    for (const part of String(req.headers.cookie || '').split(';')) {
      const i = part.indexOf('='); if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
    }
    return out;
  }
  /** has this browser passed the start screen of a passwordless instance in this browser session? */
  const started = (req, code) => cookies(req)['sb_go_' + who(code)] === '1';
  /** a top-level page load of a browser (not a frame, a script or another kind of client) */
  const topLoad = req => String(req.headers['sec-fetch-dest'] || '').toLowerCase() === 'document';

  /** what the greeter needs to know, embedded in the page */
  function boot(code, opts) {
    const w = who(code), s = load(w), inst = code ? instances[code] : null;
    const def = themeDef ? themeDef(s.palette) : null;
    const here = code ? '/' + code : '';
    return {
      who: w, code: code || null, name: inst ? (inst.name || '') : '',
      locked: hasPassword(w), entered: !!opts.entered, purpose: opts.purpose || null, note: opts.note || null,
      direct: !!opts.direct, next: opts.next || (opts.direct ? here || '/' : null), pwMin: PW_MIN, pwMax: PW_MAX,
      settings: s, theme: def && def.custom ? def : null,
      themes: themes ? themes() : [],
    };
  }
  /** the greeter page (null = the root instance) */
  function page(code, opts) {
    opts = opts || {};
    const data = JSON.stringify(boot(code, opts)).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
    return fs.readFileSync(path.join(WEB, 'greeter.html'), 'utf8').replace('>__GAS2_BOOT__<', () => '>' + data + '<');
  }
  /** the entry check of an app page; see the header */
  function gate(req, res, code) {
    if (!mayEnter(req, code)) { res.setHeader('Cache-Control', 'no-store'); html(res, 401, page(code)); return false; }
    if (!hasPassword(who(code)) && topLoad(req) && !started(req, code)) {
      res.setHeader('Cache-Control', 'no-store');
      html(res, 200, page(code, { entered: true }));
      return false;
    }
    return true;
  }

  /** no root password yet: true when this request was answered here (the setup form or a "setup" refusal) */
  function setupGate(req, res, pathname) {
    if (SETUP_OPEN.some(([m, re]) => (req.method === m || (m === 'GET' && req.method === 'HEAD')) && re.test(pathname))) return false;
    res.setHeader('Cache-Control', 'no-store');
    const isPage = (req.method === 'GET' || req.method === 'HEAD') && !/^\/(api|gas2\/api|shared|gas2\/web)\//.test(pathname);
    if (isPage) {
      // after the setup the greeter goes on to the page that was asked for (the pad for /gas2); one leading slash only
      const next = '/' + pathname.replace(/\/gas2\/?$/, '').replace(/^\/+/, '');
      html(res, 403, page(null, { purpose: 'setup', next }));
    } else send(res, 403, { error: 'set the root password first: open /gas2 in a browser', code: 'setup' });
    return true;
  }
  route('POST', /^\/gas2\/api\/setup$/, async (req, res) => {
    const b = await readJSONBody(req);
    if (!setupPending || !setupPending()) throw new SBError('the root password is already set: log in instead', 'conflict');
    if (typeof b.password !== 'string' || b.password.length < PW_MIN || b.password.length > PW_MAX) throw new SBError(`the root password is ${PW_MIN} to ${PW_MAX} characters`);
    setRootPassword(res, b.password);
    send(res, 200, { ok: true, instance: null });
  });

  /* the greeter on request */
  const direct = (req, res, code) => {
    if (code && !instances[code]) return send(res, 404, 'not found');
    res.setHeader('Cache-Control', 'no-store');
    const entered = mayEnter(req, code);
    html(res, entered ? 200 : 401, page(code, { direct: true, entered }));
  };
  route('GET', /^\/gas2\/?$/, (req, res) => direct(req, res, null));
  route('GET', /^\/([a-z]+\d{4})\/gas2\/?$/, (req, res, m) => direct(req, res, m[1]));

  /* "start" on a passwordless instance */
  route('POST', /^\/gas2\/api\/start$/, async (req, res) => {
    const b = await readJSONBody(req), code = b.instance || null;
    if (code && (typeof code !== 'string' || !instances[code])) throw new SBError('no such instance: ' + code, 'gone');
    if (hasPassword(who(code)) && !mayEnter(req, code)) throw new SBError(`${code ? 'instance ' + code : 'the root instance'} is password protected: log in`, 'auth');
    res.setHeader('Set-Cookie', `sb_go_${who(code)}=1; Path=/; SameSite=Lax`);
    send(res, 200, { ok: true, instance: code });
  });

  /* the caller's greeter settings */
  route('GET', /^\/gas2\/api\/settings$/, (req, res) => {
    const a = actorOf(req, null);
    send(res, 200, load(who(a.inst)));
  });
  route('POST', /^\/gas2\/api\/settings$/, async (req, res) => {
    const b = await readJSONBody(req), a = actorOf(req, b), w = who(a.inst);
    let next;
    try { next = applySettings(load(w), b, k => !!(themeDef && themeDef(k))); } catch (e) { throw new SBError(e.message); }
    writeAtomic(file(w), JSON.stringify(next));
    send(res, 200, next);
  });

  /* the greeter's static files (public: they hold nothing of any instance) */
  const TYPES = { js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8' };
  route('GET', /^\/gas2\/web\/([a-z-]+)\.(js|css)$/, (req, res, m) => {
    fs.readFile(path.join(WEB, `${m[1]}.${m[2]}`), 'utf8', (err, data) => err ? send(res, 404, 'not found') : send(res, 200, data, TYPES[m[2]]));
  });

  return {
    gate, page, setupGate,
    /** an instance ended: its greeter settings go with it */
    drop: code => unlinkQuiet(file(code)),
  };
};

module.exports.applySettings = applySettings;
module.exports.DEFAULTS = DEFAULTS;
