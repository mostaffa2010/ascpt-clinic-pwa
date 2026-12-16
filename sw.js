// ========================================================
// ASCPT - Service Worker & Offline PWA Cache Engine
// Alexandria Specialized Center for Physical Therapy
// Version: 1.1.39 (Cache: ascpt-prod-v1.1.39)
// Deterministic Update Detection & Fault-Tolerant Cache Architecture
// ========================================================

const CACHE_NAME = 'ascpt-prod-v1.1.39';

// Core App Shell assets required for offline rendering
const APP_SHELL_ASSETS = [
  '/',
  '/index.html',
  '/manifest.json',
  '/css/design-tokens.css',
  '/css/base.css',
  '/css/components/skeletons.css',
  '/css/components/buttons.css',
  '/css/components/chips-badges.css',
  '/css/components/cards.css',
  '/css/components/forms.css',
  '/css/components/modals.css',
  '/css/components/tables.css',
  '/css/components/notifications.css',
  '/css/components/lightbox.css',
  '/css/components/image-editor.css',
  '/css/components/header.css',
  '/css/components/nav.css',
  '/css/media-queries.css',
  '/css/theme/dark.css',
  '/css/views/notifications.css',
  '/css/views/profile.css',
  '/css/views/shell.css',
  '/css/views/reception.css',
  '/css/views/patients.css',
  '/css/views/doctor.css',
  '/css/views/sessions.css',
  '/css/views/admin.css',
  '/css/views/finance.css',
  '/css/views/claims.css',
  '/css/views/appointments.css',
  '/css/print.css',
  '/css/fonts/ibm-plex-sans-arabic.css',
  '/css/fonts/fontawesome.css',
  '/css/fonts/files/fa-solid-900.woff2',
  '/css/fonts/files/fa-regular-400.woff2',
  '/css/fonts/files/fa-brands-400.woff2',
  '/css/fonts/files/ibm-plex-sans-arabic-400-arabic.woff2',
  '/css/fonts/files/ibm-plex-sans-arabic-400-latin.woff2',
  '/css/fonts/files/ibm-plex-sans-arabic-400-latin-ext.woff2',
  '/css/fonts/files/ibm-plex-sans-arabic-400-cyrillic-ext.woff2',
  '/css/fonts/files/ibm-plex-sans-arabic-500-arabic.woff2',
  '/css/fonts/files/ibm-plex-sans-arabic-500-latin.woff2',
  '/css/fonts/files/ibm-plex-sans-arabic-500-latin-ext.woff2',
  '/css/fonts/files/ibm-plex-sans-arabic-500-cyrillic-ext.woff2',
  '/css/fonts/files/ibm-plex-sans-arabic-600-arabic.woff2',
  '/css/fonts/files/ibm-plex-sans-arabic-600-latin.woff2',
  '/css/fonts/files/ibm-plex-sans-arabic-600-latin-ext.woff2',
  '/css/fonts/files/ibm-plex-sans-arabic-600-cyrillic-ext.woff2',
  '/css/fonts/files/ibm-plex-sans-arabic-700-arabic.woff2',
  '/css/fonts/files/ibm-plex-sans-arabic-700-latin.woff2',
  '/css/fonts/files/ibm-plex-sans-arabic-700-latin-ext.woff2',
  '/css/fonts/files/ibm-plex-sans-arabic-700-cyrillic-ext.woff2',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png',
  '/icons/badge-96x96.png',
  '/icons/favicon-32x32.png',
  '/assets/vendor/xlsx/xlsx.full.min.js',
  '/js/app.js',
  '/js/app-calendar.js',
  '/js/app-custom-select.js',
  '/js/app-dialogs.js',
  '/js/app-profile.js',
  '/js/app-shell.js',
  '/js/auth.js',
  '/js/db.js',
  '/js/db-backup.js',
  '/js/db-options.js',
  '/js/db-claims.js',
  '/js/db-audit.js',
  '/js/db-appointments.js',
  '/js/therapeutic-programs.js',
  '/js/db-expenses.js',
  '/js/db-users.js',
  '/js/db-patients.js',
  '/js/db-sessions.js',
  '/js/doctor-dashboard.js',
  '/js/appointments.js',
  '/js/appointments-waiting.js',
  '/js/appointments-doctor.js',
  '/js/appointments-operations.js',
  '/js/appointments-grid.js',
  '/js/patients.js',
  '/js/patient-images.js',
  '/js/patient-documents.js',
  '/js/patient-sheet.js',
  '/js/patient-forms.js',
  '/js/sessions.js',
  '/js/home-visits.js',
  '/js/today-sessions.js',
  '/js/finance.js',
  '/js/finance-analytics.js',
  '/js/finance-monthly.js',
  '/js/finance-daily.js',
  '/js/finance-settlements.js',
  '/js/claims.js',
  '/js/export.js',
  '/js/audit.js',
  '/js/roles.js',
  '/js/pwa.js',
  '/js/utils.js',
  '/js/clinic-config.js',
  '/js/firebase-init.js',
  '/js/notifications.js',
  '/js/theme.js',
  'https://www.gstatic.com/firebasejs/12.18.0/firebase-app.js',
  'https://www.gstatic.com/firebasejs/12.18.0/firebase-auth.js',
  'https://www.gstatic.com/firebasejs/12.18.0/firebase-firestore.js',
];

