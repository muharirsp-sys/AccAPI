/*
 * Tujuan: Laporan Kunjungan Sales di ponsel (owner 29 Des 2026): kartu "Pencapaian hari ini" muat satu layar untuk di-screenshot, angkanya dari jawaban server,
 *   pergantian Hari ini/Kemarin tidak mencampur angka, gagal muat tidak tampil sebagai nol; dan halaman Form Kontrol tidak melebar melewati layar.
 *   Pelebaran itu hanya terjadi di WebKit (iPhone), jadi kolom `.fi-page` diuji dengan isi panjang, bukan hanya diukur lebarnya. Juga: mengetuk hasil cari toko tidak tertutup oleh perpindahan fokus Safari.
 * Caller: Playwright lokal (LOCAL_AUTH_BYPASS=true). Dependensi: /api/form-kontrol/* di-mock (page.route); data contoh.
 * Side Effects: Tangkapan di test-results/pencapaian.
 */
import { expect, test, type Page } from "@playwright/test";

const json = (body: unknown, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) });
const NAV = { timeout: 60_000 } as const;
const HARI = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(new Date());
const SCOPE = { role: "salesman", salesCode: "S-01", salesName: "SALES CONTOH", spvName: "SPV A", allowedSalesCodes: ["S-01"], principles: ["PRINCIPLE A"] };
const BARIS = { cabang: "PRINCIPLE A", salesCode: "S-01", nama: "SALES CONTOH NAMA PANJANG", status: "sudah", registeredOutlet: 412, callPlan: 22, callRute: 18, callNonRute: 3, ec: 14, ecFaktur: 12, orderMenunggu: 2, noo: 1,
    quantity: 1284.5, itemPerEc: 4.2, nilaiOrder: 118_456_789, omzetPerEc: 8_461_199, jamDiToko: 4.75, jamPerjalanan: 2.1 };
const TARGET = { nyata: { value: 1_210_456_789, ao: 214, ec: 388 }, target: { value: 1_600_000_000, ao: null, ec: null }, targetJks: true, laju: { value: 83.4, ao: null, ec: null }, status: { value: "perhatian", ao: "belum", ec: "belum" },
    sampai: HARI, jam: "16.35", tuntas: HARI, hari: { lewat: 23, total: 26 } };
const kunjungan = (n: number, extra: object = {}) => ({ salesCode: "S-01", custCode: `C-0${n}`, namaToko: `TOKO CONTOH ${n}`, jenis: "rute", mulai: `${HARI}T09:10:00+08:00`, selesai: `${HARI}T09:25:00+08:00`, menitDiToko: 15, menitTempuh: null,
    qty: 12, item: 3, nilai: 250_000, ec: true, belumDifakturkan: false, lat: null, lng: null, jarakKeTokoM: null, ...extra });

async function mock(page: Page, opsi: { gagal?: boolean } = {}) {
    const diminta: string[] = [];
    await page.route("**/api/form-kontrol/**", (r) => {
        const u = new URL(r.request().url()), p = u.pathname.replace("/api/form-kontrol/", "");
        if (p === "my-scope") return r.fulfill(json(SCOPE));
        if (p === "reports") return r.fulfill(json({ rows: [{ totalTokoJks: 22, totalOrder: 14, totalActive: 0, totalNotOrder: 7, totalNotVisited: 1, tindakLanjut: "", submittedAt: null }], total: 1 }));
        if (p === "ao-control") return r.fulfill(json({ rows: [{ id: "a1", salesCode: "S-01", custCode: "C-01", custName: "TOKO CONTOH 1", principle: "PRINCIPLE A", aoStatus: null, monthlyOrderCount: 0, needsAttention: false, checkinAt: null, checkoutAt: null }], summary: {}, date: HARI }));
        if (p === "pencapaian") {
            const d = u.searchParams.get("date")!; diminta.push(`${u.searchParams.get("salesCode")} ${d}`);
            if (opsi.gagal) return r.fulfill(json({ error: "Internal server error" }, 500));
            return r.fulfill(json({ tanggal: d, diperbaruiPada: `${HARI}T08:41:00Z`, baris: d === HARI ? BARIS : { ...BARIS, nilaiOrder: 1_000, orderMenunggu: 0 }, kunjungan: [kunjungan(1), kunjungan(2, { jenis: "tanpa_checkin", mulai: null, selesai: null, menitDiToko: null })], belumTerbaca: 0, target: TARGET }));
        }
        return r.fulfill(json({ rows: [], total: 0 }));
    });
    return diminta;
}
/** Elemen terlihat yang tepi kanannya melewati layar, kecuali yang memang bergeser di dalam wadahnya sendiri (baris tab, deret filter). */
const lewatLayar = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLElement>("main *")].filter((e) => {
    const r = e.getBoundingClientRect();
    return r.width > 0 && r.right > innerWidth + 1 && !e.closest(".fi-subnav > *, .fi-segs > *, .fi-tablescroll > *");
}).map((e) => `${e.tagName}.${e.className}`).slice(0, 5));

