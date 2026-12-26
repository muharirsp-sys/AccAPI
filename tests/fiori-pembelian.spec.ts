/*
 * Tujuan: layar Pembelian (owner Q98, Q442-Q467): divisi yang kosong lebih dulu, saran bisa diubah lalu menjadi satu pesanan per pemasok, anggaran dan minimum, jawaban principal, selisih dengan LPB, harga hanya untuk yang berizin, dan isian yang belum disimpan ditanya dulu.
 * Caller: Playwright lokal (LOCAL_AUTH_BYPASS=true). Dependensi: /api/pembelian di-mock page.route (tanpa DB, tanpa Accurate). Data contoh generik.
 * Side Effects: tangkapan di SHOT_DIR (bawaan test-results/pembelian).
 */
import { expect, test, type Page } from "@playwright/test";
import type { BarisRinci, RinciPesanan, RingkasPesanan } from "../lib/pembelian/db";
import type { BarisDaftarPo, BarisHarga, BarisSaran, BarisTarget, HasilSaranBeli, RingkasDivisi, TugasBeli } from "../lib/pembelian/saran";

const json = (body: object, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify({ ok: status === 200, ...body }) }), NAV = { timeout: 60_000 } as const;
const U = (n: number) => `11111111-2222-4333-8444-55555555555${n}`, UUID = expect.stringMatching(/^[0-9a-f-]{36}$/), HARI = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(new Date()), RASIO = { PCS: 1, KRT: 24 };
const s = (no: string, nama: string, x: Partial<BarisSaran>): BarisSaran => ({ no, kodePrincipal: `P-${no}`, nama, pemasok: "PT PEMASOK SATU", rasio: RASIO, satuan: { nama: "KRT", isi: 24 }, kelipatan: 24, stok: "2 KRT", ditahan: "", dipesan: "", perjalanan: "", kebutuhan: "4 KRT", saran: 48, saranTeks: "2 KRT", perHari: 3.2, terjual: [240, 252, 96, 0, 120, 312, 84], punya: 48, habisHari: 15, kebutuhanHari: 30, pengamanHari: 15, usulPengaman: 22, kirimHari: 5, kosong: null, keadaan: "beli", alasan: "", banding: null, kurangOrder: false, berlebih: 0, harga: 1000, margin: 0.2, ...x });
const ROWS = [s("CTH-1", "SABUN MANDI CAIR AROMA LAVENDER ISI ULANG 450 ML CONTOH", { stok: "0", habisHari: 0, punya: 0, kurangOrder: true, dipesan: "1 KRT", saran: 96, kosong: { hari: 5, teks: "16 PCS" } }), s("CTH-2", "SAMPO CONTOH", { perjalanan: "1 KRT" }), s("CTH-3", "TEH CONTOH", { pemasok: "PT PEMASOK DUA", harga: null, margin: null }),
    s("CTH-4", "KOPI CONTOH", { keadaan: "cukup", saran: 0, saranTeks: "", stok: "90 KRT", habisHari: 675, punya: 2160, berlebih: 1872 }), s("CTH-5", "GULA CONTOH", { keadaan: "berhenti", saran: 0, saranTeks: "", alasan: "Diganti kemasan baru" })];
