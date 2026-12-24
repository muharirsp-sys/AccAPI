/*
 * Tujuan: Cara manual dan Pusat Pemulihan (owner 23 Des 2026): (1) akun tanpa izin tetap mendapat formulir dan cara kerja, tanpa bagian kelola;
 *   (2) cetak bernomor, catat, periksa dengan kandidat duplikat, gangguan resmi; (3) SPV mengesahkan kunjungan susulan: pilih pelunasan yang berasal dari uangnya, alasan bila bukti kurang; (4) tautan Cara manual.
 * Caller: Playwright lokal (LOCAL_AUTH_BYPASS=true): `PLAYWRIGHT_BASE_URL=http://localhost:3011 npx playwright test tests/fiori-pemulihan.spec.ts`.
 * Dependensi: /api/pemulihan dan /api/form-kontrol/* di-mock (data contoh generik). Side Effects: tangkapan di test-results/pemulihan.
 */
import { expect, test, type Page } from "@playwright/test";

const json = (body: unknown, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) });
const NAV = { timeout: 60_000 } as const;
const HARI_INI = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(new Date());
const N = (i: number) => `MAN-20261223-KINO-F17-0000${i}`;
const DOK = { formulir: "F17", unit: "KINO", dicetakNama: "ADMIN A", dicetakPada: "2026-12-23T00:00:00.000Z", pemegang: "SALES A", insidenId: null, kejadianPada: null, pelaku: null, custCode: null, custName: null,
    referensi: null, nilai: null, isi: null, foto: null, dicatatOleh: null, dicatatNama: null, dicatatPada: null, hasilNomor: null, diperiksaNama: null, diperiksaPada: null, catatan: null };
const GANGGUAN = { id: 1, jenis: "accurate", keterangan: "Accurate tidak bisa dibuka", mulai: "2026-12-23T01:00:00.000Z", pulih: null, dibuatNama: "ADMIN A", ditutupNama: null, ditutupPada: null, evaluasi: null, dokumen: 1, selesai: 0, susulan: 0 };
const DICATAT = { ...DOK, nomor: N(2), status: "dicatat", kejadianPada: "2026-12-23T02:00:00.000Z", pelaku: "SALES A", custCode: "C-01", custName: "PELANGGAN A", referensi: "INV/2612/KN0001", nilai: 400_000, dicatatOleh: "lain", dicatatNama: "ADMIN B", dicatatPada: "2026-12-23T03:00:00.000Z" };

async function mock(page: Page, izin: { isi: boolean; periksa: boolean; kelola: boolean }, kirim: Record<string, unknown>[] = []) {
    const rinci = izin.isi || izin.periksa || izin.kelola;
    await page.route("**/api/pemulihan**", (r) => {
        const u = new URL(r.request().url());
        if (r.request().method() === "POST") {
            const b = r.request().postDataJSON() as Record<string, unknown>;
            kirim.push(b);
            return r.fulfill(json({ success: true, id: 1, nomor: b.aksi === "cetak" ? [N(3), N(4)] : b.nomor }));
        }
        if (u.searchParams.has("kandidat")) return r.fulfill(json({ rows: [{ sumber: "Pelunasan", nomor: "P.01", tanggal: "2026-12-23", nilai: 400_000, ket: "INV/2612/KN0001", kuat: true }] }));
        if (u.searchParams.has("jks")) return r.fulfill(json({ rows: [{ salesCode: "S-01", salesName: "SALES A", principle: "CABANG A", toko: [{ kode: "C-01", nama: "PELANGGAN A" }] }] }));
        return r.fulfill(json({ insiden: [GANGGUAN], dokumen: rinci ? [{ ...DOK, nomor: N(1), status: "dicetak" }, DICATAT] : [], izin, jks: true, saya: "saya" }));
    });
}
test.beforeEach(async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" });
    page.on("dialog", (d) => { throw new Error(`window.${d.type()} masih dipakai: ${d.message()}`); });
});

test("Akun tanpa izin: formulir, cara kerja, dan gangguan berjalan terlihat; bagian kelola tidak", async ({ page }) => {
    await mock(page, { isi: false, periksa: false, kelola: false });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/pemulihan?dari=/kasir", NAV);
    const main = page.locator("main");
    await expect(main.getByRole("heading", { name: "Cara manual dan pemulihan" })).toBeVisible(NAV);
    await expect(main.getByText(/Accurate mati sejak/)).toBeVisible(NAV);
    await expect(main.getByRole("list", { name: "Formulir manual" }).getByRole("listitem")).toHaveCount(20);
    await expect(main.getByRole("list", { name: "Formulir manual" }).getByRole("listitem").first()).toContainText("Cocok");
    await expect(main.getByRole("heading", { name: /Gangguan resmi|Formulir bernomor/ })).toHaveCount(0);
    for (const [tombol, nama] of [["Unduh paket lengkap", "paket-formulir-manual.pdf"], ["Unduh F01", `F01-${HARI_INI}.pdf`]]) {
        const unduhan = page.waitForEvent("download", NAV);
        await main.getByRole("button", { name: tombol, exact: true }).click();
        expect((await unduhan).suggestedFilename()).toBe(nama);
    }
    await expect(main.getByText("1 Sales, 1 toko.")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: "test-results/pemulihan/umum-390.png", fullPage: true });
});

