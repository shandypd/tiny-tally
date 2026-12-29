// Change VERSION with every release, together with APP_VERSION in js/app.js: that is what makes phones fetch the new files.
const VERSION = '6';
const CACHE = `tiny-tally-${VERSION}`;
// './' also answers for index.html. Some hosts redirect index.html, and browsers refuse to open a stored redirect.
const FILES = [
  './', 'styles.css', 'manifest.webmanifest',
  'js/app.js', 'js/logic.js', 'js/db.js', 'js/backup.js',
  'js/trends.js', 'js/trends-view.js', 'js/icons.js', 'js/theme.js',
  'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE)
    .then((cache) => cache.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys
      .filter((k) => k.startsWith('tiny-tally-') && k !== CACHE)
      .map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const home = new URL('./', self.location).href;
  const isIndex = event.request.url.split(/[?#]/)[0] === `${home}index.html`;
  event.respondWith(caches.open(CACHE)
    .then((cache) => cache.match(isIndex ? home : event.request, { ignoreSearch: true }))
    .then((hit) => hit || fetch(event.request)));
});
