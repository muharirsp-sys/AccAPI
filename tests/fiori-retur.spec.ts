/*
 * Tujuan: pusat retur (/retur, Q1076-Q1079, Q106) dan kartu pengiriman di kunjungan Sales: putusan wajib menunjuk faktur asal atau alasan, terbit SRB, periksa gudang yang tidak cocok
 *   butuh keterangan, nomor retur Accurate dengan keputusan atas selisih, penolakan server tetap di dialog, tombol menurut izin, dan ponsel.
 * Caller: Playwright lokal (LOCAL_AUTH_BYPASS=true). Dependensi: /api/retur dan /api/form-kontrol/* di-mock (tanpa DB, tanpa Accurate). Data contoh generik. Side Effects: tangkapan di test-results/.
 */
import { expect, test, type Page } from "@playwright/test";

const json = (body: unknown, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) });
const NAV = { timeout: 60_000 } as const, H = "2026-10-06", PADA = "2026-10-06T01:30:00.000Z";
const minta = (id: string, nama: string, o: object = {}) => ({ id, salesCode: "S-01", custCode: "C-AA01", custName: "TOKO SATU", principle: "DIVISI A", tanggal: "2026-10-05", kodeBarang: `BRG-${id}`, namaBarang: nama, satuan: "PCS", jumlah: 6, kondisi: "rusak", keterangan: "Dus penyok", batch: null,
    kedaluwarsa: null, fotoUrl: "/api/uploads/form-kontrol/a.jpg", kandidatFaktur: [], status: "diajukan", jumlahDisetujui: null, catatanPutusan: null, fakturAsal: null, ...o });
const ambil = (id: number, o: object = {}) => ({ id, jumlah: 6, kondisi: "sesuai", catatan: null, foto: "a.jpg", nama: "DRIVER A", pada: PADA, perjalananId: 7, periksaHasil: null, periksaJumlah: null, periksaCatatan: null, periksaNama: null, periksaPada: null, ...o });
const srb = (id: number, toko: string, isiAmbil: object[], o: object = {}) => ({ id, nomor: `SRB/2610/0000${id}`, custCode: "C-AA02", customerNo: "C-AA02-AB", toko, principle: "DIVISI A", salesCode: "S-01", berlakuSampai: "2026-10-20", status: "terbit", alasan: null, perjalananId: null, driver: null, returAccurate: null,
    dibuatNama: "ADMIN A", dibuatPada: PADA, baris: [{ returId: `r${id}`, kode: "BRG-9", nama: "SAMPO CONTOH 170 ML", satuan: "PCS", kondisi: "rusak", jumlahDisetujui: 6, fakturAsal: "INV/2609/AB9", ambil: isiAmbil }], ...o });
const KURANG = ambil(3, { periksaHasil: "kurang", periksaJumlah: 5, periksaCatatan: "Satu botol tidak ada", periksaNama: "GUDANG A", periksaPada: PADA });
const DATA = { ok: true, hariIni: H, boleh: { admin: true, gudang: true }, antrean: [minta("a", "SABUN CONTOH 80 G"), minta("b", "KECAP CONTOH 135 ML", { status: "sebagian", jumlahDisetujui: 4, fakturAsal: "INV/2609/AB1" }),
    minta("c", "SAMPO CONTOH", { status: "disetujui", jumlahDisetujui: 5, diputusOleh: "sistem", custCode: "C-AA02", custName: "TOKO DUA" })],
    srb: [srb(1, "TOKO DUA", [], { berlakuSampai: "2026-10-01" }), srb(2, "TOKO TIGA", [ambil(2)], { perjalananId: 7, driver: "DRIVER A" }), srb(3, "TOKO EMPAT", [KURANG], { status: "selesai" }), srb(4, "TOKO LIMA", [ambil(4, { periksaHasil: "sesuai", periksaJumlah: 6, periksaPada: PADA })], { status: "selesai", returAccurate: "RJN/2610/AB1" })] };
const TELUSUR = { ok: true, nama: ["SABUN CONTOH 80 G", "SABUN CONTOH LAMA 80 G"], toko: [], belumTerbaca: 2, faktur: [{ nomor: "INV/2609/AB1", tanggal: "2026-09-10", customerNo: "C-AA01-AB", divisi: "DIVISI A", nama: "SABUN CONTOH LAMA 80 G", satuan: "PCS", jumlah: 24, diretur: 2 }],
    retur: [{ nomor: "RJN/2609/AB3", tanggal: "2026-09-20", divisi: "DIVISI A" }], permintaan: [{ tanggal: "2026-08-01", jumlah: 3, satuan: "PCS", status: "ditolak", nomor: null }] };

