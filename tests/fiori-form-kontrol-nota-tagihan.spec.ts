/*
 * Tujuan: Form Kontrol owner 16 Nov 2026 — (1) Merchandising nonaktif: Check-in → Status → [Order] → Check-out (4 langkah tampil, tanpa POST
 *   merchandising); (2) nota belum lunas toko tampil (keluar/tertagih/sisa, umur per nota, pembayaran Incaso) dan toko bernota WAJIB mencatat
 *   hasil tagih di langkah Status (payload `tagihan`), toko tanpa nota tidak ditanya; (3) selfie check-in: wajah tidak cocok = pesan, kunjungan
 *   tetap lanjut; (4) layar Incaso Tagihan Kunjungan: saringan bawaan tidak tertagih & tidak order. Ponsel 390 px tanpa gulir menyamping.
 * Caller: Playwright lokal (LOCAL_AUTH_BYPASS=true): `PLAYWRIGHT_BASE_URL=http://localhost:3001 npx playwright test tests/fiori-form-kontrol-nota-tagihan.spec.ts`.
 * Dependensi: /api/form-kontrol/* + /api/upload/form-kontrol di-mock (tanpa DB, tanpa Accurate, tanpa FastAPI).
 * Side Effects: Tangkapan di test-results/nota-tagihan.
 */
import { expect, test, type Page, type Request } from "@playwright/test";
import { lanjutTanpaStok } from "./helpers/stok";

const json = (body: unknown, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) });
const NAV = { timeout: 60_000 } as const;
const HARI_INI = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(new Date());
const jam = (hhmm: string) => `${HARI_INI}T${hhmm}:00+08:00`;
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const SCOPE = { role: "salesman", salesCode: "S-01", salesName: "SALES A", spvName: "SPV A", allowedSalesCodes: ["S-01"], principles: ["CABANG A"] };
const STORE = { id: "j1", salesCode: "S-01", salesName: "SALES A", custCode: "C-01", custName: "PELANGGAN A", market: "GT", alamat: "JL. CONTOH 1", kota: "KOTA A",
    principle: "CABANG A", visitFrequency: 4, targetToko: 2_000_000 };
const URL_KUNJUNGAN = `/form-kontrol/visit/C-01?salesCode=S-01&principle=CABANG+A&date=${HARI_INI}`;
const NOTA = {
    sumber: "accurate", dibacaPada: jam("08:12"), dicocokkan: null, terpotong: false, customerNo: "C-01-A",
    nota: [
        { id: 11, nomor: "INV/2610/KN0001", tanggal: "2026-10-02", jatuhTempo: "2026-11-01", nilai: 2_000_000, tertagih: 500_000, sisa: 1_500_000, umur: 45, lewatTempo: 15 },
        { id: 12, nomor: "INV/2611/KN0009", tanggal: "2026-11-10", jatuhTempo: "2026-12-10", nilai: 800_000, tertagih: 0, sisa: 800_000, umur: 6, lewatTempo: null },
    ],
    ringkas: { jumlah: 2, nilai: 2_800_000, tertagih: 500_000, sisa: 2_300_000, umurMaks: 45, lewatTempo: 1 },
    bayar: [{ fakturId: 11, tanggal: "2026-11-05", nomor: "PL/2611/0042", metode: "CASH_OTHER", nominal: 500_000 }],
};
const TANPA_NOTA = { ...NOTA, nota: [], bayar: [], ringkas: { jumlah: 0, nilai: 0, tertagih: 0, sisa: 0, umurMaks: 0, lewatTempo: 0 } };

type K = { status: string; checkin: boolean; nota: unknown; wajah?: { status: string; skor: number | null }; menunggu?: Record<number, number> };

