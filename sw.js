/* Mitra HRIS Service Worker v98.
 * Instant WhatsApp-style approver notifications, orange/white branding,
 * and reliable offline shell/asset caching.
 */
'use strict';

const RH_SW_RELEASE = 'v98-mitra-hris';
const RH_EXPECTED_HTML_RELEASE = 'v15.0.0-mitra-hris';
const RH_SHELL_CACHE = 'mitra-app-shell-v98';
const RH_ASSET_CACHE = 'mitra-app-assets-v5';
const RH_CDN_CACHE = 'mitra-cdn-libs-v1';
const RH_NOTIF_DB_NAME = 'mitra_pwa_notif_v1';
const RH_NOTIF_STORE = 'state';
const RH_ASSET_URLS = [
  './manifest.webmanifest',
  './assets/mitra-logo.png',
  './assets/pwa-192x192.png',
  './assets/pwa-512x512.png',
  './assets/pwa-maskable-512x512.png',
  './assets/apple-touch-icon.png'
];
const RH_SCOPE_URL = new URL(self.registration.scope);
const RH_CANONICAL_APP_URL = new URL('./', RH_SCOPE_URL);

function openNotifDb() {
  return new Promise((resolve, reject) => {
    try {
      const req = indexedDB.open(RH_NOTIF_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(RH_NOTIF_STORE)) {
          db.createObjectStore(RH_NOTIF_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    } catch (e) {
      reject(e);
    }
  });
}

async function readNotifState() {
  try {
    const db = await openNotifDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(RH_NOTIF_STORE, 'readonly');
      const store = tx.objectStore(RH_NOTIF_STORE);
      const req = store.get('approverState');
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
  } catch (_) {
    return null;
  }
}

async function writeNotifState(nextState) {
  try {
    const db = await openNotifDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(RH_NOTIF_STORE, 'readwrite');
      const store = tx.objectStore(RH_NOTIF_STORE);
      const req = store.put(nextState, 'approverState');
      req.onsuccess = () => resolve(true);
      req.onerror = () => resolve(false);
    });
  } catch (_) {
    return false;
  }
}

async function applySwAppBadge(count) {
  const n = Math.max(0, Math.floor(Number(count || 0)));
  try {
    if (self.registration && typeof self.registration.setAppBadge === 'function') {
      if (n > 0) await self.registration.setAppBadge(n);
      else if (typeof self.registration.clearAppBadge === 'function') await self.registration.clearAppBadge();
    } else if (self.navigator && typeof self.navigator.setAppBadge === 'function') {
      if (n > 0) await self.navigator.setAppBadge(n);
      else if (typeof self.navigator.clearAppBadge === 'function') await self.navigator.clearAppBadge();
    }
  } catch (_) {}
}

async function showIncomingApproverNotification(payload) {
  const state = (await readNotifState()) || {};
  const data = payload || {};
  const opts = (data.options && typeof data.options === 'object') ? data.options : {};
  const forceTest = !!(data.forceTest || data.fromClient || opts.tag);
  const pendingTotal = Math.max(0, Number(data.pendingTotal != null ? data.pendingTotal : (state.pendingTotal || 0)));
  if (pendingTotal > 0 || data.pendingTotal != null) await applySwAppBadge(data.badgeCount != null ? data.badgeCount : pendingTotal);

  if (!forceTest) {
    if (!state.enabled && !data.enabled) return false;
    if (!state.isApprover && !data.isApprover) return false;
    if (pendingTotal <= 0) return false;
  }
  if (typeof Notification !== 'undefined' && Notification.permission !== 'granted') return false;

  const signature = String(data.signature || state.signature || ('total:' + pendingTotal));
  if (!forceTest && !data.fromClient && state.lastNotifiedSig && state.lastNotifiedSig === signature) {
    return false;
  }

  const title = data.title || state.waTitle || (pendingTotal > 0
    ? `Mitra HRIS · ${pendingTotal} Pesan Approval Masuk`
    : 'Mitra HRIS · Notifikasi Approval Aktif');
  const body = opts.body || data.body || state.waBody || data.summaryText || (pendingTotal > 0
    ? (state.summaryText || `${pendingTotal} pengajuan menunggu persetujuan Anda. Ketuk untuk membuka antrean approval.`)
    : 'Uji notifikasi masuk Approver berhasil. Pengajuan baru akan langsung berbunyi dan muncul seperti pesan masuk.');
  const iconUrl = new URL('./assets/pwa-192x192.png', RH_SCOPE_URL).href;

  await self.registration.showNotification(title, {
    body,
    icon: opts.icon ? new URL(opts.icon, RH_SCOPE_URL).href : iconUrl,
    badge: opts.badge ? new URL(opts.badge, RH_SCOPE_URL).href : iconUrl,
    tag: opts.tag || (forceTest ? 'mitra-wa-approval-msg' : ('mitra-wa-approval-' + signature.slice(0, 48))),
    renotify: opts.renotify !== false,
    requireInteraction: opts.requireInteraction !== undefined ? !!opts.requireInteraction : pendingTotal > 0,
    vibrate: Array.isArray(opts.vibrate) ? opts.vibrate : [180, 90, 180, 90, 260],
    data: Object.assign({ url: new URL('./?open=approvals', RH_SCOPE_URL).href }, opts.data || {})
  });

  if (!forceTest) {
    await writeNotifState(Object.assign({}, state, {
      lastNotifiedSig: signature,
      lastNotifiedAt: Date.now()
    }));
  }
  return true;
}

