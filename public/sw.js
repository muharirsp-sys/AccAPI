// Service Worker AccAPI — VERSION-based cache invalidation.
// Increment VERSION on every deploy to auto-purge stale caches.
// Mode luring kunjungan (owner 12 Des 2026): GET /api/form-kontrol/* = jaringan dulu, cadangan DATA_CACHE bila tanpa sinyal; pesan
// "hangatkan" (app/(dashboard)/form-kontrol/luring.ts siapkanLuring) menyimpan halaman kunjungan + data rute hari ini; "bersihkan" saat keluar.
// Kiriman (POST) tidak pernah lewat sini: antrean di IndexedDB halaman.
const VERSION = "accapi-v6";
const STATIC_CACHE = `${VERSION}-static`;
const PAGE_CACHE = `${VERSION}-pages`;
const DATA_CACHE = `${VERSION}-data`;
const DATA_MAKS_UMUR_MS = 2 * 24 * 60 * 60 * 1000;

const PRECACHE = ["/offline.html", "/icons/icon-192x192.png", "/icons/icon-512x512.png"];

// Routes that must never be cached (dynamic data, auth-gated).
function isBypass(url) {
  return (
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/fastapi/") ||
    url.pathname.startsWith("/pdf/") ||
    url.pathname.startsWith("/uploads/") ||
    url.pathname === "/login" ||
    url.pathname === "/forgot-password"
  );
}

function isStatic(url) {
  return (
    url.pathname.startsWith("/_next/static/") ||
    url.pathname.startsWith("/icons/")
  );
}

// Install: pre-cache shell assets, then activate immediately.
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((c) => c.addAll(PRECACHE))
      .then(() => self.skipWaiting()),
  );
});

// Activate: purge any cache that doesn't belong to this VERSION, then claim tabs.
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

function offlineResponse() {
  return new Response("Offline", { status: 503, statusText: "Offline" });
}

// Data lapangan Form Kontrol yang boleh dibaca tanpa sinyal (GET saja; tulis lewat antrean halaman).
// Termasuk perjalanan driver (?jalan=1, owner Q186).
function isDataLuring(url) {
  return url.pathname.startsWith("/api/form-kontrol/") || (url.pathname === "/api/pengiriman" && url.searchParams.has("jalan"));
}

// Jaringan dulu; berhasil = salinan disimpan. Tanpa sinyal = salinan terakhir, atau galat jaringan asli (halaman menyebutnya "tanpa sinyal").
function dataLuring(req) {
  return fetch(req)
    .then((res) => {
      if (res.ok) {
        const clone = res.clone();
        caches.open(DATA_CACHE).then((c) => c.put(req, clone)).catch(() => {});
      } else if (res.status === 401) {
        // Sesi berakhir (keluar lewat jalur apa pun / akun lain di ponsel ini): salinan data + halaman dibuang.
        Promise.all([caches.delete(DATA_CACHE), caches.delete(PAGE_CACHE)]).catch(() => {});
      }
      return res;
    })
    .catch(async () => (await caches.match(req, { cacheName: DATA_CACHE, ignoreVary: true })) || Response.error());
}

