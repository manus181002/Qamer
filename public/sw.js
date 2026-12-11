/* Qamar shell-only service worker. API, personal data, and media are network-only. */
const CACHE_NAME = 'qamar-shell-v1';
const SHELL_PATHS = new Set(['/', '/index.html', '/manifest.webmanifest', '/icons/qamar-mark.svg']);
const API_PREFIXES = ['/rest/v1', '/auth/v1', '/storage/v1', '/functions/v1'];
const MEDIA_EXTENSIONS = /\.(?:avif|bmp|gif|heic|heif|jpe?g|png|webp|mp4|m4v|mov|webm|avi|mpe?g|mkv|mp3|m4a|aac|wav|oga|ogg|opus|flac)$/i;
const STATIC_EXTENSIONS = /\.(?:css|js|mjs|svg)$/i;

function isApiPath(pathname) {
  return API_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

function isMediaPath(pathname) {
  return /(?:^|\/)(?:media|videos?)(?:\/|$)/i.test(pathname) || MEDIA_EXTENSIONS.test(pathname);
}

function isAllowedShellOrStatic(url) {
  if (url.origin !== self.location.origin || url.search || isApiPath(url.pathname) || isMediaPath(url.pathname)) {
    return false;
  }
  if (url.pathname === '/sw.js') return false;
  return SHELL_PATHS.has(url.pathname) || STATIC_EXTENSIONS.test(url.pathname);
}

function hasSafeStaticContentType(pathname, response) {
  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  if (pathname === '/' || pathname === '/index.html') return contentType.includes('text/html');
  if (pathname === '/manifest.webmanifest') return contentType.includes('json') || contentType.includes('manifest');
  if (pathname.endsWith('.css')) return contentType.includes('text/css');
  if (/\.(?:js|mjs)$/i.test(pathname)) return contentType.includes('javascript') || contentType.includes('ecmascript');
  if (pathname.endsWith('.svg')) return contentType.includes('image/svg+xml');
  return false;
}

function mayStore(url, response) {
  if (!response || response.status !== 200 || response.type !== 'basic') return false;
  if (new URL(response.url).origin !== self.location.origin || !isAllowedShellOrStatic(url)) return false;
  const cacheControl = (response.headers.get('cache-control') || '').toLowerCase();
  if (cacheControl.includes('no-store') || cacheControl.includes('private')) return false;
  if ((response.headers.get('vary') || '').trim() === '*') return false;
  return hasSafeStaticContentType(url.pathname, response);
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    for (const path of ['/', '/manifest.webmanifest', '/icons/qamar-mark.svg']) {
      const url = new URL(path, self.location.origin);
      try {
        const response = await fetch(url.href, { cache: 'reload' });
        if (mayStore(url, response)) await cache.put(url.href, response.clone());
      } catch {
        // Do not fail installation when an optional shell resource is unavailable.
      }
    }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key.startsWith('qamar-shell-') && key !== CACHE_NAME).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  // Explicitly bypass Supabase endpoints, all media/video, cross-origin, and non-static requests.
  if (!isAllowedShellOrStatic(url)) return;

  event.respondWith((async () => {
    try {
      const response = await fetch(request);
      if (mayStore(url, response)) {
        const cache = await caches.open(CACHE_NAME);
        await cache.put(url.href, response.clone());
      }
      return response;
    } catch (error) {
      const cached = await caches.match(url.href, { cacheName: CACHE_NAME });
      if (cached) return cached;
      throw error;
    }
  })());
});