const TUGAS: TugasBeli[] = [{ kunci: "telat", judul: "Lewat tanggal janji", ket: "Tanyakan ke principal, lalu perbarui tanggalnya atau batalkan sisanya.", jumlah: 1, mendesak: true, bagian: "pesanan" }];
const DIVISI: RingkasDivisi[] = [{ divisi: "DIVISI A", beli: 3, kosong: 1, hampir: 0, nilai: 192_000 }, { divisi: "DIVISI B", beli: 1, kosong: 0, hampir: 2, nilai: 50_000 }];
const PESAN: RingkasPesanan = { id: U(1), nomor: "BL-2612-0001", divisi: "DIVISI A", pemasok: "PT PEMASOK SATU", sumber: "portal", nomorLuar: "", tanggal: HARI, janji: "2026-12-01", perkiraan: null, keadaan: "sebagian", telat: 25, selisih: ["lebih", "harga"], barang: 2, barangSisa: 1, oleh: "PETUGAS CONTOH" };
const b = (baris: number, nama: string, x: Partial<BarisRinci>): BarisRinci => ({ baris, itemNo: `CTH-${baris}`, nama, ganti: null, rasio: RASIO, kodePrincipal: "", saran: "1 KRT", alasan: "Pesanan atau promo NKA", dipesan: "2 KRT", dipesanN: 48, harapN: 48, dikonfirmasi: null, dibatalkan: "", gudang: null, lpb: "", bonus: "", sisa: "2 KRT", sisaN: 48, lebih: "", harga: 1000, hargaLpb: null, hargaNaik: false, keadaan: "tunggu", ...x });
const RINCI: RinciPesanan = { p: { ...PESAN, catatan: "", versi: "v1", konfirmasi: null, tutup: null }, baris: [b(1, "SABUN CONTOH", { lpb: "2 KRT 6 PCS", lebih: "6 PCS", sisa: "", sisaN: 0, hargaLpb: 1100, hargaNaik: true, keadaan: "beda", gudang: "2 KRT 5 PCS" }), b(2, "SAMPO CONTOH", {})], lpb: [{ lpbId: 9, nomor: "LPB/9", tanggal: HARI, ditentukan: false, gudang: "beda", barang: 1 }], lain: [], nilai: { sesuai: 0, periksa: 59_400 }, calon: [] };
const HARGA: BarisHarga[] = [{ itemNo: "CTH-1", nama: "SABUN CONTOH", divisi: "DIVISI A", nomor: "LPB/9", tanggal: HARI, satuan: "KRT", lama: 24_000, baru: 26_400, persen: 0.1, marginLama: 0.2, marginBaru: 0.12 }];
const PO: BarisDaftarPo[] = [{ id: 1, nomor: "PO.2026.08.00001", tanggal: "2026-08-01", umur: 147, pemasok: "PT PEMASOK SATU", keterangan: "", kelompok: "lama", barang: [{ itemNo: "CTH-1", nama: "SABUN CONTOH", jumlah: 48, sisa: 48 }] }];
const TARGET: BarisTarget[] = [{ divisi: "DIVISI A", target: 1_000_000, datang: 400_000, perjalanan: 100_000, saran: 192_000, kurang: 500_000, lebih: 308_000, oleh: "KEPALA CONTOH" }];

