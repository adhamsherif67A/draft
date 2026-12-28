// Keeps the shell of the app on the device so it opens instantly and still opens
// with no connection. The speech model is deliberately not cached here.
const CACHE = 'draft-shell-v107';
const SHELL = ['./', './index.html', './css/draft.css', './css/shelf.css', './js/app.js', './js/ar.js', './assets/logo.svg', './assets/cover-lectures.svg', './assets/cover-drawings.svg', './manifest.json'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()).catch(() => {}));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  if (/\/version\.json$/.test(url.pathname)) {
    // The build stamp has to come from the network every time, or it would say
    // the old build is current.
    e.respondWith(fetch(req).catch(() => new Response('{}', { headers: { 'Content-Type': 'application/json' } })));
    return;
  }
  if (/\/(onnx|ort)\//.test(url.pathname) || /\.(onnx|wasm|traineddata|gz)$/.test(url.pathname)) {
    // The speech model is too big to precache, so it is kept the first time it
    // is really fetched and served from the device after that. This is what
    // lets the demo keep working after the connection is cut.
    e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(res => {
      if (res && res.status === 200) {
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {});
      }
      return res;
    })));
    return;
  }
  e.respondWith(
    fetch(req).then(res => {
      if (res && res.ok && /\.(html|css|js|svg|png|json)$/.test(url.pathname)) {
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {});
      }
      return res;
    }).catch(() => caches.match(req).then(hit => hit || caches.match('./index.html')))
  );
});
