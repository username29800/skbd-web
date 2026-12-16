/* odcs-web: the companion debug panel (컴패니언 디버그) — a separate app that reads and sets the companion's values
 * outside the LLM. It shows in its own wspc-web window (the "Companion debug" launcher, wspc/web/companion.js) and on
 * its own page (/odcs/debug, /<instance>/odcs/debug), and works on the same store as every other view of the
 * companion (odcs/web/ui.js), so a change here shows at once in the companion's window, widget and panels.
 *
 *   SBOdcsDebug.mount(el, store, { toast }) -> { destroy() }
 *
 * The parts (all through …/odcs/debug, shared/odcs.js debugView / debugSet):
 *   상태 값        both sides' levels (6 moods, 3 status areas, 4 emotion areas, 0-200 each), intimacy and affinity:
 *                 a slider and a number each (a change is sent at once), beside where the value rests; "쉬는 값으로"
 *                 puts a side's levels at rest
 *   시간에 따른 감쇄  the eight decay rates (the settings' decay editor), their half-lives, the carried decay time, and
 *                 time passing on demand (+1 h … +7 d: the decay as if that much time had gone by)
 *   증가율과 마일스톤  the growth settings (shared/odcs.js "growth"): intimacy's three milestones, the intimacy growth
 *                 rate of each of the four stretches and the affinity growth rate from milestones 2 and 3, and where
 *                 each side stands now (its stretch, the rates in force, the next milestone)
 *   민감도와 경향성  the companion's temper (shared/odcs.js "temper"): each of its 13 levels' sensitivity (×) and
 *                 tendency (+), the preset they match, and a preset to load into the fields
 *   빈도 보정      the frequency correction factor (shared/odcs.js "frequency correction"): the factor now, when the
 *                 next recovery step comes and what it brings, the factor set by hand (or back to 1), and the recovery
 *                 time (settings.freq.every, minutes); the last change an interaction rolled (반감, 회복 or both)
 *   파생 값        what the state leads to: the emote answer's state, its face overlay (flustered / drowsy) and bond,
 *                 how a touch on each spot lands now,
 *                 whether a touch could be answered through the LLM (the intimacy gate and the cooldown),
 *                 the reach-out (먼저 말 걸기: on or off, time left, drive, why, its emote, the LLM's chance)
 *   표정·표식      the expression shown now, and the marks (last visit, the touch run, the day's messages, …), each
 *                 one can be set back to 0
 *   생활          the daily-life interactions (shared/odcs.js "daily life"): asleep or awake, when it fell asleep and
 *                 wakes (early or at the longest sleep), how it last woke, the last meal and activity, the
 *                 activities' weights now, what the LLM reads of it (recent), the longest sleep (the settings' sleep
 *                 editor), and the interactions themselves (재우기, 깨우기, 식사하기, 일상, or one activity)
 *   이벤트 실행    the emotes, a touch on each spot and a reach-out now (as an emote), as the panel, the avatar and the
 *                 page's timer fire them, never through the LLM
 *   이벤트 기록    the companion document's event log (the last 40), and clearing it
 * The view reads the server again every 5 s while 자동 새로 고침 is on (and not while a field has focus).
 */
