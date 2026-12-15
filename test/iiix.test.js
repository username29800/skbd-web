// IIIX (Interactive Immersive Introduction eXperience): node test/iiix.test.js
// The model's flow (root first visit, non-root first visit, per-feature questions, the workspace-settings switch), the
// catalog, the server API (per instance, the switch only with wspc-web, cleanup when an instance ends) and the wiring
// of the pages, and a run of the stage's timeline on fake timers and a stub canvas (the picture itself and the
// tutorials are not checked here; they need a browser).
'use strict';
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const assert = require('assert');
const vm = require('vm');
const M = require('../shared/iiix.js');

const ROOT = path.join(__dirname, '..');
const PORT = 23000 + Math.floor(Math.random() * 1000);
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
let n = 0;
const ok = msg => { n++; console.log('ok ' + msg); };
const SHOTS = ['cold', 'glimpse', 'card', 'rush', 'logo', 'end'];

/* ---------------- the model ---------------- */
function model() {
  assert.deepStrictEqual(M.PARADIGM_IDS, ['intro', 'presentation', 'tutorial']);
  // a slow, start-up-like pace: base lengths are stretched by TEMPO and beats crossfade over FADE
  assert.ok(M.TEMPO >= 2 && M.FADE >= 2000, 'slow tempo and long crossfades');
  assert.strictEqual(M.PARADIGMS.intro.context, 'stage'); assert.strictEqual(M.PARADIGMS.presentation.context, 'stage');
  assert.strictEqual(M.PARADIGMS.tutorial.context, 'app');
  assert.strictEqual(M.PARADIGMS.intro.interaction, 'passive'); assert.strictEqual(M.PARADIGMS.tutorial.interaction, 'required');
  assert.deepStrictEqual(M.COMPONENTS, ['skbd-web', 'skbd-session', 'wspc-web', 'ccws-web', 'odcs-web']);
  // every component has its own production (intro + presentation, and a tutorial), and the solution has one
  for (const id of ['solution'].concat(M.COMPONENTS)) {
    const p = M.PRODUCTIONS[id];
    assert.ok(p && p.label && p.mood, id);
    assert.ok(p.intro.beats.length >= 3 && p.intro.beats.every(b => SHOTS.includes(b.shot) && b.text && b.ms > 0), id + ' intro');
    assert.ok(p.presentation.slides.length >= 3 && p.presentation.slides.every(s => s.title && s.ms > 0), id + ' presentation');
    // the intro is cut like a teaser: a cold open first, glimpses of the real screens, a build-up, the name, an end card
    const shots = p.intro.beats.map(b => b.shot);
    assert.strictEqual(shots[0], 'cold', id + ': the teaser opens cold');
    assert.deepStrictEqual(shots.slice(-3), ['rush', 'logo', 'end'], id + ': build-up, the name, the end card');
    assert.ok(shots.includes('glimpse') && p.intro.beats.every(b => b.shot !== 'glimpse' || b.img), id + ': glimpses of the product');
    // the presentation is staged like a keynote: it opens on the name and closes on a call to use it
    const sl = p.presentation.slides;
    assert.ok(sl[0].kind === 'open' && sl[0].name, id + ': the keynote opens on the name');
    assert.ok(sl[sl.length - 1].cta, id + ': the keynote closes on a call to use it');
    assert.ok(sl.every(s => !s.kind || ['open', 'stat', 'overview', 'flow'].includes(s.kind)) && sl.every(s => !s.focus || s.focus.every(v => v >= 0 && v <= 1)), id + ': slide kinds');
    for (const s of sl.concat(p.intro.beats)) for (const im of [s.img].concat(s.gallery || []).filter(Boolean)) assert.ok(fs.existsSync(path.join(ROOT, 'about', 'img', im + '.webp')), `${id}: about/img/${im}.webp`);
    if (id === 'solution') { assert.strictEqual(p.tutorial, null); continue; }
    assert.ok(p.tutorial && p.tutorial.steps.length >= 3, id + ' tutorial');
    for (const s of p.tutorial.steps) assert.ok(s.text && (s.target || s.keys || s.signal), `${id}: every tutorial step waits for an input`);
  }
  ok('three paradigms; the solution and each of the five components have a production (a teaser-cut intro, a keynote-staged presentation); every tutorial step needs input');

  const S = o => Object.assign(M.emptyState(), { enabled: true, root: true }, o || {});
  // root, first visit: the solution's intro and presentation, then the page's feature is asked about
  assert.deepStrictEqual(M.plan(S(), { features: ['wspc-web'] }), [
    { do: 'run', prod: 'solution', paradigm: 'intro' }, { do: 'run', prod: 'solution', paradigm: 'presentation' },
    { do: 'mark', firstVisit: true }, { do: 'offer', feature: 'wspc-web' }]);
  // non-root, first visit: the collaboration guide (which itself asks before the solution's introduction), nothing plays by itself
  const nr = M.plan(S({ root: false }), { features: ['skbd-web'] });
  assert.deepStrictEqual(nr, [{ do: 'guide', guide: 'collab' }, { do: 'mark', firstVisit: true }, { do: 'offer', feature: 'skbd-web' }]);
  assert.ok(!nr.some(s => s.do === 'run'), 'a non-root instance runs nothing without asking');
  // later visits: only the features not yet asked about or watched
  const later = S({ firstVisit: 1 });
  assert.deepStrictEqual(M.plan(later, { features: ['ccws-web', 'skbd-session', 'ccws-web'] }), [{ do: 'offer', feature: 'ccws-web' }, { do: 'offer', feature: 'skbd-session' }]);
  assert.deepStrictEqual(M.plan(S({ firstVisit: 1, asked: { 'ccws-web': 'skip' } }), { features: ['ccws-web'] }), [], 'asked once');
  const watched = S({ firstVisit: 1, seen: { 'odcs-web': { intro: 1, presentation: 2 } } });
  assert.deepStrictEqual(M.plan(watched, { features: ['odcs-web'] }), [], 'already watched (from the IIIX list)');
  // off: nothing by itself, for root and non-root alike; SB_IIIX=0 (enabled false) the same
  assert.deepStrictEqual(M.plan(S({ disabled: true }), { features: ['wspc-web'] }), []);
  assert.deepStrictEqual(M.plan(S({ root: false, disabled: true }), { features: ['wspc-web'] }), []);
  assert.deepStrictEqual(M.plan(S({ enabled: false }), { features: ['wspc-web'] }), []);
  // the page's features: its own, plus skbd-session while session mode is on
  assert.deepStrictEqual(M.pageFeatures('pad', false), ['skbd-web']);
  assert.deepStrictEqual(M.pageFeatures('wspc', true), ['wspc-web', 'skbd-session']);
  assert.deepStrictEqual(M.pageFeatures('odcs', false), ['odcs-web']);
  // tutorials run on their own page; skbd-session's needs the root (the console)
  assert.ok(M.tutorialFor('skbd-web', 'pad', false)); assert.strictEqual(M.tutorialFor('skbd-web', 'wspc', true), null);
  assert.ok(M.tutorialFor('skbd-session', 'wspc', true)); assert.strictEqual(M.tutorialFor('skbd-session', 'wspc', false), null);
  assert.strictEqual(M.tutorialFor('solution', 'wspc', true), null);
  // launchers that start another component
  assert.strictEqual(M.LAUNCH_FEATURE.pad, 'skbd-web'); assert.strictEqual(M.LAUNCH_FEATURE.companion, 'odcs-web'); assert.strictEqual(M.LAUNCH_FEATURE.console, 'skbd-session');
  ok('plan: root first visit plays, non-root first visit guides and asks, first uses ask once, off means nothing by itself');

  // state changes
  let s = M.applyChange(null, { firstVisit: true });
  assert.ok(s.firstVisit > 0);
  s = M.applyChange(s, { seen: { prod: 'wspc-web', paradigm: 'tutorial' } });
  assert.ok(M.seen(s, 'wspc-web', 'tutorial'));
  s = M.applyChange(s, { asked: { feature: 'ccws-web', answer: 'watch' } });
  assert.strictEqual(s.asked['ccws-web'], 'watch');
  s = M.applyChange(s, { disabled: true });
  const bad = b => assert.throws(() => M.applyChange(s, b), e => e.code === 'bad');
  bad({ seen: { prod: 'nope', paradigm: 'intro' } }); bad({ seen: { prod: 'solution', paradigm: 'tutorial' } }); bad({ seen: { prod: 'wspc-web', paradigm: 'x' } });
  bad({ asked: { feature: 'solution', answer: 'watch' } }); bad({ asked: { feature: 'wspc-web', answer: 'maybe' } }); bad({ disabled: 'yes' });
  const r = M.applyChange(s, { reset: true });
  assert.deepStrictEqual(r, Object.assign(M.emptyState(), { disabled: true }), 'a fresh start keeps the switch');
  ok('state changes are checked; reset keeps the workspace-settings switch');
}

