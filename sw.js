"use strict";
/* ONESKETCH service worker — app-shell cache for install/offline (Phase 11).
   Stale-while-revalidate for the shell, network-only for /api/ so board
   data is never served stale. Bump CACHE when shell files change shape. */
const CACHE = "os-shell-v3-20270102";
const SHELL = [
  "/",
  "/index.html",
  "/app1.js",
  "/app2.js",
  "/app3.js",
  "/app4.js",
  "/app5.js",
  "/app6.js",
  "/style.css",
  "/app6.css",
  "/manifest.json",
  "/icon.svg",
  "/icon-180.png",
  "/icon-192.png",
  "/icon-512.png",
  "/og-image.png",
  "/templates.html",
  "/pricing.html",
];

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE)
      // add individually: a missing optional page must not fail install
      .then(cache => Promise.allSettled(SHELL.map(url => cache.add(url))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("message", event => {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("fetch", event => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // third-party: pass through
  if (url.pathname.startsWith("/api/")) return;     // API: network only, never cached

  if (req.mode === "navigate") {
    // network-first for pages, cached shell when offline
    event.respondWith(
      fetch(req)
        .then(res => {
          const copy = res.clone();
          caches.open(CACHE).then(cache => cache.put(req, copy)).catch(() => {});
          return res;
        })
        .catch(() => caches.match(req, { ignoreSearch: true })
          .then(hit => hit || caches.match("/index.html"))
          .then(hit => hit || caches.match("/")))
    );
    return;
  }

  // static shell assets: stale-while-revalidate
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then(hit => {
      const refresh = fetch(req)
        .then(res => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then(cache => cache.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => hit);
      return hit || refresh;
    })
  );
});
