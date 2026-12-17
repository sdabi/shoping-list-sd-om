// מטמון קבצי האפליקציה, כדי שתיפתח מהר וגם בלי רשת.
// כשמעדכנים קבצים, מעלים את מספר הגרסה.
const CACHE = "shopping-v18";
const FILES = ["./", "./index.html", "./app.js", "./categories.js", "./config.js", "./manifest.json", "./icon-180.png", "./icon-192.png", "./icon-512.png"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)));
  self.skipWaiting();
});

self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))));
  self.clients.claim();
});

// קבצים שלנו: קודם רשת (כדי לקבל עדכונים), ואם אין רשת – מהמטמון.
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  // גופני כתב היד: שומרים במטמון אחרי הפעם הראשונה, כדי שיעבדו גם בלי רשת.
  if (url.host === "fonts.googleapis.com" || url.host === "fonts.gstatic.com") {
    e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request).then(res => {
      const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return res;
    })));
    return;
  }
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  e.respondWith(
    // cache: "no-cache" – תמיד בודקים מול השרת אם יש גרסה חדשה, במקום להשתמש בעותק ישן של הדפדפן.
    fetch(e.request.url, { cache: "no-cache", credentials: "same-origin" })
      .then(res => { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return res; })
      .catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
