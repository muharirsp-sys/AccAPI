/*
 * Tujuan: public/sw.js yang sungguhan di Edge terhadap server http tiruan (tanpa server aplikasi): sinyal macet, halaman galat, ketukan kartu
 *   toko (permintaan RSC Next.js), siapkan rute yang dilanjutkan, dan pembersihan simpanan lama.
 * Caller: npx playwright test tests/sw-luring.spec.ts. Dependensi: @playwright/test, node:http. Main Functions: uji. Side Effects: port lokal acak.
 */
import { expect, test, type Page } from "@playwright/test";
import fs from "node:fs";
import http from "node:http";

let mode = "normal", ke = 0, alamat = "", akun = "A", server: http.Server;
let dilayani: string[] = [];

test.beforeAll(async () => {
    server = http.createServer((q, r) => {
        const u = q.url ?? "/";
        if (u === "/sw.js") { r.setHeader("content-type", "text/javascript"); return void r.end(fs.readFileSync("public/sw.js")); }
        dilayani.push(u);
        if (u.startsWith("/_next/static/")) { r.setHeader("content-type", "text/javascript"); return void r.end("1"); }
        const api = u.startsWith("/api/");
        r.setHeader("content-type", api ? "application/json" : "text/html");
        const isi = api ? `{"ke":${++ke},"akun":"${akun}"}` : u === "/" ? `<h1>Halo ${akun}</h1>${akun === "KANTOR" ? "" : "<span data-lapangan hidden></span>"}` : `<h1>${mode === "502" ? "502 galat" : "kunjungan"}</h1><!-- /_next/static/chunks/a.js -->`;
        if (mode === "macet" && q.method === "GET") return;
        if (mode === "502" || mode === "401") { r.statusCode = Number(mode); return void r.end(isi); }
        if (mode === "alih" && u !== "/pindah") { r.statusCode = 302; r.setHeader("location", "/pindah"); return void r.end(); }
        if (mode === "sesi habis" && u !== "/login") { r.statusCode = 302; r.setHeader("location", "/login"); return void r.end(); }
        if (mode === "lambat" && u !== "/login") return void setTimeout(() => r.end(isi), 4000);
        if (mode === "unduhan") { r.write(isi.slice(0, 3)); return void setTimeout(() => r.end(isi.slice(3)), 4500); }
        r.end(isi);
    });
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    alamat = `http://localhost:${(server.address() as { port: number }).port}`;
});
test.afterAll(() => { server.closeAllConnections(); server.close(); });

test.beforeEach(async ({ page }) => {
    mode = "normal"; akun = "A"; dilayani = [];
    await page.goto(`${alamat}/awal`);
    await page.evaluate(async () => {
        await navigator.serviceWorker.register("/sw.js");
        await navigator.serviceWorker.ready;
        if (!navigator.serviceWorker.controller) await new Promise((ok) => navigator.serviceWorker.addEventListener("controllerchange", ok, { once: true }));
    });
});

/** Isi jawaban + jam salinannya; "masih menunggu" bila belum dijawab dalam `sabar` ms. */
const ambil = (page: Page, url: string, sabar = 5500, headers: Record<string, string> = {}) => page.evaluate(async ({ x, s, h }) => {
    const t = performance.now();
    const hasil = await Promise.race([
        fetch(x, { cache: "no-store", headers: h }).then(async (r) => ({ isi: await r.text(), salinan: r.headers.has("x-tersimpan") }), () => ({ isi: "GAGAL", salinan: false })),
        new Promise<{ isi: string; salinan: boolean }>((ok) => setTimeout(() => ok({ isi: "masih menunggu", salinan: false }), s)),
    ]);
    return { ...hasil, dtk: (performance.now() - t) / 1000 };
}, { x: url, s: sabar, h: headers });
const hangatkan = (page: Page, urls: string[]) => page.evaluate((u) => navigator.serviceWorker.controller!.postMessage({ tipe: "hangatkan", urls: u }), urls);
const tersimpan = (page: Page) => page.evaluate(async () => (await Promise.all((await caches.keys()).map(async (k) => (await (await caches.open(k)).keys()).map((r) => r.url.replace(location.origin, ""))))).flat());

