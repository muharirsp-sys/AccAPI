/*
 * Tujuan: layar pengiriman (Q174-Q190): daftar dan rincian perjalanan petugas, muat faktur, hitung barang kembali, penutupan yang masih tertahan, serah terima uang, dan layar ponsel driver
 *   (hasil sebagian dengan foto, tanpa sinyal tersimpan lalu terkirim, laporan ditolak server tidak hilang).
 * Caller: Playwright lokal (LOCAL_AUTH_BYPASS=true). Dependensi: /api/pengiriman/* di-mock page.route (tanpa DB, tanpa Accurate). Data contoh generik. Side Effects: tangkapan di test-results/.
 */
import { expect, test, type Page } from "@playwright/test";

const json = (body: unknown, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) });
const NAV = { timeout: 60_000 } as const, H = "2026-10-06", PADA = "2026-10-06T01:30:00.000Z";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const SEMUA = ["pengiriman.lihat", "pengiriman.atur", "pengiriman.gudang", "kasir.catat", "pelunasan.kirim"];
const barang = (baris: number, nama: string, dikirim: number, o: object = {}) => ({ baris, kode: `BRG-${baris}`, nama, satuan: "PCS", dikirim, diterima: null, alasan: null, fisik: null, ...o });
const nota = (id: number, toko: string, o: object = {}) => ({ id, perjalananId: 7, fakturId: id, nomor: `INV/2610/AB${id}`, tanggalFaktur: "2026-10-05", customerNo: `C-AA0${id}-AB`, toko, alamat: `Jalan Contoh ${id}`, area: "UTARA", divisi: "DIVISI A", nilai: 1250000, batas: "2026-10-07", cod: false, aktif: true,
    hasil: "menunggu", alasan: null, catatan: null, penerima: null, foto: null, lat: null, lng: null, tibaPada: null, kejadianPada: null, masukPada: null, dicatatOleh: null, dicatatNama: null, kiriman: null, nota: "dibawa", notaCatatan: null, notaKembaliOleh: null, notaKembaliNama: null, notaKembaliPada: null,
    incasoOleh: null, incasoNama: null, incasoPada: null, codNominal: null, codMetode: null, codKasirOleh: null, codKasirNama: null, codKasirPada: null, tindakCatatan: null, tindakNama: null, tindakPada: null, barang: [barang(1, "SABUN CONTOH 80 G", 24), barang(2, "KECAP CONTOH 135 ML", 12)], titik: null, ...o });
const SRB = { id: 3, nomor: "SRB/2610/00003", toko: "TOKO DUA", customerNo: "C-AA02-AB", principle: "DIVISI A", berlakuSampai: "2026-10-20", status: "terbit", belumDiambil: true, baris: [{ returId: "r1", nama: "SAMPO CONTOH 170 ML", kode: "BRG-9", satuan: "PCS", disetujui: 6, diambil: 0, kondisi: "rusak", belumDiperiksa: 0 }] };
const rinci = (o: object = {}) => ({ ok: true, id: 7, tanggal: H, status: "disusun", plat: "ZZ 1234 AA", jenis: "Mobil boks", kapasitasKg: 1000, kendaraanId: 1, driverId: "u-drv", driverNama: "DRIVER A", kernet: "", dibuatNama: "PETUGAS A", berangkatPada: null, kembaliPada: null, ditutupPada: null, ditutupNama: null,
    pengecualian: null, nota: [nota(1, "TOKO SATU"), nota(2, "TOKO DUA")], srb: [SRB], halangan: [], riwayat: [{ aksi: "susun", oleh: "PETUGAS A", pada: PADA, isi: null }], ...o });
const ringkas = (id: number, status: string, o: object = {}) => ({ id, tanggal: H, status, plat: "ZZ 1234 AA", driver: "DRIVER A", nota: 12, nilai: 18500000, diterima: 0, sebagian: 0, gagal: 0, area: ["UTARA"], lewatBatas: 0, srb: 1, pengecualian: false, ...o });
const daftar = (id: number, o: object = {}) => ({ id, perjalananId: 7, nomor: `INV/2610/AB${id}`, toko: `TOKO ${id}`, customerNo: `C-AA0${id}-AB`, divisi: "DIVISI A", area: "UTARA", nilai: 1250000, tanggalFaktur: "2026-10-05", batas: "2026-10-07", driver: "DRIVER A", plat: "ZZ 1234 AA", pada: PADA, ...o });

