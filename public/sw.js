/* Sureshan Paint ERP service worker.
 * __BUILD_ID__ is replaced at build time, so every deployment gets a new cache
 * and old caches (with stale index.html / chunk references) are deleted.
 *  - Navigations / index.html: network-first (always the newest deployment)
 *  - Hashed build files (/_app/*): cache-first, only real JS/CSS responses
 *  - Images & icons: stale-while-revalidate
 *  - API: never cached except offline catalogue reads (JSON only)
 */
const BUILD_ID = '__BUILD_ID__';
const CACHE = `sureshan-erp-${BUILD_ID}`;
const SHELL = ['/', '/manifest.webmanifest', '/assets/icon-192.png', '/assets/icon-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(SHELL).catch(() => undefined))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then(async (keys) => {
      // The first service worker (cache 'sureshan-paint-erp-v1') served index.html cache-first forever,
      // so open tabs may be running a removed build. Reload those tabs once onto the live deployment.
      const fromLegacyWorker = keys.includes('sureshan-paint-erp-v1');
      await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
      await self.clients.claim();
      if (fromLegacyWorker) {
        const tabs = await self.clients.matchAll({ type: 'window' });
        await Promise.all(tabs.map((t) => t.navigate(t.url).catch(() => undefined)));
      }
    })
  );
});

const isType = (res, type) => (res.headers.get('content-type') || '').includes(type);

async function putSafe(req, res) {
  try {
    const c = await caches.open(CACHE);
    await c.put(req, res);
  } catch (_) {
    /* quota or opaque response — ignore */
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // 1. App shell: network-first so a new deployment is picked up immediately
  if (req.mode === 'navigate' || url.pathname === '/' || url.pathname === '/index.html') {
    event.respondWith(
      fetch(req, { cache: 'no-store' })
        .then((res) => {
          if (res.ok && isType(res, 'text/html')) putSafe('/', res.clone());
          return res;
        })
        .catch(() => caches.match('/').then((r) => r || Response.error()))
    );
    return;
  }

  // 2. Offline catalogue reads (JSON only), network-first
  if (/^\/api\/(products|branches|customers)/.test(url.pathname)) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok && isType(res, 'application/json')) putSafe(req, res.clone());
          return res;
        })
        .catch(() => caches.match(req).then((r) => r || Response.error()))
    );
    return;
  }
  if (url.pathname.startsWith('/api/') || url.pathname === '/sw.js') return;

  // 3. Hashed build output: immutable, cache-first; never cache HTML/404 as a script
  if (url.pathname.startsWith('/_app/')) {
    event.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (res.ok && (isType(res, 'javascript') || isType(res, 'css'))) putSafe(req, res.clone());
            return res;
          })
      )
    );
    return;
  }

  // 4. Images and other static files: stale-while-revalidate
  event.respondWith(
    caches.match(req).then((hit) => {
      const net = fetch(req)
        .then((res) => {
          if (res.ok && !isType(res, 'text/html')) putSafe(req, res.clone());
          return res;
        })
        .catch(() => hit || Response.error());
      return hit || net;
    })
  );
});
