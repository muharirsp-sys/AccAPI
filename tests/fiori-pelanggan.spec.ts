/*
 * Tujuan: layar Pelanggan 360 (P1.6 owner Q10, Q63-Q67): cari toko, riwayat satu toko, tindak lanjut, kelompok toko, usulan peluang, catatan lapangan, hasil peluang; galat, kosong, izin, ponsel.
 * Caller: Playwright lokal (LOCAL_AUTH_BYPASS=true). Dependensi: /api/pelanggan di-mock (tanpa DB). Data contoh generik. Side Effects: tangkapan di test-results/.
 */
import { expect, test, type Page } from "@playwright/test";

const json = (body: unknown, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) }), NAV = { timeout: 60_000 } as const, MUAT = { timeout: 30_000 } as const;
const NOTA = { jumlah: 1, nilai: 600000, tertagih: 0, sisa: 600000, umurMaks: 33, lewatTempo: 1 }, POLA = { interval: 12, hariSejak: 32, turun: null, kali: 5 };
const RISIKO = { kondisi: "berisiko", alasan: "Biasanya membeli tiap ±12 hari. Sekarang sudah 32 hari.", kembali: false, pola: POLA, ubah: null }, STABIL = { ...RISIKO, kondisi: "stabil", alasan: "Biasanya membeli tiap ±20 hari. Terakhir 10 hari lalu." };
const TOKO = { no: "C-1-AL", nama: "TOKO MELATI", kodeToko: "C-1", alamat: "Jl. Contoh 1", kategori: "TT", grup: "sah", sampai: "2026-12-22", kondisi: RISIKO, sebab: ["1 dari 4 barang yang biasa dibeli sedang kosong."],
    anggota: [{ no: "C-1-AL", nama: "TOKO MELATI", divisi: "ALFA", kategori: "TT", alamat: "Jl. Contoh 1", nonaktif: true, kondisi: RISIKO, dpp90: 2600000, nota: NOTA }, { no: "C-1-BE", nama: "TOKO MELATI", divisi: "BETA", kategori: "TT", alamat: null, nonaktif: false, kondisi: STABIL, dpp90: 3600000, nota: null }],
    omzet: { bulanIni: 1200000, bulanLalu: 1500000, hari90: 6200000, barang30: 3 }, nota: { ringkas: NOTA, baris: [{ id: 1, nomor: "INV/2026/11/00001", tanggal: "2026-11-20", jatuhTempo: "2026-12-04", nilai: 600000, tertagih: 0, sisa: 600000, umur: 33, lewatTempo: 19, divisi: "ALFA" }] },
    produk: [{ kode: "A1", nama: "SABUN CONTOH", divisi: "ALFA", kali: 5, dpp90: 1500000, terakhir: "2026-11-20", kosong: true, berhenti: true }, { kode: "B1", nama: "KONDISIONER CONTOH", divisi: "BETA", kali: 4, dpp90: 3600000, terakhir: "2026-12-12", kosong: false, berhenti: false }],
    faktur: [{ nomor: "INV/2026/11/00001", tanggal: "2026-11-20", total: 600000, sisa: 600000, divisi: "ALFA" }], retur: [{ nomor: "RJN/2612/XA00001", tanggal: "2026-12-01", total: 40000, divisi: "ALFA" }, { nomor: "SRT.2026.04.00001", tanggal: "2026-04-04", total: 5000, divisi: "" }], kunjungan: [{ tanggal: "2026-12-20", divisi: "ALFA", sales: "SALES A", status: "not_order", alasan: "Stok masih banyak", kondisi: null, tujuan: null }],
    jadwal: [{ sales: "SALES A", divisi: "ALFA", hari: "Senin", minggu: "genap", frekuensi: 2 }], tertunda: [{ tanggal: "2026-12-22", status: "queued", divisi: "BETA" }],
    peluang: [{ id: "p1", kodeToko: "C-1", custName: "TOKO MELATI", principle: "BETA", salesCode: "S-B", salesName: "SALES B", skor: 0, kalimat: "Diusulkan PETUGAS A: Cocok untuk vitamin rambut", barang: [{ kode: "V1", nama: "VITAMIN CONTOH" }], status: "diteruskan", catatan: null, pengusul: "PETUGAS A" }],
    keluhan: [{ id: "11111111-2222-4333-8444-555555555551", nomor: "KL-2026-00001", jenis: "barang_kurang", status: "dilaksanakan", divisi: "BETA", uraian: "Kurang dua karton dari nota", tanggal: "2026-12-21" }],
    catatan: [{ id: 7, jenis: "hari_terima", isi: "Terima barang sesudah jam 10 pagi", sumber: "pemilik", olehNama: "PETUGAS B", pada: "2026-12-20", milik: true }],
    aturan: [{ kunci: "C-1-AL", nomor: "AT-202612-001", nama: "Piutang yang sudah lama", tindakan: "ingat", pesan: "Tagih lebih dulu.", sejak: "2026-12-20T03:00:00Z", ditangani: false }] };
