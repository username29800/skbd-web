/*
 * IIIX (Interactive Immersive Introduction eXperience) — the model, shared by the server (iiix/server.js checks the
 * requests against it), the app pages (iiix/web/host.js runs it) and the stage (iiix/web/stage.js plays it).
 *
 * IIIX introduces the sboard solution (skbd-web, skbd-session, wspc-web, ccws-web, odcs-web) and each of its components
 * to someone who uses them for the first time. It is a few PARADIGMS, and per component a PRODUCTION: the staging made
 * for that component on top of the paradigms.
 *
 *   intro          draws the user into the experience of using the product: immersion and atmosphere over information.
 *                  Non-interactive or passively interactive: input (the pointer drawing ink, a click making a ripple)
 *                  never changes where it goes. A separate implementation and context (the stage page, /iiix/stage, in
 *                  its own sandboxed frame) embedded in the app screen. Built like the first public teaser video of a
 *                  large piece of commercial software.
 *   presentation   a one-way introduction of the product: mostly non-interactive or passively interactive; the whole
 *                  picture and examples of use rather than every feature in detail, ending on a call to use it. Also
 *                  played on the stage, embedded in the app screen. Built like the keynote that reveals the features
 *                  of a piece of commercial software.
 *   tutorial       makes the user at home with one service or app: runs in the app itself, every step waits for the
 *                  user's own input on the real UI (a press, a key, an app event), so at the end they can use the
 *                  feature for real work.
 *
 * Flow (plan()): the first visit of the root instance plays the solution's intro and presentation; after that, the first
 * use of each feature (component) asks whether to play its intro and presentation (and offers its tutorial). The first
 * visit of a non-root instance shows the guide to the sboard collaboration environment, and every IIIX run, the
 * solution's intro included, is asked first. With wspc-web on, the workspace settings turn IIIX off for the current
 * instance (state.disabled): nothing runs or asks by itself then; the IIIX menu still plays anything on request.
 *
 * Text: the keys are Korean (the catalog shared/i18n-iiix.js translates them); pages call _t on them when shown.
 */
