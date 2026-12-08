/* KYVA AGENCY — service worker.
   Two jobs:
   1) Offline shell: navigations are network-first (the app is always
      fresh when there is a connection) and fall back to the cached
      shell when the phone is offline; static files are served
      stale-while-revalidate. API action calls are never intercepted.
   2) Web Push: shows the notifications the server sends for KYVA
      CONNECT messages, proposals, payments and contracts, and opens
      the matching screen when one is tapped. */
const CACHE = "kyva-shell-v1";
const SCOPE = self.registration.scope;
const CORE = ["", "index.html", "site.webmanifest", "icon-192.png", "icon-512.png", "apple-touch-icon.png", "favicon.ico"].map(
  (p) => new URL(p, SCOPE).toString(),
);

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(CORE))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // Action calls carry the app's live data — never cached, never touched.
  if (url.pathname.includes("/actions")) return;

  if (req.mode === "navigate") {
    // Network-first: a fresh page whenever the connection allows it;
    // the cached shell only answers when the phone is offline.
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(new URL("", SCOPE).toString(), copy)).catch(() => {});
          return res;
        })
        .catch(async () => {
          const cache = await caches.open(CACHE);
          return (
            (await cache.match(new URL("", SCOPE).toString())) ||
            (await cache.match(new URL("index.html", SCOPE).toString())) ||
            Response.error()
          );
        }),
    );
    return;
  }

  // Static files: answer from cache instantly, refresh in background.
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(req);
      const network = fetch(req)
        .then((res) => {
          if (res.ok) cache.put(req, res.clone()).catch(() => {});
          return res;
        })
        .catch(() => cached);
      return cached || network;
    }),
  );
});

self.addEventListener("push", (event) => {
  let data = { title: "KYVA AGENCY", body: "Tienes un aviso nuevo en KYVA.", kind: "general", open: "notifications" };
  try {
    if (event.data) data = { ...data, ...event.data.json() };
  } catch {
    try {
      if (event.data) data.body = event.data.text();
    } catch { /* keep default */ }
  }
  const target = new URL(`?open=${encodeURIComponent(data.open || "notifications")}`, SCOPE).toString();
  event.waitUntil(
    self.registration.showNotification(data.title || "KYVA AGENCY", {
      body: data.body || "",
      icon: new URL("icon-192.png", SCOPE).toString(),
      badge: new URL("icon-192.png", SCOPE).toString(),
      tag: `kyva-${data.kind || "general"}`,
      renotify: true,
      data: { url: target, open: data.open || "notifications" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const target = data.url || new URL("?open=notifications", SCOPE).toString();
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of windows) {
        if ("focus" in client) {
          // The app is already open: hand it the destination and focus it.
          client.postMessage({ type: "kyva-open", open: data.open || "notifications" });
          return client.focus();
        }
      }
      return self.clients.openWindow(target);
    })(),
  );
});
