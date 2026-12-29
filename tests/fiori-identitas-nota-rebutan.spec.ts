/*
 * Tujuan: P0.2 + P0.3 (owner 21 Des 2026) di layar — (1) kartu Rute: penanda identitas toko (Belum di divisi ini / Nonaktif / Tidak ada /
 *   Kode ganda) + kalimatnya, NOO & server lama tanpa penanda, strip karyawan Accurate nonaktif; (2) Kunjungan: strip identitas toko;
 *   (3) Kontrol JKS: Kesiapan toko di rute + unduh CSV; (4) Incaso Form Tagihan: Nota rebutan menunggu keputusan, pilih salesman = Pulihkan.
 *   Data generik. Ponsel 390 px tanpa gulir menyamping; Admin 1280 px.
 * Caller: Playwright lokal (LOCAL_AUTH_BYPASS=true): `PLAYWRIGHT_BASE_URL=http://localhost:3019 npx playwright test tests/fiori-identitas-nota-rebutan.spec.ts`.
 *   SHOT_DIR = folder tangkapan (bawaan test-results/identitas).
 * Dependensi: /api/form-kontrol/* di-mock (page.route). Tidak menyentuh DB.
 */
import { expect, test, type Page, type Request } from "@playwright/test";

const json = (body: unknown, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) });
const NAV = { timeout: 60_000 } as const;
const SHOT = process.env.SHOT_DIR ?? "test-results/identitas";
const HARI_INI = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(new Date());
const SALESMAN = { role: "salesman", salesCode: "S-01", salesName: "SALES A", spvName: "SPV A", allowedSalesCodes: ["S-01"], principles: ["CABANG A"],
    principalCabang: null, alasanCabang: null };
const ADMIN = { role: "admin", salesCode: null, salesName: null, spvName: null, allowedSalesCodes: null, principles: ["CABANG A", "CABANG B"],
    principalCabang: null, alasanCabang: null };
const baris = (custCode: string, custName: string, statusPelanggan: unknown) => ({ id: `r-${custCode}`, salesCode: "S-01", custCode, custName,
    principle: "CABANG A", aoStatus: null, monthlyOrderCount: 0, needsAttention: false, checkinAt: null, checkoutAt: null, luarRute: false,
    nooStatus: null, nooAlasanTolak: null, statusPelanggan });
const RUTE = [
    baris("C-01", "PELANGGAN COCOK", { status: "cocok" }),
    baris("C-02", "PELANGGAN DIVISI LAIN", { status: "divisi_lain", divisi: ["CABANG B"] }),
    baris("C-03", "PELANGGAN NONAKTIF", { status: "nonaktif" }),
    baris("C-04", "PELANGGAN TIDAK ADA", { status: "tidak_ada" }),
    baris("C-05", "PELANGGAN GANDA", { status: "ganda" }),
    baris("C-06", "PELANGGAN SERVER LAMA", undefined),
    { ...baris("NOO-7K3Q9ZTA", "TOKO BARU A", null), luarRute: true, nooStatus: "menunggu_spv" },
];

async function mockFk(page: Page, scope: unknown, lain: (p: string, req: Request) => unknown = () => undefined) {
    const tulis: Request[] = [];
    await page.route("**/api/form-kontrol/**", async (route) => {
        const req = route.request();
        const p = new URL(req.url()).pathname.replace("/api/form-kontrol/", "");
        if (req.method() !== "GET") tulis.push(req);
        const isi = lain(p, req);
        if (isi !== undefined) return route.fulfill(json(isi));
        if (p === "my-scope") return route.fulfill(json(scope));
        if (p === "reasons") return route.fulfill(json({ rows: [] }));
        return route.fulfill(json({ rows: [], total: 0 }));
    });
    return tulis;
}
async function noOverflow(page: Page) {
    expect(await page.evaluate(() => { const m = document.querySelector("main"); return document.documentElement.scrollWidth <= innerWidth && (!m || m.scrollWidth <= m.clientWidth + 1); })).toBe(true);
}

