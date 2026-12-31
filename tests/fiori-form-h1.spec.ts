/*
 * Tujuan: Form Tagihan disiapkan H-1 (owner 30 Des 2026): tanggal besok bisa dipilih hanya di bagian Form Tagihan, form disusun lewat tombol, bisa diunduh,
 *   dan pagi harinya beda antara cetakan dan keadaan sekarang tampil + "Lengkapi semua form".
 * Caller: npx playwright test --config playwright.cloud.config.ts tests/fiori-form-h1.spec.ts. SHOT_DIR = folder tangkapan.
 * Dependensi: /api/form-kontrol/* di-mock (page.route), data generik. Side Effects: tidak menyentuh DB.
 */
import { expect, test, type Page } from "@playwright/test";

const json = (body: unknown, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) });
const NAV = { timeout: 90_000 } as const;
const SHOT = process.env.SHOT_DIR ?? "test-results/form-h1";
const iso = (n: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(new Date(Date.now() + n * 86_400_000));
const nota = (fakturId: number, x: object = {}) => ({ fakturId, nomor: `INV/2612/UJ${fakturId}`, custCode: `C-${fakturId}`, custName: `TOKO ${fakturId}`, principle: "CABANG A", tanggalFaktur: "2026-12-01",
    jatuhTempo: null, nilai: 400_000, sisa: 400_000, sumber: "otomatis", ditambahOleh: null, dibuangPada: null, dibuangOleh: null, kembaliPada: null, kembaliOleh: null, hasil: { hasil: "tidak_dikunjungi" }, sisaSekarang: 400_000, ...x });

async function pasang(page: Page, tgl: { kini: string; form: string; siap: boolean }, dibuat: string, isi = [nota(11), nota(12)]) {
    const tulis: Record<string, unknown>[] = [], baca: string[] = [];
    let siap = tgl.siap;
    await page.route("**/api/form-kontrol/tagihan**", (r) => r.fulfill(json({ ok: true, rows: [] })));
    await page.route("**/api/form-kontrol/tagihan/incaso", (r) => r.fulfill(json({ ok: true, bolehUbah: true, bagian: [] })));
    await page.route("**/api/form-kontrol/tagihan/form**", (r) => {
        if (r.request().method() === "POST") {
            const b = r.request().postDataJSON() as Record<string, unknown>;
            tulis.push(b);
            if (b.aksi === "siapkan") siap = true;
            return r.fulfill(json({ ok: true, ditambah: b.aksi === "lengkapi_semua" ? [{ formId: 1, nomor: "INV/2612/UJ13" }] : undefined }));
        }
        const t = new URL(r.request().url()).searchParams.get("tanggal")!;
        baca.push(t);
        return r.fulfill(json({ ok: true, hariIni: tgl.kini, bolehUbah: true, data: { sapuan: { mulai: dibuat, selesai: dibuat }, berlaku: true },
            form: t === tgl.form && siap ? [{ formId: 1, salesCode: "S-01", salesName: "SALES A", dibuatPada: dibuat, dibuatOleh: "INCASO", nota: isi }] : [],
            belumKembali: t > tgl.kini ? [{ formId: 9, fakturId: 91, nomor: "INV/2612/UJ91", custCode: "C-91", custName: "TOKO 91", principle: "CABANG A", sisa: 1, sisaSekarang: 1, salesCode: "S-02", salesName: "SALES B", tanggal: tgl.kini }] : [], dipegangLain: [] }));
    });
    return { tulis, baca };
}
const muat = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
test.describe.configure({ timeout: 180_000 });

test("H-1: besok dipilih, disiapkan lewat tombol, diunduh; kembali ke Hasil kunjungan = hari ini", async ({ page }) => {
    const kini = iso(0);
    await page.route("**/api/form-kontrol/tagihan/**", (r) => r.fulfill(json({ ok: true, hariIni: kini, bolehUbah: true, bagian: [], form: [], belumKembali: [] })));
    await page.goto("/tagihan-kunjungan", NAV);
    const main = page.locator("main"), tgl = main.getByLabel("Tanggal kunjungan");
    await expect(tgl).toHaveAttribute("max", kini, NAV);
    await main.getByRole("button", { name: "Form Tagihan", exact: true }).click();
    const batas = (await tgl.getAttribute("max"))!;
    expect(batas > kini).toBe(true);
    const { tulis, baca } = await pasang(page, { kini, form: batas, siap: false }, new Date().toISOString());
    await page.setViewportSize({ width: 1280, height: 900 });
    await tgl.fill(batas);
    await expect(main.getByText(/belum disiapkan\./)).toBeVisible();
    expect(tulis).toEqual([]);
    await page.screenshot({ path: `${SHOT}/belum-1280.png`, fullPage: true });
    await main.getByRole("button", { name: "Siapkan form" }).click();
    await expect(main.getByText("INV/2612/UJ11").filter({ visible: true }).first()).toBeVisible();
    expect(tulis).toEqual([{ tanggal: batas, aksi: "siapkan" }]);
    // Belum harinya: tidak ada tanda kembali; nota yang dibawa hari ini hanya disebut jumlahnya.
    await expect(main.getByRole("button", { name: /Tandai/ })).toHaveCount(0);
    await expect(main.getByText("1 nota masih dibawa salesman hari ini dan tidak ada di form ini.")).toBeVisible();
    await expect(main.getByText("Tidak ada form yang tersusun.")).toHaveCount(0);
    const unduh = page.waitForEvent("download");
    await main.getByRole("button", { name: "Unduh PDF A4" }).click();
    expect((await unduh).suggestedFilename()).toBe(`Tagihan-${batas}-S-01-1.pdf`);
    await page.screenshot({ path: `${SHOT}/siap-1280.png`, fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await muat(page);
    await page.screenshot({ path: `${SHOT}/siap-390.png`, fullPage: true });
    await page.emulateMedia({ colorScheme: "dark" });
    await page.waitForTimeout(800); // transisi warna selesai
    await page.screenshot({ path: `${SHOT}/siap-390-gelap.png`, fullPage: true });
    expect(baca).toContain(batas);
    await main.getByRole("button", { name: "Hasil kunjungan", exact: true }).click();
    await expect(tgl).toHaveValue(kini);
});

test("Pagi hari H: yang lunas dan berubah disebut, Lengkapi semua form menyebut nota barunya", async ({ page }) => {
    const kini = iso(0);
    const { tulis } = await pasang(page, { kini, form: kini, siap: true }, new Date(Date.now() - 86_400_000).toISOString(), [nota(11, { sisaSekarang: 0 }), nota(12, { sisaSekarang: 100_000 })]);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/tagihan-kunjungan", NAV);
    const main = page.locator("main");
    await main.getByRole("button", { name: "Form Tagihan", exact: true }).click();
    await expect(main.getByText(/Form disiapkan lebih awal/)).toBeVisible(NAV);
    await expect(main.getByText(/1 nota lunas dan 1 nota sisanya berubah/)).toBeVisible();
    await main.getByRole("button", { name: "Lengkapi semua form" }).click();
    await expect(main.getByText("1 nota baru ditambahkan.")).toBeVisible();
    await expect(main.getByText(/unduh ulang: SALES A \(INV\/2612\/UJ13\)/)).toBeVisible();
    expect(tulis).toEqual([{ tanggal: kini, aksi: "lengkapi_semua", formIds: [1] }]);
    await page.screenshot({ path: `${SHOT}/pagi-1280.png`, fullPage: true });
});