// Helper: Network fetch with configurable timeout for fast offline fallback
function fetchWithTimeout(request, timeoutMs = 2500) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error('Network timeout'));
    }, timeoutMs);

    fetch(request, { cache: 'no-cache' })
      .then((response) => {
        clearTimeout(timer);
        resolve(response);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

// 1. Install Event: Resiliently pre-cache essential shell assets and immediately prepare for activation
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await Promise.allSettled(
        APP_SHELL_ASSETS.map(async (url) => {
          try {
            const res = await fetch(url, { cache: 'reload' });
            if (res.ok) {
              await cache.put(url, res.clone());
              if (url === '/index.html' || url === '/') {
                await cache.put('/index.html', res.clone());
                await cache.put('/', res.clone());
              }
            }
          } catch (e) {
            console.warn('Pre-cache miss for:', url, e.message);
          }
        })
      );
    }).then(() => self.skipWaiting())
  );
});

// Explicit message channel for client-controlled update activation
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

// 2. Activate Event: Clean up obsolete ASCPT static caches and claim all clients immediately
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.map((key) => {
          if (key !== CACHE_NAME && (key.startsWith('ascpt-clinic-') || key.startsWith('ascpt-prod-') || key.startsWith('ascpt-'))) {
            return caches.delete(key);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

// 3. Fetch Event: Multi-Tiered Strategy (Network-First for Code, Cache-First for Static Media)
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  if (!event.request.url.startsWith('http')) return;

  const url = event.request.url;

  // Let Firebase backend data APIs and serverless endpoints pass directly to Firebase SDK / Network
  // so Firestore's built-in IndexedDB persistentLocalCache and Auth manage data persistence natively
  if (
    url.includes('firestore.googleapis.com') ||
    url.includes('identitytoolkit.googleapis.com') ||
    url.includes('securetoken.googleapis.com') ||
    url.includes('/api/')
  ) {
    return;
  }

  // A. Navigation Requests (PWA launch, URL navigation, refresh, or offline startup)
  // Strategy: Network-First with Cache Fallback
  if (event.request.mode === 'navigate' || url.endsWith('/index.html')) {
    event.respondWith(
      (async () => {
        try {
          const networkResponse = await fetchWithTimeout(event.request, 3500);
          if (networkResponse && networkResponse.status === 200) {
            const copy = networkResponse.clone();
            const cache = await caches.open(CACHE_NAME);
            cache.put('/index.html', copy.clone());
            cache.put('/', copy.clone());
          }
          return networkResponse;
        } catch (networkError) {
          // Device is OFFLINE: serve cached index.html immediately with query-agnostic matching
          const cache = await caches.open(CACHE_NAME);
          let cachedPage = (await cache.match('/index.html')) ||
                           (await cache.match('/', { ignoreSearch: true })) ||
                           (await cache.match(event.request, { ignoreSearch: true }));

          // Fallback: search across all active/previous ASCPT caches
          if (!cachedPage) {
            const allCacheKeys = await caches.keys();
            for (const cKey of allCacheKeys) {
              if (cKey.startsWith('ascpt-clinic-')) {
                const anyCache = await caches.open(cKey);
                cachedPage = (await anyCache.match('/index.html')) ||
                             (await anyCache.match('/', { ignoreSearch: true })) ||
                             (await anyCache.match(event.request, { ignoreSearch: true }));
                if (cachedPage) break;
              }
            }
          }

          if (cachedPage) {
            return cachedPage;
          }

          // Resilient Offline Fallback Card (Never return raw black text screen)
          return new Response(`<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>غير متصل بالإنترنت - ASCPT</title>
  <style>
    body { margin: 0; background: #0f172a; color: #f8fafc; font-family: system-ui, -apple-system, sans-serif; display: flex; align-items: center; justify-content: center; min-height: 100vh; text-align: center; padding: 20px; box-sizing: border-box; }
    .offline-box { background: #1e293b; padding: 32px 24px; border-radius: 18px; max-width: 380px; width: 100%; border: 1.5px solid #334155; box-shadow: 0 10px 30px rgba(0,0,0,0.5); }
    .offline-icon { font-size: 2.8rem; margin-bottom: 14px; }
    h2 { color: #38bdf8; margin: 0 0 10px; font-size: 1.25rem; font-weight: 800; }
    p { color: #94a3b8; font-size: 0.92rem; line-height: 1.6; margin: 0 0 24px; }
    .btn-retry { background: #0284c7; color: #ffffff; border: none; padding: 12px 28px; border-radius: 10px; font-weight: 800; font-size: 0.95rem; cursor: pointer; width: 100%; }
  </style>
</head>
<body>
  <div class="offline-box">
    <div class="offline-icon">📡</div>
    <h2>أنت غير متصل بالإنترنت</h2>
    <p>لا يمكن تحديث التطبيق أثناء انقطاع الاتصال. يرجى التأكد من اتصال الإنترنت ثم إعادة المحاولة.</p>
    <button class="btn-retry" onclick="window.location.href='/'">إعادة المحاولة</button>
  </div>
</body>
</html>`, {
            status: 200,
            headers: { 'Content-Type': 'text/html; charset=utf-8' }
          });
        }
      })()
    );
    return;
  }

  // B. Application Code (JavaScript Modules & CSS Stylesheets)
  // Strategy: Network-First with Fast Cache Fallback
  // Guarantees that online users immediately execute the latest deployed application code
  // without waiting for background revalidation or manual cache busting, while keeping full offline reliability.
  const isAppCode = url.includes('/js/') ||
                    url.includes('/css/') ||
                    url.endsWith('.js') ||
                    url.endsWith('.css');

  if (isAppCode) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        try {
          const networkResponse = await fetchWithTimeout(event.request, 2500);
          if (networkResponse && networkResponse.status === 200) {
            cache.put(event.request, networkResponse.clone());
          }
          return networkResponse;
        } catch (networkErr) {
          const cachedResponse = (await cache.match(event.request)) ||
                                 (await cache.match(event.request, { ignoreSearch: true }));
          if (cachedResponse) {
            return cachedResponse;
          }

          // Emergency fallback across older ASCPT caches if available
          const allKeys = await caches.keys();
          for (const key of allKeys) {
            if (key.startsWith('ascpt-clinic-')) {
              const oldCache = await caches.open(key);
              const oldResp = (await oldCache.match(event.request)) ||
                              (await oldCache.match(event.request, { ignoreSearch: true }));
              if (oldResp) return oldResp;
            }
          }
          return new Response('', { status: 408 });
        }
      })()
    );
    return;
  }

  // C. Static Media, Fonts, App Icons & Vendor Libraries
  // Strategy: Cache-First with Background Network Revalidation (stale-while-revalidate)
  // Minimizes mobile cellular bandwidth and delivers instant loading for immutable or heavyweight assets.
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const cachedResponse = (await cache.match(event.request)) ||
                             (await cache.match(event.request, { ignoreSearch: true }));

      if (cachedResponse) {
        // Revalidate in background if online to keep asset cache fresh
        fetch(event.request)
          .then((networkResponse) => {
            if (networkResponse && networkResponse.status === 200) {
              cache.put(event.request, networkResponse.clone());
            }
          })
          .catch(() => {});
        return cachedResponse;
      }

      try {
        const networkResponse = await fetch(event.request);
        if (networkResponse && networkResponse.status === 200) {
          cache.put(event.request, networkResponse.clone());
        }
        return networkResponse;
      } catch (err) {
        return new Response('', { status: 408 });
      }
    })()
  );
});

