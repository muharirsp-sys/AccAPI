/*
 * Tujuan: layar Kamus KPI (/kamus-kpi, P0.6 owner Q285-Q294): arti dan pengesahan per penanggung jawab, rekonsiliasi dengan "Belum dapat dinilai", telusur sampai
 *   faktur, laporan terbit dan perubahannya; tanpa izin, kosong, galat; ponsel tanpa gulir menyamping.
 * Caller: Playwright lokal (LOCAL_AUTH_BYPASS=true). Dependensi: /api/kpi* di-mock (tanpa DB, tanpa Accurate). Data contoh generik. Side Effects: tangkapan di test-results/.
 */
import { expect, test, type Page } from "@playwright/test";
import { KAMUS } from "../lib/kpi/kamus";
import { jumlahkan, type NilaiPrincipal, type Rekonsiliasi } from "../lib/kpi/nilai";

const json = (body: unknown, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) });
const NAV = { timeout: 60_000 } as const, PADA = "2026-12-23T01:00:00.000Z";
const SEMUA = ["kpi.lihat", "kpi.sahkan_finance", "kpi.sahkan_sales"];
const kamus = (sah: string[] = []) => KAMUS.map((d) => ({ ...d, status: sah.includes(d.kode) ? "disahkan" : "menunggu", putusan: sah.includes(d.kode) ? { nama: "PETUGAS A", pada: PADA, catatan: "" } : null }));
const p = (principal: string, x: Partial<NilaiPrincipal> = {}): NilaiPrincipal => ({ principal, faktur: 10, tanpaRincian: 0, nilaiTanpaRincian: 0, dpp: 1_000_000, total: 1_110_000, bruto: 1_250_000, dppBarang: 1_000_000, retur: 55_500, dokumenRetur: 2,
    realisasi: null, closing: null, penerimaan: 400_000, bertarget: 700_000, tanpaTarget: 100_000, kantor: 200_000, ao: 8, aoSales: 9, ec: 10, outlet: 7, outletPeriksa: 1, setara: { hariKe: 19, sampai: "2026-11-23", nilai: 800_000, penuh: false }, ...x });
