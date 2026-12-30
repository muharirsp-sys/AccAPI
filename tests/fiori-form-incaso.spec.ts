/*
 * Tujuan: Form Tagihan terbagi per Incaso (owner 26 Des 2026: "setiap Incaso menangani sales yang berbeda"): pilihan Incaso menyaring form per nota (toko khusus
 *   menang atas sales), "Tandai semua kembali" hanya nota yang tampil, pilihan diingat, dan bagian Pembagian Incaso (ubah, tempel Excel, hanya lihat).
 *   Akun yang dikaitkan (owner 30 Des 2026): tanpa pilihan Incaso dan tanpa Pembagian Incaso; pengelola user mengaitkan akun di Pembagian Incaso.
 * Caller: Playwright lokal (LOCAL_AUTH_BYPASS=true): `PLAYWRIGHT_BASE_URL=http://localhost:3107 npx playwright test tests/fiori-form-incaso.spec.ts`.
 *   SHOT_DIR = folder tangkapan. Dependensi: /api/form-kontrol/* di-mock (page.route), data generik. Tidak menyentuh DB.
 */
import { expect, test, type Page, type Request } from "@playwright/test";

const json = (body: unknown, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) });
const NAV = { timeout: 60_000 } as const;
const SHOT = process.env.SHOT_DIR ?? "test-results/form-incaso";
const HARI_INI = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(new Date());
const jam = `${HARI_INI}T07:00:00+08:00`;
const nota = (fakturId: number, custCode: string, custName: string) => ({ fakturId, nomor: `INV/2612/UJ${fakturId}`, custCode, custName, principle: "CABANG A", tanggalFaktur: "2026-12-01",
    jatuhTempo: null, nilai: 400_000, sisa: 400_000, sumber: "otomatis", ditambahOleh: null, dibuangPada: null, dibuangOleh: null, kembaliPada: null, kembaliOleh: null, hasil: { hasil: "tidak_dikunjungi" }, sisaSekarang: 400_000 });
const FORM = [
    { formId: 1, salesCode: "S-01", salesName: "SALES A", dibuatPada: jam, dibuatOleh: "sistem", nota: [nota(11, "C-01", "TOKO A"), nota(12, "C-99", "TOKO JARINGAN")] },
    { formId: 2, salesCode: "S-02", salesName: "SALES B", dibuatPada: jam, dibuatOleh: "sistem", nota: [nota(21, "C-02", "TOKO B")] },
    { formId: 3, salesCode: "S-03", salesName: "SALES C", dibuatPada: jam, dibuatOleh: "sistem", nota: [nota(31, "C-03", "TOKO C")] },
];
const BAGIAN = [{ jenis: "sales", kode: "S-01", nama: "SALES A", incaso: "Incaso 1" }, { jenis: "sales", kode: "S-02", nama: "SALES B", incaso: "Incaso 2" }, { jenis: "sales", kode: "S-03", nama: "SALES C", incaso: null },
    { jenis: "toko", kode: "C-99", nama: "TOKO JARINGAN", incaso: "Incaso NKA" }];
const KUNJUNGAN = FORM.map((f) => ({ salesCode: f.salesCode, salesName: f.salesName, custCode: f.nota[0].custCode, custName: f.nota[0].custName, principle: "CABANG A", status: "not_order", noOrderReasonCode: null,
    checkinAt: jam, checkoutAt: jam, tagihStatus: "tidak_tertagih", tagihNominal: null, tagihAlasan: "JANJI_BAYAR", tagihCatatan: null, nota: { jumlah: 1, nilai: 400_000, tertagih: 0, sisa: 400_000, umurMaks: 5, lewatTempo: 0 } }));

async function pasang(page: Page, bolehUbah = true, lain: object = {}, form = FORM, formLain: object = {}) {
    const tulis: Request[] = [];
    await page.route("**/api/form-kontrol/tagihan**", (r) => r.fulfill(json({ ok: true, tanggal: HARI_INI, rows: KUNJUNGAN })));
    await page.route("**/api/form-kontrol/tagihan/form**", (r) => {
        if (r.request().method() === "POST") { tulis.push(r.request()); return r.fulfill(json({ ok: true, ditandai: 1 })); }
        return r.fulfill(json({ ok: true, hariIni: HARI_INI, bolehUbah: true, form, belumKembali: [], ...formLain }));
    });
    await page.route("**/api/form-kontrol/tagihan/incaso", (r) => {
        if (r.request().method() === "POST") { tulis.push(r.request()); return r.fulfill(json({ ok: true, berubah: 1 })); }
        return r.fulfill(json({ ok: true, bolehUbah, bagian: BAGIAN, ...lain }));
    });
    return tulis;
}
/** Tidak ada isian, tombol, atau kartu yang melewati tepi kanan layar (bingkai luar memotong kelebihan lebar, jadi lebar dokumen saja tidak cukup). */
const muat = async (page: Page) => expect(await page.evaluate(() => [...document.querySelectorAll("main section, main input, main textarea, main select, main button:not(table *)")]
    .filter((x) => { const r = x.getBoundingClientRect(); return r.width > 0 && r.right > window.innerWidth + 1; }).map((x) => x.outerHTML.slice(0, 120)))).toEqual([]);