async function mockFk(page: Page, k: K) {
    const tulis: Request[] = [];
    await page.route("**/api/uploads/form-kontrol/**", (r) => r.fulfill({ status: 200, contentType: "image/png", body: PNG }));
    await page.route("**/api/upload/form-kontrol", (r) => { tulis.push(r.request()); return r.fulfill(json({ url: "/api/uploads/form-kontrol/selfie.jpg" })); });
    await page.route("**/api/form-kontrol/**", async (route) => {
        const req = route.request();
        const p = new URL(req.url()).pathname.replace("/api/form-kontrol/", "");
        if (req.method() !== "GET") tulis.push(req);
        if (p === "my-scope") return route.fulfill(json(SCOPE));
        if (p === "reasons") return route.fulfill(json({ rows: [{ id: "R01", reasonCode: "R01", label: "Stok masih cukup", category: "stok" },
            { id: "R15", reasonCode: "R15", label: "Toko tutup", category: "kunjungan" }] }));
        if (p === "nota") return route.fulfill(json({ ok: true, nota: k.nota, diForm: [11], menunggu: k.menunggu ?? {} }));
        if (p === "checkin") { k.checkin = true; return route.fulfill(json({ success: true, id: "a1", diajukanKeIt: false, wajah: k.wajah ?? { status: "cocok", skor: 0.8 } })); }
        if (p === "ao-control" && req.method() === "POST") { k.status = String(req.postDataJSON().status); return route.fulfill(json({ success: true, id: "a1" })); }
        if (p === "visit") {
            return route.fulfill(json({ store: STORE, sumberOrder: "accapi", titik: null, realisasi: null, limit: null, stok: [], merch: null, bukanRute: null,
                ao: k.checkin ? { id: "a1", status: k.status, noOrderReasonCode: null, noOrderNote: null, checkinAt: jam("08:10"), checkinPhotoUrl: "/api/uploads/form-kontrol/in.jpg",
                    checkoutAt: null, checkoutPhotoUrl: null, invoiceNumber: null, orderRef: null, orderDicatatPada: null } : null }));
        }
        if (p === "item-super/saran") return route.fulfill(json({ wajib: [], lain: [], tersimpan: [], riwayatTerbaca: true, adaDaftar: false }));
        return route.fulfill(json({ success: true, id: "x" }));
    });
    return tulis;
}
const postKe = (tulis: Request[], akhir: string) => tulis.filter((r) => new URL(r.url()).pathname.endsWith(akhir)).map((r) => r.postDataJSON());
async function noOverflow(page: Page) {
    expect(await page.evaluate(() => { const m = document.querySelector("main"); return document.documentElement.scrollWidth <= innerWidth && (!m || m.scrollWidth <= m.clientWidth + 1); })).toBe(true);
}

test.use({ permissions: ["geolocation"], geolocation: { latitude: -5.147665, longitude: 119.432732 } });
test.beforeEach(async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" });
    page.on("dialog", (d) => { throw new Error(`window.${d.type()} masih dipakai: ${d.message()}`); });
});

test("Nota belum lunas tampil; tidak order + tidak tertagih wajib dicatat; langsung check-out tanpa Merchandising", async ({ page }) => {
    const k: K = { status: "not_visited", checkin: true, nota: NOTA };
    const tulis = await mockFk(page, k);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(URL_KUNJUNGAN, NAV);
    const main = page.locator("main");
    await lanjutTanpaStok(main);
    await expect(main.getByText("Langkah 4 dari 5 · Hasil kunjungan")).toBeVisible(NAV);
    await expect(main.getByRole("list", { name: "Langkah kunjungan" })).not.toContainText("Merchandising");
    // Ringkasan nota: jumlah, sisa, umur tertua, lewat tempo; rincian per nota + pembayaran Incaso.
    const ringkas = main.getByText("2 nota belum lunas · sisa");
    await expect(ringkas).toBeVisible(NAV);
    await ringkas.click();
    const daftar = main.getByRole("list", { name: "Nota belum lunas" });
    await expect(daftar.getByRole("listitem")).toHaveCount(2);
    await expect(daftar.getByRole("listitem").first()).toContainText("INV/2610/KN0001");
    await expect(daftar.getByRole("listitem").first()).toContainText("45 hari · lewat tempo 15 hari");
    await expect(daftar.getByRole("listitem").first()).toContainText("PL/2611/0042");
    await expect(main.getByText(/Keluar Rp\s?2\.800\.000 · tertagih Rp\s?500\.000/)).toBeVisible();

    await main.getByRole("radiogroup", { name: "Hasil kunjungan" }).getByText("Tidak order", { exact: true }).click();
    await main.getByLabel("Alasan tidak order").selectOption("R01");
    const simpan = main.getByRole("button", { name: "Simpan & lanjut" });
    await expect(simpan).toHaveAttribute("aria-disabled", "true");
    await expect(page.getByText("Pilih hasil tagih nota").first()).toBeVisible();
    await main.getByRole("radiogroup", { name: "Hasil tagih nota" }).getByText("Tidak tertagih", { exact: true }).click();
    await main.getByLabel("Alasan tidak tertagih").selectOption("JANJI_BAYAR");
    await main.getByLabel("Catatan tagih").fill("bayar Kamis");
    await noOverflow(page);
    await page.screenshot({ path: "test-results/nota-tagihan/status-tagihan-390.png", fullPage: true });
    await simpan.click();

    await expect(main.getByText("Langkah 5 dari 5 · Check-out")).toBeVisible(NAV);
    await expect(page.getByRole("list", { name: "Langkah kunjungan" })).toContainText("Item super dilewati");
    await expect(main.getByText("Tidak tertagih · Janji bayar di kunjungan berikut")).toBeVisible();
    expect(postKe(tulis, "/ao-control")).toEqual([{ salesCode: "S-01", custCode: "C-01", principle: "CABANG A", date: HARI_INI, status: "not_order",
        noOrderReasonCode: "R01", noOrderNote: "", kondisiToko: null, kondisiCatatan: null, kunjungan: true, tagihan: { status: "tidak_tertagih", alasan: "JANJI_BAYAR", catatan: "bayar Kamis" } }]);
    expect(postKe(tulis, "/merchandising")).toHaveLength(0);
});

