/* wspc-web editor: syntax highlighting from JSON rule files, the built-in rule files, and colour themes.
 *
 * Rule file (JSON):
 * {
 *   "name": "JavaScript",                       display name (unique)
 *   "extensions": ["js", "mjs"],                file extensions it applies to
 *   "ignoreCase": false,                        keywords match case-insensitively (e.g. SQL)
 *   "multiline": [{ "token": "comment", "begin": "/\\*", "end": "\\*\/" }],   spans that may cross lines
 *   "rules": [{ "token": "string", "pattern": "\"(?:[^\"\\\\]|\\\\.)*\"" }],     tried in order at each position
 *   "keywords": { "keyword": ["if", "else"], "constant": ["true"] }           whole words -> token
 * }
 * Patterns are JavaScript regular expressions (as strings), matched at the current position; "^" means the start of
 * the line. Order at each position: open multi-line spans, keywords (whole words), rules in order, plain text. Tokens: keyword, type, constant, builtin, string, number, comment, operator, punctuation, function, tag,
 * attr, heading, emphasis, link, meta, variable — each a colour of the theme.
 */
(function (root) {
  'use strict';
  const W = root.WSPC;
  const esc = s => s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  const TOKENS = ['keyword', 'type', 'constant', 'builtin', 'string', 'number', 'comment', 'operator', 'punctuation', 'function', 'tag', 'attr', 'heading', 'emphasis', 'link', 'meta', 'variable'];

  const NUM = { token: 'number', pattern: '\\b(?:0x[0-9a-fA-F_]+|0b[01_]+|\\d[\\d_]*(?:\\.\\d+)?(?:[eE][+-]?\\d+)?)\\b' };
  const DQ = { token: 'string', pattern: '"(?:[^"\\\\]|\\\\.)*"?' }, SQ = { token: 'string', pattern: "'(?:[^'\\\\]|\\\\.)*'?" };
  const BUILTIN = [
    { name: 'JavaScript / TypeScript', extensions: ['js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx'],
      multiline: [{ token: 'comment', begin: '/\\*', end: '\\*/' }, { token: 'string', begin: '`', end: '(?<!\\\\)`' }],
      rules: [{ token: 'comment', pattern: '//.*$' }, DQ, SQ, NUM, { token: 'function', pattern: '[A-Za-z_$][\\w$]*(?=\\s*\\()' }, { token: 'operator', pattern: '=>|[=!<>]=?=?|&&|\\|\\||[-+*/%?:]' }],
      keywords: { keyword: ['const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while', 'do', 'switch', 'case', 'break', 'continue', 'new', 'class', 'extends', 'import', 'export', 'from', 'default', 'async', 'await', 'try', 'catch', 'finally', 'throw', 'typeof', 'instanceof', 'in', 'of', 'yield', 'delete', 'interface', 'type', 'enum', 'implements', 'public', 'private', 'readonly'],
        constant: ['true', 'false', 'null', 'undefined', 'NaN', 'Infinity', 'this', 'super'], type: ['string', 'number', 'boolean', 'any', 'void', 'never', 'unknown'],
        builtin: ['console', 'Math', 'JSON', 'Object', 'Array', 'String', 'Number', 'Promise', 'Map', 'Set', 'document', 'window', 'require', 'module'] } },
    { name: 'JSON', extensions: ['json', 'skbd'],
      rules: [{ token: 'attr', pattern: '"(?:[^"\\\\]|\\\\.)*"(?=\\s*:)' }, DQ, NUM, { token: 'punctuation', pattern: '[{}\\[\\],:]' }],
      keywords: { constant: ['true', 'false', 'null'] } },
    { name: 'XML / HTML', extensions: ['xml', 'html', 'htm', 'svg', 'sbml'],
      multiline: [{ token: 'comment', begin: '<!--', end: '-->' }, { token: 'meta', begin: '<!\\[CDATA\\[', end: '\\]\\]>' }],
      rules: [{ token: 'meta', pattern: '<\\?[^>]*\\?>|<![A-Za-z][^>]*>' }, { token: 'tag', pattern: '</?[A-Za-z][\\w:.-]*|/?>' }, { token: 'attr', pattern: '[A-Za-z_:][\\w:.-]*(?==)' }, DQ, SQ, { token: 'constant', pattern: '&[#\\w]+;' }] },
    { name: 'CSS', extensions: ['css'],
      multiline: [{ token: 'comment', begin: '/\\*', end: '\\*/' }],
      rules: [DQ, SQ, { token: 'attr', pattern: '[a-z-]+(?=\\s*:)' }, { token: 'number', pattern: '#[0-9a-fA-F]{3,8}\\b|-?\\d*\\.?\\d+(?:px|em|rem|%|vh|vw|s|ms|deg)?\\b' }, { token: 'tag', pattern: '[.#][A-Za-z_-][\\w-]*' }, { token: 'keyword', pattern: '@[a-z-]+' }, { token: 'punctuation', pattern: '[{};:,]' }],
      keywords: { constant: ['important', 'inherit', 'initial', 'none', 'auto'] } },
    { name: 'Markdown', extensions: ['md', 'markdown'],
      multiline: [{ token: 'string', begin: '^```', end: '^```' }],
      rules: [{ token: 'heading', pattern: '^#{1,6}\\s.*$' }, { token: 'comment', pattern: '^>.*$' }, { token: 'keyword', pattern: '^\\s*(?:[-*+]|\\d+\\.)\\s(?:\\[[ xX]\\]\\s)?' }, { token: 'string', pattern: '`[^`]+`' }, { token: 'emphasis', pattern: '\\*\\*[^*]+\\*\\*|\\*[^*\\s][^*]*\\*|__[^_]+__|_[^_\\s][^_]*_' }, { token: 'link', pattern: '!?\\[[^\\]]*\\]\\([^)]*\\)' }] },
    { name: 'Python', extensions: ['py', 'pyw'],
      multiline: [{ token: 'string', begin: '"""', end: '"""' }, { token: 'string', begin: "'''", end: "'''" }],
      rules: [{ token: 'comment', pattern: '#.*$' }, { token: 'meta', pattern: '@[\\w.]+' }, DQ, SQ, NUM, { token: 'function', pattern: '[A-Za-z_]\\w*(?=\\s*\\()' }],
      keywords: { keyword: ['def', 'class', 'return', 'if', 'elif', 'else', 'for', 'while', 'in', 'not', 'and', 'or', 'is', 'import', 'from', 'as', 'with', 'try', 'except', 'finally', 'raise', 'lambda', 'yield', 'pass', 'break', 'continue', 'global', 'nonlocal', 'async', 'await', 'del', 'assert'],
        constant: ['True', 'False', 'None', 'self'], builtin: ['print', 'len', 'range', 'str', 'int', 'float', 'list', 'dict', 'set', 'tuple', 'open', 'enumerate', 'zip', 'map', 'filter', 'sorted', 'sum', 'min', 'max', 'isinstance'] } },
    { name: 'C family', extensions: ['c', 'h', 'cpp', 'hpp', 'cc', 'cs', 'java', 'go', 'rs', 'kt', 'swift'],
      multiline: [{ token: 'comment', begin: '/\\*', end: '\\*/' }],
      rules: [{ token: 'comment', pattern: '//.*$' }, { token: 'meta', pattern: '^\\s*#\\s*\\w+.*$' }, DQ, { token: 'string', pattern: "'(?:[^'\\\\]|\\\\.)'" }, NUM, { token: 'function', pattern: '[A-Za-z_]\\w*(?=\\s*\\()' }],
      keywords: { keyword: ['if', 'else', 'for', 'while', 'do', 'switch', 'case', 'break', 'continue', 'return', 'goto', 'struct', 'union', 'enum', 'typedef', 'class', 'public', 'private', 'protected', 'static', 'const', 'new', 'delete', 'namespace', 'using', 'template', 'virtual', 'override', 'import', 'package', 'func', 'fn', 'let', 'mut', 'impl', 'trait', 'pub', 'use', 'mod', 'match', 'var', 'val', 'interface', 'extends', 'implements', 'throws', 'try', 'catch', 'finally', 'throw', 'defer', 'go', 'chan', 'select'],
        type: ['int', 'long', 'short', 'char', 'float', 'double', 'void', 'bool', 'boolean', 'byte', 'unsigned', 'signed', 'auto', 'string', 'String', 'size_t', 'u8', 'u16', 'u32', 'u64', 'i32', 'i64', 'f32', 'f64', 'usize', 'Self'],
        constant: ['true', 'false', 'null', 'nullptr', 'NULL', 'nil', 'this', 'self', 'None', 'Some'] } },
    { name: 'Shell', extensions: ['sh', 'bash', 'zsh', 'ps1'],
      rules: [{ token: 'comment', pattern: '#.*$' }, DQ, SQ, { token: 'variable', pattern: '\\$\\{[^}]*\\}|\\$[\\w@#?*!-]+' }, NUM, { token: 'operator', pattern: '\\|\\||&&|[|;&<>]' }],
      keywords: { keyword: ['if', 'then', 'else', 'elif', 'fi', 'for', 'while', 'do', 'done', 'case', 'esac', 'in', 'function', 'return', 'export', 'local', 'readonly', 'set', 'unset'], builtin: ['echo', 'cd', 'ls', 'cat', 'grep', 'sed', 'awk', 'npm', 'node', 'git', 'mkdir', 'rm', 'cp', 'mv'] } },
    { name: 'SQL', extensions: ['sql'], ignoreCase: true,
      multiline: [{ token: 'comment', begin: '/\\*', end: '\\*/' }],
      rules: [{ token: 'comment', pattern: '--.*$' }, SQ, DQ, NUM],
      keywords: { keyword: ['select', 'from', 'where', 'and', 'or', 'not', 'insert', 'into', 'values', 'update', 'set', 'delete', 'create', 'table', 'drop', 'alter', 'index', 'join', 'left', 'right', 'inner', 'outer', 'on', 'group', 'by', 'order', 'having', 'limit', 'offset', 'as', 'distinct', 'union', 'all', 'case', 'when', 'then', 'else', 'end', 'primary', 'key', 'foreign', 'references', 'is', 'in', 'like', 'between', 'exists'],
        type: ['int', 'integer', 'text', 'varchar', 'char', 'real', 'float', 'date', 'timestamp', 'boolean', 'blob'], constant: ['null', 'true', 'false'], builtin: ['count', 'sum', 'avg', 'min', 'max', 'coalesce', 'now'] } },
    { name: 'INI / TOML / YAML', extensions: ['ini', 'cfg', 'conf', 'toml', 'yaml', 'yml', 'env', 'properties'],
      rules: [{ token: 'comment', pattern: '^\\s*[#;].*$' }, { token: 'heading', pattern: '^\\s*\\[[^\\]]*\\]' }, { token: 'attr', pattern: '^\\s*-?\\s*[\\w.-]+(?=\\s*[=:])' }, DQ, SQ, NUM, { token: 'punctuation', pattern: '[=:]' }],
      keywords: { constant: ['true', 'false', 'yes', 'no', 'on', 'off', 'null'] } },
  ];

  /** a rule file -> compiled language (throws a readable error) */
  function compile(spec) {
    if (!spec || typeof spec !== 'object' || typeof spec.name !== 'string' || !spec.name.trim()) throw new Error('a rule file needs "name"');
    const re = (src, where, flags) => { try { return new RegExp(src, flags); } catch (e) { throw new Error(`${where}: ${e.message}`); } };
    const tok = (t, where) => { if (TOKENS.indexOf(t) < 0) throw new Error(`${where}: token must be one of ${TOKENS.join(', ')}`); return t; };
    const kw = new Map();
    for (const t of Object.keys(spec.keywords || {})) { tok(t, 'keywords'); for (const w of spec.keywords[t] || []) kw.set(spec.ignoreCase ? String(w).toLowerCase() : String(w), t); }
    return {
      name: spec.name.trim(), exts: (spec.extensions || []).map(e => String(e).toLowerCase().replace(/^\./, '')), ignoreCase: !!spec.ignoreCase, spec,
      rules: (spec.rules || []).map((r, i) => ({ token: tok(r.token, `rules[${i}]`), re: re(r.pattern, `rules[${i}].pattern`, 'y' + (r.flags || '').replace(/[gy]/g, '')) })),
      multi: (spec.multiline || []).map((r, i) => ({ token: tok(r.token, `multiline[${i}]`), begin: re(r.begin, `multiline[${i}].begin`, 'y'), end: re(r.end, `multiline[${i}].end`, 'g') })),
      keywords: kw, words: [...kw.keys()],
    };
  }
  /** one line -> { html, state } ; state = index of the open multiline span (or null) carried to the next line */
  function highlight(lang, text, state) {
    if (!lang) return { html: esc(text), state: null };
    let out = '', pos = 0, plain = '';
    const flush = () => { if (plain) { out += esc(plain); plain = ''; } };
    const emit = (t, s) => { flush(); if (s) out += `<span class="tk-${t}">${esc(s)}</span>`; };
    if (state != null) {
      const m = lang.multi[state]; m.end.lastIndex = 0; const r = m.end.exec(text);
      if (!r) { emit(m.token, text); return { html: out || '', state }; }
      emit(m.token, text.slice(0, r.index + r[0].length)); pos = r.index + r[0].length; state = null;
    }
    const WORD = /[\p{L}_$][\p{L}\p{N}_$-]*/uy;
    outer: while (pos < text.length) {
      for (let k = 0; k < lang.multi.length; k++) {
        const m = lang.multi[k]; m.begin.lastIndex = pos; const b = m.begin.exec(text);
        if (!b) continue;
        m.end.lastIndex = pos + b[0].length; const e = m.end.exec(text);
        if (e) { emit(m.token, text.slice(pos, e.index + e[0].length)); pos = e.index + e[0].length; continue outer; }
        emit(m.token, text.slice(pos)); return { html: out, state: k };
      }
      WORD.lastIndex = pos; const kw = WORD.exec(text); // a keyword wins over rules such as "name(" = function
      if (kw && lang.keywords.has(lang.ignoreCase ? kw[0].toLowerCase() : kw[0])) { emit(lang.keywords.get(lang.ignoreCase ? kw[0].toLowerCase() : kw[0]), kw[0]); pos += kw[0].length; continue; }
      for (const r of lang.rules) {
        r.re.lastIndex = pos; const mm = r.re.exec(text);
        if (mm && mm[0].length) { emit(r.token, mm[0]); pos += mm[0].length; continue outer; }
      }
      WORD.lastIndex = pos; const w = WORD.exec(text);
      if (w) { const t = lang.keywords.get(lang.ignoreCase ? w[0].toLowerCase() : w[0]); if (t) emit(t, w[0]); else plain += w[0]; pos += w[0].length; continue; }
      plain += text[pos++];
    }
    flush();
    return { html: out, state: null };
  }

  /* ---------------- colour themes: each with a light and a dark variant ---------------- */
  const THEMES = {
    paper: { label: 'Paper', light: { bg: '#ffffff', fg: '#1f2430', gutBg: '#f5f6f9', gutFg: '#9aa1ad', sel: 'rgba(80,130,240,.28)', caret: '#1f2d3d', cur: 'rgba(60,90,160,.05)', keyword: '#7c3aed', type: '#0e7490', constant: '#b45309', builtin: '#0369a1', string: '#15803d', number: '#c2410c', comment: '#8a93a3', operator: '#475569', punctuation: '#64748b', function: '#1d4ed8', tag: '#be185d', attr: '#a16207', heading: '#1d4ed8', emphasis: '#9333ea', link: '#0e7490', meta: '#6b7280', variable: '#b91c1c' },
      dark: { bg: '#1b1e26', fg: '#d7dce5', gutBg: '#16181f', gutFg: '#5d6675', sel: 'rgba(120,160,255,.30)', caret: '#e6ebf5', cur: 'rgba(255,255,255,.04)', keyword: '#c4a7ff', type: '#5eead4', constant: '#fbbf6a', builtin: '#7dd3fc', string: '#86efac', number: '#fda47a', comment: '#6b7686', operator: '#aab4c4', punctuation: '#8b95a5', function: '#93c5fd', tag: '#f9a8d4', attr: '#fcd38a', heading: '#93c5fd', emphasis: '#d8b4fe', link: '#67e8f9', meta: '#9aa3b2', variable: '#fca5a5' } },
    ocean: { label: 'Ocean', light: { bg: '#f4f9fc', fg: '#14324a', gutBg: '#e6f0f6', gutFg: '#7d97ab', sel: 'rgba(40,140,200,.25)', caret: '#0b3a5c', cur: 'rgba(20,100,160,.06)', keyword: '#0b6bcb', type: '#0f8b8d', constant: '#a64b2a', builtin: '#3d5a98', string: '#2e8540', number: '#b5651d', comment: '#7f97a8', operator: '#3c5a73', punctuation: '#5b7a91', function: '#1663a6', tag: '#0f6f8f', attr: '#8a6a00', heading: '#0b6bcb', emphasis: '#6a42c2', link: '#0f8b8d', meta: '#6c8293', variable: '#b33a3a' },
      dark: { bg: '#0f2233', fg: '#cfe3f2', gutBg: '#0b1b29', gutFg: '#4f6d85', sel: 'rgba(80,180,240,.28)', caret: '#e3f2ff', cur: 'rgba(120,200,255,.05)', keyword: '#5fb7ff', type: '#5fe0d6', constant: '#ffb380', builtin: '#9ab7ff', string: '#8ee59a', number: '#ffc27a', comment: '#58768c', operator: '#a9c4d8', punctuation: '#7d9ab0', function: '#7cc4ff', tag: '#62d0f0', attr: '#ffd98a', heading: '#5fb7ff', emphasis: '#c3a6ff', link: '#5fe0d6', meta: '#8aa3b6', variable: '#ff9b9b' } },
    forest: { label: 'Forest', light: { bg: '#f7faf4', fg: '#25331e', gutBg: '#ecf2e6', gutFg: '#8a9a7d', sel: 'rgba(90,150,60,.25)', caret: '#20301a', cur: 'rgba(80,120,40,.06)', keyword: '#4d7c0f', type: '#0f766e', constant: '#a16207', builtin: '#3f6212', string: '#9a3412', number: '#b45309', comment: '#8d9a80', operator: '#4b5a40', punctuation: '#6b7a5e', function: '#166534', tag: '#065f46', attr: '#854d0e', heading: '#166534', emphasis: '#7c2d12', link: '#0f766e', meta: '#6b7a5e', variable: '#9f1239' },
      dark: { bg: '#1a2116', fg: '#dbe6cf', gutBg: '#151b12', gutFg: '#5f6e54', sel: 'rgba(140,200,90,.25)', caret: '#eef6e4', cur: 'rgba(200,255,150,.04)', keyword: '#a3d65c', type: '#5eead4', constant: '#f6c26b', builtin: '#bef264', string: '#fca37a', number: '#fdba74', comment: '#6d7c60', operator: '#b5c3a6', punctuation: '#8e9c80', function: '#86efac', tag: '#6ee7b7', attr: '#fcd38a', heading: '#86efac', emphasis: '#fdba74', link: '#5eead4', meta: '#9caf8c', variable: '#fda4af' } },
    ember: { label: 'Ember', light: { bg: '#fffaf5', fg: '#3a2418', gutBg: '#f8efe6', gutFg: '#a8917f', sel: 'rgba(230,120,40,.22)', caret: '#3a2418', cur: 'rgba(200,100,30,.05)', keyword: '#c2410c', type: '#9a3412', constant: '#7c2d12', builtin: '#b45309', string: '#4d7c0f', number: '#be123c', comment: '#ab9888', operator: '#78533a', punctuation: '#94735c', function: '#9f1239', tag: '#b91c1c', attr: '#a16207', heading: '#c2410c', emphasis: '#86198f', link: '#0e7490', meta: '#8b7362', variable: '#be123c' },
      dark: { bg: '#231a15', fg: '#f1e2d6', gutBg: '#1c1410', gutFg: '#7a6253', sel: 'rgba(255,150,70,.25)', caret: '#fff1e6', cur: 'rgba(255,170,100,.05)', keyword: '#ff9152', type: '#fdba74', constant: '#fca5a5', builtin: '#fcd34d', string: '#bef264', number: '#fb7185', comment: '#7f6858', operator: '#d6bba7', punctuation: '#b0957f', function: '#fda4af', tag: '#f87171', attr: '#fcd34d', heading: '#ff9152', emphasis: '#f0abfc', link: '#67e8f9', meta: '#b39b89', variable: '#fb7185' } },
    mono: { label: 'Mono', light: { bg: '#ffffff', fg: '#1a1a1a', gutBg: '#f4f4f4', gutFg: '#a0a0a0', sel: 'rgba(0,0,0,.14)', caret: '#000000', cur: 'rgba(0,0,0,.04)', keyword: '#000000', type: '#333333', constant: '#444444', builtin: '#333333', string: '#666666', number: '#444444', comment: '#a3a3a3', operator: '#555555', punctuation: '#777777', function: '#222222', tag: '#000000', attr: '#555555', heading: '#000000', emphasis: '#333333', link: '#444444', meta: '#888888', variable: '#333333' },
      dark: { bg: '#141414', fg: '#e5e5e5', gutBg: '#101010', gutFg: '#5a5a5a', sel: 'rgba(255,255,255,.18)', caret: '#ffffff', cur: 'rgba(255,255,255,.04)', keyword: '#ffffff', type: '#d4d4d4', constant: '#cfcfcf', builtin: '#d4d4d4', string: '#a8a8a8', number: '#cfcfcf', comment: '#6b6b6b', operator: '#bdbdbd', punctuation: '#9a9a9a', function: '#f0f0f0', tag: '#ffffff', attr: '#bdbdbd', heading: '#ffffff', emphasis: '#d4d4d4', link: '#cfcfcf', meta: '#8a8a8a', variable: '#d4d4d4' } },
  };
  /** CSS custom properties for a theme + mode (set on the editor window) */
  function themeVars(name, dark) {
    const t = (THEMES[name] || THEMES.paper)[dark ? 'dark' : 'light'];
    const v = { '--ed-bg': t.bg, '--ed-fg': t.fg, '--ed-gut-bg': t.gutBg, '--ed-gut-fg': t.gutFg, '--ed-sel': t.sel, '--ed-caret': t.caret, '--ed-cur': t.cur };
    for (const k of TOKENS) v['--tk-' + k] = t[k];
    return v;
  }

  /* ---------------- languages: built-in + the instance's own rule files ---------------- */
  const Syntax = {
    TOKENS, THEMES, BUILTIN, compile, highlight, themeVars,
    langs: [], user: [],
    async load() {
      this.user = (await W.load('syntax', [])) || [];
      this.rebuild();
    },
    rebuild() {
      const out = [];
      for (const spec of this.user) try { out.push(Object.assign(compile(spec), { user: true })); } catch (e) { console.warn('syntax rule file', spec && spec.name, e.message); }
      for (const spec of BUILTIN) if (!out.some(l => l.name === spec.name)) out.push(compile(spec)); // a user file of the same name replaces a built-in one
      this.langs = out;
    },
    forExt(ext) { ext = String(ext || '').toLowerCase(); return this.langs.find(l => l.user && l.exts.includes(ext)) || this.langs.find(l => l.exts.includes(ext)) || null; },
    byName(n) { return this.langs.find(l => l.name === n) || null; },
    /** add or replace a user rule file (validated); persisted in the instance store */
    add(spec) { compile(spec); this.user = this.user.filter(s => s.name !== spec.name).concat([spec]); W.save('syntax', this.user); this.rebuild(); },
    remove(name) { this.user = this.user.filter(s => s.name !== name); W.save('syntax', this.user); this.rebuild(); },
  };
  W.Syntax = Syntax;
})(window);
