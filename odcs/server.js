/*
 * odcs-web (on-desktop companion system) — the server side of the desktop companion that comes with wspc-web.
 *
 * Mounted by wspc/server.js (so it needs --wspc). Every instance has its own companion in each workspace it belongs to;
 * the companion lives in the workspace's odcs folder (a folder named "odcs" under the root folder, marked odcs: true,
 * made on first use) as two entries of that instance (meta.odcs + meta.odcsBy):
 *   companion-<instance>.skbd   type data, the companion document (shared/odcs.js): setup, avatar, state, marks
 *   chat-<instance>.sbml        type data, the chat log (<m sender t x>text</m>, and app events: the ones the LLM
 *                               answers, and every interaction outside the LLM with its input and result, ev="act")
 * Both are written atomically and keep no history (like the ccws vault and the desktop layouts); approval, commit, pad,
 * moving out and forking are refused, and only their creator (and the root and the workspace owner, who hold every
 * permission in a workspace) reach them through the entry routes.
 *
 * The LLM: the browser never talks to an LLM and never sees an API key. Each instance sets its own provider, model
 * and key (POST /odcs/api/llm); the keys stay on the server in <data>/odcs/llm.json (mode 0600) and are never sent
 * back — GET answers only whether one is set. Keys in the environment (ANTHROPIC_API_KEY, OPENAI_API_KEY, or
 * SB_ODCS_ANTHROPIC_KEY, SB_ODCS_OPENAI_KEY) serve the root only, unless SB_ODCS_SHARE_KEY=1 lets every instance use
 * them. Where requests go is fixed by the server (SB_ODCS_ANTHROPIC_URL, SB_ODCS_OPENAI_URL — e.g. a local
 * OpenAI-compatible server), never by a client.
 *   providers  anthropic — the Claude API (POST <url>/v1/messages), default model claude-opus-5-5 at low effort,
 *                          with server-side refusal fallbacks on the models that take them
 *              openai    — any OpenAI-compatible chat-completions server (POST <url>/chat/completions); give a model
 * The built-in system prompt and its interpretation rules (shared/odcs.js SYSTEM_PROMPT, RULES) go first, then the
 * state block; the chat history goes as one JSON message log ({ log: [{ sender, message }] }).
 * MCP tool calls are a later step: toolsFor() is where they will be offered (empty today); a reply that asks for a
 * tool is answered with an error until then.
 *
 * API (all under /wspc/api/ws/<ws>/odcs; the caller must be a member of the workspace):
 *   GET    …/odcs                   { companion, chat: [last 100], llm } (the day's first visit moves the state)
 *   POST   …/odcs/setup { name?, gender, avatar?, look?, persona?, temper? }   the first-use setup (409 once done; look: a
 *                                   humanoid look drawn for that gender, shared/odcs.js HUMAN_LOOKS — classic by
 *                                   default; persona: as below, optional; temper: the preset of the companion's
 *                                   sensitivity and tendency, shared/odcs.js TEMPER_PRESET_IDS — standard by default,
 *                                   or { preset?, sens?, tend? } as in settings)
 *   POST   …/odcs/reset { confirm: 'reset' }         companion data and chat log start over (setup again after)
 *   POST   …/odcs/avatar { kind?, look?, name? }    change the avatar (look: any humanoid look drawn for the gender) (the gender stays: reset to change it; no customization, an old client's human is ignored)
 *   POST   …/odcs/persona { identity?, traits?, custom? }   the companion's self (자아, natural language) and
 *                                   personality (성격, keyword tags: traits from shared/odcs.js PERSONALITY, custom ones
 *                                   as text); fields left out stay; over a limit or an unknown keyword -> 400
 *   POST   …/odcs/settings { decay?: { mood?, userMood?, status?, userStatus?, emotion?, userEmotion?, intimacy?,
 *                                   affinity? }, reach?: { on?, min?, max? }, sleep?: { max? }, growth?: { … },
 *                                   temper?: { preset?, sens?: { <level>: 0-5 }, tend?: { <level>: -20 to 20 } },
 *                                   freq?: { every?: 1-1440 } }   the decay rates (shared/odcs.js decay:
 *                                   mood, status and emotion in % per hour, 0-50; intimacy and affinity in % per day,
 *                                   0-10; 0 is off) and the reach-out (먼저 말 걸기: on, and the range of its random
 *                                   interval in whole minutes, 1-1440, min <= max) and the longest sleep (재우기: whole
 *                                   minutes, 5-1440, default 90) and the frequency correction's recovery time (whole
 *                                   minutes, 1-1440, default 20); fields left out stay; the time up to now decays at
 *                                   the old rates first
 *   GET    …/odcs/debug             the debug panel (odcs/web/debug.js): { companion, view } — view is what the state
 *                                   leads to outside the LLM (shared/odcs.js debugView); the time up to now is applied
 *   POST   …/odcs/debug { settings?, state?, rest?, marks?, expression?, advance?, freq?, clearLog? }
 *                                   set the values by hand (shared/odcs.js debugSet) -> { companion, view, did }
 *                       | { emote } | { touch: region | true } | { reach: true } | { life: sleep | wake | eat | daily | <activity> }
 *                                   fire an emote, a touch, a reach-out or a daily-life interaction (an activity id
 *                                   does that one: shared/odcs.js DAILY) (now, whatever the time) as the panel would,
 *                                   but never through the LLM
 *                                   -> { companion, view, result }
 *   POST   …/odcs/act { emote } | { touch: region | true } | { poke: true }
 *                       | { life: 'sleep' | 'wake' | 'eat' | 'daily' | 'call' }   the daily-life interactions (일상
 *                                   인터랙션, shared/odcs.js "daily life": 재우기 / 깨우기 / 식사하기 / 일상 / 말 걸기)
 *                                   -> { expression, life, acts }; a call also { reply (its emote answer), talk, event? }:
 *                                   with an LLM ready, the call goes to the chat log as an app event and /talk asks
 *                                   the LLM for a line on how the companion is
 *                       -> { expression, reply (an emote: the humanoid's own emote back, shared/odcs.js emoteAct), how, region, talk, event }
 *                                   the panel and the avatar: moves the state. A touch may also be answered through
 *                                   the LLM (shared/odcs.js touch: a chance per spot and reaction, only when this
 *                                   instance's LLM is ready, with a cooldown): then the touch is written to the chat log
 *                                   as an app event and the answer says { talk: true, event }
 *   POST   …/odcs/talk             the LLM's answer to that touch, reach-out or call (once, within a minute); { event, reply | null, error? }
 *   POST   …/odcs/reach            the companion may speak first (shared/odcs.js reach; the open page calls it when
 *                                   marks.reachAt comes): -> { kind: off | wait | quiet | asleep | emote | talk, next,
 *                                   in (ms to next, or null), why?, emote?, icon?, expression?, event?, companion }.
 *                                   Only when the time has come does anything change. talk: the reach-out goes to
 *                                   the chat log as an app event and /talk asks the LLM, as for a touch
 *   GET    …/odcs/chat?before=<t>   older messages (100 before t)
 *   POST   …/odcs/chat { text }     send a message; { sent, reply | null, error? } (the message stays when the LLM fails)
 *   DELETE …/odcs/chat              clear the chat log
 *   GET    /odcs/api/llm            this instance's settings { provider, model, keySet: { anthropic, openai }, env }
 *   POST   /odcs/api/llm { provider?, model?, key?, clearKey? }
 * Pages: /odcs, /<instance>/odcs (the companion's own page); /odcs/debug, /<instance>/odcs/debug (the debug panel).
 */
