/*
 * Tujuan: Beranda Sales, tab Kinerja Sales, pengganti sementara (owner 22 Des 2026) di 390 px dan desktop.
 * Caller: Playwright lokal (LOCAL_AUTH_BYPASS=true). Dependensi: /api/form-kontrol/* di-mock; tidak menyentuh DB. Side Effects: tangkapan di test-results/sales-lapangan.
 */
import { expect, test, type Page } from "@playwright/test";

const json = (body: unknown, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) });
const NAV = { timeout: 60_000 } as const;
const HARI_INI = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(new Date());
const toko = (kode: string, x: Record<string, unknown> = {}) => ({ salesCode: "S-01", custCode: kode, custName: `PELANGGAN ${kode}`, principle: "CABANG A", alamat: "JL. CONTOH 1", lat: null, lng: null, nota: 0, sisa: 0, lewatTempo: 0,
    terakhirBeli: "2026-12-01", rataBeli: 250000, repeat: false, turun: null, program: 0, ...x });
const BERANDA = { sales: true, tanggal: HARI_INI, salesCode: "S-01", salesName: "SALES A", menggantikan: [{ salesName: "SALES B", sampai: HARI_INI }],
    hariIni: { total: 15, dikunjungi: 4, order: 3, tidakOrder: 1, cekOutlet: 0, nota: 6, sisa: 8450000, lewatTempo: 2, notaTerbaca: true },
    berikutnya: [{ ...toko("C-01", { nota: 2, sisa: 3000000, repeat: true, program: 2, lat: -5.1477, lng: 119.4327 }), selesai: false, itemSuper: 3 }],
    besok: { tanggal: "2026-12-26", toko: Array.from({ length: 9 }, (_, i) => toko(`C-1${i}`, i === 7 ? { nota: 1, sisa: 100000, lewatTempo: 1 } : i === 3 ? { turun: 45 } : {})) },
    target: { nyata: { value: 60000000, ao: 90, ec: 120 }, target: { value: 100000000, ao: 120, ec: null }, laju: { value: 86.7, ao: 108.3, ec: null }, status: { value: "perhatian", ao: "sesuai", ec: "belum" }, targetJks: true, sampai: "2026-12-22", jam: "14.10", tuntas: "2026-12-21", hari: { lewat: 18, total: 26 } } };
const kinerja = (kode: string, x: Record<string, unknown> = {}) => ({ salesCode: kode, salesName: `SALES ${kode}`, spvName: "SPV A", principle: "CABANG A", nyata: { value: 50000000, ao: 80, ec: 100 }, nyataTuntas: { value: 45000000, ao: 76, ec: 95 }, target: { value: 100000000, ao: 100, ec: 200 }, hari: { lewat: 18, total: 26 },
    laju: { value: 72.2, ao: 115.6, ec: 72.2 }, status: { value: "tertinggal", ao: "sesuai", ec: "tertinggal" }, diagnosis: { pola: "RTR", hipotesis: "Banyak outlet aktif dengan pembelian kecil atau jarang." },
    kunjungan: { terjadwal: 32, terlaksana: 30, luarJadwal: 2, cekOutlet: 2, menghasilkanOrder: 6, ditemukan: 5, difakturkan: 4, tanpaKunjungan: 1, digantikan: { terjadwal: 0, terlaksana: 0 }, perkiraan: true },
    perubahan: { sejak: "2026-12-15", toko: [10, 12], target: [90000000, 100000000] }, ...x });
const frek = (kode: string, x: Record<string, unknown> = {}) => ({ sekarang: 4, usulan: 2, jenis: "kurangi", kalimat: "Toko membeli tiap ±14 hari, dikunjungi tiap 7 hari.", custCode: kode, custName: `PELANGGAN ${kode}`, principle: "CABANG A", kali: 8, terakhir: "2026-12-01", putusan: null, ...x });

const peluang = (id: string, status: string) => ({ id, kodeToko: `C-${id}`, custName: `PELANGGAN ${id}`, principle: "CABANG A", salesCode: status === "menunggu_bd" ? null : "S-01", salesName: status === "menunggu_bd" ? null : "SALES A", skor: 81,
    kalimat: "Belum membeli dalam 6 bulan terakhir. Toko ini rutin berbelanja di Surya Perkasa, dan 62% toko sejenis membeli principal ini.", barang: [{ kode: "X", nama: "SABUN CAIR" }], status, catatan: null });
