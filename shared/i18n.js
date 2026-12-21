/*
 * Display language for the browser side of sboard (the pad, the greeter, witmed): message catalogs, the chosen language
 * and the language picker. No dependencies; loads before every other script of a page (it defines the global _t).
 *
 *   _t(text, ...args)   the UI text `text` (written in the catalog's source language) in the display language.
 *                       {0}, {1}, ... in the text are replaced by args (only when args are given; {{ and }} are braces).
 *   I18N.tc(ctx, text, ...args)  the same for a text whose meaning depends on where it is shown (key ctx\u0004text).
 *   I18N.add(spec, rows) adds a catalog: spec = { src, cols }; rows = { text: [translation per col, ...] }.
 *                       src: the language the keys are written in (the greeter and witmed: 'ko', the pad: 'en').
 *                       A row with a translation for every col is feature text (menus, buttons, commands, dialogs,
 *                       errors): the secondary languages have it too. A shorter row (primary languages only) is the
 *                       rest (explanations, tips, help); the secondary languages show it in their fallback language.
 *
 * Languages: primary (ko, ja, en, es) translate all UI text; secondary (fr, de, pt) translate feature text and fall back
 * to English (FALLBACK) for the rest. Text that is in no catalog shows as written (the source language).
 * The choice is kept per browser (localStorage 'sboard.lang', shared by the pages of one server); until one is
 * made, the browser's language picks (navigator.languages, else English). ?lang=xx in the address overrides it for that
 * page only. Pages apply a change by reloading (the greeter) or re-rendering (pad); other open pages of the same server
 * follow through the storage event (onChange).
 */
