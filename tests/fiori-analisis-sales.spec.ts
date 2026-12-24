/*
 * Tujuan: Analisis Tim, tindakan dari temuan, tinjauan, dan tugas di Beranda Sales (P1.4) di 390 px dan desktop.
 * Caller: Playwright lokal (LOCAL_AUTH_BYPASS=true). Dependensi: /api/form-kontrol/* di-mock; tidak menyentuh DB. Side Effects: tangkapan di test-results/analisis-sales.
 */
import { expect, test, type Page } from "@playwright/test";

const json = (body: unknown, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) });
const NAV = { timeout: 20_000 } as const;
const HARI_INI = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(new Date());
const proyeksi = { nilai: 144_000_000, rendah: 122_000_000, tinggi: 166_000_000, persenTarget: 96, perHari: 5_500_000, perluPerHari: 6_250_000, sisaHari: 8 };
const kunjungan = { terjadwal: 320, terlaksana: 240, luarJadwal: 4, cekOutlet: 2, menghasilkanOrder: 60, ditemukan: 55, difakturkan: 50, tanpaKunjungan: 1, digantikan: { terjadwal: 0, terlaksana: 0 }, perkiraan: true };
const kelompok = (jenis: string, kunci: string, x: Record<string, unknown> = {}) => ({ jenis, kunci, sales: 2, penjualan: { value: 100_000_000, target: 150_000_000, tanpaTarget: 0, laju: 96.3, status: "perhatian", proyeksi }, distribusi: { ao: 180, ec: 240, jks: 400, jksBelum: 120 },
    aktivitas: { salesCheckin: 2, kunjungan }, kualitas: { retur: 2_000_000, faktur: 111_000_000, sepuluh: 0.314, sisaNota: 40_000_000, lewatTempo: 10_000_000 }, ...x });
const OMZET = { kini: 100_000_000, lalu: 112_000_000, sampai: "2026-12-21", pembanding: "2026-11-21", hariKe: 18, sebab: [{ jenis: "toko_berhenti", nilai: -15_000_000 }, { jenis: "harga", nilai: 3_000_000 }],
    toko: [{ kode: "C-01", nama: "PELANGGAN SATU", kini: 0, lalu: 15_000_000 }, { kode: "C-02", nama: "PELANGGAN DUA", kini: 9_000_000, lalu: 6_000_000 }], barang: [{ kode: "X", nama: "SABUN CAIR", kini: 33_000_000, lalu: 45_000_000, harga: 3_000_000, persenHarga: 10 }] };
const promo = (surat: string, x: Record<string, unknown>) => ({ principal: "CABANG A", surat, label: `PROGRAM ${surat}`, channel: "GT", dari: "2026-12-01", sampai: "2026-12-31", barang: 4, hasil: "naik", sebab: "", persen: 50, persenLain: 20, efek: 25, promo: { kini: 9, lalu: 6, toko: 12, tokoLalu: 8 }, lain: { kini: 1, lalu: 1, toko: 1, tokoLalu: 1 }, ...x });
const frek = (id: string, tahap: string, x: Record<string, unknown> = {}) => ({ id, salesCode: "S-01", salesName: "SALES A", custCode: `C-${id}`, custName: `TOKO ${id}`, principle: "CABANG A", sekarang: 1, usulan: 2, frekuensiJks: 1, disetujui: "2026-11-10", diterapkan: null, tahap, selesaiPada: null, sebelum: null, sesudah: null, penilaian: null, putusanTinjau: null, catatanTinjau: null, ...x });
const UKUR = (nilai: number) => ({ periode: "2026-12", laju: { value: 72.2, ao: 115.6, ec: 72.2 }, ukuran: { nilai, satuan: "toko", baik: "turun", bulanan: false } });
const tindakan = (id: string, x: Record<string, unknown> = {}) => ({ id, salesCode: "S-01", salesName: "SALES A", principle: "CABANG A", jenis: "tugas", temuan: "kredit", judul: "Tertahan nota", bukti: "2 toko punya nota lewat jatuh tempo.", isi: "Selesaikan penagihan dulu.", picId: "u1", picNama: "SALES A", tenggat: HARI_INI, tinjauMulai: HARI_INI,
    status: "terbuka", putaran: 1, dibuatNama: "SPV A", hasil: null, hasilNama: null, angkaAwal: UKUR(2), angkaAkhir: null, banding: null, putusan: null, catatanTinjau: null, ditinjauNama: null, riwayat: [], lewat: false, bolehLapor: false, bolehTinjau: true, ...x });