async function mock(page: Page, scope: Record<string, unknown>, tulis: { jalur: string; body: Record<string, unknown> }[] = []) {
    await page.route("**/api/form-kontrol/**", (route) => {
        const req = route.request(), u = new URL(req.url()), p = u.pathname.replace("/api/form-kontrol/", "");
        if (p === "super-ai") { tulis.push({ jalur: p, body: req.postDataJSON() }); return route.fulfill(json({ sumber: "ai", poin: ["Selesaikan penagihan dulu."] })); }
        if (req.method() !== "GET") { tulis.push({ jalur: p, body: req.postDataJSON() }); return route.fulfill(json({ success: true, id: "x" })); }
        if (p === "my-scope") return route.fulfill(json(scope));
        if (p === "beranda") return route.fulfill(json(BERANDA));
        if (p === "kalender") return route.fulfill(json({ rows: [{ id: 1, tanggal: "2026-12-26", principle: "", kerja: false, keterangan: "Cuti bersama" }], bolehUbah: true }));
        if (p === "kinerja") return route.fulfill(json(u.searchParams.get("salesCode") ? { temuan: [{ kode: "kredit", judul: "Tertahan nota", isi: "2 toko punya nota lewat jatuh tempo.", tindakan: "Selesaikan penagihan dulu." }], frekuensi: [frek("C-01"), frek("C-02", { jenis: "evaluasi", usulan: 4 })],
            tokoPerhatian: [{ custCode: "C-01", custName: "PELANGGAN C-01", sebab: "Pembelian turun 45%" }], bukti: {} }
            : { baris: [kinerja("S-01"), kinerja("S-02", { target: { value: null, ao: null, ec: null }, laju: { value: null, ao: null, ec: null }, status: { value: "belum", ao: "belum", ec: "belum" }, diagnosis: null, kunjungan: null })],
                sampai: "2026-12-22", jam: "14.10", tuntas: "2026-12-21", hari: { lewat: 18, total: 26 }, fakturTanpaRincian: 3, ubahan: [] }));
        if (p === "analisis") return route.fulfill(json({ ok: true, omzet: null }));
        if (p === "tindak-lanjut") return route.fulfill(json({ retur: [], bolehPutus: false, toko: [], outlet: [], alasan: [{ salesCode: "S-02", salesName: "SALES B", jenis: "Banyak toko tutup di satu hari", kalimat: "4 toko pada 20/12/2026." }] }));
        if (p === "peluang") return route.fulfill(json({ bd: scope.role === "admin", sales: [{ kode: "S-02", nama: "SALES B" }], rows: [peluang("p1", "menunggu_bd"), peluang("p2", "diteruskan"), peluang("p3", "berhasil")].filter((r) => scope.role === "admin" || r.status !== "menunggu_bd") }));
        if (p === "pengganti") return route.fulfill(json({ rows: [{ id: "g1", salesCode: "S-02", salesName: "SALES B", petugasKode: "S-03", petugasNama: "SALES C", dari: HARI_INI, sampai: HARI_INI, alasan: "cuti", kunjungan: 2 }],
            sales: [{ kode: "S-01", nama: "SALES A", akun: true }, { kode: "S-02", nama: "SALES B", akun: true }, { kode: "S-04", nama: "SALES D", akun: false }], hariIni: HARI_INI }));
        return route.fulfill(json({ rows: [] }));
    });
}
async function rapi(page: Page, nama: string) {
    expect(await page.evaluate(() => { const m = document.querySelector("main"); return document.documentElement.scrollWidth <= innerWidth && (!m || m.scrollWidth <= m.clientWidth + 1); })).toBe(true);
    await page.screenshot({ path: `test-results/sales-lapangan/${nama}.png`, fullPage: true });
}
const SPV = { role: "spv", spvName: "SPV A", allowedSalesCodes: ["S-01", "S-02"], principles: ["CABANG A"] };
const SALES = { role: "salesman", salesCode: "S-01", salesName: "SALES A", allowedSalesCodes: ["S-01"], principles: ["CABANG A"], menggantikan: [{ salesCode: "S-02", salesName: "SALES B", sampai: HARI_INI, principles: ["CABANG B"] }] };
test.beforeEach(async ({ page }) => { await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" }); });

test("Beranda Sales: rute, tagihan, toko berikutnya, target kosong bukan nol, rute berikutnya", async ({ page }) => {
    await mock(page, SALES);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/?peran=salesman", NAV);
    const main = page.locator("main");
    await expect(main.getByText("4 / 15")).toBeVisible(NAV);
    await expect(main.getByText("Anda menggantikan SALES B")).toBeVisible();
    const b = main.getByRole("article", { name: "Toko berikutnya" }); await expect(b).toContainText("2 program");
    await expect(b.getByRole("link", { name: "Check-in" })).toHaveAttribute("href", `/form-kontrol/visit/C-01?salesCode=S-01&principle=CABANG+A&date=${HARI_INI}`);
    await expect(b.getByRole("link", { name: "Navigasi" })).toHaveAttribute("href", /destination=-5\.147700,119\.432700/);
    await expect(b.getByText(/3 item super/)).toBeVisible();
    await expect(main.getByText(/120 kunjungan, target belum diisi/)).toBeVisible();
    const besok = main.getByRole("list", { name: "Toko rute berikutnya" }).getByRole("listitem");
    await expect(besok).toHaveCount(6);
    await expect(besok.first()).toContainText("PELANGGAN C-17"); // nota lewat tempo didahulukan
    await main.getByRole("button", { name: "Lihat 3 toko lain" }).click();
    await expect(besok).toHaveCount(9);
    await rapi(page, "beranda-390");
});
for (const [w, nama] of [[390, "390"], [1366, "1366"]] as const) test(`Kinerja Sales ${nama}: laju, bukti, putusan frekuensi, kalender`, async ({ page }) => {
    const tulis: { jalur: string; body: Record<string, unknown> }[] = [];
    await mock(page, SPV, tulis);
    await page.setViewportSize({ width: w, height: 900 });
    await page.goto("/form-kontrol?tab=kinerja", NAV);
    const main = page.locator("main");
    await expect(main.getByText("1 dari 2 Sales belum punya target bulan ini.")).toBeVisible(NAV);
    await expect(main.getByText(/^Faktur sampai .* pukul 14\.10\. Pencapaian dibanding target sampai .*, hari kerja 18 dari 26$/)).toBeVisible(); await expect(main.getByText("3 faktur bulan ini belum dihitung.")).toBeVisible();
    if (w === 390) { // garis pemisah di bawah tombol Rincian, bukan di atasnya: tombolnya milik Sales yang namanya di atas
        const li = main.getByRole("listitem").filter({ has: page.getByRole("button", { name: "Rincian SALES S-01" }) });
        const garis = (el: Element) => parseFloat(getComputedStyle(el).borderBottomWidth);
        expect(await li.evaluate(garis)).toBeGreaterThan(0);
        expect(await li.locator(".fi-li").evaluate(garis)).toBe(0);
    }
    await main.getByRole("button", { name: "Rincian SALES S-01" }).filter({ visible: true }).click();
    await expect(main.getByText("30 dari 32 (93,8%)").filter({ visible: true })).toBeVisible();
    await expect(main.getByText("Tinjau sesudah nota lunas").filter({ visible: true })).toBeVisible();
    await main.getByRole("button", { name: "Bantu urutkan dengan SuPer AI" }).filter({ visible: true }).click();
    await expect(main.getByRole("region", { name: "Penjelasan SuPer AI" }).filter({ visible: true })).toContainText("Selesaikan penagihan dulu.");
    expect(tulis.at(-1)).toEqual({ jalur: "super-ai", body: { jenis: "diagnosis", salesCode: "S-01" } });
    await rapi(page, `kinerja-${nama}`);
    await main.getByRole("button", { name: "Setujui frekuensi PELANGGAN C-01" }).filter({ visible: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Setujui" }).click();
    await expect.poll(() => tulis.at(-1)?.body).toMatchObject({ salesCode: "S-01", custCode: "C-01", putusan: "disetujui" });
    await expect(main.getByRole("list", { name: "Tanggal yang diubah" })).toContainText("Cuti bersama");
});
test("Pengganti sementara: SPV menugaskan dan mengakhiri; Sales memilih rute yang digantikan", async ({ page }) => {
    const tulis: { jalur: string; body: Record<string, unknown> }[] = [];
    await mock(page, SPV, tulis);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/form-kontrol?tab=tindak-lanjut", NAV);
    const main = page.locator("main");
    await main.getByRole("button", { name: "Tugaskan pengganti" }).click(NAV);
    await expect(main.getByRole("list", { name: "Alasan perlu dicek" })).toContainText("4 toko pada 20/12/2026.");
    const d = page.getByRole("dialog");
    await d.getByRole("combobox", { name: /^Sales berhalangan/ }).selectOption("S-02");
    await expect(d.getByRole("combobox", { name: /^Sales pengganti/ }).getByRole("option")).toHaveCount(2); // tanpa akun dan diri sendiri tidak ditawarkan
    await d.getByRole("combobox", { name: /^Sales pengganti/ }).selectOption("S-01");
    await d.getByRole("combobox", { name: /^Alasan/ }).selectOption("sakit");
    await rapi(page, "pengganti-390");
    await d.getByRole("button", { name: "Tugaskan" }).click();
    await expect.poll(() => tulis.at(-1)?.body).toMatchObject({ salesCode: "S-02", petugasKode: "S-01", alasan: "sakit", dari: HARI_INI, sampai: HARI_INI });
    await main.getByRole("button", { name: "Akhiri penggantian SALES B" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Akhiri" }).click();
    await expect.poll(() => tulis.at(-1)?.body).toEqual({ id: "g1", akhiri: true });
});
test("Peluang: Sales mencatat hasil; Admin meneruskan yang tanpa pemilik", async ({ page }) => {
    const tulis: { jalur: string; body: Record<string, unknown> }[] = [];
    await mock(page, SALES, tulis);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/form-kontrol?tab=peluang", NAV);
    const main = page.locator("main"), item = main.getByRole("list", { name: "Daftar peluang" }).getByRole("listitem");
    await expect(item).toHaveCount(2, NAV);
    await expect(main.getByRole("button", { name: /^Teruskan/ })).toHaveCount(0);
    await rapi(page, "peluang-390");
    await main.getByRole("button", { name: "Toko menolak PELANGGAN p2 CABANG A" }).click();
    const d = page.getByRole("dialog");
    await d.getByRole("textbox", { name: /^Catatan/ }).fill("stok masih banyak");
    await d.getByRole("button", { name: "Simpan" }).click();
    await expect.poll(() => tulis.at(-1)?.body).toMatchObject({ id: "p2", status: "ditolak", catatan: "stok masih banyak" });
    await mock(page, { role: "admin", allowedSalesCodes: null, principles: ["CABANG A"] }, tulis);
    await page.reload(NAV);
    await main.getByRole("button", { name: "Teruskan PELANGGAN p1 CABANG A" }).click(NAV);
    await d.getByRole("combobox", { name: /^Sales/ }).selectOption("S-02");
    await d.getByRole("button", { name: "Simpan" }).click();
    await expect.poll(() => tulis.at(-1)?.body).toMatchObject({ id: "p1", status: "diteruskan", salesCode: "S-02" });
});
test("Rute hari ini: Sales pengganti berpindah ke rute yang digantikan", async ({ page }) => {
    await mock(page, SALES);
    const minta: string[] = [];
    page.on("request", (r) => { if (r.url().includes("/ao-control?")) minta.push(new URL(r.url()).search); });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/form-kontrol?tab=ao", NAV);
    const main = page.locator("main");
    await main.getByRole("combobox", { name: "Rute" }).selectOption("S-02", NAV);
    await expect(main.getByText("Menggantikan SALES B")).toBeVisible();
    await expect.poll(() => minta.at(-1)).toMatch(/principle=CABANG\+B&salesCode=S-02/);
    await rapi(page, "rute-pengganti-390");
});
