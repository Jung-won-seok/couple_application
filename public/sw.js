// Only the offline page and a two-letter display preference are cached. Account data and media stay out of Cache Storage.
const cacheName = "saitnal-shell-v3";
// Push requests use no payload. Never display a URL, a file name, or account
// details before the recipient returns to the authenticated settings screen.
const preference = "/__display_language";
self.addEventListener("message", (event) => {
  const lang = event.data?.displayLanguage;
  if (lang === "ko" || lang === "ru")
    event.waitUntil(
      caches
        .open(cacheName)
        .then((cache) => cache.put(preference, new Response(lang))),
    );
});
self.addEventListener("push", (event) => {
  event.waitUntil(
    (async () => {
      const saved =
        typeof caches === "undefined"
          ? null
          : await caches
              .match(preference, { cacheName })
              .then((r) => r?.text())
              .catch(() => null);
      const ru = saved
        ? saved === "ru"
        : self.navigator?.language?.startsWith("ru");
      return self.registration.showNotification(ru ? "Наши дни" : "사잇날", {
        body: ru
          ? "Проверьте уведомления хранилища в настройках."
          : "설정에서 저장소 알림을 확인해 주세요.",
        icon: "/icon-192.png",
      });
    })(),
  );
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: "window" }).then((windows) => {
      const app = windows.find(
        (item) => new URL(item.url).origin === self.location.origin,
      );
      if (!app) return self.clients.openWindow("/#storage");
      app.postMessage({ type: "open-storage" });
      return app.focus();
    }),
  );
});
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(cacheName)
      .then((cache) =>
        cache.add(new Request("/offline.html", { cache: "reload" })),
      )
      .then(() => self.skipWaiting()),
  );
});
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter(
              (key) => key.startsWith("saitnal-shell-") && key !== cacheName,
            )
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});
self.addEventListener("fetch", (event) => {
  if (
    event.request.mode === "navigate" &&
    new URL(event.request.url).origin === self.location.origin
  ) {
    event.respondWith(
      fetch(event.request, { cache: "no-store" }).catch(async () => {
        const offline = await caches.match("/offline.html", { cacheName });
        return offline || Response.error();
      }),
    );
  }
});