test("Nota dari data kita: jam cocok tampil, periksa langsung ke Accurate; sisa berubah saat menyimpan = daftar terbaru, isian tetap", async ({ page }) => {
    const k: K = { status: "not_visited", checkin: true, nota: { ...NOTA, sumber: "data", dicocokkan: jam("05:00") } };
    await mockFk(page, k);
    const langsung = { ...NOTA, nota: [{ ...NOTA.nota[0], tertagih: 1_400_000, sisa: 600_000 }, NOTA.nota[1]], ringkas: { ...NOTA.ringkas, tertagih: 1_400_000, sisa: 1_400_000 } };
    const diminta: (string | null)[] = [];
    let sisaBaru = false;
    await page.route("**/api/form-kontrol/nota?**", (r) => {
        const sumber = new URL(r.request().url()).searchParams.get("sumber");
        diminta.push(sumber);
        return r.fulfill(json({ ok: true, nota: sumber === "accurate" ? (sisaBaru ? langsung : NOTA) : k.nota, diForm: [11], menunggu: {} }));
    });
    await page.route("**/api/form-kontrol/ao-control", (r) => r.request().method() !== "POST" ? r.fallback()
        : r.fulfill(json({ ok: false, kode: "NOTA_TIDAK_COCOK", error: "Nota INV/2610/KN0001: nominal melebihi sisa." }, 409)));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(URL_KUNJUNGAN, NAV);
    const main = page.locator("main");
    await lanjutTanpaStok(main);
    await main.getByText("2 nota belum lunas · sisa").click(NAV);
    await expect(main.getByText(/Data dicocokkan dengan Accurate .* 05\.00 WITA\. Bila toko mengaku sudah bayar, tekan Periksa langsung ke Accurate\./)).toBeVisible();
    const periksa = main.getByRole("button", { name: "Periksa langsung ke Accurate" });
    await noOverflow(page);
    await page.setViewportSize({ width: 390, height: 1300 });
    await page.screenshot({ path: `${process.env.SHOT_DIR ?? "test-results/nota-tagihan"}/data-kita-390.png`, fullPage: true });
    await periksa.click();
    await expect(main.getByText(/Langsung dari Accurate, .* 08\.12 WITA\./)).toBeVisible();
    await expect(periksa).toHaveCount(0);
    expect(diminta.at(-1)).toBe("accurate");
    await expect(main.getByRole("link", { name: "Laporkan buktinya" })).toHaveAttribute("href", "/kredit?lapor=C-01-A");

    // Incaso menginput pelunasan sesudah daftar dibaca: server menolak, layar menampilkan sisa terbaru tanpa membuang isian.
    sisaBaru = true;
    await main.getByRole("radiogroup", { name: "Hasil kunjungan" }).getByText("Tidak order", { exact: true }).click();
    await main.getByLabel("Alasan tidak order").selectOption("R01");
    await main.getByRole("radiogroup", { name: "Hasil tagih nota" }).getByText("Tertagih", { exact: true }).click();
    await main.getByLabel("Nota INV/2610/KN0001 dibayar").check();
    await main.getByRole("button", { name: "+ Tunai" }).click();
    await main.getByRole("button", { name: "Ambil foto bukti bayar" }).click();
    const kamera = page.getByRole("dialog", { name: "Foto Bukti Kunjungan" });
    await kamera.locator('input[type="file"]').setInputFiles({ name: "kwitansi.png", mimeType: "image/png", buffer: PNG });
    await kamera.getByRole("button", { name: /Gunakan/ }).click();
    await expect(main.getByRole("button", { name: "Ganti foto" })).toBeVisible(NAV);
    await main.getByRole("button", { name: "Simpan & lanjut" }).click();
    await expect(main.getByText(/nominal melebihi sisa/)).toBeVisible();
    await expect(main.getByText(/2 nota belum lunas · sisa Rp\s?1\.400\.000/)).toBeVisible();
    await expect(main.getByLabel(/Nominal dibayar INV\/2610\/KN0001/)).toHaveValue("1500000");
    await expect(main.getByRole("button", { name: "Ganti foto" })).toBeVisible();
    await page.setViewportSize({ width: 390, height: 1900 });
    await page.screenshot({ path: `${process.env.SHOT_DIR ?? "test-results/nota-tagihan"}/sisa-berubah-390.png`, fullPage: true });
});

