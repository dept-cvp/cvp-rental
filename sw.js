/* 대여 앱 서비스워커: 빠른 실행(화면 파일 보관)과 푸시 알림 표시 */
importScripts('config.js');
const VERSION = 'rental-v2.14.6';
const SHELL = ['./', 'index.html', 'admin.html', 'app.css', 'app.js', 'config.js', 'manifest.webmanifest', 'manifest-admin.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png', 'icons/admin-192.png', 'icons/admin-apple-touch-icon.png', 'icons/badge-96.png',
  'icons/favicon-48.png', 'icons/admin-favicon-48.png', 'icons/yeonsung-symbol.png', 'vendor/qrcode.min.js'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => Promise.all(SHELL.map(u => c.add(u).catch(() => null)))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
// 같은 주소의 파일만 다룹니다. 화면 파일은 '네트워크 먼저'(업데이트 반영), 아이콘·라이브러리는 '보관본 먼저'.
self.addEventListener('fetch', e => {
  const req = e.request; const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  const isStatic = /\/(icons|vendor)\//.test(url.pathname);
  if (isStatic) {
    e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(res => { const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); return res; })));
    return;
  }
  e.respondWith(fetch(req).then(res => { if (res.ok) { const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); } return res; })
    .catch(() => caches.match(req).then(hit => hit || caches.match(/admin/.test(url.pathname) ? 'admin.html' : 'index.html'))));
});

// 푸시: 서버는 '알림 있음' 신호만 보내므로 내용을 서버에서 가져와 표시합니다.
self.addEventListener('push', e => {
  e.waitUntil((async () => {
    let items = [];
    try {
      const sub = await self.registration.pushManager.getSubscription();
      const api = (self.RENTAL_CONFIG || {}).api;
      if (sub && api) {
        const res = await fetch(api, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ fn: 'api_pushPull', args: [sub.endpoint] }) });
        const j = await res.json(); if (j && j.ok && Array.isArray(j.result)) items = j.result;
      }
    } catch (err) { /* 네트워크 오류여도 아래 기본 알림은 꼭 띄웁니다 */ }
    if (!items.length) items = [{ title: '대여 앱', body: '새 알림이 있습니다.', url: './#my', tag: 'generic' }];
    for (const it of items.slice(-4)) {
      await self.registration.showNotification(it.title || '대여 앱', {
        body: it.body || '', tag: it.tag || undefined, renotify: !!it.tag,
        icon: /admin/.test(it.url || '') ? 'icons/admin-192.png' : 'icons/icon-192.png', badge: 'icons/badge-96.png',
        data: { url: it.url || './' },
      });
    }
  })());
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const target = new URL((e.notification.data && e.notification.data.url) || './', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    for (const c of list) { if (c.url.split('#')[0] === target.split('#')[0] && 'focus' in c) { c.navigate(target).catch(() => {}); return c.focus(); } }
    return self.clients.openWindow(target);
  }));
});