(function (root) {
  'use strict';
  const O = root.SBOdcs, UI = root.SBOdcsUI;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const h = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
  const btn = (cls, html, label, fn) => { const b = h('button', cls, html); b.type = 'button'; if (label) { b.title = label; b.setAttribute('aria-label', label); } if (fn) b.onclick = fn; return b; };
  const REFRESH_MS = 5000;
  const fmtT = t => t ? new Date(t).toLocaleString() : '—';
  const fmtLag = ms => ms >= 3600000 ? (ms / 3600000).toFixed(1) + ' h' : ms >= 60000 ? (ms / 60000).toFixed(1) + ' min' : Math.round(ms / 1000) + ' s';
  const TIME_MARKS = ['lastVisit', 'pokeAt', 'touchTalkAt', 'talkAt', 'userAt', 'reachAt', 'ateAt', 'actAt', 'wokeAt'];

  function mount(el, S, opts) {
    opts = Object.assign({ toast: m => console.log(m) }, opts || {});
    const rootEl = h('div', 'odcs odcs-dbg');
    el.append(rootEl);
    let view = null, dead = false, timer = null, auto = true, busy = false;
    const offs = [];

    let loading = false;
    async function load() {
      if (dead || busy || loading) return;
      loading = true;
      try { await S.ensure(); if (!S.ready()) { view = null; draw(); return; } const r = await S.debugGet(); view = r.view; draw(); }
      catch (e) { rootEl.innerHTML = ''; rootEl.append(h('div', 'odcs-msg err', esc(_t('컴패니언을 불러오지 못했어요: {0}', e.message)))); }
      finally { loading = false; }
    }
    /** a change: the answer brings the new state and view */
    async function send(body) {
      busy = true;
      try { const r = await S.debug(body); view = r.view; draw(); return r; }
      catch (e) { opts.toast(UI.errText(e)); draw(); return null; }
      finally { busy = false; }
    }
    const editing = () => { const a = document.activeElement; return !!(a && rootEl.contains(a) && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName)); };
    function tick() { clearTimeout(timer); if (dead) return; timer = setTimeout(async () => { if (auto && !editing() && !document.hidden) await load(); tick(); }, REFRESH_MS); }

    function sec(title, parent) { const s = h('section', 'odcs-sec odcs-dbg-sec'); s.append(h('h4', '', esc(title))); (parent || rootEl).append(s); return s; }
    function kv(rows) { const t = h('table', 'odcs-dbg-kv'); for (const [k, v] of rows) { const tr = h('tr'); tr.append(h('th', '', esc(k)), h('td', '', v)); t.append(tr); } return t; }

    function draw() {
      if (dead) return;
      const keep = rootEl.scrollTop;
      rootEl.innerHTML = '';
      const c = S.comp();
      if (!c || !c.setup || !view) { rootEl.append(h('div', 'odcs-msg', esc(_t('먼저 컴패니언을 설정하세요.')))); return; }
      // the head
      const head = h('div', 'odcs-head odcs-dbg-head');
      head.append(h('b', 'odcs-name', esc(c.name)), h('span', 'odcs-hearts', esc(`${c.setup.gender} · ${c.avatar.kind}${c.avatar.kind === 'human' ? ' ' + c.avatar.look : ''} · ${c.expression}`)));
      const al = h('label', 'odcs-check'), ab = h('input'); ab.type = 'checkbox'; ab.checked = auto;
      ab.onchange = () => { auto = ab.checked; };
      al.append(ab, document.createTextNode(' ' + _t('자동 새로 고침')));
      head.append(al, btn('odcs-ic', '⟳', _t('새로 고침'), () => load()));
      rootEl.append(head);
      drawState(c); drawDecay(c); drawGrowth(c); drawTemper(c); drawFreq(c); drawDerived(c); drawLife(c); drawMarks(c); drawEvents(c); drawLog(c);
      rootEl.scrollTop = keep;
    }

    /* 상태 값: both sides */
    function drawState(c) {
      const s = sec(_t('상태 값')), M = UI.LEVEL_NAMES(), G = UI.GROUP_NAMES(), grid = h('div', 'odcs-dbg-sides');
      for (const who of ['companion', 'user']) {
        const side = c.state[who], rest = view.rest[who], br = view.bondRest[who], lag = view.decay.lag[who] || {};
        const box = h('div', 'odcs-dbg-side');
        box.append(h('div', 'odcs-bars-t', esc(who === 'companion' ? c.name : _t('나'))));
        const row = (key, label, v, max, restV, step) => {
          const r = h('div', 'odcs-dbg-val'), rng = h('input'), num = h('input');
          rng.type = 'range'; rng.min = '0'; rng.max = String(max); rng.step = String(step); rng.value = String(v);
          num.type = 'number'; num.min = '0'; num.max = String(max); num.step = '0.1'; num.value = String(v);
          rng.setAttribute('aria-label', label); num.setAttribute('aria-label', label);
          rng.oninput = () => { num.value = rng.value; };
          const put = val => {
            const x = Number(val);
            if (!Number.isFinite(x)) return;
            const st = {}; st[who] = key === 'intimacy' || key === 'affinity' ? { [key]: x } : { [O.GROUP_OF[key]]: { [key]: x } };
            send({ state: st });
          };
          rng.onchange = () => put(rng.value); num.onchange = () => put(num.value);
          r.append(h('span', '', esc(label)), rng, num, h('em', '', esc(`→ ${restV}`) + (lag[key] ? ` <small>(+${esc(fmtLag(lag[key]))})</small>` : '')));
          box.append(r);
        };
        for (const g of O.GROUP_KEYS) {
          box.append(h('div', 'odcs-bars-g', esc(G[g])));
          for (const k of O.GROUPS[g]) row(k, M[k], side[g][k], O.LEVEL_MAX, rest[k], 1);
        }
        box.append(h('div', 'odcs-bars-g', esc(_t('관계'))));
        row('intimacy', _t('친밀도'), side.intimacy, O.INTIMACY_MAX, br.intimacy, 10);
        row('affinity', _t('호감도'), side.affinity, O.AFFINITY_MAX, br.affinity, 10);
        const r2 = h('div', 'odcs-row end'); r2.append(btn('odcs-btn', esc(_t('쉬는 값으로')), _t('쉬는 값으로'), () => send({ rest: who })));
        box.append(r2); grid.append(box);
      }
      s.append(grid, h('p', 'odcs-note', esc(_t('→ 뒤의 숫자는 시간이 지나면 돌아가는 값이고, 괄호 안은 아직 값을 움직이지 못하고 쌓인 감쇄 시간이에요.'))));
    }

    /* 시간에 따른 감쇄: the rates and time passing */
    function drawDecay(c) {
      const s = sec(_t('시간에 따른 감쇄')), de = UI.decayEditor(c.settings);
      s.append(de.el);
      const r = h('div', 'odcs-row end');
      r.append(btn('odcs-btn', esc(_t('기본값')), _t('기본값'), () => de.set(O.DECAY_DEFAULT)),
        btn('odcs-btn main', esc(_t('감쇄 속도 저장')), _t('감쇄 속도 저장'), async () => { de.err(''); const x = await send({ settings: { decay: de.get() } }); if (x) opts.toast(_t('저장했어요')); }));
      s.append(r);
      const sim = h('div', 'odcs-row odcs-dbg-sim');
      sim.append(h('span', 'odcs-note', esc(_t('시간 흐름 시뮬레이션'))));
      for (const [hrs, label] of [[1, _t('+{0}시간', 1)], [6, _t('+{0}시간', 6)], [24, _t('+{0}일', 1)], [168, _t('+{0}일', 7)], [720, _t('+{0}일', 30)]])
        sim.append(btn('odcs-btn', esc(label), label, () => send({ advance: hrs })));
      s.append(sim, h('p', 'odcs-note', esc(_t('시뮬레이션은 감쇄만 적용해요. 방문이나 오랜만의 재회 같은 이벤트는 일어나지 않아요.'))));
    }

    /* 증가율과 마일스톤: the intimacy milestones and the growth rates */
    function drawGrowth(c) {
      const s = sec(_t('증가율과 마일스톤')), g = view.growth, cur = g.settings, inputs = {};
      const field = (k, label, unit, min, max, step) => {
        const row = h('label', 'odcs-field odcs-decay-row'), i = h('input');
        i.type = 'number'; i.min = String(min); i.max = String(max); i.step = String(step); i.value = String(cur[k]); i.dataset.k = k;
        row.append(h('span', '', esc(label)), i, h('em', 'odcs-decay-half', esc(unit)));
        inputs[k] = i; return row;
      };
      const box = h('div', 'odcs-decay odcs-growth');
      O.GROWTH_MILESTONES.forEach((k, n) => box.append(field(k, _t('마일스톤 {0}', n + 1), _t('친밀도'), 1, O.INTIMACY_MAX - 1, 1)));
      const RATE = { int0: _t('친밀도 증가율: 마일스톤 1 전'), int1: _t('친밀도 증가율: 마일스톤 1–2'), int2: _t('친밀도 증가율: 마일스톤 2–3'), int3: _t('친밀도 증가율: 마일스톤 3부터'),
        aff2: _t('호감도 증가율: 마일스톤 2–3'), aff3: _t('호감도 증가율: 마일스톤 3부터') };
      for (const k of O.GROWTH_RATES) box.append(field(k, RATE[k], '×', 0, g.rateMax, 0.05));
      s.append(box);
      const r = h('div', 'odcs-row end');
      r.append(btn('odcs-btn', esc(_t('기본값')), _t('기본값'), () => { for (const k of O.GROWTH_KEYS) inputs[k].value = String(g.defaults[k]); }),
        btn('odcs-btn main', esc(_t('증가 설정 저장')), _t('증가 설정 저장'), async () => {
          const out = {}; for (const k of O.GROWTH_KEYS) out[k] = Number(inputs[k].value);
          const x = await send({ settings: { growth: out } }); if (x) opts.toast(_t('저장했어요'));
        }));
      s.append(r);
      for (const who of ['companion', 'user']) {
        const x = g.sides[who];
        s.append(h('p', 'odcs-note', esc(_t('{0}: 구간 {1} · 친밀도 ×{2} · 호감도 ×{3} · 다음 마일스톤 {4}', who === 'companion' ? c.name : _t('나'), x.stage, x.intimacyRate, x.affinityRate, x.next == null ? '—' : x.next))));
      }
      s.append(h('p', 'odcs-note', esc(_t('친밀도가 오를 때마다 지금 구간의 증가율을 곱해요(0이면 그 구간에서 멈춤). 호감도는 친밀도가 마일스톤 2에 닿아야 오르고, 그 전에는 시간이 지나도 600 아래에서 다시 오르지 않아요.'))));
    }

    /* 민감도와 경향성: the companion's temper, level by level */
    function drawTemper(c) {
      const s = sec(_t('민감도와 경향성')), tv = view.temper, cur = tv.settings, TN = UI.TEMPER_NAMES(), M = UI.LEVEL_NAMES(), G = UI.GROUP_NAMES(), inputs = { sens: {}, tend: {} };
      // the preset: picking one fills the fields (nothing is saved until 저장)
      const pr = h('div', 'odcs-row'), sel = h('select');
      sel.setAttribute('aria-label', _t('프리셋'));
      for (const id of tv.presets) { const o = h('option', '', esc(TN[id] || id)); o.value = id; sel.append(o); }
      const fill = t => { for (const k of O.LEVELS) { inputs.sens[k].value = String(t.sens[k]); inputs.tend[k].value = String(t.tend[k]); } };
      pr.append(h('span', '', esc(_t('지금: {0}', TN[tv.preset] || tv.preset))), sel,
        btn('odcs-btn', esc(_t('프리셋 불러오기')), _t('프리셋 불러오기'), () => fill(O.presetTemper(sel.value))));
      sel.value = tv.preset === 'custom' ? 'standard' : tv.preset;
      s.append(pr);
      const t = h('table', 'odcs-dbg-kv odcs-temper'), hr = h('tr');
      hr.append(h('th', '', ''), h('th', '', esc(_t('민감도 (×)'))), h('th', '', esc(_t('경향성 (+)'))));
      t.append(hr);
      const num = (part, k, min, max, step, label) => {
        const i = h('input'); i.type = 'number'; i.min = String(min); i.max = String(max); i.step = String(step); i.value = String(cur[part][k]);
        i.setAttribute('aria-label', label); inputs[part][k] = i; return i;
      };
      for (const g of O.GROUP_KEYS) {
        const gr = h('tr'); gr.append(h('th', 'odcs-bars-g', esc(G[g]))); t.append(gr);
        for (const k of O.GROUPS[g]) {
          const tr = h('tr'), a = h('td'), b = h('td');
          a.append(num('sens', k, 0, tv.sensMax, 0.05, _t('{0} 민감도', M[k])));
          b.append(num('tend', k, -tv.tendMax, tv.tendMax, 0.1, _t('{0} 경향성', M[k])));
          tr.append(h('th', '', esc(M[k])), a, b); t.append(tr);
        }
      }
      s.append(t);
      const r = h('div', 'odcs-row end');
      r.append(btn('odcs-btn', esc(_t('기본값')), _t('기본값'), () => fill(O.presetTemper('standard'))),
        btn('odcs-btn main', esc(_t('민감도·경향성 저장')), _t('민감도·경향성 저장'), async () => {
          const out = { sens: {}, tend: {} };
          for (const k of O.LEVELS) { out.sens[k] = Number(inputs.sens[k].value); out.tend[k] = Number(inputs.tend[k].value); }
          const x = await send({ settings: { temper: out } }); if (x) opts.toast(_t('저장했어요'));
        }));
      s.append(r, h('p', 'odcs-note', esc(_t('컴패니언의 기분·상태·정서 값이 이벤트로 바뀔 때마다 변화량 × 민감도 + 경향성만큼 움직여요. 경향성은 그 값을 움직이는 이벤트에만 더해지고, 시간에 따른 감쇄와 잠의 회복, 여기서 직접 정한 값에는 적용되지 않아요. 사용자 쪽 값에는 적용되지 않아요.'))));
    }

    /* 빈도 보정: the frequency correction factor, its next recovery step and the recovery time */
    function drawFreq(c) {
      const ROLL = () => ({ drop: _t('반감'), regain: _t('회복'), both: _t('반감 후 회복') }), pct = x => `${Math.round(x * 100)}%`;
      const s = sec(_t('빈도 보정')), fv = view.freq, L = fv.limits;
      const next = fv.next == null ? _t('최대 (회복할 것 없음)') : _t('{0} 뒤 {1}', fmtLag(fv.left), fv.after);
      s.append(kv([
        [_t('빈도 보정 계수'), `<code>${esc(fv.f)}</code> <small>(×${esc(fv.f)})</small>`],
        [_t('지난 변화'), esc(fv.roll ? ROLL()[fv.roll] : '—')],
        [_t('다음 회복'), esc(next)],
      ]));
      const fr = h('div', 'odcs-row'), fi = h('input');
      fi.type = 'number'; fi.min = '0'; fi.max = '1'; fi.step = '0.01'; fi.value = String(fv.f); fi.setAttribute('aria-label', _t('빈도 보정 계수'));
      fr.append(h('span', '', esc(_t('빈도 보정 계수'))), fi,
        btn('odcs-btn', esc(_t('계수 적용')), _t('빈도 보정 계수 적용'), () => send({ freq: Number(fi.value) })),
        btn('odcs-btn', esc(_t('1로')), _t('빈도 보정 계수를 1로'), () => send({ freq: 1 })));
      s.append(fr);
      const row = h('label', 'odcs-field odcs-decay-row'), ei = h('input');
      ei.type = 'number'; ei.min = String(L.min); ei.max = String(L.max); ei.step = '1'; ei.value = String(fv.settings.every);
      row.append(h('span', '', esc(_t('회복 시간'))), ei, h('em', 'odcs-decay-half', esc(_t('분'))));
      const box = h('div', 'odcs-decay'); box.append(row); s.append(box);
      const r = h('div', 'odcs-row end');
      r.append(btn('odcs-btn', esc(_t('기본값')), _t('기본값'), () => { ei.value = String(fv.defaults.every); }),
        btn('odcs-btn main', esc(_t('회복 시간 저장')), _t('회복 시간 저장'), async () => {
          const x = await send({ settings: { freq: { every: Number(ei.value) } } }); if (x) opts.toast(_t('저장했어요'));
        }));
      s.append(r, h('p', 'odcs-note', esc(_t('상호작용(감정표현, 건드리기, 메시지, 말 걸기, 식사, 일상, 재우기, 깨우기)마다 기분·상태·정서 변화량에 이 계수를 곱한 뒤 계수가 바뀌어요. {0} 확률로 반으로 줄고, {1} 확률로 {2} − {2} × 계수만큼 오르고, {3} 확률로 반으로 줄어든 다음 다시 올라요. 회복 시간마다 계수가 {4}보다 작으면 {5}로, {4} 이상이면 {6} − {6} × 계수만큼 올라 1까지 돌아와요. 친밀도·호감도에는 곱하지 않아요.', pct(fv.odds.drop), pct(fv.odds.regain), fv.regain, pct(fv.odds.both), L.low, L.reset, L.gain))));
    }

    /* 파생 값: what the state leads to */
    function drawDerived(c) {
      const s = sec(_t('파생 값')), v = view, SP = UI.SPOT_NAMES();
      const touch = Object.keys(v.touch).map(r => `${esc(SP[r] || r)} <code>${esc(v.touch[r])}</code>`).join(' · ');
      const talk = v.talk.intimacy ? (v.talk.cooldownLeft ? _t('대기 {0}초', Math.ceil(v.talk.cooldownLeft / 1000)) : _t('가능')) : _t('친밀도 {0} 미만', v.limits.touchTalk.intimacy);
      s.append(kv([
        [_t('감정표현 상태'), `<code>${esc(v.emoteState)}</code> <small>(tense: tension ≥ 110 · calm ≤ 70 / down: happy ≤ 80 · hope ≤ 60 / bright: happy ≥ 140)</small>`],
        [_t('감정표현 표정 덧씌움'), `<code>${esc(v.emoteOver || '—')}</code> <small>(flustered: embarrassment ≥ 120 / drowsy: consciousness ≤ 60)</small>`],
        [_t('유대'), `<code>${esc(v.bond || '—')}</code> <small>(fond ≥ ${v.limits.fond} · cool &lt; ${v.limits.cool})</small>`],
        [_t('건드리기 반응'), touch],
        [_t('터치 대화 조건'), esc(talk)],
        [_t('먼저 말 걸기'), reachRow(v)],
        [_t('성격 태그'), esc((c.persona.traits || []).map(t => UI.TRAIT_NAMES()[t] || t).join(', ') || '—')],
      ]));
    }

    // the reach-out now: whether it is on, when it comes, how eager (drive), why and which emote, the LLM's chance
    function reachRow(v) {
      const r = v.reach, E = UI.EMOTE_NAMES();
      const when = !r.settings.on ? _t('꺼짐') : r.quiet ? _t('쉬는 중 (응답 없이 {0}번)', r.run) : r.next ? _t('{0} 뒤', fmtLag(r.left)) : '—';
      const talk = r.mayTalk ? `${Math.round(r.talkChance * 100)}%` : _t('친밀도 {0}·호감도 {1} 미만', 500, 400);
      return `${esc(when)} · ${esc(r.settings.min)}-${esc(r.settings.max)} min · drive <code>${esc(r.drive)}</code> · <code>${esc(r.why)}</code> → ${esc(O.EMOTES[r.emote].icon + ' ' + (E[r.emote] || r.emote))}`
        + ` · LLM ${esc(talk)}${r.asleep ? ' · <code>asleep</code>' : ''} <small>(asleep: consciousness ≤ ${v.limits.reach.sleep} / ${_t('응답 없이 {0}번이면 쉼', v.limits.reach.run)})</small>`;
    }

    /* 생활: sleep, meals and everyday activities */
    function drawLife(c) {
      const s = sec(_t('생활')), l = view.life, D = UI.DAILY_NAMES(), L = UI.LIFE_NAMES();
      const sl = l.sleep, WOKE = { time: _t('최대 취침 시간을 채움'), early: _t('스스로 일찍 깸'), user: _t('사용자가 깨움') };
      const sleepRow = sl ? `<code>asleep</code> · ${esc(fmtT(sl.at))} → ${esc(fmtT(sl.wakeAt))} ${sl.early ? `<small>(${esc(_t('일찍 깸'))})</small>` : ''} · ${esc(_t('최대 {0}', fmtT(sl.until)))} · ${esc(_t('{0} 남음', fmtLag(sl.left)))}`
        : `<code>awake</code>`;
      const total = Object.keys(l.weights).reduce((a, k) => a + l.weights[k], 0) || 1;
      const w = h('span', 'odcs-dbg-weights');
      for (const k of O.DAILY_IDS) w.append(h('span', '', `${esc(O.DAILY[k].icon + ' ' + (D[k] || k))} <code>${esc(l.weights[k])}</code> <small>${Math.round(l.weights[k] / total * 100)}%</small>`));
      s.append(kv([
        [_t('잠'), sleepRow],
        [_t('최근에 깬 방식'), l.woke ? `<code>${esc(l.woke)}</code> ${esc(WOKE[l.woke] || '')} · ${esc(fmtT(l.wokeAt))}` : '—'],
        [_t('마지막 식사'), esc(fmtT(l.ateAt))],
        [_t('마지막 일상 동작'), l.act ? `${esc(O.DAILY[l.act].icon + ' ' + (D[l.act] || l.act))} · ${esc(fmtT(l.actAt))}` : '—'],
        [_t('일상 동작 가중치'), w],
        [_t('LLM에 전하는 최근 일'), esc(l.recent.join(' / ') || '—')],
        [_t('규칙'), `<small>${esc(_t('잠든 뒤 의식 ≤ {0}, 일찍 깰 확률 {1}% (최대 취침 시간의 {2}% 이후), 허기 < {3}이면 배부름', l.limits.doze, Math.round(l.limits.early * 100), Math.round(l.limits.earlyFrom * 100), l.limits.full))}</small>`],
      ]));
      const fire = async body => { const r = await send(body); if (r) opts.toast(UI.lifeLine(r.result.life) + ` (${r.result.expression})`); };
      const row = h('div', 'odcs-row');
      for (const [k, icon] of [['sleep', '💤'], ['wake', '☀️'], ['eat', '🍚'], ['daily', '🎲'], ['call', '👋']]) {
        const b = btn('odcs-btn odcs-dbg-mini', esc(icon + ' ' + L[k]), L[k], () => fire({ life: k }));
        b.disabled = k === 'wake' ? !sl : !!sl;
        row.append(b);
      }
      const acts = h('div', 'odcs-row');
      for (const k of O.DAILY_IDS) { const b = btn('odcs-btn odcs-dbg-mini', esc(O.DAILY[k].icon + ' ' + (D[k] || k)), D[k] || k, () => fire({ life: k })); b.disabled = !!sl; acts.append(b); }
      const se = UI.sleepEditor(c.settings), r2 = h('div', 'odcs-row end');
      r2.append(btn('odcs-btn', esc(_t('기본값')), _t('기본값'), () => se.set(O.SLEEP_DEFAULT)),
        btn('odcs-btn main', esc(_t('잠 설정 저장')), _t('잠 설정 저장'), async () => { se.err(''); const x = await send({ settings: { sleep: se.get() } }); if (x) opts.toast(_t('저장했어요')); }));
      s.append(row, acts, se.el, r2, h('p', 'odcs-note', esc(_t('패널의 일상 인터랙션과 같은 동작이에요. 동작 버튼은 그 일상 동작을 골라서 해요.'))));
    }

    /* 표정·표식 */
    function drawMarks(c) {
      const s = sec(_t('표정과 표식'));
      const sel = h('select'); sel.setAttribute('aria-label', _t('표정'));
      for (const x of O.EXPRESSIONS) { const o = h('option', '', esc(x)); o.value = x; sel.append(o); }
      sel.value = c.expression;
      sel.onchange = () => send({ expression: sel.value });
      const er = h('label', 'odcs-field'); er.append(h('span', '', esc(_t('표정'))), sel); s.append(er);
      const rows = O.DEBUG_MARKS.map(k => {
        const v = c.marks[k] || 0, td = h('span', '', esc(TIME_MARKS.indexOf(k) >= 0 ? `${fmtT(v)}` : String(v)));
        const b = btn('odcs-btn odcs-dbg-mini', esc(_t('0으로')), _t('0으로'), () => send({ marks: { [k]: 0 } })); b.disabled = !v;
        const cell = h('span', 'odcs-dbg-mark'); cell.append(td, b);
        return [k, cell];
      });
      const t = h('table', 'odcs-dbg-kv');
      for (const [k, cell] of rows) { const tr = h('tr'), td = h('td'); td.append(cell); tr.append(h('th', '', esc(k)), td); t.append(tr); }
      const tr = h('tr'); tr.append(h('th', '', 'lastDecay'), h('td', '', esc(fmtT(c.marks.lastDecay)))); t.append(tr);
      s.append(t);
    }

    /* 이벤트 실행: emotes and touches, without the LLM */
    function drawEvents(c) {
      const s = sec(_t('이벤트 실행')), E = UI.EMOTE_NAMES(), SP = UI.SPOT_NAMES();
      const em = h('div', 'odcs-row');
      for (const id of Object.keys(O.EMOTES)) em.append(btn('odcs-btn odcs-dbg-mini', esc(O.EMOTES[id].icon + ' ' + E[id]), E[id], async () => { const r = await send({ emote: id }); if (r) opts.toast(`${id} → ${r.result.expression}${r.result.reply ? ' · ' + r.result.reply.emote : ''}`); }));
      const tc = h('div', 'odcs-row');
      for (const rg of O.TOUCH_REGIONS[view.touchKind]) tc.append(btn('odcs-btn odcs-dbg-mini', esc('👆 ' + (SP[rg] || rg)), SP[rg] || rg, async () => { const r = await send({ touch: rg }); if (r) opts.toast(`${rg} → ${r.result.how} (${r.result.expression})`); }));
      const rc = h('div', 'odcs-row');
      rc.append(btn('odcs-btn odcs-dbg-mini', esc('💬 ' + _t('먼저 말 걸기')), _t('먼저 말 걸기'), async () => {
        const r = await send({ reach: true }); if (!r) return;
        const x = r.result.reach;
        opts.toast(x.emote ? `${x.why} → ${x.icon} ${x.emote}` : x.kind);
      }));
      s.append(em, tc, rc, h('p', 'odcs-note', esc(_t('패널과 아바타가 보내는 것과 같은 이벤트예요. LLM은 부르지 않아요.'))));
    }

    /* 이벤트 기록 */
    function drawLog(c) {
      const s = sec(_t('이벤트 기록')), list = h('ol', 'odcs-dbg-log');
      for (const l of c.log.slice().reverse()) list.append(h('li', '', `<time>${esc(fmtT(l.t))}</time> <code>${esc(l.ev)}</code> ${esc(l.d)}`));
      if (!c.log.length) list.append(h('li', 'odcs-note', '—'));
      const r = h('div', 'odcs-row end'); r.append(btn('odcs-btn', esc(_t('기록 지우기')), _t('기록 지우기'), () => send({ clearLog: true })));
      s.append(list, r);
    }

    // another view changed the companion (an emote, a chat): read the view again
    offs.push(S.on(ev => { if ((ev === 'all') && !busy) load(); }));
    load(); tick();
    return { el: rootEl, reload: load, destroy() { if (dead) return; dead = true; clearTimeout(timer); for (const f of offs) f(); rootEl.remove(); } };
  }

  root.SBOdcsDebug = { mount };
})(typeof self !== 'undefined' ? self : this);