function isAppNavigation(urlValue) {
  try {
    const u = new URL(urlValue);
    if (u.origin !== RH_SCOPE_URL.origin || !u.pathname.startsWith(RH_SCOPE_URL.pathname)) return false;
    const leaf = u.pathname.slice(RH_SCOPE_URL.pathname.length).replace(/^\//, '');
    return leaf === '' || leaf.toLowerCase() === 'index.html';
  } catch (_) { return false; }
}

function isScopedAsset(urlValue) {
  try {
    const u = new URL(urlValue);
    if (u.origin !== RH_SCOPE_URL.origin) return false;
    const rel = u.pathname.slice(RH_SCOPE_URL.pathname.length).replace(/^\//, '');
    return /^manifest\.webmanifest$/i.test(rel) ||
      /^assets\/(?:mitra-logo|pwa-(?:192x192|512x512|maskable-512x512)|apple-touch-icon)\.png$/i.test(rel);
  } catch (_) { return false; }
}

function isImmutableCdnAsset(urlValue) {
  try {
    const u = new URL(urlValue);
    if (u.protocol !== 'https:') return false;
    if (u.hostname === 'cdn.jsdelivr.net' && (u.pathname.includes('@vladmandic/face-api@1.7.12/') || u.pathname.includes('leaflet@1.9.4/') || u.pathname.includes('@supabase/supabase-js@2'))) return true;
    if (u.hostname === 'unpkg.com' && (u.pathname.includes('leaflet@1.9.4/') || u.pathname.includes('@supabase/supabase-js@2'))) return true;
    return false;
  } catch (_) { return false; }
}

async function cdnCacheFirst(request) {
  const cache = await caches.open(RH_CDN_CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  try {
    const res = await fetch(request);
    if (res && (res.ok || res.type === 'opaque')) {
      try { await cache.put(request, res.clone()); } catch (_) {}
    }
    return res;
  } catch (_) {
    return new Response('', { status: 504 });
  }
}

function noCacheRequest(url) {
  return new Request(url, {
    method: 'GET',
    cache: 'no-store',
    credentials: 'same-origin',
    redirect: 'follow'
  });
}

async function fetchFreshShell() {
  try {
    const response = await fetch(noCacheRequest(RH_CANONICAL_APP_URL.href));
    if (!response || !response.ok || response.type === 'opaque') return null;
    const ct = String(response.headers.get('content-type') || '').toLowerCase();
    if (ct && !ct.includes('text/html')) return null;
    const body = await response.clone().text();
    const marker = '<meta name="mitra-release" content="' + RH_EXPECTED_HTML_RELEASE + '">';
    if (!body.includes(marker)) return null;
    return response;
  } catch (_) { return null; }
}

async function cacheFreshShell() {
  const response = await fetchFreshShell();
  if (!response) return false;
  try {
    const cache = await caches.open(RH_SHELL_CACHE);
    await cache.put(RH_CANONICAL_APP_URL.href, response.clone());
    await cache.put(new URL('index.html', RH_SCOPE_URL).href, response.clone());
    return true;
  } catch (e) {
    console.warn('[Mitra SW] Could not cache current app shell:', e && e.message || e);
    return false;
  }
}

async function cacheAssets() {
  const cache = await caches.open(RH_ASSET_CACHE);
  await Promise.all(RH_ASSET_URLS.map(async (u) => {
    try {
      const res = await fetch(new URL(u, RH_SCOPE_URL).href, { cache: 'no-store', credentials: 'same-origin' });
      if (res && res.ok) await cache.put(new URL(u, RH_SCOPE_URL).href, res);
    } catch (_) {}
  }));
}

async function assetResponse(request) {
  const cache = await caches.open(RH_ASSET_CACHE);
  const hit = await cache.match(request, { ignoreSearch: true });
  const network = fetch(request).then(async (res) => {
    if (res && res.ok) await cache.put(request, res.clone());
    return res;
  }).catch(() => null);
  return hit || (await network) || new Response('', { status: 504 });
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    try { await cacheFreshShell(); } catch (e) { console.warn('[Mitra SW] Shell preparation failed:', e && e.message || e); }
    try { await cacheAssets(); } catch (e) { console.warn('[Mitra SW] Asset preparation failed:', e && e.message || e); }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const hasCurrentShell = await cacheFreshShell().catch(() => false);
    await self.clients.claim();
    if (!hasCurrentShell) {
      console.warn('[Mitra SW] The network HTML release marker does not match. Previous caches are retained.');
      return;
    }
    const names = await caches.keys();
    const oldShellCaches = names.filter(name => (name.startsWith('mitra-app-shell-') || name.startsWith('rehholz-app-shell-')) && name !== RH_SHELL_CACHE);
    await Promise.all(names
      .filter(name =>
        ((name.startsWith('mitra-app-shell-') || name.startsWith('rehholz-app-shell-')) && name !== RH_SHELL_CACHE) ||
        ((name.startsWith('mitra-app-assets-') || name.startsWith('rehholz-app-assets-')) && name !== RH_ASSET_CACHE) ||
        ((name.startsWith('mitra-cdn-libs-') || name.startsWith('reholz-cdn-libs-')) && name !== RH_CDN_CACHE)
      )
      .map(name => caches.delete(name)));
    try { await cacheAssets(); } catch (_) {}

    const openClients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of openClients) {
      if (!isAppNavigation(client.url)) continue;
      try {
        const current = new URL(client.url);
        if (!oldShellCaches.length || current.searchParams.has('__reh_reboot') || current.searchParams.get('__reh_force_update') === RH_SW_RELEASE) continue;
        const target = new URL(RH_CANONICAL_APP_URL.href);
        current.searchParams.forEach((value, key) => {
          if (key !== '__reh_force_update') target.searchParams.set(key, value);
        });
        target.searchParams.set('__reh_force_update', RH_SW_RELEASE);
        client.navigate(target.href).catch(() => {});
      } catch (_) {}
    }
  })());
});

