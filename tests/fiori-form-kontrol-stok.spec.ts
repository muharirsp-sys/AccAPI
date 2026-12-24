/*
 * Tujuan: Langkah Stok kunjungan, saran order, kondisi toko, cek outlet NKA, retur, dan tab Tindak Lanjut (owner 22 Des 2026) di 390 px.
 * Caller: Playwright lokal (LOCAL_AUTH_BYPASS=true). Dependensi: /api/form-kontrol/* di-mock; tidak menyentuh DB.
 * Side Effects: Tangkapan di test-results/stok.
 */
import { expect, test, type Page } from "@playwright/test";

const json = (body: unknown, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) });
const NAV = { timeout: 60_000 } as const;
const HARI_INI = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(new Date());
const URL_KUNJUNGAN = `/form-kontrol/visit/C-01?salesCode=S-01&principle=CABANG+A&date=${HARI_INI}`;
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const barang = (kode: string, x: Record<string, unknown> = {}) => ({ kode, nama: `BARANG ${kode}`, satuan: [{ nama: "PCS", isi: 1 }, { nama: "KRT", isi: 24 }], pesan: { nama: "PCS", isi: 1 }, harian: 4,
    terakhirBeli: "2026-12-01", utama: true, tanda: [], harga: 1000, stokGudang: 5000, perjalanan: 0, stok: null, ...x });
const STOK = { siap: true, alasan: null, berikutnya: { hari: 7, tanggal: null }, dicatat: false, lewat: null, program: [],
    barang: [barang("A-1", { tanda: ["hampir_habis", "item_super"] }), barang("A-2", { harian: 0.5 }), barang("A-4", { harian: 0.5 }), barang("A-3", { utama: false, terakhirBeli: "", harian: 0 })] };
/** `stok` = keadaan GET stok saat ini: "macet" (tidak pernah dijawab), "gagal" (502); kosong = daftar barang biasa. */
type K = { stok?: "macet" | "gagal"; nka?: boolean; kirim?: unknown[]; returToko?: unknown[]; ao: Record<string, unknown>; retur?: unknown[]; tulis: { jalur: string; body: Record<string, unknown> }[] };

async function mockFk(page: Page, k: K) {
    await page.route("**/api/uploads/form-kontrol/**", (r) => r.fulfill({ status: 200, contentType: "image/png", body: PNG }));
    await page.route("**/api/upload/form-kontrol", (r) => r.fulfill(json({ url: "/api/uploads/form-kontrol/00000000-0000-4000-8000-000000000001.jpg" })));
    await page.route("**/api/form-kontrol/**", async (route) => {
        const req = route.request(), p = new URL(req.url()).pathname.replace("/api/form-kontrol/", "");
        if (req.method() !== "GET") {
            k.tulis.push({ jalur: p, body: req.postDataJSON() });
            return route.fulfill(json({ success: true, id: "a1" }));
        }
        if (p === "my-scope") return route.fulfill(json({ role: "salesman", salesCode: "S-01", salesName: "SALES A", spvName: "SPV A", allowedSalesCodes: ["S-01"], principles: ["CABANG A"] }));
        if (p === "reasons") return route.fulfill(json({ rows: [["R01", "Stok masih cukup"], ["R05", "Pemilik tidak ada"], ["R15", "Toko tutup"]].map(([c, label]) => ({ id: c, reasonCode: c, label, category: "x" })) }));
        if (p === "nota") return route.fulfill(json({ ok: true, nota: null, diForm: [] }));
        if (p === "stok") return k.stok === "macet" ? undefined : route.fulfill(k.stok ? json({ error: "x" }, 502) : json(STOK));
        if (p === "pengiriman") return route.fulfill(json({ kirim: k.kirim ?? [], retur: k.returToko ?? [], hariIni: HARI_INI }));
        if (p === "retur") return route.fulfill(json({ rows: k.retur ?? [] }));
        if (p === "item-super/saran") return route.fulfill(json({ wajib: [], lain: [], tersimpan: [], riwayatTerbaca: true, adaDaftar: false }));
        if (p === "visit") return route.fulfill(json({ store: { id: "j1", salesCode: "S-01", salesName: "SALES A", custCode: "C-01", custName: "PELANGGAN A", market: "GT", alamat: "JL. CONTOH 1", kota: "KOTA A",
            principle: "CABANG A", visitFrequency: 4, targetToko: null }, sumberOrder: "accapi", titik: null, realisasi: null, limit: null, merch: null, bukanRute: null, nka: k.nka === true, cekOutlet: null,
            ao: { id: "a1", status: "not_visited", noOrderReasonCode: null, noOrderNote: null, checkinAt: `${HARI_INI}T08:10:00+08:00`, checkinPhotoUrl: "/api/uploads/form-kontrol/in.jpg", checkoutAt: null,
                checkoutPhotoUrl: null, invoiceNumber: null, orderRef: null, orderDicatatPada: null, ...k.ao } }));
        return route.fulfill(json({ success: true }));
    });
}
async function buka(page: Page, k: K) {
    await mockFk(page, k);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(URL_KUNJUNGAN, NAV);
    return page.locator("main");
}
async function rapi(page: Page, nama: string) {
    expect(await page.evaluate(() => { const m = document.querySelector("main"); return document.documentElement.scrollWidth <= innerWidth && (!m || m.scrollWidth <= m.clientWidth + 1); })).toBe(true);
    await page.screenshot({ path: `test-results/stok/${nama}.png`, fullPage: true });
}

