/*
 * Tujuan: layar Toko NKA (owner Q1154): yang perlu ditindaklanjuti di atas, pengesahan hubungan, urusan sampai disetujui, listing dari peluang, daftar outlet sekaligus, dan cek outlet dari ponsel dengan foto dan lokasi.
 * Caller: Playwright lokal (LOCAL_AUTH_BYPASS=true). Dependensi: /api/nka di-mock page.route (tanpa DB, tanpa Accurate). Data contoh generik.
 * Side Effects: tangkapan di test-results/nka.
 */
import { expect, test, type Page } from "@playwright/test";
import type { BarisAkun, RincianAkun, Titik, Urusan } from "../lib/nka/db";

const json = (body: unknown, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) }), NAV = { timeout: 60_000 } as const;
const U = (n: number) => `11111111-2222-4333-8444-55555555555${n}`, UUID = expect.stringMatching(/^[0-9a-f-]{36}$/), PADA = "2026-12-24T01:30:00.000Z";
const hari = (n: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(new Date(Date.now() + n * 86_400_000));
const nol = { outlet: 0, gudang: 0, belumCek: 0, temuan: 0, urusan: 0, urusanLewat: 0, kontrakHabis: 0, hubunganMenunggu: 0, tanpaFaktur: 0, listingBelum: 0 };
const akun = (n: number, nama: string, x: Partial<BarisAkun> = {}): BarisAkun => ({ id: U(n), nama, pjId: "spv", pjNama: "SPV CONTOH", ...nol, ...x });
const SATU = akun(1, "JARINGAN SATU", { outlet: 3, gudang: 1, belumCek: 1, temuan: 1, urusan: 2, urusanLewat: 1, hubunganMenunggu: 2 }), DUA = akun(2, "JARINGAN DUA", { gudang: 1 });
const titik = (n: number, jenis: "gudang" | "outlet", nama: string, x: Partial<Titik> = {}): Titik => ({ id: U(n), jenis, nama, alamat: "Jalan Contoh 1", aktif: true, kode: null, gudang: null, beli: null, cekTerakhir: null, cekOleh: null, lompatM: null, ...x });
const hub = (n: number, label: string, x: object = {}) => ({ id: U(n), status: "menunggu" as const, label, ket: "", gudangId: U(3), dibuatNama: "SPV CONTOH", gantiNama: null, milikSaya: false, ...x });
const urusan = (n: number, x: Partial<Urusan>): Urusan => ({ id: U(n), jenis: "negosiasi", principal: "PRINCIPAL SATU", judul: "Kenaikan harga beli", pjId: "spv", pjNama: "SPV CONTOH", batas: hari(-2), status: "dikerjakan", catatan: "", dokumen: "", putusTanggal: null, berlakuSampai: null, habis: false, dibuatNama: "SPV CONTOH", dibuatPada: PADA, versi: "1", barang: [], ...x });
const cek = (butir: string, x: object = {}) => ({ id: "c1", sumber: "cek" as const, titikId: U(4), principal: "PRINCIPAL SATU", tanggal: hari(-1), oleh: "PETUGAS CONTOH", butir, hasil: "sesuai" as const, catatan: null, berfoto: false, ...x });
const rinci = (): RincianAkun => ({ akun: SATU,
    titik: [titik(3, "gudang", "GUDANG PUSAT CONTOH", { kode: hub(7, "C-CONTOH1", { status: "sah" }), beli: { titikId: U(3), faktur: 12, nilai: 345_678_900, retur: 1, nilaiRetur: 1_250_000, terakhir: hari(-1), so: 2, soDari: hari(-3), menunggu: 1, diterima: 9, sebagian: 2, gagal: 0 } }),
        titik(4, "outlet", "OUTLET MELATI", { gudang: hub(8, "GUDANG PUSAT CONTOH"), cekTerakhir: hari(-1), cekOleh: "PETUGAS CONTOH", lompatM: 1240 }), titik(5, "outlet", "OUTLET MAWAR"), titik(6, "outlet", "TOKO LANGSUNG CONTOH", { kode: hub(9, "C-CONTOH2", { ket: "TOKO LANGSUNG, Jalan Contoh 2" }), cekTerakhir: hari(-3), cekOleh: "SALES CONTOH" })],
    cek: [cek("display", { hasil: "perlu_tindakan", catatan: "Rak kosong", berfoto: true }), cek("harga"), cek("ketersediaan", { titikId: U(6), id: "k1", sumber: "kunjungan" })],
    urusan: [urusan(1, {}), urusan(2, { jenis: "listing", judul: "Listing barang baru", batas: hari(5), status: "disetujui", dokumen: "FORM-1", putusTanggal: hari(-40), barang: [{ kode: "B-01", nama: "BARANG CONTOH", pantau: { label: "Belum dibeli", tone: "neg", pertama: null, lagi: null } }] }), urusan(3, { jenis: "persetujuan", judul: "Izin pasang display", status: "ditolak", putusTanggal: hari(-9), catatan: "Tidak ada tempat" })] });
const PILIHAN = { principal: ["PRINCIPAL DUA", "PRINCIPAL SATU"], pj: [{ id: "spv", nama: "SPV CONTOH" }], kode: [{ kode: "C-CONTOH3", nama: "TOKO BARU CONTOH", alamat: "Jalan Contoh 3" }] };

async function mock(page: Page, o: { hak?: object; rows?: BarisAkun[]; tolak?: string; gagal?: boolean; principal?: string[] } = {}) {
    const kirim: Record<string, unknown>[] = [], hak = { kelola: true, sahkan: true, cek: true, ...o.hak };
    await page.route((u) => u.pathname === "/api/nka/foto", (r) => r.fulfill(json({ url: "/api/uploads/form-kontrol/contoh.jpg" })));
    await page.route((u) => u.pathname === "/api/nka", (r) => {
        const q = new URL(r.request().url()).searchParams;
        if (r.request().method() === "POST") { kirim.push(r.request().postDataJSON() as Record<string, unknown>); return r.fulfill(o.tolak ? json({ error: o.tolak }, 409) : json({ ok: true })); }
        if (o.gagal) return r.fulfill(json({ error: "Data toko NKA gagal dibaca." }, 500));
        if (q.has("akun")) return r.fulfill(json({ ok: true, ...rinci(), hak, principal: hak.cek ? o.principal ?? ["PRINCIPAL SATU"] : [] }));
        if (q.has("pilihan")) return r.fulfill(json({ ok: true, ...PILIHAN }));
        if (q.has("barang")) return r.fulfill(json({ ok: true, rows: [{ kode: "B-09", nama: "BARANG TAMBAHAN" }] }));
        if (q.has("riwayat")) return r.fulfill(json({ ok: true, riwayat: [{ id: "r1", aksi: "dibuat", nama: "SPV CONTOH", pada: PADA, isi: {} }] }));
        if (q.has("faktur")) return r.fulfill(json({ ok: true, rows: [{ nomor: "INV/CONTOH/1", tanggal: hari(-1), principal: "PRINCIPAL SATU", nilai: 1_500_000, keterangan: "PO 0001", kirim: "sebagian" }] }));
        if (q.has("peluang")) return r.fulfill(json({ ok: true, sejak: "2026-06-02", siap: true, rows: [["B-02", "BARANG LARIS", "PRINCIPAL SATU"], ["B-03", "BARANG LAIN", "PRINCIPAL DUA"]].map(([kode, nama, principal]) => ({ kode, nama, principal, jaringan: 4, terakhir: hari(-2), kosong: false })) }));
        return r.fulfill(json({ ok: true, rows: o.rows ?? [DUA, SATU], kerja: [{ nama: "PETUGAS CONTOH", outlet: 6, temuan: 1, disetujui: 0, ditolak: 0 }], belum: 12, hak }));
    });
    return kirim;
}
const potret = (page: Page, nama: string) => page.screenshot({ path: `test-results/nka/${nama}.png`, fullPage: true });
const rapi = async (page: Page) => expect(await page.evaluate(() => { const m = document.querySelector("main"); return Math.max(document.documentElement.scrollWidth - document.documentElement.clientWidth, m ? m.scrollWidth - m.clientWidth : 0); })).toBeLessThanOrEqual(1);
test.beforeEach(async ({ page }) => { await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" }); });

test("Supervisor: yang bermasalah di atas, hubungan disahkan, faktur dengan nomor PO", async ({ page }) => {
    const kirim = await mock(page);
    await page.setViewportSize({ width: 1366, height: 900 }); await page.goto("/nka", NAV);
    const main = page.locator("main"), daftar = main.getByRole("list", { name: "Daftar jaringan toko" });
    await expect(daftar.getByRole("listitem")).toHaveCount(2, NAV); await expect(daftar.getByRole("listitem").first()).toContainText("JARINGAN SATU"); await expect(daftar).toContainText("1 urusan lewat batas tanggal"); await expect(main.getByText("12 toko NKA di Accurate belum masuk")).toBeVisible();
    await daftar.getByText("JARINGAN SATU").click(); await expect(page).toHaveURL(new RegExp(`akun=${U(1)}`));
    await expect(main.getByRole("list", { name: "Perlu ditindaklanjuti" })).toContainText("1 temuan outlet belum beres");
    const h = main.getByRole("list", { name: "Hubungan menunggu diperiksa" }); await expect(h).toContainText("Di Accurate: TOKO LANGSUNG, Jalan Contoh 2"); await expect(h).toContainText("dipasok gudang GUDANG PUSAT CONTOH");
    const beli = main.getByRole("list", { name: "Pembelian dan penerimaan barang" }); await expect(beli).toContainText("9 diterima lengkap, 2 diterima sebagian"); await expect(beli).toContainText("menunggu disahkan");
    await main.getByRole("button", { name: "Lihat faktur GUDANG PUSAT CONTOH" }).click(); await expect(main.getByRole("list", { name: "Faktur" })).toContainText("PO 0001. Pengiriman diterima sebagian");
    await potret(page, "supervisor"); await rapi(page);
    await main.getByRole("button", { name: "Ubah GUDANG PUSAT CONTOH" }).click(); const ubah = page.getByRole("dialog"); await expect(ubah.getByText("Nama baru harus dicocokkan lagi")).toHaveCount(0); await ubah.getByLabel(/^Nama/).fill("Gudang Baru"); await expect(ubah.getByText("Nama baru harus dicocokkan lagi")).toBeVisible();
    await ubah.getByRole("button", { name: "Simpan", exact: true }).click(); await expect(main.getByText("GUDANG BARU tersimpan. Hubungannya menunggu disahkan orang lain.")).toBeVisible(); expect(kirim.pop()).toEqual({ ubahTitik: { id: U(3), nama: "Gudang Baru", alamat: "Jalan Contoh 1", semula: { nama: "GUDANG PUSAT CONTOH", alamat: "Jalan Contoh 1" } } });
    await h.getByRole("button", { name: "Tolak TOKO LANGSUNG CONTOH" }).click(); const dialog = page.getByRole("dialog"); await expect(dialog.getByRole("button", { name: "Tolak hubungan" })).toHaveAttribute("aria-disabled", "true"); await dialog.getByRole("button", { name: "Batal", exact: true }).click();
    await main.getByRole("button", { name: "Sahkan semua" }).click(); await dialog.getByRole("button", { name: "Sahkan", exact: true }).click(); await expect(main.getByText("2 hubungan disahkan.")).toBeVisible();
    expect(kirim).toEqual([{ hubungan: { ids: [U(8), U(9)], aksi: "sahkan", alasan: "" } }]);
});

test("urusan: persetujuan wajib berdokumen; listing yang belum dibeli tetap tampil; yang selesai dilipat", async ({ page }) => {
    const kirim = await mock(page);
    await page.setViewportSize({ width: 1366, height: 900 }); await page.goto(`/nka?akun=${U(1)}`, NAV);
    const main = page.locator("main"), daftar = main.getByRole("list", { name: "Urusan kantor pusat" }), dialog = page.getByRole("dialog");
    await expect(daftar).toContainText("Lewat batas tanggal", NAV); await expect(daftar).not.toContainText("Izin pasang display"); await main.getByRole("button", { name: "Tampilkan 1 urusan yang sudah selesai" }).click(); await expect(daftar).toContainText("Izin pasang display");
    await daftar.getByText("Listing barang baru").click(); await expect(main.getByRole("list", { name: "Barang yang di-listing" })).toContainText("Belum dibeli"); await potret(page, "urusan");
    await daftar.getByText("Kenaikan harga beli").click(); await expect(main.getByRole("list", { name: "Riwayat urusan" })).toContainText("Dibuat");
    await main.getByRole("button", { name: "Disetujui toko" }).click(); const simpan = dialog.getByRole("button", { name: "Simpan persetujuan" }); await expect(simpan).toHaveAttribute("aria-disabled", "true");
    await dialog.getByLabel("Nomor atau nama dokumen").fill("BA-01"); await simpan.click(); await expect(main.getByText("Kenaikan harga beli: dicatat disetujui.")).toBeVisible();
    expect(kirim[0]).toEqual({ ubahUrusan: expect.objectContaining({ id: U(1), aksi: "setujui", versi: "1", dokumen: "BA-01", tanggal: hari(0) }) });
});

test("peluang menjadi urusan listing, dan outlet didaftarkan sekaligus", async ({ page }) => {
    const kirim = await mock(page);
    await page.setViewportSize({ width: 1366, height: 900 }); await page.goto(`/nka?akun=${U(1)}`, NAV); const main = page.locator("main");
    await main.getByRole("button", { name: "Cari peluang" }).click(NAV); const p = main.getByRole("list", { name: "Peluang listing" }); await expect(p).toContainText("Dibeli 4 jaringan lain");
    await p.getByRole("checkbox").nth(0).check(); await p.getByRole("checkbox").nth(1).check(); await expect(main.getByRole("button", { name: "Buat urusan listing (2 barang)" })).toHaveAttribute("aria-disabled", "true"); await p.getByRole("checkbox").nth(1).uncheck();
    await main.getByRole("button", { name: "Buat urusan listing (1 barang)" }).click(); await expect(main.getByLabel("Urusannya")).toHaveValue("Listing BARANG LARIS"); await expect(main.getByLabel("Principal")).toHaveValue("PRINCIPAL SATU");
    await main.getByLabel("Cari barang").fill("tambah"); await main.getByRole("button", { name: "Cari", exact: true }).click(); await main.getByRole("button", { name: "Tambah BARANG TAMBAHAN" }).click();
    await main.getByRole("button", { name: "Simpan urusan" }).click(); await expect(main.getByText("Isi batas tanggalnya.")).toBeVisible(); await main.getByLabel("Batas tanggal").fill(hari(14)); await potret(page, "buat-urusan"); await main.getByRole("button", { name: "Simpan urusan" }).click();
    await expect(main.getByText("Listing BARANG LARIS tersimpan.")).toBeVisible(); expect(kirim[0]).toEqual({ urusan: { id: UUID, akunId: U(1), jenis: "listing", principal: "PRINCIPAL SATU", judul: "Listing BARANG LARIS", barang: ["B-02", "B-09"], pjId: "spv", batas: hari(14) } });
    await main.getByRole("button", { name: "Tambah outlet" }).click(); await main.getByLabel("Nama outlet").fill("Outlet Kenanga; Jalan Contoh 4\nOutlet Dahlia"); await main.getByLabel("Gudang pemasok").selectOption(U(3)); await potret(page, "tambah-outlet"); await main.getByRole("button", { name: "Simpan 2 outlet" }).click();
    await expect(main.getByText("2 outlet tersimpan. Hubungannya menunggu disahkan orang lain.")).toBeVisible();
    expect(kirim[1]).toEqual({ titik: { akunId: U(1), jenis: "outlet", kodeToko: "", gudangId: U(3), titik: [{ id: UUID, nama: "OUTLET KENANGA", alamat: "Jalan Contoh 4" }, { id: UUID, nama: "OUTLET DAHLIA", alamat: "" }] } });
});

test("petugas di ponsel: cek outlet dengan lokasi dan foto; tidak bisa mengatur jaringan", async ({ page, context }) => {
    await context.grantPermissions(["geolocation"]); await context.setGeolocation({ latitude: -5.1, longitude: 119.4, accuracy: 12 });
    const kirim = await mock(page, { hak: { kelola: false, sahkan: false } });
    await page.setViewportSize({ width: 390, height: 844 }); await page.goto(`/nka?akun=${U(1)}`, NAV); const main = page.locator("main"), outlet = main.getByRole("list", { name: "Daftar outlet" });
    await expect(outlet).toContainText("Rak kosong", NAV); await expect(outlet).toContainText("Dua pengecekan terakhir berjarak 1.240 meter"); for (const n of ["Buat urusan", "Tambah outlet", "Ubah", "Sahkan semua"]) await expect(main.getByRole("button", { name: n, exact: true })).toHaveCount(0);
    await expect(outlet.getByRole("listitem").filter({ hasText: "OUTLET MAWAR" })).toContainText("Belum pernah dicek"); await potret(page, "ponsel-daftar"); await rapi(page);
    await main.getByRole("button", { name: "Cek OUTLET MAWAR" }).click(); await main.getByLabel("Ketersediaan barang").selectOption("sesuai"); await main.getByLabel("Harga di rak").selectOption("perlu_tindakan"); await main.getByLabel("Catatan harga di rak").fill("Label belum diganti");
    await main.getByLabel("Display").selectOption("sesuai"); await main.getByLabel("Pelaksanaan promo").selectOption("tidak_dicek"); await main.getByLabel("Catatan pelaksanaan promo").fill("Promo belum mulai");
    await expect(main.getByRole("button", { name: "Ambil foto display" })).toHaveAttribute("aria-disabled", "true"); await main.getByRole("button", { name: "Simpan hasil cek" }).click(); await expect(main.getByText("Ambil foto display.")).toBeVisible();
    await main.getByRole("button", { name: "Baca lokasi" }).click(); await expect(main.getByText("ketelitian 12 meter")).toBeVisible(); await main.getByRole("button", { name: "Ambil foto display" }).click();
    const kamera = page.getByRole("dialog"); await kamera.locator('input[type="file"]').setInputFiles({ name: "rak.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64") });
    await kamera.getByRole("button", { name: /Gunakan|Pakai|Simpan|Kirim/ }).click(); await expect(main.getByText("Foto terkirim")).toBeVisible(); await potret(page, "ponsel-cek"); await rapi(page);
    await main.getByRole("button", { name: "Kembali ke JARINGAN SATU" }).click(); await expect(kamera.getByText("Buang isian yang belum disimpan?")).toBeVisible(); await kamera.getByRole("button", { name: "Lanjut mengisi" }).click(); await expect(main.getByLabel("Catatan harga di rak")).toHaveValue("Label belum diganti");
    const id: string[] = [], putus = async () => { await page.route((u) => u.pathname === "/api/nka", (r) => { id.push((r.request().postDataJSON() as { cek: { id: string } }).cek.id); return r.abort(); }, { times: 1 }); await main.getByRole("button", { name: "Simpan hasil cek" }).click(); await expect(main.getByText("Belum tersimpan.")).toBeVisible(); };
    await putus(); await putus(); expect(id[1]).toBe(id[0]); await main.getByLabel("Catatan harga di rak").fill("Label lama"); await putus(); expect(id[2]).not.toBe(id[0]); await main.getByLabel("Catatan harga di rak").fill("Label belum diganti");
    await main.getByRole("button", { name: "Simpan hasil cek" }).click(); await expect(main.getByText("OUTLET MAWAR: hasil cek PRINCIPAL SATU tersimpan.")).toBeVisible();
    expect(kirim[0]).toEqual({ cek: { id: UUID, titikId: U(5), principal: "PRINCIPAL SATU", lat: -5.1, lng: 119.4, accuracy: 12, isi: [{ butir: "ketersediaan", hasil: "sesuai", catatan: null, fotoUrl: null }, { butir: "display", hasil: "sesuai", catatan: null, fotoUrl: "/api/uploads/form-kontrol/contoh.jpg" }, { butir: "harga", hasil: "perlu_tindakan", catatan: "Label belum diganti", fotoUrl: null }, { butir: "promo", hasil: "tidak_dicek", catatan: "Promo belum mulai", fotoUrl: null }] } });
});

test("gagal memuat, gagal menyimpan, dan daftar kosong berkata apa adanya", async ({ page }) => {
    await mock(page, { gagal: true }); await page.goto("/nka", NAV); await expect(page.getByText("Toko NKA belum bisa ditampilkan")).toBeVisible(NAV); await page.unrouteAll();
    const kirim = await mock(page, { rows: [], tolak: "Jaringan JARINGAN TIGA sudah terdaftar." }); await page.getByRole("button", { name: /Coba lagi|Muat ulang/ }).click(); const main = page.locator("main");
    await expect(main.getByText("Belum ada jaringan toko")).toBeVisible(NAV); await main.getByRole("button", { name: "Tambah jaringan" }).click(); const dialog = page.getByRole("dialog"); await dialog.getByLabel("Nama jaringan").fill("Jaringan Tiga"); await dialog.getByLabel("Penanggung jawab").selectOption("spv"); await dialog.getByRole("button", { name: "Simpan jaringan" }).click();
    await expect(dialog.getByRole("alert")).toContainText("sudah terdaftar"); await expect(dialog.getByLabel("Nama jaringan")).toHaveValue("Jaringan Tiga"); expect(kirim).toHaveLength(1);
});