test.describe.configure({ timeout: 150_000 });
test.beforeEach(async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" });
});

test("Rute: penanda identitas toko + kalimat; NOO & server lama tanpa penanda; strip karyawan nonaktif", async ({ page }) => {
    await mockFk(page, SALESMAN, (p, req) => p === "ao-control" && req.method() === "GET"
        ? { rows: RUTE, summary: {}, date: HARI_INI, tagihan: null, karyawan: "nonaktif" } : undefined);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/form-kontrol?tab=ao", NAV);
    const daftar = page.getByRole("region", { name: "Rute hari ini" }).getByRole("list", { name: "Toko di rute" });
    await expect(daftar.getByRole("listitem")).toHaveCount(RUTE.length, NAV);
    const kartu = (nama: string) => daftar.getByRole("listitem").filter({ hasText: nama });
    const badge = (nama: string, label: string) => kartu(nama).locator(".fi-badge", { hasText: label });
    await expect(badge("PELANGGAN DIVISI LAIN", "Belum di divisi ini")).toHaveCount(1);
    await expect(kartu("PELANGGAN DIVISI LAIN")).toContainText("belum terdaftar sebagai pelanggan CABANG A (terdaftar di CABANG B)");
    await expect(badge("PELANGGAN NONAKTIF", "Nonaktif di Accurate")).toHaveCount(1);
    await expect(badge("PELANGGAN TIDAK ADA", "Tidak ada di Accurate")).toHaveCount(1);
    await expect(badge("PELANGGAN GANDA", "Kode ganda")).toHaveCount(1);
    await expect(badge("PELANGGAN GANDA", "Kode ganda").locator(".sr-only")).toHaveText("Identitas toko: ");
    for (const nama of ["PELANGGAN COCOK", "PELANGGAN SERVER LAMA", "TOKO BARU A"]) {
        await expect(kartu(nama).locator(".sr-only", { hasText: "Identitas toko" }), nama).toHaveCount(0);
        await expect(kartu(nama), nama).not.toContainText("Laporkan ke Admin");
    }
    await expect(badge("TOKO BARU A", "Menunggu SPV")).toHaveCount(1);
    await expect(page.getByText("Karyawan Accurate perlu diperbaiki.")).toBeVisible();
    await expect(page.getByText("Karyawan Accurate salesman ini nonaktif: riwayat beli dan order tidak tersedia")).toBeVisible();
    await noOverflow(page);
    await page.screenshot({ path: `${SHOT}/rute-390.png`, fullPage: true });
    await daftar.screenshot({ path: `${SHOT}/rute-kartu-390.png` });
});

test("Rute: karyawan aktif / server lama = tanpa strip", async ({ page }) => {
    await mockFk(page, SALESMAN, (p, req) => p === "ao-control" && req.method() === "GET" ? { rows: RUTE.slice(0, 1), summary: {}, date: HARI_INI, karyawan: "aktif" } : undefined);
    await page.goto("/form-kontrol?tab=ao", NAV);
    await expect(page.getByRole("list", { name: "Toko di rute" }).getByRole("listitem")).toHaveCount(1, NAV);
    await expect(page.getByText("Karyawan Accurate perlu diperbaiki.")).toHaveCount(0);
});

