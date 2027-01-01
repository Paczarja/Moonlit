/* Moonlit service worker: offline app shell + notification actions + push-ready */
var CACHE = 'moonlit-v15';
var CORE = ['./', './index.html', './Moonlit%202027.html', './manifest.webmanifest', './icons/icon-192.png?v=3', './icons/icon-512.png?v=3', './board-art/bg.jpg', './board-art/card-0.jpg', './board-art/card-1.jpg', './board-art/card-2.jpg', './board-art/card-3.jpg', './board-art/card-4.jpg', './board-art/card-5.jpg', './board-art/card-6.jpg', './board-art/card-7.jpg', './board-art/card-8.jpg', './board-art/sea-top.jpg', './board-art/shell.svg', './board-art/sea-sky.jpg'];

self.addEventListener('install', function (e) {
  e.waitUntil(
    caches.open(CACHE).then(function (cache) {
      return Promise.all(CORE.map(function (u) { return cache.add(u).catch(function () {}); }));
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) { return k === CACHE ? null : caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req).then(function (res) {
        var copy = res.clone();
        caches.open(CACHE).then(function (c) { c.put(req, copy); });
        return res;
      }).catch(function () {
        return caches.match('./Moonlit%202027.html')
          .then(function (r) { return r || caches.match('./index.html'); })
          .then(function (r) { return r || caches.match('./'); });
      })
    );
    return;
  }
  if (url.origin === self.location.origin) {
    e.respondWith(
      caches.match(req).then(function (hit) {
        var net = fetch(req).then(function (res) {
          if (res && res.status === 200) { var copy = res.clone(); caches.open(CACHE).then(function (c) { c.put(req, copy); }); }
          return res;
        }).catch(function () { return hit; });
        return hit || net;
      })
    );
  }
});

function showMoonlit(title, body, key) {
  return self.registration.showNotification(title, {
    body: body,
    tag: key || 'moonlit',
    icon: './icons/icon-192.png?v=3',
    data: { key: key || '', title: title, body: body }
  });
}

self.addEventListener('push', function (e) {
  var data = {};
  try { data = e.data ? e.data.json() : {}; } catch (err) { data = { title: 'Moonlit', body: e.data ? e.data.text() : '' }; }
  e.waitUntil(showMoonlit(data.title || 'Moonlit', data.body || 'A gentle reminder.', data.key || ('push-' + Date.now())));
});

self.addEventListener('notificationclick', function (e) {
  var data = e.notification.data || {};
  var action = e.action || '';
  e.notification.close();
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (clients) {
      var msg = { type: 'moonlit-action', action: action, key: data.key || '', title: data.title || 'Moonlit', body: data.body || '' };
      if (clients.length) {
        var c = clients[0];
        if ('focus' in c) { var p = c.focus(); if (p && p.catch) p.catch(function () {}); }
        try { c.postMessage(msg); } catch (err) {}
        return null;
      }
      return self.clients.openWindow('./');
    })
  );
});
