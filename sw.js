// מטמון קבצי האפליקציה, כדי שתיפתח מהר וגם בלי רשת.
// כשמעדכנים קבצים, מעלים את מספר הגרסה.
const CACHE = "shopping-v20";
const SDK_CACHE = "firebase-sdk"; // הקוד של Firebase: לא משתנה, אז נשמר גם בין גרסאות
const FILES = ["./", "./index.html", "./app.js", "./categories.js", "./config.js", "./manifest.json", "./icon-180.png", "./icon-192.png", "./icon-512.png"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: "reload" })))));
  self.skipWaiting();
});

self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE && k !== SDK_CACHE).map(k => caches.delete(k)))));
  self.clients.claim();
});

// קודם מהמטמון, כדי שהאפליקציה תיפתח מיד. עדכונים מגיעים כשמספר הגרסה למעלה משתנה:
// הדפדפן מתקין את הקבצים החדשים ברקע, והדף נטען מחדש.
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET") return;
  const sdk = url.origin === "https://www.gstatic.com" && url.pathname.startsWith("/firebasejs/");
  if (!sdk && url.origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(sdk ? SDK_CACHE : CACHE);
    const hit = await cache.match(e.request, { ignoreSearch: true });
    if (hit) return hit;
    const res = await fetch(e.request);
    if (res.ok) e.waitUntil(cache.put(e.request, res.clone()));
    return res;
  })());
});
