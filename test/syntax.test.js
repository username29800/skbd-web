// witmed's syntax highlighter (shared/syntax.js): node test/syntax.test.js
'use strict';
const assert = require('assert');

/** witmed's syntax highlighter (shared/syntax.js) on the built-in rule files, outside a browser */
function syntaxUnit() {
  const S = require('../shared/syntax.js'); S.rebuild();
  const toks = (ext, lines) => { const lang = S.forExt(ext); let st = null; return lines.map(l => { const r = S.highlight(lang, l, st); st = r.state; return [...r.html.matchAll(/<span class="tk-(\w+)">([^<]*)<\/span>/g)].map(m => m[1] + ':' + m[2]); }); };
  assert.deepStrictEqual(toks('js', ['if (a) f(1); /* c', 'still */ "s"']), [['keyword:if', 'function:f', 'number:1', 'comment:/* c'], ['comment:still */', 'string:"s"']]);
  assert.deepStrictEqual(toks('json', ['{"k": true}']), [['punctuation:{', 'attr:"k"', 'punctuation::', 'constant:true', 'punctuation:}']]);
  assert.deepStrictEqual(toks('sql', ['SELECT x FROM t -- n']), [['keyword:SELECT', 'keyword:FROM', 'comment:-- n']], 'ignoreCase keywords');
  assert.deepStrictEqual(toks('md', ['# T', '```', 'code', '```', 'a `b`']), [['heading:# T'], ['string:```'], ['string:code'], ['string:```'], ['string:`b`']]);
  assert.deepStrictEqual(toks('py', ['def f(): return None  # x']), [['keyword:def', 'function:f', 'keyword:return', 'constant:None', 'comment:# x']]);
  assert.ok(S.highlight(S.forExt('html'), '<a href="x">&amp;</a>', null).html.includes('<span class="tk-attr">href</span>'));
  assert.throws(() => S.compile({ name: 'x', rules: [{ token: 'bogus', pattern: 'a' }] }), /token must be one of/);
  assert.throws(() => S.compile({ name: 'x', rules: [{ token: 'string', pattern: '(' }] }), /rules\[0\]\.pattern/);
  assert.strictEqual(S.highlight(null, '<b>', null).html, '&lt;b&gt;', 'plain text is escaped');
  // XML rule files: read, the same as JSON once compiled; every built-in one round-trips; the families witmed names
  const xs = S.fromXml('<?xml version="1.0"?>\n<!-- mine -->\n<syntax name="Mini" extensions="mini mn" ignoreCase="true">\n  <multiline token="comment" begin="\\(\\*" end="\\*\\)"/>\n  <rule token="string"><![CDATA["[^"]*"]]></rule>\n  <rule token="number" pattern="\\d+"/>\n  <keywords token="keyword">BEGIN end</keywords>\n</syntax>');
  const J = x => JSON.parse(JSON.stringify(x)); // objects made inside the vm context
  assert.deepStrictEqual(J(xs), { name: 'Mini', extensions: ['mini', 'mn'], ignoreCase: true, multiline: [{ token: 'comment', begin: '\\(\\*', end: '\\*\\)' }], rules: [{ token: 'string', pattern: '"[^"]*"' }, { token: 'number', pattern: '\\d+' }], keywords: { keyword: ['BEGIN', 'end'] } });
  S.user = [xs]; S.rebuild();
  assert.deepStrictEqual(toks('mn', ['begin "s" 12 (* c', '*) END']), [['keyword:begin', 'string:"s"', 'number:12', 'comment:(* c'], ['comment:*)', 'keyword:END']], 'an XML rule file highlights');
  S.user = []; S.rebuild();
  for (const spec of S.BUILTIN) assert.deepStrictEqual(J(S.fromXml(S.toXml(spec))), Object.assign({ ignoreCase: false, multiline: [], rules: [], keywords: {} }, JSON.parse(JSON.stringify(spec))), spec.name + ' round-trips through XML');
  assert.deepStrictEqual(J(S.parseRuleFile('{"name":"J"}')), { name: 'J' }, 'JSON still reads');
  assert.throws(() => S.fromXml('<syntax name="x"><rule token="string">a</syntax>'), /XML line 1/);
  assert.throws(() => S.fromXml('<rules/>'), /<syntax>/);
  for (const ext of ['c', 'cpp', 'cs', 'm', 'java', 'kt', 'rs', 'zig', 'js', 'ts', 'pl', 'go', 'sh', 'bash', 'zsh', 'py', 'xml', 'html', 'md']) assert.ok(S.forExt(ext), ext + ' has rules');
  assert.deepStrictEqual(toks('zig', ['pub fn f() void { @import("x"); }']), [['keyword:pub', 'keyword:fn', 'function:f', 'type:void', 'builtin:@import', 'string:"x"']]);
  assert.deepStrictEqual(toks('pl', ['my $x = shift; # c']), [['keyword:my', 'variable:$x', 'operator:=', 'builtin:shift', 'comment:# c']]);
  assert.strictEqual(Object.keys(S.THEMES).length, 14);
  assert.deepStrictEqual(Object.keys(S.THEMES).filter(k => S.THEMES[k].ide), ['solarized', 'monokai', 'dracula', 'nord', 'gruvbox', 'one', 'github', 'tokyonight', 'catppuccin']);
  for (const k of Object.keys(S.THEMES)) for (const m of ['light', 'dark']) { // every scheme colours every token in both modes
    const vars = S.themeVars(k, m === 'dark');
    for (const t of S.TOKENS) assert.ok(/^#[0-9a-f]{6}$/.test(vars['--tk-' + t]), `${k} ${m} ${t}: ${vars['--tk-' + t]}`);
    for (const x of ['--ed-bg', '--ed-fg', '--ed-gut-bg', '--ed-gut-fg', '--ed-sel', '--ed-caret', '--ed-cur']) assert.ok(vars[x], `${k} ${m} ${x}`);
  }
  console.log('syntax: ok');
}


/** a host keeps its own rule files: load() takes them, add / remove hand the list to onSave */
function hostUnit() {
  const S = require('../shared/syntax.js');
  const saved = [];
  S.onSave = list => saved.push(list.map(x => x.name));
  S.load([{ name: 'Mini', extensions: ['mn'], keywords: { keyword: ['begin'] } }]);
  assert.ok(S.forExt('mn') && S.forExt('mn').user, 'a loaded rule file is used');
  S.add({ name: 'Other', extensions: ['ot'] });
  S.remove('Mini');
  assert.deepStrictEqual(saved, [['Mini', 'Other'], ['Other']]);
  assert.strictEqual(S.forExt('mn'), null);
  S.onSave = null; S.load([]);
  console.log('syntax host: ok');
}

syntaxUnit();
hostUnit();
console.log('syntax: all ok');
