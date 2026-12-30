// Service worker of the installed app (ADR-015). It does one thing: when a page cannot be
// reached, it shows /offline.html instead of the error of the browser. It stores that page and
// nothing else: no pages, no API answers, no login data.

// Ends with the first 8 digits of the SHA-256 of offline.html, so a changed page is a changed
// worker, and browsers fetch both again. sw.test.ts fails with the right name when they differ.
const CACHE_PREFIX = 'nfm-offline-';
const CACHE = `${CACHE_PREFIX}f4620956`;
const OFFLINE_PAGE = '/offline.html';

async function storeOfflinePage() {
  // Without cookies and without redirects: this can never be a page of a logged-in user.
  const response = await fetch(new Request(OFFLINE_PAGE, { cache: 'reload', credentials: 'omit', redirect: 'error' }));
  if (!response.ok) throw new Error(`${OFFLINE_PAGE} answered ${response.status}`);
  const cache = await caches.open(CACHE);
  await cache.put(OFFLINE_PAGE, response);
  await self.skipWaiting();
}

async function removeOldCaches() {
  const names = await caches.keys();
  await Promise.all(names.filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE)
    .map((name) => caches.delete(name)));
  await self.clients.claim();
}

/** Every answer of the server passes as it is, errors and redirects too. */
async function openPage(request) {
  try {
    return await fetch(request);
  } catch (error) {
    const page = await caches.match(OFFLINE_PAGE);
    if (page) return page;
    throw error;
  }
}

self.addEventListener('install', (event) => event.waitUntil(storeOfflinePage()));
self.addEventListener('activate', (event) => event.waitUntil(removeOldCaches()));
self.addEventListener('fetch', (event) => {
  const { mode, url } = event.request;
  // The login round trip is a navigation to /api/auth/*: it stays with the browser as well.
  if (mode !== 'navigate' || new URL(url).pathname.startsWith('/api/')) return;
  event.respondWith(openPage(event.request));
});
