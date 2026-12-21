// The pad's docs panel: client/docs.md is split into foldable sections by shared/markdown.js, and the pad jumps to a
// section by id (DOC_AREAS / TOOL_AREAS / docsArea in client/app.js). Every id it can ask for must be a section.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const md = require('../shared/markdown.js');

const ROOT = path.join(__dirname, '..');
let n = 0;
const test = (name, fn) => { fn(); n++; console.log('ok', name); };

const src = fs.readFileSync(path.join(ROOT, 'client', 'docs.md'), 'utf8');
const doc = md.sections(src);
const ids = doc.sections.map(s => s.id);

test('docs.md has an intro and unique section ids', () => {
  assert.ok(doc.intro.length > 0);
  assert.ok(ids.length >= 10, ids.join());
  assert.strictEqual(new Set(ids).size, ids.length, 'duplicate section ids: ' + ids.join());
  for (const s of doc.sections) assert.ok(s.body.length > 40, 'empty section ' + s.id);
});

test('every section the pad can open exists', () => {
  const app = fs.readFileSync(path.join(ROOT, 'client', 'app.js'), 'utf8');
  const areas = app.slice(app.indexOf('const DOC_AREAS'), app.indexOf('function docsArea'));
  const wanted = new Set([...areas.matchAll(/'([a-z]+)'\]|: '([a-z]+)'/g)].map(m => m[1] || m[2]).concat(['keyboard', 'history', 'start', 'witmed']));
  assert.ok(wanted.size >= 12, [...wanted].join());
  for (const id of wanted) assert.ok(ids.includes(id), 'no docs section "' + id + '"');
});

test('markdown renders the guide (tables, lists, code, escaping)', () => {
  const html = doc.sections.map(s => md.render(s.body)).join('\n');
  assert.ok(/<table class="md-table">/.test(html) && /<ol>/.test(html) && /<ul>/.test(html) && /<code>/.test(html));
  assert.strictEqual(md.render('a <b> & `<i>`'), '<p>a &lt;b&gt; &amp; <code>&lt;i&gt;</code></p>');
  assert.deepStrictEqual(md.sections('x\n```\n## not a section\n```\n## draw — 쓰기\nbody').sections.map(s => [s.id, s.title]), [['draw', 'draw — 쓰기']]);
});

test('build.js puts the guide into the pad page', () => {
  execFileSync(process.execPath, [path.join(ROOT, 'build.js')], { cwd: ROOT, stdio: 'pipe' });
  const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
  const m = /<script type="text\/markdown" id="docs-md">\n([\s\S]*?)<\/script>/.exec(html);
  assert.ok(m, 'no bundled docs');
  assert.strictEqual(m[1], src.replace(/\r\n?/g, '\n'));
  assert.ok(html.includes('root.SBMarkdown'), 'markdown.js not bundled');
});

console.log(`docs: ${n} tests passed`);
