/* wspc-web as an installable app (PWA): registers the service worker of this page's instance (/wspc or /<code>/wspc).
 * Browsers allow it only in a secure context (HTTPS, or http://localhost); elsewhere this does nothing. */
(function () {
  'use strict';
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  const m = /^(\/[a-z]+\d{4})?\/wspc\/?$/.exec(location.pathname);
  if (!m) return;
  const base = (m[1] || '') + '/wspc';
  const go = () => navigator.serviceWorker.register(base + '/sw.js', { scope: base }).catch(err => console.warn('wspc: service worker not registered:', err && err.message));
  if (document.readyState === 'complete') go(); else window.addEventListener('load', go, { once: true });
})();
