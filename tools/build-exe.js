#!/usr/bin/env node
/*
 * Single-executable builder: node tools/build-exe.js [options]   (npm run build:exe)
 *
 * Builds ONE executable holding skbd-web (pad, display), skbd-session, wspc-web and ccws-web — plus the MCP server as
 * "<exe> mcp" — from the resources of this repository, at build time. No artifact ships with the repository: users
 * build and distribute their own. Uses Node's single executable applications (SEA):
 *   1. node build.js                  the pad as one html file (public/index.html)
 *   2. bundle                         server.js, wspc/server.js (which mounts ccws/server.js), mcp/server.js and every
 *                                     local module they require,
 *                                     in one script with a small module loader (an SEA script may only require
 *                                     Node's built-in modules), plus the launcher (see LAUNCHER below)
 *   3. assets                         the files the server serves (pad, display, shared/*.js, about pages and their
 *                                     images, wspc/web/* and its app icons, ccws/web/*, client/calc.js), found by scanning the repository
 *   4. node --experimental-sea-config the SEA blob (bundle + assets)
 *   5. copy of the Node binary + blob Windows: injected here (tools/sea-pe.js, no external tools);
 *                                     macOS / Linux: with postject through npx, only with --postject
 *
 * Options
 *   --out <file>     output path (default dist/sboard-<platform>-<arch>[.exe])
 *   --node <file>    the Node binary to wrap (default: the one running this script; same Node version as the
 *                    blob — use the same node for both)
 *   --postject       macOS / Linux: allow "npx --yes postject" (downloads it) to inject the blob
 *   --keep           keep the temporary build directory (build/sea) for inspection
 *   --list           only print the files that would be embedded
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const args = process.argv.slice(2);
const opt = k => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const has = k => args.includes(k);
const log = (...a) => console.log(...a);

/* ---------------- what goes in ---------------- */
const ENTRIES = ['server.js', 'mcp/server.js'];
/** files served by the server at run time (relative to the repository root): scanned, so new files come along */
function assetFiles() {
  const list = (dir, re) => fs.existsSync(path.join(ROOT, dir)) ? fs.readdirSync(path.join(ROOT, dir)).filter(f => re.test(f)).map(f => `${dir}/${f}`) : [];
  return [
    'public/index.html',
    'display/display.html',
    'client/calc.js',
    ...list('shared', /\.js$/),
    ...list('about', /\.(html|css|js)$/).filter(f => !/make-shots\.js$/.test(f)),
    ...list('about/img', /\.webp$/),
    ...list('wspc/web', /\.(js|css|html)$/),
    ...list('wspc/web/icons', /\.png$/),
    ...list('ccws/web', /\.(js|css|html)$/),
    ...list('odcs/web', /\.(js|css|html)$/),
    ...list('odcs/web/img', /\.webp$/),
    ...list('iiix/web', /\.(js|css|html)$/),
    ...list('gas2/web', /\.(js|css|html)$/),
  ].filter(f => fs.existsSync(path.join(ROOT, f)));
}
/** local modules reachable from the entries through require('./…' | '../…') */
function moduleGraph() {
  const seen = new Map();
  const visit = rel => {
    if (seen.has(rel)) return;
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    seen.set(rel, src);
    for (const m of src.matchAll(/require\(\s*'(\.{1,2}\/[^']+)'\s*\)/g)) {
      let dep = path.posix.normalize(path.posix.join(path.posix.dirname(rel), m[1]));
      if (!dep.endsWith('.js')) dep += '.js';
      visit(dep);
    }
  };
  ENTRIES.forEach(visit);
  return seen;
}

/* ---------------- the bundle ---------------- */
/*
 * LAUNCHER: runs in the executable.
 *   <exe> [--port N] [--data DIR] [--no-wspc] [server options]   the output server; wspc-web is on unless --no-wspc
 *   <exe> mcp                                                     the MCP server (stdio), for AI clients (SB_URL)
 *   <exe> --help | --version
 * Data lives next to the executable (./data) unless --data / SB_DATA says otherwise. Reads of the embedded files go
 * to the SEA assets through a thin fs layer (readFileSync / readFile / existsSync for those paths only).
 */
