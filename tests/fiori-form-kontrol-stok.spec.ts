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
type K = { stok?: "macet" | "gagal"; data?: object; kredit?: object; jawabRetur?: (body: Record<string, unknown>, k: K) => void; nka?: boolean; kirim?: unknown[]; returToko?: unknown[]; ao: Record<string, unknown>; retur?: unknown[]; tulis: { jalur: string; body: Record<string, unknown> }[] };

async function mockFk(page: Page, k: K) {
    await page.route("**/api/uploads/form-kontrol/**", (r) => r.fulfill({ status: 200, contentType: "image/png", body: PNG }));
    await page.route("**/api/upload/form-kontrol", (r) => r.fulfill(json({ url: "/api/uploads/form-kontrol/00000000-0000-4000-8000-000000000001.jpg" })));
    await page.route("**/api/form-kontrol/**", async (route) => {
        const req = route.request(), p = new URL(req.url()).pathname.replace("/api/form-kontrol/", "");
        if (req.method() !== "GET") {
            k.tulis.push({ jalur: p, body: req.postDataJSON() });
            if (p === "retur") k.jawabRetur?.(req.postDataJSON(), k);
            return route.fulfill(json({ success: true, id: "a1" }));
        }
        if (p === "my-scope") return route.fulfill(json({ role: "salesman", salesCode: "S-01", salesName: "SALES A", spvName: "SPV A", allowedSalesCodes: ["S-01"], principles: ["CABANG A"] }));
        if (p === "reasons") return route.fulfill(json({ rows: [["R01", "Stok masih cukup"], ["R05", "Pemilik tidak ada"], ["R07", "Toko masih punya tagihan OD"], ["R15", "Toko tutup"]].map(([c, label]) => ({ id: c, reasonCode: c, label, category: "x" })) }));
        if (p === "nota") return route.fulfill(json({ ok: true, nota: null, diForm: [] }));
        if (p === "stok") return k.stok === "macet" ? undefined : route.fulfill(k.stok ? json({ error: "x" }, 502) : json(k.data ?? STOK));
        if (p === "pengiriman") return route.fulfill(json({ kirim: k.kirim ?? [], retur: k.returToko ?? [], hariIni: HARI_INI }));
        if (p === "retur") return route.fulfill(json({ rows: k.retur ?? [] }));
        if (p === "item-super/saran") return route.fulfill(json({ wajib: [], lain: [], tersimpan: [], riwayatTerbaca: true, adaDaftar: false }));
        if (p === "visit") return route.fulfill(json({ store: { id: "j1", salesCode: "S-01", salesName: "SALES A", custCode: "C-01", custName: "PELANGGAN A", market: "GT", alamat: "JL. CONTOH 1", kota: "KOTA A",
            principle: "CABANG A", visitFrequency: 4, targetToko: null }, sumberOrder: "accapi", titik: null, realisasi: null, limit: null, merch: null, bukanRute: null, nka: k.nka === true, cekOutlet: null, kredit: k.kredit ?? null,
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

test("Simpan stok selagi ada yang kosong: satu langsung ditunjuk, lebih dari satu tampil yang belum diisi saja; jumlah janggal ditanya dulu", async ({ page }) => {
    const k: K = { ao: {}, tulis: [], data: { ...STOK, barang: [barang("A-1", { maksBulan: 48 }), barang("A-2", { maksBulan: 10 }), barang("A-4", { maksBulan: 0 })] } };
    const main = await buka(page, k), simpan = main.getByRole("button", { name: "Simpan stok" }), isi = (kode: string, sat: string) => main.getByLabel(`Stok BARANG ${kode} dalam ${sat}`);
    await isi("A-1", "PCS").fill("5", NAV);
    await simpan.click();
    const pilihan = main.getByRole("group", { name: "Barang yang tampil" });
    await expect(pilihan.getByRole("button", { name: "Belum diisi (2)" })).toHaveAttribute("aria-pressed", "true");
    await expect(isi("A-1", "PCS")).toHaveCount(0);
    await expect(main.getByRole("heading", { name: "Stok toko sekarang" })).toBeInViewport();
    await rapi(page, "stok-belum-diisi");
    await isi("A-2", "PCS").fill("4");
    await expect(isi("A-2", "PCS"), "baris yang sedang diisi tidak hilang").toBeVisible();
    await pilihan.getByRole("button", { name: "Semua (3)" }).click();
    await expect(isi("A-1", "PCS")).toBeVisible();
    await simpan.click();
    await expect(isi("A-4", "KRT")).toBeFocused();
    await expect(isi("A-4", "KRT")).toBeInViewport();
    expect(k.tulis).toEqual([]);

    await isi("A-4", "KRT").fill("0");
    await isi("A-1", "KRT").fill("5");
    await expect(main.getByText(/paling banyak membeli 2 KRT/)).toBeVisible();
    await rapi(page, "stok-janggal");
    await simpan.click();
    const d = page.getByRole("dialog");
    await expect(d).toContainText("Stok 1 barang lebih banyak dari pembeliannya");
    await page.screenshot({ path: "test-results/stok/stok-janggal-dialog.png" });
    await d.getByRole("button", { name: "Periksa lagi" }).click();
    await expect(isi("A-1", "KRT")).toBeFocused();
    expect(k.tulis).toEqual([]);
    await simpan.click();
    await d.getByRole("button", { name: "Tetap simpan" }).click();
    await expect(main.getByText("Langkah 3 dari 5 · Status")).toBeVisible();
    expect(k.tulis.at(-1)).toMatchObject({ jalur: "stok", body: { stok: [{ kode: "A-1", stok: 125 }, { kode: "A-2", stok: 4 }, { kode: "A-4", stok: 0 }] } });
});

for (const tahan of [false, true]) test(`Alasan tagihan ${tahan ? "bisa dipilih saat order memang tertahan" : "terkunci selama order masih bisa diinput"}`, async ({ page }) => {
    const main = await buka(page, { tulis: [], ao: { stokDicatatPada: `${HARI_INI}T08:12:00+08:00` }, kredit: { tahan, teks: "Nota tertua 20 hari, batas toko 30 hari." } });
    await main.getByRole("radiogroup", { name: "Hasil kunjungan" }).getByText("Tidak order", { exact: true }).click(NAV);
    const opsi = main.getByLabel("Alasan tidak order").locator('option[value="R07"]');
    if (tahan) return void await expect(opsi).toBeEnabled();
    await expect(opsi).toBeDisabled();
    await expect(opsi).toContainText("order masih bisa diinput");
    await rapi(page, "alasan-od-terkunci");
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

/** Bentuk jawaban GET retur (lib/retur/sisa): 40 PCS diambil dan 10 diretur di Accurate, ditambah 22 faktur lama yang sudah habis diretur. Yang cukup datang tanpa riwayat. */
const SAT = [{ nama: "PCS", isi: 1 }, { nama: "KRT", isi: 24 }];
const barisRetur = (b: Record<string, unknown>, x: object) => ({ id: b.id, salesCode: "S-01", custCode: "C-01", custName: "PELANGGAN A", principle: "CABANG A", tanggal: HARI_INI, kodeBarang: b.kodeBarang, namaBarang: `BARANG ${b.kodeBarang}`,
    satuan: "PCS", jumlah: b.jumlah, kondisi: b.kondisi, keterangan: null, batch: null, kedaluwarsa: null, fotoUrl: b.fotoUrl, kandidatFaktur: [], fakturAsal: null, status: "disetujui", jumlahDisetujui: b.jumlah, catatanPutusan: null, diputusOleh: "sistem", srbId: null, ...x });
const cukup = (n: number) => ({ satuan: SAT, minta: n, boleh: n, diambil: 0, diretur: 0, berjalan: 0, sisa: 0, faktur: [], asal: [], returBelum: 0, fakturBelum: 0 });
const kurang = { satuan: SAT, minta: 50, boleh: 30, diambil: 62, diretur: 32, berjalan: 0, sisa: 30, returBelum: 0, fakturBelum: 0, lama: { diambil: 22, diretur: 22 }, asal: [{ nomor: "INV/2611/1", jumlah: 14 }, { nomor: "INV/2612/2", jumlah: 16 }],
    faktur: [...Array.from({ length: 22 }, (_, i) => ({ nomor: `INV/2003/AB${String(i + 1).padStart(4, "0")}`, tanggal: `2020-03-${String(i + 1).padStart(2, "0")}`, jumlah: 1, dikurangi: 1 })), { nomor: "INV/2611/1", tanggal: "2026-11-03", jumlah: 24, dikurangi: 10 }, { nomor: "INV/2612/2", tanggal: "2026-12-04", jumlah: 16, dikurangi: 0 }] };

test("Retur beberapa barang: jawabannya langsung, riwayat faktur hanya untuk barang yang kurang, bisa dibatalkan", async ({ page }) => {
    const k: K = { ao: { status: "not_order", noOrderReasonCode: "R01", stokDicatatPada: `${HARI_INI}T08:12:00+08:00` }, tulis: [], retur: [], jawabRetur: (b, s) => {
        if (b.putusan) s.retur = (s.retur as { id: string }[]).map((r) => (r.id === b.id ? { ...r, status: "dibatalkan" } : r));
        else if (b.kodeBarang === "A-1") s.retur!.push(barisRetur(b, { hitung: cukup(3) }));
        else s.retur!.push(barisRetur(b, { jumlah: 30, jumlahDisetujui: 30, hitung: kurang }), barisRetur(b, { id: `${b.id}-sisa`, jumlah: 20, status: "diajukan", jumlahDisetujui: null, diputusOleh: null, hitung: kurang }));
    } };
    const main = await buka(page, k);
    await main.getByRole("button", { name: "Simpan & lanjut" }).click(NAV);
    await main.getByRole("button", { name: "Tambah permintaan retur" }).click(NAV);
    const isi = async (no: number, kode: string, n: string) => {
        const g = main.getByRole("group", { name: `Barang retur ${no}` });
        await g.getByRole("combobox", { name: /^Barang/ }).selectOption(kode);
        await g.getByLabel("Jumlah").fill(n);
        await g.getByLabel("Kondisi barang").selectOption("rusak");
        return g;
    };
    const foto = async (no: number) => {
        await main.getByRole("group", { name: `Barang retur ${no}` }).getByRole("button", { name: "Ambil foto barang" }).click();
        const kamera = page.getByRole("dialog", { name: "Foto Bukti Kunjungan" });
        await kamera.locator('input[type="file"]').setInputFiles({ name: "foto.png", mimeType: "image/png", buffer: PNG });
        await kamera.getByRole("button", { name: /Gunakan/ }).click();
        await expect(kamera).toHaveCount(0);
    };
    await isi(1, "A-1", "3");
    await main.getByRole("button", { name: "Tambah barang lain" }).click();
    await isi(2, "A-2", "50");
    await main.getByRole("button", { name: "Tambah barang lain" }).click();
    await main.getByRole("button", { name: "Hapus barang 3" }).click();
    await main.getByRole("button", { name: "Ajukan 2 barang" }).click();
    await expect(main.getByText("Barang 1 belum diajukan.")).toBeVisible(); // foto wajib per barang
    await expect(main.getByText("Barang 2 belum diajukan.")).toBeVisible();
    expect(k.tulis.filter((x) => x.jalur === "retur")).toEqual([]);
    await foto(1); await foto(2);
    await rapi(page, "retur-isian");
    await main.getByRole("button", { name: "Ajukan 2 barang" }).click();
    await expect(main.getByText("Diminta 3 PCS, boleh 3 PCS, selisih 0 PCS. ")).toBeVisible();
    await expect(main.getByText("Diminta 2 KRT 2 PCS, boleh 1 KRT 6 PCS, selisih 20 PCS. ")).toBeVisible();
    await expect(main.getByText(/Jangan janjikan 20 PCS itu ke toko/)).toBeVisible();
    expect(k.tulis.filter((x) => x.jalur === "retur").map((x) => [x.body.kodeBarang, x.body.jumlah])).toEqual([["A-1", 3], ["A-2", 50]]);
    await expect(main.getByText("Disetujui sebagian", { exact: true })).toBeVisible();
    const lihat = main.getByRole("button", { name: "Lihat faktur dan returnya" });
    await expect(lihat, "barang yang cukup tidak punya riwayat").toHaveCount(1);
    await lihat.click();
    const faktur = main.getByRole("list", { name: "Faktur BARANG A-2" });
    await expect(faktur).toContainText("INV/2611/1, 03/11/2026"); await expect(faktur).toContainText("1 KRT, sudah dikurangi 10 PCS");
    await expect(main.getByText("2 KRT 14 PCS", { exact: true })).toBeVisible(); await expect(main.getByText("Termasuk diambil sebelum Accurate")).toBeVisible(); await expect(main.getByText("Termasuk diretur sebelum Accurate")).toBeVisible();
    await expect(faktur.getByRole("listitem")).toHaveCount(20); await expect(faktur.getByRole("listitem").first()).toContainText("INV/2612/2");
    await rapi(page, "retur-hasil-awal");
    await main.getByRole("button", { name: "Tampilkan 4 faktur yang lebih lama" }).click();
    await expect(faktur.getByRole("listitem")).toHaveCount(24); await expect(faktur.getByRole("listitem").last()).toContainText("INV/2003/AB0001, 01/03/2020");
    await rapi(page, "retur-hasil");
    // Admin menolak bagian yang tadinya disetujui: jumlah dan alasannya jelas, sisanya tetap menunggu.
    const asal = k.retur; k.retur = (k.retur as { id: string; namaBarang: string }[]).map((r) => (r.id.endsWith("-sisa") || r.namaBarang !== "BARANG A-2" ? r : { ...r, status: "ditolak", catatanPutusan: "Barang bukan dari kita" }));
    const muatUlang = async () => { await page.reload(NAV); await main.getByRole("button", { name: "Simpan & lanjut" }).click(NAV); };
    await muatUlang();
    await expect(main.getByText("Diminta 2 KRT 2 PCS. Admin menolak 1 KRT 6 PCS; 20 PCS lagi menunggu Admin. ")).toBeVisible(NAV);
    await expect(main.getByText("Catatan Admin: Barang bukan dari kita")).toBeVisible(); await expect(main.getByText("Ditolak sebagian", { exact: true })).toBeVisible();
    await expect(main.getByText(/Jangan janjikan/)).toHaveCount(0);
    await rapi(page, "retur-ditolak");
    // Sisanya kemudian disetujui sebagian: jumlahnya disebut, catatan kedua putusan tampil.
    k.retur = (k.retur as { id: string }[]).map((r) => (r.id.endsWith("-sisa") ? { ...r, status: "sebagian", jumlahDisetujui: 5, catatanPutusan: "Hanya 5 yang ada fakturnya" } : r));
    await muatUlang();
    await expect(main.getByText("20 PCS lagi disetujui sebagian 5 PCS.", { exact: false })).toBeVisible(NAV);
    await expect(main.getByText("Catatan Admin: Barang bukan dari kita. Hanya 5 yang ada fakturnya")).toBeVisible(); await expect(main.getByText("Ditolak sebagian", { exact: true })).toBeVisible();
    k.retur = asal; await muatUlang();
    await main.getByRole("button", { name: "Batalkan retur BARANG A-2" }).click(NAV);
    await expect(main.getByText("Dibatalkan", { exact: true })).toBeVisible();
    expect(k.tulis.filter((x) => x.body.putusan === "dibatalkan")).toHaveLength(2);
});

test("Tindak Lanjut: Admin memutus sebagian; toko ditinjau dan outlet tampil", async ({ page }) => {
    const tulis: Record<string, unknown>[] = [];
    const retur = { id: "r1", salesCode: "S-01", custCode: "C-01", custName: "PELANGGAN A", principle: "CABANG A", tanggal: HARI_INI, kodeBarang: "A-1", namaBarang: "BARANG A-1", satuan: "PCS", jumlah: 5, kondisi: "rusak",
        keterangan: null, batch: null, kedaluwarsa: null, fotoUrl: "/api/uploads/form-kontrol/a.jpg", kandidatFaktur: ["INV/2612/1"], status: "diajukan", jumlahDisetujui: null, catatanPutusan: null };
    await page.route("**/api/form-kontrol/**", (route) => {
        const req = route.request(), p = new URL(req.url()).pathname.replace("/api/form-kontrol/", "");
        if (req.method() !== "GET") { tulis.push(req.postDataJSON()); return route.fulfill(json({ success: true })); }
        if (p === "my-scope") return route.fulfill(json({ role: "admin", allowedSalesCodes: null, principles: [] }));
        if (p === "tindak-lanjut") return route.fulfill(json({ retur: [{ ...retur, hitung: { ...kurang, boleh: 0, asal: [], ditolak: true, faktur: [{ nomor: "INV/2003/AB0001", tanggal: "2020-03-01", jumlah: 24, dikurangi: 4 }, { nomor: "INV/2003/AB0002", tanggal: "2020-03-02", jumlah: 5, dikurangi: 5 }] } }, { ...retur, id: "r2", namaBarang: "BARANG A-2", status: "disetujui", jumlahDisetujui: retur.jumlah, diputusOleh: "sistem", srbId: null },
            { ...retur, id: "r3", namaBarang: "BARANG A-3", status: "disetujui", jumlahDisetujui: retur.jumlah, diputusOleh: "sistem", srbId: 5 }], bolehPutus: true, toko: [{ salesCode: "S-01", salesName: "SALES A", custCode: "C-02", custName: "PELANGGAN B", principle: "CABANG A",
            kondisi: "pindah", kali: 1, terakhir: HARI_INI, catatan: null }], outlet: [], bolehCek: true, stok: [{ id: "s1", salesCode: "S-01", salesName: "SALES A", custCode: "C-03", custName: "PELANGGAN C",
            principle: "CABANG A", tanggal: HARI_INI, namaBarang: "BARANG A-9", diisi: "2 KRT", terbanyak: "6 PCS" }] }));
        return route.fulfill(json({ rows: [] }));
    });
    await page.route((u) => u.pathname === "/api/retur", (r) => r.fulfill(json({ ok: true, nama: ["BARANG A-1"], toko: [], belumTerbaca: 0, retur: [], permintaan: [],
        faktur: [{ nomor: "INV/2612/1", tanggal: "2026-12-01", customerNo: "C-01", divisi: "CABANG A", nama: "BARANG A-1", satuan: "PCS", jumlah: 5, diretur: 0 }] })));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/form-kontrol?tab=tindak-lanjut", NAV);
    const main = page.locator("main");
    await expect(main.getByText("1 menunggu keputusan Admin")).toBeVisible(NAV);
    await expect(main.getByText("PELANGGAN B")).toBeVisible();
    await expect(main.getByRole("list", { name: "Stok yang perlu diperiksa" })).toContainText("Dicatat 2 KRT. Paling banyak membeli 6 PCS dalam sebulan.");
    await rapi(page, "tindak-lanjut-390");
    await main.getByRole("button", { name: "Periksa stok BARANG A-9 PELANGGAN C" }).click();
    const cek = page.getByRole("dialog"), simpanCek = cek.getByRole("button", { name: "Simpan hasil" });
    await expect(simpanCek).toBeDisabled();
    await cek.getByRole("radio", { name: "Stoknya memang ada" }).check();
    await expect(simpanCek).toBeDisabled();
    await cek.getByLabel(/Dari mana barangnya/).fill("Beli dari grosir lain");
    await page.screenshot({ path: "test-results/stok/periksa-stok.png" });
    await simpanCek.click();
    await expect.poll(() => tulis.length).toBe(1);
    expect(tulis.pop()).toMatchObject({ id: "s1", hasil: "memang_ada", catatan: "Beli dari grosir lain" });
    await main.getByRole("button", { name: "Putuskan retur BARANG A-1 PELANGGAN A" }).click();
    const d = page.getByRole("dialog");
    await expect(d.getByRole("radio", { name: /INV\/2003\/AB0001/ }), "faktur sebelum Accurate bisa dipilih").toBeVisible(); await expect(d).toContainText("1 KRT, sudah diretur 4 PCS");
    await expect(d.getByRole("radio", { name: /INV\/2003\/AB0002/ }), "yang sudah habis tidak ditawarkan").toHaveCount(0);
    await rapi(page, "putuskan-retur");
    await d.getByRole("radio", { name: /INV\/2003\/AB0001/ }).check(); // Q1076: faktur asal wajib ditunjuk
    await d.getByLabel(/Jumlah disetujui/).fill("2");
    await d.getByRole("button", { name: "Setujui retur" }).click();
    await expect.poll(() => tulis.length).toBe(1);
    expect(tulis.pop()).toMatchObject({ id: "r1", putusan: "sebagian", jumlah: 2, fakturAsal: "INV/2003/AB0001" });
    // Disetujui dari hitungan faktur: Admin masih bisa menolak dengan alasan sampai SRB-nya terbit.
    await expect(main.getByRole("button", { name: /^Tolak retur/ })).toHaveCount(1);
    await main.getByRole("button", { name: "Tolak retur BARANG A-2 PELANGGAN A" }).click();
    const t = page.getByRole("dialog"), tolak = t.getByRole("button", { name: "Tolak retur" });
    await expect(tolak).toBeDisabled();
    await t.getByLabel(/Alasan penolakan/).fill("Barang bukan dari kita");
    await page.screenshot({ path: "test-results/stok/tolak-retur.png" });
    await tolak.click();
    await expect.poll(() => tulis.length).toBe(1);
    expect(tulis[0]).toMatchObject({ id: "r2", putusan: "ditolak", catatan: "Barang bukan dari kita" });
});
