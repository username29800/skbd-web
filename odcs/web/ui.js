/* odcs-web (on-desktop companion system): the companion's interface, shared by every place it shows.
 *
 *   SBOdcsUI.store({ ws, call }) -> the companion of one workspace for this instance: its state, its chat log, the
 *     calls to the server (…/wspc/api/ws/<ws>/odcs). Every view of it subscribes, so the now panel, the dash menu,
 *     a desktop widget and a window all show the same companion at once.
 *       ws()                        the workspace id
 *       call(method, path, body)    a JSON request with this instance's header; throws { message, status, code }
 *     Settings (⚙, full mode): the state, the decay rates (decayEditor), the reach-out (reachEditor: 먼저 말 걸기), the avatar and the name, the self and the personality (personaEditor: 자아 as
 *     free text, 성격 as keyword tags — the preset ones of shared/odcs.js PERSONALITY and the user's own), the LLM, the
 *     chat log and the reset. The setup offers the same persona editor, folded, as an optional part, and the temper
 *     preset (기질: the sensitivity and tendency of the companion's levels, shared/odcs.js "temper"; standard by
 *     default, set value by value in the debug panel).
 *   SBOdcsUI.mount(el, store, { mode, openFull, toast }) -> { destroy() }
 *       mode  full    the dedicated page and the workspace window: the window (창문), the panel, the prompt field,
 *                     the messenger and the settings
 *             widget  a grid-desktop widget: the same parts, small (the SD avatar where there is little room)
 *             dash    the dash menu's top or bottom: the SD avatar beside the prompt field, the panel in one row
 *             now     the now panel's right end: the SD avatar's face; a press opens the companion in a pop-up
 *       openFull()    opens the full view (the setup and the settings live there)
 *
 * The parts (the spec's words):
 *   창문 (window)        the avatar (not rigged: it shows whole drawings). A tap touches the spot under it (head,
 *                        hair, cheek, …: SBOdcsAvatar.regionAtClient); a tap beside the avatar or a drag touches nothing.
 *   패널 (panel)         emotes and 건드리기 (touch, on the avatar's plain spot). They move the state the system
 *                        prompt reads (shared/odcs.js emote / touch). Emotes never call the LLM; a touch sometimes
 *                        gets an answer in words (the server decides; the store then asks …/odcs/talk) that shows in
 *                        the bubble and the log.
 *   일상 인터랙션        the panel's second row (shared/odcs.js "daily life"): 💤 재우기 (while it sleeps: ☀️ 깨우기 and
 *                        the time it wakes by), 🍚 식사하기, 🎲 일상 (a random everyday activity) and 👋 말 걸기 (a
 *                        look at how it is: its emote answer, and with an LLM a line through …/talk). While the
 *                        companion sleeps the emotes, the touches and the prompt field rest; the store wakes the view
 *                        when the drawn wake-up time comes (S.arm).
 *   먼저 말 걸기         while a view of the store is open, the companion may speak first at a random time inside the
 *                        range set in the settings (S.arm / S.reach): its own emote in the bubble, or a line through
 *                        the LLM (an app event in the log, then the answer, as for a touch).
 *   프롬프트 필드         a text field that sends to the LLM. On its own it shows no answers (a dot counts the unread
 *                        ones); swiping or dragging the field up (or its ︿ handle, or the mouse wheel up over it)
 *                        turns it into a messenger with the whole log, which is the odcs folder's .sbml entry.
 */
