// wspc-web (workspace-core) server: node test/wspc.test.js
'use strict';
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const zlib = require('zlib');
const assert = require('assert');
const I18NENV = require('./i18n-env');
const crypto = require('crypto');
const core = require('../shared/core.js');
const D = require('../shared/diff.js');
const X = require('../shared/exchange.js');

const PORT = 20000 + Math.floor(Math.random() * 1000);
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function start(env, data) {
  const p = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: Object.assign({}, process.env, { PORT, SB_DATA: data, SB_APPLY_MS: '0' }, env), stdio: ['ignore', 'pipe', 'inherit'] });
  await sleep(700);
  return p;
}
function client(inst) {
  return async (method, url, body) => {
    const headers = { 'Content-Type': 'application/json' };
    if (inst) headers['X-SB-Instance'] = inst;
    const r = await fetch(BASE + url, { method, headers, body: body ? JSON.stringify(body) : undefined, redirect: 'manual' });
    const ct = r.headers.get('content-type') || '';
    return { status: r.status, data: ct.includes('json') ? await r.json() : await r.text(), headers: r.headers };
  };
}

/** the editor's syntax highlighter (wspc/web/syntax.js) on the built-in rule files, outside a browser */
function syntaxUnit() {
  const vm = require('vm'), win = { WSPC: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'wspc', 'web', 'syntax.js'), 'utf8'), Object.assign({ window: win }, I18NENV.ctx()));
  const S = win.WSPC.Syntax; S.rebuild();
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
  assert.strictEqual(Object.keys(S.THEMES).length, 15);
  assert.deepStrictEqual(Object.keys(S.THEMES).filter(k => S.THEMES[k].host), ['ccws'], 'ccws-web\'s scheme is not offered by wspc-web');
  assert.deepStrictEqual(Object.keys(S.THEMES).filter(k => S.THEMES[k].ide), ['solarized', 'monokai', 'dracula', 'nord', 'gruvbox', 'one', 'github', 'tokyonight', 'catppuccin']);
  for (const k of Object.keys(S.THEMES)) for (const m of ['light', 'dark']) { // every scheme colours every token in both modes
    const vars = S.themeVars(k, m === 'dark');
    for (const t of S.TOKENS) assert.ok(/^#[0-9a-f]{6}$/.test(vars['--tk-' + t]), `${k} ${m} ${t}: ${vars['--tk-' + t]}`);
    for (const x of ['--ed-bg', '--ed-fg', '--ed-gut-bg', '--ed-gut-fg', '--ed-sel', '--ed-caret', '--ed-cur']) assert.ok(vars[x], `${k} ${m} ${x}`);
  }
  console.log('wspc syntax: ok');
}

/** the markdown renderer (wspc/web/editor.js W.markdown), taken out of the browser file */
function markdownUnit() {
  const src = fs.readFileSync(path.join(__dirname, '..', 'wspc', 'web', 'editor.js'), 'utf8');
  const a = src.indexOf('  function mdInline'), b = src.indexOf('  W.markdown = markdown;');
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const md = new Function('esc', src.slice(a, b) + '; return markdown;')(esc);
  assert.strictEqual(md('~~취소~~ **굵게** *기울임*'), '<p><s>취소</s> <b>굵게</b> <i>기울임</i></p>');
  assert.strictEqual(md('`a*b* <c>` 끝'), '<p><code>a*b* &lt;c&gt;</code> 끝</p>', 'nothing is formatted inside code');
  assert.strictEqual(md('```js\nif (a < b) **x**\n```'), '<pre class="md-code" data-lang="js"><code>if (a &lt; b) **x**</code></pre>');
  assert.strictEqual(md('> 하나\n> **둘**\n>\n> - 셋'), '<blockquote><p>하나<br><b>둘</b></p>\n<ul><li>셋</li></ul></blockquote>', 'one quote, markdown inside');
  assert.strictEqual(md('| a | b | c |\n|---|:-:|--:|\n| 1 | x \\| y | 3 |'),
    '<table class="md-table"><thead><tr><th>a</th><th style="text-align:center">b</th><th style="text-align:right">c</th></tr></thead><tbody><tr><td>1</td><td style="text-align:center">x | y</td><td style="text-align:right">3</td></tr></tbody></table>');
  for (const r of ['---', '***', '___', '- - -']) assert.strictEqual(md(r), '<hr>', r);
  assert.strictEqual(md('1. a\n2. b\n- [x] c\n- [ ] d'), '<ol><li>a</li><li>b</li></ol>\n<ul><li class="task"><input type="checkbox" disabled checked> c</li><li class="task"><input type="checkbox" disabled> d</li></ul>');
  assert.strictEqual(md('# 제목\n줄 하나\n줄 둘\n\n문단 | 파이프'), '<h1>제목</h1>\n<p>줄 하나<br>줄 둘</p>\n<p>문단 | 파이프</p>');
  assert.strictEqual(md('[링크](https://example.com) [나쁨](javascript:x)'), '<p><a href="https://example.com" target="_blank" rel="noopener">링크</a> [나쁨](javascript:x)</p>');
  console.log('wspc markdown: ok');
}

/** the editor's line wrapping (wspc/web/editor.js wrapLine, breakHtml), taken out of the browser file; one unit per character */
function wrapUnit() {
  const src = fs.readFileSync(path.join(__dirname, '..', 'wspc', 'web', 'editor.js'), 'utf8');
  const a = src.indexOf('  function wrapLine'), b = src.indexOf('  W.wrapLine = wrapLine;');
  const { wrapLine, breakHtml } = new Function(src.slice(a, b) + '; return { wrapLine, breakHtml };')();
  const w = t => t.length, rows = (s, n) => { const st = wrapLine(s, w, n); return st.map((x, i) => s.slice(x, st[i + 1])); };
  assert.deepStrictEqual(wrapLine('short', w, 10), [0], 'a line that fits is one row');
  assert.deepStrictEqual(wrapLine('anything', w, 0), [0], 'no width: no wrapping');
  assert.deepStrictEqual(rows('the quick brown fox jumps', 10), ['the quick ', 'brown fox ', 'jumps'], 'rows end after a space');
  assert.deepStrictEqual(rows('abcdefghijklmnop', 5), ['abcde', 'fghij', 'klmno', 'p'], 'a long word breaks anywhere');
  assert.deepStrictEqual(rows('abcd     efgh', 5), ['abcd     ', 'efgh'], 'spaces that do not fit hang at the row end');
  assert.deepStrictEqual(rows('    indentedword', 6), ['    in', 'dented', 'word'], 'indentation alone is not a row');
  assert.deepStrictEqual(rows('가나다 라마바사 아자', 6), ['가나다 ', '라마바사 ', '아자'], 'Korean wraps at spaces too');
  assert.deepStrictEqual(rows('ab\ud83d\ude00cd', 3), ['ab', '\ud83d\ude00c', 'd'], 'a surrogate pair stays whole');
  for (const s of ['a b c d e f g h', 'x'.repeat(50), 'mixed words and averyveryverylongword here']) {
    const st = wrapLine(s, w, 7);
    assert.strictEqual(st.map((x, i) => s.slice(x, st[i + 1])).join(''), s, 'the rows put together are the line');
    assert.ok(st.every((x, i) => !i || x > st[i - 1]), 'rows move forward');
  }
  assert.strictEqual(breakHtml('<span class="tk-keyword">const</span> a &amp;&lt; b', [4, 8]), '<span class="tk-keyword">cons\nt</span> a \n&amp;&lt; b', 'a newline per row, an entity is one character, tags kept');
  assert.strictEqual(breakHtml('abc', []), 'abc');
  console.log('wspc line wrapping: ok');
}