for (const satuSatunya of [false, true]) test(`Nota tercentang ternyata sudah lunas (${satuSatunya ? "satu-satunya nota" : "masih ada nota lain"}): tetap tampil, harus dilepas; pembayaran tidak hilang diam-diam`, async ({ page }) => {
    const awal = { ...NOTA, sumber: "data", dicocokkan: jam("05:00"), ...(satuSatunya ? { nota: [NOTA.nota[0]], ringkas: { ...NOTA.ringkas, jumlah: 1, sisa: 1_500_000 } } : {}) };
    const sisa = { ...NOTA, nota: satuSatunya ? [] : [NOTA.nota[1]], ringkas: { ...NOTA.ringkas, jumlah: satuSatunya ? 0 : 1, sisa: satuSatunya ? 0 : 800_000 } };
    const k: K = { status: "not_visited", checkin: true, nota: awal };
    const tulis = await mockFk(page, k);
    let putus = true;
    await page.route("**/api/form-kontrol/nota?**", (r) => new URL(r.request().url()).searchParams.get("sumber") !== "accurate" ? r.fulfill(json({ ok: true, nota: awal, diForm: [], menunggu: {} }))
        : putus ? r.fulfill(json({ ok: false, error: "Accurate sedang sibuk." }, 503)) : r.fulfill(json({ ok: true, nota: sisa, diForm: [], menunggu: {} })));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(URL_KUNJUNGAN, NAV);
    const main = page.locator("main");
    await lanjutTanpaStok(main);
    await main.getByText(/nota belum lunas · sisa/).click(NAV);
    await main.getByRole("radiogroup", { name: "Hasil kunjungan" }).getByText("Tidak order", { exact: true }).click();
    await main.getByLabel("Alasan tidak order").selectOption("R01");
    await main.getByRole("radiogroup", { name: "Hasil tagih nota" }).getByText("Tertagih", { exact: true }).click();
    const centang = main.getByLabel("Nota INV/2610/KN0001 dibayar"), periksa = main.getByRole("button", { name: "Periksa langsung ke Accurate" });
    await centang.check();
    // Periksa gagal: daftar yang tampil tidak hilang.
    await periksa.click();
    await expect(main.getByText("Accurate sedang sibuk. Yang tampil adalah data sebelumnya.")).toBeVisible();
    await expect(centang).toBeChecked();
    putus = false;
    await periksa.click();
    await expect(main.getByText("Nota INV/2610/KN0001 sudah lunas di Accurate.")).toBeVisible();
    await expect(centang).toBeChecked();
    const simpan = main.getByRole("button", { name: "Simpan & lanjut" });
    await expect(simpan).toHaveAttribute("aria-disabled", "true");
    await expect(page.getByText("Hapus centang nota yang sudah lunas").first()).toBeVisible();
    await noOverflow(page);
    await page.setViewportSize({ width: 390, height: 1700 });
    await page.screenshot({ path: `${process.env.SHOT_DIR ?? "test-results/nota-tagihan"}/nota-lunas-${satuSatunya ? "satu" : "lain"}-390.png`, fullPage: true });
    await centang.click(); // bukan uncheck(): kotaknya memang hilang begitu dilepas
    await expect(main.getByText("Nota INV/2610/KN0001 sudah lunas di Accurate.")).toHaveCount(0);
    await expect(main.getByLabel("Nota INV/2610/KN0001 dibayar")).toHaveCount(0);
    if (satuSatunya) await expect(simpan).not.toHaveAttribute("aria-disabled", "true"); // tidak ada nota tersisa: tagihan tidak ditanya lagi
    else await expect(page.getByText("Centang nota yang dibayar").first()).toBeVisible();
    expect(postKe(tulis, "/ao-control")).toEqual([]);
});