// Siapkan URL satu per satu (tidak membanjiri server); halaman = HTML + aset /_next/static yang dirujuknya. Berhenti saat sinyal putus.
async function hangatkan(urls) {
  const ok = [];
  const [data, page, statik] = await Promise.all([caches.open(DATA_CACHE), caches.open(PAGE_CACHE), caches.open(STATIC_CACHE)]);
  // Sebar start antarponsel. Beri kesempatan klik pengguna mendahului pramuat.
  const jeda = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  await jeda(Math.random() * 4000);
  let urutan = 0;
  for (const u of urls) {
    if (++urutan % 4 === 0) await jeda(400 + Math.random() * 800);
    try {
      const mulai = Date.now();
      const res = await fetch(u, { credentials: "same-origin", cache: "no-store" });
      // Server sedang berat (jawaban > 0,7 dtk) = pramuat mengalah 1–5 dtk supaya klik pengguna tetap dilayani dulu.
      // ponytail: tiap ponsel menilai sendiri dari jawabannya; tanpa koordinasi antarponsel. Plafon: bila server tetap berat,
      // pramuat satu rute bisa beberapa menit — kunjungan tetap bisa dibuka, hanya belum tersimpan untuk tanpa sinyal.
      const lama = Date.now() - mulai;
      if (lama > 700) await jeda(Math.min(5000, 1000 + lama * (1 + Math.random())));
      if (!res.ok || res.redirected) continue;
      if (new URL(u, self.location.origin).pathname.startsWith("/api/")) {
        await data.put(u, res);
      } else {
        const html = await res.clone().text();
        await page.put(u, res);
        // Aset di tag <script>/<link> ("/_next/static/…") DAN di data RSC halaman ("static/chunks/…" tanpa awalan — chunk komponen halaman).
        const aset = (html.match(/(?:\/_next\/)?static\/(?:chunks|css|media)\/[^"'\s\\]+/g) || []).map((x) => (x.startsWith("/_next/") ? x : `/_next/${x}`));
        for (const a of new Set(aset)) {
          if (await statik.match(a)) continue;
          const r = await fetch(a).catch(() => null);
          if (r && r.ok) await statik.put(a, r);
        }
      }
      ok.push(u);
    } catch {
      break;
    }
  }
  // Data lebih dari 2 hari dibuang (header Date dari server).
  for (const req of await data.keys()) {
    const r = await data.match(req);
    const t = Date.parse((r && r.headers.get("date")) || "");
    if (!t || Date.now() - t > DATA_MAKS_UMUR_MS) await data.delete(req);
  }
  return ok;
}

self.addEventListener("message", (event) => {
  const d = event.data || {};
  if (event.origin && event.origin !== self.location.origin) return;
  if (d.tipe === "bersihkan") {
    event.waitUntil(Promise.all([caches.delete(DATA_CACHE), caches.delete(PAGE_CACHE)]));
  } else if (d.tipe === "hangatkan" && Array.isArray(d.urls)) {
    // Hanya URL situs ini (bentuk "/\\host" pun diurai lalu dibandingkan asalnya).
    const sah = (u) => { try { return typeof u === "string" && new URL(u, self.location.origin).origin === self.location.origin; } catch { return false; } };
    const urls = d.urls.filter(sah).slice(0, 400);
    const port = event.ports && event.ports[0];
    event.waitUntil(hangatkan(urls).then((ok) => port && port.postMessage({ ok }), () => port && port.postMessage({ ok: [] })));
  }
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  if (!req.url.startsWith("http")) return;

  const url = new URL(req.url);

  if (url.origin === self.location.origin && isDataLuring(url)) {
    event.respondWith(dataLuring(req));
    return;
  }

  // Bypass: let API / dynamic routes go straight to the network, no caching.
  if (url.origin === self.location.origin && isBypass(url)) return;

  // Static assets (_next/static, icons): stale-while-revalidate.
  if (isStatic(url)) {
    event.respondWith(
      caches.open(STATIC_CACHE).then(async (cache) => {
        const hit = await cache.match(req);
        const fetchPromise = fetch(req)
          .then((res) => {
            if (res.ok) cache.put(req, res.clone());
            return res;
          })
          // ponytail: respondWith WAJIB dapat Response. undefined = "FetchEvent resulted in
          // a network error response" di console, menutupi error asli.
          .catch(() => hit || offlineResponse());
        return hit || fetchPromise;
      })
        // Cache storage bisa gagal dibuka (quota / private mode) — jangan sampai
        // promise-nya reject, respondWith akan jadi network error.
        .catch(() => fetch(req)),
    );
    return;
  }

  // Navigation: network-first, fallback to cached page then offline shell.
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          // Clone synchronously before any async op — body consumed after return.
          const clone = res.clone();
          caches.open(PAGE_CACHE).then((c) => c.put(req, clone));
          return res;
        })
        .catch(
          async () =>
            (await caches.match(req, { ignoreVary: true })) ||
            (await caches.match("/offline.html")) ||
            offlineResponse(),
        ),
    );
    return;
  }

  // Everything else: biarkan browser yang menangani — tanpa respondWith, error jaringan
  // muncul apa adanya, bukan disamarkan jadi "network error response" dari SW.
});
