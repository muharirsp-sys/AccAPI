/*
 * Tujuan: layar Keluhan Pelanggan (owner Q1080, Q777): daftar dan rincian di kantor, catat keluhan, urutan pastikan sampai jawaban toko, kartu di layar kunjungan Sales, dan bagian Keluhan di Pelanggan 360.
 * Caller: Playwright lokal (LOCAL_AUTH_BYPASS=true). Dependensi: /api/keluhan, /api/kasus, /api/form-kontrol/* di-mock page.route (tanpa DB, tanpa Accurate). Data contoh generik.
 * Side Effects: tangkapan di test-results/keluhan.
 */
import { expect, test, type Page } from "@playwright/test";
import type { KeluhanToko, RincianKeluhan } from "../lib/keluhan/db";

const json = (body: unknown, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) }), NAV = { timeout: 60_000 } as const;
const ID1 = "11111111-2222-4333-8444-555555555551", ID2 = "11111111-2222-4333-8444-555555555552", ID3 = "11111111-2222-4333-8444-555555555553", PADA = "2026-12-24T01:30:00.000Z";
type Rinci = { [K in "keluhan" | "transaksi" | "aksi"]: RincianKeluhan[K] } & { riwayat: object[] };
const baris = (id: string, x: Partial<Rinci["keluhan"]> = {}): Rinci["keluhan"] => ({ id, nomor: `KL-2026-0000${id.slice(-1)}`, jenis: "barang_kurang", status: "diterima", customerNo: "C-1-A", toko: "TOKO MELATI CONTOH", divisi: "PRINCIPAL SATU", sumber: "kunjungan", uraian: "Kurang dua karton dari nota", notaUsulan: "INV-CONTOH-1",
    dokumenJenis: null, dokumenNo: "", hasil: null, keputusan: "", diputusNama: null, diputusPada: null, pelaksanaan: "", dilaksanakanNama: null, dilaksanakanPada: null, jawabanToko: "", dijawabNama: null, ditutupPada: null, putaran: 1, pelaporNama: "SALES CONTOH", dibuatPada: PADA, adaFoto: false,
    kasusId: 7, kasusNomor: "KS-2026-00007", bagian: "distribusi", pic: null, tenggat: "2026-12-26T09:00:00.000Z", untuk: "ambil", bisaAmbil: true, milikSaya: false, ...x });
const TRANSAKSI: Rinci["transaksi"] = [{ jenis: "faktur", nomor: "INV-CONTOH-1", tanggal: "2026-12-20", total: 1_250_000 }, { jenis: "retur", nomor: "SRB-CONTOH-1", tanggal: "2026-12-21", total: null }];
let urut = 0;
const jejak = (aksi: string, isi = "") => ({ id: ++urut, aksi, isi, nama: "SALES CONTOH", pada: PADA });
const RINCI: Record<string, Rinci> = { [ID1]: { keluhan: baris(ID1), riwayat: [jejak("dibuat", "Kurang dua karton dari nota")], transaksi: TRANSAKSI, aksi: ["catatan"] },
    [ID2]: { keluhan: baris(ID2, { status: "dilaksanakan", dokumenJenis: "faktur", dokumenNo: "INV-CONTOH-1", hasil: "dipenuhi", keputusan: "Kirim dua karton susulan", diputusNama: "PETUGAS SATU", diputusPada: PADA, pelaksanaan: "Dikirim dengan INV-CONTOH-9", dilaksanakanNama: "PETUGAS SATU", dilaksanakanPada: PADA, pic: "PETUGAS SATU", untuk: "jawab", bisaAmbil: false }),
        riwayat: [jejak("laksanakan", "Dikirim dengan INV-CONTOH-9"), jejak("dibuat")], transaksi: TRANSAKSI, aksi: ["konfirmasi", "catatan"] } };

