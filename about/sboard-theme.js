/* about pages: light / dark / system colour mode in the sboard colour scheme (see sboard-theme.css).
   Loaded in <head> so the mode is set before the first paint. Screenshots marked img[data-shot="<name>"] show
   img/<name>-<light|dark>.webp for the current mode. */
(function () {
  'use strict';
  var KEY = 'sboard.about.theme', MODES = ['system', 'dark', 'light'];
  var LABEL = { system: '⚙ 시스템', dark: '◐ 다크', light: '☀ 라이트' };
  var BG = { light: '#fbfbfd', dark: '#16181d' };
  // the images live next to this script (works from disk and at the server's clean /about paths)
  var me = document.currentScript, base = me ? me.src.replace(/[^/]*(\?.*)?$/, '') : '';
  var mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  var mode = 'system';
  try { var saved = localStorage.getItem(KEY); if (MODES.indexOf(saved) >= 0) mode = saved; } catch (e) { /* storage off */ }
  function effective() { return mode === 'system' ? (mq && mq.matches ? 'dark' : 'light') : mode; }
  function apply() {
    var e = effective(), html = document.documentElement;
    html.setAttribute('data-theme', e);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (!meta && document.head) { meta = document.createElement('meta'); meta.name = 'theme-color'; document.head.appendChild(meta); }
    if (meta) meta.content = BG[e];
    var imgs = document.querySelectorAll('img[data-shot]');
    for (var i = 0; i < imgs.length; i++) {
      var src = base + 'img/' + imgs[i].getAttribute('data-shot') + '-' + e + '.webp';
      if (imgs[i].getAttribute('src') !== src) imgs[i].setAttribute('src', src);
      var a = imgs[i].closest('a'); if (a) a.setAttribute('href', src);
    }
    var b = document.querySelector('.theme-toggle');
    if (b) { b.textContent = LABEL[mode]; b.title = '색 모드: ' + LABEL[mode] + ' (누르면 바뀜: 시스템 → 다크 → 라이트)'; }
  }
  apply();
  if (mq) { var on = function () { if (mode === 'system') apply(); }; mq.addEventListener ? mq.addEventListener('change', on) : mq.addListener(on); }
  document.addEventListener('DOMContentLoaded', function () {
    var nav = document.querySelector('header .nav');
    if (nav && !nav.querySelector('.theme-toggle')) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'theme-toggle';
      b.addEventListener('click', function () {
        mode = MODES[(MODES.indexOf(mode) + 1) % MODES.length];
        try { localStorage.setItem(KEY, mode); } catch (e) { /* storage off */ }
        apply();
      });
      nav.appendChild(b);
    }
    apply();
  });
})();