test("Pemegang izin: cetak bernomor, catat, periksa kandidat duplikat, jam pulih", async ({ page }) => {
    const kirim: Record<string, unknown>[] = [];
    await mock(page, { isi: true, periksa: true, kelola: true }, kirim);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/pemulihan", NAV);
    const main = page.locator("main"), dialog = page.getByRole("dialog");
    await expect(main.getByText("1 perlu diperiksa")).toBeVisible(NAV);
    await page.screenshot({ path: "test-results/pemulihan/kelola-1280.png", fullPage: true });

    await main.getByRole("button", { name: "Cetak bernomor" }).click();
    await dialog.getByLabel(/Kode unit/).fill("kino");
    await dialog.getByLabel(/Jumlah lembar/).fill("2");
    const unduhan = page.waitForEvent("download", NAV);
    await dialog.getByRole("button", { name: "Pesan nomor dan unduh" }).click();
    expect((await unduhan).suggestedFilename()).toBe(`${N(3)}.pdf`);
    expect(kirim.at(-1)).toMatchObject({ aksi: "cetak", unit: "KINO", jumlah: 2, formulir: "F02" });

    await main.getByLabel("Tampilkan").selectOption("semua");
    await main.getByRole("button", { name: `Catat ${N(1)}` }).click();
    await dialog.getByLabel(/Jam kejadian asli/).fill("2026-12-23T09:30");
    await dialog.getByLabel("Nilai rupiah").fill("250000");
    await dialog.getByRole("button", { name: "Simpan" }).click();
    await expect.poll(() => kirim.at(-1)).toMatchObject({ aksi: "catat", nomor: N(1), kejadianPada: "2026-12-23T01:30:00.000Z", pelaku: "SALES A", nilai: "250000", insidenId: "1" });

    await main.getByRole("button", { name: `Periksa ${N(2)}` }).click();
    await expect(dialog.getByText("Sangat mirip")).toBeVisible(NAV);
    await page.screenshot({ path: "test-results/pemulihan/periksa.png" });
    await dialog.getByLabel(/^Hasil/).selectOption("sudah_ada");
    await dialog.getByLabel(/Nomor dokumen hasil/).fill("P.01");
    await dialog.getByRole("button", { name: "Simpan hasil" }).click();
    await expect.poll(() => kirim.at(-1)).toMatchObject({ aksi: "putuskan", nomor: N(2), putusan: "sudah_ada", hasilNomor: "P.01" });

    await main.getByRole("button", { name: "Isi jam pulih" }).click();
    await dialog.getByLabel(/Jam pulih/).fill("2026-12-23T11:00");
    await dialog.getByRole("button", { name: "Simpan jam pulih" }).click();
    await expect.poll(() => kirim.at(-1)).toMatchObject({ aksi: "pulih", id: 1, pulih: "2026-12-23T03:00:00.000Z" });
});

const SUSULAN = { id: "uji-000001", salesCode: "S-01", salesName: "SALES A", custCode: "C-01", custName: "PELANGGAN A", principle: "CABANG A", tanggal: "2026-12-22", sebab: "lewat_hari", status: "menunggu", kejadianPada: "2026-12-22T08:00:00.000Z",
    diterimaPada: "2026-12-23T00:30:00.000Z", dibuatOleh: "lain", dibuatNama: "SALES A", diputusNama: null, diputusPada: null, catatan: null, hasil: null, uangServer: null, kurang: [] as string[], uang: [{ fakturId: 11, nomor: "INV/2612/KN0001", nominal: 400_000 }],
    langkah: [{ jalur: "checkin", body: { lat: -5.1, lng: 119.4, waktuPerangkat: "2026-12-22T08:00:00.000Z" }, dibuatPada: "2026-12-22T08:00:00.000Z", keadaan: "baru" },
        { jalur: "ao-control", body: { status: "not_order", noOrderReasonCode: "R01", tagihan: { status: "tidak_tertagih", alasan: "LAINNYA" } }, dibuatPada: "2026-12-22T08:05:00.000Z", keadaan: "diganti" },
        { jalur: "ao-control", body: { status: "not_order", noOrderReasonCode: "R01", tagihan: { status: "tertagih", nominal: 400_000, cara: "tunai" } }, dibuatPada: "2026-12-22T08:10:00.000Z", keadaan: "baru" }] };
