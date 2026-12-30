// Service Worker AccAPI.
// VERSION dinaikkan HANYA bila bentuk simpanan berubah: menaikkannya membuang rute yang disiapkan pagi itu. Berkas versi aplikasi lama dibuang
// menurut umurnya (buangUsang).
// Mode luring kunjungan (owner 12 Des 2026): GET /api/form-kontrol/* = jaringan dulu, cadangan DATA_CACHE bila tanpa sinyal; pesan
// "hangatkan" (app/(dashboard)/form-kontrol/luring.ts siapkanLuring) menyimpan halaman kunjungan + data rute hari ini; "bersihkan" saat keluar.
// Sinyal macet (tersambung tetapi tidak menjawab): layar kunjungan memakai salinan sesudah 3 detik (berpacu). Tiap salinan membawa header
// x-tersimpan = jam ponsel saat disimpan; layar menyebut jamnya (app/(dashboard)/form-kontrol/shared.tsx DataTersimpan).
// Kiriman (POST) tidak pernah dijawab dari sini: antrean di IndexedDB halaman.
const VERSION = "accapi-v6";
const STATIC_CACHE = `${VERSION}-static`;
const PAGE_CACHE = `${VERSION}-pages`;
const DATA_CACHE = `${VERSION}-data`;
const HARI_MS = 24 * 60 * 60 * 1000;
const TERSIMPAN = "x-tersimpan";
const BATAS_MS = 3000;
// Hanya layar lapangan yang menyebut jam salinan. Layar kantor tetap menunggu server: angka lama tanpa tanda lebih berbahaya daripada menunggu.
// Beranda "/" dipakai semua peran: hanya halaman bertanda data-lapangan (Beranda Sales) yang boleh dijawab dari salinan saat sinyal lambat.
const DATA_CEPAT = /^\/api\/(form-kontrol\/(my-scope|ao-control|reasons|visit|stok|item-super\/saran|nota|retur|pengiriman|keberatan)|pengiriman)$/;
const HALAMAN_CEPAT = /^\/(form-kontrol(\/visit\/.+)?|pengiriman\/jalan|saya)?$/;

// Isi offline.html dan ikon berganti 30 Des 2026 (hitam merah): baris ini membuat ponsel memasang ulang berkas pracache tanpa menaikkan VERSION.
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

function cap(res, waktu) {
  const headers = new Headers(res.headers);
  headers.set(TERSIMPAN, waktu);
  return new Response(res.body, { status: res.status, headers });
}
// Ponsel bisa dipakai bergantian: saat akun keluar, sesinya berakhir, atau halaman masuk dibuka, simpanan data + halaman dibuang. Jawaban yang
// masih di jalan saat itu milik akun lama, jadi tidak ikut disimpan lagi (angkatan sudah berganti).
let angkatan = 0;
const bersihkan = () => { angkatan++; return Promise.all([caches.delete(DATA_CACHE), caches.delete(PAGE_CACHE)]).catch(() => {}); };
async function simpan(nama, req, res, milik = angkatan) {
  if (milik !== angkatan) return;
  const c = await caches.open(nama);
  if (milik === angkatan) await c.put(req, cap(res, new Date().toISOString()));
}
const cari = async (nama, req) => {
  const c = await caches.match(req, { cacheName: nama, ignoreVary: true });
  return c && !c.headers.has(TERSIMPAN) ? cap(c, c.headers.get("date") || "") : c; // disimpan sebelum ada cap: pakai jam server
};

let macetPada = 0; // sinyal baru terbukti macet: permintaan berikutnya cukup menunggu setengah detik
let kirimPada = 0; // kiriman terakhir ke server

// Ambil dari jaringan dan perbarui salinannya, juga bila jawabannya tiba sesudah salinan lama terlanjur ditampilkan.
function ambil(event, nama) {
  const milik = angkatan;
  const jaringan = fetch(event.request).then((res) => {
    macetPada = 0;
    if (res.ok && !res.redirected) event.waitUntil(simpan(nama, event.request, res.clone(), milik).catch(() => {}));
    return res;
  });
  event.waitUntil(jaringan.catch(() => {}));
  return jaringan;
}

// Salinan dipakai bila jaringan gagal, atau bila `cepat` memberi salinan dan jawaban belum mulai datang dalam BATAS_MS. Jawaban yang sudah
// mulai datang tidak diputus walau unduhannya lama; tanpa salinan = tetap menunggu.
function berpacu(jaringan, salinan, cepat) {
  return new Promise((ok, gagal) => {
    const batas = cepat && setTimeout(async () => {
      const c = await cepat().catch(() => undefined);
      if (!c) return;
      macetPada = Date.now();
      ok(c);
    }, Date.now() - macetPada < 15000 ? 500 : BATAS_MS);
    jaringan.then((r) => { clearTimeout(batas); ok(r); }, async (e) => { clearTimeout(batas); const c = await salinan().catch(() => undefined); if (c) ok(c); else gagal(e); });
  });
}

