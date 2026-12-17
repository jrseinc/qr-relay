// Network-first, cache fallback: the app keeps working offline after one online visit.
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.location.origin)) return
  e.respondWith(caches.open('qr-relay').then(async (cache) => {
    try {
      const res = await fetch(e.request)
      if (res.ok) cache.put(e.request, res.clone())
      return res
    } catch {
      return (await cache.match(e.request, { ignoreSearch: true })) ?? (await cache.match('./'))
    }
  }))
})
