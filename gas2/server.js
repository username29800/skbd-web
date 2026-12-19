/*
 * gas2-mdl (greeter / authenticator screen service) — server side. Mounted by server.js on every server (wspc-web or
 * not): the user's entry point to a session of the sboard solution and the authentication interface of the instances
 * protected by a password. Always on, for every instance (the root one included); it replaces the old plain login page.
 *
 *   gate(req, res, code)  the entry check of an app page (pad /, /<code>; wspc-web /wspc, /<code>/wspc; ccws-web; odcs-web).
 *                         true = serve the page; false = the greeter was sent instead:
 *                           - the instance has a password and this browser is not logged in: the greeter with the
 *                             password form (401), as the old login page did, for every client;
 *                           - no password: the start screen (the greeter with a "start" button, 200), once per browser
 *                             session, only to a top-level page load of a browser (Sec-Fetch-Dest: document) — frames
 *                             (a pad inside wspc-web), scripts and other clients go straight to the page.
 *   page(code, opts)      the greeter's HTML for an instance (null = root). opts: { purpose: 'display' | 'create', note,
 *                         entered (no password needed any more: a start button instead of the form), direct }
 *   GET  /gas2, /<code>/gas2      the greeter on request (a lock / start screen with a link to share); after the start or
 *                                 the login it goes to the instance's workspace (wspc-web on) or pad
 *   POST /gas2/api/start          { instance } "start" on a passwordless instance: sets the session cookie sb_go_<who>
 *                                 (no secret — it only says the start screen was passed); 401 when it has a password
 *   GET  /gas2/api/settings       the caller's greeter settings (X-SB-Instance, as every API)
 *   POST /gas2/api/settings       a change of the caller's own greeter: { look, mode, palette, message, tips } (any of them)
 *   GET  /gas2/web/<f>.js|css     the greeter's script and style (public)
 *
 * Settings (<data>/gas2/<root|code>.json, dropped when the instance ends): the greeter's defaults for every browser —
 *   look     'modern' (neumorphism, like the modern dashboard; default) | 'flat' (the flat dashboard's look)
 *   mode     'system' (default) | 'light' | 'dark' — the modern look's colour mode
 *   palette  an sboard colour theme preset (built-in or custom; default 'sboard') — the modern look's colours
 *   message  a greeting line (at most 120 characters; empty = the greeting by time of day)
 *   tips     show the one-line tips (default true)
 * The person at the greeter can switch the look and the dark mode with its buttons; that choice is kept in the browser
 * (localStorage 'sboard.gas2@<who>') and wins over the defaults.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const LOOKS = ['modern', 'flat'];
const MODES = ['system', 'light', 'dark'];
const DEFAULTS = { look: 'modern', mode: 'system', palette: 'sboard', skin: 'flat', message: '', tips: true };
const MSG_MAX = 120;

/** a settings change checked against the current settings; throws Error with the reason */
function applySettings(cur, b, themeExists, skinExists) {
  const out = Object.assign({}, DEFAULTS, cur || {});
  if (b.look != null) { if (!LOOKS.includes(b.look)) throw new Error('look is modern or flat'); out.look = b.look; }
  if (b.mode != null) { if (!MODES.includes(b.mode)) throw new Error('mode is system, light or dark'); out.mode = b.mode; }
  if (b.palette != null) {
    if (typeof b.palette !== 'string' || !themeExists(b.palette)) throw new Error('no such sboard colour theme: ' + b.palette);
    out.palette = b.palette;
  }
  if (b.skin != null) {
    if (typeof b.skin !== 'string' || !(b.skin === 'flat' || (skinExists && skinExists(b.skin)))) throw new Error('no such flat dashboard theme: ' + b.skin);
    out.skin = b.skin;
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
    hasPassword, mayEnter, themeDef, themes, WSPC } = ctx;
  const DIR = path.join(DATA, 'gas2');
  fs.mkdirSync(DIR, { recursive: true });
  const WEB = path.join(ROOT, 'gas2', 'web');
  const file = w => path.join(DIR, w + '.json');
  const load = w => Object.assign({}, DEFAULTS, readJSON(file(w), {}) || {});
  const who = code => code || 'root';
  const SK = skins(ROOT);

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
      direct: !!opts.direct, next: opts.direct ? (WSPC ? here + '/wspc' : here || '/') : null,
      wspc: !!WSPC, settings: s, theme: def && def.custom ? def : null,
      themes: themes ? themes() : [], skins: SK.groups,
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
    try { next = applySettings(load(w), b, k => !!(themeDef && themeDef(k)), k => !!SK.labels[k]); } catch (e) { throw new SBError(e.message); }
    writeAtomic(file(w), JSON.stringify(next));
    send(res, 200, next);
  });

  /* the greeter's static files (public: they hold nothing of any instance) */
  const TYPES = { js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8' };
  route('GET', /^\/gas2\/web\/skins\.css$/, (req, res) => send(res, 200, SK.css, TYPES.css));
  route('GET', /^\/gas2\/web\/([a-z-]+)\.(js|css)$/, (req, res, m) => {
    fs.readFile(path.join(WEB, `${m[1]}.${m[2]}`), 'utf8', (err, data) => err ? send(res, 404, 'not found') : send(res, 200, data, TYPES[m[2]]));
  });

  return {
    gate, page,
    /** an instance ended: its greeter settings go with it */
    drop: code => unlinkQuiet(file(code)),
  };
};

