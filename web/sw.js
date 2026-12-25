/**
 * The service worker: keeps a copy of the whole site, so the editor opens without a network.
 *
 * The build puts in the files and a version made from their contents (see vite.config.ts). A new
 * version is stored next to the one in use and takes over when no page is open any more, so an
 * open page never loses the files it may still load.
 */
const VERSION = '__VERSION__';
const FILES = ['__FILES__'];

// Other sites on the same host, such as github.io, share the storage: touch only our own caches.
const PREFIX = 'idef-editor-';
const CACHE = PREFIX + VERSION;
/** How long to wait for the network before opening the stored page, in ms. */
const PATIENCE = 3000;

self.addEventListener('install', (event) => {
  // The names in assets/ have a hash of the contents; anything else could be an old copy.
  const requests = FILES.map((file) => new Request(file, { cache: file.startsWith('assets/') ? 'default' : 'reload' }));
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(requests)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(names.filter((name) => name.startsWith(PREFIX) && name !== CACHE).map((name) => caches.delete(name)));
      // The page of the first visit was loaded without us.
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const { scope } = self.registration;
  if (request.method !== 'GET' || !request.url.startsWith(scope)) return;
  const path = new URL(request.url).pathname;
  const home = new URL(scope).pathname;
  if (request.mode !== 'navigate') event.respondWith(stored(request));
  else if (path === home || path === `${home}index.html`) event.respondWith(page(request));
});

/** The stored file, or the network's if it is not one of ours. */
async function stored(request) {
  const cache = await caches.open(CACHE);
  return (await cache.match(request)) ?? fetch(request);
}

/** The newest page, or the stored one if the network does not deliver it soon. */
async function page(request) {
  const cache = await caches.open(CACHE);
  const copy = await cache.match('./');
  if (!copy) return fetch(request);
  const late = new Promise((resolve) => setTimeout(resolve, PATIENCE, copy));
  // GitHub Pages lets browsers keep a page for ten minutes; ask whether there is a newer one.
  const fresh = fetch(request, { cache: 'no-cache' }).then((response) => (response.status >= 500 ? copy : response), () => copy);
  return Promise.race([fresh, late]);
}