const BARIS = { salesCode: "S-01", salesName: "SALES A", spvName: "SPV A", principle: "CABANG A", nyata: { value: 50_000_000, ao: 80, ec: 100 }, nyataTuntas: { value: 50_000_000, ao: 80, ec: 100 }, target: { value: 100_000_000, ao: 100, ec: 200 }, targetJks: true, hari: { lewat: 18, total: 26 }, laju: { value: 72.2, ao: 115.6, ec: 72.2 }, status: { value: "tertinggal", ao: "sesuai", ec: "tertinggal" }, diagnosis: null, kunjungan: null, perubahan: null };

type Kirim = { jalur: string; body: Record<string, unknown> };
async function mock(page: Page, scope: Record<string, unknown>, isi: { tugas?: unknown[]; tulis?: Kirim[]; tolak?: string } = {}) {
    await page.route("**/api/form-kontrol/**", (route) => {
        const req = route.request(), u = new URL(req.url()), p = u.pathname.replace("/api/form-kontrol/", ""), q = u.searchParams;
        if (req.method() !== "GET") { isi.tulis?.push({ jalur: p, body: req.postDataJSON() }); return route.fulfill(isi.tolak ? json({ kode: "SUDAH_ADA", error: isi.tolak }, 409) : json({ success: true, id: "x" })); }
        if (p === "my-scope") return route.fulfill(json(scope));
        if (p === "analisis" && q.get("lihat") === "tim") return route.fulfill(json({ ok: true, sampai: "2026-12-21", kelompok: [kelompok("semua", ""), kelompok("spv", "SPV A", { aktivitas: null }), kelompok("spv", "", { sales: 1, penjualan: { value: 5_000_000, target: null, tanpaTarget: 1, laju: null, status: "belum", proyeksi: { ...proyeksi, persenTarget: null, perluPerHari: null } } }), kelompok("principal", "CABANG A")] }));
        if (p === "analisis" && q.get("lihat") === "omzet") return route.fulfill(json({ ok: true, omzet: OMZET }));
        if (p === "analisis" && q.get("lihat") === "promo") return route.fulfill(json({ ok: true, sampai: "2026-12-21", baris: q.get("periode") === HARI_INI.slice(0, 7) ? [promo("SP-1", {}), promo("SP-2", { hasil: "belum", sebab: "Potongan dari nilai nota, tidak menyebut barangnya.", promo: null, lain: null })] : [] }));
        if (p === "analisis") return route.fulfill(json({ ok: true, rows: [frek("1", "berjalan", { diterapkan: "2026-12-01", selesaiPada: "2026-12-29", frekuensiJks: 2 }), frek("2", "siap", { frekuensiJks: 2, sebelum: { kunjungan: 4, beli: 1, nilai: 500_000 }, sesudah: { kunjungan: 8, beli: 3, nilai: 1_500_000 }, penilaian: { saran: "pertahankan", kalimat: "Pembelian naik sesudah kunjungan ditambah." } }), frek("3", "menunggu_jks")] }));
        if (p === "tindakan") return route.fulfill(json(q.get("id") ? { ok: true, angka: UKUR(0), banding: "membaik" } : { ok: true, rows: isi.tugas ?? [], atasan: scope.role !== "salesman", hariIni: HARI_INI }));
        if (p === "kinerja") return route.fulfill(json(q.get("salesCode") ? { temuan: [{ kode: "kredit", judul: "Tertahan nota", isi: "2 toko punya nota lewat jatuh tempo.", tindakan: "Selesaikan penagihan dulu." }], frekuensi: [], tokoPerhatian: [], bukti: {} } : { baris: [BARIS], sampai: "2026-12-21", hari: { lewat: 18, total: 26 }, fakturTanpaRincian: 0, ubahan: [] }));
        if (p === "kalender") return route.fulfill(json({ rows: [], bolehUbah: false }));
        if (p === "tindak-lanjut") return route.fulfill(json({ retur: [], bolehPutus: false, toko: [], outlet: [], alasan: [] }));
        if (p === "beranda") return route.fulfill(json({ sales: true, tanggal: HARI_INI, salesCode: "S-01", salesName: "SALES A", menggantikan: [], hariIni: { total: 0, dikunjungi: 0, order: 0, tidakOrder: 0, cekOutlet: 0, nota: 0, sisa: 0, lewatTempo: 0, notaTerbaca: true }, berikutnya: [], besok: { tanggal: "2026-12-26", toko: [] }, target: null }));
        return route.fulfill(json({ rows: [] }));
    });
}
async function rapi(page: Page, nama: string) {
    expect(await page.evaluate(() => { const m = document.querySelector("main"); return document.documentElement.scrollWidth <= innerWidth && (!m || m.scrollWidth <= m.clientWidth + 1); })).toBe(true);
    await page.screenshot({ path: `test-results/analisis-sales/${nama}.png`, fullPage: true });
}
const SPV = { role: "spv", spvName: "SPV A", allowedSalesCodes: ["S-01"], principles: ["CABANG A"] };
const SALES = { role: "salesman", salesCode: "S-01", salesName: "SALES A", allowedSalesCodes: ["S-01"], principles: ["CABANG A"], menggantikan: [] };
test.beforeEach(async ({ page }) => { await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" }); });

for (const [w, nama] of [[390, "390"], [1366, "1366"]] as const) test(`Analisis Tim ${nama}: empat kelompok ukuran, penyebab, simulasi, frekuensi, promo`, async ({ page }) => {
    const tulis: Kirim[] = [];
    await mock(page, SPV, { tulis });
    await page.setViewportSize({ width: w, height: 900 });
    await page.goto("/form-kontrol?tab=analisis", NAV);
    const main = page.locator("main"), tim = main.locator("#ringkasan-tim");
    await expect(tim.getByRole("heading", { name: "Kualitas bisnis" }).first()).toBeVisible(NAV);
    for (const t of ["Penjualan", "Distribusi", "Aktivitas"]) await expect(tim.getByRole("heading", { name: t, exact: true }).first()).toBeVisible();
    await expect(tim.getByText("120 dari 400 (30%)").first()).toBeVisible();
    await expect(tim.getByText(/122\.000\.000 sampai/).first()).toBeVisible(); // perkiraan selalu bersama kisarannya
    await expect(tim.getByText("Toko belum beli lagi").first()).toBeVisible();
    await expect(tim.getByText("Belum ada SPV").filter({ visible: true })).toBeVisible();
    await tim.getByText("Simulasi strategi").first().click();
    const toko = tim.getByLabel("Toko aktif (%)").first();
    await toko.fill("500");
    await expect(tim.getByText("Isi angka -50 sampai 100").first()).toBeVisible();
    await toko.fill("20");
    await expect(tim.getByText("36 toko, dari 120 toko JKS yang belum membeli").first()).toBeVisible();
    const f = main.locator("#tinjauan-frekuensi");
    await expect(f.getByRole("listitem").first()).toContainText("Siap ditinjau"); // yang perlu diputus paling atas
    await expect(f.getByText("JKS masih 1x.")).toBeVisible();
    await f.getByRole("button", { name: "Kembalikan frekuensi TOKO 2" }).click();
    const d = page.getByRole("dialog");
    await expect(d.getByRole("button", { name: "Kembalikan", exact: true })).toBeDisabled();
    await d.getByLabel(/Catatan/).fill("Toko libur sebulan");
    await d.getByRole("button", { name: "Kembalikan", exact: true }).click();
    await expect.poll(() => tulis).toEqual([{ jalur: "analisis", body: { id: "2", putusan: "kembalikan", catatan: "Toko libur sebulan" } }]);
    const pr = main.locator("#hasil-promo");
    for (const [k, v] of [["Barang promo", "+50%"], ["Barang lain", "+20%"], ["Selisih", "+25%"]])
        await expect(pr.locator("dt", { hasText: new RegExp(`^${k}$`) }).locator("xpath=following-sibling::dd[1]")).toHaveText(v);
    await expect(pr.getByText("Potongan dari nilai nota, tidak menyebut barangnya.")).toBeVisible();
    await page.setViewportSize({ width: w, height: w === 390 ? 3600 : 2000 }); // seluruh tab dalam satu tangkapan
    await rapi(page, `analisis-${nama}`);
    await pr.getByLabel("Bulan").selectOption({ index: 1 });
    await expect(pr.getByText("Tidak ada program di bulan ini")).toBeVisible();
});

for (const [w, nama] of [[390, "390"], [1366, "1366"]] as const) test(`Tindakan dari temuan ${nama}: dibuat, ditolak dengan sebab, isian tidak hilang`, async ({ page }) => {
    const tulis: Kirim[] = [], isi = { tulis, tolak: "Temuan ini sudah punya tindakan yang berjalan." as string | undefined };
    await mock(page, SPV, isi);
    await page.setViewportSize({ width: w, height: 900 });
    await page.goto("/form-kontrol?tab=kinerja", NAV);
    const main = page.locator("main");
    await main.getByRole("button", { name: "Rincian SALES A" }).filter({ visible: true }).click(NAV);
    await main.getByRole("button", { name: "Buat tindakan dari Tertahan nota" }).filter({ visible: true }).click();
    const d = page.getByRole("dialog");
    await expect(d.getByText("Tertahan nota. 2 toko punya nota lewat jatuh tempo.")).toBeVisible();
    await d.getByLabel(/Bentuk/).selectOption("pendampingan");
    await expect(d.getByLabel(/Penanggung jawab/)).toHaveValue("saya");
    await d.getByLabel(/Yang harus dikerjakan/).fill("Dampingi penagihan toko pertama");
    await rapi(page, `buat-${nama}`);
    await d.getByRole("button", { name: "Simpan tindakan" }).click();
    await expect(page.getByText("Temuan ini sudah punya tindakan yang berjalan.")).toBeVisible();
    await expect(d.getByLabel(/Yang harus dikerjakan/)).toHaveValue("Dampingi penagihan toko pertama");
    isi.tolak = undefined;
    await d.getByRole("button", { name: "Simpan tindakan" }).click();
    await expect(d).toBeHidden();
    expect(tulis.at(-1)!.body).toMatchObject({ salesCode: "S-01", jenis: "pendampingan", temuan: "kredit", pic: "saya", isi: "Dampingi penagihan toko pertama" });
});

test("Tinjauan tindakan: angka sebelum dan sekarang terlihat, melanjutkan wajib beralasan dan bertanggal", async ({ page }) => {
    const tulis: Kirim[] = [];
    await mock(page, SPV, { tulis, tugas: [tindakan("t1", { status: "dikerjakan", hasil: "Satu toko sudah membayar", hasilNama: "SALES A" }), tindakan("t2", { judul: "Dampingi rute", temuan: "", jenis: "pendampingan", lewat: true, angkaAwal: null })] });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/form-kontrol?tab=tindak-lanjut", NAV);
    const main = page.locator("main");
    await expect(main.getByText("Lewat tenggat")).toBeVisible(NAV);
    await main.getByRole("button", { name: "Tinjau Tertahan nota, SALES A" }).click();
    const d = page.getByRole("dialog");
    await expect(d.getByText("0 toko, membaik")).toBeVisible();
    await expect(d.getByText("2 toko", { exact: true })).toBeVisible();
    await d.getByLabel(/Putusan/).selectOption("lanjutkan");
    await expect(d.getByRole("button", { name: "Lanjutkan satu putaran" })).toBeDisabled();
    await d.getByLabel(/Catatan/).fill("Toko kedua belum membayar");
    await rapi(page, "tinjau-390");
    await d.getByRole("button", { name: "Lanjutkan satu putaran" }).click();
    await expect(d).toBeHidden();
    expect(tulis[0].body).toMatchObject({ id: "t1", aksi: "lanjutkan", catatan: "Toko kedua belum membayar" });
    expect(String(tulis[0].body.tenggat) > HARI_INI).toBe(true);
});

test("Sales: tugasnya tampil di Beranda dan bisa dilaporkan; tanpa tugas bloknya tidak ada", async ({ page }) => {
    const tulis: Kirim[] = [], isi = { tulis, tugas: [] as unknown[] };
    await mock(page, SALES, isi);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/?peran=salesman", NAV);
    const main = page.locator("main");
    await expect(main.getByRole("heading", { name: "Target bulan ini" })).toBeVisible(NAV);
    await expect(main.getByRole("heading", { name: "Tugas dan pendampingan" })).toHaveCount(0);
    isi.tugas = [tindakan("t1", { bukti: "", angkaAwal: null, bolehLapor: true, bolehTinjau: false })];
    await page.reload(NAV);
    await main.getByRole("button", { name: "Laporkan hasil Tertahan nota, SALES A" }).click(NAV);
    const d = page.getByRole("dialog");
    await expect(d.getByRole("button", { name: "Kirim hasil" })).toBeDisabled();
    await d.getByLabel(/Hasil di lapangan/).fill("Toko membayar satu nota");
    await rapi(page, "lapor-390");
    await d.getByRole("button", { name: "Kirim hasil" }).click();
    await expect(d).toBeHidden();
    expect(tulis).toEqual([{ jalur: "tindakan", body: { id: "t1", aksi: "lapor", catatan: "Toko membayar satu nota" } }]);
});

test("Briefing SPV memuat Sales yang tertinggal dan tugas yang jatuh tempo", async ({ page }) => {
    await mock(page, SPV, { tugas: [tindakan("t1"), tindakan("t2", { judul: "Belum waktunya", tenggat: "2099-01-01", tinjauMulai: "2099-01-02" })] });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/form-kontrol?tab=briefing", NAV);
    const b = page.locator("#bahan-briefing");
    const baris = b.getByRole("listitem").filter({ hasText: "SALES A" });
    await expect(baris.filter({ hasText: "Laju 72,2%" })).toBeVisible(NAV);
    await expect(baris.filter({ hasText: "Tertahan nota" })).toBeVisible();
    await expect(b.getByText("Belum waktunya")).toHaveCount(0);
    await rapi(page, "briefing-390");
});