const TINDAK = { divisi: "ALFA", sampai: "2026-12-22", jumlah: { berisiko: 1, stabil: 4, perhatian: 0 }, kembali: 1, rows: [{ no: "C-1-AL", nama: "TOKO MELATI", kategori: "TT", kondisi: "berisiko", kembali: false, alasan: RISIKO.alasan, terakhir: "2026-11-20", biasa: 900000, kunjungan: "2026-12-20" },
    { no: "C-9-AL", nama: "TOKO KEMBALI", kategori: "TT", kondisi: "stabil", kembali: true, alasan: "Membeli lagi sesudah lebih dari 90 hari berhenti.", terakhir: "2026-12-21", biasa: 100000, kunjungan: null }] };
const A = (no: string, nama: string, divisi: string, kategori = "TT") => ({ no, nama, divisi, kategori, alamat: null });
const GRUP = { cocok: 5322, sah: 0, rows: [{ kode: "C-2", masalah: "nama_beda", nama: ["TOKOKENANGA", "TOKOMAWAR"], anggota: [A("C-2-AL", "TOKO MAWAR", "ALFA"), A("C-2-BE", "TOKO KENANGA", "BETA")], catatan: null, olehNama: null },
    { kode: "C-4", masalah: "jenis_beda", nama: ["TOKOANGGREK"], anggota: [A("C-4-AL", "TOKO ANGGREK", "ALFA"), A("C-4-BE", "TOKO ANGGREK", "BETA", "MT")], catatan: null, olehNama: null }, { kode: "C-5", masalah: "beda_toko", nama: ["TOKOX", "TOKOY"], anggota: [A("C-5-AL", "TOKO X", "ALFA"), A("C-5-BE", "TOKO Y", "BETA")], catatan: "Alamatnya berbeda", olehNama: "PETUGAS A" }] };