type Opsi = { kendaraan?: object[]; izin?: string[]; rincian?: () => object; jalan?: () => object[]; post?: (b: Record<string, unknown>) => { status: number; body: object } };
async function pasang(page: Page, o: Opsi = {}) {
    const kirim: Record<string, unknown>[] = [];
    await page.route((u) => u.pathname === "/api/pengiriman", (r) => {
        if (r.request().method() === "POST") { const b = r.request().postDataJSON() as Record<string, unknown>; kirim.push(b); const h = o.post?.(b) ?? { status: 200, body: { ok: true, id: 7, ditambah: 1, srb: 0 } }; return r.fulfill(json(h.body, h.status)); }
        const q = new URL(r.request().url()).searchParams;
        if (q.has("jumlah")) return r.fulfill(json({ ok: true, jumlah: 0, jalan: 0 }));
        if (q.has("jalan")) return r.fulfill(json({ ok: true, hariIni: H, saya: "u-drv", dibaca: PADA, perjalanan: o.jalan?.() ?? [] }));
        if (q.has("id")) return r.fulfill(json(o.rincian?.() ?? rinci()));
        if (q.has("faktur")) return r.fulfill(json({ ok: true, faktur: [{ id: 11, nomor: "INV/2610/AB11", tanggal: H, customerNo: "C-AA11-AB", toko: "TOKO SEBELAS", alamat: "Jalan Contoh 11", area: "UTARA", divisi: "DIVISI A", nilai: 900000, barang: 3, keadaan: "bebas", perjalananId: null, driver: null, hasil: null },
            { id: 12, nomor: "INV/2610/AB12", tanggal: H, customerNo: "C-AA12-AB", toko: "TOKO DUA BELAS", alamat: "", area: "SELATAN", divisi: "DIVISI B", nilai: 400000, barang: null, keadaan: "terpakai", perjalananId: 6, driver: "DRIVER B", hasil: "menunggu" }] }));
        const bagian = q.get("bagian");
        if (bagian === "susun") return r.fulfill(json({ ok: true, driver: [{ id: "u-drv", nama: "DRIVER A" }], kendaraan: o.kendaraan ?? [{ id: 1, plat: "ZZ 1234 AA", jenis: "Mobil boks", kapasitasKg: "1000.0", driverId: "u-drv", keterangan: null, aktif: true }] }));
        if (bagian === "tindak") return r.fulfill(json({ ok: true, tindak: [daftar(1, { hasil: "sebagian", alasan: null, catatan: "Dus basah", barang: [{ nama: "SABUN CONTOH 80 G", satuan: "PCS", dikirim: 24, diterima: 20, alasan: "rusak" }] }), daftar(2, { hasil: "gagal", alasan: "toko_tutup", catatan: null, barang: [] })] }));
        if (bagian === "uang") return r.fulfill(json({ ok: true, uang: [daftar(3, { nota: "kembali", notaCatatan: null, codNominal: 750000, codMetode: "tunai", untuk: "kasir" }), daftar(3, { nota: "kembali", notaCatatan: null, codNominal: 750000, codMetode: "tunai", untuk: "incaso" }), daftar(4, { nota: "ditahan_toko", notaCatatan: "Menunggu pemilik", codNominal: null, codMetode: null, untuk: "pantau" })] }));
        return r.fulfill(json({ ok: true, izin: o.izin ?? SEMUA, hariIni: H, perjalanan: [ringkas(7, "berangkat", { diterima: 5, sebagian: 1, gagal: 1, lewatBatas: 2 }), ringkas(8, "disusun"), ringkas(5, "ditutup", { tanggal: "2026-10-03", diterima: 12, pengecualian: true })] }));
    });
    return kirim;
}
const menyamping = (page: Page) => page.evaluate(() => { const m = document.querySelector("main"); return Math.max(document.documentElement.scrollWidth - document.documentElement.clientWidth, m ? m.scrollWidth - m.clientWidth - 1 : 0); });
const potret = (page: Page, nama: string) => page.screenshot({ path: `test-results/pengiriman/${nama}.png`, fullPage: true });
test.beforeEach(async ({ page }) => { await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" }); });

test("petugas: daftar perjalanan, tindak lanjut, uang COD diterima Kasir, dan bagian menurut izin", async ({ page }) => {
    const kirim = await pasang(page);
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto("/pengiriman", NAV);
    const main = page.locator("main"), belum = main.getByRole("table", { name: "Belum selesai" });
    await expect(belum.getByRole("row").nth(1)).toContainText("7 dari 12 nota ada hasil, 1 sebagian, 1 gagal", NAV);
    await expect(belum).toContainText("2 nota lewat batas kirim");
    await expect(main.getByRole("table", { name: "Selesai, 7 hari terakhir" })).toContainText("Ditutup dengan pengecualian");
    await potret(page, "daftar");
    await main.getByRole("button", { name: "Tindak lanjut" }).click();
    await expect(page).toHaveURL(/\?bagian=tindak$/);
    await expect(main.getByRole("table", { name: "Perlu diurus" })).toContainText("SABUN CONTOH 80 G: diterima 20 dari 24");
    await expect(main.getByRole("table", { name: "Perlu diurus" })).toContainText("Toko tutup");
    await potret(page, "tindak");
    await main.getByRole("button", { name: "Tandai selesai diurus INV/2610/AB2" }).click();
    const urus = page.getByRole("dialog");
    await expect(urus.getByRole("button", { name: "Tandai sudah diurus" })).toBeDisabled();
    await urus.getByRole("textbox").fill("Dikirim ulang besok pagi");
    await urus.getByRole("button", { name: "Tandai sudah diurus" }).click();
    await expect(urus).toHaveCount(0);
    expect(kirim.at(-1)).toMatchObject({ aksi: "tindak", id: 2, catatan: "Dikirim ulang besok pagi" });
    await main.getByRole("button", { name: "Nota dan uang" }).click();
    await expect(main.getByRole("table", { name: "Nota asli belum kembali" })).toContainText("Menunggu pemilik");
    await main.getByRole("table", { name: "Uang COD menunggu Kasir" }).getByRole("checkbox").nth(1).check();
    await potret(page, "serah");
    await main.getByRole("button", { name: "Terima uang (1)" }).click();
    await expect(page.getByRole("dialog")).toContainText("Rp 750.000");
    await page.getByRole("dialog").getByRole("button", { name: "Terima uang" }).click();
    await expect(main.getByText("Uang Rp 750.000 dari 1 nota sudah diterima.")).toBeVisible();
    expect(kirim.at(-1)).toMatchObject({ aksi: "terima_kasir", nota: [3] });
});

test("kendaraan yang ditahan Urusan Umum: tidak bisa dipilih maupun diberangkatkan", async ({ page }) => {
    const mobil = { jenis: "Mobil boks", kapasitasKg: "1000.0", driverId: "u-drv", keterangan: null, aktif: true }, sebab = "Kendaraan ZZ 1234 AA sedang diperbaiki (RK-2026-002).", jalan = (siap: object | null) => ({ id: 7, tanggal: H, status: "disusun", plat: "ZZ 1234 AA", kernet: "", berangkatPada: null, kembaliPada: null, nota: [nota(1, "TOKO SATU")], srb: [], siap });
    await pasang(page, { kendaraan: [{ ...mobil, id: 1, plat: "ZZ 1234 AA", halangan: sebab, cek: null, terdaftar: true }, { ...mobil, id: 2, plat: "ZZ 9 BB", halangan: null, cek: H, terdaftar: true }], jalan: () => [jalan({ halangan: sebab, cek: H })] }); await page.setViewportSize({ width: 1366, height: 900 }); await page.goto("/pengiriman?bagian=kendaraan", NAV);
    const main = page.locator("main"), dialog = page.getByRole("dialog"), berangkat = main.getByRole("button", { name: "Berangkat", exact: true }); await expect(main.getByText(sebab).filter({ visible: true })).toBeVisible(NAV); await expect(main.getByText("Belum boleh dipakai").filter({ visible: true })).toBeVisible(); await expect(main.getByText(/^Diperiksa /).filter({ visible: true })).toBeVisible(); await potret(page, "kendaraan-ditahan");
    await page.goto("/pengiriman", NAV); await main.getByRole("button", { name: "Susun perjalanan" }).first().click(NAV); await dialog.getByLabel(/^Kendaraan/).selectOption("1"); await expect(dialog.getByText(`${sebab} Pilih kendaraan lain.`)).toBeVisible(); await expect(dialog.getByRole("button", { name: "Lanjut pilih faktur" })).toHaveAttribute("aria-disabled", "true"); await dialog.getByLabel(/^Kendaraan/).selectOption("2"); await expect(dialog.getByText(sebab)).toHaveCount(0);
    await page.setViewportSize({ width: 344, height: 780 }); await page.goto("/pengiriman/jalan", NAV); await expect(main.getByText(sebab)).toBeVisible(NAV); await expect(berangkat).toHaveAttribute("aria-disabled", "true"); expect(await menyamping(page)).toBeLessThanOrEqual(1); await potret(page, "jalan-ditahan");
    await page.unrouteAll(); await pasang(page, { jalan: () => [jalan({ halangan: null, cek: null })] }); await page.reload(NAV); await expect(main.getByRole("link", { name: "Periksa sebelum berangkat" })).toHaveAttribute("href", "/saya?bagian=barang", NAV); await expect(berangkat).not.toHaveAttribute("aria-disabled", "true");
});

test("Kasir hanya melihat nota dan uang, tanpa tautan ke rincian perjalanan", async ({ page }) => {
    await pasang(page, { izin: ["kasir.catat"] });
    await page.goto("/pengiriman", NAV);
    const main = page.locator("main");
    await expect(main.getByRole("table", { name: "Uang COD menunggu Kasir" })).toBeVisible(NAV);
    await expect(main.getByRole("group", { name: "Bagian" })).toHaveCount(0);
    await expect(main.getByRole("button", { name: "Susun perjalanan" })).toHaveCount(0);
    await expect(main.locator('a[href^="/pengiriman/"]')).toHaveCount(0);
    await expect(main.getByRole("button", { name: /Terima nota/ })).toHaveCount(0);
});

test("rincian: memuat faktur, faktur di perjalanan lain tidak ditawarkan, lalu yang menahan penutupan", async ({ page }) => {
    let isi: object = {};
    const kirim = await pasang(page, { rincian: () => rinci(isi) });
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto("/pengiriman/7", NAV);
    const main = page.locator("main");
    await expect(main.getByText("TOKO SATU").first()).toBeVisible(NAV);
    await potret(page, "rincian-disusun");
    await main.getByRole("button", { name: "Tambah faktur" }).click();
    const muat = main.getByRole("region", { name: "Pilih faktur yang dibawa" });
    await expect(muat.getByRole("table", { name: "Belum dimuat" })).toContainText("TOKO SEBELAS");
    await expect(muat.getByText("TOKO DUA BELAS")).toHaveCount(0); // sudah di perjalanan lain
    await muat.getByRole("button", { name: "Pilih semua (1)" }).click();
    await potret(page, "muat-faktur");
    await muat.getByRole("button", { name: /^Muat 1/ }).click();
    await expect(muat).toHaveCount(0);
    expect(kirim.at(-1)).toMatchObject({ aksi: "muat", id: 7, faktur: [11] });
    isi = { status: "kembali", berangkatPada: PADA, kembaliPada: "2026-10-06T08:00:00.000Z", srb: [SRB], halangan: [{ kunci: "ambil", label: "SRB belum ada catatan pengambilannya", jumlah: 1, contoh: ["SRB/2610/00003, TOKO DUA"] }, { kunci: "nota", label: "Nota asli belum kembali", jumlah: 1, contoh: ["INV/2610/AB1"] }],
        nota: [nota(1, "TOKO SATU", { hasil: "sebagian", penerima: "Ibu Contoh", kejadianPada: PADA, masukPada: PADA, dicatatNama: "DRIVER A", barang: [barang(1, "SABUN CONTOH 80 G", 24, { diterima: 20, alasan: "rusak" }), barang(2, "KECAP CONTOH 135 ML", 12, { diterima: 12 })] })] };
    await page.reload(NAV);
    await expect(main.getByText("Nota asli belum kembali").first()).toBeVisible(NAV);
    await potret(page, "rincian-kembali");
    await main.getByRole("button", { name: "SRB/2610/00003 tidak jadi diambil" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Ya, tidak diambil" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(kirim.at(-1)).toMatchObject({ aksi: "srb", id: 7, srbId: 3, pasang: false });
    await main.getByRole("button", { name: "Tutup perjalanan" }).click();
    const tutup = page.getByRole("dialog"), ya = tutup.getByRole("button", { name: /^Tutup dengan/ });
    await expect(ya).toBeDisabled();
    await tutup.getByLabel(/Penanggung jawab/).fill("PETUGAS A"); await tutup.getByLabel(/Alasan/).fill("Nota diambil besok pagi oleh driver");
    await ya.click(); await expect(tutup).toHaveCount(0);
    expect(kirim.at(-1)).toMatchObject({ aksi: "tutup", id: 7, kecuali: { penanggungJawab: "PETUGAS A", alasan: "Nota diambil besok pagi oleh driver" } });
});

const isiFoto = async (page: Page) => {
    const kamera = page.getByRole("dialog", { name: /^Bukti/ });
    await kamera.locator('input[type="file"]').setInputFiles({ name: "foto.png", mimeType: "image/png", buffer: PNG });
    await kamera.getByRole("button", { name: /Gunakan/ }).click();
};
const bukaHasil = async (page: Page, nomor: string, penerima: string) => {
    await page.locator("main").getByRole("button", { name: `Catat hasil ${nomor}` }).click();
    const dialog = page.getByRole("dialog", { name: new RegExp(nomor.replaceAll("/", "\\/")) });
    await dialog.getByText("Diterima semua").click();
    await dialog.getByLabel(/Nama penerima/).fill(penerima);
    await dialog.getByRole("button", { name: "Ambil foto" }).click();
    await isiFoto(page);
    return dialog;
};

test("driver di ponsel: tujuan berikutnya, hasil dengan foto, tersimpan tanpa sinyal lalu terkirim, dan penolakan server tidak menghapus laporan", async ({ page, context }) => {
    await context.grantPermissions(["geolocation"]); await context.setGeolocation({ latitude: -5.1, longitude: 119.4 });
    await page.setViewportSize({ width: 390, height: 844 });
    let hasil1 = "menunggu", mode: "putus" | "tolak" | "ok" = "putus"; const terkirim: string[] = [];
    await pasang(page, { jalan: () => [{ id: 7, tanggal: H, status: "berangkat", plat: "ZZ 1234 AA", kernet: "", berangkatPada: PADA, kembaliPada: null, nota: [nota(1, "TOKO SATU", { hasil: hasil1, cod: true }), nota(2, "TOKO DUA")], srb: [SRB] }] });
    await page.route("**/api/pengiriman/hasil", (r) => {
        if (mode === "putus") return r.abort("internetdisconnected");
        terkirim.push(r.request().postData() ?? "");
        if (mode === "tolak") return r.fulfill(json({ ok: false, kode: "SUDAH_ADA_HASIL", error: "Nota ini sudah dicatat oleh PETUGAS A." }, 409));
        hasil1 = "diterima"; return r.fulfill(json({ ok: true, id: 1, ulang: false }));
    });
    await page.goto("/pengiriman/jalan", NAV);
    const main = page.locator("main");
    await expect(main.getByRole("region", { name: "Tujuan berikutnya" })).toContainText("TOKO SATU", NAV);
    await expect(main.getByText("0 dari 2 toko selesai")).toBeVisible();
    await main.getByRole("button", { name: "Tiba di toko" }).click();
    await expect(main.getByText(/^Tiba \d/)).toBeVisible();
    await potret(page, "driver");
    expect(await menyamping(page)).toBeLessThanOrEqual(0);
    const dialog = await bukaHasil(page, "INV/2610/AB1", "Ibu Contoh");
    await expect(dialog.getByRole("button", { name: /Simpan/ })).toBeDisabled(); // uang COD belum diisi
    await dialog.getByLabel(/Uang yang diterima/).fill("750000");
    await potret(page, "driver-hasil");
    await dialog.getByRole("button", { name: /Simpan/ }).click();
    await expect(dialog).toHaveCount(0, NAV);
    await expect(main.getByText("1 laporan tersimpan di ponsel.")).toBeVisible();
    await expect(main.getByRole("region", { name: "Tujuan berikutnya" })).toContainText("TOKO DUA");
    await potret(page, "driver-luring");
    mode = "ok";
    await main.getByRole("button", { name: "Kirim sekarang" }).click();
    await expect(main.getByText("1 laporan tersimpan di ponsel.")).toHaveCount(0);
    expect(terkirim).toHaveLength(1);
    expect(terkirim[0]).toContain('"penerima":"Ibu Contoh"'); expect(terkirim[0]).toContain('"nominal":750000'); expect(terkirim[0]).toContain('name="foto"');
    mode = "tolak";
    const kedua = await bukaHasil(page, "INV/2610/AB2", "Bapak Contoh");
    await kedua.getByRole("button", { name: /Simpan/ }).click();
    const ditolak = main.getByRole("region", { name: "Perlu diperiksa" });
    await expect(ditolak).toContainText("Nota ini sudah dicatat oleh PETUGAS A.", NAV);
    await potret(page, "driver-ditolak");
    await ditolak.getByRole("button", { name: "Buang laporan" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Buang laporan" }).click();
    await expect(ditolak).toHaveCount(0);
});

test("antrean driver: satu laporan yang membuat server galat tidak menahan laporan sesudahnya", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    let luring = true; const masuk: number[] = [];
    await pasang(page, { jalan: () => [{ id: 7, tanggal: H, status: "berangkat", plat: "ZZ 1234 AA", kernet: "", berangkatPada: PADA, kembaliPada: null, nota: [nota(1, "TOKO SATU"), nota(2, "TOKO DUA")], srb: [] }] });
    await page.route("**/api/pengiriman/hasil", (r) => {
        if (luring) return r.abort("internetdisconnected");
        const id = Number(/"notaId":(\d+)/.exec(r.request().postData() ?? "")?.[1]);
        if (id === 1) return r.fulfill(json({ ok: false, kode: "GAGAL", error: "Belum tersimpan. Coba lagi." }, 500));
        masuk.push(id); return r.fulfill(json({ ok: true, id, ulang: false }));
    });
    await page.goto("/pengiriman/jalan", NAV);
    const main = page.locator("main");
    for (const [i, n] of ["INV/2610/AB1", "INV/2610/AB2"].entries()) {
        await expect(main.getByRole("region", { name: "Tujuan berikutnya" })).toContainText(n, NAV);
        const d = await bukaHasil(page, n, "Ibu Contoh");
        await d.getByRole("button", { name: /Simpan/ }).click();
        await expect(d).toHaveCount(0, NAV);
        await expect(main.getByText(`${i + 1} laporan tersimpan di ponsel.`)).toBeVisible();
    }
    luring = false;
    await main.getByRole("button", { name: "Kirim sekarang" }).click();
    await expect(main.getByText("1 laporan tersimpan di ponsel.")).toBeVisible(NAV);
    expect(masuk).toEqual([2]);
});

test("ponsel dan gelap: daftar petugas dan rincian tidak melebar; galat menyebut jalan keluar", async ({ page }) => {
    await pasang(page);
    await page.setViewportSize({ width: 390, height: 844 }); await page.emulateMedia({ colorScheme: "dark" });
    await page.goto("/pengiriman", NAV);
    await expect(page.locator("main").getByText("2 nota lewat batas kirim").filter({ visible: true })).toBeVisible(NAV);
    expect(await menyamping(page)).toBeLessThanOrEqual(0); await potret(page, "daftar-ponsel");
    await page.goto("/pengiriman/7", NAV);
    await expect(page.locator("main").getByText("TOKO SATU").filter({ visible: true }).first()).toBeVisible(NAV);
    expect(await menyamping(page)).toBeLessThanOrEqual(0); await potret(page, "rincian-ponsel");
    await page.goto("/pengiriman?bagian=serah", NAV);
    await page.locator("main").getByRole("checkbox", { name: "Pilih INV/2610/AB3 TOKO 3" }).filter({ visible: true }).first().check(); // ponsel punya kotak centang sendiri
    await expect(page.locator("main").getByRole("button", { name: "Terima uang (1)" })).toBeEnabled();
    expect(await menyamping(page)).toBeLessThanOrEqual(0); await potret(page, "serah-ponsel");
    await page.unroute((u) => u.pathname === "/api/pengiriman");
    await page.route((u) => u.pathname === "/api/pengiriman", (r) => r.fulfill(json({ ok: false, error: "Data pengiriman gagal dibaca." }, 500)));
    await page.goto("/pengiriman/jalan", NAV);
    await expect(page.locator("main").getByText("Perjalanan belum bisa ditampilkan")).toBeVisible(NAV);
    await expect(page.locator("main").getByRole("button", { name: /Coba lagi|Muat ulang/ })).toBeVisible();
});