self.addEventListener('message', event => {
  const data = event.data || {};
  if (data.type === 'SKIP_WAITING') self.skipWaiting();
  if (data.type === 'CLEAR_SHELL_CACHES') {
    event.waitUntil((async () => {
      try {
        const names = await caches.keys();
        await Promise.all(names.filter(n => n.startsWith('mitra-app-shell-') || n.startsWith('rehholz-app-shell-')).map(n => caches.delete(n)));
      } catch (_) {}
    })());
  }
  if (data.type === 'SET_APP_BADGE') {
    event.waitUntil((async () => {
      const prev = await readNotifState();
      const pendingVal = Math.max(0, Number(data.pendingTotal != null ? data.pendingTotal : (data.badgeCount != null ? data.badgeCount : (data.count != null ? data.count : ((data.state && data.state.pendingTotal) || 0)))));
      const badgeVal = Math.max(0, Number(data.badgeCount != null ? data.badgeCount : (data.count != null ? data.count : pendingVal)));
      const next = Object.assign({}, prev || {}, data.state || {}, {
        enabled: true,
        isApprover: !!(data.isApprover != null ? data.isApprover : (prev && prev.isApprover)),
        approverName: data.approverName || (prev && prev.approverName) || '',
        waTitle: data.waTitle || (prev && prev.waTitle) || '',
        waBody: data.waBody || (prev && prev.waBody) || '',
        summaryText: data.waBody || data.summaryText || (prev && prev.summaryText) || '',
        pendingTotal: pendingVal,
        badgeCount: badgeVal,
        updatedAt: Date.now()
      });
      await writeNotifState(next);
      await applySwAppBadge(badgeVal);
    })());
  }
  if (data.type === 'SHOW_WA_APPROVAL_NOTIF' || data.type === 'APPROVER_REMINDER_CHECK') {
    event.waitUntil(showIncomingApproverNotification(Object.assign({}, data, { fromClient: true })));
  }
  if (data.type === 'CLIENT_RELEASE') {
    try {
      event.source && event.source.postMessage({
        type: 'MITRA_SW_ACK',
        release: RH_SW_RELEASE,
        clientRelease: data.release || ''
      });
    } catch (_) {}
  }
});