test("Kunjungan: strip identitas toko dari GET visit", async ({ page }) => {
    const STORE = { id: "j1", salesCode: "S-01", salesName: "SALES A", custCode: "C-02", custName: "PELANGGAN DIVISI LAIN", market: "GT", alamat: "JL. CONTOH 1",
        kota: "KOTA A", principle: "CABANG A", visitFrequency: 4, targetToko: null };
    await mockFk(page, SALESMAN, (p) => {
        if (p === "visit") return { store: STORE, sumberOrder: "accapi", titik: null, realisasi: null, limit: null, merch: null, bukanRute: null, ao: null,
            statusPelanggan: { status: "divisi_lain", divisi: ["CABANG B"] } };
        if (p === "nota") return { ok: true, nota: { sumber: "accurate", dibacaPada: null, terpotong: false, nota: [], bayar: [],
            ringkas: { jumlah: 0, nilai: 0, tertagih: 0, sisa: 0, umurMaks: 0, lewatTempo: 0 } }, diForm: [] };
        if (p === "item-super/saran") return { wajib: [], lain: [], tersimpan: [], riwayatTerbaca: true, adaDaftar: false };
        return undefined;
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/form-kontrol/visit/C-02?salesCode=S-01&principle=CABANG+A&date=${HARI_INI}`, NAV);
    await expect(page.getByText("Belum di divisi ini.")).toBeVisible(NAV);
    await expect(page.locator("main")).toContainText("begitu hasilnya Order, toko langsung didaftarkan ke CABANG A di Accurate.");
    await noOverflow(page);
    await page.screenshot({ path: `${SHOT}/kunjungan-390.png`, fullPage: true });
});

test("Kontrol JKS: Kesiapan toko di rute + CSV untuk keputusan Admin JKS", async ({ page }) => {
    const minta: string[] = [];
    await mockFk(page, ADMIN, (p, req) => {
        if (p !== "kesiapan") return undefined;
        minta.push(new URL(req.url()).searchParams.get("tanggal") ?? "");
        return { ok: true, tanggal: HARI_INI, ringkas: { penugasan: 120, sales: 6, cocok: 116, ganda: 0, nonaktif: 1, divisiLain: 2, tidakAda: 0,
            karyawanBermasalah: 1, terdampak: 4, salesTerdampak: 2 }, masalah: [
            { salesCode: "S-01", principle: "CABANG A", custCode: "C-02", custName: "PELANGGAN DIVISI LAIN", pelanggan: { status: "divisi_lain", divisi: ["CABANG B"] }, karyawan: "aktif" },
            { salesCode: "S-01", principle: "CABANG A", custCode: "C-03", custName: "PELANGGAN NONAKTIF", pelanggan: { status: "nonaktif" }, karyawan: "aktif" },
            { salesCode: "S-01", principle: "CABANG A", custCode: "C-07", custName: "PELANGGAN \"KUTIP\"", pelanggan: { status: "divisi_lain", divisi: ["CABANG B"] }, karyawan: "aktif" },
            { salesCode: "S-09", principle: "CABANG B", custCode: "C-01", custName: "PELANGGAN COCOK", pelanggan: { status: "cocok" }, karyawan: "nonaktif" },
        ] };
    });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/form-kontrol?tab=jks", NAV);
    const sect = page.getByRole("region", { name: "Kesiapan toko di rute" });
    await expect(sect.getByText("4 toko (2 salesman) belum siap.")).toBeVisible(NAV);
    await expect(sect.getByText("120 toko · 6 salesman")).toBeVisible();
    await expect(sect.getByRole("table", { name: "Toko belum siap" }).locator("tbody tr")).toHaveCount(4);
    await expect(sect.locator("table tbody tr").filter({ hasText: "S-09" }).locator(".fi-badge")).toHaveText("Karyawan nonaktif");
    expect(minta[0]).toBe(HARI_INI);
    const unduh = page.waitForEvent("download");
    await sect.getByRole("button", { name: "Unduh CSV" }).click();
    const berkas = await unduh;
    expect(berkas.suggestedFilename()).toBe(`kesiapan-identitas-${HARI_INI}.csv`);
    const teks = await (await import("node:fs/promises")).readFile(await berkas.path(), "utf8");
    const baris = teks.replace(/^\uFEFF/, "").split("\r\n");
    expect(baris).toHaveLength(5);
    expect(baris[0]).toBe('"Tanggal";"Kode Sales";"Principal";"Kode Toko";"Nama Toko";"Masalah toko";"Divisi terdaftar";"Masalah salesman";"Keterangan";"Keputusan";"PIC"');
    expect(baris[1]).toContain(`"${HARI_INI}";"S-01";"CABANG A";"C-02";"PELANGGAN DIVISI LAIN";"Belum di divisi ini";"CABANG B";""`);
    expect(baris[3]).toContain('"PELANGGAN ""KUTIP"""');
    expect(baris[4]).toContain('"S-09";"CABANG B";"C-01";"PELANGGAN COCOK";"";"";"Karyawan nonaktif"');
    await sect.screenshot({ path: `${SHOT}/kesiapan-1280.png` });
    // Ponsel: tanpa gulir menyamping.
    await page.setViewportSize({ width: 390, height: 844 });
    await noOverflow(page);
    await sect.screenshot({ path: `${SHOT}/kesiapan-390.png` });
});

test("Incaso: nota rebutan menunggu keputusan; pilih salesman = Pulihkan di form itu", async ({ page }) => {
    const nota = (fakturId: number, dibuangOleh: string | null, custName = "PELANGGAN REBUTAN") => ({ fakturId, nomor: `INV/2612/UJ${fakturId}`, custCode: "C-01",
        custName, principle: "CABANG A", tanggalFaktur: "2026-12-01", jatuhTempo: null, nilai: 1_000_000, sisa: 400_000, sumber: "otomatis", ditambahOleh: null,
        dibuangPada: dibuangOleh ? `${HARI_INI}T07:00:00+08:00` : null, dibuangOleh, kembaliPada: null, kembaliOleh: null,
        hasil: { hasil: "tidak_dikunjungi" }, sisaSekarang: 400_000 });
    const R = "Sistem: nota rebutan";
    const form = [
        { formId: 41, salesCode: "S-01", salesName: "SALES A", dibuatPada: `${HARI_INI}T07:00:00+08:00`, dibuatOleh: "sistem",
            nota: [nota(9001, R), nota(9002, null, "PELANGGAN BIASA"), nota(9003, R)] },
        { formId: 42, salesCode: "S-02", salesName: "SALES B", dibuatPada: `${HARI_INI}T07:00:00+08:00`, dibuatOleh: "sistem", nota: [nota(9001, R), nota(9003, null)] },
    ];
    const tulis: Request[] = [];
    await page.route("**/api/form-kontrol/tagihan**", (r) => r.fulfill(json({ ok: true, tanggal: HARI_INI, rows: [] })));
    await page.route("**/api/form-kontrol/tagihan/form**", (r) => {
        if (r.request().method() === "POST") { tulis.push(r.request()); return r.fulfill(json({ ok: true })); }
        return r.fulfill(json({ ok: true, hariIni: HARI_INI, bolehUbah: true, form }));
    });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/tagihan-kunjungan", NAV);
    const main = page.locator("main");
    await main.getByRole("button", { name: "Form Tagihan" }).click();
    const rebut = main.getByRole("table", { name: "Nota rebutan menunggu keputusan" });
    // 9003 sudah dibawa SALES B (aktif di form 42) = bukan menunggu.
    await expect(rebut.locator("tbody tr")).toHaveCount(1, NAV);
    await expect(rebut.locator("tbody tr")).toContainText("INV/2612/UJ9001");
    await expect(main.getByText("Nota rebutan, menunggu pilihan Incaso").filter({ visible: true })).toHaveCount(2);
    await expect(main.getByText("Nota rebutan, dibawa salesman lain").filter({ visible: true })).toHaveCount(1);
    await page.screenshot({ path: `${SHOT}/incaso-rebutan-1280.png`, fullPage: true });
    await rebut.getByRole("button", { name: "SALES B (S-02)" }).click();
    await expect.poll(() => tulis.length).toBe(1);
    expect(tulis[0].postDataJSON()).toEqual({ tanggal: HARI_INI, formId: 42, fakturId: 9001, aksi: "pulihkan" });
    await page.setViewportSize({ width: 390, height: 844 });
    await noOverflow(page);
    await page.screenshot({ path: `${SHOT}/incaso-rebutan-390.png`, fullPage: true });
});

test("Incaso: Nota belum kembali dari hari sebelumnya + Tandai kembali + Tandai semua kembali (aturan (a))", async ({ page }) => {
    const nota = (fakturId: number, kembaliPada: string | null) => ({ fakturId, nomor: `INV/2612/UJ${fakturId}`, custCode: "C-01", custName: "PELANGGAN A",
        principle: "CABANG A", tanggalFaktur: "2026-12-01", jatuhTempo: null, nilai: 1_000_000, sisa: 400_000, sumber: "otomatis", ditambahOleh: null,
        dibuangPada: null, dibuangOleh: null, kembaliPada, kembaliOleh: kembaliPada ? "INCASO" : null, hasil: { hasil: "tidak_dikunjungi" }, sisaSekarang: 400_000 });
    const form = [{ formId: 51, salesCode: "S-01", salesName: "SALES A", dibuatPada: `${HARI_INI}T07:00:00+08:00`, dibuatOleh: "sistem",
        nota: [nota(9201, null), nota(9202, `${HARI_INI}T16:00:00+08:00`)] }];
    const belumKembali = [{ formId: 40, fakturId: 9301, nomor: "INV/2612/UJ9301", custCode: "C-09", custName: "PELANGGAN DIPEGANG", principle: "CABANG A",
        sisa: 750_000, sisaSekarang: 500_000, salesCode: "S-02", salesName: "SALES B", tanggal: "2026-12-23" }];
    const tulis: Request[] = [];
    await page.route("**/api/form-kontrol/tagihan**", (r) => r.fulfill(json({ ok: true, tanggal: HARI_INI, rows: [] })));
    await page.route("**/api/form-kontrol/tagihan/form**", (r) => {
        if (r.request().method() === "POST") { tulis.push(r.request()); return r.fulfill(json({ ok: true, ditandai: 1 })); }
        return r.fulfill(json({ ok: true, hariIni: HARI_INI, bolehUbah: true, form, belumKembali }));
    });
    await page.route("**/api/form-kontrol/tagihan/incaso", (r) => r.fulfill(json({ ok: true, bolehUbah: false, bagian: [] })));
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/tagihan-kunjungan", NAV);
    const main = page.locator("main");
    await main.getByRole("button", { name: "Form Tagihan" }).click();
    const daftar = main.getByRole("table", { name: "Nota belum kembali" });
    await expect(daftar.locator("tbody tr")).toHaveCount(1, NAV);
    await expect(daftar).toContainText("PELANGGAN DIPEGANG");
    await expect(daftar).toContainText("SALES B (S-02)");
    await page.screenshot({ path: `${SHOT}/incaso-belum-kembali-1280.png`, fullPage: true });
    await daftar.getByRole("button", { name: "Tandai kembali" }).click();
    await expect.poll(() => tulis.length).toBe(1);
    expect(tulis[0].postDataJSON()).toEqual({ tanggal: HARI_INI, formId: 40, fakturId: 9301, aksi: "kembali" });
    // Form hari ini: satu nota belum kembali -> tombol massal tampil dan mengirim kembali_semua untuk form itu.
    await main.getByRole("button", { name: "Tandai semua kembali" }).click();
    await expect.poll(() => tulis.length).toBe(2);
    expect(tulis[1].postDataJSON()).toEqual({ tanggal: HARI_INI, formId: 51, aksi: "kembali_semua", fakturIds: [9201] });
    await page.setViewportSize({ width: 390, height: 844 });
    await noOverflow(page);
    await page.screenshot({ path: `${SHOT}/incaso-belum-kembali-390.png`, fullPage: true });
});