const LAUNCHER = String.raw`
const __sb = (() => {
  const path = require('path'), fs = require('fs');
  let sea = null; try { sea = require('node:sea'); if (!sea.isSea()) sea = null; } catch (e) { sea = null; }
  const APP = sea ? path.dirname(process.execPath) : __SB_DEV_ROOT__; // module __dirname base; data defaults to APP/data
  const KEYS = new Set(__SB_ASSETS__);
  const keyOf = p => {
    if (typeof p !== 'string' && !(p instanceof URL)) return null;
    const r = path.relative(APP, path.resolve(String(p instanceof URL ? p.pathname : p)));
    if (!r || r.startsWith('..') || path.isAbsolute(r)) return null;
    const k = r.split(path.sep).join('/');
    return KEYS.has(k) ? k : null;
  };
  const bytes = k => sea ? Buffer.from(sea.getAsset(k)) : fs.readFileSync(path.join(__SB_DEV_ROOT__, k));
  const enc = o => typeof o === 'string' ? o : o && o.encoding;
  const real = { readFileSync: fs.readFileSync, readFile: fs.readFile, existsSync: fs.existsSync };
  fs.readFileSync = function (p, o) { const k = keyOf(p); if (!k) return real.readFileSync.apply(fs, arguments); const b = bytes(k), e = enc(o); return e ? b.toString(e) : b; };
  fs.readFile = function (p, o, cb) {
    const k = keyOf(p); if (!k) return real.readFile.apply(fs, arguments);
    if (typeof o === 'function') { cb = o; o = null; }
    process.nextTick(() => { try { const b = bytes(k), e = enc(o); cb(null, e ? b.toString(e) : b); } catch (err) { cb(err); } });
  };
  fs.existsSync = function (p) { return keyOf(p) ? true : real.existsSync.apply(fs, arguments); };

  // module loader: the bundled files by repository path; anything else is a Node built-in
  const cache = new Map();
  let main = null;
  function load(rel) {
    if (cache.has(rel)) return cache.get(rel).exports;
    const fn = __SB_MODULES__[rel];
    if (!fn) throw new Error('not bundled: ' + rel);
    const module = { id: rel, filename: path.join(APP, rel), exports: {}, loaded: false };
    cache.set(rel, module);
    if (!main) main = module;
    const req = spec => {
      if (spec.startsWith('./') || spec.startsWith('../')) { let d = path.posix.normalize(path.posix.join(path.posix.dirname(rel), spec)); if (!d.endsWith('.js')) d += '.js'; return load(d); }
      return require(spec);
    };
    req.main = main; req.resolve = s => s;
    fn.call(module.exports, module, module.exports, req, module.filename, path.dirname(module.filename));
    module.loaded = true;
    return module.exports;
  }
  return { load, APP, sea: !!sea };
})();

(() => {
  const argv = process.argv.slice(2);
  const usage = () => console.log([
    'sboard __SB_VERSION__ (single executable, built __SB_BUILT__)',
    '',
    'usage: ' + require('path').basename(process.execPath) + ' [options]        the sboard server: pad /, display /display, wspc-web /wspc',
    '       ' + require('path').basename(process.execPath) + ' mcp              the MCP server (stdio) for AI clients; SB_URL=http://host:port',
    '',
    '  --port N       listen on port N (default 8080, or PORT)',
    '  --data DIR     data directory (default: ./data next to this executable, or SB_DATA)',
    '  --no-wspc      start without wspc-web (it is on by default here)',
    '  --version      print the version',
  ].join('\n'));
  if (argv.includes('--help') || argv.includes('-h')) return usage();
  if (argv.includes('--version') || argv.includes('-v')) return console.log('sboard __SB_VERSION__ (built __SB_BUILT__, node ' + process.version + ')');
  if (argv[0] === 'mcp') { process.argv = [process.argv[0], 'mcp/server.js'].concat(argv.slice(1)); return __sb.load('mcp/server.js'); }
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--port') process.env.PORT = argv[++i];
    else if (argv[i] === '--data') process.env.SB_DATA = require('path').resolve(argv[++i]);
    else rest.push(argv[i]);
  }
  if (!rest.includes('--no-wspc') && !process.env.SB_WSPC) rest.push('--wspc');
  process.argv = [process.argv[0], 'server.js'].concat(rest.filter(a => a !== '--no-wspc'));
  __sb.load('server.js');
})();
`;
function bundle(mods, assets, devRoot) {
  const wrap = (rel, src) => `${JSON.stringify(rel)}: function (module, exports, require, __filename, __dirname) {\n${src.replace(/^#![^\n]*\n/, '')}\n}`;
  const modules = `{\n${[...mods].map(([rel, src]) => wrap(rel, src)).join(',\n')}\n}`;
  return `'use strict';\n/* sboard single-executable bundle — generated by tools/build-exe.js; do not edit */\n` +
    LAUNCHER.replace('__SB_MODULES__', () => `(${modules})`)
      .replace(/__SB_ASSETS__/g, () => JSON.stringify(assets))
      .replace(/__SB_DEV_ROOT__/g, () => JSON.stringify(devRoot))
      .replace(/__SB_VERSION__/g, PKG.version)
      .replace(/__SB_BUILT__/g, (d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`)(new Date()));
}

/* ---------------- build ---------------- */
function main() {
  const platform = process.platform, arch = process.arch;
  const nodeBin = path.resolve(opt('--node') || process.execPath);
  const out = path.resolve(opt('--out') || path.join(ROOT, 'dist', `sboard-${platform === 'win32' ? 'win' : platform}-${arch}${platform === 'win32' ? '.exe' : ''}`));
  const tmp = path.join(ROOT, 'build', 'sea');

  log('1/5 pad: node build.js');
  execFileSync(process.execPath, [path.join(ROOT, 'build.js')], { stdio: 'inherit' });

  const assets = assetFiles(), mods = moduleGraph();
  if (has('--list')) { log('modules:\n  ' + [...mods.keys()].join('\n  ') + '\nassets:\n  ' + assets.join('\n  ')); return; }
  log(`2/5 bundle: ${mods.size} modules (${[...mods.keys()].join(', ')})`);
  fs.rmSync(tmp, { recursive: true, force: true }); fs.mkdirSync(tmp, { recursive: true });
  const bundleFile = path.join(tmp, 'sboard-bundle.js');
  fs.writeFileSync(bundleFile, bundle(mods, assets, ROOT));
  execFileSync(process.execPath, ['--check', bundleFile]);

  const size = assets.reduce((s, f) => s + fs.statSync(path.join(ROOT, f)).size, 0);
  log(`3/5 assets: ${assets.length} files, ${(size / 1048576).toFixed(1)} MiB`);
  const config = { main: bundleFile, output: path.join(tmp, 'sea-prep.blob'), disableExperimentalSEAWarning: true, useSnapshot: false, useCodeCache: false,
    assets: Object.fromEntries(assets.map(f => [f, path.join(ROOT, f)])) };
  fs.writeFileSync(path.join(tmp, 'sea-config.json'), JSON.stringify(config, null, 2));

  log('4/5 blob: node --experimental-sea-config');
  execFileSync(nodeBin, ['--experimental-sea-config', path.join(tmp, 'sea-config.json')], { stdio: 'inherit' });
  const blob = fs.readFileSync(config.output);

  log(`5/5 executable: ${path.relative(ROOT, out)} (from ${nodeBin})`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const exe = fs.readFileSync(nodeBin);
  if (exe.readUInt16LE(0) === 0x5a4d) { // a Windows binary: injected here
    fs.writeFileSync(out, require('./sea-pe.js').inject(exe, blob));
  } else {
    if (!has('--postject')) throw new Error('on macOS / Linux the blob is injected with postject: run again with --postject (it runs "npx --yes postject", which downloads it), or inject build/sea/sea-prep.blob yourself (see the Node.js "Single executable applications" guide); add --keep to keep it');
    fs.copyFileSync(nodeBin, out); fs.chmodSync(out, 0o755);
    const mac = platform === 'darwin';
    if (mac) execFileSync('codesign', ['--remove-signature', out], { stdio: 'inherit' });
    execFileSync('npx', ['--yes', 'postject', out, 'NODE_SEA_BLOB', config.output, '--sentinel-fuse', require('./sea-pe.js').FUSE].concat(mac ? ['--macho-segment-name', 'NODE_SEA'] : []), { stdio: 'inherit', shell: platform === 'win32' });
    if (mac) execFileSync('codesign', ['--sign', '-', out], { stdio: 'inherit' });
  }
  if (!has('--keep')) fs.rmSync(path.join(ROOT, 'build'), { recursive: true, force: true });
  log(`done: ${out} (${(fs.statSync(out).size / 1048576).toFixed(1)} MiB, unsigned)\nrun it: ${path.basename(out)} --help`);
}
try { main(); } catch (e) { console.error('build failed: ' + e.message); process.exitCode = 1; }