(function (root) {
  'use strict';

  const PARADIGMS = Object.freeze({
    intro: { id: 'intro', label: '인트로', context: 'stage', interaction: 'passive', focus: 'immersion' },
    presentation: { id: 'presentation', label: '프레젠테이션', context: 'stage', interaction: 'passive', focus: 'overview' },
    tutorial: { id: 'tutorial', label: '튜토리얼', context: 'app', interaction: 'required', focus: 'practice' },
  });
  const PARADIGM_IDS = Object.keys(PARADIGMS);

  /** the solution's components = the features whose first use asks for their introduction */
  const COMPONENTS = ['skbd-web', 'skbd-session', 'wspc-web', 'ccws-web', 'odcs-web'];
  /** the page a host runs on -> the feature it is */
  const HOST_FEATURE = { pad: 'skbd-web', wspc: 'wspc-web', ccws: 'ccws-web', odcs: 'odcs-web' };
  /** wspc-web launchers (their untranslated short names) that start another component's feature */
  const LAUNCH_FEATURE = { pad: 'skbd-web', 'original pad': 'skbd-web', companion: 'odcs-web', 'companion debug': 'odcs-web', console: 'skbd-session' };
  /** answers to "play the introduction of this feature?" */
  const ANSWERS = ['watch', 'tutorial', 'skip'];
  // Playback pace of the stage. Every beat's and slide's ms below is a base length that the stage stretches by TEMPO,
  // together with the staggered entrances inside a slide; FADE is the crossfade (ms) between two beats or slides.
  const TEMPO = 2, FADE = 2400;
  // Reduced motion (prefers-reduced-motion): the same reading time at the base length (no stretch, never cut short), short
  // opacity-only crossfades and no sweeps of light.
  const REDUCED_FADE = 450;
  // the name's own moment once it has come in: a slow sweep of light, then a held beat before the stage settles
  const LOGO_SHOW = 4400;
  const textLen = it => [it.text, it.sub, it.k, it.title, it.body, it.name].concat(it.points || []).filter(Boolean).join('').length;
  /**
   * The schedule of one intro or presentation: per item { len, in, out } in ms. len runs from the item's entrance to the
   * next one's (its progress-bar segment fills over exactly len); in is its fade-in, out its fade-out when the next comes
   * (the next waits for most of it, so two lines never sit on top of each other).
   * The base length (ms × TEMPO) is a floor that reading time raises (a long line stays longer than a short one); the first
   * beat and the name arrive slower than the lines between them, and the name keeps LOGO_SHOW for itself.
   */
  function pace(items, para, reduce) {
    // slides follow their content more than their base length: a lighter stretch, and time for each picture and point
    const tempo = reduce ? 1 : para === 'intro' ? TEMPO : TEMPO * .7, fade = reduce ? REDUCED_FADE : FADE;
    return items.map((it, i) => {
      const logo = it.shot === 'logo';
      const inMs = reduce ? fade : Math.round(fade * (i === 0 ? 1.25 : logo ? 1.15 : para === 'intro' ? .7 : .85));
      const outMs = reduce ? fade : Math.round(fade * .55);
      // a picture or a diagram takes a look of its own, a wall of pictures a moment per picture; pills and points come in
      // one after another
      const read = logo ? (reduce ? 2600 : LOGO_SHOW) : para === 'intro' ? 1500 + textLen(it) * 115 + (it.pills || []).length * 180
        : 2400 + textLen(it) * 70 + (it.img || it.diagram ? 1600 : 0) + (it.gallery || []).length * 350
          + (it.points || []).length * 900 + (it.tags || []).length * 250;
      return { len: Math.max(Math.round((it.ms || 4000) * tempo), inMs + read), in: inMs, out: outMs };
    });
  }

  /*
   * Productions. The intro is cut like the first public teaser of a large piece of software, the presentation like the
   * keynote that reveals its features (our own sequences, words and pictures; nothing is taken from any real one). Both
   * are drawn in the look of the about pages (about/index.html with about/sboard-theme.css): the sboard colour scheme's
   * soft neumorphic surface, light or dark with the system, a sticky header, a hero, raised cards, pills, numbered steps
   * and screenshots in raised frames.
   * Each component's words follow the highlights it is to be known for (Docs/SpecSummary.md, IIIX): a headline goes on the
   * stage as written, and what it stands for (the spec's brackets) comes with it as the slide's eyebrow (k), the component
   * names (names) and pills (tags).
   * intro.beats: { shot, img?, pills?, text, sub?, ms } — a teaser's shots, in order:
   *   cold      the cold open: the production's name small above one line in the hero's type, a pen stroke under it
   *   glimpse   a fleeting look at the product: a real screen (about/img/<img>.webp) in a raised frame, panning slowly
   *   card      a title card: the hero's big words, coming in one by one
   *   rush      the build-up: the line grows while a highlighter sweeps it, and pills (the things it gathers) pour in
   *   logo      the title: the name as the about pages' wordmark, a pen stroke under it, the tagline (sub)
   *   end       the end card: one line in a pressed-in callout
   * presentation.slides: { kind?, k?, names?, title, name?, value?, body?, tags?, points?, img?, focus?, gallery?,
   * diagram?, cta?, ms } — a keynote's slides, each an about-page section; kind is 'open' (the hero: a small "Introducing",
   * the name, its line, the pills of what is to come), 'stat' (one big number and what it means), 'overview' (the whole
   * picture before the features), 'flow' (points as numbered steps, like the about page's workflow), otherwise it follows
   * the content: a picture (img, focus [x, y] the frame zooms toward), a wall of pictures (gallery) or a diagram (solution
   * | session) makes a feature reveal (numbered, the text beside the screen), points alone make the examples of use (cards;
   * "Title: text" gives the card a title), cta the closing call to use it. k is the eyebrow (translated), names the
   * component names beside it (as they are), tags pills under the text.
   * tutorial: { host, root?, steps, done } — a step waits for
   *   target + on   'press' (pointerup / click / Enter on the element) or 'input' on the element matched by the selector
   *   keys          a keydown of one of these keys anywhere on the page
   *   signal        an app event the page reports (IIIX.signal), e.g. launch:<launcher>, wspc:open, wspc:commit
   * when: the step is shown only while this selector matches (e.g. a closed drawer to open first).
   */
  const TOOLS = ['화이트보드', '메모', '클라우드', '계산기', '텍스트 에디터', '데스크탑', '채팅'];
  const PRODUCTIONS = {
    solution: {
      label: 'sboard 솔루션', mood: 'dawn',
      intro: { beats: [
        { shot: 'cold', text: '한 획에서 시작합니다.', ms: 3800 },
        { shot: 'card', text: '협업에 필요한 모든 것을 단 한 곳, 바로 옆에.', ms: 3600 },
        { shot: 'glimpse', img: 'feat-pad', text: '화이트보드, 메모, 클라우드,', ms: 2600 },
        { shot: 'glimpse', img: 'feat-float', text: '계산기, 텍스트 에디터,', ms: 2600 },
        { shot: 'glimpse', img: 'feat-desktop', text: '데스크탑, 채팅,', ms: 2600 },
        { shot: 'rush', text: '모두 한번에.', pills: TOOLS, ms: 3200 },
        { shot: 'logo', text: 'sboard', sub: '함께 쓰는 손글씨에서, 함께 머무는 작업 공간까지', ms: 4800 },
        { shot: 'end', text: '팀을 위한 공간까지.', sub: '지금, 이 화면에서 시작합니다.', ms: 3800 },
      ] },
      presentation: { slides: [
        { kind: 'open', name: 'sboard', title: '협업에 필요한 모든 것을 단 한 곳, 바로 옆에.', tags: ['통합 솔루션', '통합된 시스템', '셀프호스팅', 'MCP 지원'], ms: 5200 },
        { kind: 'overview', k: '통합 솔루션', title: '다섯 시스템, 하나의 서버', body: '손글씨 판서에서 시작해 워크스페이스와 가상 공간까지, 다섯 시스템이 같은 서버와 같은 권한 체계 위에서 움직입니다.', diagram: 'solution', ms: 6500 },
        { k: '통합된 시스템', title: '하나로 통합된 시스템', body: '판서, 문서, 캔버스, 채팅까지 모두 워크스페이스의 엔트리가 되고, 커밋할 때마다 버전이 남습니다.', tags: ['워크스페이스', '엔트리', '커밋'], img: 'feat-explorer', focus: [.35, .5], ms: 6500 },
        { title: '내 서버에서, AI와 함께', points: ['셀프호스팅: 내 컴퓨터나 학교·회사 서버에서 직접 운영하고, 데이터는 모두 그 서버에 남습니다.', 'MCP 지원: MCP로 연결한 AI가 판서와 워크스페이스를 읽고 고쳐 커밋합니다.'], ms: 6500 },
        { names: ['skbd-web', 'wspc-web'], title: '화이트보드, 메모, 클라우드, 계산기, 텍스트 에디터, 데스크탑, 채팅, 모두 한번에.', body: 'skbd-web의 판서와 wspc-web의 워크스페이스가 한 화면에 함께 있습니다.', tags: TOOLS, img: 'theme-hub-modern', ms: 7000 },
        { names: ['ccws-web'], title: '팀을 위한 공간까지.', body: '아바타로 성채를 걸으며 층마다 도구를 놓고 함께 씁니다.', img: 'feat-ccws-floor', focus: [.5, .62], ms: 6000 },
        { title: '이렇게 써 보세요', points: ['수업: 교사는 루트 패드로 판서하고, 모둠은 인스턴스로 함께 씁니다.', '회의: 워크스페이스에 안건 문서를 두고 채팅과 판서로 정리합니다.', '프로젝트: 성채의 층마다 팀 도구를 놓고 현상금 게시판으로 일을 나눕니다.'], ms: 8000 },
        { title: '지금 바로 시작하세요', body: '처음 여는 기능마다 짧은 소개와 직접 해 보는 튜토리얼이 기다립니다.', cta: true, ms: 5000 },
      ] },
      tutorial: null,
    },
    'skbd-web': {
      label: 'skbd-web (판서)', mood: 'ink',
      intro: { beats: [
        { shot: 'cold', text: '실시간이 아니어도, 긴밀한 협업.', ms: 3800 },
        { shot: 'glimpse', img: 'feat-pad', text: '어디서나,', ms: 2400 },
        { shot: 'glimpse', img: 'theme-pad-dusk-dark', text: '언제나', ms: 2400 },
        { shot: 'rush', text: '작업에 참여하기.', ms: 2800 },
        { shot: 'logo', text: 'skbd-web', sub: 'sboard 판서', ms: 4400 },
        { shot: 'end', text: '지금, 이 화면에서 시작합니다.', ms: 3000 },
      ] },
      presentation: { slides: [
        { kind: 'open', name: 'skbd-web', title: 'sboard 판서', tags: ['비동기식 협업', '웹 서비스', '모바일 지원'], ms: 4600 },
        { k: '비동기식 협업', title: '실시간이 아니어도, 긴밀한 협업.', body: '각자 쓴 것을 commit으로 제출하고, 출력 화면은 FLIP할 때 바뀝니다. 모두가 같은 시간에 접속해 있지 않아도 제출을 모아 이어 갑니다.', img: 'feat-pad', focus: [.45, .5], ms: 6500 },
        { kind: 'flow', k: '제출 중심', title: '쓰고, 제출하고, 넘깁니다.', points: ['쓰기: 각자 자기 입력 패드에서 판서합니다.', 'commit: 쓴 것을 서버에 제출합니다.', 'FLIP: 출력 화면을 마지막 커밋 상태로 넘깁니다.', '출력 화면: /display가 넘겨받은 상태를 크게 보여 줍니다.'], ms: 7000 },
        { k: '웹 서비스 · 모바일 지원', title: '어디서나, 언제나 작업에 참여하기.', body: '설치 없이 브라우저로 들어오고, 휴대폰과 태블릿에서도 손가락이나 펜으로 씁니다.', img: 'theme-pad-ocean-light', ms: 6000 },
        { title: '도구와 히스토리', points: ['draw, line, shape, text로 쓰고 그리기', 'segment로 그림 조각을 옮기고 합치기', 'history로 언제든 이전 리비전으로 돌아가기'], ms: 7000 },
        { title: '첫 판서를 남겨 보세요', body: '튜토리얼에서 한 획을 쓰고 commit과 FLIP까지 직접 해 봅니다.', cta: true, ms: 4500 },
      ] },
      tutorial: { host: 'pad', done: '이제 패드로 판서하고 공유할 수 있어요.', steps: [
        { text: '캔버스 아래 손잡이를 눌러 버튼 드로어를 여세요.', target: '#b-drawer', on: 'press', when: 'body.drawer-closed' },
        { text: '캔버스에 아무거나 한 획 써 보세요.', target: '#pad', on: 'press' },
        { text: 'commit을 눌러 쓴 것을 서버에 저장하세요.', target: '#b-commit', on: 'press' },
        { text: 'FLIP을 눌러 출력 화면을 마지막 커밋 상태로 갱신하세요.', target: '#b-flip', on: 'press' },
        { text: '? docs를 눌러 패드 안내를 열어 보세요. 도구마다 자세한 설명이 있습니다.', target: '#b-docs', on: 'press' },
      ] },
    },
    'skbd-session': {
      label: 'skbd-session (역할)', mood: 'dusk',
      intro: { beats: [
        { shot: 'cold', text: '팀원이 많아도,', ms: 3200 },
        { shot: 'glimpse', img: 'feat-console', text: '적은데 많아도,', ms: 2600 },
        { shot: 'card', text: '많은데 적어도,', ms: 2800 },
        { shot: 'rush', text: '안심.', ms: 2800 },
        { shot: 'logo', text: 'skbd-session', sub: '역할로 묶는 협업', ms: 4400 },
        { shot: 'end', text: '지금, 이 화면에서 시작합니다.', ms: 3000 },
      ] },
      presentation: { slides: [
        { kind: 'open', name: 'skbd-session', title: '역할로 묶는 협업', tags: ['역할 기반', '계층형 권한 구조'], ms: 4600 },
        { k: '계층형 권한 구조', title: '팀원이 많아도, 적은데 많아도, 많은데 적어도, 안심.', body: '역할로 권한과 범위를 나누고, 인스턴스를 계층으로 묶어 상위 인스턴스가 하위 인스턴스에게 역할을 줍니다.', diagram: 'session', ms: 7000 },
        { title: '세션 모드', body: '루트 인스턴스가 세션 모드를 켜면, 인스턴스의 역할이 권한과 범위를 정합니다.', ms: 5000 },
        { k: '역할 기반', title: '역할과 범위', points: ['역할은 권한(capability)과 범위(canvas 태그)로 이루어집니다.', '상위 인스턴스가 직속 하위 인스턴스에게 역할을 줍니다.', '범위는 캔버스, 워크스페이스, 폴더, 엔트리를 가리킬 수 있습니다.'], ms: 7500 },
        { title: '루트 콘솔', body: 'wspc-web의 인스턴스와 권한 콘솔에서 인스턴스, 역할, 범위를 한눈에 관리합니다.', img: 'feat-console', focus: [.4, .45], ms: 6000 },
        { title: '첫 역할을 나눠 보세요', body: '튜토리얼에서 콘솔을 열고 인스턴스를 하나 만들어 봅니다.', cta: true, ms: 4500 },
      ] },
      tutorial: { host: 'wspc', root: true, done: '이제 역할과 인스턴스로 협업 구조를 짤 수 있어요.', steps: [
        { text: '런처에서 🛡 인스턴스와 권한 콘솔을 여세요.', signal: 'launch:console' },
        { text: '⚙ 설정 탭을 눌러 세션 모드와 새 인스턴스의 권한을 확인하세요.', target: '[data-t="set"]', on: 'press' },
        { text: '👥 인스턴스 탭에서 인스턴스를 하나 만들어 보세요.', signal: 'session:create' },
      ] },
    },
    'wspc-web': {
      label: 'wspc-web (워크스페이스)', mood: 'sky',
      intro: { beats: [
        { shot: 'cold', text: '화면 공유 대신, 화면 너머를 공유.', ms: 3800 },
        { shot: 'glimpse', img: 'theme-desk-kde3', text: '누구나 원하는 방식으로.', ms: 2600 },
        { shot: 'glimpse', img: 'feat-float', text: '모두에게 필요한 도구.', ms: 2600 },
        { shot: 'glimpse', img: 'feat-chat', text: '실시간으로 소통하기.', ms: 2600 },
        { shot: 'rush', text: '둘 다 쓰다 하나 끄기.', ms: 3000 },
        { shot: 'logo', text: 'wspc-web', sub: 'sboard 워크스페이스', ms: 4400 },
        { shot: 'end', text: '지금, 이 화면에서 시작합니다.', ms: 3000 },
      ] },
      presentation: { slides: [
        { kind: 'open', name: 'wspc-web', title: 'sboard 워크스페이스', tags: ['공동 워크스페이스', '다양한 테마', 'wspc-web 앱', '데스크톱 채팅', 'sboard 패드 앱'], ms: 5000 },
        { k: '공동 워크스페이스', title: '화면 공유 대신, 화면 너머를 공유.', body: '화면을 보여 주는 대신, 같은 워크스페이스의 문서와 캔버스와 폴더를 함께 열고 고칩니다. 고친 것은 커밋으로 남습니다.', img: 'feat-explorer', focus: [.35, .5], ms: 6500 },
        { k: '다양한 테마', title: '누구나 원하는 방식으로.', body: '웹 데스크톱 7종, 플랫 대시보드 테마 9종, 그리고 sboard 색 테마를 입힌 모던 대시보드 가운데 고릅니다.', tags: ['웹 데스크톱 7종', '플랫 대시보드 9종', '모던 대시보드'],
          gallery: ['theme-desk-kde3', 'theme-desk-plasma4', 'theme-desk-cde', 'theme-dash-flat', 'theme-dash-wood', 'theme-dash-glass', 'theme-hub-modern', 'theme-hub-modern-dark', 'theme-dash-notepad'], ms: 7500 },
        { k: 'wspc-web 앱', title: '모두에게 필요한 도구.', body: '계산기와 그래프, 워드 클라우드, 다이어그램, 데이터 변환, 텍스트 에디터를 워크스페이스 안의 앱으로 씁니다.', gallery: ['feat-calc', 'feat-wordcloud', 'feat-diagram', 'feat-editor'], ms: 7000 },
        { k: '데스크톱 채팅', title: '실시간으로 소통하기.', body: '데스크톱 채팅에서 바로 이야기하고, 엔트리를 메시지에 붙여 함께 봅니다.', img: 'feat-chat', ms: 6000 },
        { k: 'sboard 패드 앱', names: ['skbd-web', 'wspc-web'], title: '둘 다 쓰다 하나 끄기.', body: 'sboard 패드가 wspc-web 안의 앱으로 들어 있어, 패드를 따로 켜 둘 필요 없이 워크스페이스 한 화면에서 판서합니다.', img: 'feat-wspc-pad', ms: 6000 },
        { title: '첫 엔트리를 만들어 보세요', body: '튜토리얼에서 탐색기로 엔트리를 열고 커밋까지 해 봅니다.', cta: true, ms: 4500 },
      ] },
      tutorial: { host: 'wspc', done: '이제 워크스페이스에서 문서를 만들고 함께 고칠 수 있어요.', steps: [
        { text: '런처에서 🗂 워크스페이스 탐색기를 여세요.', signal: 'launch:explorer' },
        { text: '탐색기에서 엔트리 하나를 열어 보세요. 없다면 새 엔트리를 만드세요.', signal: 'wspc:open' },
        { text: '내용을 고친 뒤 커밋해 버전을 남겨 보세요.', signal: 'wspc:commit' },
        { text: '런처에서 💬 워크스페이스 채팅을 열어 보세요.', signal: 'launch:chat' },
      ] },
    },
    'ccws-web': {
      label: 'ccws-web (성채)', mood: 'night',
      intro: { beats: [
        { shot: 'cold', text: '성문이 열립니다.', ms: 3400 },
        { shot: 'glimpse', img: 'feat-ccws-floor', text: '층마다 도구가 놓인 성채에서,', ms: 3000 },
        { shot: 'rush', text: '함께, 걸어 들어갑니다.', ms: 2800 },
        { shot: 'logo', text: 'ccws-web', sub: '함께 걷는 작업 공간', ms: 4400 },
        { shot: 'end', text: '지금, 이 화면에서 시작합니다.', ms: 3000 },
      ] },
      presentation: { slides: [
        { kind: 'open', name: 'ccws-web', title: '함께 걷는 작업 공간', ms: 4400 },
        { title: '층은 워크스페이스', body: '성채의 층마다 워크스페이스가 있고, 엘리베이터로 오갑니다.', img: 'feat-ccws-floor', ms: 6000 },
        { title: '가방과 도구', body: '계산기, 스케치보드, 텍스트패드, 대화용 거울을 가방에서 꺼내 바닥에 놓고 함께 씁니다.', img: 'feat-ccws-bag', ms: 6500 },
        { title: '게시판과 상점', points: ['퀘스트, 현상금, 메모 게시판으로 일을 나눕니다.', '상점에서 장식과 특수 오브젝트를 삽니다.', '거울 조각으로 다른 사람을 채팅에 초대합니다.'], img: 'feat-ccws-bounty', ms: 7500 },
        { title: '성문 안으로 들어가 보세요', body: '튜토리얼에서 걷고, 뛰고, 가방을 열어 도구를 써 봅니다.', cta: true, ms: 4500 },
      ] },
      tutorial: { host: 'ccws', done: '이제 성채를 돌아다니며 도구를 함께 쓸 수 있어요.', steps: [
        { text: '←, → (또는 h, l) 키로 걸어 보세요. 휴대폰에서는 🎮 버튼 UI를 쓰세요.', keys: ['ArrowLeft', 'ArrowRight', 'h', 'l'] },
        { text: '↑ (또는 k) 키로 점프하세요.', keys: ['ArrowUp', 'k'] },
        { text: 'b 키로 가방을 여세요.', keys: ['b'] },
        { text: '가방을 닫고(Esc) 오브젝트 앞에서 f 키로 사용해 보세요.', keys: ['f'] },
      ] },
    },
    'odcs-web': {
      label: 'odcs-web (컴패니언)', mood: 'warm',
      intro: { beats: [
        { shot: 'cold', text: '작업하는 동안,', ms: 3000 },
        { shot: 'glimpse', img: 'feat-companion', text: '곁에서 반응하는 누군가가 있습니다.', ms: 3400 },
        { shot: 'rush', text: '언제나, 곁에.', ms: 2800 },
        { shot: 'logo', text: 'odcs-web', sub: '데스크톱 컴패니언', ms: 4400 },
        { shot: 'end', text: '지금, 이 화면에서 시작합니다.', ms: 3000 },
      ] },
      presentation: { slides: [
        { kind: 'open', name: 'odcs-web', title: '데스크톱 컴패니언', ms: 4400 },
        { title: '아바타와 감정', body: 'sboard 마스코트나 여러 인간형 캐릭터로 나타나, 감정표현과 건드리기에 반응합니다.', img: 'feat-companion', ms: 6500 },
        { title: 'LLM과 대화', body: 'LLM과 이어 두면 메시지로 이야기합니다. 고른 성격 태그가 말투에 묻어납니다.', ms: 4200 },
        { title: '어디서나 곁에', points: ['모던 대시보드의 dash 패널과 now 패널', '바탕 화면 위젯', '전용 페이지 /odcs'], img: 'feat-desktop', ms: 6500 },
        { title: '컴패니언에게 인사해 보세요', body: '튜토리얼에서 건드리기와 감정표현으로 컴패니언과 놀아 봅니다.', cta: true, ms: 4500 },
      ] },
      tutorial: { host: 'odcs', done: '이제 컴패니언과 함께 지낼 수 있어요.', steps: [
        { text: '☝ 건드리기 버튼을 눌러 컴패니언을 건드려 보세요.', target: '.odcs-poke', on: 'press' },
        { text: '감정표현 버튼 하나를 눌러 보세요.', target: '.odcs-emote', on: 'press' },
        { text: '창문 속 아바타를 직접 눌러 보세요.', target: '.odcs-win', on: 'press' },
      ] },
    },
  };

  /** the collaboration guide shown on a non-root instance's first visit (its facts come from /api/whoami) */
  const CAP_LABELS = { 'sync/read': '캔버스 읽기', 'sync/write': '커밋', 'sys/segment': '그림 조각 편집', 'sys/canvas': '캔버스 만들기', 'sys/destructive': '삭제와 인스턴스 종료' };

  /* ---------------- state and flow ---------------- */
  /** an empty per-instance state (the server keeps one per instance: data/iiix/<root|code>.json) */
  const emptyState = () => ({ firstVisit: null, seen: {}, asked: {}, disabled: false });
  const seen = (state, prod, paradigm) => !!(state && state.seen && state.seen[prod] && state.seen[prod][paradigm]);
  /** does the first use of this feature still ask for its introduction? */
  function needsOffer(state, feature) {
    if (!PRODUCTIONS[feature] || COMPONENTS.indexOf(feature) < 0) return false;
    if (state.asked && state.asked[feature]) return false;
    return !(seen(state, feature, 'intro') && seen(state, feature, 'presentation'));
  }
  /** the tutorial of a feature, if it runs on this host (and for this instance: some need the root) */
  function tutorialFor(feature, host, isRoot) {
    const p = PRODUCTIONS[feature], t = p && p.tutorial;
    if (!t || t.host !== host || (t.root && !isRoot)) return null;
    return t;
  }
  /**
   * What IIIX does by itself when a page opens: a list of { do: 'run', prod, paradigm } | { do: 'guide', guide: 'collab' }
   * | { do: 'mark', firstVisit: true } | { do: 'offer', feature }.
   *   state: the instance's state from GET /iiix/api/state ({ enabled, root, firstVisit, seen, asked, disabled })
   *   ctx:   { features: [feature ids in use on this page, in order] }
   */
  function plan(state, ctx) {
    const out = [];
    if (!state || state.enabled === false || state.disabled) return out;
    if (!state.firstVisit) {
      if (state.root) out.push({ do: 'run', prod: 'solution', paradigm: 'intro' }, { do: 'run', prod: 'solution', paradigm: 'presentation' });
      else out.push({ do: 'guide', guide: 'collab' }); // the guide asks before it plays the solution's introduction
      out.push({ do: 'mark', firstVisit: true });
    }
    const done = new Set();
    for (const f of (ctx && ctx.features) || []) if (!done.has(f) && needsOffer(state, f)) { done.add(f); out.push({ do: 'offer', feature: f }); }
    return out;
  }
  /** the features a page uses when it opens: its own, and skbd-session while session mode is on */
  function pageFeatures(host, sessionMode) {
    const f = [HOST_FEATURE[host]].filter(Boolean);
    if (sessionMode && f.indexOf('skbd-session') < 0) f.push('skbd-session');
    return f;
  }

  /** every text the productions and the guide show (the catalog must hold each; the tests check it) */
  function texts() {
    const out = new Set();
    const add = s => { if (s) out.add(s); };
    for (const k in PARADIGMS) add(PARADIGMS[k].label);
    for (const k in CAP_LABELS) add(CAP_LABELS[k]);
    for (const id in PRODUCTIONS) {
      const p = PRODUCTIONS[id];
      add(p.label);
      for (const b of p.intro.beats) { if (b.shot !== 'logo') add(b.text); add(b.sub); (b.pills || []).forEach(add); }
      for (const s of p.presentation.slides) { add(s.k); add(s.title); add(s.body); (s.points || []).forEach(add); (s.tags || []).forEach(add); }
      if (p.tutorial) { add(p.tutorial.done); p.tutorial.steps.forEach(s => add(s.text)); }
    }
    return [...out];
  }

  /** checks a state change request (POST /iiix/api/state) and applies it to a state; returns the state */
  function applyChange(state, b) {
    state = Object.assign(emptyState(), state || {});
    const bad = m => { const e = new Error(m); e.code = 'bad'; throw e; };
    if (b.reset === true) return Object.assign(emptyState(), { disabled: !!state.disabled });
    if (b.firstVisit === true && !state.firstVisit) state.firstVisit = Date.now();
    if (b.seen != null) {
      const { prod, paradigm } = b.seen || {};
      if (!PRODUCTIONS[prod]) bad('unknown production: ' + prod);
      if (PARADIGM_IDS.indexOf(paradigm) < 0) bad('unknown paradigm: ' + paradigm);
      if (paradigm === 'tutorial' && !PRODUCTIONS[prod].tutorial) bad(prod + ' has no tutorial');
      state.seen = Object.assign({}, state.seen);
      state.seen[prod] = Object.assign({}, state.seen[prod], { [paradigm]: Date.now() });
    }
    if (b.asked != null) {
      const { feature, answer } = b.asked || {};
      if (COMPONENTS.indexOf(feature) < 0) bad('unknown feature: ' + feature);
      if (ANSWERS.indexOf(answer) < 0) bad('answer must be one of ' + ANSWERS.join(', '));
      state.asked = Object.assign({}, state.asked, { [feature]: answer });
    }
    if (b.disabled != null) {
      if (typeof b.disabled !== 'boolean') bad('disabled must be true or false');
      state.disabled = b.disabled;
    }
    return state;
  }

  const IIIX = { TEMPO, FADE, REDUCED_FADE, LOGO_SHOW, pace, PARADIGMS, PARADIGM_IDS, COMPONENTS, HOST_FEATURE, LAUNCH_FEATURE, ANSWERS, PRODUCTIONS, CAP_LABELS,
    emptyState, seen, needsOffer, tutorialFor, plan, pageFeatures, texts, applyChange };
  if (typeof module !== 'undefined' && module.exports) module.exports = IIIX;
  else root.IIIXModel = IIIX;
})(typeof self !== 'undefined' ? self : globalThis);
