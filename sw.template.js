// Source for sw.js, the worker that keeps a copy of the app on the device so it opens with no signal.
// scripts/publish.sh copies this file to sw.js with the two placeholders filled in. A new BUILD on
// every publish is what makes each device fetch the new files the next time it is online.
//
// Other apps published from the same account share this browser origin. This worker therefore keeps
// to its own folder and its own cache: it never answers for another app's files, never looks in
// another app's cache, and never deletes one.

const BUILD = '__BUILD__';
const FILES = [__FILES__];
const CACHE = 'car-app-' + BUILD;
const HOME = new URL('./', self.location).pathname;          // the folder this app is served from

self.addEventListener('install', (event) => {
  // Fetched fresh, past the browser's own short-lived copy, so a new version never installs old files.
  const fresh = FILES.map((file) => new Request(file, { cache: 'reload' }));
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(fresh)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('car-app-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()));
});

// The app's own files come from the copy on the device. That copy holds exactly the files of one
// published version, and nothing is added to it afterwards. Everything else goes to the network.
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || !url.pathname.startsWith(HOME)) return;
  event.respondWith(
    caches.open(CACHE)
      .then((cache) => cache.match(event.request, { ignoreSearch: true }))
      .then((hit) => hit || fetch(event.request)));
});
