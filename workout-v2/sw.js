/* Offline cache for /workout-v2/ only. It never touches the rest of the site.
   Bump VERSION whenever index.html changes so phones pick up the new page. */
var VERSION = 'workout-v2-2026-12-16-1';
var CORE = ['./', './manifest.webmanifest', './icon-192.png', './icon-512.png', './apple-touch-icon.png'];
var FONT_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(VERSION).then(function (c) { return c.addAll(CORE); }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k.indexOf('workout-v2-') === 0 && k !== VERSION; })
        .map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

function fromCache(req) { return caches.match(req, { ignoreSearch: true }); }

/* Page: try the network for 2.5 sec so updates show up, else open the saved copy. */
function pageFirst(req) {
  return new Promise(function (resolve) {
    var done = false;
    function finish(r) { if (!done && r) { done = true; resolve(r); } }
    var t = setTimeout(function () { fromCache('./').then(finish); }, 2500);
    fetch(req).then(function (res) {
      clearTimeout(t);
      if (res && res.ok) {
        var copy = res.clone();
        caches.open(VERSION).then(function (c) { c.put('./', copy); });
        finish(res);
      } else {
        fromCache('./').then(function (r) { finish(r || res); });
      }
    }).catch(function () {
      clearTimeout(t);
      fromCache('./').then(function (r) { finish(r || new Response('Offline', { status: 503 })); });
    });
  });
}

/* Fonts and icons: use the saved copy, refresh it in the background. */
function savedFirst(req) {
  return fromCache(req).then(function (hit) {
    var net = fetch(req).then(function (res) {
      if (res && (res.ok || res.type === 'opaque')) {
        var copy = res.clone();
        caches.open(VERSION).then(function (c) { c.put(req, copy); });
      }
      return res;
    }).catch(function () { return hit; });
    return hit || net;
  });
}

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  var scope = new URL(self.registration.scope);
  if (url.origin === scope.origin && url.pathname.indexOf(scope.pathname) === 0) {
    if (req.mode === 'navigate' || url.pathname === scope.pathname || url.pathname === scope.pathname + 'index.html') {
      e.respondWith(pageFirst(req));
    } else {
      e.respondWith(savedFirst(req));
    }
  } else if (FONT_HOSTS.indexOf(url.hostname) >= 0) {
    e.respondWith(savedFirst(req));
  }
});