test("sinyal macet: salinan dipakai sesudah 3 detik dan bertanda; tanpa salinan tetap menunggu; unduhan lambat tidak diputus", async ({ page }) => {
    test.setTimeout(90_000);
    const url = "/api/form-kontrol/visit?custCode=A";
    const awal = await ambil(page, url);
    expect(awal.salinan).toBe(false);
    await page.waitForTimeout(300);

    mode = "unduhan";
    const unduh = await ambil(page, url);
    expect(unduh.salinan).toBe(false);
    expect(unduh.isi).not.toBe(awal.isi);
    await page.waitForTimeout(300);

    // Jawaban yang tiba sesudah salinan tampil tetap memperbarui salinannya.
    mode = "lambat";
    const lambat = await ambil(page, url);
    expect(lambat).toMatchObject({ isi: unduh.isi, salinan: true });
    expect(lambat.dtk).toBeGreaterThan(2.9);
    expect(lambat.dtk).toBeLessThan(3.9);
    await page.waitForTimeout(1500);

    mode = "macet";
    const macet = await ambil(page, url);
    expect(macet.salinan).toBe(true);
    expect(JSON.parse(macet.isi).ke).toBe(JSON.parse(unduh.isi).ke + 1);
    // Baru saja terbukti macet: permintaan berikutnya tidak menunggu 3 detik lagi.
    expect((await ambil(page, url)).dtk).toBeLessThan(1.5);
    expect((await ambil(page, "/api/form-kontrol/visit?custCode=B")).isi).toBe("masih menunggu");
});

test("angka kantor dan periksa langsung ke Accurate tetap menunggu server; nota memakai salinan yang disiapkan", async ({ page }) => {
    test.setTimeout(60_000);
    const nota = "/api/form-kontrol/nota?salesCode=S&custCode=A&principle=P";
    for (const u of ["/api/form-kontrol/spv-dashboard", `${nota}&sumber=accurate`, `${nota}&sumber=sinkron`]) await ambil(page, u);
    await page.waitForTimeout(300);
    mode = "macet";
    const [kantor, langsung, biasa] = await Promise.all([ambil(page, "/api/form-kontrol/spv-dashboard"), ambil(page, `${nota}&sumber=accurate`), ambil(page, nota)]);
    expect(kantor.isi).toBe("masih menunggu");
    expect(langsung.isi).toBe("masih menunggu");
    expect(biasa.salinan).toBe(true);
});

test("tagihan (layar uang) tidak pernah dijawab dari salinan; kunjungan tetap", async ({ page, context }) => {
    for (const u of ["/api/form-kontrol/tagihan/kasir?tanggal=2026-12-25", "/api/form-kontrol/tagihan?tanggal=2026-12-25", "/api/form-kontrol/beranda"]) await ambil(page, u);
    await context.setOffline(true);
    expect((await ambil(page, "/api/form-kontrol/tagihan/kasir?tanggal=2026-12-25")).isi).toBe("GAGAL");
    expect((await ambil(page, "/api/form-kontrol/tagihan?tanggal=2026-12-25")).isi).toBe("GAGAL");
    expect((await ambil(page, "/api/form-kontrol/beranda")).salinan).toBe(true);
});

test("sesudah menyimpan, salinan yang lebih tua dari kiriman itu tidak dipakai menggantikan jawaban server", async ({ page }) => {
    const url = "/api/form-kontrol/ao-control?date=X";
    await ambil(page, url);
    await page.waitForTimeout(300);
    await page.evaluate(() => fetch("/api/form-kontrol/checkin", { method: "POST" }));
    mode = "lambat";
    expect((await ambil(page, url)).salinan).toBe(false);
});

test("halaman galat dan pengalihan tidak menimpa halaman yang tersimpan; sinyal macet membuka salinannya", async ({ page }) => {
    test.setTimeout(60_000);
    const url = `${alamat}/form-kontrol/visit/A?salesCode=S`;
    await page.goto(url);
    await page.waitForTimeout(300);
    mode = "502";
    await page.goto(url);
    await expect(page.locator("h1")).toHaveText("502 galat");
    mode = "alih";
    await page.goto(url);
    await page.waitForTimeout(300);
    mode = "macet";
    await page.goto(url, { timeout: 8000 });
    await expect(page.locator("h1")).toHaveText("kunjungan");
});

test("ketuk kartu toko saat macet: permintaan Next.js digagalkan sesudah 3 detik hanya bila halaman utuhnya tersimpan", async ({ page }) => {
    test.setTimeout(60_000);
    await hangatkan(page, ["/form-kontrol/visit/A?salesCode=S&date=X"]);
    await expect.poll(() => tersimpan(page), { timeout: 10_000 }).toContain("/form-kontrol/visit/A?salesCode=S&date=X");
    mode = "macet";
    const [ada, belum] = await Promise.all([ambil(page, "/form-kontrol/visit/A?salesCode=S&date=X&_rsc=abc", 5500, { rsc: "1" }), ambil(page, "/form-kontrol/visit/B?salesCode=S&date=X&_rsc=abc", 5500, { rsc: "1" })]);
    expect(ada.isi).toBe("GAGAL");
    expect(ada.dtk).toBeLessThan(3.9);
    expect(belum.isi).toBe("masih menunggu");
});

