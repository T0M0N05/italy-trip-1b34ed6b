// アプリ本体だけをキャッシュする。地図タイルは OSM の利用規約に配慮してブラウザ標準のキャッシュに任せる。
const CACHE = 'italy-map-__VERSION__';
const FILES = __FILES__;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('italy-map-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const { request } = e;
  if (request.method !== 'GET' || !request.url.startsWith(self.registration.scope)) return;
  if (request.mode === 'navigate') {
    // ページは新しい内容を優先し、圏外ならキャッシュを使う
    e.respondWith(fetch(request).catch(() => caches.match('./')));
    return;
  }
  e.respondWith(caches.match(request).then((hit) => hit || fetch(request)));
});