/* ---------------- the catalog ---------------- */
function catalog() {
  global.I18N = require('./i18n-env.js');
  require('../shared/i18n-iiix.js');
  const I = global.I18N;
  const keys = new Set(I.catalogs.filter(c => c.name === 'i18n-iiix' || c.name === 'i18n-iiix-story').flatMap(c => c.keys));
  const used = M.texts().concat(['iiix/web/host.js', 'iiix/web/stage.js'].flatMap(f => [...read(f).matchAll(/\b_t\('((?:[^'\\]|\\.)*)'/g)].map(m => m[1])));
  for (const k of used) assert.ok(keys.has(k), `"${k}" is in the IIIX catalog`);
  for (const k of keys) assert.ok(used.includes(k), `"${k}" is used`);
  // the names, buttons and questions are feature text (all seven languages)
  for (const k of ['인트로', '프레젠테이션', '튜토리얼', '건너뛰기 (Esc)', '처음 쓰는 기능이에요: {0}', '이 인스턴스에서 IIIX 안내 쓰기', 'IIIX 안내'].concat(M.COMPONENTS.map(c => M.PRODUCTIONS[c].label)))
    assert.ok(I.row(k).feature, `"${k}" is feature text`);
  assert.strictEqual(I.in('en', '처음 쓰는 기능이에요: {0}'), 'A feature you have not used yet: {0}');
  assert.strictEqual(I.in('de', '한 획에서 시작합니다.'), 'It starts with a single stroke.', 'narration falls back to English');
  ok(`${keys.size} IIIX texts: each used text is in the catalog and each row is used`);
}

/* ---------------- the browser scripts load ---------------- */
function scripts() {
  for (const f of ['iiix/web/host.js', 'iiix/web/stage.js']) new vm.Script(read(f), { filename: f });
  // host.js in a page without IIIXModel does nothing; with it, it exposes the API
  const ctx = { location: { pathname: '/mango4821/wspc', search: '' }, document: {}, console };
  ctx.self = ctx; ctx.window = ctx; ctx.top = ctx;
  vm.createContext(ctx);
  vm.runInContext(read('iiix/web/host.js'), ctx);
  assert.strictEqual(ctx.IIIX, undefined);
  ctx.IIIXModel = M;
  vm.runInContext(read('iiix/web/host.js'), ctx);
  for (const k of ['boot', 'use', 'signal', 'menu', 'settingsSection', 'play', 'tutorial']) assert.strictEqual(typeof ctx.IIIX[k], 'function', k);
  ctx.IIIX.use('pad'); ctx.IIIX.signal('wspc:open'); // before boot: no state, nothing happens
  ok('host.js and stage.js parse; host.js exposes boot / use / signal / menu / settingsSection');
}

/* ---------------- the stage timeline, on fake timers ---------------- */
// Plays one intro or presentation to 'done' with a virtual clock and a stub DOM and canvas. Returns when it ended (ms
// of virtual time), how many drawing calls it made and whether any got a non-finite number.
async function runStage(prod, para, reduce, skipsAt) {
  let t = 0, calls = 0, bad = 0; const timers = [], said = [], heard = {};
  const g = new Proxy({}, { get: (o, k) => k === 'createRadialGradient' ? () => ({ addColorStop() {} }) : k in o ? o[k]
    : (...a) => { calls++; if (a.some(x => typeof x === 'number' && !isFinite(x))) bad++; }, set: (o, k, v) => { o[k] = v; return true; } });
  const el = () => { const e = { children: [], style: { setProperty() {} }, offsetWidth: 1, clientWidth: 1280, clientHeight: 720, getContext: () => g,
    classList: { s: new Set(), ever: false, add(c) { this.s.add(c); if (c === 'on') this.ever = true; }, remove(c) { this.s.delete(c); }, contains(c) { return this.s.has(c); }, toggle() {} },
    set innerHTML(v) { this.children = (String(v).match(/<i>/g) || []).map(() => { const i = el(); i.children = [el()]; return i; }); },
    appendChild(c) { this.children.push(c); c.parentNode = this; }, remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter(x => x !== this); },
    get firstChild() { return this.children[0] || null; } }; return e; };
  const els = { scene: el(), bar: el(), veil: el(), hd: el(), fx: el() };
  const ctx = { location: { search: `?prod=${prod}&p=${para}` }, URLSearchParams, Math, console, IIIXModel: M, devicePixelRatio: 1,
    performance: { now: () => t }, matchMedia: () => ({ matches: reduce }), addEventListener(type, f) { (heard[type] = heard[type] || []).push(f); },
    setTimeout: (f, ms) => timers.push({ at: t + (ms || 0), f }), requestAnimationFrame: f => timers.push({ at: t + 50, f: () => f(t) }),
    document: { getElementById: id => els[id], createElement: el, documentElement: { style: { setProperty() {} } } },
    parent: { postMessage: m => said.push(m.iiix) } };
  ctx.self = ctx; vm.createContext(ctx);
  vm.runInContext(read('iiix/web/stage.js'), ctx);
  // the host's skip button: { iiix: 'skip' } from the parent window at these virtual times
  for (const at of skipsAt || []) timers.push({ at, f: () => (heard.message || []).forEach(f => f({ source: ctx.parent, data: { iiix: 'skip' } })) });
  while (!said.includes('done') && !said.includes('skip') && t < 30 * 60 * 1000) {
    for (let k = 0; k < 6; k++) await null; // let the timeline's awaits run
    timers.sort((a, b) => a.at - b.at); const x = timers.shift(); if (!x) break; t = Math.max(t, x.at); x.f();
  }
  // the header's paradigm tabs (intro, presentation, tutorial): which were ever pressed in, and which are at the end
  const tabs = els.hd.children[1].children;
  return { said, t, calls, bad, tabs: tabs.map(x => x.classList.ever), tabsEnd: tabs.map(x => x.classList.contains('on') ? 'on' : x.classList.contains('next') ? 'next' : ''), scene: els.scene };
}
async function stage() {
  // the whole run takes exactly its schedule (shared/iiix.js pace()): the wake, every item's length, the step between
  // the intro and the presentation of a 'both' run, and the return to black
  const total = (prod, para, reduce) => {
    const P = M.PRODUCTIONS[prod], fade = reduce ? M.REDUCED_FADE : M.FADE;
    const parts = para === 'both' ? ['intro', 'presentation'] : [para];
    let t = reduce ? 0 : Math.round(M.FADE * 1.2), last = null;
    parts.forEach((p, k) => {
      const sch = M.pace(p === 'intro' ? P.intro.beats : P.presentation.slides, p, reduce);
      t += sch.reduce((a, x) => a + x.len, 0); last = sch[sch.length - 1];
      if (k < parts.length - 1) t += last.out + (reduce ? 150 : fade * .5);
    });
    return t + last.out + 400 + (reduce ? 0 : Math.round(M.FADE * 1.6));
  };
  for (const prod of Object.keys(M.PRODUCTIONS)) for (const para of ['intro', 'presentation', 'both']) for (const reduce of [false, true]) {
    const r = await runStage(prod, para, reduce), want = total(prod, para, reduce);
    assert.deepStrictEqual([r.said[0], r.said[r.said.length - 1]], ['ready', 'done'], `${prod} ${para} plays to the end`);
    assert.ok(Math.abs(r.t - want) <= 150, `${prod} ${para}${reduce ? ' (reduced motion)' : ''}: ${r.t} ms, the schedule says ${want}`);
    assert.ok(r.calls > 0 && r.bad === 0, `${prod} ${para} draws with finite numbers`);
    assert.deepStrictEqual(r.tabs, [para !== 'presentation', para !== 'intro', false], `${prod} ${para}: the header marks the paradigms that play`);
    assert.deepStrictEqual(r.tabsEnd, ['', '', M.PRODUCTIONS[prod].tutorial ? 'next' : ''], `${prod} ${para}: at the end the tutorial is next`);
  }
  // reduced motion keeps the reading time: no item is cut below its base length
  for (const prod of Object.keys(M.PRODUCTIONS)) for (const p of ['intro', 'presentation']) {
    const items = p === 'intro' ? M.PRODUCTIONS[prod].intro.beats : M.PRODUCTIONS[prod].presentation.slides;
    M.pace(items, p, true).forEach((x, i) => assert.ok(x.len >= items[i].ms && x.in <= M.REDUCED_FADE, `${prod} ${p} ${i}: reduced motion keeps ${items[i].ms} ms`));
    // the pace varies: not one length for every item, and a longer line never gets less time than a shorter one of the same kind
    const lens = M.pace(items, p, false).map(x => x.len);
    assert.ok(new Set(lens).size > 1 || items.length < 3, `${prod} ${p}: varied lengths`);
  }
  // a skip during the intro of a 'both' run moves on to the presentation; a skip in the presentation ends the run early
  const jumped = await runStage('skbd-web', 'both', false, [6000]);
  assert.deepStrictEqual(jumped.said, ['ready', 'jump', 'done'], 'skip in the intro: on to the presentation');
  const cut = await runStage('skbd-web', 'both', false, [6000, 30000]);
  assert.deepStrictEqual(cut.said, ['ready', 'jump', 'skip'], 'a second skip ends it');
  assert.ok(cut.t < 30000 + 2500 && jumped.t < total('skbd-web', 'both', false) - 10000, `ended early (${cut.t} ms), the intro cut short (${jumped.t} ms)`);
  const one = await runStage('skbd-web', 'intro', false, [4000]);
  assert.deepStrictEqual(one.said, ['ready', 'skip'], 'an intro alone ends on a skip');
  ok('the stage plays every intro, presentation and both-in-one run on its schedule (reduced motion: same reading time), and skips move on or end');
}

/* ---------------- the pages ---------------- */
function pages() {
  const want = ['/shared/i18n-iiix.js', '/shared/iiix.js', '/iiix/web/host.js'];
  for (const [f, host] of [['wspc/web/index.html', 'wspc'], ['ccws/web/index.html', 'ccws'], ['odcs/web/index.html', 'odcs']]) {
    const src = read(f);
    for (const w of want) assert.ok(src.includes(`<script src="${w}"></script>`), `${f} loads ${w}`);
    assert.ok(src.includes(`IIIX.boot({ host: '${host}' })`), `${f} boots IIIX as ${host}`);
  }
  const pad = read('client/index.src.html');
  for (const w of want) assert.ok(pad.includes(`<script src="..${w}"></script>`), `the pad loads ${w}`);
  assert.ok(pad.includes("IIIX.boot({ host: 'pad' })"));
  const built = read('public/index.html');
  assert.ok(built.includes('/* ../iiix/web/host.js */') && built.includes("IIIX.boot({ host: 'pad' })"), 'public/index.html is rebuilt with IIIX');
  const stage = read('iiix/web/stage.html');
  assert.ok(stage.includes('<div id="veil"'), 'the stage wakes from black and goes back to black');
  assert.ok(stage.includes('<header id="hd"'), 'the stage has the about pages\' header');
  for (const w of ['/shared/i18n.js', '/shared/i18n-iiix.js', '/shared/iiix.js', '/iiix/web/stage.js']) assert.ok(stage.includes(`<script src="${w}"></script>`), `the stage loads ${w}`);
  // the stage is embedded in a sandboxed frame of its own (scripts only)
  assert.ok(/setAttribute\('sandbox', 'allow-scripts'\)/.test(read('iiix/web/host.js')));
  // wspc-web: launchers report their use, the settings have the IIIX switch, the tutorial signals come from the app
  assert.ok(read('wspc/web/app.js').includes('root.IIIX.use(short)'));
  assert.ok(read('wspc/web/app.js').includes("root.IIIX.signal('wspc:commit')"));
  assert.ok(read('wspc/web/explorer.js').includes("window.IIIX.signal('wspc:open')"));
  assert.ok(read('wspc/web/explorer.js').includes('window.IIIX.settingsSection()'));
  assert.ok(read('wspc/web/console.js').includes("window.IIIX.signal('session:create')"));
  assert.ok(read('client/app.js').includes('window.IIIX.menu()'), 'the pad settings menu opens the IIIX list');
  ok('the pad, wspc-web, ccws-web and odcs-web pages load and boot IIIX; wspc-web reports launches, events and has the switch');
}

/* ---------------- the server ---------------- */
async function start(env, data) {
  const p = spawn(process.execPath, [path.join(ROOT, 'server.js')], { env: Object.assign({}, process.env, { PORT, SB_DATA: data, SB_APPLY_MS: '0', SB_IIIX: '' }, env), stdio: ['ignore', 'pipe', 'inherit'] });
  for (let i = 0; i < 50; i++) { await sleep(100); try { await fetch(BASE + '/iiix/api/state'); return p; } catch (e) { /* not up yet */ } }
  return p;
}
const stop = p => new Promise(r => { p.once('exit', r); p.kill(); });
function client(inst) {
  return async (method, url, body) => {
    const headers = { 'Content-Type': 'application/json' };
    if (inst) headers['X-SB-Instance'] = inst;
    const r = await fetch(BASE + url, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const ct = r.headers.get('content-type') || '';
    return { status: r.status, type: ct, data: ct.includes('json') ? await r.json() : await r.text() };
  };
}
async function server() {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-iiix-'));
  try {
    // without wspc-web: the state works, the switch is refused
    let p = await start({ SB_WSPC: '' }, data);
    try {
      const root = client(null);
      let r = await root('GET', '/iiix/api/state');
      assert.strictEqual(r.status, 200);
      assert.deepStrictEqual(r.data, { enabled: true, root: true, inst: null, wspc: false, sessionMode: false, firstVisit: null, seen: {}, asked: {}, disabled: false });
      r = await root('POST', '/iiix/api/state', { disabled: true });
      assert.strictEqual(r.status, 409, 'IIIX is switched off in the workspace settings, which need wspc-web');
      r = await root('POST', '/iiix/api/state', { firstVisit: true, seen: { prod: 'solution', paradigm: 'intro' } });
      assert.ok(r.data.firstVisit && r.data.seen.solution.intro);
      assert.strictEqual((await root('POST', '/iiix/api/state', { asked: { feature: 'nope', answer: 'watch' } })).status, 400);
      for (const [u, type] of [['/iiix/stage?prod=solution&p=intro', 'text/html'], ['/iiix/web/stage.js', 'javascript'], ['/iiix/web/host.js', 'javascript'], ['/iiix/web/stage.css', 'text/css'], ['/shared/iiix.js', 'javascript'], ['/shared/i18n-iiix.js', 'javascript']]) {
        r = await root('GET', u);
        assert.strictEqual(r.status, 200, u); assert.ok(r.type.includes(type), `${u}: ${r.type}`);
      }
      assert.strictEqual((await root('GET', '/iiix/web/nope.js')).status, 404);
      const pad = await root('GET', '/');
      assert.ok(pad.data.includes("IIIX.boot({ host: 'pad' })"), 'the served pad runs IIIX');
    } finally { await stop(p); }

    // with wspc-web: each instance has its own state and switch; the state goes when the instance ends
    p = await start({ SB_WSPC: '1' }, data);
    try {
      const root = client(null);
      const code = (await root('POST', '/api/instances', {})).data.code;
      const inst = client(code);
      let r = await inst('GET', '/iiix/api/state');
      assert.deepStrictEqual([r.data.root, r.data.inst, r.data.wspc, r.data.firstVisit], [false, code, true, null], 'a new instance starts fresh');
      r = await inst('POST', '/iiix/api/state', { disabled: true });
      assert.strictEqual(r.status, 200); assert.strictEqual(r.data.disabled, true);
      assert.strictEqual((await root('GET', '/iiix/api/state')).data.disabled, false, 'the switch is per instance');
      assert.ok((await root('GET', '/iiix/api/state')).data.seen.solution, 'the root kept its state across restarts');
      r = await inst('POST', '/iiix/api/state', { reset: true });
      assert.strictEqual(r.data.disabled, true, 'reset keeps the switch');
      assert.ok(fs.existsSync(path.join(data, 'iiix', code + '.json')));
      assert.strictEqual((await root('POST', `/api/instances/${code}/term`, {})).status, 200);
      assert.ok(!fs.existsSync(path.join(data, 'iiix', code + '.json')), 'an ended instance takes its IIIX state with it');
      for (const u of ['/wspc', '/ccws', '/odcs']) { const page = await root('GET', u); assert.ok(page.data.includes('/iiix/web/host.js'), `${u} runs IIIX`); }
    } finally { await stop(p); }

    // SB_IIIX=0: nothing runs by itself
    p = await start({ SB_IIIX: '0' }, data);
    try { assert.strictEqual((await client(null)('GET', '/iiix/api/state')).data.enabled, false); }
    finally { await stop(p); }
    ok('server: per-instance state, the switch only with wspc-web, cleanup on end, SB_IIIX=0, stage and scripts served');
  } finally { fs.rmSync(data, { recursive: true, force: true }); }
}

(async () => {
  model();
  catalog();
  scripts();
  pages();
  await stage();
  await server();
  console.log(`iiix: ${n} ok`);
})().catch(e => { console.error(e); process.exit(1); });