const FAKTUR = { fakturId: 11, nomor: "INV/2612/KN0001", nominal: 400_000, sisa: 100_000, pelunasan: [{ kunci: "11|P.01", nomor: "P.01", tanggal: "2026-12-22", nilai: 500_000, cara: "Transfer Bank" }, { kunci: "11|P.02", nomor: "P.02", tanggal: "2026-12-23", nilai: 400_000, cara: "Tunai" }] };
/** Layar Tindak lanjut SPV; `sv.mati` = pelunasan tidak terbaca dari Accurate. */
async function mockSpv(page: Page, baris: object, sv: { mati: boolean; putusan: Record<string, unknown> | null }) {
    await page.route("**/api/form-kontrol/**", (rt) => {
        const u = new URL(rt.request().url()), p = u.pathname.replace("/api/form-kontrol/", "");
        if (p === "my-scope") return rt.fulfill(json({ role: "admin", salesCode: null, salesName: null, spvName: null, allowedSalesCodes: null, principles: ["CABANG A"] }));
        if (p === "susulan") {
            if (rt.request().method() === "POST") { sv.putusan = rt.request().postDataJSON(); return rt.fulfill(json({ success: true, status: "disahkan", hasil: [] })); }
            if (u.searchParams.get("pelunasan")) return rt.fulfill(sv.mati ? json({ kode: "NOTA_TIDAK_TERBACA", error: "Pelunasan nota ini tidak terbaca dari Accurate." }, 503) : json({ faktur: [FAKTUR] }));
            return rt.fulfill(json({ rows: [baris], bolehPutus: true, saya: "saya" }));
        }
        return rt.fulfill(json({ rows: [] }));
    });
    await page.goto("/form-kontrol?tab=tindak-lanjut", NAV);
    return page.getByRole("list", { name: "Kunjungan susulan" });
}
test("SPV: mengesahkan uang = memilih pelunasan yang berasal dari uang itu; Accurate mati = belum bisa disahkan", async ({ page }) => {
    const sv = { mati: true, putusan: null as Record<string, unknown> | null };
    await page.setViewportSize({ width: 390, height: 844 });
    const daftar = await mockSpv(page, SUSULAN, sv);
    await expect(daftar.getByText(/Nota INV\/2612\/KN0001: diterima/)).toBeVisible(NAV);
    await expect(daftar.getByText("Diganti kiriman sesudahnya.")).toHaveCount(1);
    await page.screenshot({ path: "test-results/pemulihan/susulan-spv.png", fullPage: true });
    await daftar.getByRole("button", { name: "Setujui kunjungan PELANGGAN A" }).click();
    const dialog = page.getByRole("dialog"), sahkan = dialog.getByRole("button", { name: "Setujui", exact: true });
    await expect(dialog.getByText("Pelunasan belum terbaca.")).toBeVisible();
    await expect(sahkan).toBeDisabled();
    sv.mati = false;
    await dialog.getByRole("button", { name: "Coba lagi" }).click();
    await expect(dialog.getByText(/Dicatat menunggu posting Incaso: Rp.?400\.000/)).toBeVisible();
    await dialog.getByLabel(/P\.02/).check();
    await expect(dialog.getByText(/Dicatat menunggu posting Incaso: Rp.?0\./)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: "test-results/pemulihan/susulan-pilih-pelunasan-390.png" });
    await sahkan.click();
    await expect.poll(() => sv.putusan).toMatchObject({ id: "uji-000001", putusan: "disahkan", tanpaTagih: false, versi: SUSULAN.diterimaPada, pelunasan: { dilihat: ["11|P.01", "11|P.02"], milik: ["11|P.02"] } });
});
test("SPV: bukti kehadiran kurang = alasan wajib sebelum mengesahkan", async ({ page }) => {
    const sv = { mati: false, putusan: null as Record<string, unknown> | null };
    const daftar = await mockSpv(page, { ...SUSULAN, uang: [], kurang: ["foto check-in tidak ada"] }, sv);
    await expect(daftar.getByText("Bukti kurang: foto check-in tidak ada. Tulis alasan bila tetap disetujui.")).toBeVisible(NAV);
    await expect(daftar.getByRole("button", { name: /Setujui tanpa uang/ })).toHaveCount(0);
    await daftar.getByRole("button", { name: "Setujui kunjungan PELANGGAN A" }).click();
    const dialog = page.getByRole("dialog"), sahkan = dialog.getByRole("button", { name: "Setujui", exact: true });
    await expect(sahkan).toBeDisabled();
    await dialog.getByLabel("Alasan").fill("dikonfirmasi pemilik toko");
    await sahkan.click();
    await expect.poll(() => sv.putusan).toMatchObject({ putusan: "disahkan", catatan: "dikonfirmasi pemilik toko", pelunasan: null });
});

test("Menu profil: Cara manual membawa halaman asal", async ({ page }) => {
    await mock(page, { isi: false, periksa: false, kelola: false });
    await page.goto("/pemulihan", NAV);
    await expect(page.locator('a.fi-menu-item[href="/pemulihan?dari=%2Fpemulihan"]')).toHaveCount(1, NAV);
});