test("Tertagih per nota: centang + nominal + cara bayar + foto wajib; toko tutup bernota otomatis tidak tertagih; toko tanpa nota tidak ditanya", async ({ page }) => {
    const k: K = { status: "not_visited", checkin: true, nota: NOTA };
    const tulis = await mockFk(page, k);
    await page.goto(URL_KUNJUNGAN, NAV);
    const main = page.locator("main");
    await lanjutTanpaStok(main);
    await expect(main.getByText("2 nota belum lunas · sisa")).toBeVisible(NAV);
    await main.getByRole("radiogroup", { name: "Hasil kunjungan" }).getByText("Tidak order", { exact: true }).click();
    await main.getByLabel("Alasan tidak order").selectOption("R01");
    await main.getByRole("radiogroup", { name: "Hasil tagih nota" }).getByText("Tertagih", { exact: true }).click();
    // Owner 11 Des 2026: per nota (awal = sisa), nota di Form Tagihan bertanda, satu cara bayar, foto bukti wajib semua cara.
    await expect(page.getByText("Centang nota yang dibayar").first()).toBeVisible();
    await main.getByLabel("Nota INV/2610/KN0001 dibayar").check();
    await expect(main.getByText("Di form tagihan").filter({ visible: true })).toHaveCount(1);
    const nominal = main.getByLabel(/Nominal dibayar INV\/2610\/KN0001/);
    await expect(nominal).toHaveValue("1500000");
    await nominal.fill("750.000");
    await expect(nominal).toHaveValue("750000");
    await expect(page.getByText("Pilih cara bayar").first()).toBeVisible();
    // P0.4: cara bayar = daftar instrumen (tombol tambah), bank transfer awal Maybank.
    await main.getByRole("button", { name: "+ Tunai" }).click();
    await main.getByRole("button", { name: "+ Transfer" }).click();
    await expect(main.getByRole("button", { name: "+ Tunai" })).toHaveAttribute("aria-disabled", "true");
    await expect(main.getByLabel("Bank tujuan")).toHaveValue("Maybank");
    await main.getByLabel("Bank tujuan").selectOption("BRI");
    await main.getByLabel("Nominal Tunai").fill("250000");
    await main.getByLabel("Nominal Transfer").fill("500000");
    await expect(main.getByText("Jumlah sesuai dengan total nota.")).toBeVisible();
    await expect(main.getByText(/INV.2610.KN0001 · Tunai .*Transfer BRI/)).toBeVisible();
    await expect(main.getByRole("button", { name: "Simpan & lanjut" })).toHaveAttribute("aria-disabled", "true");
    await main.getByRole("button", { name: "Ambil foto bukti bayar" }).click();
    const kamera = page.getByRole("dialog", { name: "Foto Bukti Kunjungan" });
    await kamera.locator('input[type="file"]').setInputFiles({ name: "kwitansi.png", mimeType: "image/png", buffer: PNG });
    await kamera.getByRole("button", { name: /Gunakan/ }).click();
    await expect(main.getByRole("button", { name: "Ganti foto" })).toBeVisible(NAV);
    // Toko tutup: pertanyaan tagih diganti catatan otomatis.
    await main.getByLabel("Alasan tidak order").selectOption("R15");
    await expect(main.getByRole("radiogroup", { name: "Hasil tagih nota" })).toHaveCount(0);
    await expect(main.getByText("dicatat tidak tertagih karena toko tutup.")).toBeVisible();
    await main.getByLabel("Alasan tidak order").selectOption("R01");
    await main.getByRole("button", { name: "Simpan & lanjut" }).click();
    await expect(main.getByText("Langkah 5 dari 5 · Check-out")).toBeVisible(NAV);
    expect(postKe(tulis, "/ao-control")[0].tagihan).toEqual({ status: "tertagih", nominal: 750_000, nota: [{ fakturId: 11, nominal: 750_000, nomor: "INV/2610/KN0001",
            rincian: [{ cara: "tunai", nominal: 250000 }, { cara: "transfer", nominal: 500000, bank: "BRI" }] }],
        pembayaran: [{ cara: "tunai", nominal: 250000, fotoUrl: null }, { cara: "transfer", nominal: 500000, bank: "BRI", referensi: null, fotoUrl: null }],
        cara: "tunai", fotoUrl: "/api/uploads/form-kontrol/selfie.jpg", giroNomor: null, giroJatuhTempo: null, catatan: null });

    // Toko tanpa nota: tidak ada pertanyaan tagih, payload tanpa kunci tagihan.
    const k2: K = { status: "not_visited", checkin: true, nota: TANPA_NOTA };
    const tulis2 = await mockFk(page, k2);
    await page.goto(URL_KUNJUNGAN, NAV);
    await lanjutTanpaStok(main);
    await expect(main.getByText("Tidak ada nota belum lunas.")).toBeVisible(NAV);
    await main.getByRole("radiogroup", { name: "Hasil kunjungan" }).getByText("Tidak order", { exact: true }).click();
    await main.getByLabel("Alasan tidak order").selectOption("R01");
    await expect(main.getByRole("radiogroup", { name: "Hasil tagih nota" })).toHaveCount(0);
    await main.getByRole("button", { name: "Simpan & lanjut" }).click();
    await expect(main.getByText("Langkah 5 dari 5 · Check-out")).toBeVisible(NAV);
    expect("tagihan" in postKe(tulis2, "/ao-control")[0]).toBe(false);
});

test("Selfie check-in: kamera depan, wajah tidak cocok = pesan untuk salesman, kunjungan tetap lanjut ke Status", async ({ page }) => {
    const k: K = { status: "not_visited", checkin: false, nota: TANPA_NOTA, wajah: { status: "beda", skor: 0.21 } };
    const tulis = await mockFk(page, k);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(URL_KUNJUNGAN, NAV);
    const main = page.locator("main");
    await expect(main.getByText("Langkah 1 dari 5 · Check-in")).toBeVisible(NAV);
    await expect(main.getByText(/Selfie di depan toko/)).toBeVisible();
    await main.getByRole("button", { name: "Ambil selfie check-in" }).click();
    const kamera = page.getByRole("dialog", { name: "Selfie check-in" });
    await kamera.locator('input[type="file"]').setInputFiles({ name: "selfie.png", mimeType: "image/png", buffer: PNG });
    await kamera.getByRole("button", { name: /Gunakan/ }).click();
    await expect(main.getByText("Wajah tidak cocok dengan foto acuan.")).toBeVisible(NAV);
    await expect(main.getByText("Kunjungan tetap tercatat, lanjutkan seperti biasa. SPV akan memeriksanya.")).toBeVisible();
    await lanjutTanpaStok(main);
    await expect(main.getByText("Langkah 4 dari 5 · Hasil kunjungan")).toBeVisible();
    expect(postKe(tulis, "/checkin")).toHaveLength(1);
    await noOverflow(page);
    await page.screenshot({ path: "test-results/nota-tagihan/selfie-beda-390.png", fullPage: true });
});

