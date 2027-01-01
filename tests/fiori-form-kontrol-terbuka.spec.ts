/*
 * Tujuan: Sales yang sudah check-in tetap di kunjungan itu sampai check-out (owner 28 Des 2026): menu, tab, dan tautan lain ditahan dengan penjelasan;
 *   alamat lain yang dibuka langsung diganti jalan kembali; kuncinya tetap ada tanpa sinyal dan lepas sesudah check-out; SPV tidak pernah terkunci.
 *   Kunjungan yang di layarnya sudah "Selesai" tidak pernah ditahan, juga saat jawaban server hilang atau terlambat (owner 31 Des 2026).
 * Caller: Playwright lokal (LOCAL_AUTH_BYPASS=true). Dependensi: /api/form-kontrol/* + unggah foto dipalsukan, helpers/stok. Side Effects: foto bila SHOT_DIR diisi.
 */
import { expect, test, type Page } from "@playwright/test";
import { lanjutTanpaStok } from "./helpers/stok";

const json = (body: unknown, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) }), NAV = { timeout: 60_000 } as const;
const HARI = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(new Date()), PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const FOTO = "/api/uploads/form-kontrol/00000000-0000-4000-8000-000000000001.jpg";
const NAMA = "TOKO SITI NURHALIZA RAHMAWATI CONTOH PANJANG", K = { salesCode: "S-01", custCode: "C-01", principle: "CABANG A", date: HARI };
const STORE = { id: "j1", ...K, salesName: "SALES A", custName: NAMA, market: "GT", alamat: "JL. CONTOH 1", kota: "KOTA A", visitFrequency: 4, targetToko: null };
const KUNJUNGAN = `/form-kontrol/visit/C-01?salesCode=S-01&principle=CABANG+A&date=${HARI}`, LAIN = "/form-kontrol?tab=laporan";
type Server = { sales: boolean; sinyal: boolean; masuk: string | null; keluar: string | null; status: string; dibaca: number; /** Toko sudah tidak di rute saat check-in tiba. */ tolak: boolean;
    /** Check-out tersimpan di server, tetapi jawabannya tidak pernah sampai ke ponsel. */ jawabanHilang: boolean; /** Daftar kunjungan terbuka: gagal dibaca, atau dijawab sesudah janji ini. */ kunciGagal: boolean; tunggu: Promise<void> | null };