// Data lapangan Form Kontrol yang boleh dibaca tanpa sinyal (GET saja; tulis lewat antrean halaman).
// Termasuk perjalanan driver (?jalan=1, owner Q186). Kecuali tagihan: layar uang Finance dan Kasir tidak boleh memakai angka lama.
function isDataLuring(url) {
  return (url.pathname.startsWith("/api/form-kontrol/") && !/^\/api\/form-kontrol\/tagihan(\/|$)/.test(url.pathname)) || (url.pathname === "/api/pengiriman" && url.searchParams.has("jalan"));
}

// Jaringan dulu; berhasil = salinan disimpan. Tanpa sinyal = salinan terakhir, atau galat jaringan asli (halaman menyebutnya "tanpa sinyal").
function dataLuring(event, url) {
  const jaringan = ambil(event, DATA_CACHE).then((res) => {
    // Sesi berakhir (keluar lewat jalur apa pun / akun lain di ponsel ini): salinan data + halaman dibuang.
    if (res.status === 401) event.waitUntil(bersihkan());
    return res;
  });
  const sumber = url.searchParams.get("sumber");
  // Nota disiapkan dengan sumber=sinkron (TabAo); layar kunjungan memintanya tanpa sumber.
  const salinan = async () => (await cari(DATA_CACHE, event.request))
    || (url.pathname.endsWith("/nota") && !sumber ? cari(DATA_CACHE, `${url.href}&sumber=sinkron`) : undefined);
  // Baru saja menyimpan = tunggu server: salinan sebelum kiriman itu membuat layar tampak mundur.
  const cepat = async () => {
    const c = await salinan();
    return c && !(Date.now() - kirimPada < 30000 && Date.parse(c.headers.get(TERSIMPAN)) < kirimPada) ? c : undefined;
  };
  // "Periksa langsung ke Accurate" memang lama dan harus angka terbaru.
  return berpacu(jaringan, salinan, DATA_CEPAT.test(url.pathname) && sumber !== "accurate" && cepat).catch(() => Response.error());
}

async function salinanLapangan(alamat) {
  const c = await cari(PAGE_CACHE, alamat);
  return c && new URL(alamat).pathname === "/" && !(await c.clone().text()).includes("data-lapangan") ? undefined : c;
}