// ========================================================
// Push Notifications & Background Click Handlers (v2.10.0)
// ========================================================
self.addEventListener('push', (event) => {
  if (!event.data) return;

  let payload = {};
  try {
    payload = event.data.json();
  } catch (e) {
    payload = {
      notification: {
        title: 'مركز الإسكندرية التخصصي (ASCPT)',
        body: event.data.text()
      }
    };
  }

  const notificationData = payload.notification || {};
  const customData = payload.data || {};

  const title = notificationData.title || customData.title || 'مركز الإسكندرية التخصصي (ASCPT)';
  const options = {
    body: notificationData.body || customData.body || '',
    icon: notificationData.icon || '/icons/icon-192.png',
    badge: notificationData.badge || '/icons/badge-96x96.png',
    dir: 'rtl',
    lang: 'ar',
    vibrate: [500, 200, 500, 200, 500],
    tag: customData.type || 'ascpt-notification',
    renotify: true,
    requireInteraction: true,
    data: {
      url: customData.url || '/',
      screen: customData.screen || '',
      patientId: customData.patientId || '',
      date: customData.date || ''
    }
  };

  event.waitUntil(
    self.registration.showNotification(title, options)
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const targetUrl = data.url || '/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          client.focus();
          if (data.screen) {
            client.postMessage({
              type: 'NAVIGATE_TO_VIEW',
              screen: data.screen,
              patientId: data.patientId,
              date: data.date
            });
          }
          return;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});