async function mockKeluhan(page: Page, o: { rows?: object[]; tolak?: string; gagal?: boolean } = {}) {
    const kirim: Record<string, unknown>[] = [], rinci = structuredClone(RINCI);
    await page.route((u) => u.pathname === "/api/kasus", (r) => { kirim.push(r.request().postDataJSON()); Object.assign(rinci[ID1].keluhan, { pic: "SAYA", bisaAmbil: false, milikSaya: true, untuk: "kerja" }); rinci[ID1].aksi = ["pastikan", "catatan"]; return r.fulfill(json({ ok: true, status: "dikerjakan" })); });
    await page.route((u) => u.pathname === "/api/keluhan/foto", (r) => r.fulfill(json({ ok: true, url: "/api/uploads/form-kontrol/contoh.jpg" })));
    await page.route((u) => u.pathname === "/api/keluhan", (r) => {
        const q = new URL(r.request().url()).searchParams;
        if (r.request().method() === "POST") {
            const b = r.request().postDataJSON() as Record<string, unknown>; kirim.push(b);
            if (o.tolak) return r.fulfill(json({ kode: "DITOLAK", error: o.tolak }, 409));
            if (b.aksi === "pastikan") { Object.assign(rinci[ID1].keluhan, { dokumenJenis: b.dokumenJenis, dokumenNo: b.dokumenNo }); rinci[ID1].aksi = ["pastikan", "putuskan", "catatan"]; }
            return r.fulfill(json({ ok: true, id: ID3, nomor: "KL-2026-00003", status: "diterima" }));
        }
        if (o.gagal) return r.fulfill(json({ error: "Data keluhan gagal dibaca." }, 500));
        if (q.has("cari")) return r.fulfill(json({ ok: true, rows: q.get("cari") === "melati" ? [{ no: "C-1-A", nama: "TOKO MELATI CONTOH", alamat: "Jl. Contoh 1", kategori: "GT", divisi: ["PRINCIPAL SATU"] }] : [] }));
        if (q.has("toko")) return r.fulfill(json({ ok: true, toko: { no: "C-1-A", nama: "TOKO MELATI CONTOH", divisi: "PRINCIPAL SATU" }, transaksi: TRANSAKSI }));
        if (q.has("id")) { const k = rinci[q.get("id")!]; return r.fulfill(k ? json({ ok: true, ...k }) : json({ error: "Keluhan ini tidak ditemukan atau bukan untuk bagian Anda." }, 404)); }
        return r.fulfill(json({ ok: true, bisaCatat: true, rows: q.get("selesai") ? [] : o.rows ?? [rinci[ID1].keluhan, rinci[ID2].keluhan, baris(ID3, { untuk: null, jenis: "pelunasan_belum_tercatat", bagian: "incaso", bisaAmbil: false })] }));
    });
    return kirim;
}
const potret = (page: Page, nama: string) => page.screenshot({ path: `test-results/keluhan/${nama}.png`, fullPage: true });
const rapi = async (page: Page) => expect(await page.evaluate(() => { const m = document.querySelector("main"); return Math.max(document.documentElement.scrollWidth - document.documentElement.clientWidth, m ? m.scrollWidth - m.clientWidth : 0); })).toBeLessThanOrEqual(1);
test.beforeEach(async ({ page }) => { await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" }); });

test("kantor: ambil keluhan, pastikan transaksinya, lalu putuskan", async ({ page }) => {
    const kirim = await mockKeluhan(page);
    await page.setViewportSize({ width: 1366, height: 900 }); await page.goto("/keluhan", NAV);
    const main = page.locator("main"), daftar = main.getByRole("list", { name: "Daftar keluhan" });
    await expect(daftar.getByRole("listitem")).toHaveCount(2, NAV); // yang tidak menunggu saya disembunyikan
    await expect(daftar).toContainText("Antrean bagian Anda"); await expect(daftar).toContainText("Tanyakan ke toko");
    await main.getByLabel("Tampilkan").selectOption("terbuka"); await expect(daftar.getByRole("listitem")).toHaveCount(3);
    await daftar.getByText("KL-2026-00001").click();
    await expect(main.getByText("Disebut pencatat: INV-CONTOH-1")).toBeVisible(); await expect(page).toHaveURL(new RegExp(`id=${ID1}`));
    await potret(page, "kantor"); await rapi(page);
    await main.getByRole("button", { name: "Kerjakan" }).click(); await expect(main.getByText("Anda sekarang penanggung jawabnya")).toBeVisible();
    await expect(main.getByRole("link", { name: "Buka KS-2026-00007" })).toHaveAttribute("href", "/kasus?id=7");
    await expect(main.getByRole("button", { name: "Putuskan…" })).toHaveCount(0); // belum dipastikan
    await main.getByRole("button", { name: /Pastikan/ }).click();
    const d = page.getByRole("dialog"); await expect(d.getByLabel("Faktur atau retur toko ini")).toHaveValue("INV-CONTOH-1"); await potret(page, "pastikan");
    await d.getByRole("button", { name: "Simpan" }).click(); await expect(main.getByText("Faktur INV-CONTOH-1")).toBeVisible();
    await main.getByRole("button", { name: "Putuskan…" }).click();
    await expect(d.getByRole("button", { name: "Simpan" })).toBeDisabled(); await d.getByLabel("Hasil").selectOption("sebagian"); await d.getByLabel("Keputusan").fill("Kirim satu karton susulan"); await potret(page, "putuskan");
    await d.getByRole("button", { name: "Simpan" }).click(); await expect(d).toBeHidden();
    expect(kirim).toEqual([{ id: 7, aksi: "ambil" }, { id: ID1, aksi: "pastikan", isi: "", dokumenJenis: "faktur", dokumenNo: "INV-CONTOH-1" }, { id: ID1, aksi: "putuskan", isi: "Kirim satu karton susulan", hasil: "sebagian" }]);
});

test("ponsel: jawaban toko dicatat; penolakan server tampil di dialognya", async ({ page }) => {
    await mockKeluhan(page, { tolak: "Jawaban toko dicatat orang lain, bukan yang melaksanakan." });
    await page.setViewportSize({ width: 390, height: 844 }); await page.goto(`/keluhan?id=${ID2}`, NAV);
    const main = page.locator("main"); await expect(main.getByText("Tanyakan ke toko apakah masalahnya sudah beres")).toBeVisible(NAV); await potret(page, "ponsel-rincian"); await rapi(page);
    await main.getByRole("button", { name: /jawaban toko/i }).click();
    const d = page.getByRole("dialog"); await expect(d.getByRole("button", { name: "Simpan" })).toBeDisabled();
    await d.getByLabel("Menurut toko").selectOption("tidak"); await d.getByLabel("Jawaban toko").fill("Baru datang satu karton"); await d.getByRole("button", { name: "Simpan" }).click();
    await expect(d.getByText("Jawaban toko dicatat orang lain, bukan yang melaksanakan.")).toBeVisible(); await potret(page, "ponsel-ditolak"); await rapi(page);
});

test("kantor mencatat keluhan yang masuk lewat telepon", async ({ page }) => {
    const kirim = await mockKeluhan(page); await page.setViewportSize({ width: 390, height: 844 }); await page.goto("/keluhan?baru=1", NAV);
    const main = page.locator("main"); await main.getByLabel("Toko yang mengeluh").fill("melati", NAV); await main.getByText("TOKO MELATI CONTOH").click();
    await main.getByRole("button", { name: "Simpan keluhan" }).click(); await expect(main.getByText("Pilih jenis keluhannya")).toBeVisible(); expect(kirim).toEqual([]);
    await main.getByLabel("Jenis keluhan").selectOption("barang_kurang"); await main.getByLabel("Diterima lewat").selectOption("telepon"); await main.getByLabel("Isi keluhan").fill("Kurang dua karton dari nota"); await main.getByLabel("Nota yang disebut toko").selectOption("INV-CONTOH-1");
    await potret(page, "ponsel-catat"); await rapi(page);
    await main.getByRole("button", { name: "Simpan keluhan" }).click(); await expect(main.getByText("KL-2026-00003 tersimpan dan diteruskan ke bagian yang menangani.")).toBeVisible();
    expect(kirim).toEqual([{ no: "C-1-A", baru: { id: expect.stringMatching(/^[0-9a-f-]{36}$/), jenis: "barang_kurang", sumber: "telepon", uraian: "Kurang dua karton dari nota", notaUsulan: "INV-CONTOH-1", fotoUrl: null } }]);
});

test("gagal dibaca dan daftar kosong punya kalimatnya sendiri", async ({ page }) => {
    await mockKeluhan(page, { gagal: true }); await page.goto("/keluhan", NAV); await expect(page.locator("main").getByText("Daftar keluhan belum bisa ditampilkan")).toBeVisible(NAV);
    await page.unrouteAll(); await mockKeluhan(page, { rows: [] }); await page.goto("/keluhan", NAV); await expect(page.locator("main").getByText("Tidak ada keluhan yang belum selesai")).toBeVisible(NAV);
});

const HARI = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(new Date()), KUNCI = { salesCode: "S-01", custCode: "C-01", principle: "PRINCIPAL SATU", date: HARI };
async function bukaKunjungan(page: Page, o: { rows?: object[]; tolak?: string; gagal?: boolean } = {}) {
    const kirim: Record<string, unknown>[] = [], rows = o.rows ?? [];
    await page.route("**/api/form-kontrol/**", (r) => {
        const p = new URL(r.request().url()).pathname.replace("/api/form-kontrol/", "");
        if (p === "my-scope") return r.fulfill(json({ role: "salesman", salesCode: "S-01", salesName: "SALES CONTOH", spvName: "SPV CONTOH", allowedSalesCodes: ["S-01"], principles: ["PRINCIPAL SATU"] }));
        if (p === "visit") return r.fulfill(json({ store: { id: "j1", ...KUNCI, salesName: "SALES CONTOH", custName: "TOKO MELATI CONTOH", market: "GT", alamat: "JL. CONTOH 1", kota: "KOTA A", visitFrequency: 4, targetToko: 0 }, sumberOrder: "accapi", titik: null, realisasi: { total: 0, faktur: 0 }, limit: null, stok: [], merch: null, bukanRute: null,
            ao: { id: "a1", status: "not_visited", noOrderReasonCode: null, noOrderNote: null, checkinAt: `${HARI}T08:10:00+08:00`, checkinPhotoUrl: "/api/uploads/form-kontrol/in.jpg", checkoutAt: null, checkoutPhotoUrl: null, invoiceNumber: null, orderRef: null, orderDicatatPada: null } }));
        return r.fulfill(json({ success: true, rows: [] }));
    });
    await page.route((u) => u.pathname === "/api/keluhan", (r) => {
        if (r.request().method() === "POST") { const b = r.request().postDataJSON() as Record<string, unknown>; kirim.push(b); return o.tolak ? r.fulfill(json({ kode: "DITOLAK", error: o.tolak }, 409)) : r.fulfill(json({ ok: true, id: ID3, nomor: "KL-2026-00003", status: "diterima" })); }
        expect(Object.fromEntries(new URL(r.request().url()).searchParams)).toEqual(KUNCI);
        return o.gagal ? r.fulfill(json({ error: "Data keluhan gagal dibaca." }, 500)) : r.fulfill(json({ ok: true, rows, transaksi: TRANSAKSI }));
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/form-kontrol/visit/C-01?${new URLSearchParams({ salesCode: "S-01", principle: "PRINCIPAL SATU", date: HARI })}`, NAV);
    const kartu = page.getByRole("region", { name: "Keluhan toko ini" }); await expect(kartu).toBeVisible(NAV);
    return { kirim, kartu };
}
const BARIS_TOKO: KeluhanToko = { id: ID2, nomor: "KL-2026-00002", jenis: "barang_kurang", status: "dilaksanakan", uraian: "Kurang dua karton dari nota", hasil: "dipenuhi", keputusan: "Kirim susulan", pelaksanaan: "Dikirim dengan INV-CONTOH-9", dibuatPada: PADA, bisaJawab: true, divisi: "PRINCIPAL SATU", pelaporNama: "SALES CONTOH" };

test("Sales di toko: mencatat keluhan baru dan menulis jawaban toko", async ({ page }) => {
    const { kirim, kartu } = await bukaKunjungan(page, { rows: [BARIS_TOKO] });
    await expect(kartu).toContainText("Dikirim dengan INV-CONTOH-9"); await kartu.getByRole("button", { name: "Catat jawaban toko" }).click();
    await expect(kartu.getByRole("button", { name: "Sudah beres" })).toBeDisabled(); await kartu.getByLabel("Apa jawaban toko?").fill("Barang susulan sudah diterima"); await kartu.scrollIntoViewIfNeeded(); await potret(page, "kunjungan-jawab");
    await kartu.getByRole("button", { name: "Sudah beres" }).click(); await expect(kartu.getByText("KL-2026-00002: selesai.")).toBeVisible();
    await kartu.getByRole("button", { name: "Catat keluhan" }).click(); await kartu.getByRole("button", { name: "Simpan keluhan" }).click(); await expect(kartu.getByText("Belum tersimpan.")).toBeVisible();
    await kartu.getByLabel("Jenis keluhan").selectOption("harga_beda"); await kartu.getByLabel("Isi keluhan").fill("Harga di nota lebih tinggi dari biasanya"); await potret(page, "kunjungan-catat"); await rapi(page);
    await kartu.getByRole("button", { name: "Simpan keluhan" }).click(); await expect(kartu.getByText("KL-2026-00003 tersimpan dan diteruskan ke bagian yang menangani.")).toBeVisible();
    expect(kirim).toEqual([{ id: ID2, aksi: "konfirmasi", isi: "Barang susulan sudah diterima", beres: true, kunjungan: KUNCI }, { baru: { id: expect.stringMatching(/^[0-9a-f-]{36}$/), jenis: "harga_beda", uraian: "Harga di nota lebih tinggi dari biasanya", sumber: "kunjungan", notaUsulan: "", fotoUrl: null }, kunjungan: KUNCI }]);
});

test("Sales di toko: penolakan server tampil, isian tidak hilang; tanpa sinyal kunjungan tetap jalan", async ({ page }) => {
    const { kartu } = await bukaKunjungan(page, { tolak: "Toko ini tidak ada di rute hari itu." });
    await kartu.getByRole("button", { name: "Catat keluhan" }).click(); await kartu.getByLabel("Jenis keluhan").selectOption("lainnya"); await kartu.getByLabel("Isi keluhan").fill("Toko minta penjelasan nota"); await kartu.getByRole("button", { name: "Simpan keluhan" }).click();
    await expect(kartu.getByText("Toko ini tidak ada di rute hari itu.")).toBeVisible(); await expect(kartu.getByLabel("Isi keluhan")).toHaveValue("Toko minta penjelasan nota");
    await page.unrouteAll(); const k2 = (await bukaKunjungan(page, { gagal: true })).kartu; await expect(k2.getByRole("button", { name: "Baca keluhan lagi" })).toBeVisible(); await expect(k2.getByRole("button", { name: "Catat keluhan" })).toHaveCount(0);
});
