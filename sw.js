// Generated from sw.template.js by scripts/publish.sh. Edit the template, not this file.
// Source for sw.js, the worker that keeps a copy of the app on the device so it opens with no signal.
// scripts/publish.sh copies this file to sw.js with the two placeholders filled in. A new BUILD on
// every publish is what makes each device fetch the new files the next time it is online.
//
// Other apps published from the same account share this browser origin. This worker therefore keeps
// to its own folder and its own cache: it never answers for another app's files, never looks in
// another app's cache, and never deletes one.

const BUILD = '20261230-210634';
const FILES = ['./', 'css/app.css', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/icon.svg', 'index.html', 'js/alerts.js', 'js/check-setup.js', 'js/copy.js', 'js/costs.js', 'js/dates.js', 'js/fuel.js', 'js/invoice.js', 'js/items.js', 'js/main.js', 'js/model.js', 'js/ops.js', 'js/pages.js', 'js/phone-setup.js', 'js/reader-setup.js', 'js/receipt.js', 'js/store.js', 'js/sync/auto.js', 'js/sync/cars.js', 'js/sync/files.js', 'js/sync/github.js', 'js/sync/hash.js', 'js/sync/merge.js', 'js/sync/sync.js', 'js/theme.js', 'js/todo-feed.js', 'js/ui/alerts.js', 'js/ui/cars.js', 'js/ui/copy.js', 'js/ui/costs.js', 'js/ui/edit.js', 'js/ui/fuel.js', 'js/ui/h.js', 'js/ui/home.js', 'js/ui/invoice.js', 'js/ui/item.js', 'js/ui/log.js', 'js/ui/parts.js', 'js/ui/phones.js', 'js/ui/rule.js', 'js/ui/settings.js', 'js/ui/sheets.js', 'js/ui/sync.js', 'js/ui/versions.js', 'js/version.js', 'manifest.webmanifest'];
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