function rekon(x: Partial<Rekonsiliasi> = {}): Rekonsiliasi {
    const baris = [p("PRINCIPLE A", { realisasi: 950_000, closing: { sampai: "2026-12-22", dpp: 1_000_000, bruto: 1_200_000, lengkap: true, salesBelum: 0 } }), p("PRINCIPLE B", { bruto: null, setara: null }), p("", { faktur: 3, tanpaRincian: 3, nilaiTanpaRincian: 90_000, dpp: 0, total: 90_000, bruto: 0, dppBarang: 0, retur: 0, dokumenRetur: 0, penerimaan: 0, bertarget: 0, tanpaTarget: 0, kantor: 0, ao: 0, aoSales: 0, ec: 0, outlet: 0, outletPeriksa: 0, setara: null })];
    return { periode: "2026-12", sampai: "2026-12-22", berjalan: true, targetDari: "jks", baris, total: jumlahkan(baris, { outlet: 12, outletPeriksa: 1 }), nilaiJual: [], kelengkapan: { faktur: 23, nomorGanda: 0, tanpaRincian: 3, nilaiTanpaRincian: 90_000, hariBelum: 0, hariKas: { terbaca: 22, perlu: 22 }, metodeAsing: 0, closingAsing: 0 }, ...x };
}
const TERBIT = { id: 5, periode: "2026-12", ke: 1, sampai: "2026-12-20", catatan: "", nama: "PETUGAS A", pada: PADA };
const TELUSUR: Record<string, object> = {
    sales: { jenis: "sales", jumlah: 2, nilai: 1_000_000, baris: [{ kode: "S-01", nama: "SALES A", rincian: "8 toko, 9 transaksi", nilai: 800_000, golongan: "bertarget" }, { kode: "", nama: "Faktur tanpa Sales", rincian: "1 toko, 1 transaksi", nilai: 200_000, golongan: "kantor" }] },
    toko: { jenis: "toko", jumlah: 1, nilai: 800_000, baris: [{ kode: "C-01-PA", nama: "TOKO CONTOH", rincian: "2 hari transaksi", nilai: 800_000 }] },
    faktur: { jenis: "faktur", jumlah: 400, nilai: 800_000, baris: [{ kode: "INV/1", nama: "TOKO CONTOH", rincian: "03/12/2026", nilai: 800_000 }] },
};
async function pasang(page: Page, o: { izin?: string[]; sah?: string[]; data?: Rekonsiliasi | null; terbitan?: object[]; post?: (b: Record<string, unknown>) => { status: number; body: object }; angka?: number } = {}) {
    const kirim: Record<string, unknown>[] = [], minta: string[] = [];
    await page.route((u) => u.pathname.startsWith("/api/kpi"), (r) => {
        const u = new URL(r.request().url()), q = u.searchParams;
        if (r.request().method() === "POST") { const b = r.request().postDataJSON(); kirim.push(b); const h = o.post?.(b) ?? { status: 200, body: { ok: true } }; return r.fulfill(json(h.body, h.status)); }
        if (u.pathname === "/api/kpi") return r.fulfill(json({ ok: true, rows: kamus(o.sah), izin: o.izin ?? SEMUA }));
        minta.push(u.search);
        if (o.angka) return r.fulfill(json({ error: "Rekonsiliasi gagal dibaca." }, o.angka));
        if (q.get("telusur")) return r.fulfill(json({ ok: true, ...TELUSUR[q.get("telusur")!] }));
        if (q.get("terbitan")) { const lama = rekon(); lama.baris[0].retur = 40_000; return r.fulfill(json({ ok: true, terbitan: { ...TERBIT, isi: lama, definisi: KAMUS.map((d) => ({ kode: d.kode, versi: d.versi, status: "menunggu" })) } })); }
        return r.fulfill(json({ ok: true, data: o.data === undefined ? rekon() : o.data, terbitan: o.terbitan ?? [], bolehTerbit: (o.izin ?? SEMUA).includes("kpi.sahkan_finance") }));
    });
    return { kirim, minta };
}
const menyamping = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test("kamus: semua akun membaca arti; hanya penanggung jawab yang bisa mengesahkan; perbaikan wajib beralasan; penolakan tetap di dialog", async ({ page }) => {
    let tolak = true;
    const { kirim } = await pasang(page, { izin: ["kpi.sahkan_finance"], sah: ["ao"], post: () => (tolak ? { status: 409, body: { error: "Definisinya sudah berganti versi. Muat ulang halaman." } } : { status: 200, body: { ok: true } }) });
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto("/kamus-kpi", NAV);
    const main = page.locator("main");
    await expect(main.getByRole("heading", { level: 1, name: "Kamus KPI" })).toBeVisible(NAV);
    await expect(main.getByText(`1 dari ${KAMUS.length} indikator sudah disetujui.`)).toBeVisible();
    await expect(main.getByRole("button", { name: "Lihat angka" })).toHaveCount(0);
    await main.getByLabel("Cari indikator").fill("outlet fisik");
    await main.getByRole("button", { name: "Rincian Outlet fisik unik" }).first().click();
    await expect(main.getByText("Kode yang namanya berbeda antar divisi").first()).toBeVisible();
    await expect(main.getByRole("button", { name: /^Setujui/ })).toHaveCount(0);
    await main.getByLabel("Cari indikator").fill("setelah diskon");
    await main.getByRole("button", { name: /^Rincian Value/ }).first().click();
    await main.getByRole("button", { name: /^Setujui Value/ }).first().click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Setujui" }).click();
    await expect(dialog.getByText("Definisinya sudah berganti versi.")).toBeVisible();
    tolak = false;
    await dialog.getByRole("button", { name: "Setujui" }).click();
    await expect(dialog).toHaveCount(0);
    await main.getByRole("button", { name: /^Minta perbaikan Value/ }).first().click();
    await expect(dialog.getByRole("button", { name: "Minta perbaikan" })).toBeDisabled();
    await dialog.getByLabel("Yang perlu diperbaiki").fill("belum sama dengan laporan");
    await dialog.getByRole("button", { name: "Minta perbaikan" }).click();
    await expect(dialog).toHaveCount(0);
    expect(kirim.map((b) => [b.kode, b.versi, b.keputusan, b.catatan])).toEqual([["value", 2, "disahkan", ""], ["value", 2, "disahkan", ""], ["value", 2, "ditolak", "belum sama dengan laporan"]]);
    await main.getByLabel("Cari indikator").fill("tidak ada yang begini");
    await expect(main.getByText("Tidak ada indikator yang cocok")).toBeVisible();
    await page.screenshot({ path: "test-results/kamus-kpi.png", fullPage: true });
});

