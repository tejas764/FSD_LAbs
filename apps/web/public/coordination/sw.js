const CACHE = 'resqnet-173-v2';
const PREVIOUS = ['resqnet-173-v1', 'resqnet-v1.0.0'];
const scope = self.registration.scope;
const shell = new URL('index.html', scope).href;
const files = [
  'index.html', 'manifest.webmanifest', 'css/styles.css', 'css/leaflet.css', 'css/field.css',
  'js/leaflet.js', 'js/seed-data.js', 'js/field.js', 'js/db.js', 'js/sync.js', 'js/map.js',
  'js/reports.js', 'js/teams.js', 'js/resources.js', 'js/shelters.js', 'js/dashboard.js',
  'js/analysis.js', 'js/worker.js', 'js/chart.js', 'js/intelligence.js', 'js/app.js',
  'images/icons/icon.svg', 'images/leaflet/layers.png', 'images/leaflet/layers-2x.png',
  'images/leaflet/marker-icon.png', 'images/leaflet/marker-icon-2x.png', 'images/leaflet/marker-shadow.png',
].map(path => new URL(path, scope).href);
const assets = new Set(files);

self.addEventListener('install', event => event.waitUntil((async () => {
  const cache = await caches.open(CACHE);
  // An incomplete install must leave the previous worker and its cache usable.
  await cache.addAll(files.map(url => new Request(url, { cache: 'reload' })));
  await self.skipWaiting();
})()));
self.addEventListener('activate', event => event.waitUntil((async () => {
  await Promise.all(PREVIOUS.map(name => caches.delete(name)));
  await self.clients.claim();
})()));
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  url.search = ''; url.hash = '';
  if (url.origin !== self.location.origin) return;
  const isShell = request.mode === 'navigate' && [scope, shell].includes(url.href);
  if (!isShell && !assets.has(url.href)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    return await cache.match(isShell ? shell : url.href) || await fetch(request);
  })());
});