for (const lebar of [320, 344, 390]) test.describe(`ponsel ${lebar} px (layar sentuh)`, () => {
    test.use({ viewport: { width: lebar, height: 844 }, hasTouch: true, isMobile: true, timezoneId: "Asia/Makassar" });

    test("kartu pencapaian lengkap, muat satu layar, dan tidak melebar", async ({ page }) => {
        const diminta = await mock(page);
        await page.goto("/form-kontrol?tab=laporan", NAV);
        const kartu = page.getByRole("region", { name: "Pencapaian hari ini" });
        await expect(kartu).toContainText("Rp 118.456.789", NAV);
        for (const t of ["SALES CONTOH NAMA PANJANG", "S-01", "PRINCIPLE A", "Call Plan", "EC Berfaktur", "Waktu di Toko (jam)", "Rp 1.210.456.789 dari Rp 1.600.000.000", "16.41 WITA", "2 order belum difakturkan"]) await expect(kartu).toContainText(t);
        expect(await lewatLayar(page)).toEqual([]);
        // Kolom halaman wajib boleh menyusut. Di iPhone baris tab saja sudah cukup melebarkannya; di mesin lain dibuktikan dengan isi satu baris yang panjang.
        expect(await page.locator(".fi-page").first().evaluate((e) => {
            const p = document.createElement("div"); p.style.cssText = "white-space:nowrap;overflow:hidden"; p.textContent = "x".repeat(400); e.append(p);
            const w = p.getBoundingClientRect().width; p.remove(); return w <= e.clientWidth;
        }), "isi panjang tidak melebarkan kolom halaman").toBe(true);
        const k = (await kartu.boundingBox())!;
        expect(k.height, "kartu harus muat satu tangkapan layar").toBeLessThanOrEqual(lebar < 390 ? 660 : 590);
        await kartu.scrollIntoViewIfNeeded();
        await page.screenshot({ path: `test-results/pencapaian/laporan-${lebar}.png`, fullPage: true });
        await kartu.screenshot({ path: `test-results/pencapaian/kartu-${lebar}.png` });

        await page.getByRole("button", { name: "Kemarin", exact: true }).click();
        const lama = page.getByRole("region", { name: "Pencapaian kemarin" });
        await expect(lama).toContainText("Rp 1.000");
        await expect(page.getByText("Rp 118.456.789")).toHaveCount(0);
        expect(new Set(diminta).size).toBe(2);
        await page.getByText("Rincian 2 toko").click();
        await expect(page.getByRole("list", { name: "Kunjungan" }).getByRole("listitem")).toHaveCount(2);
        expect(await lewatLayar(page)).toEqual([]);
    });

    test("Rute Hari Ini tidak melebar melewati layar", async ({ page }) => {
        await mock(page);
        await page.goto("/form-kontrol?tab=ao", NAV);
        await expect(page.getByRole("list", { name: "Toko di rute" })).toBeVisible(NAV);
        expect(await lewatLayar(page)).toEqual([]);
        expect(await page.evaluate(() => { const m = document.querySelector("main")!; return m.scrollWidth - m.clientWidth; })).toBeLessThanOrEqual(1);
        // Kepala halaman dan panel rincian (User, Grup, Faktur, OFF Program, Pelanggan 360) memasang baris tab langsung di dalam grid tanpa kolom; di mesin Safari wadahnya dulu ikut melebar.
        expect(await page.evaluate(() => ["fi-page-head", "grid gap-3"].map((kelas) => {
            const luar = document.createElement("div"), d = document.createElement("div"), nav = document.createElement("nav");
            luar.style.width = "280px"; d.className = kelas; nav.className = "fi-anchors";
            for (let i = 0; i < 12; i++) nav.append(Object.assign(document.createElement("a"), { textContent: "Bagian" }));
            d.append(nav); luar.append(d); document.querySelector("main")!.append(luar);
            const lebarNav = Math.round(nav.getBoundingClientRect().width); luar.remove(); return lebarNav;
        }))).toEqual([280, 280]);
    });
});

test("gagal memuat pencapaian disebut gagal, bukan nol, dan laporan tetap bisa diisi", async ({ page }) => {
    await mock(page, { gagal: true });
    await page.goto("/form-kontrol?tab=laporan", NAV);
    await expect(page.getByRole("alert").filter({ hasText: "Pencapaian gagal dimuat" })).toBeVisible(NAV);
    await expect(page.getByText("Nilai Order")).toHaveCount(0);
    await expect(page.getByLabel("Tindak lanjut untuk SPV")).toBeEditable();
});

test.describe("cari toko di iPhone", () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    test("mengetuk hasil pencarian memilih tokonya walaupun fokus naik ke badan halaman (Safari)", async ({ page }) => {
        await mock(page);
        const toko = (id: number, name: string) => ({ id, customerNo: `C-10000${id}-CBA`, name, branchId: 201, branchName: "CABANG A", channel: "TT", priceCategoryName: "", alamat: "" });
        await page.route("**/api/customers/search**", (r) => r.fulfill(json({ items: [toko(1, "PELANGGAN A"), toko(2, "PELANGGAN B")] })));
        await page.goto("/form-kontrol?tab=ao", NAV);
        const bagian = page.getByRole("region", { name: "Kunjungan luar rute" });
        await bagian.getByRole("button", { name: "Tambah toko luar rute" }).click(NAV);
        await bagian.getByLabel("Cari pelanggan").fill("pelanggan");
        const hasil = bagian.getByRole("listitem").filter({ hasText: "PELANGGAN B" });
        await hasil.waitFor();
        // Safari melepas fokus kolom ke <main tabindex="-1"> saat jari menyentuh tombol; ditiru di sini supaya mesin uji mana pun membuktikannya.
        await page.evaluate(() => document.querySelector<HTMLElement>("main")!.focus());
        await expect(bagian.locator(".fi-cari[data-buka]"), "layar cari tidak boleh tertutup sebelum ketukannya selesai").toBeVisible();
        await hasil.tap();
        await expect(bagian.getByRole("group", { name: "Pelanggan terpilih" })).toContainText("PELANGGAN B");
    });
});