(function (root) {
  'use strict';
  const LANGS = [
    { id: 'ko', name: '한국어', primary: true }, { id: 'ja', name: '日本語', primary: true },
    { id: 'en', name: 'English', primary: true }, { id: 'es', name: 'Español', primary: true },
    { id: 'fr', name: 'Français', primary: false }, { id: 'de', name: 'Deutsch', primary: false }, { id: 'pt', name: 'Português', primary: false },
  ];
  const IDS = LANGS.map(l => l.id);
  const PRIMARY = LANGS.filter(l => l.primary).map(l => l.id), SECONDARY = LANGS.filter(l => !l.primary).map(l => l.id);
  const FALLBACK = { fr: 'en', de: 'en', pt: 'en' };
  const LOCALE = { ko: 'ko-KR', ja: 'ja-JP', en: 'en-US', es: 'es-ES', fr: 'fr-FR', de: 'de-DE', pt: 'pt-BR' };
  const KEY = 'sboard.lang';

  const rows = Object.create(null); // text -> { src, feature, <lang>: translation }
  const catalogs = [];              // { name, src, cols, keys } — for the tests

  const store = {
    get() { try { return root.localStorage ? root.localStorage.getItem(KEY) : null; } catch (e) { return null; } },
    set(v) { try { if (root.localStorage) root.localStorage.setItem(KEY, v); } catch (e) { /* private mode: this page only */ } },
  };
  function match(tag) {
    tag = String(tag || '').toLowerCase();
    if (IDS.indexOf(tag) >= 0) return tag;
    const base = tag.split(/[-_]/)[0];
    return IDS.indexOf(base) >= 0 ? base : null;
  }
  function detect() {
    const nav = root.navigator;
    const tags = nav ? (nav.languages && nav.languages.length ? nav.languages : [nav.language]) : [];
    for (const t of tags) { const m = match(t); if (m) return m; }
    return 'en';
  }
  function fromQuery() {
    try { return root.location ? match(new URLSearchParams(root.location.search).get('lang')) : null; } catch (e) { return null; }
  }
  let lang = fromQuery() || match(store.get()) || detect();

  function add(spec, table) {
    const src = spec.src || 'ko', cols = spec.cols || IDS.filter(l => l !== src);
    const keys = [];
    for (const k of Object.keys(table)) {
      const v = table[k], row = { src, feature: false };
      const arr = Array.isArray(v) ? v : [v];
      cols.forEach((c, i) => { if (arr[i] != null && arr[i] !== '') row[c] = arr[i]; });
      row.feature = cols.every(c => c === src || row[c] != null);
      rows[k] = row; keys.push(k);
    }
    catalogs.push({ name: spec.name || '', src, cols, keys });
  }

  function lookup(key, l) {
    const row = rows[key];
    if (!row) return key;
    if (row[l] != null) return row[l];
    if (l === row.src) return key;
    const fb = FALLBACK[l];
    if (fb) { if (row[fb] != null) return row[fb]; if (fb === row.src) return key; }
    return key;
  }
  function format(s, args) {
    return s.replace(/\{\{|\}\}|\{(\d+)\}/g, (m, i) => m === '{{' ? '{' : m === '}}' ? '}' : (args[i] == null ? '' : String(args[i])));
  }
  function t(key) {
    const s = lookup(String(key), lang);
    return arguments.length > 1 ? format(s, Array.prototype.slice.call(arguments, 1)) : s;
  }

  /** the same as t, for a short text that means different things in different places: the catalog key is
      ctx + '\u0004' + text (as in gettext's msgctxt); without such a row the text is looked up on its own */
  function tc(ctx, key) {
    const k = String(ctx) + '\u0004' + String(key), s = k in rows ? (lookup(k, lang) === k ? String(key) : lookup(k, lang)) : lookup(String(key), lang);
    return arguments.length > 2 ? format(s, Array.prototype.slice.call(arguments, 2)) : s;
  }

  const listeners = [];
  function changed(fromOtherPage) {
    if (root.document && root.document.documentElement) root.document.documentElement.lang = lang;
    for (const fn of listeners.slice()) try { fn(lang, !!fromOtherPage); } catch (e) { if (root.console) root.console.error(e); }
  }
  function set(id) {
    const m = match(id);
    if (!m) return false;
    store.set(m);
    if (m === lang) return false;
    lang = m; changed(false);
    return true;
  }
  if (root.addEventListener) root.addEventListener('storage', e => {
    if (e.key !== KEY || fromQuery()) return;
    const m = match(e.newValue) || detect();
    if (m !== lang) { lang = m; changed(true); }
  });

  /** static markup: data-i18n (text), data-i18n-title, data-i18n-ph (placeholder), data-i18n-aria (aria-label) hold the source text */
  function apply(el) {
    el = el || (root.document && root.document.documentElement);
    if (!el || !el.querySelectorAll) return;
    if (el === root.document.documentElement) el.lang = lang;
    for (const n of el.querySelectorAll('[data-i18n]')) n.textContent = t(n.getAttribute('data-i18n'));
    for (const n of el.querySelectorAll('[data-i18n-title]')) n.title = t(n.getAttribute('data-i18n-title'));
    for (const n of el.querySelectorAll('[data-i18n-ph]')) n.placeholder = t(n.getAttribute('data-i18n-ph'));
    for (const n of el.querySelectorAll('[data-i18n-aria]')) n.setAttribute('aria-label', t(n.getAttribute('data-i18n-aria')));
  }

  /** the language picker: a <select> listing every language in its own name (the secondary ones marked as partial).
      onPick(lang) runs after a change; mayPick(lang) may return false to keep the current language. */
  function picker(onPick, mayPick) {
    const doc = root.document, sel = doc.createElement('select');
    sel.className = 'lang-pick';
    sel.title = t('Display language');
    sel.setAttribute('aria-label', t('Display language'));
    const group = (label, list) => {
      const g = doc.createElement('optgroup'); g.label = label;
      for (const l of list) { const o = doc.createElement('option'); o.value = l.id; o.textContent = l.primary ? l.name : l.name + ' — ' + PARTIAL[l.id]; o.selected = l.id === lang; g.appendChild(o); }
      sel.appendChild(g);
    };
    group(t('Full translation'), LANGS.filter(l => l.primary));
    group(t('Partial: menus, buttons, messages'), LANGS.filter(l => !l.primary));
    sel.addEventListener('change', () => {
      if (mayPick && mayPick(sel.value) === false) { sel.value = lang; return; }
      if (set(sel.value) && onPick) onPick(lang);
    });
    return sel;
  }
  // how each secondary language names its own partial translation (shown in the picker whatever the display language)
  const PARTIAL = { fr: 'partiel', de: 'teilweise', pt: 'parcial' };

  // the picker's own text (source: English)
  add({ name: 'i18n', src: 'en', cols: ['ko', 'ja', 'es', 'fr', 'de', 'pt'] }, {
    'Display language': ['표시 언어', '表示言語', 'Idioma de la interfaz', "Langue d'affichage", 'Anzeigesprache', 'Idioma da interface'],
    'Full translation': ['전체 번역', '完全翻訳', 'Traducción completa', 'Traduction complète', 'Vollständige Übersetzung', 'Tradução completa'],
    'Partial: menus, buttons, messages': ['일부 번역: 메뉴, 버튼, 메시지', '一部翻訳: メニュー、ボタン、メッセージ', 'Parcial: menús, botones, mensajes', 'Partielle : menus, boutons, messages', 'Teilweise: Menüs, Schaltflächen, Meldungen', 'Parcial: menus, botões, mensagens'],
    'Some open windows have uncommitted changes, and reloading loses them. Reload in the new language anyway?': ['열린 창에 커밋하지 않은 변경이 있어 다시 불러오면 사라집니다. 그래도 새 언어로 다시 불러올까요?', '開いているウィンドウに未コミットの変更があり、再読み込みすると失われます。それでも新しい言語で再読み込みしますか?', 'Hay ventanas abiertas con cambios sin confirmar que se pierden al recargar. ¿Recargar en el nuevo idioma de todos modos?', 'Des fenêtres ouvertes ont des modifications non validées, perdues au rechargement. Recharger quand même dans la nouvelle langue ?', 'Offene Fenster haben nicht committete Änderungen, die beim Neuladen verloren gehen. Trotzdem in der neuen Sprache neu laden?', 'Há janelas abertas com alterações não confirmadas, que se perdem ao recarregar. Recarregar no novo idioma mesmo assim?'],
    'The display language was changed in another tab. Reload this page to show it here.': ['다른 탭에서 표시 언어를 바꿨습니다. 이 페이지에도 적용하려면 다시 불러오세요.', '別のタブで表示言語が変更されました。このページに反映するには再読み込みしてください。', 'Se cambió el idioma de la interfaz en otra pestaña. Recarga esta página para verlo aquí.', 'La langue d\'affichage a été changée dans un autre onglet. Rechargez cette page pour l\'appliquer ici.', 'Die Anzeigesprache wurde in einem anderen Tab geändert. Diese Seite neu laden, um sie hier anzuwenden.', 'O idioma da interface foi alterado em outra aba. Recarregue esta página para aplicá-lo aqui.'],
    'The page reloads in the new language.': ['새 언어로 페이지를 다시 불러옵니다.', '新しい言語でページを再読み込みします。', 'La página se recarga en el nuevo idioma.', 'La page se recharge dans la nouvelle langue.', 'Die Seite wird in der neuen Sprache neu geladen.', 'A página é recarregada no novo idioma.'],
  });

  const I18N = {
    LANGS, PRIMARY, SECONDARY, FALLBACK, LOCALE, KEY, PARTIAL,
    get lang() { return lang; },
    get locale() { return LOCALE[lang]; },
    t, tc, add, set, apply, picker, match, detect,
    onChange(fn) { listeners.push(fn); },
    has: key => key in rows,
    row: key => rows[key],
    catalogs,
    /** for tests: show text in another language without changing the choice */
    in(l, key) { const s = lookup(key, l); return s === key && key.indexOf('\u0004') >= 0 ? key.slice(key.indexOf('\u0004') + 1) : s; },
  };
  root.I18N = I18N;
  root._t = t;
  if (root.document && root.document.documentElement) root.document.documentElement.lang = lang;
  if (typeof module !== 'undefined' && module.exports) module.exports = I18N;
})(typeof self !== 'undefined' ? self : globalThis);