self.addEventListener('periodicsync', event => {
  if (event && (event.tag === 'mitra-approver-sync' || event.tag === 'mitra-approver-poll' || event.tag === 'mitra-approver-10wib')) {
    event.waitUntil(showIncomingApproverNotification({ forceTest: false }));
  }
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const targetUrl = (event.notification && event.notification.data && event.notification.data.url) || new URL('./?open=approvals', RH_SCOPE_URL).href;
  event.waitUntil((async () => {
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of clients) {
      if (isAppNavigation(client.url)) {
        try {
          if (typeof client.focus === 'function') await client.focus();
          client.postMessage({ type: 'MITRA_OPEN_APPROVALS' });
          return;
        } catch (_) {}
      }
    }
    if (self.clients.openWindow) {
      return self.clients.openWindow(targetUrl);
    }
  })());
});

async function findCachedShell(requestUrl) {
  const requested = new URL(requestUrl);
  requested.search = '';
  requested.hash = '';
  const keys = [requested.href, RH_CANONICAL_APP_URL.href, new URL('index.html', RH_SCOPE_URL).href];
  const names = (await caches.keys()).filter(n => n.startsWith('mitra-app-shell-')).reverse();
  for (const name of names) {
    const cache = await caches.open(name);
    for (const key of keys) {
      const hit = await cache.match(key);
      if (hit) return hit;
    }
  }
  return null;
}

function offlineResponse() {
  return new Response(
    '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Mitra HRIS</title><body style="font-family:system-ui,-apple-system,sans-serif;padding:24px;background:#FFFFFF;color:#16191D;border-top:5px solid #E8611A;margin:0"><h2 style="color:#E8611A;margin-top:0">Mitra HRIS</h2><p style="color:#475569;line-height:1.5">Aplikasi belum dapat dimuat. Periksa koneksi internet dan pastikan index.html serta sw.js versi yang sesuai sudah dipublikasikan pada direktori ini.</p></body>',
    { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }, status: 503 }
  );
}

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  if (isScopedAsset(request.url)) {
    event.respondWith(assetResponse(request));
    return;
  }
  if (isImmutableCdnAsset(request.url)) {
    event.respondWith(cdnCacheFirst(request));
    return;
  }
  if (request.mode !== 'navigate' || !isAppNavigation(request.url)) return;
  event.respondWith((async () => {
    try {
      const response = await fetch(noCacheRequest(RH_CANONICAL_APP_URL.href));
      if (response && response.ok && response.type !== 'opaque') {
        const ct = String(response.headers.get('content-type') || '').toLowerCase();
        const body = ct && !ct.includes('text/html') ? '' : await response.clone().text();
        const marker = '<meta name="mitra-release" content="' + RH_EXPECTED_HTML_RELEASE + '">';
        const isMitraHtml = /<meta\s+name=["']mitra-release["']/i.test(body);
        if (body.includes(marker)) {
          try {
            const cache = await caches.open(RH_SHELL_CACHE);
            await cache.put(RH_CANONICAL_APP_URL.href, response.clone());
            await cache.put(new URL('index.html', RH_SCOPE_URL).href, response.clone());
          } catch (_) {}
          return response;
        }
        if (isMitraHtml) {
          try {
            if (self.registration && typeof self.registration.update === 'function') {
              self.registration.update().catch(() => {});
            }
          } catch (_) {}
          return response;
        }
      }
    } catch (_) {}
    return (await findCachedShell(request.url)) || offlineResponse();
  })());
});
