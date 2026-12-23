/* smartSchool service worker: installable PWA, push notifications, offline fallback (PRD 10.5). */
const CACHE = 'ss-shell-v3';
// Development chunk names do not change between edits, so assets are never cached on localhost.
const DEV = ['localhost', '127.0.0.1'].includes(self.location.hostname);
const PAGES = 'ss-pages-v1';
const OFFLINE_URL = '/offline.html';

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll([OFFLINE_URL, '/icon.svg'])).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== PAGES).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

// Pages: network first, keeping a copy of the attendance screens for offline marking (FR-ATT-02);
// hashed build assets: cache first. API calls are never cached here (the app keeps its own copy).
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (!DEV && url.origin === self.location.origin && url.pathname.startsWith('/_next/static/')) {
    event.respondWith(caches.open(PAGES).then((c) => c.match(req).then((hit) => hit || fetch(req).then((res) => { if (res.ok) c.put(req, res.clone()); return res; }))));
    return;
  }
  if (req.mode !== 'navigate') return;
  const keep = url.pathname.startsWith('/attendance') || url.pathname.startsWith('/bus') || url.pathname === '/home';
  event.respondWith(
    fetch(req)
      .then((res) => { if (keep && res.ok) caches.open(PAGES).then((c) => c.put(req, res.clone())); return res; })
      .catch(() => caches.match(req).then((hit) => hit || caches.match(OFFLINE_URL))),
  );
});

self.addEventListener('push', (event) => {
  let data = { title: 'smartSchool', body: '', url: '/home', tag: undefined };
  try {
    data = { ...data, ...event.data.json() };
  } catch (_) {
    /* plain text push */
  }
  event.waitUntil(self.registration.showNotification(data.title, { body: data.body, icon: '/icon.svg', badge: '/icon.svg', tag: data.tag, data: { url: data.url } }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '/home';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((wins) => {
      for (const w of wins) if ('focus' in w) return w.navigate(url).then((c) => c && c.focus());
      return self.clients.openWindow(url);
    }),
  );
});