const potret = (page: Page, nama: string) => page.screenshot({ path: `${SHOT}/${nama}.png`, fullPage: true });

test("Form Tagihan per Incaso: nota toko khusus pindah ke Incaso-nya, tandai kembali hanya yang tampil, pilihan diingat", async ({ page }) => {
    const tulis = await pasang(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/tagihan-kunjungan", NAV);
    const main = page.locator("main"), pilih = main.getByLabel("Incaso", { exact: true });
    await expect(main.getByText("1 sales belum dibagi ke Incaso.")).toBeVisible(NAV);
    await expect(main.getByText("3 kunjungan bernota")).toBeVisible();
    await pilih.selectOption({ label: "Incaso 1" });
    await expect(main.getByText("1 kunjungan bernota")).toBeVisible();
    await main.getByRole("button", { name: "Form Tagihan", exact: true }).click();
    await expect(main.getByText("INV/2612/UJ11").filter({ visible: true }).first()).toBeVisible(NAV);
    for (const n of ["UJ12", "UJ21", "UJ31"]) await expect(main.getByText(`INV/2612/${n}`)).toHaveCount(0);
    await expect(main.getByText(/1 nota lain di luar pilihan ini/)).toBeVisible();
    await potret(page, "form-incaso1-1280");
    await main.getByRole("button", { name: "Tandai semua kembali" }).click();
    await expect.poll(() => tulis.length).toBe(1);
    expect(tulis[0].postDataJSON()).toEqual({ tanggal: HARI_INI, formId: 1, aksi: "kembali_semua", fakturIds: [11] });
    const unduh = page.waitForEvent("download");
    await main.getByRole("button", { name: "Unduh PDF A4" }).click();
    expect((await unduh).suggestedFilename()).toBe(`Tagihan-${HARI_INI}-S-01-1-Incaso-1.pdf`);
    // Toko khusus: hanya nota toko itu, dari form sales mana pun.
    await pilih.selectOption({ label: "Incaso NKA" });
    await expect(main.getByText("INV/2612/UJ12").filter({ visible: true }).first()).toBeVisible();
    await expect(main.getByText("INV/2612/UJ11")).toHaveCount(0);
    // Nota bisa ditambah ke form salesman mana pun, yang dipegang Incaso ini lebih dulu.
    await expect(main.getByLabel("Tambah nota ke form").locator("option")).toHaveText(["SALES A (S-01)", "SALES B (S-02)", "SALES C (S-03)"]);
    await pilih.selectOption({ label: "Belum dibagi" });
    await expect(main.getByText("INV/2612/UJ31").filter({ visible: true }).first()).toBeVisible();
    await expect(main.getByText("INV/2612/UJ21")).toHaveCount(0);
    // Diingat di perangkat ini.
    await pilih.selectOption({ label: "Incaso 2" });
    await page.reload(NAV);
    await expect(main.getByText("1 kunjungan bernota")).toBeVisible(NAV);
    await expect(pilih).toHaveValue("i:Incaso 2");
    await page.setViewportSize({ width: 390, height: 844 });
    await main.getByRole("button", { name: "Form Tagihan", exact: true }).click();
    await expect(main.getByText("INV/2612/UJ21").filter({ visible: true }).first()).toBeVisible();
    await muat(page);
    await potret(page, "form-incaso2-390");
});

test("Pembagian Incaso: ubah satu sales, tempel dari Excel, ganti nama", async ({ page }) => {
    const tulis = await pasang(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/tagihan-kunjungan", NAV);
    const main = page.locator("main");
    await main.getByRole("button", { name: "Pembagian Incaso", exact: true }).click();
    const isi = main.getByLabel("Incaso untuk SALES C").filter({ visible: true });
    await isi.fill("Incaso 2", NAV);
    await expect(main.getByText("1 perubahan belum disimpan.")).toBeVisible();
    // Pindah bagian lalu kembali: isian yang belum disimpan tetap ada.
    await main.getByRole("button", { name: "Hasil kunjungan", exact: true }).click();
    await expect(main.getByText("1 perubahan belum disimpan.")).toBeHidden();
    await main.getByRole("button", { name: "Pembagian Incaso", exact: true }).click();
    await expect(isi).toHaveValue("Incaso 2");
    await potret(page, "pembagian-1280");
    await main.getByRole("button", { name: "Simpan pembagian" }).click();
    await expect.poll(() => tulis.length).toBe(1);
    expect(tulis[0].postDataJSON()).toEqual({ aksi: "simpan", rows: [{ kode: "S-03", incaso: "Incaso 2" }] });
    await expect(main.getByText("1 pembagian tersimpan.")).toBeVisible();
    const tempel = main.getByLabel("Isi dua kolom");
    await tempel.fill("S-01\tIncaso 1\nS-01\tIncaso 2");
    await expect(main.getByText(/tertulis dua kali dengan Incaso berbeda: S-01/)).toBeVisible();
    await tempel.fill("Kode\tIncaso\nS-01\tIncaso 2\nC-02\tIncaso NKA");
    await main.getByRole("button", { name: "Simpan 2 baris" }).click();
    await expect.poll(() => tulis.length).toBe(2);
    expect(tulis[1].postDataJSON()).toEqual({ aksi: "simpan", rows: [{ kode: "S-01", incaso: "Incaso 2" }, { kode: "C-02", incaso: "Incaso NKA" }] });
    await main.getByLabel("Nama sekarang").selectOption("Incaso 2");
    await main.getByLabel("Nama baru").fill("Sari");
    await main.getByRole("button", { name: "Ganti nama" }).click();
    await expect.poll(() => tulis.length).toBe(3);
    expect(tulis[2].postDataJSON()).toEqual({ aksi: "ganti_nama", dari: "Incaso 2", ke: "Sari" });
    await page.setViewportSize({ width: 390, height: 844 });
    await muat(page);
    await potret(page, "pembagian-390");
});

test("Pembagian Incaso tanpa izin mengubah: hanya lihat", async ({ page }) => {
    await pasang(page, false);
    await page.goto("/tagihan-kunjungan", NAV);
    const main = page.locator("main");
    await main.getByRole("button", { name: "Pembagian Incaso", exact: true }).click();
    await expect(main.getByText("Hanya bisa dilihat.")).toBeVisible(NAV);
    await expect(main.locator("input, textarea")).toHaveCount(0);
});

test("Akun yang dikaitkan ke satu Incaso: hanya bagiannya, tanpa pilihan Incaso", async ({ page }) => {
    await pasang(page, false, { batas: "Incaso 1", bagian: [BAGIAN[0]] }, [{ ...FORM[0], nota: [FORM[0].nota[0]] }], { tersusun: true, rebutan: [], tujuanLain: [{ formId: 1, salesCode: "S-01", salesName: "SALES A" }, { formId: 2, salesCode: "S-02", salesName: "SALES B" }] });
    await page.route(/\/api\/form-kontrol\/tagihan\?/, (r) => r.fulfill(json({ ok: true, tanggal: HARI_INI, rows: [KUNJUNGAN[0]] })));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/tagihan-kunjungan", NAV);
    const main = page.locator("main");
    await expect(main.getByText("Hanya bagian Incaso 1 yang tampil: 1 sales.")).toBeVisible(NAV);
    await expect(main.getByText("1 kunjungan bernota")).toBeVisible();
    await expect(main.getByLabel("Incaso", { exact: true })).toHaveCount(0);
    await expect(main.getByRole("button", { name: "Pembagian Incaso", exact: true })).toHaveCount(0);
    await main.getByRole("button", { name: "Form Tagihan", exact: true }).click();
    await expect(main.getByText("INV/2612/UJ11").filter({ visible: true }).first()).toBeVisible();
    await expect(main.getByLabel("Tambah nota ke form").locator("option")).toHaveText(["SALES A (S-01)", "SALES B (S-02)"]);
    // Muat ulang halaman ikut memuat ulang Form Tagihan.
    const lagi = page.waitForRequest("**/api/form-kontrol/tagihan/form**");
    await main.getByRole("button", { name: "Muat ulang" }).first().click();
    await lagi;
    await muat(page);
    await potret(page, "akun-390");
});

test("Akun yang dikaitkan tanpa bagian: form yang sudah ada tidak disebut belum disiapkan", async ({ page }) => {
    await pasang(page, false, { batas: "Sari", bagian: [] }, [], { tersusun: true, rebutan: [] });
    await page.goto("/tagihan-kunjungan", NAV);
    const main = page.locator("main");
    await expect(main.getByText("Belum ada sales yang dibagi ke Sari.")).toBeVisible(NAV);
    await main.getByRole("button", { name: "Form Tagihan", exact: true }).click();
    await expect(main.getByText(/Tidak ada nota yang dipegang Sari/)).toBeVisible();
});

test("Pengelola user mengaitkan akun ke Incaso", async ({ page }) => {
    const tulis = await pasang(page, true, { batas: null, akun: [{ id: "u1", nama: "PETUGAS A", email: "a@contoh.test", incaso: null }, { id: "u2", nama: "PETUGAS B", email: "b@contoh.test", incaso: "Lama" }] });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/tagihan-kunjungan", NAV);
    const main = page.locator("main");
    await main.getByRole("button", { name: "Pembagian Incaso", exact: true }).click();
    await expect(main.getByText(/Lama tidak memegang sales/).filter({ visible: true })).toBeVisible(NAV);
    await main.getByLabel("Incaso akun PETUGAS A").filter({ visible: true }).selectOption({ label: "Hanya Incaso 1" });
    await expect.poll(() => tulis.length).toBe(1);
    expect(tulis[0].postDataJSON()).toEqual({ aksi: "akun", userId: "u1", incaso: "Incaso 1" });
    await potret(page, "akun-atur-1280");
    await page.setViewportSize({ width: 390, height: 844 });
    await muat(page);
    await potret(page, "akun-atur-390");
    await page.emulateMedia({ colorScheme: "dark" });
    await potret(page, "akun-atur-gelap-390");
});