/**
 * The flat dashboard's skeuomorphic themes, reused from wspc-web as they are: their names and categories from
 * wspc/web/wm.js (DASH_LOOKS, DASH_GROUPS), their colours and materials from wspc/web/wspc.css (the --sk-* variables of
 * .hub-dash.dash-skeuo and of each .hub-dash.dash-look-<k> rule, served as /gas2/web/skins.css on body.skeuo.skin-<k>). Read once; a theme missing from
 * either file is left out. Live backgrounds, lights and table food stay in the dashboard.
 */
function skins(ROOT) {
  const read = f => { try { return fs.readFileSync(path.join(ROOT, f), 'utf8'); } catch (e) { return ''; } };
  const wm = read('wspc/web/wm.js'), css = read('wspc/web/wspc.css');
  const labels = {}, blocks = [];
  const base = /^\.hub-dash\.dash-skeuo \{([^{}]*)\}/m.exec(css);
  if (base) blocks.push(`body.look-flat.skeuo {${base[1]}}`);
  const looks = /const DASH_LOOKS = \{([\s\S]*?)\};/.exec(wm);
  const named = {};
  if (looks) for (const m of looks[1].matchAll(/([a-z]+): _t\('([^']+)'\)/g)) named[m[1]] = m[2];
  for (const m of css.matchAll(/^\.hub-dash\.dash-look-([a-z]+) \{([^{}]*)\}/gm)) {
    if (!named[m[1]] || labels[m[1]]) continue;
    const body = m[2].replace(/url\((['"]?)(?![a-z]+:|\/|#)([^'")]+)\1\)/g, (x, q, u) => `url(${q}/wspc/web/${u}${q})`);
    labels[m[1]] = named[m[1]];
    blocks.push(`body.look-flat.skin-${m[1]} {${body}}`);
  }
  const groups = [];
  const gm = /const DASH_GROUPS = \[([\s\S]*?)\];/.exec(wm);
  if (gm) for (const m of gm[1].matchAll(/key: '([a-z]+)', tag: _t\('([^']+)'\), looks: \[([^\]]*)\]/g)) {
    const ks = [...m[3].matchAll(/'([a-z]+)'/g)].map(x => x[1]).filter(k => k === 'flat' || labels[k]);
    if (ks.length) groups.push({ key: m[1], tag: m[2], looks: ks.map(k => ({ key: k, label: k === 'flat' ? '플랫' : labels[k] })) });
  }
  if (!groups.some(g => g.looks.some(l => l.key === 'flat'))) groups.unshift({ key: 'flat', tag: '', looks: [{ key: 'flat', label: '플랫' }] });
  return { labels, groups, css: '/* the flat dashboard\'s skeuomorphic themes, from wspc/web/wspc.css (gas2-mdl) */\n' + blocks.join('\n') + '\n' };
}
module.exports.skins = skins;
module.exports.applySettings = applySettings;
module.exports.DEFAULTS = DEFAULTS;