test("rekonsiliasi: nilai dipisah, yang belum ada tidak dibaca nol, dan telusur sampai faktur", async ({ page }) => {
    const { minta } = await pasang(page);
    await page.setViewportSize({ width: 1366, height: 2300 });
    await page.goto("/kamus-kpi?lihat=angka", NAV);
    const main = page.locator("main"), nilai = main.getByRole("region", { name: "Nilai penjualan", exact: true });
    await expect(nilai).toContainText("Rp 2.000.000", NAV);
    await expect(nilai.locator("dt", { hasText: "Penjualan bruto" }).locator("+ dd")).toHaveText("Belum dapat dinilai");
    await expect(nilai.locator("dt", { hasText: "Realisasi target" }).locator("+ dd")).toHaveText("Belum dapat dinilai");
    await expect(main.getByText("Data 87% lengkap.")).toBeVisible();
    await expect(main.getByRole("list", { name: "Pemeriksaan silang" }).getByText("Ada selisih")).toHaveCount(1);
    await page.screenshot({ path: "test-results/kpi-rekonsiliasi.png", fullPage: true });
    await main.getByRole("combobox", { name: "Principal" }).selectOption("PRINCIPLE A");
    await expect(main.getByRole("region", { name: "Nilai penjualan PRINCIPLE A" })).toContainText("Rp 1.250.000");
    await main.getByRole("button", { name: "Telusur Value sampai faktur" }).click();
    const panel = main.getByRole("region", { name: /^Telusur:/ });
    await panel.getByRole("button", { name: "Telusur SALES A" }).first().click();
    await panel.getByRole("button", { name: "Telusur TOKO CONTOH" }).first().click();
    await expect(panel.getByRole("link", { name: "INV/1" }).first()).toHaveAttribute("href", "/faktur?q=INV%2F1");
    await expect(panel.getByText("Menampilkan 1 nilai terbesar.")).toBeVisible();
    expect(new URLSearchParams(minta.at(-1)).toString()).toBe(new URLSearchParams({ periode: new URLSearchParams(minta[0]).get("periode")!, sampai: "2026-12-22", telusur: "faktur", principal: "PRINCIPLE A", sales: "S-01", toko: "C-01-PA" }).toString());
    await panel.getByRole("button", { name: "Kembali satu tingkat" }).click();
    await expect(panel.getByRole("button", { name: "Telusur TOKO CONTOH" }).first()).toBeVisible();
});

test("laporan terbit: perubahan sejak terbit terlihat; terbitan kedua wajib beralasan; tanpa izin tidak ada tombol", async ({ page }) => {
    const { kirim } = await pasang(page, { terbitan: [TERBIT] });
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto("/kamus-kpi?lihat=angka", NAV);
    const main = page.locator("main");
    await main.getByRole("button", { name: /Terbitan 1/ }).click(NAV);
    const beda = main.getByRole("table", { name: /Perubahan sejak terbit/ });
    await expect(beda.getByRole("row")).toHaveCount(2);
    await expect(beda).toContainText("Rp 15.500");
    await main.getByRole("button", { name: "Terbitkan laporan…" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("button", { name: "Terbitkan" })).toBeDisabled();
    await dialog.getByLabel("Yang berubah sejak terbitan sebelumnya").fill("retur susulan masuk");
    await dialog.getByRole("button", { name: "Terbitkan" }).click();
    await expect(dialog).toHaveCount(0);
    expect(kirim.map((b) => [b.ke, b.catatan])).toEqual([[2, "retur susulan masuk"]]);
});

test("ponsel: kamus dan angka tanpa gulir menyamping; kosong, galat, dan hak baca saja", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await pasang(page, { izin: ["kpi.lihat"], terbitan: [TERBIT] });
    await page.goto("/kamus-kpi", NAV);
    const main = page.locator("main");
    await expect(main.getByRole("heading", { level: 1, name: "Kamus KPI" })).toBeVisible(NAV);
    await main.getByRole("button", { name: "Rincian Pencapaian" }).last().click();
    expect(await menyamping(page)).toBeLessThanOrEqual(0);
    await page.screenshot({ path: "test-results/kamus-kpi-390.png" });
    await main.getByRole("button", { name: "Lihat angka" }).click();
    await expect(main.getByRole("region", { name: "Nilai penjualan", exact: true })).toBeVisible();
    await expect(main.getByRole("button", { name: "Terbitkan laporan…" })).toHaveCount(0);
    await main.getByRole("button", { name: /Terbitan 1/ }).click();
    await expect(main.getByText("Value saat terbit")).toBeVisible();
    expect(await menyamping(page)).toBeLessThanOrEqual(0);
    await page.screenshot({ path: "test-results/kpi-rekonsiliasi-390.png", fullPage: true });
    await page.unrouteAll(); await pasang(page, { data: null });
    await page.goto("/kamus-kpi?lihat=angka", NAV);
    await expect(main.getByText("Belum ada angka untuk bulan ini")).toBeVisible(NAV);
    await page.unrouteAll(); await pasang(page, { angka: 500 });
    await page.goto("/kamus-kpi?lihat=angka", NAV);
    await expect(main.getByText("Rekonsiliasi belum bisa ditampilkan")).toBeVisible(NAV);
});
