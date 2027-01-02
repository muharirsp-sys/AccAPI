/*
 * Tujuan: Nomor telepon toko (owner 29 Des 2026): langkah Telepon di kunjungan pada tiap keadaan (nomor tercatat, belum ada nomor, toko sama berkode lain, belum dapat, sudah dipastikan, tanpa sinyal, ditolak server) di 320, 344, dan 390 px
 *   layar sentuh, serta tab Telepon Toko untuk kantor.
 * Caller: Playwright lokal (LOCAL_AUTH_BYPASS=true). Dependensi: /api/form-kontrol/* di-mock; semua nomor rekaan; tidak menyentuh DB. Side Effects: Tangkapan di test-results/telepon.
 */
import { expect, test, type Locator, type Page } from "@playwright/test";

const json = (body: unknown, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) });
const NAV = { timeout: 90_000 } as const, HARI_INI = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(new Date());
const URL_KUNJUNGAN = `/form-kontrol/visit/C-01?salesCode=S-01&principle=CABANG+A&date=${HARI_INI}`;
type Telepon = { nomor: string | null; asal: string | null; sudah: boolean; belum: string | null; sama?: { kode: string; nama: string; alamat: string | null; nomor: string } } | null;
type K = { telepon: Telepon; ao?: Record<string, unknown>; tulis: { jalur: string; body: Record<string, unknown> }[]; jawab?: (jalur: string) => { status: number; body: object } | "putus" | undefined; baris?: unknown[] };

async function mock(page: Page, k: K, peran = "salesman") {
    await page.route("**/api/uploads/form-kontrol/**", (r) => r.fulfill({ status: 200, contentType: "image/png", body: "" }));
    await page.route("**/api/form-kontrol/**", async (route) => {
        const req = route.request(), p = new URL(req.url()).pathname.replace("/api/form-kontrol/", "");
        if (req.method() !== "GET") {
            const h = k.jawab?.(p); if (h === "putus") return route.abort();
            k.tulis.push({ jalur: p, body: req.postDataJSON() });
            return route.fulfill(h ? json(h.body, h.status) : json({ success: true, id: "a1" }));
        }
        if (p === "my-scope") return route.fulfill(json({ role: peran, salesCode: peran === "salesman" ? "S-01" : null, salesName: "SALES A", spvName: "SPV A", allowedSalesCodes: peran === "salesman" ? ["S-01"] : null, principles: ["CABANG A"] }));
        if (p === "reasons") return route.fulfill(json({ rows: [["R01", "Stok masih cukup"], ["R05", "Pemilik tidak ada"], ["R15", "Toko tutup"]].map(([c, label]) => ({ id: c, reasonCode: c, label, category: "x" })) }));
        if (p === "nota") return route.fulfill(json({ ok: true, nota: null, diForm: [] }));
        if (p === "stok") return route.fulfill(json({ siap: true, alasan: null, berikutnya: { hari: 7, tanggal: null }, dicatat: true, lewat: null, program: [], barang: [] }));
        if (p === "pengiriman") return route.fulfill(json({ kirim: [], retur: [], hariIni: HARI_INI }));
        if (p === "item-super/saran") return route.fulfill(json({ wajib: [], lain: [], tersimpan: [], riwayatTerbaca: true, adaDaftar: false }));
        if (p === "telepon") return route.fulfill(json({ rows: k.baris ?? [] }));
        if (p === "visit") return route.fulfill(json({ store: { id: "j1", salesCode: "S-01", salesName: "SALES A", custCode: "C-01", custName: "PELANGGAN A", market: "GT", alamat: "JL. CONTOH 1", kota: "KOTA A", principle: "CABANG A", visitFrequency: 4, targetToko: null },
            sumberOrder: "accapi", titik: null, realisasi: null, limit: null, merch: null, bukanRute: null, nka: false, cekOutlet: null, kredit: null, telepon: k.telepon,
            ao: { id: "a1", status: "not_visited", noOrderReasonCode: null, noOrderNote: null, checkinAt: `${HARI_INI}T08:10:00+08:00`, checkinPhotoUrl: "/api/uploads/form-kontrol/in.jpg", checkoutAt: null, checkoutPhotoUrl: null, invoiceNumber: null, orderRef: null,
                orderDicatatPada: null, stokDicatatPada: `${HARI_INI}T08:12:00+08:00`, stokLewat: null, ...k.ao } }));
        return route.fulfill(json({ rows: [], total: 0 }));
    });
}
async function buka(page: Page, k: K) { await mock(page, k); await page.goto(URL_KUNJUNGAN, NAV); return page.locator("main"); }
/** Tidak ada yang melewati layar, dan tombol serta isian nomor telepon cukup besar untuk jari, di tiga lebar ponsel. */
async function rapi(page: Page, main: Locator, nama: string) {
    for (const lebar of [320, 344, 390]) {
        await page.setViewportSize({ width: lebar, height: 780 });
        expect(await page.evaluate(() => { const m = document.querySelector("main"); return document.documentElement.scrollWidth <= innerWidth && (!m || m.scrollWidth <= m.clientWidth + 1); }), `${nama} ${lebar}`).toBe(true);
        for (const b of await main.locator(".fi-panel", { has: page.getByRole("heading", { name: "Nomor telepon toko" }) }).locator("button:visible, input:visible, select:visible").all()) {
            const k = (await b.boundingBox())!;
            expect(k.x >= 0 && k.x + k.width <= lebar, `${nama} ${lebar}: isian melewati layar`).toBe(true);
            expect(k.height, `${nama} ${lebar}: ${await b.innerText().catch(() => "")}`).toBeGreaterThanOrEqual(43.5);
        }
        // Baris langkah: keenamnya terlihat utuh, tidak ada yang terpotong di ujung.
        for (const alur of await main.getByRole("list", { name: "Langkah kunjungan" }).all()) expect(await alur.evaluate((e) => e.scrollWidth - e.clientWidth), `${nama} ${lebar}: baris langkah terpotong`).toBeLessThanOrEqual(0);
        await page.screenshot({ path: `test-results/telepon/${nama}-${lebar}.png`, fullPage: true });
    }
}
const kiriman = (k: K) => k.tulis.filter((x) => x.jalur === "telepon").map(({ body }) => ({ nomor: body.nomor, belum: body.belum }));