test("Tagihan Kunjungan (Incaso): bawaan tidak tertagih & tidak order; saringan lain; ponsel tanpa gulir menyamping", async ({ page }) => {
    const baris = (custCode: string, custName: string, status: string, tagih: Record<string, unknown>) => ({
        salesCode: "S-01", salesName: "SALES A", custCode, custName, principle: "CABANG A", status, noOrderReasonCode: status === "not_order" ? "R01" : null,
        checkinAt: jam("09:00"), checkoutAt: jam("09:20"), tagihNominal: null, tagihAlasan: null, tagihCatatan: null,
        nota: { jumlah: 2, nilai: 2_800_000, tertagih: 500_000, sisa: 2_300_000, umurMaks: 45, lewatTempo: 1 }, ...tagih });
    const rows = [
        baris("C-01", "PELANGGAN A", "not_order", { tagihStatus: "tidak_tertagih", tagihAlasan: "JANJI_BAYAR", tagihCatatan: "bayar Kamis" }),
        baris("C-02", "PELANGGAN B", "ordered", { tagihStatus: "tidak_tertagih", tagihAlasan: "BELUM_ADA_UANG" }),
        baris("C-03", "PELANGGAN C", "not_order", { tagihStatus: "tertagih", tagihNominal: 750_000, tagihCara:"tunai",
            tagihNota: [{fakturId:11, nomor:"INV/2610/KN0001",nominal:750000,rincian:[{cara:"tunai",nominal:250000},{cara:"transfer",bank:"BRI",nominal:500000}]}] }),
    ];
    const diminta: string[] = [];
    await page.route("**/api/form-kontrol/tagihan**", (r) => { diminta.push(new URL(r.request().url()).searchParams.get("tanggal") ?? ""); return r.fulfill(json({ ok: true, tanggal: HARI_INI, rows })); });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/tagihan-kunjungan", NAV);
    const main = page.locator("main");
    await expect(main.getByRole("heading", { level: 1, name: "Tagihan Kunjungan" })).toBeVisible(NAV);
    const saring = main.getByRole("group", { name: "Filter kunjungan" });
    await expect(saring.getByRole("button", { name: /Tidak tertagih & tidak order/ })).toHaveAttribute("aria-pressed", "true", NAV);
    // Tabel desktop dan daftar ponsel dirender keduanya (ResponsiveTable); yang dinilai = yang terlihat.
    await expect(main.getByText("PELANGGAN A").filter({ visible: true })).toHaveCount(1);
    await expect(main.getByText("PELANGGAN B")).toHaveCount(0);
    await expect(main.getByText("PELANGGAN C")).toHaveCount(0);
    await expect(main.getByText("3 kunjungan bernota · 1 tertagih")).toBeVisible();
    await noOverflow(page);
    await page.screenshot({ path: "test-results/nota-tagihan/incaso-390.png", fullPage: true });
    await saring.getByRole("button", { name: /^Tertagih/ }).click();
    await expect(main.getByText("PELANGGAN C").filter({ visible: true })).toHaveCount(1);
    await expect(main.getByText("PELANGGAN A")).toHaveCount(0);
    await expect(main.getByText(/Transfer BRI/).filter({visible:true}).first()).toBeVisible();
    await noOverflow(page);
    expect(diminta[0]).toBe(HARI_INI);
    let data: { sapuan: { mulai: string; selesai: string } | null; berlaku: boolean } = { sapuan: { mulai: jam("05:00"), selesai: jam("05:08") }, berlaku: true };
    await page.route("**/api/form-kontrol/tagihan/form**", r => r.fulfill(json({ ok:true,hariIni:HARI_INI,bolehUbah:true,data,form:[
        {formId:42,salesName:"Sales Simulasi",salesCode:"S-01",dibuatPada:jam("07:00"),dibuatOleh:"sistem",nota:[
            {fakturId:11,nomor:"INV/2610/KN0001",custCode:"C-01",custName:"PELANGGAN A",principle:"CABANG A",tanggalFaktur:"2026-10-02",
              jatuhTempo:null, sisa:750000,nilai:750000,dibuangPada:null,kembaliPada:null,hasil:{hasil:"tidak_dikunjungi"},sisaSekarang:750000}]}]})));
    await main.getByRole("button",{name:"Form Tagihan"}).click();
    // Owner 22 Des 2026: jam data di layar Form Tagihan.
    await expect(main.getByText(/Data terakhir dicocokkan dengan Accurate .* 05\.00 WITA\. Sisa = saat form disusun/)).toBeVisible();
    await expect(main.getByText(/disusun .* 07\.00/)).toBeVisible();
    await page.screenshot({ path: `${process.env.SHOT_DIR ?? "test-results/nota-tagihan"}/form-tagihan-jam.png`, fullPage: true });
    const download = page.waitForEvent("download");
    await main.getByRole("button",{name:"Unduh PDF A4"}).click();
    const file=await download;
    expect(file.suggestedFilename()).toBe(`Tagihan-${HARI_INI}-S-01-42.pdf`);
    expect(await file.failure()).toBeNull();
    if (process.env.SHOT_DIR) await file.saveAs(`${process.env.SHOT_DIR}/form-tagihan.pdf`);
    data = { sapuan: { mulai: "2026-12-01T05:00:00+08:00", selesai: "2026-12-01T05:08:00+08:00" }, berlaku: false };
    await main.locator("form").getByRole("button",{name:"Muat ulang"}).click();
    await expect(main.getByText("Sisa tagihan perlu dicocokkan lagi dengan Accurate.")).toBeVisible();
    await expect(main.getByText(/Terakhir dicocokkan 01\/12\/2026 05\.00 WITA\./)).toBeVisible();
});