async function pasang(page: Page, data: () => object = () => DATA, post?: (b: Record<string, unknown>) => { status: number; body: object }) {
    const kirim: Record<string, unknown>[] = [];
    await page.route((u) => u.pathname === "/api/retur", (r) => {
        if (r.request().method() === "POST") { const b = r.request().postDataJSON() as Record<string, unknown>; kirim.push(b); const h = post?.(b) ?? { status: 200, body: { ok: true, id: 1, nomor: "SRB/2610/00009", selesai: true } }; return r.fulfill(json(h.body, h.status)); }
        const q = new URL(r.request().url()).searchParams;
        return r.fulfill(json(q.has("telusur") ? TELUSUR : q.has("jumlah") ? { ok: true, jumlah: 0 } : data()));
    });
    await page.route((u) => u.pathname === "/api/form-kontrol/retur", (r) => { kirim.push(r.request().postDataJSON()); return r.fulfill(json({ success: true, id: "a" })); });
    return kirim;
}
const menyamping = (page: Page) => page.evaluate(() => { const m = document.querySelector("main"); return Math.max(document.documentElement.scrollWidth - document.documentElement.clientWidth, m ? m.scrollWidth - m.clientWidth - 1 : 0); });
const potret = (page: Page, nama: string) => page.screenshot({ path: `test-results/retur/${nama}.png`, fullPage: true });
test.beforeEach(async ({ page }) => { await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" }); });

test("putusan menunjuk faktur asal atau alasan, lalu SRB terbit", async ({ page }) => {
    const kirim = await pasang(page);
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto("/retur", NAV);
    const main = page.locator("main");
    await expect(main.getByRole("table", { name: "Menunggu putusan Admin" })).toContainText("SABUN CONTOH 80 G", NAV);
    await potret(page, "permintaan");
    await main.getByRole("button", { name: "Putuskan retur SABUN CONTOH 80 G TOKO SATU" }).click();
    const dialog = page.getByRole("dialog"), setuju = dialog.getByRole("button", { name: "Setujui retur" });
    await expect(dialog).toContainText("RJN/2609/AB3"); await expect(dialog).toContainText("Barang di dalamnya belum bisa dilihat di sini"); await expect(dialog).toContainText("3 PCS, ditolak"); await expect(dialog).toContainText("2 faktur toko ini belum terbaca");
    await expect(dialog).toContainText("24 PCS, sudah diretur 2, tertulis SABUN CONTOH LAMA 80 G");
    await expect(setuju).toBeDisabled();
    await dialog.getByRole("radio", { name: /Tanpa faktur asal/ }).check(); await expect(setuju).toBeDisabled();
    await dialog.getByRole("radio", { name: /INV\/2609\/AB1/ }).check(); await dialog.getByLabel(/Jumlah disetujui/).fill("4");
    await potret(page, "putusan");
    await setuju.click();
    await expect(dialog).toHaveCount(0);
    expect(kirim.at(-1)).toEqual({ id: "a", putusan: "sebagian", jumlah: 4, catatan: "", fakturAsal: "INV/2609/AB1" });
    await main.getByRole("button", { name: "Terbitkan SRB TOKO SATU" }).click();
    await expect(dialog).toContainText("KECAP CONTOH 135 ML: 4 PCS");
    await expect(dialog.getByLabel(/Berlaku sampai/)).toHaveValue("2026-10-20");
    await dialog.getByLabel(/Berlaku sampai/).fill("2027-06-01"); await expect(dialog.getByRole("button", { name: "Terbitkan SRB" })).toBeDisabled();
    await dialog.getByLabel(/Berlaku sampai/).fill("2026-10-25"); await dialog.getByRole("button", { name: "Terbitkan SRB" }).click();
    await expect(main.getByText("SRB/2610/00009 terbit.", { exact: false })).toBeVisible();
    expect(kirim.at(-1)).toEqual({ aksi: "terbit", retur: ["b"], sampai: "2026-10-25" });
    // Yang disetujui dari hitungan faktur masih bisa ditolak Admin sebelum SRB-nya terbit.
    await expect(main.getByRole("button", { name: /^Tolak retur/ })).toHaveCount(1);
    await potret(page, "belum-srb");
    await main.getByRole("button", { name: "Tolak retur SAMPO CONTOH TOKO DUA" }).click();
    await dialog.getByLabel(/Alasan penolakan/).fill("Barang bukan dari kita"); await dialog.getByRole("button", { name: "Tolak retur" }).click();
    await expect(main.getByText("Retur SAMPO CONTOH ditolak.", { exact: false })).toBeVisible();
    expect(kirim.at(-1)).toEqual({ id: "c", putusan: "ditolak", catatan: "Barang bukan dari kita" });
});

test("SRB lewat masa, periksa gudang yang tidak cocok, lalu nomor retur Accurate", async ({ page }) => {
    let tolak = true;
    const kirim = await pasang(page, undefined, (b) => (b.aksi === "catat_accurate" && tolak ? { status: 409, body: { ok: false, kode: "RETUR_BEDA", error: "Nomor RJN/2610/AB7 bukan milik toko dan divisi SRB ini." } } : { status: 200, body: { ok: true, id: 1, selesai: true } }));
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto("/retur?bagian=srb", NAV);
    const main = page.locator("main"), jalan = main.getByRole("table", { name: "SRB berjalan" }), dialog = page.getByRole("dialog");
    await expect(jalan).toContainText("Lewat 01/10/2026", NAV);
    await expect(jalan.getByRole("button", { name: "Batalkan SRB/2610/00001" })).toBeVisible();
    await expect(jalan.getByRole("button", { name: "Tutup sisa SRB/2610/00002" })).toBeVisible(); // sudah ada yang diambil: tidak bisa dibatalkan
    await potret(page, "srb");
    await main.getByRole("button", { name: /^Periksa gudang/ }).click();
    await expect(page).toHaveURL(/\?bagian=periksa$/);
    await main.getByRole("button", { name: /^Periksa SAMPO/ }).click();
    const simpan = dialog.getByRole("button", { name: "Simpan hasil periksa" });
    await dialog.getByLabel(/Jumlah yang dihitung/).fill("5"); await expect(simpan).toBeDisabled(); // sesuai tetapi jumlahnya beda
    await dialog.getByLabel("Hasil").selectOption("kurang"); await expect(simpan).toBeDisabled();
    await dialog.getByLabel(/Apa yang berbeda/).fill("Satu botol tidak ada"); await potret(page, "periksa"); await simpan.click();
    await expect(dialog).toHaveCount(0);
    expect(kirim.at(-1)).toEqual({ aksi: "periksa", id: 2, hasil: "kurang", jumlah: 5, catatan: "Satu botol tidak ada" });
    await main.getByRole("button", { name: /^Catat di Accurate/ }).click();
    await expect(main.getByRole("table", { name: "Barang di gudang, belum tercatat" })).toContainText("jumlah kurang, dihitung 5 dari 6");
    await potret(page, "accurate");
    await main.getByRole("button", { name: "Catat nomor retur SRB/2610/00003" }).click();
    const catat = dialog.getByRole("button", { name: "Simpan nomor" });
    await dialog.getByLabel(/Nomor retur di Accurate/).fill("rjn/2610/ab7"); await expect(catat).toBeDisabled();
    await dialog.getByLabel(/Keputusan atas selisih/).fill("Dicatat 5, sisanya ditagih ke driver"); await catat.click();
    await expect(dialog).toContainText("bukan milik toko dan divisi SRB ini");
    tolak = false; await catat.click(); await expect(dialog).toHaveCount(0);
    expect(kirim.at(-1)).toEqual({ aksi: "catat_accurate", id: 3, nomor: "rjn/2610/ab7", keputusan: "Dicatat 5, sisanya ditagih ke driver" });
    await main.getByRole("button", { name: /^Selesai/ }).click();
    await expect(main.getByRole("table", { name: "Selesai, 30 hari terakhir" })).toContainText("RJN/2610/AB1");
});

test("gudang hanya memeriksa; ponsel gelap tidak melebar", async ({ page }) => {
    await pasang(page, () => ({ ...DATA, boleh: { admin: false, gudang: true }, antrean: [] }));
    await page.setViewportSize({ width: 390, height: 844 }); await page.emulateMedia({ colorScheme: "dark" });
    await page.goto("/retur", NAV);
    const main = page.locator("main");
    await expect(main.getByRole("button", { name: /^Periksa SAMPO/ }).filter({ visible: true })).toHaveCount(1, NAV); // bagian awal gudang = periksa
    expect(await menyamping(page)).toBeLessThanOrEqual(0); await potret(page, "gudang-ponsel");
    for (const b of [/^Permintaan/, /^SRB berjalan/, /^Catat di Accurate/, /^Selesai/]) {
        await main.getByRole("button", { name: b }).click();
        await expect(main.getByRole("button", { name: /Putuskan|Terbitkan|Batalkan|Tutup sisa|Perpanjang|Catat nomor/ })).toHaveCount(0);
        expect(await menyamping(page)).toBeLessThanOrEqual(0);
    }
});
