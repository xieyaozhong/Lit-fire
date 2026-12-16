'use strict';

const CACHE_NAME = 'fire-passing-shell-v68';
const DISABLED_LEGACY_SCRIPTS = new Set([
  '/stable-flame-engine.js',
  '/stable-flame-engine-v2.js',
  '/core-special-flame-fix.js',
  '/dual-special-flames.js',
  '/dark-flame-extension.js',
  '/rainbow-extension.js',
  '/pink-meaning-extension.js',
  '/blue-party-flame-extension.js',
  '/blue-party-seven-tap.js',
  '/dark-trigger-hardening.js',
  '/pure-spark-nine-tap.js',
  '/pure-spark-ten-tap.js',
  '/dawn-rising-rhythm.js',
  '/flame-tap-priority-router.js',
  '/flame-effect-lifecycle.js',
  '/flame-rarity-engine.js',
  '/flame-rarity-engine-v2.js',
  '/flame-ui-safety.js'
]);

const APP_SHELL = [
  '/',
  '/index.html',
  '/styles.css',
  '/clean-ui.css?v=1',
  '/performance-core.js?v=1',
  '/flame-meaning-texts-v2.js?v=4',
  '/ignition-touch-guard.js?v=1',
  '/flame-variant-system.js?v=5',
  '/flame-count-priority.js?v=5',
  '/flame-rarity-engine-v3.js?v=4',
  '/pure-spark-signature-effect.js?v=2',
  '/thunder-strike-animation.js?v=2',
  '/thunder-electron-sparks.js?v=3',
  '/rainbow-spectrum-effect.js?v=1',
  '/tide-breathing-wave-effect.js?v=1',
  '/frost-mist-effect.js?v=1',
  '/forest-variant-effects.js?v=1',
  '/dawn-sunrise-animation.js?v=1',
  '/new-flame-effects.js?v=2',
  '/airdrop-transfer.js?v=2',
  '/flame-app-icon.js?v=7',
  '/flame-fusion-display.js?v=2',
  '/app.js?v=4',
  '/transfer-haptic-feedback.js?v=3',
  '/persistent-flame.js?v=2',
  '/flame-variant-display-guard.js?v=1',
  '/pwa-install.js?v=3',
  '/icon.svg',
  '/flame-icon.png?s=180'
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)))
    )
  );
  self.clients.claim();
});

async function networkFirst(request) {
  try {
    const response = await fetch(request);
    if (response.ok) {
      const cache = await caches.open(CACHE_NAME);
      cache.put(request, response.clone());
    }
    return response;
  } catch {
    return (await caches.match(request)) || (await caches.match('/index.html'));
  }
}

async function staleWhileRevalidate(request) {
  const cached = await caches.match(request);
  const networkPromise = fetch(request)
    .then(async (response) => {
      if (response.ok) {
        const cache = await caches.open(CACHE_NAME);
        cache.put(request, response.clone());
      }
      return response;
    })
    .catch(() => null);

  return cached || (await networkPromise) || (await caches.match('/index.html'));
}

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  const requestUrl = new URL(event.request.url);

  if (DISABLED_LEGACY_SCRIPTS.has(requestUrl.pathname)) {
    event.respondWith(
      new Response("'use strict';", {
        status: 200,
        headers: {
          'Content-Type': 'application/javascript; charset=utf-8',
          'Cache-Control': 'no-store'
        }
      })
    );
    return;
  }

  if (requestUrl.pathname.startsWith('/api/')) return;
  // manifest 依「換圖示」的選擇（cookie）即時產生，不能用快取。
  if (requestUrl.pathname === '/manifest.webmanifest') return;
  if (requestUrl.origin !== self.location.origin) return;

  if (event.request.mode === 'navigate') {
    event.respondWith(networkFirst(event.request));
    return;
  }

  event.respondWith(staleWhileRevalidate(event.request));
});