async function mock(page: Page, hak: object = {}, saran: Partial<HasilSaranBeli> = {}) {
    const kirim: { aksi: string; [k: string]: unknown }[] = [];
    await page.route((u) => u.pathname === "/api/pembelian", (r) => {
        if (r.request().method() === "POST") { const x = r.request().postDataJSON(); kirim.push(x); return r.fulfill(json(x.aksi === "pesanan" ? { id: U(1), nomor: "BL-2612-0001" } : x.aksi === "tempel" ? { baris: [{ itemNo: "CTH-2", nama: "SAMPO CONTOH", divisi: "DIVISI A", rasio: RASIO, jumlah: 72 }], gagal: ["ZZ: tidak dikenal"] } : { barang: 1 })); }
        const q = new URL(r.request().url()).searchParams, jawab: Record<string, object> = {
            ringkas: { tugas: TUGAS, hak: { catat: true, atur: true, harga: true, ...hak } }, divisi: { rows: DIVISI }, pilihan: { divisi: ["DIVISI A", "DIVISI B"], pemasok: [{ divisi: "DIVISI A", pemasok: "PT PEMASOK SATU" }, { divisi: "DIVISI A", pemasok: "PT PEMASOK DUA" }], sementara: [] },
            saran: { rows: ROWS, bulan: ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"], minimum: [{ pemasok: "PT PEMASOK SATU", nilai: 240_000 }], adaPesanan: false, peringatan: null, ...saran }, pesanan: { rows: [PESAN] }, pesanan_rinci: RINCI, harga: { rows: HARGA, belumTerbaca: 0 }, po: { rows: PO }, target: { rows: TARGET }, barang: { barang: ROWS[1] }, aturan: { rows: [] },
            cari: { rows: [{ no: "CTH-2", nama: "SAMPO CONTOH", divisi: "DIVISI A", kategori: "", rasio: RASIO, aktif: true }] } };
        return r.fulfill(json(jawab[q.get("bagian") ?? "ringkas"] ?? { rows: [] }));
    });
    return kirim;
}
const potret = (page: Page, nama: string) => page.screenshot({ path: `${process.env.SHOT_DIR ?? "test-results/pembelian"}/${nama}.png`, fullPage: true });
const rapi = async (page: Page) => expect(await page.evaluate(() => { const m = document.querySelector("main"); return Math.max(...[...document.querySelectorAll("header button")].map((x) => x.getBoundingClientRect().right - window.innerWidth), document.documentElement.scrollWidth - document.documentElement.clientWidth, m ? m.scrollWidth - m.clientWidth : 0); })).toBeLessThanOrEqual(1);
test.beforeEach(async ({ page }) => { await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" }); });

test("saran: dari divisi yang kosong, diubah, disesuaikan, lalu menjadi satu pesanan per pemasok", async ({ page }) => {
    const kirim = await mock(page); await page.setViewportSize({ width: 1366, height: 900 }); await page.goto("/pembelian", NAV);
    const main = page.locator("main"), dialog = page.getByRole("dialog"), pesan = main.getByRole("textbox", { name: /^Pesan SAMPO CONTOH/ }), catat = main.getByRole("button", { name: "Catat sebagai pesanan" });
    await expect(main.getByRole("button", { name: /Lewat tanggal janji/ })).toBeVisible(NAV); await potret(page, "kerja"); await rapi(page);
    await main.getByRole("button", { name: "DIVISI A" }).first().click(); await expect(page).toHaveURL(/bagian=saran&divisi=DIVISI/); await expect(main.getByText("Belum ada pesanan DIVISI A yang dicatat.")).toBeVisible();
    await expect(catat).toHaveAttribute("title", /pilih satu pemasok dulu/); await expect(main.getByText("KOPI CONTOH")).toHaveCount(0);
    await main.getByLabel(/^Pemasok/).selectOption("PT PEMASOK SATU"); await expect(main.getByText("Belum mencapai minimum pesanan Rp 240.000.")).toBeVisible(); await expect(main.getByRole("status").filter({ hasText: "barang dipesan" })).toHaveText("2 barang dipesan, Rp 144.000 sebelum PPN");
    await potret(page, "saran"); await rapi(page);
    await main.getByRole("button", { name: "Tambah barang yang paling cepat habis" }).click(); await expect(main.getByText(/Jumlah ditambah sampai minimum/)).toBeVisible(); await expect(main.getByText("Belum mencapai minimum")).toHaveCount(0);
    await main.getByRole("button", { name: "Kembalikan ke saran" }).click(); await expect(main.getByText("menjadi cukup 30 hari").first()).toBeVisible(); await pesan.fill("100"); await expect(main.getByText("menjadi cukup 765 hari").first()).toBeVisible();
    await main.getByLabel("Tampilkan").selectOption("berlebih"); await expect(main.getByText("Stok 1 barang cukup lebih dari 120 hari.").filter({ visible: true }).first()).toBeVisible(); await expect(main.getByText("Berlebih 78 KRT").filter({ visible: true }).first()).toBeVisible(); await expect(main.getByText(/Kelebihannya senilai Rp 1\.872\.000/)).toBeVisible(); await potret(page, "berlebih"); await rapi(page);
    await main.getByLabel("Tampilkan").selectOption("beli"); await main.getByRole("button", { name: /Rincian SAMPO CONTOH/ }).first().click(); await expect(main.getByText("66 hari: pesan tiap 30 hari", { exact: false })).toHaveCount(0); await expect(main.getByText("50 hari: pesan tiap 30 hari, lama kirim 5 hari, stok pengaman 15 hari").filter({ visible: true }).first()).toBeVisible(); await expect(main.getByText("Terjual tiap bulan (KRT)").filter({ visible: true }).first()).toBeVisible(); await potret(page, "saran-rincian"); await rapi(page);
    await pesan.fill("1,5"); await expect(main.getByText("Kelipatan pesan 24 PCS").first()).toBeVisible(); await pesan.fill("dua"); await expect(catat).toHaveAttribute("title", /bukan angka/); await pesan.fill("3");
    await main.getByRole("button", { name: "Harga beli" }).click(); await main.getByRole("button", { name: "Saran beli", exact: true }).click(); await main.getByLabel(/^Divisi/).selectOption("DIVISI A"); await expect(pesan).toHaveValue("3"); await expect(main.getByLabel(/^Pemasok/)).toHaveValue("PT PEMASOK SATU"); await expect(dialog).toHaveCount(0);
    await catat.click(); await expect(main.getByLabel(/^Pemasok/)).toHaveValue("PT PEMASOK SATU"); await expect(main.getByLabel("SAMPO CONTOH, KRT")).toHaveValue("3"); await expect(main.getByRole("textbox", { name: /^Harga per KRT/ }).first()).toHaveValue("24.000".replace(".", ""));
    await main.getByText("Tempel dari Excel").click(); await main.getByLabel(/^Kode, jumlah, dan satuan/).fill("CTH-2\t3\tKRT\nZZ\t1"); await main.getByRole("button", { name: "Masukkan ke daftar" }).click(); await expect(main.getByText("1 barang dimasukkan, 1 baris tidak.")).toBeVisible();
    const simpan = main.getByRole("button", { name: "Simpan pesanan" }); await expect(simpan).toHaveAttribute("title", "Pilih cara pesanan dikirim"); await main.getByLabel(/^Dikirim lewat/).selectOption("portal"); await expect(simpan).toHaveAttribute("title", "Pilih alasan jumlah SAMPO CONTOH berbeda dari saran"); await potret(page, "catat"); await rapi(page);
    await main.getByLabel("Alasan untuk 1 barang yang berbeda dari saran").selectOption("nka"); await expect(main.getByLabel("Alasan jumlah SAMPO CONTOH berbeda dari saran")).toHaveValue("nka"); await expect(main.getByLabel(/^Alasan jumlah SABUN/)).toHaveCount(0); await simpan.click();
    await expect(main.getByText("Pesanan BL-2612-0001 tersimpan.")).toBeVisible(); await expect(page).toHaveURL(new RegExp(`bagian=pesanan&id=${(kirim.at(-1)!.isi as { id: string }).id}`));
    expect(kirim.at(-1)).toEqual({ aksi: "pesanan", isi: expect.objectContaining({ id: UUID, divisi: "DIVISI A", pemasok: "PT PEMASOK SATU", sumber: "portal", tanggal: HARI, baris: [expect.objectContaining({ itemNo: "CTH-1", dipesan: 96, saran: 96, harga: 1000 }), expect.objectContaining({ itemNo: "CTH-2", dipesan: 72, saran: 48, alasan: "nka", harga: 1000 })] }) });
});

test("saran: ubahan pemasok dan divisi lain tetap ada sesudah satu pemasok disimpan", async ({ page }) => {
    await mock(page); await page.setViewportSize({ width: 1366, height: 900 }); await page.goto("/pembelian?bagian=saran&divisi=DIVISI%20A", NAV);
    const main = page.locator("main"), divisi = main.getByLabel(/^Divisi/), teh = main.getByRole("textbox", { name: /^Pesan TEH CONTOH/ }), sampo = main.getByRole("textbox", { name: /^Pesan SAMPO CONTOH/ });
    await teh.fill("7", NAV); await sampo.fill("3"); await main.getByLabel(/^Pemasok/).selectOption("PT PEMASOK SATU"); await main.getByRole("button", { name: "Catat sebagai pesanan" }).click();
    await main.getByLabel(/^Dikirim lewat/).selectOption("portal"); await main.getByLabel("Alasan untuk 1 barang yang berbeda dari saran").selectOption("toko"); await main.getByRole("button", { name: "Simpan pesanan" }).click(); await expect(main.getByText("Pesanan BL-2612-0001 tersimpan.")).toBeVisible();
    await main.getByRole("button", { name: "Saran beli", exact: true }).click(); await divisi.selectOption("DIVISI B"); await expect(teh).toHaveValue("2"); await teh.fill("9"); await divisi.selectOption("DIVISI A"); await main.getByLabel(/^Pemasok/).selectOption("");
    await expect(teh).toHaveValue("7"); await expect(sampo).toHaveValue("2"); await expect(page.getByRole("dialog")).toHaveCount(0); await divisi.selectOption("DIVISI B"); await expect(teh).toHaveValue("9");
});

test("saran: ubahan tidak hilang saat formulir dibatalkan, yang tidak tampil disebutkan, dan barang tanpa pemasok tidak menghalangi", async ({ page }) => {
    await mock(page, {}, { rows: [ROWS[0], ROWS[1], { ...ROWS[2], pemasok: "" }, ROWS[3]] }); await page.setViewportSize({ width: 1366, height: 900 }); await page.goto("/pembelian?bagian=saran&divisi=DIVISI%20A", NAV);
    const main = page.locator("main"), pesan = main.getByRole("textbox", { name: /^Pesan SAMPO CONTOH/ }), catat = main.getByRole("button", { name: "Catat sebagai pesanan" });
    await expect(main.getByText(/1 barang belum pernah ada di LPB, pastikan PT PEMASOK SATU memang menjualnya/)).toBeVisible(NAV); await expect(catat).toBeEnabled();
    await pesan.fill("5"); await main.getByLabel("Cari barang").fill("SABUN"); await expect(pesan).toHaveCount(0); await expect(main.getByText("2 di antaranya tidak tampil dengan pilihan di atas.")).toBeVisible(); await potret(page, "saran-tidak-tampil");
    await main.getByRole("button", { name: "Tampilkan yang akan dipesan" }).click(); await expect(pesan).toHaveValue("5"); await expect(main.getByText(/di antaranya tidak tampil/)).toHaveCount(0); await expect(main.getByText("KOPI CONTOH")).toHaveCount(0);
    await pesan.fill(""); await expect(pesan).toBeVisible(); await pesan.fill("5");
    await catat.click(); await expect(main.getByLabel(/^Pemasok/)).toHaveValue("PT PEMASOK SATU"); const jumlah = main.getByLabel("SAMPO CONTOH, KRT"); await expect(jumlah).toHaveValue("5");
    await main.getByLabel("Tambah barang").fill("SAMPO"); await main.getByRole("button", { name: "Cari", exact: true }).click(); await main.getByRole("list", { name: "Barang yang ditemukan" }).getByRole("button", { name: /SAMPO CONTOH/ }).click(); await expect(jumlah).toHaveValue("5");
    await main.getByRole("button", { name: "Batal", exact: true }).click(); await page.getByRole("dialog").getByRole("button", { name: "Tinggalkan" }).click(); await expect(pesan).toHaveValue("5");
});
test("saran: minimum satu pemasok tidak menambah barang pemasok lain", async ({ page }) => {
    await mock(page, {}, { rows: [ROWS[0], ROWS[1], { ...ROWS[2], harga: 1000, habisHari: 1 }] }); await page.setViewportSize({ width: 1366, height: 900 }); await page.goto("/pembelian?bagian=saran&divisi=DIVISI%20A", NAV);
    const main = page.locator("main"), teh = main.getByRole("textbox", { name: /^Pesan TEH CONTOH/ }); await teh.fill("", NAV);
    await main.getByRole("button", { name: "Tambah barang yang paling cepat habis" }).click(); await expect(main.getByText(/Jumlah ditambah sampai minimum/)).toBeVisible(); await expect(teh).toHaveValue(""); await expect(main.getByRole("button", { name: "Catat sebagai pesanan" })).toBeEnabled();
});

test("pesanan: selisih menyebut siapa yang menyelesaikan, jawaban principal, batalkan sisa, dan tutup beralasan", async ({ page }) => {
    const kirim = await mock(page); await page.setViewportSize({ width: 1366, height: 900 }); await page.goto(`/pembelian?bagian=pesanan&id=${U(1)}`, NAV);
    const main = page.locator("main"), dialog = page.getByRole("dialog");
    await expect(main.getByText(/Harga LPB lebih tinggi daripada harga pesanan\. Diselesaikan Pembelian dan Finance\./)).toBeVisible(NAV); await expect(main.getByText("Lewat janji 25 hari").first()).toBeVisible(); await expect(main.getByText("Rp 59.400")).toBeVisible(); await potret(page, "pesanan"); await rapi(page);
    await main.getByRole("button", { name: "Batalkan sisa SAMPO CONTOH" }).first().click(); await dialog.getByLabel("Jumlah yang dibatalkan, KRT").fill("3"); await expect(dialog.getByRole("button", { name: "Batalkan sisa" })).toHaveAttribute("title", "Melebihi sisa yang belum datang"); await dialog.getByLabel("Jumlah yang dibatalkan, KRT").fill("1"); await dialog.getByLabel(/^Alasan/).fill("principal kosong"); await dialog.getByRole("button", { name: "Batalkan sisa" }).click(); await expect(dialog).toHaveCount(0);
    await main.getByRole("button", { name: "Catat jawaban principal" }).click(); await main.getByLabel("SAMPO CONTOH, disanggupi, KRT").fill(""); await expect(main.getByRole("button", { name: "Simpan jawaban" })).toHaveAttribute("title", /atau 0 bila tidak dikirim/); await main.getByLabel("SAMPO CONTOH, disanggupi, KRT").fill("0"); await main.getByLabel(/^Tanggal janji datang/).fill("2027-01-05"); await potret(page, "jawaban"); await rapi(page); await main.getByRole("button", { name: "Simpan jawaban" }).click();
    await main.getByRole("button", { name: "Tutup pesanan" }).click(); await dialog.getByLabel(/^Penyelesaian selisihnya/).fill("sepakat potong tagihan"); await dialog.getByRole("button", { name: "Tutup pesanan" }).click(); await expect(main.getByText("Pesanan BL-2612-0001 ditutup.")).toBeVisible();
    expect(kirim).toEqual([{ aksi: "batal_sisa", id: U(1), versi: "v1", baris: 2, jumlah: 24, alasan: "principal kosong" }, { aksi: "konfirmasi", id: U(1), versi: "v1", janji: "2027-01-05", nomorLuar: "", baris: [{ baris: 1, dikonfirmasi: 48, ganti: "" }, { baris: 2, dikonfirmasi: 0, ganti: "" }] }, { aksi: "tutup", id: U(1), versi: "v1", alasan: "sepakat potong tagihan" }]);
});

test("ponsel tanpa izin harga: bagian harga tidak ada, jumlah tetap bisa diisi", async ({ page }) => {
    await mock(page, { atur: false, harga: false }, { rows: ROWS.map((r) => ({ ...r, harga: null, margin: null })), minimum: [], adaPesanan: true }); await page.setViewportSize({ width: 390, height: 844 }); await page.goto("/pembelian?bagian=harga", NAV);
    const main = page.locator("main"), bagian = main.getByRole("combobox", { name: "Bagian" });
    await expect(bagian).toHaveValue("kerja", NAV); await expect(bagian.locator("option")).toHaveText(["Perlu dikerjakan", "Saran beli", "Pesanan", "PO di Accurate"]); await potret(page, "hp-kerja"); await rapi(page);
    await main.getByRole("button", { name: /DIVISI A/ }).click(); await expect(main.getByText("SAMPO CONTOH").locator("visible=true")).toBeVisible(); await expect(main.getByText("Rp")).toHaveCount(0); await main.getByRole("textbox", { name: /^Pesan SAMPO CONTOH/ }).locator("visible=true").fill("5"); await expect(main.getByRole("status").filter({ hasText: "barang dipesan" })).toHaveText("3 barang dipesan"); await expect(main.getByText("menjadi cukup 52 hari").locator("visible=true")).toBeVisible(); await potret(page, "hp-saran"); await rapi(page);
    await main.getByRole("button", { name: /Rincian SAMPO CONTOH/ }).locator("visible=true").click(); await expect(main.getByText("Terjual tiap bulan (KRT)").locator("visible=true")).toBeVisible(); await potret(page, "hp-saran-rincian"); await rapi(page);
    await main.getByLabel(/^Pemasok/).selectOption("PT PEMASOK SATU"); await main.getByRole("button", { name: "Catat sebagai pesanan" }).click(); await expect(main.getByLabel("Alasan jumlah SAMPO CONTOH berbeda dari saran")).toBeVisible(); await potret(page, "hp-catat"); await rapi(page);
});

test("harga, program, target, PO, dan aturan", async ({ page }) => {
    const kirim = await mock(page); await page.setViewportSize({ width: 1366, height: 900 }); await page.goto("/pembelian?bagian=harga", NAV);
    const main = page.locator("main"), dialog = page.getByRole("dialog"), ke = (n: string) => main.getByRole("group", { name: "Bagian" }).getByRole("button", { name: n }).click();
    await expect(main.getByText("20% menjadi 12%").first()).toBeVisible(NAV); await potret(page, "harga"); await rapi(page);
    await ke("Program dan target"); await expect(main.getByText("Rp 308.000").first()).toBeVisible(); await main.getByRole("searchbox", { name: /^Barang/ }).fill("sampo"); await page.keyboard.press("Enter"); await main.getByRole("button", { name: /^SAMPO CONTOH/ }).click();
    await main.getByLabel("Jumlah dengan program, KRT").fill("10"); await main.getByLabel(/^Harga program per KRT/).fill("20000"); await main.getByLabel(/^Biaya modal setahun/).fill("12"); await expect(main.getByText(/Program ini untung Rp/)).toBeVisible(); await potret(page, "program"); await rapi(page);
    await ke("PO di Accurate"); await expect(main.getByText("Perlu ditutup").first()).toBeVisible(); await main.getByRole("button", { name: /Rincian PO\.2026/ }).first().click(); await expect(main.getByText("Tidak pernah diterima.", { exact: false }).first()).toBeVisible(); await potret(page, "po"); await rapi(page);
    await ke("Aturan beli"); await main.getByRole("combobox", { name: "Divisi" }).selectOption("DIVISI A"); await main.getByRole("button", { name: "Pilih semua (4)" }).click(); await main.getByRole("button", { name: /^Setujui usulan/ }).click(); await expect(main.getByText("Stok pengaman 1 barang disetujui.")).toBeVisible();
    await main.getByRole("button", { name: "Tambah aturan" }).click(); await dialog.getByLabel(/^Berlaku untuk/).selectOption("pemasok"); await dialog.getByLabel(/^Pemasok/).selectOption("PT PEMASOK DUA"); await dialog.getByLabel(/^Lama kirim/).fill("7"); await potret(page, "aturan"); await dialog.getByRole("button", { name: "Simpan aturan" }).click(); await expect(main.getByText("Aturan PT PEMASOK DUA tersimpan.")).toBeVisible();
    expect(kirim.map((k) => [k.aksi, k.kode ?? (k.isi as object[]).length, k.kirimHari])).toEqual([["pengaman", 4, undefined], ["aturan", "PT PEMASOK DUA", 7]]);
});