test.describe.configure({ timeout: 180_000 });
test.describe("kunjungan di ponsel", () => {
    test.use({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, permissions: ["geolocation"], geolocation: { latitude: -5.147665, longitude: 119.432732 } });
    test.beforeEach(async ({ page }) => { await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" }); });

    test("nomor tercatat di Accurate: masih benar, sudah ganti, atau belum tahu; tidak bisa lanjut tanpa menjawab", async ({ page }) => {
        const k: K = { telepon: { nomor: "081234567801", asal: "accurate", sudah: false, belum: null }, tulis: [] }, main = await buka(page, k);
        await expect(main.getByText("Langkah 3 dari 6 · Telepon toko")).toBeVisible(NAV);
        await expect(main.getByText("0812-3456-7801")).toBeVisible();
        const simpan = main.getByRole("button", { name: "Simpan & lanjut" });
        await expect(simpan).toBeDisabled(); await expect(main.getByText("Pilih apakah nomornya masih benar")).toBeVisible();
        await rapi(page, main, "tercatat");
        await main.getByRole("button", { name: "Sudah ganti" }).tap();
        await main.getByLabel("Nomor yang baru").fill("0812");
        await expect(simpan).toBeDisabled(); await expect(main.getByText(/Nomor belum lengkap/)).toBeVisible();
        await rapi(page, main, "ganti-kurang");
        await main.getByRole("button", { name: "Belum tahu" }).tap();
        await expect(main.getByText("Pilih alasannya")).toBeVisible();
        await rapi(page, main, "belum-tahu");
        await main.getByRole("button", { name: "Masih benar" }).tap();
        await simpan.tap();
        await expect(main.getByText("Langkah 5 dari 6 · Hasil kunjungan")).toBeVisible();
        expect(kiriman(k)).toEqual([{ nomor: "081234567801", belum: undefined }]);
        // Sesudah dipastikan nomornya ada di kepala halaman dan bisa diubah.
        await expect(main.getByRole("link", { name: "0812-3456-7801" })).toHaveAttribute("href", "tel:081234567801");
        await main.getByRole("button", { name: "Ubah nomor telepon toko" }).tap();
        await main.getByLabel("Nomor yang baru").fill("+62 812 3456 7802");
        await rapi(page, main, "ubah");
        await simpan.tap();
        await expect(main.getByRole("link", { name: "0812-3456-7802" })).toBeVisible();
        expect(kiriman(k)[1]).toEqual({ nomor: "081234567802", belum: undefined });
    });

    test("toko tanpa nomor: wajib diminta, HP Sales ditolak, dan ada pilihan jujur bila belum dapat", async ({ page }) => {
        const k: K = { telepon: { nomor: null, asal: null, sudah: false, belum: null }, tulis: [] }, main = await buka(page, k);
        k.jawab = (p) => (p === "telepon" ? { status: 409, body: { kode: "TELEPON_SALES", error: "Nomor ini terdaftar sebagai HP Sales. Isi nomor milik toko." } } : undefined);
        const isian = main.getByLabel("Nomor telepon toko"), simpan = main.getByRole("button", { name: "Simpan & lanjut" });
        await expect(isian).toBeVisible(NAV); await expect(simpan).toBeDisabled();
        await rapi(page, main, "tanpa-nomor");
        await isian.fill("0812 3456 7800"); await simpan.tap();
        await expect(main.getByRole("alert").filter({ hasText: "terdaftar sebagai HP Sales" })).toBeVisible();
        await rapi(page, main, "ditolak");
        k.jawab = undefined;
        await main.getByRole("button", { name: "Belum dapat nomornya" }).tap();
        await main.getByLabel("Kenapa belum dapat?").selectOption("pemilik_tidak_ada");
        await rapi(page, main, "belum-dapat");
        await main.getByRole("button", { name: "Batal, isi nomor" }).tap(); await expect(isian).toBeVisible();
        await main.getByRole("button", { name: "Belum dapat nomornya" }).tap(); await main.getByLabel("Kenapa belum dapat?").selectOption("tidak_mau");
        await simpan.tap();
        await expect(main.getByText(/Langkah 5 dari 6/)).toBeVisible();
        expect(kiriman(k).at(-1)).toEqual({ nomor: undefined, belum: "tidak_mau" });
        // Kembali ke langkahnya: alasannya tampil dan nomor masih bisa diisi pada kunjungan yang sama.
        await main.getByRole("button", { name: "Kembali" }).tap();
        await expect(main.getByText("Nomornya belum didapat.")).toBeVisible();
        await rapi(page, main, "kembali");
        await main.getByRole("button", { name: "Lanjut", exact: true }).tap(); await expect(main.getByText(/Langkah 5 dari 6/)).toBeVisible();
    });

    test("toko yang sama dengan kode lain: cukup dipastikan Sales, nomornya dipakai tanpa diminta lagi", async ({ page }) => {
        const k: K = { telepon: { nomor: null, asal: null, sudah: false, belum: null, sama: { kode: "C-02", nama: "PELANGGAN A, TK", alamat: "JL. CONTOH 1 SAMPING TOKO DENGAN NAMA PANJANG, KEL. CONTOH KEC. CONTOH", nomor: "081234567809" } }, tulis: [] }, main = await buka(page, k);
        const simpan = main.getByRole("button", { name: "Simpan & lanjut" }), isian = main.getByLabel("Nomor telepon toko", { exact: true });
        await expect(main.getByText("Apakah itu toko ini juga?")).toBeVisible(NAV); await expect(simpan).toBeDisabled(); await expect(isian).toHaveCount(0);
        await rapi(page, main, "kembar");
        await main.getByRole("button", { name: "Bukan", exact: true }).tap(); await expect(main.getByRole("textbox", { name: /Nomor telepon toko/ })).toBeVisible(); await expect(simpan).toBeDisabled();
        await rapi(page, main, "kembar-bukan");
        await main.getByRole("button", { name: "Ya, toko yang sama" }).tap(); await expect(main.getByText("0812-3456-7809")).toBeVisible();
        await rapi(page, main, "kembar-ya");
        await page.emulateMedia({ colorScheme: "dark" }); await page.screenshot({ path: "test-results/telepon/kembar-gelap.png", fullPage: true });
        await simpan.tap();
        await expect(main.getByText("Langkah 5 dari 6 · Hasil kunjungan")).toBeVisible();
        expect(kiriman(k)).toEqual([{ nomor: "081234567809", belum: undefined }]);
    });

    test("sudah dipastikan, toko tutup, atau tidak terbaca = langkahnya tidak ada; tanpa sinyal jawabannya disimpan di ponsel", async ({ page }) => {
        const k: K = { telepon: { nomor: "081234567801", asal: "kunjungan", sudah: true, belum: null }, tulis: [] }, main = await buka(page, k);
        await expect(main.getByText(/Langkah 4 dari 5/)).toBeVisible(NAV); await expect(main.getByRole("link", { name: "0812-3456-7801" })).toBeVisible();
        await rapi(page, main, "sudah");
        k.telepon = null; await page.reload(); await expect(main.getByText(/Langkah 4 dari 5/)).toBeVisible(NAV);
        k.telepon = { nomor: null, asal: null, sudah: false, belum: null }; k.ao = { stokLewat: "toko_tutup" };
        await page.reload(); await expect(main.getByText(/Langkah \d dari 5/)).toBeVisible(NAV); await expect(main.getByLabel("Nomor telepon toko")).toHaveCount(0);
        k.ao = {}; k.jawab = (p) => (p === "telepon" ? "putus" : undefined);
        await page.reload(); await main.getByLabel("Nomor telepon toko").fill("0411 870 1234", NAV); await main.getByRole("button", { name: "Simpan & lanjut" }).tap();
        await expect(main.getByText(/Langkah 5 dari 6/)).toBeVisible(); await expect(main.getByRole("link", { name: "04118701234" })).toBeVisible();
        await page.reload(); await expect(main.getByText(/Langkah 4 dari 5/)).toBeVisible(NAV); await expect(main.getByRole("link", { name: "04118701234" })).toBeVisible();
    });

    test("server meminta nomor dulu saat hasil disimpan: langkahnya dibuka tanpa memuat ulang", async ({ page }) => {
        const k: K = { telepon: null, tulis: [] }, main = await buka(page, k);
        k.jawab = (p) => (p === "ao-control" ? { status: 409, body: { kode: "TELEPON_BELUM_DIJAWAB", error: "Nomor telepon toko ini belum dipastikan." } } : undefined);
        await main.getByRole("radiogroup", { name: "Hasil kunjungan" }).getByText("Tidak order", { exact: true }).tap(NAV);
        await main.getByLabel("Alasan tidak order").selectOption("R01");
        await main.getByRole("button", { name: "Simpan & lanjut" }).tap();
        await expect(main.getByLabel("Nomor telepon toko")).toBeVisible(); await expect(main.getByText("Pastikan dulu nomor telepon toko, lalu simpan lagi.")).toBeVisible();
    });
});

const baris = (kode: string, o: object = {}) => ({ kode, nama: `TOKO CONTOH DENGAN NAMA PANJANG ${kode}`, kota: "KOTA A", principal: ["CABANG A"], sales: ["SALES A"], nomor: null, oleh: null, pada: null, sama: 0, belum: null, ...o });
test("tab Telepon Toko: kelompok, pencarian, unduhan, dan ponsel", async ({ page }) => {
    const k: K = { telepon: null, tulis: [], baris: [baris("C-01", { nomor: "081234567801", oleh: "SALES A", pada: "2026-12-29", sama: 1 }), baris("C-02", { nomor: "081234567801", oleh: "SALES B", pada: "2026-12-29", sama: 1, principal: ["CABANG A", "CABANG B"] }), baris("C-03", { belum: "tidak_mau" }), baris("C-04")] };
    await mock(page, k, "admin"); await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto("/form-kontrol?tab=telepon", NAV);
    const main = page.locator("main"), kelompok = main.getByRole("group", { name: "Keadaan nomor" });
    await expect(main.getByText("2 dari 4 toko sudah ada nomornya")).toBeVisible(NAV);
    await expect(main.getByRole("cell", { name: "Toko tidak mau memberi nomor" })).toBeVisible(); await expect(main.getByRole("cell", { name: "Belum ditanyakan" })).toBeVisible();
    await kelompok.getByRole("button", { name: "Dipakai beberapa toko (2)" }).click();
    await expect(main.getByText("Sama dengan 1 toko lain").first()).toBeVisible();
    await page.screenshot({ path: "test-results/telepon/tab-1366.png", fullPage: true });
    await main.getByLabel("Principal").selectOption("CABANG B"); await expect(kelompok.getByRole("button", { name: "Sudah ada nomor (1)" })).toBeVisible();
    const unduhan = page.waitForEvent("download"); await main.getByRole("button", { name: "Unduh Excel (1 toko)" }).click();
    expect((await unduhan).suggestedFilename()).toBe(`Telepon toko ${HARI_INI}.xlsx`);
    await main.getByLabel("Principal").selectOption(""); await main.getByLabel("Cari toko").fill("c-03"); await expect(kelompok.getByRole("button", { name: "Belum ada nomor (1)" })).toBeVisible();
    await main.getByLabel("Cari toko").fill("");
    for (const lebar of [320, 344, 390]) {
        await page.setViewportSize({ width: lebar, height: 780 });
        expect(await page.evaluate(() => { const m = document.querySelector("main"); return document.documentElement.scrollWidth <= innerWidth && (!m || m.scrollWidth <= m.clientWidth + 1); }), String(lebar)).toBe(true);
        await page.screenshot({ path: `test-results/telepon/tab-${lebar}.png`, fullPage: true });
    }
});
