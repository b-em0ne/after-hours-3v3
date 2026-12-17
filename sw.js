// ---------------------------------------------------------------------------
// sw.js — service worker for After Hours 3v3 (Add to Home Screen + offline).
//
// Update safety:
//   • The cache name embeds APP_VERSION + BUILD_ID. Bump both (together with
//     version.json, package.json and CONFIG.net) on every release; activate
//     deletes every older "after-hours-3v3-*" cache.
//   • Every same-origin GET is NETWORK-FIRST with fetch cache mode "no-cache"
//     (revalidates with the server, ignoring stale HTTP-cache entries). The
//     cache is only used as an offline fallback, so an online visitor is
//     never served yesterday's JS/CSS/HTML.
//   • Install precaches the whole shell with cache:"reload" (bypassing the
//     browser HTTP cache) and calls skipWaiting(); activate calls
//     clients.claim(). The page listens for controllerchange/version.json
//     and reloads itself (src/update.js).
//   • Everything is relative to the worker scope, so the game works under a
//     project subpath such as https://<user>.github.io/<repository-name>/.
// ---------------------------------------------------------------------------

const APP_VERSION = '3.2.0';
const BUILD_ID = '2026-12-18.2';
const CACHE_PREFIX = 'after-hours-3v3-';
const CACHE_NAME = `${CACHE_PREFIX}${APP_VERSION}-${BUILD_ID}`;

// Every local file the app needs, relative to the worker scope.
const PRECACHE = [
  './',
  './index.html',
  './styles.css',
  './manifest.webmanifest',
  './version.json',
  './vendor/peerjs-1.5.5.min.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-192.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
  './icons/favicon-32.png',
  './src/main.js',
  './src/config.js',
  './src/math.js',
  './src/ball.js',
  './src/effects.js',
  './src/player.js',
  './src/physics.js',
  './src/ai.js',
  './src/engine.js',
  './src/sprites.js',
  './src/render.js',
  './src/input.js',
  './src/touch.js',
  './src/net.js',
  './src/update.js',
  './src/ui.js',
  './src/game.js',
];

function scopeUrl(path) {
  return new URL(path, self.registration.scope).href;
}

function scopePath() {
  return new URL(self.registration.scope).pathname;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      await Promise.all(
        PRECACHE.map(async (path) => {
          const url = scopeUrl(path);
          try {
            // "reload" bypasses the HTTP cache so a new worker never precaches stale files.
            const res = await fetch(new Request(url, { cache: 'reload' }));
            if (res && res.ok) await cache.put(url, res);
          } catch {
            /* offline during install: keep whatever the browser already has */
          }
        }),
      );
      // Take over as soon as possible; the page decides when to reload.
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
          .map((key) => caches.delete(key)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || typeof data !== 'object') return;
  if (data.type === 'SKIP_WAITING') self.skipWaiting();
  if (data.type === 'GET_META' && event.ports && event.ports[0]) {
    event.ports[0].postMessage({ version: APP_VERSION, build: BUILD_ID, cache: CACHE_NAME });
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }
  // Only same-origin requests inside this app's scope. PeerJS signalling /
  // STUN / TURN and WebRTC traffic are never touched by the worker.
  if (url.origin !== self.location.origin) return;
  const base = scopePath();
  if (!url.pathname.startsWith(base)) return;
  if (url.pathname === `${base}sw.js` || url.pathname === new URL('./sw.js', self.location.href).pathname) return;

  event.respondWith(networkFirst(req));
});

async function networkFirst(req) {
  const cache = await caches.open(CACHE_NAME);
  const isNav = req.mode === 'navigate';
  try {
    // Always revalidate with the server while online (ETag → 304 when unchanged).
    const fresh = await fetch(req, { cache: 'no-cache' });
    if (fresh && fresh.ok && fresh.type === 'basic') {
      cache.put(req, fresh.clone()).catch(() => {});
    }
    return fresh;
  } catch {
    // Offline: fall back to the cache.
    const cached = await cache.match(req, { ignoreSearch: true });
    if (cached) return cached;
    if (isNav) {
      const shell =
        (await cache.match(scopeUrl('./'))) ||
        (await cache.match(scopeUrl('./index.html'))) ||
        (await cache.match(scopeUrl('./index.html'), { ignoreSearch: true }));
      if (shell) return shell;
    }
    return new Response('Offline — reconnect to load After Hours 3v3.', {
      status: 503,
      statusText: 'Offline',
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
}