test("Halaman Saya terbuka tanpa sinyal supaya absen tetap bisa ditekan, tetapi datanya tidak ikut disimpan", async ({ page }) => {
    test.setTimeout(60_000);
    await hangatkan(page, ["/saya"]);
    await expect.poll(() => tersimpan(page), { timeout: 10_000 }).toContain("/saya");
    await ambil(page, "/api/saya");
    expect(await tersimpan(page)).not.toContain("/api/saya");
    mode = "macet";
    await page.goto(`${alamat}/saya`, { timeout: 8000 });
    await expect(page.locator("h1")).toHaveText("kunjungan");
    expect((await ambil(page, "/api/saya", 4000)).isi).toBe("masih menunggu");
});

test("siapkan rute: melanjutkan yang belum, mengisi lagi sesudah sesi berakhir, dan hanya membuang berkas versi lama", async ({ page }) => {
    test.setTimeout(90_000);
    const [A, B, H] = ["/api/form-kontrol/visit?custCode=A", "/api/form-kontrol/visit?custCode=B", "/form-kontrol/visit/A?salesCode=S"];
    // Berkas statis lama + yang masih dirujuk (dua-duanya 9 hari), dan antrean kunjungan di IndexedDB yang tidak boleh tersentuh.
    await page.evaluate(async () => {
        const c = await caches.open((await caches.keys()).find((k) => k.endsWith("-static"))!);
        const lama = { headers: { "x-tersimpan": new Date(Date.now() - 9 * 86_400_000).toISOString() } };
        await c.put("/_next/static/chunks/usang.js", new Response("0", lama));
        await c.put("/_next/static/chunks/a.js", new Response("0", lama));
        await new Promise<void>((ok) => { const r = indexedDB.open("fk-luring", 1); r.onupgradeneeded = () => r.result.createObjectStore("x").put("belum terkirim", 1); r.onsuccess = () => { r.result.close(); ok(); }; });
    });
    await ambil(page, A);
    await page.waitForTimeout(300);
    dilayani = [];
    await hangatkan(page, [A, B, H]);
    await expect.poll(() => tersimpan(page), { timeout: 15_000 }).not.toContain("/_next/static/chunks/usang.js");
    expect(dilayani).toEqual([B, H]);
    expect(await tersimpan(page)).toEqual(expect.arrayContaining([A, B, H, "/_next/static/chunks/a.js", "/offline.html"]));

    mode = "401";
    await ambil(page, A);
    await expect.poll(() => tersimpan(page)).not.toContain(B);
    mode = "normal"; dilayani = [];
    await hangatkan(page, [A, B, H]);
    await expect.poll(() => tersimpan(page), { timeout: 15_000 }).toEqual(expect.arrayContaining([A, B, H]));
    expect(await page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name))).toContain("fk-luring");
});

test("ponsel dipakai bergantian: halaman masuk membuang simpanan akun sebelumnya, dan pramuat akun baru mengambil ulang", async ({ page }) => {
    test.setTimeout(60_000);
    const scope = "/api/form-kontrol/my-scope";
    await hangatkan(page, [scope]);
    await expect.poll(() => tersimpan(page), { timeout: 10_000 }).toContain(scope);
    mode = "sesi habis"; // server mengalihkan ke halaman masuk
    await page.goto(`${alamat}/awal`);
    await expect.poll(() => tersimpan(page)).not.toContain(scope);
    mode = "normal"; akun = "B";
    await page.goto(`${alamat}/awal`);
    await hangatkan(page, [scope]);
    await expect.poll(() => tersimpan(page), { timeout: 10_000 }).toContain(scope);
    mode = "macet";
    expect(JSON.parse((await ambil(page, scope)).isi).akun).toBe("B");
});

test("keluar saat pramuat berjalan: jawaban yang masih di jalan tidak tersimpan lagi dan pramuatnya berhenti", async ({ page }) => {
    test.setTimeout(60_000);
    const rute = ["A1", "A2", "A3"].map((c) => `/api/form-kontrol/visit?custCode=${c}`);
    mode = "lambat";
    await hangatkan(page, rute);
    await expect.poll(() => dilayani.filter((u) => rute.includes(u)).length, { timeout: 10_000 }).toBe(1);
    await page.evaluate(() => navigator.serviceWorker.controller!.postMessage({ tipe: "bersihkan" }));
    await page.waitForTimeout(9000);
    expect((await tersimpan(page)).filter((u) => u.includes("custCode"))).toEqual([]);
    expect(dilayani.filter((u) => rute.includes(u))).toHaveLength(1);
});

test("Beranda: hanya Beranda Sales yang dijawab dari salinan saat sinyal lambat; layar kantor menunggu server", async ({ page }) => {
    test.setTimeout(60_000);
    for (const [siapa, lama] of [["KANTOR", false], ["SALES", true]] as const) {
        mode = "normal"; akun = siapa;
        await page.goto(`${alamat}/`);
        await page.waitForTimeout(300);
        mode = "lambat"; akun = `${siapa}-BARU`;
        await page.goto(`${alamat}/`);
        await expect(page.locator("h1")).toHaveText(lama ? "Halo SALES" : "Halo KANTOR-BARU");
        await page.waitForTimeout(1500);
    }
});