const U = (n: number) => ({ matang30: n, ulang30: n ? n - 1 : 0, matang60: 0, ulang60: 0, matang90: 0, ulang90: 0 });
const HASIL = { rows: [{ principle: "BETA", peluang: 20, ditawarkan: 8, berhasil: 4, omzet: 1200000, ...U(4), banding: U(10) }], pengusul: [{ nama: "PETUGAS A", usulan: 3, berhasil: 1 }] };
const SEMUA = ["pelanggan.lihat", "pelanggan.semua_divisi", "pelanggan.sahkan_toko"];
// Dokumen dari route.fulfill (beriIzin) dianggap bukan jaringan lokal oleh Edge, jadi skrip localhost diblokir. Hanya di peramban tes ini.
test.use({ launchOptions: { args: ["--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests,PrivateNetworkAccessSendPreflights"] } });
/** Bypass lokal hanya membawa izin admin lama ke klien; kunci pelanggan.* ditambahkan ke payload halaman (pola tests/super-ai.spec.ts). */
async function beriIzin(page: Page) {
    await page.route((u) => u.pathname === "/pelanggan", async (r) => {
        const res = await r.fetch({ maxRetries: 3 }), headers = { ...res.headers() }; delete headers["content-length"]; delete headers["content-encoding"];
        await r.fulfill({ status: res.status(), headers, body: (await res.text()).replace(/permKeys(\\?)":\[/g, (_, e: string) => `permKeys${e}":[${SEMUA.map((k) => `${e}"${k}${e}"`).join(",")},`) });
    });
}
async function buka(page: Page, alamat = "/pelanggan", o: { izin?: string[]; divisi?: string[]; toko?: object | null; tolak?: string; lebar?: number } = {}) {
    const kirim: Record<string, unknown>[] = [];
    await page.setViewportSize({ width: o.lebar ?? 1366, height: 850 }); await beriIzin(page);
    await page.route((u) => u.pathname === "/api/pelanggan", (r) => {
        const q = new URL(r.request().url()).searchParams;
        if (r.request().method() === "POST") { const isi = r.request().postDataJSON() as Record<string, unknown>; kirim.push(isi); return o.tolak ? r.fulfill(json({ ok: false, error: o.tolak }, 409)) : r.fulfill(json({ ok: true, id: 1, jumlah: Array.isArray(isi.toko) ? isi.toko.length : 5322, lewat: 0 })); }
        if (q.has("grup")) return r.fulfill(json({ ok: true, ...GRUP }));
        if (q.has("hasil")) return r.fulfill(json({ ok: true, ...HASIL }));
        if (q.has("principal")) return r.fulfill(json({ ok: true, rows: ["ALFA", "BETA", "GAMMA"] }));
        if (q.has("q")) return r.fulfill(json({ ok: true, rows: q.get("q") === "melati" ? [{ no: "C-1-AL", nama: "TOKO MELATI", alamat: "Jl. Contoh 1", kategori: "TT", divisi: ["ALFA", "BETA"] }] : [] }));
        if (q.has("no")) return o.toko === null ? r.fulfill(json({ ok: false, error: "Toko tidak ditemukan di divisi yang boleh Anda lihat." }, 404)) : r.fulfill(json({ ok: true, toko: { ...TOKO, ...o.toko }, program: PROGRAM }));
        if (q.has("daftar")) return r.fulfill(json({ ok: true, ...TINDAK, divisi: q.get("daftar") }));
        return r.fulfill(json({ ok: true, izin: o.izin ?? SEMUA, divisi: o.divisi ?? ["ALFA", "BETA"], sampai: "2026-12-22" }));
    });
    await page.goto(alamat, NAV); await expect(page.getByRole("heading", { level: 1 })).toBeVisible(MUAT);
    return kirim;
}
const PROGRAM = [{ id: "p1", nomor: "PRG-2026-00001", jenis: "pembelian", principal: "ALFA", nama: "Target belanja akhir tahun", sampai: "2026-12-31", target: 5_000_000, satuan: "RP", jumlahBarang: 0, toko: { status: "kurang", realisasi: 3_250_000, barangDibeli: 0, pertama: null, tanpaIsi: 0 } }];
const muat = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test("cari toko sampai riwayatnya: kondisi, sebab, nota per divisi, barang yang berhenti, kunjungan, dan peluang", async ({ page }) => {
    await buka(page); await expect(page.getByText("Pembelian dihitung sampai 22/12/2026.")).toBeVisible(MUAT);
    await page.getByLabel("Nama atau kode toko").fill("me"); await page.waitForTimeout(500); await expect(page.getByRole("list", { name: "Hasil pencarian toko" })).toHaveCount(0);
    await page.getByLabel("Nama atau kode toko").fill("zzz"); await expect(page.getByText("Tidak ada toko yang cocok")).toBeVisible();
    await page.getByLabel("Nama atau kode toko").fill("melati"); await page.getByRole("list", { name: "Hasil pencarian toko" }).getByRole("link", { name: /TOKO MELATI/ }).click();
    await expect(page.getByRole("heading", { level: 1, name: "TOKO MELATI" })).toBeVisible(MUAT);
    const k = page.locator("#kondisi"); await expect(k.getByText("Sekarang sudah 32 hari.").first()).toBeVisible(); await expect(k.getByText("1 dari 4 barang yang biasa dibeli sedang kosong.")).toBeVisible(); await expect(k.getByText("turun 20% dari tanggal yang sama bulan lalu")).toBeVisible(); await expect(k.getByRole("list", { name: "Dari aturan usaha" }).getByText("Tagih lebih dulu. Piutang yang sudah lama, sejak 20/12/2026, C-1-AL")).toBeVisible();
    await expect(k.getByRole("row", { name: /BETA/ })).toContainText("Stabil"); const retur = page.getByRole("list", { name: "Retur terakhir" }).getByRole("listitem"); await expect(retur.filter({ hasText: "RJN/2612/XA00001" })).toContainText("01/12/2026, ALFA"); await expect(retur.filter({ hasText: "SRT.2026.04.00001" })).toContainText("04/04/2026, divisi tidak tercantum"); await expect(k.getByRole("row", { name: /ALFA/ })).toContainText("Nonaktif di Accurate"); await expect(k.getByText("Kelompok toko sudah disetujui")).toBeVisible();
    await expect(page.locator("#nota").getByText("Lewat 19 hari").first()).toBeVisible(); await expect(page.locator("#nota").getByText("Antre", { exact: true })).toBeVisible();
    await expect(page.locator("#barang").getByRole("table", { name: /Biasa dibeli, sekarang tidak/ })).toContainText("SABUN CONTOH"); await expect(page.locator("#barang").getByRole("table", { name: /Masih dibeli/ })).toContainText("KONDISIONER CONTOH");
    await expect(page.getByRole("list", { name: "Jadwal" }).getByRole("listitem").filter({ hasText: "SALES A" })).toHaveText("SALES ASeninALFAminggu genap, 2 kali sebulan"); await expect(page.locator("#kunjungan").getByText("Stok masih banyak")).toBeVisible();
    await expect(page.locator("#peluang").getByText("Diusulkan PETUGAS A: Cocok untuk vitamin rambut")).toBeVisible(); expect(await muat(page)).toBe(true);
    await expect(page.getByRole("list", { name: "Program toko" })).toContainText("kurang Rp 1.750.000"); await page.screenshot({ path: "test-results/pelanggan-toko.png", fullPage: true });
    await page.goBack(); await expect(page.getByLabel("Nama atau kode toko")).toHaveValue("melati", MUAT);
});
test("catatan lapangan: nomor telepon ditolak di layar, sumber wajib, tersimpan, dan bisa ditarik", async ({ page }) => {
    const kirim = await buka(page, "/pelanggan?no=C-1-AL"); await page.getByRole("button", { name: "Tambah catatan…" }).click();
    const d = page.getByRole("dialog"), simpan = d.getByRole("button", { name: "Simpan catatan" }); await d.getByLabel("Jenis catatan").selectOption("jam_kunjungan"); await expect(d.getByText(/Terlihat oleh semua divisi/)).toBeVisible();
    await d.getByLabel("Isi catatan").fill("Hubungi 081234567890"); await expect(d.getByText("Pilih sumber catatan.")).toBeVisible(); await d.getByLabel("Sumbernya").selectOption("pemilik"); await expect(d.getByText(/Jangan tulis nomor telepon, KTP, rekening, email/)).toBeVisible(); await expect(simpan).toBeDisabled();
    await d.getByLabel("Isi catatan").fill("Datang sebelum jam 11 siang"); await simpan.click(); await expect(page.getByText("Catatan disimpan.")).toBeVisible();
    expect(kirim).toEqual([{ aksi: "catatan_tambah", no: "C-1-AL", jenis: "jam_kunjungan", sumber: "pemilik", isi: "Datang sebelum jam 11 siang" }]);
    await page.getByRole("button", { name: "Tarik catatan Hari penerimaan barang" }).click(); await page.getByRole("dialog").getByRole("button", { name: "Tarik catatan" }).click(); await expect(page.getByText("Catatan ditarik.")).toBeVisible(); expect(kirim[1]).toEqual({ aksi: "catatan_tarik", id: 7 });
});
test("usulan peluang: pilih principal dan alasan; penolakan server tampil di dialog tanpa mengosongkan isian", async ({ page }) => {
    const kirim = await buka(page, "/pelanggan?no=C-1-AL", { tolak: "Principal ini tugas Anda sendiri. Tawarkan langsung saat kunjungan." }); await page.getByRole("button", { name: "Usulkan peluang…" }).click(); const d = page.getByRole("dialog");
    await d.getByLabel("Principal", { exact: false }).first().selectOption("GAMMA"); await d.getByLabel("Kenapa toko ini cocok").fill("Sering"); await expect(d.getByText("Tulis alasannya, sedikitnya 10 huruf.")).toBeVisible();
    await d.getByLabel("Kenapa toko ini cocok").fill("Pembeli sampo menanyakan vitamin rambut"); await d.getByRole("button", { name: "Kirim usulan" }).click();
    await expect(d.getByText("Principal ini tugas Anda sendiri. Tawarkan langsung saat kunjungan.")).toBeVisible(); await expect(d.getByLabel("Kenapa toko ini cocok")).toHaveValue("Pembeli sampo menanyakan vitamin rambut");
    expect(kirim[0]).toEqual({ aksi: "peluang_usul", no: "C-1-AL", principle: "GAMMA", alasan: "Pembeli sampo menanyakan vitamin rambut" });
});
test("tindak lanjut: angka per kondisi, kembali membeli, ganti divisi, dan tautan toko", async ({ page }) => {
    await buka(page, "/pelanggan?lihat=tindak"); const s = page.locator("#tindak"); await expect(s.getByText("5 toko membeli dalam 6 bulan terakhir")).toBeVisible(MUAT); await expect(s.getByRole("table").getByRole("link", { name: "TOKO MELATI" })).toHaveAttribute("href", "/pelanggan?no=C-1-AL");
    await s.getByRole("button", { name: "Kembali membeli (1)" }).click(); await expect(s.getByRole("table").getByText("TOKO KEMBALI")).toBeVisible(); await expect(s.getByRole("table").getByText("TOKO MELATI")).toHaveCount(0);
    await s.getByRole("button", { name: "Perlu perhatian (0)" }).click(); await expect(s.getByText("Tidak ada toko di kelompok ini").first()).toBeVisible();
    await s.getByLabel("Divisi").selectOption("BETA"); await expect(page).toHaveURL(/divisi=BETA/); await expect(s.getByText("5 toko membeli dalam 6 bulan terakhir")).toBeVisible();
    await page.screenshot({ path: "test-results/pelanggan-tindak.png" });
});
test("kelompok toko: sahkan semua mengirim angka yang dilihat; yang berbeda diputus dengan alasan", async ({ page }) => {
    const kirim = await buka(page, "/pelanggan?lihat=grup"); await page.getByRole("button", { name: "Setujui 5.322 toko…" }).click(); await page.getByRole("dialog").getByRole("button", { name: "Setujui", exact: true }).click();
    await expect(page.getByText("5.322 toko disetujui.")).toBeVisible(MUAT); expect(kirim[0]).toEqual({ aksi: "grup_cocok", jumlah: 5322 });
    const p = page.locator("#periksa"); await expect(p.getByText("2 toko", { exact: true })).toBeVisible(); await page.screenshot({ path: "test-results/pelanggan-kelompok.png" });
    await p.getByRole("checkbox", { name: "Pilih C-2" }).check(); await p.getByRole("button", { name: "Bukan toko yang sama (1)…" }).click();
    const d = page.getByRole("dialog"); await expect(d.getByText("TOKO MAWAR / TOKO KENANGA")).toBeVisible(); await expect(d.getByRole("button", { name: "Tandai" })).toBeDisabled(); await d.getByLabel("Dasar keputusan").fill("Alamatnya berbeda"); await d.getByRole("button", { name: "Tandai" }).click();
    await expect(page.getByText("1 toko diputus.")).toBeVisible(); expect(kirim[1]).toEqual({ aksi: "grup_putus", keputusan: "beda_toko", catatan: "Alamatnya berbeda", toko: [{ kode: "C-2", nama: ["TOKOKENANGA", "TOKOMAWAR"] }] });
    await p.getByRole("button", { name: "Diputus bukan toko yang sama (1)" }).click(); await expect(p.getByText("PETUGAS A: Alamatnya berbeda").filter({ visible: true })).toBeVisible();
});
test("hasil peluang: yang belum cukup umur tidak ditulis 0%, pembanding dan pengusul tampil", async ({ page }) => {
    await buka(page, "/pelanggan?lihat=hasil"); const t = page.locator("#hasil").getByRole("table"); await expect(t.getByText("3 dari 4 (75%)")).toBeVisible(MUAT); await expect(t.getByText("Pembanding: 9 dari 10 (90%)")).toBeVisible(); await expect(t.getByText(/^Belum cukup umur/).filter({ visible: true }).first()).toBeVisible();
    await expect(page.getByRole("list", { name: "Yang mengusulkan peluang" }).getByText("3 usulan, 1 sudah menjadi faktur")).toBeVisible(); await page.screenshot({ path: "test-results/pelanggan-hasil.png" });
});
test("izin: Sales hanya melihat bagiannya; akun tanpa divisi dan toko divisi lain mendapat penjelasan", async ({ page }) => {
    await buka(page, "/pelanggan?lihat=grup", { izin: ["pelanggan.lihat"], divisi: ["ALFA"] }); const nav = page.getByRole("navigation", { name: "Bagian Pelanggan 360" }); await expect(nav.getByRole("link")).toHaveText(["Cari toko", "Perlu ditindaklanjuti"], MUAT); await expect(page.locator("#cari")).toBeVisible();
    await buka(page, "/pelanggan", { izin: ["pelanggan.lihat"], divisi: [] }); await expect(page.getByText("Belum ada divisi yang bisa Anda lihat")).toBeVisible(MUAT);
    await buka(page, "/pelanggan?no=C-1-AL", { izin: ["pelanggan.lihat"], divisi: ["ALFA"], toko: { grup: null, sampai: null, anggota: TOKO.anggota.slice(0, 1), tertunda: [] } }); await expect(page.locator("#kondisi").getByText("Belum dihitung").first()).toBeVisible(MUAT);
    await expect(page.locator("#kondisi").getByText(/Kelompok toko|BETA/)).toHaveCount(0); await expect(page.locator("#kondisi").getByText("Rp 0")).toHaveCount(0);
    await buka(page, "/pelanggan?no=C-77", { toko: null }); await expect(page.getByText("Toko tidak ditemukan di divisi yang boleh Anda lihat.")).toBeVisible(MUAT);
});
test("ponsel 375: semua bagian muat tanpa geser samping", async ({ page }) => {
    for (const [i, a] of ["/pelanggan?lihat=tindak", "/pelanggan?lihat=grup", "/pelanggan?lihat=hasil", "/pelanggan?no=C-1-AL"].entries()) { await buka(page, a, { lebar: 375 }); await expect(page.locator(".fi-li").first()).toBeVisible(MUAT); expect(await muat(page), a).toBe(true); await page.screenshot({ path: `test-results/pelanggan-ponsel-${i}.png`, fullPage: i === 3 }); }
});