const hariWita = (ms) => new Date(ms + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
const jam = (r) => Date.parse((r && r.headers.get(TERSIMPAN)) || "") || 0;
const hariIni = (r) => hariWita(jam(r)) === hariWita(Date.now());

async function buangUsang(nama, maksHari) {
  const c = await caches.open(nama);
  for (const req of await c.keys()) {
    if (PRECACHE.includes(new URL(req.url).pathname)) continue;
    if (Date.now() - jam(await cari(nama, req)) > maksHari * HARI_MS) await c.delete(req, { ignoreVary: true });
  }
}

// Siapkan URL satu per satu (tidak membanjiri server); halaman = HTML + aset /_next/static yang dirujuknya. Berhenti saat sinyal putus. Yang
// sudah tersimpan hari ini dilewati, jadi pramuat yang terhenti melanjutkan, dan simpanan yang sempat terhapus (sesi berakhir) diisi lagi.
async function hangatkan(urls, milik) {
  // Sebar start antarponsel. Beri kesempatan klik pengguna mendahului pramuat.
  const jeda = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  await jeda(Math.random() * 4000);
  let urutan = 0;
  for (const u of urls) {
    if (milik !== angkatan) return; // akun sudah berganti
    const api = new URL(u, self.location.origin).pathname.startsWith("/api/");
    if (hariIni(await cari(api ? DATA_CACHE : PAGE_CACHE, u))) continue;
    if (++urutan > 400) break;
    if (urutan % 4 === 0) await jeda(400 + Math.random() * 800);
    try {
      const mulai = Date.now();
      const res = await fetch(u, { credentials: "same-origin", cache: "no-store" });
      // Server sedang berat (jawaban > 0,7 dtk) = pramuat mengalah 1–5 dtk supaya klik pengguna tetap dilayani dulu.
      // ponytail: tiap ponsel menilai sendiri dari jawabannya; tanpa koordinasi antarponsel. Plafon: bila server tetap berat,
      // pramuat satu rute bisa beberapa menit — kunjungan tetap bisa dibuka, hanya belum tersimpan untuk tanpa sinyal.
      const lama = Date.now() - mulai;
      if (lama > 700) await jeda(Math.min(5000, 1000 + lama * (1 + Math.random())));
      if (res.status === 401) return void (await bersihkan());
      if (!res.ok || res.redirected) continue;
      if (api) {
        await simpan(DATA_CACHE, u, res, milik);
      } else {
        const html = await res.clone().text();
        await simpan(PAGE_CACHE, u, res, milik);
        // Aset di tag <script>/<link> ("/_next/static/…") DAN di data RSC halaman ("static/chunks/…" tanpa awalan — chunk komponen halaman).
        const aset = (html.match(/(?:\/_next\/)?static\/(?:chunks|css|media)\/[^"'\s\\]+/g) || []).map((x) => (x.startsWith("/_next/") ? x : `/_next/${x}`));
        for (const a of new Set(aset)) {
          const ada = await cari(STATIC_CACHE, a);
          if (hariIni(ada)) continue;
          // Yang sudah ada cukup ditandai masih dirujuk hari ini, tanpa diunduh lagi.
          const r = ada || (await fetch(a).catch(() => null));
          if (r && r.ok) await simpan(STATIC_CACHE, a, r);
        }
      }
    } catch {
      return;
    }
  }
  // Berkas statis: tidak dipakai layar mana pun dan tidak dirujuk halaman yang disiapkan selama 7 hari = versi aplikasi lama.
  await buangUsang(DATA_CACHE, 2);
  await buangUsang(PAGE_CACHE, 2);
  await buangUsang(STATIC_CACHE, 7);
}
let antreHangat = Promise.resolve(); // satu per satu: layar yang dimuat ulang tidak menyiapkan rute yang sama dua kali bersamaan

self.addEventListener("message", (event) => {
  const d = event.data || {};
  if (event.origin && event.origin !== self.location.origin) return;
  if (d.tipe === "bersihkan") {
    event.waitUntil(bersihkan());
  } else if (d.tipe === "hangatkan" && Array.isArray(d.urls)) {
    // Hanya URL situs ini (bentuk "/\\host" pun diurai lalu dibandingkan asalnya).
    const sah = (u) => { try { return typeof u === "string" && new URL(u, self.location.origin).origin === self.location.origin; } catch { return false; } };
    const milik = angkatan;
    antreHangat = antreHangat.then(() => hangatkan(d.urls.filter(sah), milik)).catch(() => {});
    event.waitUntil(antreHangat);
  }
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (!req.url.startsWith("http")) return;

  const url = new URL(req.url);
  if (req.method !== "GET") {
    if (url.origin === self.location.origin && url.pathname.startsWith("/api/")) kirimPada = Date.now();
    return;
  }

  if (url.origin === self.location.origin && isDataLuring(url)) {
    event.respondWith(dataLuring(event, url));
    return;
  }

  // Halaman masuk dibuka = akun berikutnya bisa orang lain.
  if (url.origin === self.location.origin && url.pathname === "/login" && !req.headers.has("next-router-prefetch")) event.waitUntil(bersihkan());

  // Bypass: let API / dynamic routes go straight to the network, no caching.
  if (url.origin === self.location.origin && isBypass(url)) return;

  // Static assets (_next/static, icons): stale-while-revalidate.
  if (isStatic(url)) {
    event.respondWith(
      caches.open(STATIC_CACHE).then(async (cache) => {
        const hit = await cache.match(req);
        const fetchPromise = fetch(req)
          .then((res) => {
            if (res.ok) simpan(STATIC_CACHE, req, res.clone()).catch(() => {});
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

  // Navigation: network-first, fallback to cached page then offline shell. Halaman galat dan pengalihan tidak pernah menimpa salinan yang baik.
  if (req.mode === "navigate") {
    event.respondWith(
      berpacu(ambil(event, PAGE_CACHE), () => cari(PAGE_CACHE, req), HALAMAN_CEPAT.test(url.pathname) && (() => salinanLapangan(url.href)))
        .catch(async () => (await caches.match("/offline.html")) || offlineResponse()),
    );
    return;
  }

  // Mengetuk kartu toko = Next.js meminta isi halaman (header rsc), bukan membuka halaman. Bila macet dan halaman utuhnya tersimpan, permintaan
  // digagalkan: Next.js lalu membuka halaman itu secara penuh, dan salinannya dipakai.
  if (req.headers.has("rsc") && !req.headers.has("next-router-prefetch") && HALAMAN_CEPAT.test(url.pathname)) {
    url.searchParams.delete("_rsc");
    const alihkan = async () => ((await salinanLapangan(url.href)) ? Response.error() : undefined);
    event.respondWith(berpacu(fetch(req), alihkan, alihkan));
    return;
  }

  // Everything else: biarkan browser yang menangani — tanpa respondWith, error jaringan
  // muncul apa adanya, bukan disamarkan jadi "network error response" dari SW.
});
