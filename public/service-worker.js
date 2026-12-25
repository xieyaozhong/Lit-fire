'use strict';

const CACHE_NAME = 'fire-passing-shell-v93';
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
  '/fire-serif.woff2',
  '/ring-iron.webp',
  '/ring-light.webp',
  '/grain.png',
  '/performance-core.js?v=1',
  '/flame-meaning-texts-v2.js?v=4',
  '/ignition-touch-guard.js?v=1',
  '/flame-variant-system.js?v=6',
  '/flame-count-priority.js?v=5',
  '/flame-rarity-engine-v3.js?v=6',
  '/airdrop-transfer.js?v=2',
  '/flame-app-icon.js?v=7',
  '/flame-fusion-display.js?v=2',
  '/fire-overlap.js',
  '/app.js?v=5',
  '/transfer-haptic-feedback.js?v=3',
  '/flame-sound.js',
  '/fire-atmosphere.js',
  '/fire-sim.js',
  '/fluid-fire.js',
  '/themed-fire.js?v=2',
  '/persistent-flame.js?v=4',
  '/fire-ring.js',
  '/fire-codex.js',
  '/fire-rite.js',
  '/flame-variant-display-guard.js?v=1',
  '/pwa-install.js?v=3',
  '/codex-fires.webp',
  '/icon.svg',
  '/flame-icon.png?s=180&v=9'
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

// 頁面以網路上的為準；但伺服器閒置後要 30～60 秒才醒，等 3 秒還沒回應就先用存著的畫面打開，
// 不讓人對著空白等。App 開起來後會自己連線，也會自己檢查有沒有新版本。
const PAGE_WAIT_MS = 3000;
async function networkFirst(request) {
  const saved = async () => (await caches.match(request)) || (await caches.match('/index.html'));
  const network = fetch(request).then(async (response) => {
    if (response.ok) {
      const cache = await caches.open(CACHE_NAME);
      cache.put(request, response.clone());
    }
    return response;
  });
  const patience = new Promise((resolve) => { setTimeout(resolve, PAGE_WAIT_MS); }).then(saved);
  try {
    return (await Promise.race([network, patience])) || (await network);
  } catch {
    return (await saved()) || Response.error();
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

  if (cached) return cached;
  const response = await networkPromise;
  if (response) return response;
  // 程式、樣式、圖片拿不到時要真的失敗：以前會退回首頁的 HTML，Safari 把它當程式執行就全部壞掉，
  // 畫面看起來正常但每個按鈕都沒反應。只有頁面本身（navigate）才退回快取的首頁。
  return Response.error();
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
