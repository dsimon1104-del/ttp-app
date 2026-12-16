const CACHE = 'ttp-pwa-v2';
const ROOT = new URL('./', self.location.href);
const INDEX = new URL('index.html', ROOT).href;
const STATIC = [
  new URL('manifest.webmanifest', ROOT).href,
  new URL('icon-192.png', ROOT).href,
  new URL('icon-512.png', ROOT).href
];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll([INDEX, ...STATIC].map(url =>
      new Request(url, {cache: 'reload'})
    ));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter(key => key.startsWith('ttp-pwa-') && key !== CACHE)
      .map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== ROOT.origin) return;

  const navigation = request.mode === 'navigate' &&
    (url.pathname === ROOT.pathname ||
     url.pathname === new URL(INDEX).pathname);

  const staticKey = STATIC.find(key =>
    new URL(key).pathname === url.pathname);

  if (!navigation && !staticKey) return;

  const key = navigation ? INDEX : staticKey;

  event.respondWith((async () => {
    let response;
    try {
      response = await fetch(request, {cache: 'no-store'});
    } catch (error) {
      const cache = await caches.open(CACHE);
      const saved = await cache.match(key);
      if (saved) return saved;
      throw error;
    }

    if (response.ok && response.type !== 'opaque' &&
        !response.redirected) {
      try {
        const cache = await caches.open(CACHE);
        await cache.put(key, response.clone());
      } catch (error) {
        console.warn('TTP: predmemorija nije ažurirana.', error);
      }
    }

    return response;
  })());
});