'use strict';
const fs = require('fs');
const path = require('path');
const O = require('../shared/odcs.js');

const ANTHROPIC_VERSION = '2026-10-21';
const DEFAULT_MODEL = { anthropic: 'claude-opus-5-5', openai: '' };
const FALLBACK_MODELS = ['claude-fable-5-2', 'claude-fable-5-1', 'claude-opus-5-5', 'claude-opus-5', 'claude-sonnet-5-5'];
const PROVIDERS = ['anthropic', 'openai'];

module.exports = function mountOdcs(ctx, wx) {
  const { route, send, readJSONBody, readJSON, writeAtomic, SBError, actorOf, DATA, ROOT, query, instancePage, instances } = ctx;
  const bad = (m, code) => new SBError(m, code);
  const now = () => Date.now();
  const who = a => a.inst || 'root';
  const env = process.env;
  const DIR = path.join(DATA, 'odcs');
  fs.mkdirSync(DIR, { recursive: true });
  const LLM_FILE = path.join(DIR, 'llm.json');

  /* ---------------- the odcs folder and an instance's two entries ---------------- */
  const odcsFolder = wsId => wx.folders(wsId).find(f => f.odcs === true) || null;
  function ensureFolder(wsId) {
    return odcsFolder(wsId) || wx.makeFolder(wsId, 'odcs', 'root', null, { by: 'root', odcs: true, perm: 'wspc-public', plist: '', pcaps: 'sync/read' });
  }
  /** the instance's entry of this kind ('companion' | 'chat') in the workspace, or null */
  function entryFor(wsId, a, kind) {
    const f = odcsFolder(wsId); if (!f) return null;
    const dir = path.join(wx.folderDir(wsId, f.id), 'entries');
    if (!fs.existsSync(dir)) return null;
    for (const eid of fs.readdirSync(dir)) {
      let m; try { m = wx.readMeta(path.join(dir, eid)); } catch (e) { continue; }
      if (m.odcs === kind && m.odcsBy === who(a)) { try { return wx.entryOf(eid); } catch (e) { return null; } }
    }
    return null;
  }
  function write(e, body) {
    writeAtomic(wx.contentFile(e), body); writeAtomic(wx.verFile(e, 0, 'snap'), body);
    Object.assign(e.meta, { size: Buffer.byteLength(body), updated: now() }); wx.writeMeta(e.dir, e.meta);
  }
  function create(w, a, kind, body) {
    const f = ensureFolder(w.id), ext = kind === 'chat' ? 'sbml' : 'skbd';
    const e = wx.createEntry(w, a, { folder: f.id, type: 'data', ext, name: `${kind}-${who(a)}`, body, perm: 'wspc-alwlist', list: '', caps: 'sync/read,sync/write' });
    Object.assign(e.meta, { odcs: kind, odcsBy: who(a) }); wx.writeMeta(e.dir, e.meta);
    return e;
  }
  function loadCompanion(w, a) {
    const e = entryFor(w.id, a, 'companion');
    if (!e) return { e: null, doc: O.blank() };
    try { return { e, doc: O.decode(fs.readFileSync(wx.contentFile(e), 'utf8')) }; } catch (err) { return { e, doc: O.blank() }; } // a broken file starts over
  }
  function saveCompanion(w, a, r) {
    r.doc.savedAt = Math.max(now(), (r.doc.savedAt || 0) + 1);
    const body = O.encode(r.doc);
    if (r.e) write(r.e, body); else r.e = create(w, a, 'companion', body);
    return r.doc;
  }
  function loadChat(w, a) {
    const e = entryFor(w.id, a, 'chat');
    if (!e) return { e: null, msgs: [] };
    try { return { e, msgs: O.decodeChat(fs.readFileSync(wx.contentFile(e), 'utf8')) }; } catch (err) { return { e, msgs: [] }; }
  }
  function saveChat(w, a, r) {
    r.msgs = r.msgs.slice(-O.LOG_KEEP);
    const body = O.encodeChat(r.msgs);
    if (r.e) write(r.e, body); else r.e = create(w, a, 'chat', body);
  }
  const companionOut = doc => doc.companion;

  /* ---------------- LLM settings (server-side keys) ---------------- */
  function llmAll() {
    const all = readJSON(LLM_FILE, {}) || {};
    let gone = false;
    for (const k of Object.keys(all)) if (k !== 'root' && !instances[k]) { delete all[k]; gone = true; } // ended instances take their keys with them
    if (gone) llmSave(all);
    return all;
  }
  function llmSave(all) { writeAtomic(LLM_FILE, JSON.stringify(all, null, 1)); try { fs.chmodSync(LLM_FILE, 0o600); } catch (e) { /* not on this filesystem */ } }
  const envKey = (a, p) => (!a.inst || env.SB_ODCS_SHARE_KEY === '1')
    ? (p === 'anthropic' ? env.SB_ODCS_ANTHROPIC_KEY || env.ANTHROPIC_API_KEY : env.SB_ODCS_OPENAI_KEY || env.OPENAI_API_KEY) || '' : '';
  function llmOf(a) {
    const s = llmAll()[who(a)] || {}, provider = PROVIDERS.indexOf(s.provider) >= 0 ? s.provider : 'anthropic';
    const keys = s.keys || {};
    return { provider, model: s.model || DEFAULT_MODEL[provider], key: keys[provider] || envKey(a, provider),
      out: { provider, model: s.model || DEFAULT_MODEL[provider], keySet: { anthropic: !!keys.anthropic, openai: !!keys.openai },
        env: { anthropic: !!envKey(a, 'anthropic'), openai: !!envKey(a, 'openai') }, providers: PROVIDERS, defaults: DEFAULT_MODEL } };
  }
  const llmPublic = a => { const l = llmOf(a); return Object.assign({ ready: !!l.key && !!l.model }, l.out); };
  route('GET', /^\/odcs\/api\/llm$/, (req, res) => send(res, 200, llmPublic(actorOf(req, null))));
  route('POST', /^\/odcs\/api\/llm$/, async (req, res) => {
    const b = await readJSONBody(req), a = actorOf(req, b), all = llmAll(), s = Object.assign({ keys: {} }, all[who(a)] || {});
    s.keys = Object.assign({}, s.keys);
    if (b.provider != null) { if (PROVIDERS.indexOf(b.provider) < 0) throw bad('provider must be ' + PROVIDERS.join(' / ')); if (b.provider !== s.provider && b.model == null) s.model = ''; s.provider = b.provider; }
    if (b.model != null) { const m = String(b.model).trim(); if (m && !/^[A-Za-z0-9._:/@-]{1,120}$/.test(m)) throw bad('bad model name'); s.model = m; }
    const p = PROVIDERS.indexOf(s.provider) >= 0 ? s.provider : 'anthropic';
    if (b.clearKey) delete s.keys[p];
    if (b.key != null && b.key !== '') { const k = String(b.key).trim(); if (!/^[\x21-\x7e]{8,400}$/.test(k)) throw bad('an API key is 8-400 visible ASCII characters'); s.keys[p] = k; }
    all[who(a)] = s; llmSave(all);
    send(res, 200, llmPublic(a));
  });

  /* ---------------- the LLM call ---------------- */
  /** the MCP tools offered to the LLM (later: registered MCP servers' tools). Empty today. */
  const toolsFor = () => [];
  async function post(url, headers, body, ms) {
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), ms || 90000);
    try {
      const r = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: ctl.signal });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw bad(`the LLM answered HTTP ${r.status}${d && d.error ? ': ' + String(d.error.message || d.error.type || d.error).slice(0, 200) : ''}`, 'upstream');
      return d;
    } catch (e) {
      if (e instanceof SBError) throw e;
      throw bad(e.name === 'AbortError' ? 'the LLM did not answer in time' : 'could not reach the LLM: ' + e.message, 'upstream');
    } finally { clearTimeout(timer); }
  }
  async function askLLM(a, doc, msgs) {
    const l = llmOf(a);
    if (!l.key) throw bad(`no API key is set for ${l.provider}: set one in the companion's LLM settings`, 'no-llm');
    if (!l.model) throw bad('no model is set: choose one in the companion\'s LLM settings', 'no-llm');
    const sys = O.system(doc), log = JSON.stringify({ log: O.history(msgs, doc.companion.name) });
    if (toolsFor(a).length) { /* later: offer the tools here and run the tool_use loop */ }
    if (l.provider === 'anthropic') {
      const base = (env.SB_ODCS_ANTHROPIC_URL || 'https://api.anthropic.com').replace(/\/+$/, '');
      const fb = FALLBACK_MODELS.indexOf(l.model) >= 0;
      const headers = { 'content-type': 'application/json', 'x-api-key': l.key, 'anthropic-version': ANTHROPIC_VERSION };
      if (fb) headers['anthropic-beta'] = 'server-side-fallback-2026-07-01';
      const body = { model: l.model, max_tokens: 4000, system: sys, messages: [{ role: 'user', content: log }] };
      if (!/^claude-(3|haiku-4|sonnet-4-5|sonnet-4-2|opus-4-1)/.test(l.model)) body.output_config = { effort: 'low' };
      if (fb) body.fallbacks = 'default';
      const d = await post(base + '/v1/messages', headers, body);
      if (d.stop_reason === 'refusal') throw bad('the LLM declined to answer this message', 'refused');
      if (d.stop_reason === 'tool_use') throw bad('the LLM asked for a tool; tool calls are not supported yet', 'upstream');
      const text = (Array.isArray(d.content) ? d.content : []).filter(c => c && c.type === 'text').map(c => c.text).join('');
      if (!text.trim()) throw bad('the LLM sent an empty reply', 'upstream');
      return text;
    }
    const base = (env.SB_ODCS_OPENAI_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
    const d = await post(base + '/chat/completions', { 'content-type': 'application/json', authorization: 'Bearer ' + l.key },
      { model: l.model, messages: [{ role: 'system', content: sys }, { role: 'user', content: log }] });
    const c = d.choices && d.choices[0], text = c && c.message && typeof c.message.content === 'string' ? c.message.content : '';
    if (c && c.finish_reason === 'tool_calls') throw bad('the LLM asked for a tool; tool calls are not supported yet', 'upstream');
    if (!text.trim()) throw bad('the LLM sent an empty reply', 'upstream');
    return text;
  }

  /* ---------------- routes ---------------- */
  const odRoute = (method, sub, fn) => route(method, new RegExp('^\\/wspc\\/api\\/ws\\/([A-Za-z0-9_-]{1,40})\\/odcs' + sub + '$'), async (req, res, m) => {
    const b = method === 'GET' || method === 'DELETE' ? {} : await readJSONBody(req);
    const a = actorOf(req, b), w = wx.access(Object.assign({}, a, { caps: a.caps.slice(), scope: a.scope.slice() }), m[1]);
    try { return await fn(req, res, { a, w, b, m }); } catch (e) { throw e instanceof SBError || e.code !== 'invalid' ? e : bad(e.message); } // shared/odcs.js checks
  });
  /** what the panel shows of a daily-life interaction (shared/odcs.js sleep / wake / eat / daily) */
  const lifeOut = p => {
    const o = { kind: p.kind, icon: p.icon };
    if (p.kind === 'sleep') Object.assign(o, { until: p.until, wakeAt: p.wakeAt });
    if (p.kind === 'wake') Object.assign(o, { how: p.how, slept: p.slept });
    if (p.kind === 'eat') o.full = p.full;
    if (p.kind === 'daily') Object.assign(o, { act: p.act, emote: p.emote, emoteIcon: p.emoteIcon, over: p.over });
    if (p.kind === 'call') Object.assign(o, { state: p.reply.state, emote: p.reply.emote, emoteIcon: p.reply.icon, over: p.reply.over });
    return o;
  };
  /** write interactions to the chat log (shared/odcs.js "interactions in the chat log"): a wake-up on its own not yet
   *  written goes first (wakeAct), then list (entries of actEvent, or an LLM event); each t is kept increasing. -> the
   *  entries written (the chat log is saved only when there are some) */
  function record(w, a, doc, list) {
    const pend = doc.companion.setup ? O.wakeAct(doc) : null, all = (pend ? [pend] : []).concat((list || []).filter(Boolean));
    if (!all.length) return [];
    const chat = loadChat(w, a);
    let t = chat.msgs.length ? chat.msgs[chat.msgs.length - 1].t + 1 : 0;
    for (const e of all) { e.t = Math.max(Number(e.t) || now(), t); t = e.t + 1; chat.msgs.push(e); }
    saveChat(w, a, chat);
    return all;
  }
  const needSetup = doc => { if (!doc.companion.setup) throw bad('set the companion up first (POST …/odcs/setup)', 'conflict'); };
  const busy = new Set(); // one message at a time per instance and workspace
  // the dice of a touch's LLM answer: Math.random, or a fixed number from SB_ODCS_TOUCH_DICE (0 = every chance wins,
  // 1 = never; for tests)
  const dice = () => { const v = env.SB_ODCS_TOUCH_DICE; return v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : Math.random(); };
  /** the LLM answers the log (its last entry is the message or the event to answer): the reply is stored after it */
  async function answer(a, w, doc, msgs, after) {
    let reply = null, error = null;
    try {
      const p = O.parseReply(await askLLM(a, doc, msgs));
      if (!p.text) throw bad('the LLM sent an empty reply', 'upstream');
      // re-read: the panel may have moved the state while the LLM thought
      const r = loadCompanion(w, a), c2 = loadChat(w, a);
      reply = { sender: 'companion', t: Math.max(now(), after + 1), x: p.expr, text: p.text };
      c2.msgs.push(reply); saveChat(w, a, c2);
      O.replied(r.doc, p.expr); saveCompanion(w, a, r);
    } catch (e) { error = { message: e.message, code: e.code || 'upstream' }; }
    return { reply, error };
  }

  odRoute('GET', '', (req, res, { a, w }) => {
    const r = loadCompanion(w, a);
    if (r.doc.companion.setup) { O.visit(r.doc); record(w, a, r.doc); saveCompanion(w, a, r); }
    const chat = loadChat(w, a);
    send(res, 200, { companion: companionOut(r.doc), chat: chat.msgs.slice(-100), more: chat.msgs.length > 100, llm: llmPublic(a),
      emotes: Object.keys(O.EMOTES).map(k => ({ id: k, icon: O.EMOTES[k].icon })) });
  });
  odRoute('POST', '\\/setup', (req, res, { a, w, b }) => {
    const r = loadCompanion(w, a);
    if (r.doc.companion.setup) throw bad('the companion is already set up: reset it to set it up again', 'conflict');
    if (O.GENDERS.indexOf(b.gender) < 0) throw bad('gender must be ' + O.GENDERS.join(' / '));
    const persona = b.persona != null ? O.checkPersona(b.persona, null) : null;
    const temper = b.temper != null ? O.checkTemper(b.temper, null) : null;
    const c = r.doc.companion;
    c.setup = { gender: b.gender, at: now() };
    if (b.name != null && O.cleanName(b.name)) c.name = O.cleanName(b.name);
    if (b.look != null && O.lookOf(b.gender, b.look) !== b.look) throw bad(`look must be one of ${O.HUMAN_LOOKS[b.gender].join(' / ')} for ${b.gender}`);
    c.avatar = { kind: b.avatar === 'human' ? 'human' : 'mascot', look: O.lookOf(b.gender, b.look) };
    if (temper) c.settings.temper = temper;
    O.apply(r.doc, {}, 'setup', `${b.gender}, temper ${O.temperPreset(c.settings.temper)}`);
    if (persona) { c.persona = persona; O.personaChanged(r.doc); }
    O.visit(r.doc);
    send(res, 201, { companion: companionOut(saveCompanion(w, a, r)) });
  });
  odRoute('POST', '\\/reset', (req, res, { a, w, b }) => {
    if (b.confirm !== 'reset') throw bad('a reset clears the companion and its chat log: send { confirm: "reset" }');
    const r = loadCompanion(w, a), chat = loadChat(w, a);
    r.doc = O.blank(); saveCompanion(w, a, r);
    chat.msgs = []; if (chat.e) saveChat(w, a, chat);
    send(res, 200, { companion: companionOut(r.doc), chat: [] });
  });
  odRoute('POST', '\\/avatar', (req, res, { a, w, b }) => {
    const r = loadCompanion(w, a); needSetup(r.doc);
    if (b.gender != null && b.gender !== r.doc.companion.setup.gender) throw bad('the gender is chosen at setup: reset the companion (its data and chat log) to change it', 'conflict');
    const c = r.doc.companion, before = JSON.stringify(c.avatar);
    if (b.kind != null) { if (b.kind !== 'mascot' && b.kind !== 'human') throw bad('kind must be mascot / human'); c.avatar.kind = b.kind; }
    if (b.look != null) { const g = c.setup.gender; if (O.lookOf(g, b.look) !== b.look) throw bad(`look must be one of ${O.HUMAN_LOOKS[g].join(' / ')} for ${g}`); c.avatar.look = b.look; }
    if (b.name != null) { const n = O.cleanName(b.name); if (!n) throw bad('the name is 1-40 characters'); c.name = n; }
    if (JSON.stringify(c.avatar) !== before) O.avatarChanged(r.doc);
    send(res, 200, { companion: companionOut(saveCompanion(w, a, r)) });
  });
  odRoute('POST', '\\/persona', (req, res, { a, w, b }) => {
    const r = loadCompanion(w, a); needSetup(r.doc);
    const c = r.doc.companion, next = O.checkPersona(b, c.persona);
    if (JSON.stringify(next) !== JSON.stringify(c.persona)) { c.persona = next; O.personaChanged(r.doc); }
    send(res, 200, { companion: companionOut(saveCompanion(w, a, r)) });
  });
  odRoute('POST', '\\/settings', (req, res, { a, w, b }) => {
    const r = loadCompanion(w, a); needSetup(r.doc);
    const c = r.doc.companion, next = O.checkSettings(b, c.settings);
    if (JSON.stringify(next) !== JSON.stringify(O.cleanSettings(c.settings))) {
      O.decay(r.doc); c.settings = next;
      const d = next.decay, rc = next.reach, g = next.growth;
      O.apply(r.doc, {}, 'settings', `decay mood ${d.mood}/${d.userMood}, status ${d.status}/${d.userStatus}, emotion ${d.emotion}/${d.userEmotion} %/h, intimacy ${d.intimacy}, affinity ${d.affinity} %/d; reach ${rc.on ? `${rc.min}-${rc.max} min` : 'off'}; sleep ${next.sleep.max} min; growth ${g.m1}/${g.m2}/${g.m3}; temper ${O.temperPreset(next.temper)}; freq ${next.freq.every} min`);
      if (!O.isAsleep(r.doc)) O.noteUser(r.doc, now()); // the next reach-out is drawn from the new range (asleep: from the wake-up)
    }
    send(res, 200, { companion: companionOut(saveCompanion(w, a, r)) });
  });
  /* the debug panel: everything outside the LLM, read and set by hand (only this instance's own companion) */
  odRoute('GET', '\\/debug', (req, res, { a, w }) => {
    const r = loadCompanion(w, a);
    let acts = [];
    if (r.doc.companion.setup) { O.decay(r.doc); acts = record(w, a, r.doc); saveCompanion(w, a, r); }
    send(res, 200, { companion: companionOut(r.doc), view: O.debugView(r.doc), acts });
  });
  odRoute('POST', '\\/debug', (req, res, { a, w, b }) => {
    const r = loadCompanion(w, a); needSetup(r.doc);
    const out = {};
    let log = null;
    if (b.emote != null || b.touch != null || b.reach != null || b.life != null) {
      if (Object.keys(b).length !== 1) throw bad('a debug emote, touch, reach-out or daily-life interaction comes alone');
      if (b.life != null) {
        const kind = String(b.life), act = O.DAILY_IDS.indexOf(kind) >= 0 ? kind : null;
        const p = act ? O.daily(r.doc, { act }) : O.life(r.doc, kind, { rnd: dice, llm: false }); // never through the LLM
        out.result = { expression: p.expr, life: lifeOut(p) };
        if (p.reply) out.result.reply = p.reply;
        log = O.actEvent(p.kind, p);
      } else if (b.reach != null) {
        if (b.reach !== true) throw bad('reach is true');
        const p = O.reach(r.doc, { force: true, llm: false }); // now, and never through the LLM
        out.result = { expression: p.expr, reach: { kind: p.kind, why: p.why, emote: p.emote, icon: p.icon } };
        if (p.kind === 'emote') log = O.actEvent('reach', p);
      } else if (b.emote != null) { const e = O.emoteAct(r.doc, String(b.emote), dice); out.result = { expression: e.expr, reply: e.reply }; log = O.actEvent('emote', e, 0, String(b.emote)); }
      else {
        if (b.touch !== true && typeof b.touch !== 'string') throw bad('touch is a spot of the avatar (a string) or true');
        const p = O.touch(r.doc, b.touch === true ? null : b.touch, { llm: false }); // never through the LLM
        out.result = { expression: p.expr, how: p.how, region: p.region };
        log = O.actEvent('touch', p);
      }
    } else out.did = O.debugSet(r.doc, b);
    out.acts = record(w, a, r.doc, [log]); // the panel's interactions go to the chat log too, as the panel would
    saveCompanion(w, a, r);
    send(res, 200, Object.assign(out, { companion: companionOut(r.doc), view: O.debugView(r.doc) }));
  });
  odRoute('POST', '\\/act', (req, res, { a, w, b }) => {
    const r = loadCompanion(w, a); needSetup(r.doc);
    let out, log = null, ev = null; // log: the interaction's entry in the chat log; ev: the event the LLM will answer
    if (b.emote != null) { const e = O.emoteAct(r.doc, String(b.emote), dice); out = { expression: e.expr, reply: e.reply }; log = O.actEvent('emote', e, 0, String(b.emote)); }
    else if (b.touch != null || b.poke) {
      if (b.touch != null && b.touch !== true && typeof b.touch !== 'string') throw bad('touch is a spot of the avatar (a string) or true');
      const key = w.id + ' ' + who(a), llm = !busy.has(key) && llmPublic(a).ready;
      const p = O.touch(r.doc, b.touch == null ? null : b.touch, { llm, rnd: dice });
      out = { expression: p.expr, how: p.how, region: p.region, talk: p.talk };
      // the companion will answer in words: the touch goes to the log as an app event, /talk asks the LLM;
      // otherwise the touch and how it landed go to the log as an interaction
      if (p.talk) ev = O.touchEvent(p, 0); else log = O.actEvent('touch', p);
    } else if (b.life != null) {
      if (O.LIFE_KINDS.indexOf(b.life) < 0) throw bad('life is ' + O.LIFE_KINDS.join(' / '));
      const key = w.id + ' ' + who(a);
      const p = O.life(r.doc, b.life, { rnd: dice, llm: b.life === 'call' && !busy.has(key) && llmPublic(a).ready });
      out = { expression: p.expr, life: lifeOut(p) };
      if (p.kind === 'call') { // 말 걸기: the answer to an empty emote; with an LLM, a line on how it is (/talk)
        Object.assign(out, { reply: p.reply, talk: p.talk });
        if (p.talk) ev = O.callEvent(p, 0);
      }
      if (!ev) log = O.actEvent(p.kind, p);
    } else throw bad('act is { emote }, { touch }, { poke: true } or { life }');
    const acts = record(w, a, r.doc, [log, ev]);
    out.acts = acts.filter(x => x !== ev);
    if (ev) { out.event = ev; r.doc.companion.marks.talkAt = ev.t; }
    send(res, 200, Object.assign(out, { companion: companionOut(saveCompanion(w, a, r)) }));
  });
  /** the companion may speak first (the open page calls this when marks.reachAt comes) */
  odRoute('POST', '\\/reach', (req, res, { a, w }) => {
    const r = loadCompanion(w, a); needSetup(r.doc);
    const key = w.id + ' ' + who(a), t = now();
    const p = O.reach(r.doc, { t, llm: !busy.has(key) && llmPublic(a).ready, rnd: dice });
    const out = { kind: p.kind, next: p.next, in: p.next ? Math.max(0, p.next - t) : null };
    if (p.why) out.why = p.why;
    // an emote of its own goes to the log as an interaction; the LLM speaking first goes as an app event (/talk asks it)
    const log = p.kind === 'emote' ? O.actEvent('reach', p, t) : null, ev = p.kind === 'talk' ? O.reachEvent(p, t) : null;
    if (p.kind === 'emote') Object.assign(out, { emote: p.emote, icon: p.icon, expression: p.expr });
    out.acts = record(w, a, r.doc, [log, ev]).filter(x => x !== ev);
    if (ev) { out.event = ev; r.doc.companion.marks.talkAt = ev.t; }
    send(res, 200, Object.assign(out, { companion: companionOut(saveCompanion(w, a, r)) }));
  });
  odRoute('GET', '\\/chat', (req, res, { a, w }) => {
    const before = Number(query(req).get('before')) || Infinity, msgs = loadChat(w, a).msgs.filter(x => x.t < before);
    send(res, 200, { chat: msgs.slice(-100), more: msgs.length > 100 });
  });
  odRoute('DELETE', '\\/chat', (req, res, { a, w }) => {
    const chat = loadChat(w, a); chat.msgs = []; if (chat.e) saveChat(w, a, chat);
    const r = loadCompanion(w, a); if (r.doc.companion.setup) { O.chatCleared(r.doc); saveCompanion(w, a, r); }
    send(res, 200, { chat: [], companion: companionOut(r.doc) });
  });
  odRoute('POST', '\\/chat', async (req, res, { a, w, b }) => {
    const text = String(b.text == null ? '' : b.text).replace(/\r\n?/g, '\n').trim();
    if (!text) throw bad('the message is empty');
    if (text.length > O.MSG_MAX) throw bad(`a message is at most ${O.MSG_MAX} characters`, 'too-large');
    const key = w.id + ' ' + who(a);
    if (busy.has(key)) throw bad('the companion is still answering the last message', 'conflict');
    const r0 = loadCompanion(w, a); needSetup(r0.doc);
    O.decay(r0.doc); O.awake(r0.doc); // asleep: the message is not sent (409, code asleep)
    busy.add(key);
    try {
      const acts = record(w, a, r0.doc); // a wake-up on its own goes before the message
      const chat = loadChat(w, a), sent = { sender: 'user', t: Math.max(now(), chat.msgs.length ? chat.msgs[chat.msgs.length - 1].t + 1 : 0), text };
      chat.msgs.push(sent); saveChat(w, a, chat);
      O.message(r0.doc); saveCompanion(w, a, r0);
      const { reply, error } = await answer(a, w, r0.doc, chat.msgs, sent.t);
      send(res, 200, { sent, reply, error, acts, companion: companionOut(loadCompanion(w, a).doc) });
    } finally { busy.delete(key); }
  });
  /** the LLM's answer to the touch that /act (or the reach-out that /reach) said it would answer (once, within TOUCH_TALK.pending) */
  odRoute('POST', '\\/talk', async (req, res, { a, w }) => {
    const key = w.id + ' ' + who(a);
    if (busy.has(key)) throw bad('the companion is still answering the last message', 'conflict');
    const r0 = loadCompanion(w, a); needSetup(r0.doc);
    O.decay(r0.doc); O.awake(r0.doc); // put to sleep before it answered: no answer
    const mk = r0.doc.companion.marks, at = mk.talkAt || 0;
    if (!at || now() - at > O.TOUCH_TALK.pending) throw bad('there is no touch to answer', 'conflict');
    const chat = loadChat(w, a), i = chat.msgs.findIndex(m => m.sender === 'event' && m.t === at);
    mk.talkAt = 0; saveCompanion(w, a, r0); // answered once, whatever happens next
    if (i < 0) throw bad('there is no touch to answer', 'conflict');
    busy.add(key);
    try {
      const { reply, error } = await answer(a, w, r0.doc, chat.msgs.slice(0, i + 1), at);
      send(res, 200, { event: chat.msgs[i], reply, error, companion: companionOut(loadCompanion(w, a).doc) });
    } finally { busy.delete(key); }
  });

  /* ---------------- pages and static files ---------------- */
  const WEB = path.join(ROOT, 'odcs', 'web');
  const page = (req, res, code, file) => {
    if (code && !instances[code]) return ctx.html(res, 404, instancePage(`instance ${code} does not exist or has ended.`));
    if (!ctx.gate(req, res, code)) return; // gas2-mdl: the logon / start screen when it is due
    send(res, 200, fs.readFileSync(path.join(WEB, file || 'index.html'), 'utf8'), 'text/html; charset=utf-8');
  };
  route('GET', /^\/odcs\/?$/, (req, res) => page(req, res, null));
  route('GET', /^\/([a-z]+\d{4})\/odcs\/?$/, (req, res, m) => page(req, res, m[1]));
  route('GET', /^\/odcs\/debug\/?$/, (req, res) => page(req, res, null, 'debug.html'));
  route('GET', /^\/([a-z]+\d{4})\/odcs\/debug\/?$/, (req, res, m) => page(req, res, m[1], 'debug.html'));
  const STATIC = { js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8' };
  route('GET', /^\/odcs\/web\/([a-z-]+)\.(js|css)$/, (req, res, m) => {
    const f = path.join(WEB, `${m[1]}.${m[2]}`);
    if (!fs.existsSync(f)) return send(res, 404, 'not found');
    send(res, 200, fs.readFileSync(f, 'utf8'), STATIC[m[2]]);
  });
  // the humanoid avatar's art: the classic expression sheet of each gender (<gender>-faces.webp) and the drawings of
  // the other looks (<gender>-<look>-stand / -faces / -sd.webp)
  route('GET', /^\/odcs\/web\/img\/([a-z0-9-]+)\.webp$/, (req, res, m) => {
    fs.readFile(path.join(WEB, 'img', `${m[1]}.webp`), (err, data) => {
      if (err) return send(res, 404, 'not found');
      res.writeHead(200, { 'Content-Type': 'image/webp', 'Content-Length': data.length, 'Cache-Control': 'public, max-age=3600' });
      res.end(data);
    });
  });

  return { toolsFor, odcsFolder };
};