async function main() {
  syntaxUnit();
  markdownUnit();
  wrapUnit();
  // switched off: no wspc routes, and the server says so
  let data = fs.mkdtempSync(path.join(os.tmpdir(), 'sboard-wspc-'));
  let srv = await start({}, data);
  const root = client(null);
  try {
    assert.strictEqual((await root('GET', '/api/info')).data.wspc, false);
    assert.strictEqual((await root('GET', '/wspc')).status, 404, 'off: no page');
    assert.strictEqual((await root('GET', '/wspc/api/ws')).status, 404, 'off: no api');
  } finally { srv.kill(); await sleep(200); fs.rmSync(data, { recursive: true, force: true }); }

  data = fs.mkdtempSync(path.join(os.tmpdir(), 'sboard-wspc-'));
  srv = await start({ SB_WSPC: '1', SB_APPROVAL_MS: '2000' }, data);
  try {
    assert.strictEqual((await root('GET', '/api/info')).data.wspc, true);
    let r = await root('GET', '/wspc');
    assert.strictEqual(r.status, 200); assert.ok(r.data.includes('wspc'), 'desktop page');
    for (const f of ['app', 'wm', 'explorer', 'editor', 'tools', 'syntax', 'apps', 'desk', 'console']) assert.strictEqual((await root('GET', `/wspc/web/${f}.js`)).status, 200, f + '.js');
    assert.strictEqual((await root('GET', '/shared/diff.js')).status, 200);
    const info = (await root('GET', '/wspc/api/info')).data;
    assert.deepStrictEqual(info.types.map(t => t.type), ['text', 'markdown', 'xml', 'canvas', 'data', 'pdf', 'image', 'entryref', 'folderref', 'link', 'comment', 'cloudobj']);

    // workspace -> folders -> entries
    const ws = (await root('POST', '/wspc/api/ws', { name: 'Team' })).data.id;
    const W = `/wspc/api/ws/${ws}`;
    const docs = (await root('POST', `${W}/folders`, { name: 'docs' })).data;
    assert.strictEqual(docs.parent, 'root');
    const sub = (await root('POST', `${W}/folders`, { name: 'notes', parent: docs.id })).data;
    assert.strictEqual((await root('POST', `${W}/folders/${docs.id}`, { parent: sub.id })).status, 400, 'no folder cycles');
    const mk = async (b, want) => { const x = await root('POST', `${W}/entries`, b); assert.strictEqual(x.status, want || 201, JSON.stringify(x.data)); return x.data; };
    const txt = await mk({ folder: docs.id, type: 'text', name: 'plan', ext: 'txt', body: 'one\ntwo\nthree' });
    assert.ok(fs.existsSync(path.join(data, 'wspc', ws, 'folders', docs.id, 'entries', txt.id, 'content.txt')));
    assert.ok(fs.existsSync(path.join(data, 'wspc', ws, 'folders', docs.id, 'entries', txt.id, 'meta.skbd')), 'text: .skbd metadata');
    const md = await mk({ folder: docs.id, type: 'markdown', name: 'readme', body: '# hi' });
    const xml = await mk({ type: 'xml', name: 'page', ext: 'html', body: '<p>hi</p>' });
    assert.ok(fs.existsSync(path.join(data, 'wspc', ws, 'folders', 'root', 'entries', xml.id, 'meta.sbml')), 'xml / html: .sbml metadata');
    await mk({ type: 'text', name: 'cfg', ext: 'ini', body: 'a=1' });
    await mk({ type: 'markdown', name: 'bad', ext: 'txt', body: '' }, 400);
    await mk({ type: 'comment', name: 'c', text: 'two\nlines' }, 400);
    const com = await mk({ type: 'comment', name: 'note', text: 'remember the release' });
    await mk({ type: 'link', name: 'site', url: 'ftp://x' }, 400);
    const link = await mk({ type: 'link', name: 'site', url: 'https://example.com', title: 'Example' });
    const eref = await mk({ type: 'entryref', name: 'see plan', workspace: ws, entry: txt.id, title: 'plan' });
    const fref = await mk({ type: 'folderref', name: 'notes', workspace: ws, target: sub.id });
    assert.strictEqual(fref.folder, 'root', 'a folder reference is created where asked, not in its target');
    assert.ok((await root('GET', `${W}/entries/${fref.id}`)).data.body.includes(`folder="${sub.id}"`));
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), Buffer.alloc(20)]);
    await mk({ type: 'image', name: 'pic', ext: 'png', b64: Buffer.from('nope').toString('base64') }, 400);
    const img = await mk({ type: 'image', name: 'pic', ext: 'png', b64: png.toString('base64') });
    const pdf = await mk({ type: 'pdf', name: 'doc', b64: Buffer.from('%PDF-1.4\n%%EOF\n').toString('base64') });
    let listing = (await root('GET', W)).data;
    assert.strictEqual(listing.entries.length, 10);
    assert.strictEqual(listing.folders.length, 4, 'docs, notes, root and the chat/ folder');
    r = await root('GET', `${W}/entries/${img.id}/raw`);
    assert.strictEqual(r.headers.get('content-type'), 'image/png');
    assert.strictEqual((await root('GET', `${W}/entries/${eref.id}`)).data.body.includes(`entry="${txt.id}"`), true);
    assert.ok((await root('GET', `${W}/entries/${link.id}`)).data.meta.ext === 'sbml');

    // commits: approval -> diff (.sbml) -> validSyncHead
    const E = `${W}/entries/${txt.id}`;
    const get = async (id, v) => (await root('GET', `${W}/entries/${id}${v != null ? '?version=' + v : ''}`)).data;
    const commit = async (id, next, msg, extra) => {
      const cur = await get(id);
      const ap = (await root('POST', `${W}/entries/${id}/approval`, { stamp: cur.meta.stamp })).data;
      const diff = D.toSBML({ entry: id, from: cur.version, to: cur.version + 1, hunks: D.diffText(cur.body, next) });
      return root('POST', `${W}/entries/${id}/commit`, Object.assign({ approval: ap.approval, stamp: cur.meta.stamp, diff, message: msg }, extra));
    };
    const commit2Ws = async (cl, base, id, next) => {
      const cur = (await cl('GET', `${base}/entries/${id}`)).data;
      const apr = await cl('POST', `${base}/entries/${id}/approval`, { stamp: cur.meta.stamp }), ap2 = apr.data;
      if (apr.status !== 200) return apr; // the approval is refused already
      return cl('POST', `${base}/entries/${id}/commit`, { approval: ap2.approval, stamp: cur.meta.stamp, diff: D.toSBML({ hunks: D.diffText(cur.body, next) }) });
    };
    const commit2 = async (cl, id, next) => {
      const cur = (await cl('GET', `${W}/entries/${id}`)).data;
      const apr = await cl('POST', `${W}/entries/${id}/approval`, { stamp: cur.meta.stamp }), ap2 = apr.data;
      if (apr.status !== 200) return apr; // the approval is refused already
      return cl('POST', `${W}/entries/${id}/commit`, { approval: ap2.approval, stamp: cur.meta.stamp, diff: D.toSBML({ hunks: D.diffText(cur.body, next) }) });
    };
    r = await commit(txt.id, 'one\nTWO\nthree\nfour', 'edit');
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    assert.deepStrictEqual([r.data.version, r.data.stats], [1, { add: 2, del: 1 }]);
    assert.strictEqual(fs.readFileSync(path.join(data, 'wspc', ws, 'folders', docs.id, 'entries', txt.id, 'content.txt'), 'utf8'), 'one\nTWO\nthree\nfour');
    let e = await get(txt.id);
    r = await root('POST', `${E}/commit`, { stamp: e.meta.stamp, diff: '' });
    assert.deepStrictEqual([r.status, r.data.code], [409, 'approval'], 'a commit needs an approval');
    r = await root('POST', `${E}/approval`, { stamp: e.meta.stamp - 1 });
    assert.deepStrictEqual([r.status, r.data.code], [409, 'behind']);
    const a1 = (await root('POST', `${E}/approval`, { stamp: e.meta.stamp })).data, a2 = (await root('POST', `${E}/approval`, { stamp: e.meta.stamp })).data;
    const d2 = D.toSBML({ hunks: D.diffText(e.body, e.body + '\nfive') });
    r = await root('POST', `${E}/commit`, { approval: a2.approval, stamp: e.meta.stamp, diff: d2 });
    assert.match(r.data.error, /another commit holds/, 'only validSyncHead commits');
    r = await root('POST', `${E}/commit`, { approval: a1.approval, stamp: e.meta.stamp, diff: D.toSBML({ hunks: [{ at: 0, del: ['zzz'], add: ['x'] }] }) });
    assert.deepStrictEqual([r.status, r.data.code], [409, 'behind'], 'a diff made on another base is refused');
    for (let k = 0; k < 18; k++) assert.strictEqual((await commit(txt.id, (await get(txt.id)).body + '\nline ' + k, 'k' + k)).status, 200);
    e = await get(txt.id);
    assert.strictEqual(e.version, 19);
    assert.ok(fs.existsSync(path.join(data, 'wspc', ws, 'folders', docs.id, 'entries', txt.id, 'versions', '16.snap')), 'snapshot every 16 versions');
    assert.strictEqual((await get(txt.id, 1)).body, 'one\nTWO\nthree\nfour', 'any version can be read');
    assert.strictEqual((await get(txt.id, 17)).body.split('\n').pop(), 'line 15');
    let vs = (await root('GET', `${E}/versions`)).data;
    assert.deepStrictEqual([vs.head, vs.latest, vs.versions.length, vs.versions[1].message], [19, 19, 20, 'edit']);
    r = await root('GET', `${E}/diff?from=0&to=1`);
    assert.ok(r.headers.get('content-disposition').includes('.sbml'));
    assert.strictEqual(D.applyText('one\ntwo\nthree', D.fromSBML(r.data).hunks), 'one\nTWO\nthree\nfour', 'shared .sbml diff applies');
    // undo / redo by commit (head moves need an approval too), then a new commit drops the redo tail
    const move = async (id, head) => { const c = await get(id); const ap = (await root('POST', `${W}/entries/${id}/approval`, { stamp: c.meta.stamp })).data; return root('POST', `${W}/entries/${id}/commit`, { approval: ap.approval, stamp: c.meta.stamp, head }); };
    assert.strictEqual((await move(txt.id, 1)).data.moved, 1);
    assert.strictEqual((await get(txt.id)).body, 'one\nTWO\nthree\nfour');
    assert.strictEqual((await move(txt.id, 3)).status, 200, 'redo');
    r = await commit(txt.id, 'fresh start', 'branch');
    assert.strictEqual(r.data.version, 4);
    vs = (await root('GET', `${E}/versions`)).data;
    assert.deepStrictEqual([vs.head, vs.latest], [4, 4], 'the redo tail is gone');
    // binary: replace only; comments stay one line
    r = await commit(img.id, 'x');
    assert.strictEqual(r.status, 400);
    let ie = await get(img.id), ap = (await root('POST', `${W}/entries/${img.id}/approval`, { stamp: ie.meta.stamp })).data;
    const png2 = Buffer.concat([png, Buffer.alloc(4, 7)]).toString('base64');
    r = await root('POST', `${W}/entries/${img.id}/commit`, { approval: ap.approval, stamp: ie.meta.stamp, replace: png2 });
    assert.deepStrictEqual([r.status, r.data.stats], [200, { replaced: true }]);
    assert.strictEqual((await get(img.id, 0)).body, png.toString('base64'), 'old picture kept');
    r = await commit(com.id, JSON.stringify({ format: 'skbd', version: 1, kind: 'comment', text: 'a\nb' }));
    assert.strictEqual(r.status, 400);
    // approval timeout
    e = await get(md.id);
    const late = (await root('POST', `${W}/entries/${md.id}/approval`, { stamp: e.meta.stamp })).data;
    await sleep(2100);
    r = await root('POST', `${W}/entries/${md.id}/commit`, { approval: late.approval, stamp: e.meta.stamp, diff: D.toSBML({ hunks: D.diffText(e.body, '# hello') }) });
    assert.match(r.data.error, /timed out/);

    // canvas entries: state as .sbml, edited in the pad, committed back as a diff of the document
    const cv = await mk({ type: 'canvas', name: 'board', width: 300, height: 200 });
    let body = (await get(cv.id)).body;
    assert.strictEqual(X.decode(body).canvas.width, 300);
    r = await root('POST', `${W}/entries/${cv.id}/pad`, {});
    const padId = r.data.canvas;
    assert.strictEqual(padId, 'w_' + cv.id);
    assert.strictEqual((await root('POST', `${W}/entries/${cv.id}/pad`, {})).data.canvas, padId, 'reused');
    const red = core.b64encode(core.blobPack(4, 4, zlib.deflateSync(Buffer.alloc(64, 200))));
    const head = (await root('GET', `/api/canvases/${padId}/head`)).data;
    const pap = (await root('POST', `/api/canvases/${padId}/approval`, { version: head.version })).data;
    r = await root('POST', `/api/canvases/${padId}/commit`, { version: head.version, keep: head.length, cursor: head.length + 1, entries: [core.formatEntry(core.makeEntry('dot', 'NEW', [5, 5, 4, 4, 'b64:' + red]))], approval: pap.approval });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    e = await get(cv.id);
    ap = (await root('POST', `${W}/entries/${cv.id}/approval`, { stamp: e.meta.stamp })).data;
    r = await root('POST', `${W}/entries/${cv.id}/from-pad`, { approval: ap.approval, stamp: e.meta.stamp });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    const st = X.decode((await get(cv.id)).body);
    assert.deepStrictEqual([st.canvas.base.order, st.canvas.history.length], [['dot'], 0], 'the entry keeps the state, not the revisions');
    r = await root('GET', `${W}/entries/${cv.id}/diff`);
    assert.ok(/<add>[^<]*&lt;seg id=&quot;dot&quot;/.test(r.data), 'the version diff shows the new segment');

    // snippets: public and instance stores, .sbml (text, or a pad segment)
    r = await root('POST', `${W}/snippets`, { name: 'greet', text: 'Hello, ${1:name}!' });
    assert.deepStrictEqual([r.status, r.data.type], [201, 'text']);
    r = await root('POST', `${W}/snippets`, { name: 'dot', fromCanvas: padId, seg: 'dot', store: 'root' });
    assert.strictEqual(r.data.type, 'raster');
    assert.strictEqual(X.decode((await root('GET', `${W}/snippets/dot?store=root`)).data).kind, 'snippet');
    assert.deepStrictEqual((await root('GET', `${W}/snippets`)).data.map(s => s.name), ['greet']);
    // instance data
    assert.strictEqual((await root('POST', `${W}/me/notes`, { value: { w: [1, 2] } })).status, 200);
    assert.deepStrictEqual((await root('GET', `${W}/me/notes`)).data.value, { w: [1, 2] });

    // permissions: instance index + session roles (entries, folders and workspaces are the scope units)
    await root('POST', '/api/settings', { sessionMode: true });
    const inst = async (body) => (await root('POST', '/api/instances', body || {})).data.code;
    const lead = await inst(), member = await inst({ parent: lead }), outsider = await inst();
    const L = client(lead), M = client(member), O = client(outsider);
    assert.strictEqual((await O('GET', W)).status, 403, 'not in the instance index');
    assert.strictEqual((await root('GET', `/${outsider}/wspc`)).status, 200, 'instance desktop page');
    assert.strictEqual((await root('GET', '/zzzz9999/wspc')).status, 404, 'no such instance');
    assert.strictEqual((await L('POST', `${W}/members`, { code: member })).status, 403, 'a non-member cannot add');
    assert.strictEqual((await root('POST', `${W}/members`, { code: lead })).status, 200);
    r = await root('GET', '/api/roles');
    assert.ok(r.data.some(t => t.id === 'canvas:' + txt.id && t.kind === 'entry'), 'entries are role tags');
    assert.strictEqual((await root('POST', '/api/roles', { name: 'writer', commits: [['cap:sync/read', 'cap:sync/write', 'cap:sys/canvas', 'canvas:' + txt.id]] })).status, 201);
    await root('POST', `/api/instances/${lead}/role`, { role: 'root_writer' });
    assert.strictEqual((await L('POST', `${W}/members`, { code: member })).status, 200, 'a member adds its direct child');
    await root('POST', `/api/instances/${member}/role`, { role: 'root_writer' });
    listing = (await M('GET', W)).data;
    assert.deepStrictEqual(listing.entries.map(x => x.id), [txt.id], 'only entries in the role scope');
    assert.strictEqual((await M('GET', `${W}/entries/${md.id}`)).status, 403);
    e = (await M('GET', E)).data;
    ap = (await M('POST', `${E}/approval`, { stamp: e.meta.stamp })).data;
    r = await root('POST', `${E}/commit`, { approval: ap.approval, stamp: e.meta.stamp, diff: D.toSBML({ hunks: D.diffText(e.body, 'by root') }) });
    assert.match(r.data.error || '', /another commit holds|unknown/, 'an approval belongs to its instance');
    ap = (await M('POST', `${E}/approval`, { stamp: e.meta.stamp })).data;
    r = await M('POST', `${E}/commit`, { approval: ap.approval, stamp: e.meta.stamp, diff: D.toSBML({ hunks: D.diffText(e.body, 'by member') }) });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    r = await M('POST', `${W}/entries`, { type: 'markdown', name: 'mine', body: 'x' });
    assert.strictEqual(r.status, 403, 'creating needs the folder in scope'); assert.match(r.data.error, /outside the scope/);
    assert.strictEqual((await M('GET', `${W}/me/notes`)).data.value, null, 'instance stores are separate');
    assert.strictEqual((await M('GET', `${W}/snippets?store=root`)).status, 403);

    // folders and workspaces are scope units too: a folder covers its entries and every folder below it
    r = await root('GET', '/api/roles');
    assert.ok(r.data.some(t => t.id === 'canvas:' + docs.id && t.kind === 'folder' && t.label === 'fd:docs++Team'), 'folders are role tags');
    assert.ok(r.data.some(t => t.id === 'canvas:' + sub.id && t.kind === 'folder' && t.label === 'fd:notes++Team'));
    assert.ok(r.data.some(t => t.id === 'canvas:' + ws && t.kind === 'workspace'), 'workspaces are role tags');
    const role = async (name, tags) => { assert.strictEqual((await root('POST', '/api/roles', { name, commits: [['cap:sync/read', 'cap:sync/write', 'cap:sys/canvas', 'cap:sys/destructive'].concat(tags)] })).status, 201); return 'root_' + name; };
    await root('POST', `/api/instances/${member}/role`, { role: await role('docs', ['canvas:' + docs.id]) });
    listing = (await M('GET', W)).data;
    assert.deepStrictEqual(listing.entries.map(x => x.id).sort(), [txt.id, md.id].sort(), 'the entries of docs (and below)');
    assert.deepStrictEqual(listing.folders.filter(f => !f.chat).map(f => `${f.id}:${f.inScope}`).sort(), [`${docs.id}:true`, `${sub.id}:true`, 'root:false'].sort(), 'root only as the path to docs');
    assert.ok(listing.folders.some(f => f.chat && f.open && !f.inScope), 'the public chat/ folder is open without scope');
    assert.strictEqual(listing.inScope, false);
    const inSub = (await M('POST', `${W}/entries`, { folder: sub.id, type: 'text', name: 'deep', body: 'y' })).data;
    assert.ok(inSub.id, 'creates below a folder in scope');
    assert.ok(!(await M('GET', '/api/whoami')).data.scope.includes(inSub.id), 'no entry tag needed: the folder covers it');
    assert.strictEqual((await M('GET', `${W}/entries/${inSub.id}`)).status, 200);
    assert.strictEqual((await M('GET', `${W}/entries/${link.id}`)).status, 403, 'root folder entries are outside');
    assert.strictEqual((await M('POST', `${W}/entries/${inSub.id}`, { folder: 'root' })).status, 403, 'cannot move out of the scope');
    assert.strictEqual((await M('POST', `${W}/folders`, { name: 'x' })).status, 403, 'no new folders outside the scope');
    const f2 = (await M('POST', `${W}/folders`, { name: 'drafts', parent: docs.id })).data;
    assert.strictEqual((await M('POST', `${W}/folders/${f2.id}`, { name: 'drafts2' })).status, 200);
    assert.strictEqual((await M('POST', `${W}/folders/${docs.id}`, { parent: 'root' })).status, 403, 'moving into an outside folder is refused');
    // masking: an assigner holding a folder passes on what is inside it, not what is outside
    await root('POST', `/api/instances/${lead}/role`, { role: 'root_docs' });
    r = await L('POST', '/api/roles/preview', { commits: [['canvas:' + txt.id, 'canvas:' + sub.id, 'canvas:' + link.id]] });
    assert.deepStrictEqual([r.data.role.scope.sort(), r.data.dropped.scope], [[sub.id, txt.id].sort(), [link.id]]);
    // the workspace covers all of it
    await root('POST', `/api/instances/${member}/role`, { role: await role('team', ['canvas:' + ws]) });
    assert.strictEqual((await M('GET', W)).data.entries.length, (await root('GET', W)).data.entries.length);
    assert.ok((await M('GET', W)).data.folders.every(f => f.inScope));
    // deleting a folder takes it out of every scope (role spaces and presets)
    await role('drafts', ['canvas:' + f2.id]);
    assert.strictEqual((await root('DELETE', `${W}/folders/${f2.id}`)).status, 200);
    assert.ok(!(await root('GET', '/api/roles')).data.find(t => t.id === 'root_drafts').scope.includes(f2.id), 'a deleted folder leaves the presets');
    assert.strictEqual((await M('DELETE', `${W}/entries/${inSub.id}`)).status, 200);
    assert.ok(!(await M('GET', '/api/whoami')).data.scope.includes(inSub.id));
    assert.strictEqual((await root('DELETE', `${W}/folders/${docs.id}`)).status, 400, 'non-empty folder stays');

    // name notation: ws:<name>, fd:<name>++<ws>[+<parents>], en:<name.ext>++<ws>+<folder path>
    const res = async n => (await root('GET', `/wspc/api/resolve?name=${encodeURIComponent(n)}`)).data;
    assert.strictEqual((await res('ws:Team')).id, ws);
    assert.strictEqual((await res('fd:notes++Team')).id, sub.id);
    assert.strictEqual((await res('en:plan.txt++Team+notes')).status, undefined);
    const planE = (await root('GET', W)).data.entries.find(x => x.id === txt.id);
    assert.ok(planE.notation.startsWith('en:plan.txt++Team+'), planE.notation);
    assert.strictEqual((await res(planE.notation)).id, txt.id, 'an entry by its notation');
    assert.strictEqual((await res(planE.notation.replace('plan.txt', 'plan'))).id, txt.id, 'the extension may be left out when unique');
    assert.strictEqual((await root('GET', '/wspc/api/resolve?name=en:nope++Team')).status, 404);
    r = await root('POST', '/api/roles', { name: 'bynote', commits: [['cap:sync/read', 'canvas:fd:notes++Team']] });
    assert.deepStrictEqual([r.status, r.data.scope], [201, [sub.id]], 'role tags take the notation');
    r = await root('POST', `${W}/entries`, { folder: 'fd:notes++Team', type: 'text', name: 'odd', ext: 'c++', body: 'x' });
    assert.deepStrictEqual([r.status, r.data.folder, r.data.ext], [201, sub.id, 'c++'], 'folders by notation; any ASCII extension');
    assert.strictEqual((await root('POST', `${W}/entries`, { type: 'text', name: 'bad', ext: 'a/b', body: 'x' })).status, 400);

    // permission modes: session (scope), wspc-public / wspc-alwlist (open chosen permissions), wspc-blklist (block all)
    await root('POST', `/api/instances/${member}/role`, { role: 'root_writer' }); // scope: txt only
    const pub = (await root('POST', `${W}/entries`, { type: 'markdown', name: 'open', body: '# all' })).data;
    assert.strictEqual((await M('GET', `${W}/entries/${pub.id}`)).status, 403, 'session mode: outside the scope');
    r = await root('POST', `${W}/entries/${pub.id}/perm`, { perm: 'wspc-public' });
    assert.deepStrictEqual([r.status, r.data.caps], [200, ['sync/read', 'sync/write']], 'default grants: read + commit');
    assert.strictEqual((await M('GET', `${W}/entries/${pub.id}`)).status, 200, 'public: open without scope');
    assert.ok((await M('GET', W)).data.entries.some(x => x.id === pub.id && x.effective === 'wspc-public' && x.can.join() === 'sync/read,sync/write'), 'listed with what may be done');
    assert.strictEqual((await commit2(M, pub.id, '# all\nmore')).status, 200, 'public: commits too');
    assert.strictEqual((await M('DELETE', `${W}/entries/${pub.id}`)).status, 403, 'deleting is not granted');
    await root('POST', `${W}/entries/${pub.id}/perm`, { perm: 'wspc-public', caps: ['sync/read'] });
    assert.strictEqual((await M('GET', `${W}/entries/${pub.id}`)).status, 200);
    r = await commit2(M, pub.id, '# read only'); assert.strictEqual(r.status, 403, 'only the chosen permissions are open: ' + JSON.stringify(r.data));
    assert.strictEqual((await M('POST', `${W}/entries/${pub.id}`, { name: 'renamed' })).status, 403);
    await root('POST', `${W}/entries/${pub.id}/perm`, { perm: 'wspc-public', caps: ['sync/read', 'sys/canvas'] });
    assert.strictEqual((await M('POST', `${W}/entries/${pub.id}`, { name: 'renamed' })).status, 200, 'sys/canvas granted: rename');
    assert.strictEqual((await M('POST', `${W}/entries/${pub.id}/perm`, { perm: 'session' })).status, 403, 'only the creator / owner / root sets the mode');
    await root('POST', `${W}/entries/${pub.id}/perm`, { perm: 'wspc-alwlist', list: [lead] });
    assert.strictEqual((await M('GET', `${W}/entries/${pub.id}`)).status, 403, 'allowlist: not listed');
    assert.strictEqual((await M('GET', `${W}/entries/${txt.id}`)).status, 200);
    await root('POST', `${W}/entries/${txt.id}/perm`, { perm: 'wspc-alwlist', list: [lead] });
    assert.strictEqual((await M('GET', `${W}/entries/${txt.id}`)).status, 200, 'allowlist adds to the session scope, it does not take it away');
    await root('POST', `${W}/entries/${txt.id}/perm`, { perm: 'inherit' });
    await root('POST', `${W}/entries/${pub.id}/perm`, { perm: 'wspc-alwlist', list: [lead, member], caps: ['sync/read', 'sys/destructive'] });
    assert.strictEqual((await M('GET', `${W}/entries/${pub.id}`)).status, 200, 'allowlist: listed');
    assert.strictEqual((await commit2(M, pub.id, 'x')).status, 403, 'allowlist: only the chosen permissions');
    await root('POST', `${W}/entries/${txt.id}/perm`, { perm: 'wspc-blklist', list: [member] });
    assert.strictEqual((await M('GET', `${W}/entries/${txt.id}`)).status, 403, 'blocklist: every permission goes, the session scope too');
    assert.strictEqual((await root('GET', `${W}/entries/${txt.id}`)).status, 200, 'not the root');
    assert.strictEqual((await L('GET', `${W}/entries/${txt.id}`)).status, 200, 'blocklist: the others get the enclosing mode (session: lead has docs in scope)');
    await root('POST', `${W}/entries/${txt.id}/perm`, { perm: 'inherit' });
    const shared = (await root('POST', `${W}/folders`, { name: 'shared' })).data;
    await root('POST', `${W}/folders/${shared.id}/perm`, { perm: 'wspc-public', caps: ['sync/read', 'sync/write', 'sys/canvas'] });
    const inherited = (await root('POST', `${W}/entries`, { folder: shared.id, type: 'text', name: 'inh', body: 'i' })).data;
    assert.strictEqual((await M('GET', `${W}/entries/${inherited.id}/perm`)).data.effective, 'wspc-public', 'entries inherit the folder mode');
    r = await M('POST', `${W}/entries`, { folder: shared.id, type: 'text', name: 'by member', body: 'm' });
    assert.strictEqual(r.status, 201, 'a folder granting sys/canvas takes new entries');
    const blocked = (await root('POST', `${W}/entries`, { folder: shared.id, type: 'text', name: 'blk', body: 'b', perm: 'wspc-blklist', list: [lead] })).data;
    assert.strictEqual((await M('GET', `${W}/entries/${blocked.id}`)).status, 200, 'blocklist in a public folder: the others keep the public grants');
    assert.strictEqual((await L('GET', `${W}/entries/${blocked.id}`)).status, 403);
    assert.strictEqual((await root('POST', `${W}/folders/root/perm`, { perm: 'wspc-public' })).status, 400, 'the root folder stays in session mode');
    // the workspace owner holds every permission everywhere in its workspace
    await root('POST', '/api/roles', { name: 'maker', commits: [['cap:sys/canvas', 'cap:sync/read']] });
    await root('POST', `/api/instances/${outsider}/role`, { role: 'root_maker' });
    const ows = (await O('POST', '/wspc/api/ws', { name: 'Own' })).data.id, OW = `/wspc/api/ws/${ows}`;
    const ofile = (await root('POST', `${OW}/entries`, { type: 'text', name: 'theirs', body: 'r', perm: 'wspc-blklist', list: [outsider] })).data;
    assert.strictEqual((await O('GET', `${OW}/entries/${ofile.id}`)).status, 200, 'the owner is not blocked');
    assert.strictEqual((await commit2Ws(O, OW, ofile.id, 'owner edit')).status, 200, 'and commits without sync/write');
    assert.strictEqual((await O('POST', `${OW}/entries/${ofile.id}/perm`, { perm: 'session' })).status, 200, 'and sets modes');
    assert.strictEqual((await O('DELETE', `${OW}/entries/${ofile.id}`)).status, 200, 'and deletes without sys/destructive');
    assert.strictEqual((await O('GET', OW)).data.mine, true);

    // cloud objects: raw uploads within the root's size limits, download only; the upload rules of the entry formats
    const raw = (inst, url, bytes) => fetch(BASE + url, { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/octet-stream' }, inst ? { 'X-SB-Instance': inst } : {}), body: bytes }).then(async x => ({ status: x.status, data: await x.json() }));
    let cs = (await root('GET', '/wspc/api/settings')).data;
    assert.deepStrictEqual([cs.cloudMin, cs.cloudMax], [8 * 1024 * 1024, 4 * 1024 ** 3], 'defaults: 8 MiB - 4 GiB');
    assert.strictEqual((await M('POST', '/wspc/api/settings', { cloudMin: 10 })).status, 403, 'only the root sets the cloud sizes');
    assert.strictEqual((await root('POST', '/wspc/api/settings', { cloudMin: 5000, cloudMax: 4000 })).status, 400, 'min <= max');
    cs = (await root('POST', '/wspc/api/settings', { cloudMin: 1000, cloudMax: 4000 })).data;
    assert.deepStrictEqual([cs.cloudMin, cs.cloudMax], [1000, 4000]);
    assert.deepStrictEqual([(await root('GET', '/wspc/api/info')).data.cloudMin, (await M('GET', '/wspc/api/settings')).data.cloudMax], [1000, 4000], 'everyone sees them');
    const blob = crypto.randomBytes(2500);
    r = await raw(null, `${W}/cloud?name=small&ext=bin`, crypto.randomBytes(500));
    assert.strictEqual(r.status, 201, 'an unsupported format is always a cloud object, under the minimum too');
    assert.strictEqual(r.data.type, 'cloudobj');
    await root('DELETE', `${W}/entries/${r.data.id}`);
    assert.strictEqual((await raw(null, `${W}/cloud?name=big&ext=bin`, crypto.randomBytes(5000))).status, 413, 'over the maximum');
    r = await raw(null, `${W}/cloud?folder=fd:shared%2B%2BTeam&name=archive&ext=tar.gz`, blob);
    assert.strictEqual(r.status, 400, 'extension rules still apply (no dots)');
    r = await raw(null, `${W}/cloud?folder=fd:shared%2B%2BTeam&name=archive&ext=tgz`, blob);
    assert.strictEqual(r.status, 201, JSON.stringify(r.data));
    const co = r.data;
    assert.deepStrictEqual([co.type, co.size, co.folder, co.sha256], ['cloudobj', 2500, shared.id, crypto.createHash('sha256').update(blob).digest('hex')]);
    assert.ok(fs.existsSync(path.join(data, 'wspc', ws, 'folders', shared.id, 'entries', co.id, 'meta.skbd')), '.skbd metadata');
    assert.ok(!fs.existsSync(path.join(data, 'wspc', ws, 'folders', shared.id, 'entries', co.id, 'versions', '0.snap')), 'no version copies');
    for (const [m2, sub, body] of [['GET', ''], ['GET', '/versions'], ['GET', '/diff'], ['POST', '/approval', { stamp: 0 }], ['POST', '/pad', {}]])
      assert.strictEqual((await root(m2, `${W}/entries/${co.id}${sub}`, body)).status, 400, `cloud objects are not opened: ${m2} ${sub}`);
    assert.strictEqual((await root('POST', `${W}/entries`, { type: 'cloudobj', name: 'x', body: 'y' })).status, 400, 'not through the JSON entry route');
    const dl = await fetch(`${BASE}${W}/entries/${co.id}/raw?inst=${member}`);
    assert.strictEqual(dl.status, 200, 'download (?inst= for plain links)');
    assert.ok(dl.headers.get('content-disposition').startsWith('attachment;'));
    assert.deepStrictEqual(Buffer.from(await dl.arrayBuffer()), blob, 'the bytes come back as they went up');
    assert.strictEqual((await root('POST', `${W}/entries/${co.id}`, { name: 'backup' })).status, 200, 'renamed like any entry');
    await root('POST', `${W}/entries/${co.id}/perm`, { perm: 'wspc-blklist', list: [member] });
    assert.strictEqual((await fetch(`${BASE}${W}/entries/${co.id}/raw?inst=${member}`)).status, 403, 'permission modes apply to downloads');
    assert.ok((await root('GET', W)).data.entries.some(x => x.id === co.id && x.type === 'cloudobj'), 'listed');
    assert.strictEqual((await root('DELETE', `${W}/entries/${co.id}`)).status, 200);

    // which form a file takes (cloudMin 1000, cloudMax 4000 here): classify before the upload, the same rules on it
    const clsf = (who, name, bytes, size) => who('POST', `${W}/classify`, { name, size: size != null ? size : bytes.length, head: Buffer.from(bytes).subarray(0, 8192).toString('base64') });
    const ttx = n => Buffer.from('line of text\n'.repeat(Math.ceil(n / 13))).subarray(0, n);
    const fpdf = n => Buffer.concat([Buffer.from('%PDF-1.4\n'), crypto.randomBytes(n - 9)]);
    for (const [name, bytes, type, decision] of [
      ['notes.txt', ttx(500), 'text', 'entry'], ['notes.log', ttx(500), 'text', 'entry'], ['README', ttx(300), 'text', 'entry'],
      ['page.md', ttx(300), 'markdown', 'entry'], ['page.html', Buffer.from('<p>hi</p>'), 'xml', 'entry'], ['doc.pdf', fpdf(600), 'pdf', 'entry'],
      ['fake.png', crypto.randomBytes(600), null, 'cloud'], ['blob.dat', crypto.randomBytes(600), null, 'cloud'], ['bigt.bin', crypto.randomBytes(9000), null, 'refuse'],
      ['mid.txt', ttx(2000), 'text', 'choose'], ['mid.pdf', fpdf(3000), 'pdf', 'choose'], ['huge.txt', ttx(5000), 'text', 'destructive'],
      ['link.sbml', Buffer.from('<?xml version="1.0"?>\n<sbml format="sbml" version="1" kind="link">\n  <link url="https://example.com" name="x"/>\n</sbml>\n'), 'link', 'entry'],
      ['note.skbd', Buffer.from(JSON.stringify({ format: 'skbd', version: 1, kind: 'comment', text: 'one line' })), 'comment', 'entry'],
    ]) {
      const c = (await clsf(root, name, bytes)).data;
      assert.deepStrictEqual([c.type, c.decision], [type, decision], `${name}: ${JSON.stringify(c)}`);
    }
    r = (await clsf(M, 'huge.txt', ttx(5000))).data;
    assert.ok(r.decision === 'refuse' && /sys\/destructive/.test(r.reason), 'over cloudMax without sys/destructive: refused');
    const upl = (who, q, bytes) => raw(who, `${W}/upload?${q}`, bytes);
    // supported, under cloudMin: a regular entry only
    r = await upl(null, 'name=small&ext=txt', ttx(500));
    assert.deepStrictEqual([r.status, r.data.type, r.data.size], [201, 'text', 500]);
    assert.strictEqual((await root('GET', `${W}/entries/${r.data.id}`)).data.body, ttx(500).toString(), 'readable and versioned like any text entry');
    assert.strictEqual((await upl(null, 'name=small2&ext=txt&as=cloud', ttx(500))).status, 400, 'not a cloud object under the minimum');
    // unsupported: only a cloud object
    assert.strictEqual((await upl(null, 'name=fake&ext=png&as=entry', crypto.randomBytes(600))).status, 400, 'no entry type fits');
    r = await upl(null, 'name=fake&ext=png', crypto.randomBytes(600));
    assert.deepStrictEqual([r.status, r.data.type], [201, 'cloudobj'], 'a .png that is not a PNG is a cloud object');
    // supported, cloudMin..cloudMax: the uploader chooses
    assert.strictEqual((await upl(null, 'name=mid&ext=txt', ttx(2000))).status, 409, 'the choice is asked for');
    r = await upl(null, 'name=mid&ext=txt&as=entry', ttx(2000)); assert.deepStrictEqual([r.status, r.data.type], [201, 'text'], 'as a regular entry');
    r = await upl(null, 'name=mid-cloud&ext=txt&as=cloud', ttx(2000)); assert.deepStrictEqual([r.status, r.data.type], [201, 'cloudobj'], 'or as a cloud object');
    const midPdf = fpdf(3000);
    r = await upl(null, 'name=mid&ext=pdf&as=entry', midPdf); assert.deepStrictEqual([r.status, r.data.type, r.data.size], [201, 'pdf', 3000]);
    const pdfRaw = await fetch(`${BASE}${W}/entries/${r.data.id}/raw`);
    assert.strictEqual(pdfRaw.headers.get('content-type'), 'application/pdf'); assert.deepStrictEqual(Buffer.from(await pdfRaw.arrayBuffer()), midPdf, 'streamed back as it went upl');
    assert.strictEqual(fs.readFileSync(path.join(data, 'wspc', ws, 'folders', 'root', 'entries', r.data.id, 'versions', '0.snap'), 'utf8'), midPdf.toString('base64'), 'version 0 kept in base64');
    // supported, over cloudMax: a regular entry with sys/destructive only — and regular entries have no size limit
    const bigt = ttx(17 * 1024 * 1024);
    r = await upl(member, 'name=huge&ext=txt', bigt);
    assert.strictEqual(r.status, 403, 'without sys/destructive');
    assert.strictEqual((await upl(null, 'name=huge&ext=txt&as=cloud', bigt)).status, 413, 'never a cloud object over the maximum');
    r = await upl(null, 'name=huge&ext=txt', bigt);
    assert.deepStrictEqual([r.status, r.data.type, r.data.size], [201, 'text', bigt.length], 'past the old 16 MiB limit');
    assert.strictEqual((await fetch(`${BASE}${W}/entries/${r.data.id}/raw`).then(x => x.arrayBuffer())).byteLength, bigt.length);
    r = await upl(null, 'name=lnk&ext=sbml', Buffer.from('<?xml version="1.0"?>\n<sbml format="sbml" version="1" kind="link">\n  <link url="https://example.com" name="x"/>\n</sbml>\n'));
    assert.deepStrictEqual([r.status, r.data.type], [201, 'link'], '.sbml by its kind');
    for (const x of (await root('GET', W)).data.entries.filter(x => /^(small|fake|mid|mid-cloud|huge|lnk)$/.test(x.name))) await root('DELETE', `${W}/entries/${x.id}`);
    await root('POST', '/wspc/api/settings', { cloudMin: 8 * 1024 * 1024, cloudMax: 4 * 1024 ** 3 });

    // workspace chat: channels are .sbml data entries; a message is a commit
    const C = `${W}/chat`, ctxFile = path.join(data, 'wspc', 'chat-ctx.json');
    fs.writeFileSync(ctxFile, JSON.stringify({ root: [['aaaaaa', Date.now() - 25 * 3600 * 1000]], [member]: [['bbbbbb', Date.now() - 3600 * 1000]] }));
    const chatF = (await root('GET', W)).data.folders.find(f => f.chat);
    assert.deepStrictEqual([chatF.name, chatF.parent, chatF.perm], ['chat', 'root', 'wspc-public'], 'chat/ under the root, public');
    assert.strictEqual((await O('POST', `${C}/channels`, { name: 'x' })).status, 403, 'only members of the instance index');
    let ch = (await M('POST', `${C}/channels`, { name: 'general' })).data;
    assert.ok(/^e[0-9a-f]{10}$/.test(ch.id) && ch.folder === chatF.id && ch.by === member, 'anyone opens a channel; unlinked -> chat/');
    assert.strictEqual((await M('POST', `${C}/channels`, { name: 'general' })).status, 409);
    const CH = `${C}/${ch.id}`;
    assert.strictEqual((await root('POST', `${CH}/join`, { nick: 'a[b]' })).status, 400, 'no brackets in a nickname');
    const j1 = (await root('POST', `${CH}/join`, { nick: 'boss' })).data, j2 = (await root('POST', `${CH}/join`, { nick: 'boss' })).data;
    assert.ok(/^[0-9a-f]{6}$/.test(j1.ctx) && j1.ctx !== j2.ctx && j1.inst === 'root', 'every entry gets its own context id');
    const jm = (await M('POST', `${CH}/join`, { nick: 'kim' })).data;
    assert.strictEqual(jm.inst, member);
    let buf = JSON.parse(fs.readFileSync(ctxFile, 'utf8'));
    assert.deepStrictEqual(buf.root.map(x => x[0]), [j1.ctx, j2.ctx], 'oldCtxId: ids older than 24 h are dropped');
    assert.deepStrictEqual(buf[member].map(x => x[0]), ['bbbbbb', jm.ctx], 'oldCtxId: recent ids are kept per user');
    const many = new Set(); for (let k = 0; k < 30; k++) many.add((await root('POST', `${CH}/join`, { nick: 'n' + k })).data.ctx);
    assert.strictEqual(many.size, 30);
    assert.strictEqual((await M('POST', `${CH}/messages`, { ctx: j1.ctx, text: 'hi' })).status, 403, 'a context belongs to its instance');
    assert.strictEqual((await root('POST', `${CH}/messages`, { ctx: 'zzzzzz', text: 'hi' })).status, 410, 'unknown context');
    const before = (await M('GET', `${CH}?after=0`)).data.seq;
    const waiting = M('GET', `${CH}?after=${before}&wait=1&ctx=${jm.ctx}`);
    await sleep(150);
    const chanBefore = (await root('GET', `${W}/entries/${ch.id}`)).data.meta.latest;
    const sdoc = X.encode({ format: 'skbd', version: 1, kind: 'snippet', app: 'sboard', snippet: { name: 's' }, raster: core.b64encode(core.blobPack(4, 4, zlib.deflateSync(Buffer.alloc(64, 9)))) }, 'sbml');
    r = await root('POST', `${CH}/messages`, { ctx: j1.ctx, text: '**hello**\nteam', format: 'markdown', files: [
      { name: 'notes.md', text: '# notes' }, { name: 'shot.png', b64: png.toString('base64') }, { name: 'doc.sbml', text: sdoc }],
      entries: [md.id, pub.id] });
    assert.strictEqual(r.status, 201, JSON.stringify(r.data));
    const got = (await waiting).data;
    assert.strictEqual(got.messages.length, 1, 'the long poll answers with the new message');
    const msg = got.messages[0];
    assert.deepStrictEqual([msg.nick, msg.inst, msg.ctx, msg.format, msg.text], ['boss', 'root', j1.ctx, 'markdown', '**hello**\nteam']);
    assert.deepStrictEqual(msg.files.map(f => f.denied ? 'denied:' + f.kind : f.kind), ['markdown', 'image', 'sbml', 'denied:markdown', 'markdown'], 'entries the viewer cannot read are denied (the allowlisted one is readable)');
    assert.ok(got.online.some(o => o.ctx === jm.ctx && o.nick === 'kim'));
    const chanE = (await root('GET', `${W}/entries/${ch.id}`)).data;
    assert.strictEqual(chanE.meta.latest, chanBefore + 1, 'one message = one commit of the channel entry');
    assert.ok(/<m [^\n]*nick="boss"[^\n]*><t>\*\*hello\*\*&#10;team<\/t>/.test(chanE.body), 'one line per message in the .sbml document');
    const v = (await root('GET', `${W}/entries/${ch.id}/versions`)).data.versions.slice(-1)[0];
    assert.deepStrictEqual([v.message, v.stats.add], ['message', 1], 'the diff is the appended line');
    const up = msg.files[0].entry, upE = (await root('GET', `${W}/entries/${up}`)).data.meta;
    assert.deepStrictEqual([upE.folder, upE.type, upE.name], [chatF.id, 'markdown', 'notes'], 'uploads become entries in the channel folder');
    assert.strictEqual((await M('GET', `${W}/entries/${up}/raw`)).data, '# notes');
    const rootView = (await root('GET', `${CH}?after=0`)).data.messages.slice(-1)[0].files;
    assert.ok(rootView[3].ref && rootView[3].entry === md.id, 'an entry from outside the folder gets a named reference in it');
    assert.strictEqual((await root('GET', `${W}/entries/${rootView[3].ref}`)).data.meta.type, 'entryref');
    for (const bad of [[{ name: 'x.exe', text: 'a' }], [{ name: 'x.skbd', text: 'not json' }], [{ name: 'x.sbml', text: '<a' }], [{ name: 'e.md', text: '' }], Array(6).fill({ name: 'a.txt', text: 'a' })])
      assert.strictEqual((await root('POST', `${CH}/messages`, { ctx: j1.ctx, text: 'f', files: bad })).status, 400, JSON.stringify(bad[0]));
    assert.strictEqual((await M('POST', `${CH}/messages`, { ctx: jm.ctx, text: 'x', entries: [link.id] })).status, 403, 'embedding needs read access');
    // linked channel: data in the folder, entries inside it are referenced as they are
    ch = (await root('POST', `${C}/channels`, { name: 'docs talk', folder: 'fd:shared++Team' })).data;
    assert.deepStrictEqual([ch.folder, ch.linked], [shared.id, true]);
    const jr = (await root('POST', `${C}/${ch.id}/join`, { nick: 'boss' })).data;
    r = await root('POST', `${C}/${ch.id}/messages`, { ctx: jr.ctx, text: 'see', entries: [inherited.id] });
    assert.ok(!r.data.files[0].ref, 'inside the folder: referenced as is');
    // protection: allowlist / blocklist by the opener, password
    const priv = (await M('POST', `${C}/channels`, { name: 'private', password: 'pw1' })).data;
    assert.strictEqual(priv.password, true);
    assert.strictEqual((await L('POST', `${C}/${priv.id}/join`, { nick: 'l' })).status, 403, 'wrong password');
    assert.strictEqual((await L('POST', `${C}/${priv.id}/join`, { nick: 'l', password: 'pw1' })).status, 201);
    assert.strictEqual((await L('GET', `${W}/entries/${priv.id}`)).status, 403, 'a protected channel is not read around the password');
    assert.strictEqual((await L('POST', `${C}/${priv.id}/perm`, { perm: 'wspc-blklist', list: [lead] })).status, 403, 'only the opener sets the lists');
    assert.strictEqual((await M('POST', `${C}/${priv.id}/perm`, { perm: 'wspc-blklist', list: [lead] })).status, 200, 'the opener does, from any context');
    assert.strictEqual((await L('POST', `${C}/${priv.id}/join`, { nick: 'l', password: 'pw1' })).status, 403, 'blocklisted');
    assert.ok(!(await L('GET', `${C}/channels`)).data.some(c => c.id === priv.id), 'not listed to a blocked instance');
    // hiding: more than half of the current participants; deleting: sys/destructive only
    const gen = (await M('GET', `${C}/channels`)).data.find(c => c.name === 'general').id, G = `${C}/${gen}`;
    for (const c of [...many, j1.ctx, j2.ctx]) await root('POST', `${G}/leave`, { ctx: c });
    await M('POST', `${G}/leave`, { ctx: jm.ctx });
    const ja = (await root('POST', `${G}/join`, { nick: 'r' })).data, jb = (await M('POST', `${G}/join`, { nick: 'm' })).data;
    r = await root('POST', `${G}/hide`, { ctx: ja.ctx });
    assert.strictEqual(r.data.hidden, false, 'one vote is not a majority');
    r = await M('POST', `${G}/hide`, { ctx: jb.ctx });
    assert.ok(r.data.hidden, JSON.stringify(r.data));
    assert.ok(!(await M('GET', `${C}/channels`)).data.some(c => c.id === gen), 'hidden channels are not listed');
    assert.strictEqual((await M('POST', `${G}/join`, { nick: 'm' })).status, 410);
    assert.ok((await root('GET', `${C}/channels`)).data.some(c => c.id === gen && c.hidden), 'the root still sees it');
    assert.strictEqual((await M('DELETE', G)).status, 403, 'deleting needs sys/destructive');
    assert.strictEqual((await root('DELETE', G)).status, 200);
    assert.strictEqual((await root('GET', `${W}/entries/${gen}`)).status, 404, 'gone for good');
    assert.strictEqual((await M('POST', `${CH.replace(/e[0-9a-f]{10}$/, priv.id)}/leave`, { ctx: 'nope' })).status, 200);
    // workspace owner: every permission everywhere in its workspace, and it deletes the workspace; the root is owner everywhere
    await root('POST', '/api/settings', { sessionMode: false });
    const own = await inst(), mem2 = await inst(), OwnC = client(own), MemC = client(mem2);
    const owd = (await OwnC('POST', '/wspc/api/ws', { name: 'owned' })).data, OWS = `/wspc/api/ws/${owd.id}`;
    assert.strictEqual(owd.owner, own);
    assert.strictEqual((await OwnC('POST', `${OWS}/members`, { code: mem2 })).status, 200);
    const lockedF = (await OwnC('POST', `${OWS}/folders`, { name: 'lockedF', parent: 'root', perm: 'wspc-blklist', list: own })).data;
    const leE = (await MemC('POST', `${OWS}/entries`, { folder: 'root', type: 'text', name: 'by-member', body: 'm' })).data;
    assert.strictEqual((await MemC('POST', `${OWS}/folders/${lockedF.id}/perm`, { perm: 'wspc-blklist', list: [own, mem2] })).status, 403);
    assert.strictEqual((await OwnC('POST', `${OWS}/entries`, { folder: lockedF.id, type: 'text', name: 'still', body: 'x' })).status, 201, 'a blocklist does not bind the owner');
    assert.strictEqual((await OwnC('DELETE', `${OWS}/entries/${leE.id}`)).status, 200, 'the owner deletes anything in it');
    let LW2 = (await root('GET', OWS)).data;
    assert.ok(LW2.mine && LW2.mayDelete, 'the root holds owner rights in every workspace');
    assert.deepStrictEqual((await MemC('GET', '/wspc/api/ws')).data.filter(x => x.id === owd.id).map(x => x.mayDelete), [false]);
    assert.deepStrictEqual((await OwnC('GET', '/wspc/api/ws')).data.filter(x => x.id === owd.id).map(x => x.mayDelete), [true]);
    assert.strictEqual((await MemC('DELETE', OWS)).status, 403, 'a member does not delete the workspace');
    assert.strictEqual((await O('DELETE', OWS)).status, 403, 'nor an outsider');
    const owCh = (await MemC('POST', `${OWS}/chat/channels`, { name: 'talk' })).data;
    await root('POST', '/api/settings', { sessionMode: true });
    assert.strictEqual((await root('POST', '/api/roles', { name: 'owned-reader', commits: [['cap:sync/read', 'canvas:' + owd.id]] })).status, 201);
    const roleFiles = () => { const out = []; const walk = d => { for (const n of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, n.name); if (n.isDirectory()) walk(f); else if (n.name.endsWith('.json')) out.push(fs.readFileSync(f, 'utf8')); } }; walk(path.join(data, 'cred')); return out; };
    assert.ok(roleFiles().some(t => t.includes(owd.id)), 'a role names the workspace');
    r = await OwnC('DELETE', OWS);
    assert.deepStrictEqual([r.status, r.data.id], [200, owd.id]);
    assert.strictEqual((await root('GET', OWS)).status, 404, 'gone');
    assert.strictEqual((await MemC('GET', `${OWS}/chat/${owCh.id}?after=0`)).status, 404);
    assert.ok(!fs.existsSync(path.join(data, 'wspc', owd.id)), 'its files are removed');
    assert.ok(!roleFiles().some(t => t.includes(owd.id)), 'role scopes lose its units');
    await root('POST', '/api/settings', { sessionMode: false });
    const ow2 = (await OwnC('POST', '/wspc/api/ws', { name: 'second' })).data;
    assert.strictEqual(ow2.owner, own);
    assert.strictEqual((await root('DELETE', `/wspc/api/ws/${ow2.id}`)).status, 200, 'the root deletes any workspace');
    console.log('all wspc tests passed');
  } finally { srv.kill(); await sleep(200); fs.rmSync(data, { recursive: true, force: true }); }
}
main().catch(e => { console.error(e); process.exit(1); });