test("P0.4: dua transfer beda bank, foto per transfer + referensi; nota diterima penuh tidak bisa dicentang; tiga saldo", async ({ page }) => {
    // Nota 11 sisa 1,5 jt dengan 500 rb diterima kunjungan lain (menunggu posting); nota 12 sisa 800 rb sudah diterima penuh.
    const k: K = { status: "not_visited", checkin: true, nota: NOTA, menunggu: { 11: 500_000, 12: 800_000 } };
    const tulis = await mockFk(page, k);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(URL_KUNJUNGAN, NAV);
    const main = page.locator("main");
    await lanjutTanpaStok(main);
    await expect(main.getByText("2 nota belum lunas · sisa")).toBeVisible(NAV);
    await main.getByRole("radiogroup", { name: "Hasil kunjungan" }).getByText("Tidak order", { exact: true }).click();
    await main.getByLabel("Alasan tidak order").selectOption("R01");
    await main.getByRole("radiogroup", { name: "Hasil tagih nota" }).getByText("Tertagih", { exact: true }).click();
    await expect(main.getByLabel("Nota INV/2611/KN0009 dibayar")).toBeDisabled();
    await expect(main.getByText("Sudah diterima, menunggu posting").filter({ visible: true })).toHaveCount(1);
    await expect(main.getByText(/diterima Rp.?500\.000 menunggu posting/).filter({ visible: true }).first()).toBeVisible();
    await main.getByLabel("Nota INV/2610/KN0001 dibayar").check();
    await expect(main.getByLabel(/Nominal dibayar INV\/2610\/KN0001/)).toHaveValue("1000000");
    await main.getByRole("button", { name: "+ Transfer" }).click();
    await main.getByRole("button", { name: "+ Transfer" }).click();
    const t1 = main.getByRole("group", { name: "Cara bayar Transfer 1" });
    const t2 = main.getByRole("group", { name: "Cara bayar Transfer 2" });
    await t1.getByLabel("Nominal Transfer 1").fill("600000");
    await t2.getByLabel("Nominal Transfer 2").fill("400000");
    await t2.getByLabel("Bank tujuan").selectOption("BCA");
    await t2.getByLabel("No. referensi (bila ada)").fill("FT9");
    await expect(main.getByText("Jumlah sesuai dengan total nota.")).toBeVisible();
    await expect(page.getByText("Ambil foto bukti setiap transfer/giro").first()).toBeVisible();
    const foto = async (nama: string) => {
        await main.getByRole("button", { name: nama }).click();
        const kamera = page.getByRole("dialog", { name: "Foto Bukti Kunjungan" });
        await kamera.locator('input[type="file"]').setInputFiles({ name: "bukti.png", mimeType: "image/png", buffer: PNG });
        await kamera.getByRole("button", { name: /Gunakan/ }).click();
        await expect(kamera).toHaveCount(0, NAV);
    };
    await foto("Foto bukti Transfer 1 *");
    await foto("Foto bukti Transfer 2 *");
    await foto("Ambil foto bukti bayar");
    await noOverflow(page);
    await page.screenshot({ path: `${process.env.SHOT_DIR ?? "test-results/nota-tagihan"}/p04-dua-transfer-390.png`, fullPage: true });
    await main.getByRole("button", { name: "Simpan & lanjut" }).click();
    await expect(main.getByText("Langkah 5 dari 5 · Check-out")).toBeVisible(NAV);
    const FOTO = "/api/uploads/form-kontrol/selfie.jpg";
    expect(postKe(tulis, "/ao-control")[0].tagihan.pembayaran).toEqual([
        { cara: "transfer", nominal: 600000, bank: "Maybank", referensi: null, fotoUrl: FOTO },
        { cara: "transfer", nominal: 400000, bank: "BCA", referensi: "FT9", fotoUrl: FOTO }]);
});

