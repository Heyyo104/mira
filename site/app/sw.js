const CACHE_NAME = "mira-web-v2110-hardened-static-sec1";
const ASSETS = [
  "./", "./index.html", "./widget.html", "./styles.css",
  "./support_banks.js", "./offline_engine.js", "./cloud-config.js",
  "./cloud_sync.js", "./adhd_tests.js", "./articles_data.js",
  "./articles_ui.js", "./community.js", "./pet_breeds.js", "./pet_companion.js", "./feedback.js", "./app.js",
  "./support-config.js", "./creator_support.js", "./i18n_data.js", "./i18n.js", "./manifest.json", "./icon.svg"
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ("focus" in client) return client.focus();
      }
      if (self.clients.openWindow) return self.clients.openWindow("./index.html");
    })
  );
});

self.addEventListener("fetch", (event) => {
  if (
    event.request.url.includes("/api/") ||
    event.request.url.includes("supabase.co") ||
    event.request.url.includes("translate.googleapis.com") ||
    event.request.url.includes("mymemory.translated.net")
  ) return;
  event.respondWith(fetch(event.request).catch(() => caches.match(event.request)));
});