test.use({ permissions: ["geolocation"], geolocation: { latitude: -5.147665, longitude: 119.432732 } });
test.beforeEach(async ({ page }) => { await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" }); });

test("Stok: barang utama wajib, ketahanan dan saran tampil, simpan dalam satuan kecil, lalu alasan disarankan", async ({ page }) => {
    const k: K = { ao: {}, tulis: [] };
    const main = await buka(page, k);
    await expect(main.getByText("Langkah 2 dari 5 · Stok")).toBeVisible(NAV);
    const simpan = main.getByRole("button", { name: "Simpan stok" });
    await expect(simpan).toBeDisabled();
    await expect(main.getByText("Isi stok 3 barang lagi").first()).toBeVisible();
    await main.getByLabel("Stok BARANG A-1 dalam KRT").fill("5");
    await main.getByLabel("Stok BARANG A-1 dalam PCS").fill("8");
    await expect(main.getByText(/Cukup ±32 hari/)).toBeVisible();
    await main.getByLabel("Stok BARANG A-2 dalam PCS").fill("x");
    await expect(main.getByText("Isi angka bulat 0 atau lebih.")).toBeVisible();
    await main.getByLabel("Stok BARANG A-2 dalam PCS").fill("30");
    await main.getByLabel("Stok BARANG A-4 dalam PCS").fill("30");
    await expect(main.getByRole("heading", { name: "Saran order" })).toBeVisible();
    await expect(main.getByText(/perkiraan harga distributor/)).toBeVisible();
    await main.getByRole("button", { name: "Barang lain (1), tidak wajib" }).click();
    await expect(main.getByLabel("Stok BARANG A-3 dalam PCS")).toBeVisible();
    await rapi(page, "stok-390");
    await simpan.click();
    await expect(main.getByText("Langkah 3 dari 5 · Status")).toBeVisible();
    expect(k.tulis.at(-1)).toMatchObject({ jalur: "stok", body: { custCode: "C-01", stok: [{ kode: "A-1", stok: 128 }, { kode: "A-2", stok: 30 }, { kode: "A-4", stok: 30 }], lewat: null } });

    await main.getByRole("radiogroup", { name: "Hasil kunjungan" }).getByText("Tidak order", { exact: true }).click();
    await expect(main.getByText(/Saran alasan: R01 · Stok masih cukup\./)).toBeVisible();
    await main.getByRole("button", { name: "Pakai alasan ini" }).click();
    await expect(main.getByLabel("Alasan tidak order")).toHaveValue("R01");
    await main.getByLabel("Kondisi toko").selectOption("ganti_pemilik");
    await main.getByLabel("Keterangan kondisi").fill("pemilik baru");
    await rapi(page, "status-390");
    await main.getByRole("button", { name: "Simpan & lanjut" }).click();
    await expect(main.getByText("Langkah 5 dari 5 · Check-out")).toBeVisible();
    expect(k.tulis.at(-1)).toMatchObject({ jalur: "ao-control", body: { status: "not_order", noOrderReasonCode: "R01", kondisiToko: "ganti_pemilik", kondisiCatatan: "pemilik baru" } });
});

test("Stok macet: layar tetap tampil, tanpa stok belum boleh sebelum dimuat ulang; berhasil = isian biasa, gagal lagi = boleh lanjut", async ({ page }) => {
    const k: K = { ao: {}, tulis: [], stok: "macet" };
    const main = await buka(page, k);
    await expect(main.getByText("Langkah 2 dari 5 · Stok")).toBeVisible(NAV);
    const ulang = main.getByRole("button", { name: "Muat ulang daftar barang" }), lanjut = main.getByRole("button", { name: "Lanjut tanpa stok" });
    await expect(lanjut).toBeDisabled();
    await expect(main.getByText("Muat ulang daftar barang dulu").first()).toBeVisible();
    await rapi(page, "stok-macet-390");
    k.stok = "gagal";
    await ulang.click();
    await expect(main.getByText("Kunjungan bisa dilanjutkan tanpa stok")).toBeVisible();
    await expect(lanjut).toBeEnabled();
    k.stok = undefined;
    await ulang.click();
    await expect(main.getByRole("button", { name: "Simpan stok" })).toBeVisible();
    await expect(main.getByText("Isi stok 3 barang lagi").first()).toBeVisible();
    await expect(ulang).toHaveCount(0);
    expect(k.tulis).toEqual([]);
});

test("Toko tutup: stok dilewati beralasan, kondisi toko wajib", async ({ page }) => {
    const kirim = (n: number, x: object) => ({ nomor: `INV/2612/${n}`, tanggalFaktur: HARI_INI, nilai: 1000, batas: "2099-01-01", hasil: "menunggu", alasan: null, penerima: null, status: "jalan", tanggalKirim: HARI_INI, pada: null, barang: [], ...x });
    const k: K = { ao: {}, tulis: [], kirim: [kirim(1, {}), kirim(2, { batas: "2020-01-01" }), kirim(3, { hasil: "sebagian", barang: [{ nama: "BARANG A-1", satuan: "PCS", dikirim: 5, diterima: 3, alasan: "rusak" }] })],
        returToko: [{ id: "r1", tanggal: HARI_INI, nama: "BARANG A-2", satuan: "PCS", jumlah: 5, jumlahDisetujui: 4, diambil: 0, catatan: null, srb: "SRB/2612/00001", berlakuSampai: "2099-01-01", tahap: { label: "SRB terbit, menunggu diambil", tone: "info" } }] };
    const main = await buka(page, k);
    const kartu = main.getByRole("region", { name: "Pengiriman dan retur toko ini" }); // Q1026: Sales melihat nota di jalan dan tahap retur
    await expect(kartu).toContainText("Dalam pengiriman", NAV); await expect(kartu).toContainText("Terlambat, batas 01/01/2020");
    await expect(kartu).toContainText("diterima 3 dari 5 PCS"); await expect(kartu).toContainText("SRB terbit, menunggu diambil");
    await kartu.scrollIntoViewIfNeeded(); await rapi(page, "pengiriman-toko-390");
    await main.getByRole("button", { name: "Stok tidak bisa dihitung" }).click(NAV);
    await main.getByLabel("Alasan stok dilewati").selectOption("toko_tutup");
    await main.getByRole("button", { name: "Lewati stok" }).click();
    await expect(main.getByLabel("Alasan tidak order")).toHaveValue("R15");
    expect(k.tulis.at(-1)?.body).toMatchObject({ stok: [], lewat: "toko_tutup" });
    await expect(main.getByText("Pilih kondisi toko").first()).toBeVisible();
    await main.getByLabel("Kondisi toko").selectOption("tutup_permanen");
    await expect(main.getByText("Pilih kondisi toko")).toHaveCount(0);
});

test("NKA: cek outlet empat butir tanpa alasan tidak order", async ({ page }) => {
    const k: K = { nka: true, ao: { stokDicatatPada: `${HARI_INI}T08:12:00+08:00`, stokLewat: "cek_outlet" }, tulis: [] };
    const main = await buka(page, k);
    await expect(main.getByText("Langkah 3 dari 5 · Status")).toBeVisible(NAV);
    await main.getByRole("radiogroup", { name: "Hasil kunjungan" }).getByText("Cek outlet", { exact: true }).click();
    await expect(main.getByLabel("Alasan tidak order")).toHaveCount(0);
    const pilih = main.getByRole("region", { name: "Cek outlet" }).getByRole("combobox");
    await expect(pilih).toHaveCount(4);
    const simpan = main.getByRole("button", { name: "Simpan & lanjut" });
    await expect(simpan).toBeDisabled();
    for (let i = 0; i < 4; i++) await pilih.nth(i).selectOption("tidak_dicek");
    await rapi(page, "cek-outlet-390");
});

test("Retur diajukan dari check-out dengan foto", async ({ page }) => {
    const k: K = { ao: { status: "not_order", noOrderReasonCode: "R01", stokDicatatPada: `${HARI_INI}T08:12:00+08:00` }, tulis: [] };
    const main = await buka(page, k);
    await main.getByRole("button", { name: "Simpan & lanjut" }).click(NAV);
    await main.getByRole("button", { name: "Tambah permintaan retur" }).click(NAV);
    await main.getByRole("combobox", { name: /^Barang/ }).selectOption("A-1");
    await main.getByLabel("Jumlah").fill("3");
    await main.getByLabel("Kondisi barang").selectOption("rusak");
    await main.getByRole("button", { name: "Ajukan retur" }).click();
    await expect(main.getByText("Belum tersimpan.")).toBeVisible(); // foto wajib
    await main.getByRole("button", { name: "Ambil foto barang" }).click();
    const kamera = page.getByRole("dialog", { name: "Foto Bukti Kunjungan" });
    await kamera.locator('input[type="file"]').setInputFiles({ name: "foto.png", mimeType: "image/png", buffer: PNG });
    await kamera.getByRole("button", { name: /Gunakan/ }).click();
    await expect(kamera).toHaveCount(0);
    await rapi(page, "retur-390");
    await main.getByRole("button", { name: "Ajukan retur" }).click();
    await expect.poll(() => k.tulis.at(-1)?.jalur).toBe("retur");
    expect(k.tulis.at(-1)?.body).toMatchObject({ kodeBarang: "A-1", satuan: "PCS", jumlah: 3, kondisi: "rusak" });
});

test("Tindak Lanjut: Admin memutus sebagian; toko ditinjau dan outlet tampil", async ({ page }) => {
    const tulis: Record<string, unknown>[] = [];
    const retur = { id: "r1", salesCode: "S-01", custCode: "C-01", custName: "PELANGGAN A", principle: "CABANG A", tanggal: HARI_INI, kodeBarang: "A-1", namaBarang: "BARANG A-1", satuan: "PCS", jumlah: 5, kondisi: "rusak",
        keterangan: null, batch: null, kedaluwarsa: null, fotoUrl: "/api/uploads/form-kontrol/a.jpg", kandidatFaktur: ["INV/2612/1"], status: "diajukan", jumlahDisetujui: null, catatanPutusan: null };
    await page.route("**/api/form-kontrol/**", (route) => {
        const req = route.request(), p = new URL(req.url()).pathname.replace("/api/form-kontrol/", "");
        if (req.method() !== "GET") { tulis.push(req.postDataJSON()); return route.fulfill(json({ success: true })); }
        if (p === "my-scope") return route.fulfill(json({ role: "admin", allowedSalesCodes: null, principles: [] }));
        if (p === "tindak-lanjut") return route.fulfill(json({ retur: [retur], bolehPutus: true, toko: [{ salesCode: "S-01", salesName: "SALES A", custCode: "C-02", custName: "PELANGGAN B", principle: "CABANG A",
            kondisi: "pindah", kali: 1, terakhir: HARI_INI, catatan: null }], outlet: [] }));
        return route.fulfill(json({ rows: [] }));
    });
    await page.route((u) => u.pathname === "/api/retur", (r) => r.fulfill(json({ ok: true, nama: ["BARANG A-1"], toko: [], belumTerbaca: 0, retur: [], permintaan: [],
        faktur: [{ nomor: "INV/2612/1", tanggal: "2026-12-01", customerNo: "C-01", divisi: "CABANG A", nama: "BARANG A-1", satuan: "PCS", jumlah: 5, diretur: 0 }] })));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/form-kontrol?tab=tindak-lanjut", NAV);
    const main = page.locator("main");
    await expect(main.getByText("1 menunggu keputusan Admin")).toBeVisible(NAV);
    await expect(main.getByText("PELANGGAN B")).toBeVisible();
    await rapi(page, "tindak-lanjut-390");
    await main.getByRole("button", { name: "Putuskan retur BARANG A-1 PELANGGAN A" }).click();
    const d = page.getByRole("dialog");
    await d.getByRole("radio", { name: /INV\/2612\/1/ }).check(); // Q1076: faktur asal wajib ditunjuk
    await d.getByLabel(/Jumlah disetujui/).fill("2");
    await d.getByRole("button", { name: "Setujui retur" }).click();
    await expect.poll(() => tulis.length).toBe(1);
    expect(tulis[0]).toMatchObject({ id: "r1", putusan: "sebagian", jumlah: 2, fakturAsal: "INV/2612/1" });
});