// Owner 26 Des 2026: tombol foto satu transfer bertulisan panjang melewati layar ponsel. Lolos karena yang diuji hanya dua transfer (tulisannya pendek) di layar 390 tanpa ukuran sentuh.
test.describe("Cara bayar di layar sentuh", () => {
    test.use({ hasTouch: true });
    for (const lebar of [320, 344, 390]) test(`Cara bayar tunai, satu transfer, dan satu giro muat di layar ${lebar}, sebelum dan sesudah foto diambil`, async ({ page }) => {
        await mockFk(page, { status: "not_visited", checkin: true, nota: NOTA });
        await page.setViewportSize({ width: lebar, height: 813 });
        await page.goto(URL_KUNJUNGAN, NAV);
        const main = page.locator("main");
        await lanjutTanpaStok(main);
        await main.getByRole("radiogroup", { name: "Hasil kunjungan" }).getByText("Tidak order", { exact: true }).click();
        await main.getByRole("radiogroup", { name: "Hasil tagih nota" }).getByText("Tertagih", { exact: true }).click();
        await main.getByLabel("Nota INV/2610/KN0001 dibayar").check();
        for (const x of ["Tunai", "Transfer", "Giro / BG"]) { await main.getByRole("button", { name: `+ ${x}` }).click(); await noOverflow(page); }
        const t = main.getByRole("group", { name: "Cara bayar Transfer" }), foto = t.getByRole("button", { name: /^Foto bukti Transfer/ });
        await expect(t.getByText("Tidak perlu bila sama dengan foto bukti bayar.")).toBeVisible();
        const [kotak, tombol] = [await t.boundingBox(), await foto.boundingBox()];
        expect(tombol!.x + tombol!.width).toBeLessThanOrEqual(kotak!.x + kotak!.width);
        await page.screenshot({ path: `${process.env.SHOT_DIR ?? "test-results/nota-tagihan"}/cara-bayar-${lebar}.png`, fullPage: true });
        await page.context().setOffline(true);
        await foto.click();
        const kamera = page.getByRole("dialog", { name: "Foto Bukti Kunjungan" });
        await kamera.locator('input[type="file"]').setInputFiles({ name: "bukti.png", mimeType: "image/png", buffer: PNG });
        await kamera.getByRole("button", { name: /Gunakan/ }).click();
        await expect(t.getByRole("button", { name: "Ganti foto" })).toBeVisible(NAV);
        await noOverflow(page);
    });
});

test("P0.4 Incaso: instrumen per baris (bank, referensi, BG, bukti) dan tanda referensi sama di kunjungan lain", async ({ page }) => {
    const rows = [{ salesCode: "S-01", salesName: "SALES A", custCode: "C-03", custName: "PELANGGAN C", principle: "CABANG A", status: "not_order",
        noOrderReasonCode: "R01", checkinAt: jam("09:00"), checkoutAt: jam("09:20"), tagihStatus: "tertagih", tagihNominal: 1_000_000, tagihAlasan: null,
        tagihCatatan: null, tagihCara: "giro", tagihFotoUrl: "/api/uploads/form-kontrol/a.jpg", tagihGiroNomor: "BG-7", tagihGiroJatuhTempo: "2027-01-15",
        nota: { jumlah: 1, nilai: 1_000_000, tertagih: 0, sisa: 1_000_000, umurMaks: 10, lewatTempo: 0 },
        tagihNota: [{ fakturId: 11, nomor: "INV/2610/KN0001", nominal: 1_000_000 }],
        tagihPembayaran: [{ id: "k1", cara: "transfer", nominal: 600_000, bank: "Maybank", referensi: null, fotoUrl: "/api/uploads/form-kontrol/b.jpg" },
            { id: "k2", cara: "transfer", nominal: 300_000, bank: "BCA", referensi: "FT9", fotoUrl: "/api/uploads/form-kontrol/c.jpg" },
            { id: "k3", cara: "giro", nominal: 100_000, giroNomor: "BG-7", giroJatuhTempo: "2027-01-15", fotoUrl: null }],
        buktiGanda: ["Referensi BCA FT9 juga dicatat di S-02 · PELANGGAN B · 2026-12-20"] }];
    await page.route("**/api/form-kontrol/tagihan**", (r) => r.fulfill(json({ ok: true, tanggal: HARI_INI, rows })));
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/tagihan-kunjungan", NAV);
    const main = page.locator("main");
    await main.getByRole("group", { name: "Filter kunjungan" }).getByRole("button", { name: /^Tertagih/ }).click();
    const cara = main.getByRole("list", { name: "Cara bayar" }).filter({ visible: true });
    await expect(cara.getByRole("listitem")).toHaveCount(3, NAV);
    await expect(cara).toContainText("Transfer Maybank");
    await expect(cara).toContainText("Transfer BCA");
    await expect(cara).toContainText("ref FT9");
    await expect(cara).toContainText("BG BG-7, jatuh tempo 15/01/2027");
    await expect(main.getByText("Periksa: Referensi BCA FT9 juga dicatat di S-02 · PELANGGAN B · 20/12/2026").filter({ visible: true })).toHaveCount(1);
    await page.screenshot({ path: `${process.env.SHOT_DIR ?? "test-results/nota-tagihan"}/p04-incaso-1280.png`, fullPage: true });
});
