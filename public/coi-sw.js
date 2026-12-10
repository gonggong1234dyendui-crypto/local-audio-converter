// The build replaces these placeholders. The cache namespace is unique to this project path.
const scope = self.registration.scope;
const prefix = 'audio-converter:' + scope + ':';
const cacheName = prefix + '__APP_HASH__';
const shell = __SHELL_URLS__;

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    try {
      const cache = await caches.open(cacheName);
      await cache.addAll(shell.map(path => new Request(new URL(path, scope), { cache: 'reload' })));
    } catch { /* Private browsing and storage quotas still permit online conversion. */ }
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    try {
      for (const key of await caches.keys()) {
        if (key.startsWith(prefix) && key !== cacheName) await caches.delete(key);
      }
    } catch { /* Storage may be disabled. */ }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const req = event.request, url = new URL(req.url);
  if (req.method !== 'GET' || !req.url.startsWith(scope) || req.headers.has('range') ||
      (req.cache === 'only-if-cached' && req.mode !== 'same-origin')) return;
  const path = url.pathname.slice(new URL(scope).pathname.length);
  const asset = path === '' ? 'index.html' : path;
  if (!shell.includes(asset) && !/^runtime\/(single|multi)\/ffmpeg-core(\.worker)?\.(js|wasm)$/.test(asset)) return;
  event.respondWith((async () => {
    const key = new URL(asset, scope).href;
    let cache, response;
    try {
      cache = await caches.open(cacheName);
      response = await cache.match(key);
    } catch { /* Continue without persistent caching. */ }
    if (!response) {
      response = await fetch(req);
      if (cache && response.ok) {
        const copy = response.clone();
        event.waitUntil(cache.put(key, copy).catch(() => {}));
      }
    }
    if (response.type === 'opaque' || !response.ok) return response;
    const headers = new Headers(response.headers);
    headers.set('Cross-Origin-Opener-Policy', 'same-origin');
    headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
    headers.set('Cross-Origin-Resource-Policy', 'same-origin');
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  })());
});
