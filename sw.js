/* 카메라 번역 PWA 서비스 워커
 * HTML/페이지 이동 요청은 Network-first(항상 최신본 우선, 실패 시 캐시),
 * 같은 출처의 정적 파일은 Cache-first(빠른 로드 + 오프라인).
 * 파일을 고쳐 다시 올릴 때는 아래 CACHE_NAME 의 버전을 올려야 폰에 반영됩니다.
 */
const CACHE_NAME = 'cam-translate-v1';
const ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './src/cam-translate-lib.js',
  './icon-192.png',
  './icon-512.png',
];

/* 설치: GitHub Pages 의 10분 HTTP 캐시를 건너뛰고 최신본을 저장합니다. */
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.all(
          ASSETS.map((url) => {
            const request = new Request(new URL(url, self.registration.scope).href, { cache: 'no-cache' });
            return fetch(request)
              .then((response) => {
                if (!response || !response.ok) return null;
                return cache.put(request, response);
              })
              .catch(() => null);
          })
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((name) => name !== CACHE_NAME).map((name) => caches.delete(name))))
      .then(() => self.clients.claim())
  );
});

/* 페이지(HTML) 요청인지 판별 — 이 요청만 Network-first */
function isPageRequest(request) {
  if (request.mode === 'navigate') return true;
  if (request.destination === 'document') return true;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return false;
  return url.pathname.endsWith('/') || url.pathname.endsWith('/index.html');
}

/* HTML: 온라인일 때 항상 최신본 먼저(HTTP 캐시도 건너뜀), 실패/오프라인일 때만 캐시 */
async function networkFirst(event) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const response = await fetch(event.request, { cache: 'no-cache' });
    if (response && response.ok) {
      cache.put(event.request, response.clone());
      return response;
    }
    const cached = await cache.match(event.request, { ignoreSearch: true });
    return cached || response;
  } catch (error) {
    const cached = await cache.match(event.request, { ignoreSearch: true });
    if (cached) return cached;
    throw error;
  }
}

/* 같은 출처 정적 파일: 캐시 우선 + 뒤에서 조용히 최신본 갱신 */
async function cacheFirst(event) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(event.request, { ignoreSearch: true });
  const refresh = fetch(event.request, { cache: 'no-cache' })
    .then((response) => {
      if (response && response.ok) cache.put(event.request, response.clone());
      return response;
    })
    .catch(() => cached);
  return cached || refresh;
}

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  /* 다른 출처(CDN, 번역/OA API)는 서비스 워커가 가로채지 않고 그대로 네트워크로 보냅니다. */
  if (url.origin !== self.location.origin) return;
  event.respondWith(isPageRequest(event.request) ? networkFirst(event) : cacheFirst(event));
});
