/*
 * wspc-web service worker (PWA). Served at /wspc/sw.js and /<code>/wspc/sw.js, each with the scope of its own page
 * (/wspc or /<code>/wspc), so every instance installs as its own app.
 *
 * Deliberately small: it caches nothing. Only the navigation to the workspace page itself goes through it, straight to
 * the network; when the server can't be reached it shows a short offline page instead of the browser's error.
 * Everything else (the API, entry files, scripts, the pad in a window) is left alone and goes to the network as usual,
 * so no response, signed in or not, is ever kept or served to someone else.
 */
'use strict';
const BASE = self.location.pathname.replace(/\/sw\.js$/, ''); // "/wspc" or "/<code>/wspc"

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', ev => ev.waitUntil(self.clients.claim()));

function offlinePage() {
  const en = !/^ko\b/i.test((self.navigator && self.navigator.language) || 'ko');
  const t = en
    ? { title: 'wspc-web · offline', msg: 'The workspace server can\'t be reached right now.', hint: 'Check that the sboard server is running and that this device is on its network.', retry: 'Try again' }
    : { title: 'wspc-web · 오프라인', msg: '지금은 워크스페이스 서버에 연결할 수 없어요.', hint: 'sboard 서버가 켜져 있는지, 이 기기가 같은 네트워크에 있는지 확인해 주세요.', retry: '다시 시도' };
  const html = `<!doctype html><html lang="${en ? 'en' : 'ko'}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<meta name="theme-color" content="#2c4f8c"><title>${t.title}</title>` +
    `<body style="font:16px system-ui;background:#142644;color:#e8ebf0;display:grid;place-items:center;height:100vh;margin:0">` +
    `<div style="text-align:center;padding:24px"><p style="font-size:18px">${t.msg}</p><p style="color:#a9b8d4">${t.hint}</p>` +
    `<p><button onclick="location.reload()" style="font:inherit;padding:8px 16px;border-radius:8px;border:0;background:#3b67b5;color:#fff">${t.retry}</button></p></div>`;
  return new Response(html, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
}

self.addEventListener('fetch', ev => {
  const req = ev.request;
  if (req.method !== 'GET' || req.mode !== 'navigate') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || (url.pathname !== BASE && url.pathname !== BASE + '/')) return;
  ev.respondWith(fetch(req).catch(offlinePage));
});