(function (root) {
  'use strict';
  const O = root.SBOdcs, AV = root.SBOdcsAvatar;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const h = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
  const btn = (cls, html, label, fn) => { const b = h('button', cls, html); b.type = 'button'; if (label) { b.title = label; b.setAttribute('aria-label', label); } if (fn) b.onclick = fn; return b; };

  /* ---------------- names (feature text) ---------------- */
  const EMOTE_NAMES = () => ({ smile: _t('미소'), laugh: _t('웃음'), love: _t('하트'), good: _t('최고'), thanks: _t('고마워요'), sad: _t('슬퍼요'), angry: _t('화나요'), surprised: _t('놀람'), tired: _t('피곤해요'), thinking: _t('고민 중') });
  const MOOD_NAMES = () => ({ happy: _t('행복'), calm: _t('안정'), tension: _t('긴장'), hope: _t('기대'), esteem: _t('자존감'), self: _t('자아(개성)') });
  const STATUS_NAMES = () => ({ consciousness: _t('의식'), hunger: _t('허기'), condition: _t('컨디션') });
  const EMOTION_NAMES = () => ({ embarrassment: _t('당황'), friendliness: _t('친근'), empathy: _t('공감'), responsibility: _t('책임') });
  /** every level's name (shared/odcs.js LEVELS), and the groups' names */
  const LEVEL_NAMES = () => Object.assign(MOOD_NAMES(), STATUS_NAMES(), EMOTION_NAMES());
  const GROUP_NAMES = () => ({ mood: _t('기분'), status: _t('상태'), emotion: _t('정서') });
  const GENDER_NAMES = () => ({ female: _t('여성'), male: _t('남성') });
  /** the temper presets' names and what each does (shared/odcs.js TEMPER_PRESETS) */
  const TEMPER_NAMES = () => ({ standard: _t('보통'), sensitive: _t('예민함'), steady: _t('무던함'), optimistic: _t('낙천적'), pessimistic: _t('비관적'), affectionate: _t('정이 많음'), custom: _t('직접 조정') });
  const TEMPER_NOTES = () => ({ standard: _t('일이 생긴 만큼 그대로 반응해요.'), sensitive: _t('기분과 정서가 크게 흔들리고, 쉽게 긴장하고 당황해요.'),
    steady: _t('웬만한 일에는 기분과 정서가 잘 움직이지 않아요.'), optimistic: _t('좋은 일은 크게 받아들이고, 무슨 일이든 밝은 쪽으로 기울어요.'),
    pessimistic: _t('걱정거리는 크게 받아들이고, 무슨 일이든 어두운 쪽으로 기울어요.'), affectionate: _t('친근함과 공감, 책임감이 더 쉽게 움직여요.') });
  /** the avatars to pick from for a gender: the mascot, then each humanoid look drawn for that gender ([id, kind, look, label]) */
  const LOOK_NAMES = () => ({ classic: _t('인간형 아바타'), street: _t('인간형 · 스트리트'), pastel: _t('인간형 · 파스텔') });
  const AVATAR_CHOICES = g => { const N = LOOK_NAMES(); return [['mascot', 'mascot', null, _t('sboard 마스코트')]].concat(O.HUMAN_LOOKS[g === 'male' ? 'male' : 'female'].map(l => ['human:' + l, 'human', l, N[l]])); };
  /** a preview of a choice (the humanoid in its look, as the window shows it at rest) */
  const choicePreview = (c, g, u) => c[1] === 'mascot' ? AV.mascotSVG(u, 'smile') : AV.humanSVG(g, 'smile', c[2]);
  /** what the companion "says" right after a touch: canned lines by how it landed ('<how> <spot>' first), no LLM */
  const TOUCH_LINES = () => ({ 'too many': _t('이제 그만 건드려요!'), wary: _t('…왜요?'), startled: _t('앗, 깜짝이야!'), boundary: _t('거긴 좀… 안 돼요.'),
    welcome: _t('헤헤, 같이 있어서 좋아요.'), ok: _t('불렀어요?'),
    'welcome head': _t('헤헤, 쓰다듬어 주는 거예요?'), 'welcome cheek': _t('볼은… 조금 부끄러워요.'), 'welcome hair': _t('머리 만지는 거 좋아해요.') });
  const touchLine = (how, region) => { const L = TOUCH_LINES(); return L[how + ' ' + region] || L[how] || ''; };
  /** the personality keywords' names (shared/odcs.js PERSONALITY) */
  const TRAIT_NAMES = () => ({ warm: _t('다정함'), playful: _t('장난기'), calm: _t('차분함'), shy: _t('수줍음'), frank: _t('솔직함'), curious: _t('호기심'),
    cheerful: _t('밝음'), energetic: _t('활발함'), cool: _t('시크함'), polite: _t('예의 바름'), witty: _t('재치'), sensitive: _t('섬세함'),
    confident: _t('자신감'), stubborn: _t('고집'), laidback: _t('느긋함'), clumsy: _t('덤벙댐'), thoughtful: _t('지적임'), tsundere: _t('츤데레') });
  /** the spots' names (the log's touch rows) */
  const SPOT_NAMES = () => ({ head: _t('머리 위'), hair: _t('머리카락'), face: _t('얼굴'), cheek: _t('볼'), shoulder: _t('어깨'), torso: _t('몸통'), body: _t('몸'), corner: _t('모서리') });

  /** the everyday activities' names (shared/odcs.js DAILY) */
  const DAILY_NAMES = () => ({ stretch: _t('기지개 켜기'), read: _t('책 읽기'), music: _t('음악 듣기'), tidy: _t('정리 정돈'), daydream: _t('멍때리기'),
    doodle: _t('낙서하기'), exercise: _t('가벼운 운동'), window: _t('창밖 구경'), game: _t('게임하기'),
    outing: _t('바쁘게 외출'), walk: _t('빗속 산책'), shopping: _t('장보기'), selfie: _t('셀카 찍기'), stumble: _t('발이 걸려 휘청') });
  /** the daily-life buttons' names (shared/odcs.js LIFE_KINDS) */
  const LIFE_NAMES = () => ({ sleep: _t('재우기'), wake: _t('깨우기'), eat: _t('식사하기'), daily: _t('일상'), call: _t('말 걸기') });
  /** what the bubble says after a daily-life interaction (no LLM) */
  function lifeLine(l) {
    if (!l) return '';
    if (l.kind === 'sleep') return '💤 ' + _t('잘 자요…');
    if (l.kind === 'wake') return '☀️ ' + (l.how === 'user' ? _t('으음… 벌써 일어나요?') : l.how === 'early' ? _t('먼저 깼어요!') : _t('잘 잤다!'));
    if (l.kind === 'eat') return '🍚 ' + (l.full && l.full.companion ? _t('배불러요… 조금만 먹을게요.') : _t('잘 먹겠습니다!'));
    if (l.kind === 'daily') return `${l.icon} ${DAILY_NAMES()[l.act] || l.act} ${l.emoteIcon || ''}`.trim();
    if (l.kind === 'call') return l.emoteIcon || '';
    return '';
  }
  /** an interaction in the chat log (shared/odcs.js "interactions in the chat log", and the LLM's touch and call
   *  events): what was done (actIn: the user's side) and what came of it (actOut: the companion's side) */
  const LIFE_ICONS = { sleep: '💤', wake: '☀️', eat: '🍚', daily: '🎲', call: '👋' };
  const emoteText = id => { const e = O.EMOTES[id]; return e ? `${e.icon} ${EMOTE_NAMES()[id] || id}` : ''; };
  function actIn(m) {
    if (m.ev === 'touch' || m.kind === 'touch') return '☝ ' + _t('건드리기: {0}', SPOT_NAMES()[m.region || m.in] || m.region || m.in);
    if (m.ev === 'call') return '👋 ' + LIFE_NAMES().call;
    if (m.kind === 'emote') return emoteText(m.in);
    return `${LIFE_ICONS[m.kind] || ''} ${LIFE_NAMES()[m.kind] || m.kind}`.trim();
  }
  function actOut(m) {
    if (m.ev === 'touch') return touchLine(m.how, m.region);
    if (m.ev === 'call') return m.emote ? emoteText(m.emote) : '';
    switch (m.kind) {
      case 'emote': return m.emote ? emoteText(m.emote) : (O.EMOTES[m.in] || {}).icon || '';
      case 'touch': return touchLine(m.out, m.in) || '☝';
      case 'sleep': return lifeLine({ kind: 'sleep' }) + (m.n ? ' · ' + _t('최대 {0}분', m.n) : '');
      case 'wake': return lifeLine({ kind: 'wake', how: m.out }) + (m.n ? ' · ' + _t('{0}분 잤어요', m.n) : '');
      case 'eat': return lifeLine({ kind: 'eat', full: { companion: m.out === 'full' } });
      case 'daily': { const d = O.DAILY[m.out]; return d ? lifeLine({ kind: 'daily', act: m.out, icon: d.icon, emoteIcon: m.emote ? O.EMOTES[m.emote].icon : '' }) : '🎲'; }
      case 'call': case 'reach': return m.emote ? emoteText(m.emote) : '';
    }
    return '';
  }
  /** a sleeping companion (shared/odcs.js asleep): its sleep, or null (also once the wake-up time has passed) */
  const sleepOf = c => (c && c.life && c.life.sleep && c.life.sleep.wakeAt > Date.now() ? c.life.sleep : null);
  /** an error's words for the user (a sleeping companion's 409 in the user's language) */
  const errText = e => (e && e.code === 'asleep' ? _t('컴패니언이 자고 있어요. 깨우거나 일어날 때까지 기다려 주세요.') : (e && e.message) || String(e));
  const hhmm = t => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  /* ---------------- the store ---------------- */
  function store(cfg) {
    const S = { data: null, error: null, busy: false, unread: 0, subs: new Set() };
    const path = sub => `/wspc/api/ws/${cfg.ws()}/odcs${sub}`;
    const call = (m, sub, b) => cfg.call(m, path(sub), b);
    S.on = fn => { S.subs.add(fn); return () => S.subs.delete(fn); };
    S.emit = (ev, x) => { for (const fn of Array.from(S.subs)) { try { fn(ev, x); } catch (e) { console.error(e); } } };
    const take = r => { if (r && r.companion && S.data) { S.data.companion = r.companion; S.arm(); } return r; };
    S.load = async () => {
      try { S.data = await call('GET', ''); S.error = null; S.ws = cfg.ws(); } catch (e) { S.error = e; }
      S.arm(); S.emit('all'); return S.data;
    };
    /* 먼저 말 걸기 (reach-out): one timer per store, set for the companion's next reach-out time (marks.reachAt,
     * shared/odcs.js reachNext); when it comes the server decides (…/odcs/reach): an emote of its own shows in the
     * bubble, a line through the LLM goes the way a touch's answer does (S.talk). Nothing is asked while the page is
     * hidden or the companion is answering; then it tries again a minute later. */
    let reachT = null;
    const REACH_RETRY = 60000, REACH_LONG = 6 * 3600000;
    // (unref: under Node, as in the tests, the timer does not keep the process alive)
    const later = (ms) => { reachT = setTimeout(S.reach, ms); if (reachT && typeof reachT.unref === 'function') reachT.unref(); };
    // 재우기: a second timer wakes the view when the drawn wake-up time comes (the server wakes the companion when it
    // reads the state again: S.wakeCheck loads it and shows how it woke)
    let wakeT = null;
    S.arm = () => {
      clearTimeout(reachT); reachT = null; clearTimeout(wakeT); wakeT = null;
      const c = S.comp();
      if (!c || !c.setup || !O || !O.reachNext) return;
      const sl = c.life && c.life.sleep;
      if (sl) {
        wakeT = setTimeout(S.wakeCheck, Math.min(REACH_LONG, Math.max(500, sl.wakeAt - Date.now() + 500)));
        if (wakeT && typeof wakeT.unref === 'function') wakeT.unref();
      }
      const next = O.reachNext({ companion: c });
      if (next) later(Math.min(REACH_LONG, Math.max(1000, next - Date.now())));
    };
    S.reach = async () => {
      reachT = null;
      if (!S.ready() || S.ws !== cfg.ws()) return;
      if (S.busy || (typeof document !== 'undefined' && document.hidden)) { later(REACH_RETRY); return; }
      let r;
      try { r = take(await call('POST', '/reach', {})); } catch (e) { clearTimeout(reachT); later(REACH_RETRY); return; }
      S.emit('state'); S.acts(r.acts);
      if (r.kind === 'emote') S.emit('react', { expr: r.expression, emote: r.emote, answer: { icon: r.icon, emote: r.emote, expr: r.expression }, reach: true });
      else if (r.kind === 'talk' && r.event) await S.talk(r.event);
      return r;
    };
    S.wakeCheck = async () => {
      wakeT = null;
      const was = S.comp() && S.comp().life && S.comp().life.sleep;
      if (!was || S.ws !== cfg.ws()) return;
      if (typeof document !== 'undefined' && document.hidden) { wakeT = setTimeout(S.wakeCheck, REACH_RETRY); if (wakeT && wakeT.unref) wakeT.unref(); return; }
      await S.load();
      const c = S.comp();
      if (c && c.life && !c.life.sleep && c.life.woke) S.emit('react', { expr: c.expression, life: { kind: 'wake', how: c.life.woke, icon: '☀️' } });
    };
    S.asleep = () => sleepOf(S.comp());
    S.ensure = () => (S.data && S.ws === cfg.ws()) ? Promise.resolve(S.data) : (S.loading || (S.loading = S.load().finally(() => { S.loading = null; })));
    S.comp = () => S.data && S.data.companion;
    S.ready = () => !!(S.comp() && S.comp().setup);
    S.setup = async body => { const r = await call('POST', '/setup', body); S.data.companion = r.companion; S.data.chat = []; S.data.more = false; S.unread = 0; S.arm(); S.emit('all'); };
    S.reset = async () => { const r = await call('POST', '/reset', { confirm: 'reset' }); S.data.companion = r.companion; S.data.chat = []; S.data.more = false; S.unread = 0; S.arm(); S.emit('all'); };
    S.avatar = async patch => { take(await call('POST', '/avatar', patch)); S.emit('state'); };
    /** the companion's self and personality: { identity?, traits?, custom? } */
    S.persona = async body => { take(await call('POST', '/persona', body)); S.emit('state'); };
    /** the settings: { decay?: { <DECAY_KEYS>? }, reach?: { on?, min?, max? } } */
    S.settings = async body => { take(await call('POST', '/settings', body)); S.emit('state'); };
    /** the debug panel (odcs/web/debug.js): read -> { companion, view }; change (shared/odcs.js debugSet, or { emote } /
     *  { touch } without the LLM) -> { companion, view, did | result }. Every view of the store follows. */
    S.debugGet = async () => { const r = take(await call('GET', '/debug')); S.emit('state'); S.acts(r.acts); return r; };
    S.debug = async body => {
      const r = take(await call('POST', '/debug', body));
      S.emit('state'); S.acts(r.acts);
      if (r.result) S.emit('react', { expr: r.result.expression, how: r.result.how, region: r.result.region, emote: body.emote, answer: r.result.reply || null, life: r.result.life || null });
      return r;
    };
    /** interactions the server wrote to the chat log (…/act, …/reach, …/debug, …/chat: acts): the messenger shows them
     *  (event 'acts': only the messenger is drawn again, so the avatar and its bubble keep going) */
    S.acts = (list, before) => {
      if (!S.data || !Array.isArray(list) || !list.length) return;
      const chat = S.data.chat, at = before ? chat.indexOf(before) : -1;
      if (at >= 0) chat.splice(at, 0, ...list); else chat.push(...list);
      S.emit('acts');
    };
    S.act = async body => {
      const r = take(await call('POST', '/act', body));
      S.emit('state'); S.acts(r.acts); S.emit('react', { expr: r.expression, how: r.how, region: r.region, emote: body.emote, answer: r.reply || null, life: r.life || null });
      if (r.talk && r.event) await S.talk(r.event);
      return r;
    };
    /** a daily-life interaction: 'sleep' | 'wake' | 'eat' | 'daily' | 'call' (shared/odcs.js life; a call with an LLM
     *  then asks …/talk for the companion's line on how it is, as a touch's answer) */
    S.life = kind => S.act({ life: kind });
    /** the companion answers a touch, or speaks first, in words (the server chose to: …/odcs/act or …/odcs/reach said talk) */
    S.talk = async ev => {
      if (S.busy) return;
      S.busy = true; S.data.chat.push(ev); S.emit('chat'); S.emit('busy');
      try {
        const r = take(await call('POST', '/talk', {}));
        if (r.reply) { S.data.chat.push(r.reply); S.unread++; }
        if (r.error) S.emit('error', r.error);
        S.emit('state');
        if (r.reply) S.emit('react', { expr: r.reply.x, reply: r.reply, touch: true });
      } catch (e) { S.emit('error', { message: e.message, code: e.code }); }
      finally { S.busy = false; S.emit('chat'); S.emit('busy'); }
    };
    S.send = async text => {
      if (S.busy) throw new Error(_t('컴패니언이 아직 답하는 중이에요'));
      const mine = { sender: 'user', t: Date.now(), text, pending: true };
      S.busy = true; S.data.chat.push(mine); S.emit('chat'); S.emit('busy');
      try {
        const r = take(await call('POST', '/chat', { text }));
        Object.assign(mine, r.sent, { pending: false });
        S.acts(r.acts, mine); // a wake-up on its own, written before the message
        if (r.reply) { S.data.chat.push(r.reply); S.unread++; }
        if (r.error) { mine.failed = r.error.message; S.emit('error', r.error); }
        S.emit('state');
        if (r.reply) S.emit('react', { expr: r.reply.x, reply: r.reply });
      } catch (e) {
        mine.pending = false; mine.failed = e.message;
        if (e.status !== 409 || e.code === 'asleep') S.data.chat.splice(S.data.chat.indexOf(mine), 1); // not stored: the server refused it
        S.emit('error', { message: e.message, code: e.code });
      } finally { S.busy = false; S.emit('chat'); S.emit('busy'); }
    };
    S.older = async () => {
      const first = S.data.chat[0];
      const r = await call('GET', '/chat' + (first ? '?before=' + first.t : ''));
      S.data.chat = r.chat.concat(S.data.chat); S.data.more = r.more; S.emit('chat');
    };
    S.clearChat = async () => { const r = take(await call('DELETE', '/chat')); S.data.chat = []; S.data.more = false; S.unread = 0; S.emit('chat'); S.emit('state'); };
    S.llm = async body => { S.data.llm = await cfg.call(body ? 'POST' : 'GET', '/odcs/api/llm', body); S.emit('llm'); return S.data.llm; };
    S.read = () => { if (S.unread) { S.unread = 0; S.emit('unread'); } };
    return S;
  }

  /* ---------------- small pieces ---------------- */
  /** a live avatar for the companion (follows the store's state) */
  function avatarFor(el, S, sd) {
    const c = S.comp(), a = c.avatar, g = c.setup ? c.setup.gender : 'female';
    return AV.create(el, { kind: a.kind, gender: g, look: a.look, expression: c.expression || 'smile', cue: restCue(c), bond: bondOf(c), sd: sd || false, still: document.body.classList.contains('mo-still') });
  }
  /** the companion's affinity tier (shared/odcs.js bondTier): the drawn looks show other drawings when it is cool or fond */
  const bondOf = c => (c && c.state && c.state.companion ? O.bondTier(c.state.companion.affinity) : null);
  /** the moment of the face at rest: a tired face late at night (the day lines' clock) is a sleepy one */
  const restCue = c => (sleepOf(c) ? 'sleep' : c.expression === 'tired' && O.isLate(Date.now()) ? 'night' : null);
  /** the cue of a daily-life interaction's face (avatar.js CUES): asleep, waking up, a meal, an everyday activity (not
   *  when a flustered or drowsy companion's face took over: over) */
  const lifeCue = l => !l ? null : l.kind === 'sleep' ? 'sleep' : l.kind === 'wake' ? (l.how === 'user' ? 'groggy' : 'wake')
    : l.kind === 'eat' ? (l.full && l.full.companion ? 'full' : 'eat') : l.kind === 'daily' && !l.over ? l.act : null;
  /** sd: false (the full window), true (a small place: the SD drawing) or 'face' (the now panel's button: its head) */
  const syncAvatar = (av, S, sd) => { const c = S.comp(); if (!c || !av) return; av.set({ kind: c.avatar.kind, gender: c.setup ? c.setup.gender : 'female', look: c.avatar.look, expression: c.expression || 'smile', cue: restCue(c), bond: bondOf(c), sd: sd || false }); };
  /** a long quiet spell: no press, key or wheel on the page for this long while it is shown -> the companion looks
   *  bored (the tired face, with the look's idle drawings); the next input brings back the state's face */
  const IDLE_MS = 10 * 60000;
  /** one side's values as bars: mood, status and emotion (0-200 each), then intimacy and affinity */
  function moodBars(side, title) {
    const M = LEVEL_NAMES(), G = GROUP_NAMES(), box = h('div', 'odcs-bars');
    box.append(h('div', 'odcs-bars-t', esc(title)));
    for (const g of O.GROUP_KEYS) {
      box.append(h('div', 'odcs-bars-g', esc(G[g])));
      for (const k of O.GROUPS[g]) { const v = side[g][k]; box.append(h('div', 'odcs-bar ' + g, `<span>${esc(M[k])}</span><i><b style="width:${v / O.LEVEL_MAX * 100}%"></b></i><em>${Math.round(v)}</em>`)); }
    }
    box.append(h('div', 'odcs-bars-g', esc(_t('관계'))));
    box.append(h('div', 'odcs-bar int', `<span>${esc(_t('친밀도'))}</span><i><b style="width:${side.intimacy / O.INTIMACY_MAX * 100}%"></b></i><em>${Math.round(side.intimacy)}</em>`));
    box.append(h('div', 'odcs-bar aff', `<span>${esc(_t('호감도'))}</span><i><b style="width:${side.affinity / O.AFFINITY_MAX * 100}%"></b></i><em>${Math.round(side.affinity)}</em>`));
    return box;
  }
  const fmtTime = t => { const d = new Date(t), n = new Date(); return d.toDateString() === n.toDateString() ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ' ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); };

  /** a sheet over the view (setup, settings, confirmations); returns { el, body, close } */
  function sheet(host, title, onClose) {
    const back = h('div', 'odcs-sheet-back'), s = h('div', 'odcs-sheet'), head = h('div', 'odcs-sheet-h', `<b>${esc(title)}</b>`), body = h('div', 'odcs-sheet-b');
    s.setAttribute('role', 'dialog'); s.setAttribute('aria-label', title);
    const close = () => { back.remove(); if (onClose) onClose(); };
    if (onClose !== false) head.append(btn('odcs-x', '×', _t('닫기'), close));
    s.append(head, body); back.append(s); host.append(back);
    back.addEventListener('keydown', e => { if (e.key === 'Escape' && onClose !== false) { e.stopPropagation(); close(); } });
    return { el: back, body, close };
  }
  /** a confirmation sheet; check: a box that must be ticked first (for the reset) */
  function confirmSheet(host, title, text, ok, check) {
    return new Promise(resolve => {
      let done = false;
      const sh = sheet(host, title, () => { if (!done) resolve(false); });
      sh.body.append(h('p', 'odcs-p', esc(text)));
      let box = null;
      if (check) { const l = h('label', 'odcs-check'); box = h('input'); box.type = 'checkbox'; l.append(box, document.createTextNode(' ' + check)); sh.body.append(l); }
      const row = h('div', 'odcs-row end'), go = btn('odcs-btn danger', esc(ok), ok, () => { done = true; sh.close(); resolve(true); });
      if (box) { go.disabled = true; box.onchange = () => { go.disabled = !box.checked; }; }
      row.append(btn('odcs-btn', esc(_t('취소')), _t('취소'), () => sh.close()), go);
      sh.body.append(row);
      (box || go).focus();
    });
  }

  /* ---------------- the persona editor (setup and settings) ----------------
   * 자아: a text area (natural language, O.IDENTITY_MAX characters). 성격: the preset keywords as toggles and the
   * user's own keywords as removable chips with a field to add one; at most O.TAGS_MAX in all, O.CUSTOM_MAX own ones.
   * -> { el, get() -> { identity, traits, custom }, empty() } */
  function personaEditor(init) {
    const p = O.cleanPersona(init), st = { traits: p.traits.slice(), custom: p.custom.slice() }, N = TRAIT_NAMES();
    const el = h('div', 'odcs-persona');
    el.innerHTML = `<label class="odcs-field">${esc(_t('자아'))}
        <textarea data-id rows="4" maxlength="${O.IDENTITY_MAX}" placeholder="${esc(_t('컴패니언이 어떤 존재인지 자유롭게 적어 주세요. 예: 밤하늘을 좋아하는 작은 별의 정령. 말끝을 조금 늘이는 버릇이 있어요.'))}"></textarea>
        <span class="odcs-count" data-idn></span></label>
      <fieldset class="odcs-field"><legend>${esc(_t('성격'))}</legend>
        <p class="odcs-note">${esc(_t('키워드를 골라 주세요. 직접 만든 태그도 더할 수 있어요.'))}</p>
        <div class="odcs-tags" data-pre></div>
        <div class="odcs-tags mine" data-mine></div>
        <div class="odcs-tagadd"><input data-new maxlength="${O.TAG_MAX}" placeholder="${esc(_t('새 태그 (최대 {0}자)', O.TAG_MAX))}"><button type="button" class="odcs-btn" data-add>${esc(_t('태그 추가'))}</button></div>
        <span class="odcs-count" data-tn></span></fieldset>
      <p class="odcs-err" data-err hidden></p>`;
    const q = x => el.querySelector(x), ta = q('[data-id]'), inp = q('[data-new]');
    ta.value = p.identity;
    const total = () => st.traits.length + st.custom.length;
    const err = m => { const e = q('[data-err]'); e.hidden = !m; e.textContent = m || ''; };
    function draw() {
      q('[data-idn]').textContent = `${ta.value.length} / ${O.IDENTITY_MAX}`;
      const full = total() >= O.TAGS_MAX, pre = q('[data-pre]'), mine = q('[data-mine]');
      pre.innerHTML = '';
      for (const t of O.TRAITS) {
        const on = st.traits.indexOf(t) >= 0;
        const b = btn('odcs-tag' + (on ? ' on' : ''), esc(N[t] || t), N[t] || t, () => {
          const i = st.traits.indexOf(t);
          if (i >= 0) st.traits.splice(i, 1);
          else if (total() >= O.TAGS_MAX) { err(_t('성격 태그는 모두 {0}개까지예요', O.TAGS_MAX)); return; }
          else st.traits.push(t);
          err(''); draw();
        });
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
        if (full && !on) b.classList.add('off');
        pre.append(b);
      }
      mine.innerHTML = '';
      st.custom.forEach((t, i) => {
        const chip = h('span', 'odcs-tag on mine', `<span>#${esc(t)}</span>`);
        chip.append(btn('odcs-tagx', '×', _t('{0} 태그 지우기', t), () => { st.custom.splice(i, 1); err(''); draw(); }));
        mine.append(chip);
      });
      mine.hidden = !st.custom.length;
      q('[data-add]').disabled = full || st.custom.length >= O.CUSTOM_MAX;
      inp.disabled = q('[data-add]').disabled;
      q('[data-tn]').textContent = _t('태그 {0}개 / 최대 {1}개', total(), O.TAGS_MAX);
    }
    function add() {
      const t = O.cleanTag(inp.value);
      if (!t) return;
      if (st.custom.length >= O.CUSTOM_MAX) { err(_t('직접 만든 태그는 {0}개까지예요', O.CUSTOM_MAX)); return; }
      if (total() >= O.TAGS_MAX) { err(_t('성격 태그는 모두 {0}개까지예요', O.TAGS_MAX)); return; }
      if (!st.custom.some(x => x.toLowerCase() === t.toLowerCase())) st.custom.push(t);
      inp.value = ''; err(''); draw(); inp.focus();
    }
    q('[data-add]').onclick = add;
    inp.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); add(); } });
    ta.addEventListener('input', () => { q('[data-idn]').textContent = `${ta.value.length} / ${O.IDENTITY_MAX}`; });
    draw();
    const get = () => ({ identity: ta.value, traits: st.traits.slice(), custom: st.custom.slice() });
    return { el, get, empty: () => !ta.value.trim() && !total(), err };
  }

  /* ---------------- the setup (the first use) ---------------- */
  function setupView(host, S, onDone) {
    const box = h('div', 'odcs-setup');
    const st = { gender: null, avatar: 'mascot', name: '', temper: 'standard' }; // avatar: a choice id (AVATAR_CHOICES); temper: a preset id
    box.innerHTML = `<h3>${esc(_t('처음 만나는 컴패니언'))}</h3>
      <p class="odcs-p">${esc(_t('컴패니언은 이 워크스페이스의 odcs 폴더에 살면서 이야기를 나누고, 패널로 감정을 주고받을 수 있어요.'))}</p>
      <label class="odcs-field">${esc(_t('이름'))} <input data-name maxlength="${O.NAME_MAX}" placeholder="sbo"></label>
      <fieldset class="odcs-field"><legend>${esc(_t('아바타의 성별'))}</legend><div class="odcs-seg" data-g></div>
        <p class="odcs-note">${esc(_t('성별은 처음 한 번만 정해요. 나중에 바꾸려면 컴패니언 데이터와 메시지 기록을 초기화해야 해요.'))}</p></fieldset>
      <fieldset class="odcs-field"><legend>${esc(_t('아바타'))}</legend><div class="odcs-pick" data-a></div></fieldset>
      <fieldset class="odcs-field"><legend>${esc(_t('기질 (민감도와 경향성)'))}</legend><div class="odcs-seg" data-t></div>
        <p class="odcs-note" data-tn></p>
        <p class="odcs-note">${esc(_t('기분·상태·정서 값이 일마다 얼마나 크게, 어느 쪽으로 움직일지 정해요. 값마다 디버그 패널에서 조정할 수 있어요.'))}</p></fieldset>
      <details class="odcs-more" data-p><summary>${esc(_t('자아와 성격 (선택)'))}</summary>
        <p class="odcs-note">${esc(_t('나중에 설정(⚙)에서 바꿀 수 있어요.'))}</p></details>
      <p class="odcs-err" data-err hidden></p>`;
    const q = s => box.querySelector(s);
    const pe = personaEditor(null); q('[data-p]').append(pe.el);
    const G = GENDER_NAMES();
    for (const g of O.GENDERS) { const b = btn('', esc(G[g]), G[g], () => { st.gender = g; draw(); }); b.dataset.v = g; q('[data-g]').append(b); }
    const TN = TEMPER_NAMES();
    for (const id of O.TEMPER_PRESET_IDS) { const b = btn('', esc(TN[id]), TN[id], () => { st.temper = id; draw(); }); b.dataset.v = id; q('[data-t]').append(b); }
    const go = btn('odcs-btn main', esc(_t('시작하기')), _t('시작하기'), async () => {
      if (!st.gender) { err(_t('아바타의 성별을 골라 주세요')); return; }
      go.disabled = true;
      const ch = AVATAR_CHOICES(st.gender).find(c => c[0] === st.avatar) || AVATAR_CHOICES(st.gender)[0];
      const body = { name: q('[data-name]').value.trim() || 'sbo', gender: st.gender, avatar: ch[1], look: ch[2] || 'classic', temper: st.temper };
      if (!pe.empty()) body.persona = pe.get();
      try { await S.setup(body); if (onDone) onDone(); }
      catch (e) { err(e.message); go.disabled = false; }
    });
    const err = m => { const p = q('[data-err]'); p.hidden = false; p.textContent = m; };
    function draw() {
      for (const b of q('[data-g]').children) { b.classList.toggle('on', b.dataset.v === st.gender); b.setAttribute('aria-pressed', b.dataset.v === st.gender ? 'true' : 'false'); }
      for (const b of q('[data-t]').children) { b.classList.toggle('on', b.dataset.v === st.temper); b.setAttribute('aria-pressed', b.dataset.v === st.temper ? 'true' : 'false'); }
      q('[data-tn]').textContent = TEMPER_NOTES()[st.temper] || '';
      const pick = q('[data-a]'); pick.innerHTML = '';
      const g = st.gender || 'female', list = AVATAR_CHOICES(g);
      if (!list.some(c => c[0] === st.avatar)) st.avatar = 'mascot'; // a look the other gender has
      for (const ch of list) {
        const k = ch[0], label = ch[3];
        const card = btn('odcs-card' + (st.avatar === k ? ' on' : ''), '', label, () => { st.avatar = k; draw(); });
        card.setAttribute('aria-pressed', st.avatar === k ? 'true' : 'false');
        const pv = h('div', 'odcs-pv'); card.append(pv, h('span', '', esc(label)));
        pv.innerHTML = choicePreview(ch, g, 'setm' + g);
        pick.append(card);
      }
    }
    draw();
    const row = h('div', 'odcs-row end'); row.append(go); box.append(row);
    host.append(box);
    return box;
  }

  /* ---------------- the decay editor (settings and the debug panel) ----------------
   * One number per rate of shared/odcs.js DECAY_DEFAULT (mood, status and emotion in % per hour, intimacy and
   * affinity in % per day), each with the time it takes to close half the distance to rest. get() -> { <DECAY_KEYS> } */
  const DECAY_NAMES = () => ({ mood: _t('컴패니언 기분 (%/시간)'), userMood: _t('내 기분 (%/시간)'), status: _t('컴패니언 상태 (%/시간)'), userStatus: _t('내 상태 (%/시간)'),
    emotion: _t('컴패니언 정서 (%/시간)'), userEmotion: _t('내 정서 (%/시간)'), intimacy: _t('친밀도 (%/일)'), affinity: _t('호감도 (%/일)') });
  const halfText = (k, v) => {
    const n = O.halfLife(v);
    if (!Number.isFinite(n)) return _t('꺼짐');
    const r = n >= 10 ? Math.round(n) : Math.round(n * 10) / 10;
    return O.DECAY_UNIT[k] === 3600000 ? _t('절반까지 약 {0}시간', r) : _t('절반까지 약 {0}일', r);
  };
  function decayEditor(settings) {
    const el = h('div', 'odcs-decay'), N = DECAY_NAMES(), inputs = {}, halves = {};
    const cur = O.cleanSettings(settings).decay;
    for (const k of O.DECAY_KEYS) {
      const row = h('label', 'odcs-field odcs-decay-row'), i = h('input');
      i.type = 'number'; i.min = '0'; i.max = String(O.DECAY_MAX[k]); i.step = O.DECAY_UNIT[k] === 3600000 ? '0.5' : '0.01'; i.value = String(cur[k]); i.dataset.k = k;
      const half = h('em', 'odcs-decay-half', esc(halfText(k, cur[k])));
      i.oninput = () => { half.textContent = halfText(k, Number(i.value)); };
      row.append(h('span', '', esc(N[k])), i, half); el.append(row);
      inputs[k] = i; halves[k] = half;
    }
    const errEl = h('p', 'odcs-err'); errEl.hidden = true; el.append(errEl);
    return {
      el,
      get() { const out = {}; for (const k of O.DECAY_KEYS) out[k] = Number(inputs[k].value); return out; },
      set(d) { for (const k of O.DECAY_KEYS) if (d[k] != null) { inputs[k].value = String(d[k]); halves[k].textContent = halfText(k, d[k]); } },
      err(m) { errEl.textContent = m || ''; errEl.hidden = !m; },
    };
  }

  /* ---------------- the reach-out editor (settings and the debug panel) ----------------
   * 먼저 말 걸기: on or off, and the range of the random interval in whole minutes (shared/odcs.js REACH_MIN-REACH_MAX).
   * get() -> { on, min, max } */
  function reachEditor(settings) {
    const el = h('div', 'odcs-decay odcs-reach'), cur = O.cleanSettings(settings).reach;
    const on = h('input'); on.type = 'checkbox'; on.checked = cur.on;
    const onRow = h('label', 'odcs-field odcs-check'); onRow.append(on, h('span', '', esc(_t('컴패니언이 먼저 말 걸기'))));
    const num = (label, v) => { const row = h('label', 'odcs-field odcs-decay-row'), i = h('input'); i.type = 'number'; i.min = String(O.REACH_MIN); i.max = String(O.REACH_MAX); i.step = '1'; i.value = String(v); row.append(h('span', '', esc(label)), i, h('em', 'odcs-decay-half', esc(_t('분')))); el.append(row); return i; };
    el.append(onRow);
    const mn = num(_t('가장 짧은 간격'), cur.min), mx = num(_t('가장 긴 간격'), cur.max);
    const sync = () => { mn.disabled = mx.disabled = !on.checked; };
    on.onchange = sync; sync();
    const errEl = h('p', 'odcs-err'); errEl.hidden = true; el.append(errEl);
    return {
      el,
      get() { return { on: on.checked, min: Number(mn.value), max: Number(mx.value) }; },
      set(r) { if (r.on != null) on.checked = r.on; if (r.min != null) mn.value = String(r.min); if (r.max != null) mx.value = String(r.max); sync(); },
      err(m) { errEl.textContent = m || ''; errEl.hidden = !m; },
    };
  }

  /* ---------------- the sleep editor (settings and the debug panel) ----------------
   * 재우기: the longest sleep in whole minutes (shared/odcs.js SLEEP_MIN-SLEEP_MAX). get() -> { max } */
  function sleepEditor(settings) {
    const el = h('div', 'odcs-decay odcs-sleep'), cur = O.cleanSettings(settings).sleep;
    const row = h('label', 'odcs-field odcs-decay-row'), i = h('input');
    i.type = 'number'; i.min = String(O.SLEEP_MIN); i.max = String(O.SLEEP_MAX); i.step = '1'; i.value = String(cur.max);
    row.append(h('span', '', esc(_t('최대 취침 시간'))), i, h('em', 'odcs-decay-half', esc(_t('분'))));
    el.append(row);
    const errEl = h('p', 'odcs-err'); errEl.hidden = true; el.append(errEl);
    return {
      el,
      get() { return { max: Number(i.value) }; },
      set(x) { if (x.max != null) i.value = String(x.max); },
      err(m) { errEl.textContent = m || ''; errEl.hidden = !m; },
    };
  }

  /* ---------------- the settings ---------------- */
  function settingsView(host, S, opts) {
    const sh = sheet(host, _t('컴패니언 설정'), () => { if (opts.onClose) opts.onClose(); });
    const B = sh.body, c = S.comp();
    const sec = t => { const s = h('section', 'odcs-sec'); s.append(h('h4', '', esc(t))); B.append(s); return s; };
    // the state
    const st = sec(_t('상태 값'));
    const bars = h('div', 'odcs-state'); bars.append(moodBars(c.state.companion, c.name), moodBars(c.state.user, _t('나')));
    st.append(bars, h('p', 'odcs-note', esc(_t('기분·상태·정서는 영역마다 0–200, 친밀도는 0–5000, 호감도는 0–2000이에요. 대화할 때 이 값이 시스템 프롬프트, 해석 규칙과 함께 LLM에 전달돼요.'))));
    // the decay rates (shared/odcs.js decay)
    const dc = sec(_t('시간에 따른 감쇄')), de = decayEditor(c.settings);
    dc.append(de.el, h('p', 'odcs-note', esc(_t('시간이 지나면 기분·상태·정서는 쉬는 값으로(허기는 쉬는 값까지 차올라요), 친밀도는 0으로, 호감도는 처음 값(600)으로 조금씩 돌아가요. 0이면 꺼져요.'))));
    const dsave = btn('odcs-btn main', esc(_t('감쇄 속도 저장')), _t('감쇄 속도 저장'), async () => {
      dsave.disabled = true;
      try { await S.settings({ decay: de.get() }); de.err(''); opts.toast(_t('저장했어요')); }
      catch (e) { de.err(e.message); }
      dsave.disabled = false;
    });
    const r4 = h('div', 'odcs-row end'); r4.append(btn('odcs-btn', esc(_t('기본값')), _t('기본값'), () => de.set(O.DECAY_DEFAULT)), dsave); dc.append(r4);
    // the reach-out (shared/odcs.js reach)
    const rc = sec(_t('먼저 말 걸기')), re = reachEditor(c.settings);
    rc.append(re.el, h('p', 'odcs-note', esc(_t('컴패니언 화면이 열려 있으면, 정한 범위 안에서 무작위 간격으로 컴패니언이 감정표현이나 LLM 대답으로 먼저 말을 걸어요. 친근하고 허기질수록 더 일찍, 졸리면 쉬고, 내가 아무것도 하지 않으면 세 번까지만 걸어요.'))));
    const rsave = btn('odcs-btn main', esc(_t('먼저 말 걸기 저장')), _t('먼저 말 걸기 저장'), async () => {
      rsave.disabled = true;
      try { await S.settings({ reach: re.get() }); re.err(''); opts.toast(_t('저장했어요')); }
      catch (e) { re.err(e.message); }
      rsave.disabled = false;
    });
    const r5 = h('div', 'odcs-row end'); r5.append(btn('odcs-btn', esc(_t('기본값')), _t('기본값'), () => re.set(O.REACH_DEFAULT)), rsave); rc.append(r5);
    // the longest sleep (shared/odcs.js sleep)
    const sc = sec(_t('잠')), se = sleepEditor(c.settings);
    sc.append(se.el, h('p', 'odcs-note', esc(_t('재우면 이 시간이 지나거나 깨울 때까지 컴패니언과 상호작용할 수 없어요. 이보다 일찍 스스로 깰 때도 있어요. 자고 나면 컨디션이 좋아지고 졸음이 가시며, 정서 값은 쉬는 값 쪽으로 크게 돌아가요.'))));
    const ssave = btn('odcs-btn main', esc(_t('잠 설정 저장')), _t('잠 설정 저장'), async () => {
      ssave.disabled = true;
      try { await S.settings({ sleep: se.get() }); se.err(''); opts.toast(_t('저장했어요')); }
      catch (e) { se.err(e.message); }
      ssave.disabled = false;
    });
    const r6 = h('div', 'odcs-row end'); r6.append(btn('odcs-btn', esc(_t('기본값')), _t('기본값'), () => se.set(O.SLEEP_DEFAULT)), ssave); sc.append(r6);
    // the avatar and the name
    const av = sec(_t('아바타'));
    const draft = { kind: c.avatar.kind, look: c.avatar.look || 'classic', name: c.name };
    const g = c.setup.gender, G = GENDER_NAMES();
    av.innerHTML += `<label class="odcs-field">${esc(_t('이름'))} <input data-name maxlength="${O.NAME_MAX}"></label>
      <div class="odcs-seg" data-kind></div><div class="odcs-pvs" data-pv></div>
      <p class="odcs-note">${esc(_t('성별: {0} — 처음 설정할 때 정했어요. 바꾸려면 아래에서 컴패니언을 초기화하세요.', G[g]))}</p>`;
    const q = s => av.querySelector(s);
    q('[data-name]').value = draft.name;
    const choice = () => draft.kind === 'mascot' ? 'mascot' : 'human:' + draft.look;
    for (const ch of AVATAR_CHOICES(g)) { const b = btn('', esc(ch[3]), ch[3], () => { draft.kind = ch[1]; if (ch[2]) draft.look = ch[2]; draw(); }); b.dataset.v = ch[0]; q('[data-kind]').append(b); }
    function draw() {
      for (const b of q('[data-kind]').children) b.classList.toggle('on', b.dataset.v === choice());
      const ch = AVATAR_CHOICES(g).find(x => x[0] === choice()) || AVATAR_CHOICES(g)[0];
      q('[data-pv]').innerHTML = choicePreview(ch, g, 'cfgm'); // shown as drawn: nothing to customize
    }
    draw();
    const save = btn('odcs-btn main', esc(_t('아바타 저장')), _t('아바타 저장'), async () => {
      save.disabled = true;
      try { await S.avatar({ kind: draft.kind, look: draft.look, name: q('[data-name]').value.trim() || c.name }); opts.toast(_t('저장했어요')); }
      catch (e) { opts.toast(e.message); }
      save.disabled = false;
    });
    const r1 = h('div', 'odcs-row end'); r1.append(save); av.append(r1);
    // the self (자아) and the personality (성격)
    const ps = sec(_t('자아와 성격')), pe = personaEditor(c.persona);
    ps.append(pe.el, h('p', 'odcs-note', esc(_t('자아와 성격은 내장된 시스템 프롬프트 뒤에 사용자가 쓴 설명으로 LLM에 전달돼요. 내장된 규칙은 바꿀 수 없어요.'))),
      h('p', 'odcs-note', esc(_t('고른 성격 태그는 컴패니언의 기분이 돌아가는 자리를 조금 옮겨서, 감정표현과 건드리기 반응에도 살짝 묻어나요.'))));
    const psave = btn('odcs-btn main', esc(_t('자아·성격 저장')), _t('자아·성격 저장'), async () => {
      psave.disabled = true;
      try { await S.persona(pe.get()); pe.err(''); opts.toast(_t('저장했어요')); }
      catch (e) { pe.err(e.message); }
      psave.disabled = false;
    });
    const r3 = h('div', 'odcs-row end'); r3.append(psave); ps.append(r3);
    // the LLM
    const lm = sec(_t('LLM 연결'));
    const drawLLM = () => {
      const L = S.data.llm || {}, p = L.provider || 'anthropic';
      const keyState = L.keySet && L.keySet[p] ? _t('API 키가 서버에 저장되어 있어요 (이 인스턴스만 써요)') : L.env && L.env[p] ? _t('서버 환경 변수의 API 키를 써요') : _t('API 키가 없어요');
      lm.innerHTML = `<h4>${esc(_t('LLM 연결'))}</h4>
        <label class="odcs-field">${esc(_t('제공자'))} <select data-p><option value="anthropic">Anthropic (Claude)</option><option value="openai">${esc(_t('OpenAI 호환 API'))}</option></select></label>
        <label class="odcs-field">${esc(_t('모델'))} <input data-m placeholder="${esc((L.defaults || {})[p] || '')}" value="${esc(L.model || '')}"></label>
        <label class="odcs-field">${esc(_t('API 키'))} <input data-k type="password" autocomplete="off" spellcheck="false" placeholder="${esc(_t('새 키를 넣을 때만 입력하세요'))}"></label>
        <p class="odcs-note"><b class="${L.ready ? 'ok' : 'warn'}">${esc(L.ready ? _t('대화할 준비가 됐어요') : _t('아직 대화할 수 없어요'))}</b> · ${esc(keyState)}</p>
        <p class="odcs-note">${esc(_t('키는 서버에만 보관되고 화면이나 워크스페이스 엔트리에는 나오지 않아요. 다른 멤버는 이 키를 볼 수도 쓸 수도 없어요.'))}</p>
        <div class="odcs-row end"><button type="button" class="odcs-btn" data-clear>${esc(_t('키 지우기'))}</button><button type="button" class="odcs-btn main" data-save>${esc(_t('LLM 설정 저장'))}</button></div>`;
      const qq = s => lm.querySelector(s);
      qq('[data-p]').value = p;
      qq('[data-p]').onchange = async () => { try { await S.llm({ provider: qq('[data-p]').value }); } catch (e) { opts.toast(e.message); } drawLLM(); };
      qq('[data-clear]').disabled = !(L.keySet && L.keySet[p]);
      qq('[data-clear]').onclick = async () => { try { await S.llm({ clearKey: true }); opts.toast(_t('키를 지웠어요')); } catch (e) { opts.toast(e.message); } drawLLM(); };
      qq('[data-save]').onclick = async () => {
        const body = { model: qq('[data-m]').value.trim() }, k = qq('[data-k]').value.trim();
        if (k) body.key = k;
        try { await S.llm(body); opts.toast(_t('저장했어요')); } catch (e) { opts.toast(e.message); }
        drawLLM();
      };
    };
    drawLLM();
    S.llm().then(drawLLM, () => {});
    // the chat log and the reset
    const dz = sec(_t('기록과 초기화'));
    dz.append(h('p', 'odcs-note', esc(_t('메시지 기록은 odcs 폴더의 sbml 엔트리에, 컴패니언 데이터는 skbd 엔트리에 저장돼요.'))));
    const r2 = h('div', 'odcs-row');
    r2.append(btn('odcs-btn', esc(_t('메시지 기록 지우기')), _t('메시지 기록 지우기'), async () => {
      if (!await confirmSheet(host, _t('메시지 기록 지우기'), _t('이 컴패니언과 나눈 메시지가 모두 지워져요. 컴패니언의 상태는 남아요.'), _t('지우기'))) return;
      try { await S.clearChat(); opts.toast(_t('메시지 기록을 지웠어요')); } catch (e) { opts.toast(e.message); }
    }), btn('odcs-btn danger', esc(_t('컴패니언 초기화') + '…'), _t('컴패니언 초기화'), async () => {
      const ok = await confirmSheet(host, _t('컴패니언 초기화'),
        _t('컴패니언의 이름, 아바타, 성별, 자아와 성격, 기분·친밀도·호감도와 메시지 기록이 모두 지워지고 처음 설정부터 다시 시작해요. 되돌릴 수 없어요.'),
        _t('초기화'), _t('컴패니언 데이터와 메시지 기록이 모두 지워진다는 걸 이해했어요'));
      if (!ok) return;
      try { await S.reset(); sh.close(); opts.toast(_t('컴패니언을 초기화했어요')); } catch (e) { opts.toast(e.message); }
    }));
    dz.append(r2);
    return sh;
  }

  /* ---------------- the view ---------------- */
  function mount(el, S, opts) {
    opts = Object.assign({ mode: 'full', toast: m => console.log(m), openFull: null }, opts || {});
    const mode = opts.mode, root = h('div', 'odcs odcs-' + mode);
    el.append(root);
    let av = null, offs = [], bubbleT = null, chatOpen = mode === 'full' && innerWidth > 720, pop = null, dead = false;
    const small = () => mode === 'dash' || mode === 'now' || (mode === 'widget' && (el.clientHeight || 200) < 240);
    const sdOf = () => mode === 'now' ? 'face' : small(); // the now panel's round button shows the SD drawing's head
    // the quiet spell (IDLE_MS): only the window's avatar (not the now panel's button) looks bored; nothing is saved
    let idleT = null, idle = false;
    const wake = () => {
      if (dead) return;
      if (idle) { idle = false; if (av) syncAvatar(av, S, sdOf()); }
      clearTimeout(idleT); idleT = setTimeout(bored, IDLE_MS);
    };
    function bored() {
      idleT = null;
      if (dead || !av || document.hidden || S.busy || !S.ready()) return wake();
      idle = true; av.express('tired', 0, 'idle');
    }
    if (mode !== 'now') {
      for (const t of ['pointerdown', 'keydown', 'wheel']) document.addEventListener(t, wake, true);
      offs.push(() => { clearTimeout(idleT); for (const t of ['pointerdown', 'keydown', 'wheel']) document.removeEventListener(t, wake, true); });
      wake();
    }
    function draw() {
      if (dead) return;
      if (av) { av.destroy(); av = null; }
      root.innerHTML = '';
      drawnAsleep = !!(S.data && S.asleep());
      if (S.error && !S.data) { root.append(h('div', 'odcs-msg err', esc(_t('컴패니언을 불러오지 못했어요: {0}', S.error.message)))); return; }
      if (!S.data) { root.append(h('div', 'odcs-msg', esc(_t('불러오는 중') + '…'))); return; }
      if (mode === 'now') return drawNow();
      if (!S.ready()) {
        if (mode === 'full') { setupView(root, S); return; }
        const m = h('div', 'odcs-msg');
        m.append(h('span', '', esc(_t('아직 컴패니언이 없어요.'))));
        if (opts.openFull) m.append(btn('odcs-btn main', esc(_t('컴패니언 만나기')), _t('컴패니언 만나기'), () => opts.openFull()));
        root.append(m);
        return;
      }
      drawMain(root);
    }

    /** the now panel: the SD face as a button; a press opens the companion in a pop-up below */
    function drawNow() {
      const b = btn('odcs-nowbtn', '', _t('컴패니언'), e => { e.stopPropagation(); togglePop(); });
      b.addEventListener('pointerdown', e => e.stopPropagation());
      root.append(b);
      if (!S.ready()) { b.innerHTML = '<span class="odcs-nowq">✦</span>'; return; }
      av = avatarFor(b, S, 'face');
      if (S.unread) b.append(h('i', 'odcs-dot', String(Math.min(S.unread, 9))));
    }
    function togglePop() {
      if (pop) { pop.close(); return; }
      const box = h('div', 'odcs-pop'), r = root.getBoundingClientRect();
      box.style.top = Math.round(r.bottom + 8) + 'px';
      box.style.right = Math.max(8, Math.round(innerWidth - r.right - 8)) + 'px';
      document.body.append(box);
      const inner = mount(box, S, { mode: 'widget', toast: opts.toast, openFull: opts.openFull && (() => { close(); opts.openFull(); }) });
      const away = e => { if (!box.contains(e.target) && !root.contains(e.target) && !e.target.closest('.odcs-sheet-back')) close(); };
      const key = e => { if (e.key === 'Escape') close(); };
      function close() { inner.destroy(); box.remove(); document.removeEventListener('pointerdown', away, true); document.removeEventListener('keydown', key); pop = null; }
      setTimeout(() => document.addEventListener('pointerdown', away, true), 0);
      document.addEventListener('keydown', key);
      pop = { close };
      S.read();
    }

    function drawMain(host) {
      const sd = small(), c = S.comp();
      host.classList.toggle('chat-open', chatOpen);
      host.classList.toggle('asleep', drawnAsleep);
      // the head (full mode): the name and the settings
      if (mode === 'full' || mode === 'widget') {
        const head = h('div', 'odcs-head');
        head.append(h('b', 'odcs-name', esc(c.name)), h('span', 'odcs-hearts', `♥ ${Math.round(c.state.companion.affinity)} · ✦ ${Math.round(c.state.companion.intimacy)}`));
        if (mode === 'full') head.append(btn('odcs-ic', '⚙', _t('컴패니언 설정'), () => settingsView(host, S, Object.assign({}, opts, { onClose: draw }))));
        else if (opts.openFull) head.append(btn('odcs-ic', '⤢', _t('컴패니언 크게 열기'), () => opts.openFull()));
        host.append(head);
      }
      // 창문: the avatar
      const win = h('div', 'odcs-win'), stage = h('div', 'odcs-stage'), bub = h('div', 'odcs-bubble');
      bub.hidden = true; win.append(stage, bub);
      win.setAttribute('role', 'img'); win.setAttribute('aria-label', _t('{0}의 창문 — 옆으로 끌면 돌아보고, 누르면 건드려요', c.name));
      av = avatarFor(stage, S, sd);
      windowGestures(win);
      host.append(win);
      // 패널: emotes and poke
      host.append(panel());
      // the messenger and the prompt field
      host.append(chatView(), prompt());
      if (mode === 'full') { const n = h('div', 'odcs-hint', esc(_t('입력 필드를 위로 밀거나 끌면 대화가 보여요'))); host.append(n); }
      if (chatOpen) S.read();
    }

    function windowGestures(win) {
      let sx = 0, id = null, moved = false;
      win.addEventListener('pointerdown', e => { if (e.pointerType === 'mouse' && e.button) return; e.stopPropagation(); id = e.pointerId; sx = e.clientX; moved = false; try { win.setPointerCapture(id); } catch (err) { /* gone */ } });
      win.addEventListener('pointermove', e => { if (e.pointerId !== id) return; if (Math.abs(e.clientX - sx) > 6) moved = true; });
      const up = e => {
        if (e.pointerId !== id) return; id = null;
        if (e.type === 'pointercancel') moved = true;
        if (!moved) touchAt(e.clientX, e.clientY); // a drag is not a touch
      };
      win.addEventListener('pointerup', up); win.addEventListener('pointercancel', up);
      win.addEventListener('click', e => e.stopPropagation());
    }
    function bubble(text, ms) {
      const b = root.querySelector('.odcs-bubble'); if (!b) return;
      b.textContent = text; b.hidden = false;
      clearTimeout(bubbleT); bubbleT = setTimeout(() => { b.hidden = true; }, ms || 2600);
    }
    /** a touch: region = a spot of the avatar, true = its plain spot (the panel's button) */
    async function touch(region) { try { await S.act({ touch: region }); } catch (e) { opts.toast(errText(e)); } }
    const poke = () => touch(true);
    /** a tap on the window: the spot under the pointer (a tap beside the avatar touches nothing) */
    function touchAt(x, y) {
      const c = S.comp(); if (!av || !c) return;
      if (S.asleep()) { bubble('💤', 1600); return; } // a sleeping companion is not touched
      const region = AV.regionAtClient(av.el, x, y, c.avatar.kind, c.setup ? c.setup.gender : 'female');
      if (region) touch(region);
    }

    function panel() {
      const p = h('div', 'odcs-panel'), N = EMOTE_NAMES();
      p.setAttribute('role', 'toolbar'); p.setAttribute('aria-label', _t('패널'));
      const em = h('div', 'odcs-emotes');
      const sl = S.asleep();
      for (const e of S.data.emotes || []) { const b = btn('odcs-emote', esc(e.icon), N[e.id] || e.id, async () => { try { await S.act({ emote: e.id }); } catch (err) { opts.toast(errText(err)); } }); b.disabled = !!sl; em.append(b); }
      const pk = btn('odcs-poke', `☝ <span>${esc(_t('건드리기'))}</span>`, _t('건드리기'), poke); pk.disabled = !!sl;
      p.append(em, pk, lifeRow(sl));
      p.addEventListener('click', e => e.stopPropagation());
      return p;
    }

    /** 일상 인터랙션: 재우기 (or, asleep, the time it wakes by and 깨우기), 식사하기, 일상 */
    function lifeRow(sl) {
      const L = LIFE_NAMES(), row = h('div', 'odcs-life');
      row.setAttribute('aria-label', _t('일상 인터랙션'));
      const go = kind => async () => { try { await S.life(kind); } catch (e) { opts.toast(errText(e)); } };
      const b = (kind, icon) => btn('odcs-life-b', `${icon} <span>${esc(L[kind])}</span>`, L[kind], go(kind));
      if (sl) {
        row.append(h('span', 'odcs-zz', esc('💤 ' + _t('자는 중 · 늦어도 {0}에 일어나요', hhmm(sl.until)))), b('wake', '☀️'));
      } else row.append(b('call', '👋'), b('sleep', '💤'), b('eat', '🍚'), b('daily', '🎲'));
      return row;
    }

    function chatView() {
      const box = h('div', 'odcs-chat'), top = h('div', 'odcs-chat-h'), list = h('div', 'odcs-msgs');
      box.setAttribute('aria-label', _t('대화')); box.hidden = !chatOpen;
      top.append(h('b', '', esc(_t('대화'))), btn('odcs-ic', '︾', _t('대화 접기'), () => setChat(false)));
      swipe(top, dy => { if (dy > 40) setChat(false); });
      box.append(top, list);
      const c = S.comp(), msgs = S.data.chat;
      if (S.data.more) list.append(btn('odcs-older', esc(_t('이전 메시지 더 보기')), _t('이전 메시지 더 보기'), async () => { try { await S.older(); } catch (e) { opts.toast(e.message); } }));
      if (!msgs.length) list.append(h('div', 'odcs-empty', esc(_t('{0}에게 말을 걸어 보세요.', c.name))));
      let day = '';
      for (const m of msgs) {
        const d = new Date(m.t).toDateString();
        if (d !== day) { day = d; list.append(h('div', 'odcs-day', esc(new Date(m.t).toLocaleDateString([], { year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' })))); }
        if (m.sender === 'event') { list.append(...eventRows(m, c)); continue; }
        const me = m.sender === 'user', row = h('div', 'odcs-m ' + (me ? 'me' : 'it') + (m.pending ? ' pending' : '') + (m.failed ? ' failed' : ''));
        row.innerHTML = `${me ? '' : `<span class="who">${esc(c.name)}</span>`}<div class="txt"></div><span class="tm">${esc(m.pending ? _t('보내는 중') + '…' : fmtTime(m.t))}</span>${m.failed ? `<span class="fail">${esc(_t('답장을 받지 못했어요: {0}', m.failed))}</span>` : ''}`;
        row.querySelector('.txt').textContent = m.text;
        list.append(row);
      }
      if (S.busy) list.append(h('div', 'odcs-m it typing', `<span class="who">${esc(c.name)}</span><div class="txt"><i></i><i></i><i></i></div>`));
      requestAnimationFrame(() => { list.scrollTop = list.scrollHeight; });
      box.addEventListener('click', e => e.stopPropagation());
      return box;
    }
    /** an app event in the messenger: the input on the user's side and the result on the companion's (an interaction,
     *  or a touch or a call the LLM answers next); the LLM's reach-out keeps its one line */
    function eventRows(m, c) {
      const tm = `<span class="tm">${esc(fmtTime(m.t))}</span>`, rows = [];
      if (m.ev === 'reach' || (m.ev === 'act' && m.kind === 'reach')) rows.push(h('div', 'odcs-ev', esc('💬 ' + _t('먼저 말 걸기')) + (m.ev === 'reach' ? ' ' + tm : '')));
      else if (m.ev === 'act' && m.by === 'companion') rows.push(h('div', 'odcs-ev', esc(m.kind === 'wake' ? '☀️ ' + _t('스스로 일어났어요') : _t('컴패니언'))));
      else { const r = h('div', 'odcs-m me act', `<div class="txt"></div>${tm}`); r.querySelector('.txt').textContent = actIn(m); rows.push(r); }
      const out = m.ev === 'reach' ? '' : actOut(m);
      if (out) {
        const r = h('div', 'odcs-m it act', `<span class="who">${esc(c.name)}</span><div class="txt"></div>${m.ev === 'act' && m.by === 'companion' ? tm : ''}`);
        r.querySelector('.txt').textContent = out; rows.push(r);
      }
      return rows;
    }
    function setChat(on) { chatOpen = on; if (on) S.read(); draw(); const i = root.querySelector('.odcs-in'); if (i && on) i.focus(); }

    /** 프롬프트 필드: send-only; swipe or drag it up (or press ︿, or wheel up over it) for the messenger */
    function prompt() {
      const p = h('form', 'odcs-prompt'), handle = btn('odcs-handle', chatOpen ? '︾' : '︿', chatOpen ? _t('대화 접기') : _t('대화 펼치기'), () => setChat(!chatOpen));
      if (S.unread && !chatOpen) handle.append(h('i', 'odcs-dot', String(Math.min(S.unread, 9))));
      const input = h('textarea', 'odcs-in'), send = btn('odcs-send', '➤', _t('보내기'));
      send.type = 'submit'; input.rows = 1; input.maxLength = O.MSG_MAX;
      const zz = !!S.asleep();
      input.placeholder = zz ? _t('자는 중이에요. 깨우면 이야기할 수 있어요.') : S.busy ? _t('답장을 기다리는 중') + '…' : _t('{0}에게 메시지 보내기', S.comp().name);
      input.disabled = zz; send.disabled = zz;
      input.setAttribute('aria-label', _t('컴패니언에게 보낼 메시지'));
      if (pendingText) input.value = pendingText;
      input.oninput = () => { pendingText = input.value; input.style.height = 'auto'; input.style.height = Math.min(120, input.scrollHeight) + 'px'; };
      input.addEventListener('keydown', e => {
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); p.requestSubmit ? p.requestSubmit() : p.dispatchEvent(new Event('submit')); }
        if (e.key === 'ArrowUp' && e.altKey) { e.preventDefault(); setChat(true); }
        if (e.key === 'ArrowDown' && e.altKey) { e.preventDefault(); setChat(false); }
      });
      p.onsubmit = async e => {
        e.preventDefault();
        const text = input.value.trim(); if (!text || S.busy || S.asleep()) return;
        pendingText = ''; input.value = '';
        if (!chatOpen) bubble(_t('보냈어요 ✓'), 1400);
        await S.send(text);
      };
      swipe(p, dy => { if (dy < -28 && !chatOpen) setChat(true); else if (dy > 40 && chatOpen) setChat(false); });
      p.addEventListener('wheel', e => { if (!chatOpen && e.deltaY < -20) setChat(true); }, { passive: true });
      p.addEventListener('click', e => e.stopPropagation());
      p.append(handle, input, send);
      return p;
    }
    let pendingText = '', drawnAsleep = false;
    /** a vertical swipe or drag on el: fn(dy) once the pointer is let go (negative: up) */
    function swipe(el, fn) {
      let sy = 0, sx = 0, id = null;
      el.addEventListener('pointerdown', e => { if (e.pointerType === 'mouse' && e.button) return; e.stopPropagation(); id = e.pointerId; sy = e.clientY; sx = e.clientX; });
      const end = e => { if (e.pointerId !== id) return; id = null; const dy = e.clientY - sy; if (Math.abs(dy) > Math.abs(e.clientX - sx) * 1.3) fn(dy); };
      el.addEventListener('pointerup', end); el.addEventListener('pointercancel', () => { id = null; });
    }

    // react to the store
    offs.push(S.on((ev, x) => {
      if (dead) return;
      if (ev === 'react' && av) {
        // an emote: the humanoid answers with its own emote in its bubble; the mascot shows the user's back
        if (x.life) { bubble(lifeLine(x.life), 2800); idle = false; av.express(x.expr, x.life.kind === 'sleep' ? 0 : 2600, lifeCue(x.life)); return; }
        if (x.emote) bubble(x.answer ? x.answer.icon : (S.data.emotes.find(e => e.id === x.emote) || {}).icon || '', x.answer ? 2400 : 1600);
        else if (x.how) bubble(touchLine(x.how, x.region), 2400);
        else if (x.touch && x.reply) bubble(x.reply.text, 6000); // the answer to a touch shows where the touch happened
        idle = false; av.express(x.expr, x.reply ? 0 : 2600);
        return;
      }
      if (ev === 'state' && av && !!S.asleep() !== drawnAsleep && !root.querySelector('.odcs-sheet-back')) { draw(); return; } // fell asleep or woke: the panel changes
      if (ev === 'state' && av) { const st = S.comp(); if (st) { syncAvatar(av, S, sdOf()); const hh = root.querySelector('.odcs-hearts'); if (hh) hh.textContent = `♥ ${Math.round(st.state.companion.affinity)} · ✦ ${Math.round(st.state.companion.intimacy)}`; } return; }
      if (ev === 'error' && x && x.code === 'no-llm') { opts.toast(_t('LLM 연결이 아직 없어요. 컴패니언 설정에서 API 키를 넣어 주세요.')); }
      if (ev === 'error' && x && x.code === 'asleep') { opts.toast(errText(x)); }
      if (ev === 'error' && x && x.code === 'refused') { opts.toast(_t('LLM이 이 메시지에는 답하지 않았어요.')); }
      if (ev === 'state' || ev === 'llm') return;
      if (ev === 'acts') { const o = root.querySelector('.odcs-chat'); if (o && av) o.replaceWith(chatView()); return; } // only the messenger
      if (root.querySelector('.odcs-sheet-back') && ev !== 'all') return; // keep an open sheet
      const focused = document.activeElement && root.contains(document.activeElement) && document.activeElement.classList.contains('odcs-in');
      draw();
      if (focused) { const i = root.querySelector('.odcs-in'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }
    }));
    // inside a desktop widget or a panel, a press on the companion's own parts is not a drag of the widget
    if (mode !== 'full') root.addEventListener('pointerdown', e => { if (e.target.closest('.odcs-win, .odcs-panel, .odcs-prompt, .odcs-chat, .odcs-sheet-back, .odcs-msg')) e.stopPropagation(); });
    // a view whose element left the page (the hub redrew its panels) lets go of the store at the next change
    let attached = false;
    setTimeout(() => { attached = root.isConnected; }, 0);
    offs.unshift(S.on(() => { if (attached && !root.isConnected) api.destroy(); }));
    S.ensure().catch(() => {});
    draw();
    const api = {
      el: root,
      redraw: draw,
      destroy() { if (dead) return; dead = true; for (const f of offs) f(); offs = []; if (av) av.destroy(); if (pop) pop.close(); clearTimeout(bubbleT); root.remove(); },
    };
    return api;
  }

  root.SBOdcsUI = { store, mount, confirmSheet, decayEditor, reachEditor, sleepEditor, DAILY_NAMES, LIFE_NAMES, lifeLine, actIn, actOut, lifeCue, errText, halfText, EMOTE_NAMES, MOOD_NAMES, STATUS_NAMES, EMOTION_NAMES, LEVEL_NAMES, GROUP_NAMES, TRAIT_NAMES, SPOT_NAMES, DECAY_NAMES, TEMPER_NAMES, TEMPER_NOTES };
})(typeof self !== 'undefined' ? self : this);
