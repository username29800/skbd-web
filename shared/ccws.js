/*
 * ccws-web shared definitions — used by the server (ccws/server.js) and the browser (ccws/web/*).
 *
 * Objects (things an avatar carries, places and uses) are kept as .sbml documents of kind "ccws-object":
 *
 *   <sbml format="sbml" version="1" kind="ccws-object">
 *     <object id="o1a2b3c4d5e" kind="textpad" name="journal" by="abc1234" created="…"/>
 *     <place floor="3" x="412"/>                              only while the object lies on the map
 *     <state code="4-9f2c1a">                                  the state code of the last atomic save
 *       <data>{ … JSON: app state, bindings … }</data>
 *       <text ext="md">…</text>                                textpad: its one bound text entry
 *       <canvas n="1" name="sketch 1">…canvas .sbml…</canvas>  sketchboard: its bound canvases (escaped documents)
 *       <channel id="c…" key="…" name="…"/>                    mirror: a reference to its one channel data entry
 *                                                              (the channel itself is kept by the server)
 *     </state>
 *   </sbml>
 *
 * The map's fixed parts (MapObj) are .sbml too, kind "ccws-map": <floor n= kind= width=><mapobj id= kind= x= …/></floor>.
 * Object ids are "o" + 10 hex digits; inside the server they are named ob:<id> (the ob: name prefix).
 *
 * Player data (what a player keeps in the browser: the bag, the pockets, the avatar, preferences) is kept in the skbd
 * format — the JSON encoding of the sboard exchange documents (shared/exchange.js) — with two ccws kinds:
 *
 *   { format: 'skbd', version: 1, kind: 'ccws-object', app: 'sboard', savedAt,
 *     object: { id, kind, name, by, created, code, data, text?, canvases?, channel? },   the same fields as the .sbml
 *     bag?: { slot, hidden, broken, t } }                       where it lies in the bag (absent in an exported file)
 *   { format: 'skbd', version: 1, kind: 'ccws-player', app: 'sboard', savedAt, instance,
 *     player: { avatar: { floor, x }, hand, tutorial, welcomed, pad, … },
 *     objects?: [ { object, bag } ] }                           the whole bag (a backup file; the browser keeps each
 *                                                               object as its own ccws-object document)
 * The server keeps placed objects as .sbml (wspc entries); an object is converted when it is placed or picked up.
 *
 * Workspace floors also hold boards and a vault (MapObjs whose data is a wspc entry in the floor's ccws folder):
 *   <sbml format="sbml" version="1" kind="ccws-board" board="quest|bounty|memo|image"> <item …attrs>…</item> </sbml>
 *     quest   id name priority (1-5) phases done state (active|paused|stopped|completed) by t
 *     bounty  id by t type title reward state (open|paused|stopped|done) closedBy closedAt editedBy editedAt; <body> markdown,
 *             <attach type="object" name kind>object .sbml</attach>* or <attach type="entry" entry name ext/>*
 *     memo    id t color; <text>   (anonymous: no author is kept)
 *     image   id t title mime; <data> base64
 *   { format: 'skbd', version: 1, kind: 'ccws-vault', app: 'sboard', gold, ledger: [{ t, by, amount, reason }] }
 * Placed objects may lie on a floor's upper deck (<place level="1">) once the floor is extended through the shop.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./exchange.js'));
  else root.SBCcws = factory(root.SBExchange);
})(typeof self !== 'undefined' ? self : this, function (X) {
  'use strict';
  const OID = /^o[0-9a-f]{10}$/;
  const NAME = /^[^\x00-\x1f<>]{1,40}$/u;
  /** object kinds: tool = opens an app in a popup when used */
  const KINDS = {
    calc: { label: '공학용 계산기', icon: '∑', tool: true, desc: '공학용·그래핑 계산기. 레지스터, 계산 기록, 그래프, 스크립트가 이 오브젝트에 저장됩니다.' },
    convert: { label: '변환의 서판', icon: '⇄', tool: true, desc: '데이터 변환: 문자열과 인코딩된 바이트, 진법 변환, 해시. 입력해 둔 내용이 오브젝트에 남습니다.' },
    sketch: { label: '스케치보드', icon: '✎', tool: true, desc: 'sboard 패드 (원본 skbd-web, session 모드 고정). 이 오브젝트에 묶인 캔버스를 여러 개 만들어 씁니다.' },
    textpad: { label: '텍스트패드', icon: '📜', tool: true, desc: 'wspc-web 텍스트 에디터. 이 오브젝트에 묶인 텍스트 엔트리 하나를 씁니다.' },
    mirror: { label: '대화용 거울', icon: '🪞', tool: true, desc: '채팅 채널 하나를 가리키는 거울. 가방에서 거울 조각을 만들어 맵에 놓으면, 그 조각을 주운 사람이 채널에 들어옵니다. 채널이 사라지면 깨진 거울이 됩니다.' },
    shard: { label: '거울 조각', icon: '◇', tool: true, desc: '대화용 거울의 조각. 쓰면 그 거울의 채널에 들어갑니다. 써도 사라지지 않고 가방에 남습니다.' },
    note: { label: '쪽지', icon: '✉', tool: true, desc: '짧은 글 한 장. 맵에 두면 지나가는 사람이 읽을 수 있습니다.' },
    lantern: { label: '랜턴', icon: '🏮', tool: true, desc: '불을 켜고 끌 수 있는 랜턴. 켜진 상태가 저장됩니다.' },
    crate: { label: '나무 상자', icon: '▣', tool: false, desc: '이름표를 붙일 수 있는 나무 상자. 자리 표시나 장식에 씁니다.' },
    ball: { label: '던지는 공', icon: '●', tool: false, throwable: true, desc: '손에 들고 t를 누르면 바라보는 쪽으로 던집니다. 떨어진 자리에 놓이고, 다른 사람도 날아가는 것을 봅니다.' },
  };
  /** fixed map parts */
  const MAPOBJS = {
    elevator: { label: '엘리베이터', interact: true },
    npc: { label: '안내인', interact: true },
    board: { label: '게시판', interact: true },
    sign: { label: '층 안내판', interact: true },
    shelf: { label: '서고', interact: true },
    torch: { label: '횃불', interact: true },
    window: { label: '창문', interact: false },
    banner: { label: '깃발', interact: false },
    pillar: { label: '기둥', interact: false },
    table: { label: '탁자', interact: false },
    door: { label: '성문', interact: false },
    // workspace floors: boards, the vault, the shop (their data is kept in the floor's workspace)
    quest: { label: '퀘스트 게시판', interact: true, verb: '퀘스트 보기' },
    bounty: { label: '현상금 게시판', interact: true, verb: '현상금 보기' },
    memo: { label: '메모 게시판', interact: true, verb: '메모 보기' },
    image: { label: '이미지 게시판', interact: true, verb: '이미지 보기' },
    vault: { label: '금고', interact: true, verb: '금고 열기' },
    shop: { label: '상점', interact: true, verb: '상점 열기' },
    ladder: { label: '사다리', interact: true, verb: '오르내리기' },
    // bought in the shop (decorations; the sound ones play when used)
    plant: { label: '화분', interact: false, deco: true },
    painting: { label: '그림 액자', interact: false, deco: true },
    statue: { label: '석상', interact: false, deco: true },
    rug: { label: '양탄자', interact: false, deco: true },
    candelabra: { label: '촛대', interact: false, deco: true },
    musicbox: { label: '오르골', interact: true, deco: true, sound: true, verb: '음악 듣기' },
    bell: { label: '종', interact: true, deco: true, sound: true, verb: '종 치기' },
    gramophone: { label: '축음기', interact: true, deco: true, sound: true, verb: '배경 음악 켜기/끄기' },
  };
  const BOARDS = ['quest', 'bounty', 'memo', 'image'];
  const BOUNTY_TYPES = { bug: '오류/버그', add: '추가', remove: '삭제', review: '검토', decide: '결정', publish: '공개', milestone: '마일스톤' };
  const COLORS = { red: '#c0392b', blue: '#2f6fb0', green: '#2f8a4f', purple: '#7a3fa0', gold: '#d9a52e', white: '#e8e4da' };
  const SHAPES = { round: '둥근', square: '네모난', star: '별' };
  /** the shop: decorations (placed where the buyer stands), special objects (into the buyer's bag), the floor extension */
  const SHOP = [
    { id: 'expand', type: 'expand', label: '층 확장', price: 300, desc: '층 가운데 높이에 새 바닥을 만들고 엘리베이터 옆에 사다리를 놓습니다. 새 바닥에도 오브젝트를 놓을 수 있습니다.' },
    { id: 'plant', type: 'deco', label: '화분', price: 20, desc: '초록 화분' },
    { id: 'painting', type: 'deco', label: '그림 액자', price: 40, desc: '벽에 거는 풍경화', colors: true },
    { id: 'statue', type: 'deco', label: '석상', price: 80, desc: '돌로 깎은 기사상' },
    { id: 'rug', type: 'deco', label: '양탄자', price: 25, desc: '바닥에 까는 양탄자', colors: true },
    { id: 'candelabra', type: 'deco', label: '촛대', price: 30, desc: '세 갈래 촛대' },
    { id: 'musicbox', type: 'deco', label: '오르골', price: 60, desc: 'f로 짧은 곡을 연주합니다' },
    { id: 'bell', type: 'deco', label: '종', price: 35, desc: 'f로 종을 칩니다 (효과음)' },
    { id: 'gramophone', type: 'deco', label: '축음기', price: 90, desc: 'f로 이 층의 배경 음악을 켜고 끕니다' },
    { id: 'lantern', type: 'object', kind: 'lantern', label: '장식 랜턴', price: 15, desc: '여러 색과 모양의 랜턴 (가방으로)', colors: true, shapes: true },
    { id: 'ball', type: 'object', kind: 'ball', label: '던지는 공', price: 10, desc: '손에 들고 t로 던집니다 (가방으로)', colors: true },
  ];
  const DECK_H = 92, LADDER_DX = 56; // the upper deck: this many px above the ground; the ladder: right of the elevator
  const LOBBY_WIDTH = 1600, FLOOR_WIDTH = 2400, ELEVATOR_X = 120;

  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const attrs = o => Object.keys(o).filter(k => o[k] != null && o[k] !== '').map(k => ` ${k}="${esc(o[k])}"`).join('');
  const doc = (kind, inner) => `<?xml version="1.0" encoding="UTF-8"?>\n<sbml format="sbml" version="1" kind="${kind}">\n${inner}\n</sbml>\n`;
  const fail = m => { const e = new Error(m); e.ccws = true; return e; };

  function check(o) {
    if (!o || typeof o !== 'object') throw fail('an object is required');
    if (!OID.test(o.id || '')) throw fail('object id must be o + 10 hex digits');
    if (!KINDS[o.kind]) throw fail('object kind must be one of ' + Object.keys(KINDS).join(', '));
    const name = String(o.name == null ? KINDS[o.kind].label : o.name).replace(/\s+/g, ' ').trim();
    if (!NAME.test(name)) throw fail('object name: 1-40 characters, no < > or control characters');
    if (o.data != null && (typeof o.data !== 'object' || Array.isArray(o.data))) throw fail('object data must be a JSON object');
    if (o.canvases != null && (!Array.isArray(o.canvases) || o.canvases.length > 32)) throw fail('at most 32 canvases per object');
    if (o.text != null && (typeof o.text !== 'object' || typeof o.text.body !== 'string')) throw fail('object text: { ext, body }');
    if (o.text && o.kind !== 'textpad') throw fail('only a textpad holds a text entry');
    if (o.canvases && o.canvases.length && o.kind !== 'sketch') throw fail('only a sketchboard holds canvases');
    if (o.channel != null && o.kind !== 'mirror') throw fail('only a mirror refers to a channel data entry');
    if (o.channel != null && (typeof o.channel !== 'object' || !/^c[0-9a-f]{10}$/.test(o.channel.id || '') || !/^[0-9a-f]{8,64}$/.test(o.channel.key || ''))) throw fail('a mirror refers to its channel as { id, key, name }');
    return name;
  }
  /** object -> .sbml text */
  function encode(o) {
    const name = check(o), inner = [];
    inner.push(`  <object${attrs({ id: o.id, kind: o.kind, name, by: o.by || null, created: o.created || null })}/>`);
    if (o.floor != null) inner.push(`  <place${attrs({ floor: o.floor | 0, x: Math.round(+o.x || 0), level: o.level ? 1 : null })}/>`);
    const st = [];
    st.push(`    <data>${esc(JSON.stringify(o.data || {}))}</data>`);
    if (o.text) st.push(`    <text${attrs({ ext: /^[a-z0-9]{1,8}$/.test(o.text.ext || '') ? o.text.ext : 'txt' })}>${esc(o.text.body)}</text>`);
    (o.canvases || []).forEach((c, k) => st.push(`    <canvas${attrs({ n: c.n || k + 1, name: c.name || `canvas ${k + 1}` })}>${esc(c.doc || '')}</canvas>`));
    if (o.channel) st.push(`    <channel${attrs({ id: o.channel.id, key: o.channel.key, name: o.channel.name || null })}/>`);
    inner.push(`  <state${attrs({ code: o.code || '0' })}>\n${st.join('\n')}\n  </state>`);
    return doc('ccws-object', inner.join('\n'));
  }
  const isObjectDoc = t => /^\s*(<\?xml[^>]*\?>\s*)?<sbml[^>]*\bkind="ccws-object"/.test(String(t || ''));
  /** .sbml text -> object (throws on a bad document) */
  function decode(text) {
    let r;
    try { r = X.parseXML(String(text)); } catch (e) { throw fail('bad object document: ' + e.message); }
    if (r.name !== 'sbml' || r.attrs.kind !== 'ccws-object') throw fail('not a ccws object document');
    const ob = r.children.find(c => c.name === 'object');
    if (!ob) throw fail('an object document starts with <object/>');
    const pl = r.children.find(c => c.name === 'place'), st = r.children.find(c => c.name === 'state');
    const o = { id: ob.attrs.id, kind: ob.attrs.kind, name: ob.attrs.name, by: ob.attrs.by || null, created: ob.attrs.created ? +ob.attrs.created : null, code: st ? st.attrs.code || '0' : '0', data: {} };
    if (pl) { o.floor = parseInt(pl.attrs.floor, 10); o.x = Number(pl.attrs.x) || 0; if (pl.attrs.level === '1') o.level = 1; }
    if (st) {
      const d = st.children.find(c => c.name === 'data');
      if (d && d.text.trim()) { try { o.data = JSON.parse(d.text); } catch (e) { throw fail('object data is not JSON'); } }
      const t = st.children.find(c => c.name === 'text');
      if (t) o.text = { ext: t.attrs.ext || 'txt', body: t.text };
      const cs = st.children.filter(c => c.name === 'canvas');
      if (cs.length) o.canvases = cs.map(c => ({ n: parseInt(c.attrs.n, 10) || 1, name: c.attrs.name || '', doc: c.text }));
      const ch = st.children.find(c => c.name === 'channel');
      if (ch && ch.attrs.id) o.channel = { id: ch.attrs.id, key: ch.attrs.key, name: ch.attrs.name || '' }; // a reference (an earlier copy of the document is dropped)
    }
    if (o.kind === 'mirror' && o.data.channel) { // earlier mirrors kept the reference in their data
      if (!o.channel) o.channel = o.data.channel;
      o.data = Object.assign({}, o.data); delete o.data.channel;
    }
    check(o);
    return o;
  }
  /* ---------------- skbd (player data) ---------------- */
  const SKBD = (kind, body) => Object.assign({ format: 'skbd', version: 1, kind, app: 'sboard', savedAt: Date.now() }, body);
  /** the object's fields as plain JSON (validated; no map place) */
  function body(o) {
    const name = check(o), b = { id: o.id, kind: o.kind, name, by: o.by || null, created: o.created || null, code: o.code || '0', data: o.data || {} };
    if (o.text) b.text = { ext: /^[a-z0-9]{1,8}$/.test(o.text.ext || '') ? o.text.ext : 'txt', body: o.text.body };
    if (o.canvases && o.canvases.length) b.canvases = o.canvases.map((c, k) => ({ n: c.n || k + 1, name: c.name || `canvas ${k + 1}`, doc: c.doc || '' }));
    if (o.channel) b.channel = { id: o.channel.id, key: o.channel.key, name: o.channel.name || '' };
    return b;
  }
  function fromBody(b) {
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw fail('a ccws-object document holds an object');
    const o = { id: b.id, kind: b.kind, name: b.name, by: b.by || null, created: b.created != null ? +b.created : null, code: String(b.code || '0'), data: b.data || {} };
    if (b.text != null) o.text = { ext: b.text.ext || 'txt', body: b.text.body };
    if (b.canvases != null) o.canvases = b.canvases;
    if (b.channel != null) o.channel = b.channel;
    check(o);
    return o;
  }
  const SLOT = v => (Number.isInteger(v) && v >= 1 && v <= 9 ? v : null);
  const bagOf = b => (b && typeof b === 'object' ? { slot: SLOT(b.slot), hidden: !!b.hidden, broken: !!b.broken, t: +b.t || 0 } : null);
  /** object (+ its place in the bag) -> .skbd text */
  function encodeSkbd(o, bag) {
    const d = SKBD('ccws-object', { object: body(o) });
    if (bag) d.bag = bagOf(bag);
    return JSON.stringify(d);
  }
  function parseSkbd(text, kind) {
    let d;
    try { d = JSON.parse(String(text)); } catch (e) { throw fail('bad skbd document: ' + e.message); }
    if (!d || d.format !== 'skbd' || d.app !== 'sboard' && d.app != null) throw fail('not an skbd document');
    if (d.version !== 1) throw fail('unsupported skbd version ' + d.version);
    if (d.kind !== kind) throw fail(`not a ${kind} document (kind ${d.kind})`);
    return d;
  }
  /** .skbd text -> { object, bag } */
  function decodeSkbd(text) { const d = parseSkbd(text, 'ccws-object'); return { object: fromBody(d.object), bag: bagOf(d.bag) }; }
  /** an object document in either encoding (an imported file) -> object */
  const decodeAny = text => (/^\s*\{/.test(String(text)) ? decodeSkbd(text).object : decode(text));
  /** player data -> .skbd text; objects: [{ object, bag }] for a backup file */
  function encodePlayer(p) {
    const d = SKBD('ccws-player', { instance: p.instance || null, player: Object.assign({}, p.player || {}) });
    if (p.objects) d.objects = p.objects.map(x => ({ object: body(x.object), bag: bagOf(x.bag) || { slot: null, hidden: false, broken: false, t: 0 } }));
    return JSON.stringify(d);
  }
  function decodePlayer(text) {
    const d = parseSkbd(text, 'ccws-player');
    if (!d.player || typeof d.player !== 'object' || Array.isArray(d.player)) throw fail('a ccws-player document holds player: { … }');
    const out = { instance: d.instance || null, player: d.player, savedAt: d.savedAt || null };
    if (d.objects != null) {
      if (!Array.isArray(d.objects)) throw fail('objects must be a list');
      out.objects = d.objects.map(x => ({ object: fromBody(x && x.object), bag: bagOf(x.bag) }));
    }
    return out;
  }

  /** the summary the map shows (no state) */
  const summary = o => ({ id: o.id, kind: o.kind, name: o.name, by: o.by, floor: o.floor, x: o.x, level: o.level ? 1 : 0, code: o.code, lit: o.kind === 'lantern' ? !!(o.data && o.data.lit) : undefined,
    color: o.data && COLORS[o.data.color] ? o.data.color : undefined, shape: o.data && SHAPES[o.data.shape] ? o.data.shape : undefined,
    note: o.kind === 'note' || o.kind === 'crate' ? String((o.data && o.data.text) || '').slice(0, 200) : undefined,
    broken: o.kind === 'mirror' ? !!(o.data && o.data.broken) : undefined });

  /* ---------------- MapObj (.sbml, kind ccws-map) ---------------- */
  /** the default MapObjs of a floor: the lobby (n = 1) or a workspace floor */
  function defaultFloor(n, name) {
    const objs = [], add = (kind, x, extra) => objs.push(Object.assign({ id: `m${n}-${objs.length + 1}`, kind, x }, extra || {}));
    if (n === 1) {
      add('door', 40);
      add('elevator', ELEVATOR_X + 140);
      add('pillar', 460); add('torch', 520); add('npc', 600, { name: '안내인 엘레노어' });
      add('board', 760, { name: '공지와 튜토리얼' }); add('torch', 900); add('window', 1000); add('pillar', 1100);
      add('banner', 1200); add('window', 1320); add('torch', 1440); add('pillar', 1540);
      return { n, kind: 'lobby', name: name || '로비', width: LOBBY_WIDTH, objs };
    }
    add('elevator', ELEVATOR_X); add('sign', 260, { name: name || `${n}층` }); add('shelf', 380);
    add('quest', 520); add('bounty', 660); add('memo', 800); add('image', 940); add('vault', 1090); add('shop', 1240);
    for (let x = 1400; x < FLOOR_WIDTH - 60; x += 220) {
      const k = Math.round((x - 1400) / 220) % 5;
      add(k === 0 ? 'torch' : k === 1 ? 'window' : k === 2 ? 'pillar' : k === 3 ? 'banner' : 'table', x);
    }
    return { n, kind: 'floor', name: name || `${n}층`, width: FLOOR_WIDTH, objs };
  }
  function encodeMap(floors) {
    return doc('ccws-map', floors.map(f => `  <floor${attrs({ n: f.n, kind: f.kind, name: f.name, width: f.width, ws: f.ws || null, deck: f.deck ? 1 : null })}>\n` +
      f.objs.map(o => `    <mapobj${attrs({ id: o.id, kind: o.kind, x: Math.round(o.x), name: o.name || null, level: o.level ? 1 : null, color: o.color || null, by: o.by || null })}/>`).join('\n') + '\n  </floor>').join('\n'));
  }
  function decodeMap(text) {
    const r = X.parseXML(String(text));
    if (r.name !== 'sbml' || r.attrs.kind !== 'ccws-map') throw fail('not a ccws map document');
    return r.children.filter(c => c.name === 'floor').map(f => ({
      n: parseInt(f.attrs.n, 10), kind: f.attrs.kind === 'lobby' ? 'lobby' : 'floor', name: f.attrs.name || '', width: parseInt(f.attrs.width, 10) || FLOOR_WIDTH, ws: f.attrs.ws || null, deck: f.attrs.deck === '1' ? 1 : 0,
      objs: f.children.filter(c => c.name === 'mapobj' && MAPOBJS[c.attrs.kind]).map(o => {
        const m = { id: o.attrs.id, kind: o.attrs.kind, x: Number(o.attrs.x) || 0, name: o.attrs.name || undefined };
        if (o.attrs.level === '1') m.level = 1;
        if (COLORS[o.attrs.color]) m.color = o.attrs.color;
        if (o.attrs.by) m.by = o.attrs.by;
        return m;
      }),
    }));
  }

  /* ---------------- boards (.sbml, kind ccws-board) and the vault (.skbd, kind ccws-vault) ---------------- */
  const BOARD_FIELDS = { // attrs (numbers marked #) and child texts per board
    quest: { attrs: ['id', 'name', '#priority', '#phases', '#done', 'state', 'by', '#t', '#updated'], texts: [] },
    bounty: { attrs: ['id', 'by', '#t', 'type', 'title', '#reward', 'state', 'closedBy', '#closedAt', 'editedBy', '#editedAt'], texts: ['body'] },
    memo: { attrs: ['id', '#t', 'color'], texts: ['text'] },
    image: { attrs: ['id', '#t', 'title', 'mime'], texts: ['data'] },
  };
  const isBoardDoc = t => /^\s*(<\?xml[^>]*\?>\s*)?<sbml[^>]*\bkind="ccws-board"/.test(String(t || ''));
  function encodeBoard(board, items) {
    const F = BOARD_FIELDS[board]; if (!F) throw fail('unknown board: ' + board);
    const inner = items.map(it => {
      const a = {}; for (const k of F.attrs) { const key = k.replace('#', ''); if (it[key] != null) a[key] = it[key]; }
      const kids = F.texts.filter(k => it[k] != null).map(k => `    <${k}>${esc(it[k])}</${k}>`);
      for (const x of it.attach || []) kids.push(x.type === 'object' ? `    <attach${attrs({ type: 'object', name: x.name, kind: x.kind })}>${esc(x.sbml)}</attach>` : `    <attach${attrs({ type: 'entry', entry: x.entry, name: x.name, ext: x.ext })}/>`);
      return kids.length ? `  <item${attrs(a)}>\n${kids.join('\n')}\n  </item>` : `  <item${attrs(a)}/>`;
    });
    return `<?xml version="1.0" encoding="UTF-8"?>\n<sbml format="sbml" version="1" kind="ccws-board" board="${board}">\n${inner.join('\n')}${inner.length ? '\n' : ''}</sbml>\n`;
  }
  function decodeBoard(text) {
    let r; try { r = X.parseXML(String(text)); } catch (e) { throw fail('bad board document: ' + e.message); }
    if (r.name !== 'sbml' || r.attrs.kind !== 'ccws-board') throw fail('not a ccws board document');
    const board = r.attrs.board, F = BOARD_FIELDS[board]; if (!F) throw fail('unknown board: ' + board);
    const items = r.children.filter(c => c.name === 'item').map(c => {
      const it = {};
      for (const k of F.attrs) { const num = k[0] === '#', key = num ? k.slice(1) : k, v = c.attrs[key]; if (v != null) it[key] = num ? Number(v) : v; }
      for (const k of F.texts) { const t = c.children.find(x => x.name === k); if (t) it[k] = t.text; }
      const at = c.children.filter(x => x.name === 'attach');
      if (at.length) it.attach = at.map(x => x.attrs.type === 'object' ? { type: 'object', name: x.attrs.name || '', kind: x.attrs.kind || '', sbml: x.text } : { type: 'entry', entry: x.attrs.entry, name: x.attrs.name || '', ext: x.attrs.ext || '' });
      return it;
    });
    return { board, items };
  }
  function encodeVault(v) { return JSON.stringify(SKBD('ccws-vault', { ws: v.ws || null, gold: Math.max(0, Math.floor(+v.gold || 0)), ledger: (v.ledger || []).slice(0, 200) })); }
  function decodeVault(text) {
    const d = parseSkbd(text, 'ccws-vault');
    return { ws: d.ws || null, gold: Math.max(0, Math.floor(+d.gold || 0)), ledger: Array.isArray(d.ledger) ? d.ledger : [] };
  }
  const isVaultDoc = t => { try { return JSON.parse(String(t)).kind === 'ccws-vault'; } catch (e) { return false; } };
  /** a throw: x(t) = x0 + vx·t, y(t) = y0 + vy·t − ½·g·t² (y up from the level the thrower stands on); lands at y = 0 */
  const GRAVITY = 520, THROW_FORMULA = 'x = x0 + vx·t ; y = y0 + vy·t − ½·g·t²';
  function flight(th) {
    const g = th.g || GRAVITY, T = (th.vy + Math.sqrt(th.vy * th.vy + 2 * g * Math.max(0, th.y0))) / g;
    return { T, x1: th.x0 + th.vx * T, at: t => ({ x: th.x0 + th.vx * Math.min(t, T), y: Math.max(0, th.y0 + th.vy * Math.min(t, T) - g * Math.min(t, T) ** 2 / 2) }) };
  }

  const newId = () => {
    const b = new Uint8Array(5);
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(b); else for (let i = 0; i < 5; i++) b[i] = Math.floor(Math.random() * 256);
    return 'o' + Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
  };
  /* display language (browser only): labels, descriptions and verbs are written in Korean and shown through the
     page's translation function (shared/i18n.js) when it is loaded; the server keeps the Korean text. */
  const T = typeof self !== 'undefined' && typeof self._t === 'function' ? self._t : null;
  if (T) {
    for (const t of [KINDS, MAPOBJS]) for (const k in t) for (const f of ['label', 'desc', 'verb']) if (t[k][f]) t[k][f] = T(t[k][f]);
    for (const k in BOUNTY_TYPES) BOUNTY_TYPES[k] = self.I18N.tc('bounty', BOUNTY_TYPES[k]);
    for (const k in SHAPES) SHAPES[k] = self.I18N.tc('shape', SHAPES[k]);
    for (const it of SHOP) for (const f of ['label', 'desc']) if (it[f]) it[f] = T(it[f]);
  }
  /** a default name the server gave a floor or a map object, in the display language (other names stay as written) */
  const DEFAULT_NAMES = ['로비', '안내인 엘레노어', '공지와 튜토리얼', '거울'];
  function shownName(name) {
    if (!T || typeof name !== 'string') return name;
    const m = /^(\d+)층$/.exec(name);
    if (m) return T('{0}층', m[1]);
    return DEFAULT_NAMES.includes(name) ? T(name) : name;
  }
  return { OID, NAME, shownName, KINDS, MAPOBJS, BOARDS, BOUNTY_TYPES, COLORS, SHAPES, SHOP, DECK_H, LADDER_DX, GRAVITY, THROW_FORMULA, flight, encodeBoard, decodeBoard, isBoardDoc, encodeVault, decodeVault, isVaultDoc, LOBBY_WIDTH, FLOOR_WIDTH, ELEVATOR_X, encode, decode, isObjectDoc, encodeSkbd, decodeSkbd, decodeAny, encodePlayer, decodePlayer, summary, defaultFloor, encodeMap, decodeMap, newId };
});
