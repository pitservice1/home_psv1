// ============================================
// Service Worker - Pit Service 1 - V4 CEPAT
// Strategi:
// - HTML & version.json: NETWORK-FIRST, NO CACHE
// - Asset statis: STALE-WHILE-REVALIDATE (tampil dulu, update belakangan)
// - Gambar Drive: CACHE-FIRST tapi dibatasi
// ============================================

const SW_VERSION = 'psv1-sw-2025-01-15-v4'; // WAJIB GANTI TIAP UPDATE
const STATIC_CACHE = 'psv1-static-' + SW_VERSION;
const SHELL_CACHE = 'psv1-shell-' + SW_VERSION;
const IMAGE_CACHE = 'psv1-image-' + SW_VERSION;

const APP_SHELL = ['./', './index.html'];
// JANGAN masukkan version.json di sini, biar selalu fresh

// Precahce HANYA yang kecil & penting. Gambar HD JANGAN di sini.
const STATIC_ASSETS = [
  'https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css',
  'https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/js/bootstrap.bundle.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.0/css/all.min.css',
  // Background HP yang ringan, bukan w1920
  'https://drive.google.com/thumbnail?id=1xlIRH7qSczDUGQDhPViTY4qjfp1-BnNt&sz=w800',
  'https://drive.google.com/thumbnail?id=17SVBleeTt3UrPszlwCw-_fLrBYiYgD57&sz=w300',
  'https://lh3.googleusercontent.com/d/1g2NwhwXkr6c5fQKNlYgZ2dH849uqQGSX=w300'
];

// Batasi jumlah cache gambar biar HP kada penuh
async function trimCache(cacheName, maxItems) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  let i = 0;
  while (keys.length - i > maxItems) {
    await cache.delete(keys[i]);
    i++;
  }
}

// ===== INSTALL: Langsung aktif, jangan blokir lama =====
self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    (async () => {
      // Aktifkan Navigation Preload - ini kunci cepatnya di Android
      if ('navigationPreload' in self.registration) {
        try { await self.registration.navigationPreload.enable(); } catch(e) {}
      }
      const cache = await caches.open(STATIC_CACHE);
      // Pakai add satu-satu, kalau 1 gagal, yang lain tetap jalan
      // Jangan pakai addAll, kalau 1 gagal semua gagal
      for (const url of STATIC_ASSETS) {
        try { await cache.add(url); } catch(e) { console.warn('Gagal precache:', url); }
      }
      const shell = await caches.open(SHELL_CACHE);
      for (const url of APP_SHELL) {
        try { await shell.add(url); } catch(e) { console.warn('Gagal shell:', url); }
      }
    })()
  );
});

// ===== ACTIVATE: Hapus cache lama =====
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(
        keys
          .filter(k => k.startsWith('psv1-') && k !== STATIC_CACHE && k !== SHELL_CACHE && k !== IMAGE_CACHE)
          .map(k => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  );
});

// ===== FETCH: Routing pintar =====
self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET') return;
  if (!url.protocol.startsWith('http')) return;

  // Jangan cache audio / radio streaming, biar tetap live
  // Jangan cache audio / radio streaming, maupun endpoint GAS API
  if (
    url.hostname.includes('stream') ||
    url.hostname.includes('radio') ||
    url.hostname === 'script.google.com' ||
    url.hostname === 'script.googleusercontent.com' ||
    url.pathname.includes('.mp3') ||
    req.headers.get('range')
  ) {
    return; // Biarkan browser langsung ke jaringan
  }

  // === RULE 0: version.json -> SELALU JARINGAN, JANGAN CACHE ===
  if (url.pathname.endsWith('version.json')) {
    event.respondWith(fetch(req, { cache: 'no-store' }).catch(() => new Response('{}', { status: 503 })));
    return;
  }

  // === RULE 1: HTML / Navigasi -> NETWORK-FIRST + Navigation Preload ===
  const isHTML = req.mode === 'navigate' ||
                 req.destination === 'document' ||
                 url.pathname.endsWith('.html') ||
                 url.pathname.endsWith('/');

  if (isHTML && url.origin === self.location.origin) {
    event.respondWith(
      (async () => {
        // Pakai preload kalau ada & status OK (hindari cache halaman error)
        const preload = await event.preloadResponse;
        if (preload && preload.ok && preload.type === 'basic') {
          const cache = await caches.open(SHELL_CACHE);
          cache.put(req, preload.clone());
          return preload;
        }
        try {
          const res = await fetch(req, { cache: 'no-store' });
          if (res && res.ok && res.type === 'basic') {
            const cache = await caches.open(SHELL_CACHE);
            cache.put(req, res.clone());
          }
          return res;
        } catch {
          const cache = await caches.open(SHELL_CACHE);
          const cached = await cache.match(req) || await cache.match('./index.html') || await cache.match('./');
          return cached || new Response('Offline', { status: 503 });
        }
      })()
    );
    return;
  }

  // === RULE 2: Gambar Drive / LH3 -> CACHE-FIRST + batasi ===
  const isImage = url.hostname.includes('drive.google.com') ||
                  url.hostname.includes('lh3.googleusercontent.com') ||
                  url.hostname.includes('cdn.phototourl.com') ||
                  /\.(png|jpg|jpeg|webp|svg|ico)$/i.test(url.pathname);

  if (isImage) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(IMAGE_CACHE);
        const cached = await cache.match(req);
        if (cached) {
          // Update di belakang layar, tampilkan yang lama dulu biar cepat
          fetch(req).then(res => { if (res && res.ok) { cache.put(req, res.clone()); trimCache(IMAGE_CACHE, 60); } }).catch(()=>{});
          return cached;
        }
        try {
          const res = await fetch(req);
          if (res && res.ok) { cache.put(req, res.clone()); trimCache(IMAGE_CACHE, 60); }
          return res;
        } catch { return cached || new Response('Offline', { status: 503 }); }
      })()
    );
    return;
  }

  // === RULE 3: CSS / JS / Font CDN -> STALE-WHILE-REVALIDATE ===
  const isStatic = url.hostname.includes('cdn.jsdelivr.net') ||
                   url.hostname.includes('cdnjs.cloudflare.com') ||
                   url.hostname.includes('fonts.googleapis.com') ||
                   url.hostname.includes('fonts.gstatic.com') ||
                   /\.(css|js|woff2?|ttf)$/i.test(url.pathname);

  if (isStatic) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(STATIC_CACHE);
        const cached = await cache.match(req);
        const network = fetch(req).then(res => { if (res && res.ok) cache.put(req, res.clone()); return res; }).catch(()=>null);
        // Kalau ada cache, tampilkan langsung, jangan tunggu jaringan
        return cached || await network || new Response('Offline', { status: 503 });
      })()
    );
    return;
  }

  // === RULE 4: Lainnya -> NETWORK-ONLY ===
  event.respondWith(fetch(req).catch(() => new Response('Offline', { status: 503 })));
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});