async function palsu(page: Page, lain: Partial<Server> = {}) {
    const sv: Server = { sales: true, sinyal: true, masuk: null, keluar: null, status: "not_visited", dibaca: 0, tolak: false, jawabanHilang: false, kunciGagal: false, tunggu: null, ...lain };
    await page.route("**/api/uploads/form-kontrol/**", (r) => r.fulfill({ status: 200, contentType: "image/png", body: PNG }));
    await page.route("**/api/upload/form-kontrol", (r) => (sv.sinyal ? r.fulfill(json({ url: FOTO })) : r.abort("internetdisconnected")));
    await page.route("**/api/form-kontrol/**", async (route) => {
        const req = route.request(), p = new URL(req.url()).pathname.replace("/api/form-kontrol/", "");
        if (p === "kunjungan-terbuka") {
            sv.dibaca++;
            if (!sv.sinyal || sv.kunciGagal) return route.abort("internetdisconnected");
            const jawab = json({ rows: sv.sales && sv.masuk && !sv.keluar ? [{ ...K, custName: NAMA, sejak: sv.masuk }] : [] });
            await sv.tunggu;
            return route.fulfill(jawab);
        }
        if (req.method() !== "GET") {
            if (!sv.sinyal) return route.abort("internetdisconnected");
            if (p === "checkin" && sv.tolak) return route.fulfill(json({ kode: "BUKAN_RUTE_HARI_INI", error: "Toko ini tidak ada di rute hari ini, jadi tidak dicatat." }, 409));
            if (p === "checkin") sv.masuk = new Date().toISOString();
            if (p === "ao-control") sv.status = "not_order";
            if (p === "checkout") { sv.keluar = new Date().toISOString(); if (sv.jawabanHilang) return; }
            return route.fulfill(json({ success: true, id: "a1", diajukanKeIt: false, wajah: null }));
        }
        if (p === "my-scope") return route.fulfill(json({ role: sv.sales ? "salesman" : "spv", salesCode: "S-01", salesName: "SALES A", spvName: "SPV A", allowedSalesCodes: ["S-01"], principles: ["CABANG A"] }));
        if (p === "reasons") return route.fulfill(json({ rows: [{ id: "R01", reasonCode: "R01", label: "Stok masih cukup", category: "stok" }] }));
        if (p === "visit") return route.fulfill(json({ store: STORE, sumberOrder: "accapi", titik: null, realisasi: null, limit: null, merch: null, bukanRute: null, satuPerSatu: sv.sales,
            ao: sv.masuk ? { id: "a1", status: sv.status, noOrderReasonCode: sv.status === "not_order" ? "R01" : null, noOrderNote: null, checkinAt: sv.masuk, checkinPhotoUrl: FOTO, checkoutAt: sv.keluar, checkoutPhotoUrl: sv.keluar && FOTO } : null }));
        if (p === "item-super/saran") return route.fulfill(json({ wajib: [], lain: [], tersimpan: [], riwayatTerbaca: true, adaDaftar: false }));
        return route.fulfill(json({ success: true, rows: [] }));
    });
    return sv;
}
const foto = async (page: Page, tombol: string, dialog: string) => {
    await page.locator("main").getByRole("button", { name: tombol }).click();
    const kamera = page.getByRole("dialog", { name: dialog });
    await kamera.locator('input[type="file"]').setInputFiles({ name: "foto.png", mimeType: "image/png", buffer: PNG });
    await kamera.getByRole("button", { name: /Gunakan/ }).click();
};
const checkin = async (page: Page) => {
    await page.goto(KUNJUNGAN, NAV);
    await expect(page.locator("main").getByText("Langkah 1 dari 5 · Check-in")).toBeVisible(NAV);
    await foto(page, "Ambil selfie check-in", "Selfie check-in");
    await expect(page.locator("main").getByText("Langkah 2 dari 5 · Stok")).toBeVisible(NAV);
};
const sampaiCheckout = async (page: Page) => {
    const main = page.locator("main");
    await lanjutTanpaStok(main);
    await main.getByRole("radiogroup", { name: "Hasil kunjungan" }).getByText("Tidak order", { exact: true }).click(); await main.getByLabel("Alasan tidak order").selectOption("R01");
    await main.getByRole("button", { name: "Simpan & lanjut" }).click(); await expect(main.getByText("Langkah 5 dari 5 · Check-out")).toBeVisible(NAV);
    await foto(page, "Ambil foto check-out", "Foto Bukti Kunjungan");
};
const tahan = (page: Page) => page.getByRole("dialog", { name: `Kunjungan di ${NAMA} belum selesai` });
const potret = async (page: Page, nama: string) => { if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/terbuka-${nama}.png`, fullPage: true }); };

test.use({ permissions: ["geolocation"], geolocation: { latitude: -5.147665, longitude: 119.432732 } });

test("sesudah check-in: menu dan tab lain ditahan, alamat langsung diganti jalan kembali, dan terbuka lagi sesudah check-out", async ({ page }) => {
    await palsu(page); await page.setViewportSize({ width: 390, height: 844 });
    await checkin(page); const main = page.locator("main"), alamat = page.url();
    for (const menu of [page.getByRole("navigation", { name: "Navigasi utama" }).getByRole("link").nth(1), main.getByRole("link", { name: "Rute hari ini" }).first()]) {
        await menu.click();
        await expect(tahan(page)).toContainText(/Check-in pukul \d\d\.\d\d WITA, belum check-out\. Selesaikan dulu/);
        expect(page.url()).toBe(alamat);
        await tahan(page).getByRole("button", { name: "Lanjutkan kunjungan" }).click(); await expect(tahan(page)).toBeHidden();
    }
    await main.getByRole("button", { name: "Kembali", exact: true }).click(); // langkah Check-in tidak menawarkan jalan keluar
    await expect(main.getByText("Langkah 1 dari 5 · Check-in")).toBeVisible(); await expect(main.getByRole("button", { name: "Rute hari ini" })).toHaveCount(0);

    await page.goto(LAIN, NAV);
    await expect(main.getByRole("heading", { name: "Selesaikan kunjungan dulu" })).toBeVisible(NAV); await expect(main.getByRole("navigation", { name: "Modul Form Kontrol" })).toHaveCount(0);
    await main.getByRole("link", { name: "Lanjutkan kunjungan" }).click(); await page.waitForURL(/\/visit\/C-01/, NAV);

    await sampaiCheckout(page); await expect(main.getByText("Kunjungan selesai.", { exact: true })).toBeVisible(NAV);
    await main.getByRole("link", { name: "Rute hari ini" }).first().click(); await page.waitForURL(/\/form-kontrol\?tab=ao/, NAV);
    await expect(main.getByRole("navigation", { name: "Modul Form Kontrol" })).toBeVisible(NAV); await expect(tahan(page)).toBeHidden();
});

test("tanpa sinyal kuncinya tetap ada; begitu SPV menyelesaikannya, kuncinya lepas sendiri", async ({ page }) => {
    const sv = await palsu(page, { sinyal: false }); await page.setViewportSize({ width: 390, height: 844 });
    await checkin(page); const main = page.locator("main");
    await page.goto(LAIN, NAV); await expect(main.getByRole("heading", { name: "Selesaikan kunjungan dulu" })).toBeVisible(NAV);
    sv.sinyal = true; sv.masuk = sv.keluar = new Date().toISOString();
    await page.evaluate(() => new Promise<void>((ok) => { const r = indexedDB.open("fk-luring", 1); r.onsuccess = () => { const t = r.result.transaction("antrean", "readwrite"); t.objectStore("antrean").clear(); t.oncomplete = () => { r.result.close(); ok(); }; }; }));
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(main.getByRole("navigation", { name: "Modul Form Kontrol" })).toBeVisible(NAV);
});

test("jawaban check-out hilang lalu halaman dimuat ulang: begitu tertulis Selesai menu terbuka, walau daftar kunjungan terbuka gagal dibaca", async ({ page }) => {
    const sv = await palsu(page, { jawabanHilang: true }); await page.setViewportSize({ width: 390, height: 844 });
    await checkin(page); const main = page.locator("main"); await sampaiCheckout(page); await expect.poll(() => sv.keluar).not.toBeNull();
    sv.kunciGagal = true; await page.goto(LAIN, NAV); await main.getByRole("link", { name: "Lanjutkan kunjungan" }).click(); // catatan check-in masih di ponsel
    await expect(main.getByText("Kunjungan selesai.", { exact: true })).toBeVisible(NAV); await potret(page, "selesai-lepas");
    await main.getByRole("link", { name: "Rute hari ini" }).first().click(); await page.waitForURL(/\/form-kontrol\?tab=ao/, NAV);
    await expect(tahan(page)).toBeHidden(); await expect(main.getByRole("navigation", { name: "Modul Form Kontrol" })).toBeVisible(NAV);
});

test("daftar lama yang tiba sesudah antrean check-out terkirim tidak mengunci lagi di halaman lain", async ({ page }) => {
    const sv = await palsu(page); await page.setViewportSize({ width: 390, height: 844 });
    await checkin(page); const main = page.locator("main"); await expect.poll(() => sv.dibaca).toBeGreaterThan(0);
    await lanjutTanpaStok(main); sv.sinyal = false;
    await main.getByRole("radiogroup", { name: "Hasil kunjungan" }).getByText("Tidak order", { exact: true }).click(); await main.getByLabel("Alasan tidak order").selectOption("R01");
    await main.getByRole("button", { name: "Simpan & lanjut" }).click(); await foto(page, "Ambil foto check-out", "Foto Bukti Kunjungan"); await expect(main.getByText("Kunjungan selesai di ponsel.")).toBeVisible(NAV);
    await main.getByRole("link", { name: "Rute hari ini" }).first().click(); await expect(main.getByRole("navigation", { name: "Modul Form Kontrol" })).toBeVisible(NAV);
    // Sinyal kembali: daftar dibaca server sebelum check-out tiba, layar ponsel mati selagi antrean terkirim, lalu jawabannya baru sampai.
    let lepas = () => {}; sv.tunggu = new Promise<void>((ok) => { lepas = ok; }); sv.sinyal = true; const dibaca = sv.dibaca;
    await page.evaluate(() => window.dispatchEvent(new Event("online"))); await expect.poll(() => sv.dibaca).toBeGreaterThan(dibaca);
    await page.evaluate(() => Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" }));
    await expect.poll(() => sv.keluar, NAV).not.toBeNull(); await expect.poll(() => page.evaluate(() => new Promise<number>((ok) => { const r = indexedDB.open("fk-luring", 1); r.onsuccess = () => { const t = r.result.transaction("antrean").objectStore("antrean").count(); t.onsuccess = () => { r.result.close(); ok(t.result); }; }; }))).toBe(0);
    sv.kunciGagal = true; lepas(); await page.waitForTimeout(500);
    await expect(main.getByRole("heading", { name: "Selesaikan kunjungan dulu" })).toHaveCount(0); expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("fk-terbuka-")))).toEqual([]);
});

test("check-in tanpa sinyal yang kemudian ditolak server tidak mengurung Sales: menu terbuka lagi dan kunjungannya bisa dikirim ke SPV", async ({ page }) => {
    const sv = await palsu(page, { sinyal: false }); await page.setViewportSize({ width: 344, height: 882 });
    await checkin(page); const main = page.locator("main");
    await page.goto(LAIN, NAV); await expect(main.getByRole("heading", { name: "Selesaikan kunjungan dulu" })).toBeVisible(NAV);
    sv.sinyal = true; sv.tolak = true; await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(main.getByRole("navigation", { name: "Modul Form Kontrol" })).toBeVisible(NAV); await page.goto("/form-kontrol?tab=ao", NAV);
    await expect(main.getByText("Kiriman tanpa sinyal ditolak server.")).toBeVisible(NAV); await expect(main.getByRole("button", { name: /Kirim ke SPV/ })).toBeVisible(); await potret(page, "ditolak");
    await page.getByRole("navigation", { name: "Navigasi utama" }).getByRole("link").nth(1).click(); await expect(tahan(page)).toBeHidden();
});

test("keluar akun yang gagal karena tanpa sinyal tidak membuka kunci kunjungan", async ({ page }) => {
    const sv = await palsu(page); await page.route("**/api/auth/sign-out", (r) => r.abort("internetdisconnected")); await checkin(page); sv.sinyal = false;
    await page.getByRole("button", { name: /^Menu profil/ }).click(); await page.getByRole("button", { name: /^Keluar/ }).click(); await expect(page.getByText("Keluar belum berhasil.")).toBeVisible(NAV);
    await page.goto(LAIN, NAV); await expect(page.locator("main").getByRole("heading", { name: "Selesaikan kunjungan dulu" })).toBeVisible(NAV);
});

test("SPV yang check-in atas nama Sales tetap bisa membuka menu lain", async ({ page }) => {
    await palsu(page, { sales: false }); await page.setViewportSize({ width: 390, height: 844 });
    await checkin(page); await page.locator("main").getByRole("link", { name: "Rute hari ini" }).first().click(); await page.waitForURL(/\/form-kontrol\?tab=ao/, NAV); await expect(tahan(page)).toBeHidden();
});

for (const lebar of [320, 344, 390]) test(`ponsel ${lebar} px: layar tahan dan dialognya tidak melebar, tombolnya cukup besar`, async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: lebar, height: 860 }, hasTouch: true, isMobile: true }), page = await ctx.newPage();
    await palsu(page, { masuk: new Date().toISOString() });
    const cek = async (nama: string) => {
        // Dialog membuka dengan gerakan membesar; diukur sesudah gerakannya selesai.
        await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => null))));
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), nama).toBeLessThanOrEqual(0);
        for (const t of await page.locator("main .fi-btn:visible, dialog[open] .fi-btn:visible").all()) { const b = (await t.boundingBox())!; expect(b.height, `${nama}: ${await t.innerText()}`).toBeGreaterThanOrEqual(43.5); expect(b.x + b.width, nama).toBeLessThanOrEqual(lebar); }
        await potret(page, `${lebar}-${nama}`);
    };
    await page.goto(LAIN, NAV); await expect(page.getByRole("heading", { name: "Selesaikan kunjungan dulu" })).toBeVisible(NAV); await cek("layar");
    await page.getByRole("navigation", { name: "Navigasi utama" }).getByRole("link").nth(1).tap(); await expect(tahan(page)).toBeVisible(); await cek("dialog");
    await ctx.close();
});
