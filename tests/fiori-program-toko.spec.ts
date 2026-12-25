/*
 * Tujuan: layar Program Toko (owner Q1092, Q217, Q1110): daftar dan rincian, terima dan tolak bukti, buat program dari surat, kartu di layar kunjungan Sales, tanda di Beranda, dan bagian Program di Pelanggan 360.
 * Caller: Playwright lokal (LOCAL_AUTH_BYPASS=true). Dependensi: /api/program-toko, /api/form-kontrol/* di-mock page.route (tanpa DB, tanpa Accurate). Data contoh generik.
 * Side Effects: tangkapan di test-results/program-toko.
 */
import { expect, test, type Page } from "@playwright/test";
import type { BarisProgram, ProgramDiToko, RincianProgram } from "../lib/program-toko/db";

const json = (body: unknown, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) }), NAV = { timeout: 60_000 } as const;
const ID1 = "11111111-2222-4333-8444-555555555551", ID2 = "11111111-2222-4333-8444-555555555552", B1 = "11111111-2222-4333-8444-5555555555b1", PADA = "2026-12-24T01:30:00.000Z", UUID = expect.stringMatching(/^[0-9a-f-]{36}$/);
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const program = (id: string, x: object = {}) => ({ id, nomor: `PRG-2026-0000${id.slice(-1)}`, jenis: "display" as const, principal: "PRINCIPAL SATU", surat: "SP-CONTOH-1", nama: "Display rak depan Desember", kewajiban: "Pasang dua baris di rak depan selama program", manfaat: "Potongan tagihan sesuai surat", buktiMinta: "Foto display di toko",
    tiapBulan: true, dari: "2026-11-01", sampai: "2026-12-31", target: null, satuan: null, jumlahBarang: 0, dihentikan: false, ...x });
const BELI = { jenis: "pembelian" as const, nama: "Target belanja akhir tahun", tiapBulan: false, buktiMinta: "", target: 5_000_000, satuan: "RP" as const };
const bukti = (x: object = {}) => ({ id: B1, status: "menunggu" as const, dikirimNama: "SALES CONTOH", dikirimPada: PADA, keterangan: "Rak sebelah kasir", mirip: "", alasan: "", diperiksaNama: null, milikSaya: false, ...x });
const toko = (programId: string, kode: string, nama: string, x: object = {}) => ({ programId, kode, nama, masa: "2026-12", status: "belum" as const, bukti: null, realisasi: 0, barangDibeli: 0, pertama: null, tanpaIsi: 0, retur: 0, returBelum: 0, ...x });
const BARIS: BarisProgram[] = [{ ...program(ID1), toko: 3, jumlah: { menunggu: 1, belum: 1, terpenuhi: 1 }, antrean: 1 }, { ...program(ID2, BELI), toko: 2, jumlah: { kurang: 2 }, antrean: 0 }];
const hak = { bisaKirim: true, bisaPeriksa: false, bisaTolak: false };
const rincian = (): Record<string, RincianProgram> => ({
    [ID1]: { program: { ...program(ID1), barang: [], dibuatNama: "ADMIN CONTOH", dibuatPada: PADA, dihentikanNama: null, dihentikanSebab: "" }, masa: "2026-12", semuaMasa: [{ masa: "2026-12", menunggu: 1 }, { masa: "2026-11", menunggu: 0 }], fakturDari: null, bisaKelola: true,
        toko: [{ ...toko(ID1, "C-01", "TOKO MELATI CONTOH", { status: "menunggu", bukti: bukti({ mirip: "PRG-2026-00009, TOKO MAWAR CONTOH, 02/12/2026" }) }), bisaKirim: false, bisaPeriksa: true, bisaTolak: true }, { ...toko(ID1, "C-02", "TOKO MAWAR CONTOH"), ...hak }, { ...toko(ID1, "C-03", "TOKO ANGGREK CONTOH", { status: "terpenuhi", bukti: bukti({ id: ID2, status: "diterima" }) }), bisaKirim: false, bisaPeriksa: false, bisaTolak: true }],
        riwayat: [{ id: 2, aksi: "bukti", kode: "C-01", isi: "TOKO MELATI CONTOH, 2026-12", nama: "SALES CONTOH", pada: PADA }, { id: 1, aksi: "dibuat", kode: "", isi: "3 toko.", nama: "ADMIN CONTOH", pada: PADA }] },
    [ID2]: { program: { ...program(ID2, BELI), barang: ["B-01", "B-02"], dibuatNama: "ADMIN CONTOH", dibuatPada: PADA, dihentikanNama: null, dihentikanSebab: "" }, masa: "", semuaMasa: [{ masa: "", menunggu: 0 }], fakturDari: "2026-11-03", bisaKelola: false, riwayat: [],
        toko: [{ ...toko(ID2, "C-01", "TOKO MELATI CONTOH", { masa: "", status: "kurang", realisasi: 3_250_000, retur: 400_000, returBelum: 1 }), bisaKirim: false, bisaPeriksa: false, bisaTolak: false }] } });

async function mockProgram(page: Page, o: { rows?: object[]; tolak?: string; gagal?: boolean; bisaKelola?: boolean } = {}) {
    const kirim: Record<string, unknown>[] = [], isi = rincian();
    await page.route((u) => u.pathname === "/api/program-toko/foto", (r) => r.fulfill(json({ url: "/api/uploads/form-kontrol/contoh.jpg" })));
    await page.route((u) => u.pathname === "/api/program-toko", (r) => {
        const q = new URL(r.request().url()).searchParams;
        if (r.request().method() === "POST") {
            const b = r.request().postDataJSON() as Record<string, unknown>; kirim.push(b);
            if (o.tolak) return r.fulfill(json({ kode: "DITOLAK", error: o.tolak }, 409));
            if (b.putusan) Object.assign(isi[ID1].toko[0], b.terima ? { status: "terpenuhi", bisaPeriksa: false } : { status: "ulang", bisaPeriksa: false, bisaTolak: false });
            return r.fulfill(json({ ok: true, nomor: "PRG-2026-00003", toko: 2, mirip: "" }));
        }
        if (o.gagal) return r.fulfill(json({ error: "Program toko gagal dibaca." }, 500));
        if (q.has("pilihan")) return r.fulfill(json({ ok: true, principal: ["PRINCIPAL DUA", "PRINCIPAL SATU"], surat: [{ surat: "SP-CONTOH-7", principal: "PRINCIPAL SATU", label: "Bonus pembelian pertama", dari: "2026-12-01", sampai: "2026-12-31" }] }));
        if (q.has("surat")) return r.fulfill(json({ ok: true, surat: "SP-CONTOH-7", principal: "PRINCIPAL SATU", label: "Bonus pembelian pertama", dari: "2026-12-01", sampai: "2026-12-31", barang: ["B-01", "B-02"], toko: ["C-01", "C-02"], poPertama: true }));
        if (q.has("id")) return r.fulfill(isi[q.get("id")!] ? json({ ok: true, ...isi[q.get("id")!], masa: q.get("masa") ?? isi[q.get("id")!].masa }) : json({ error: "Program tidak ditemukan, atau bukan di divisi yang boleh Anda lihat." }, 404));
        return r.fulfill(json({ ok: true, rows: q.has("lama") ? [] : o.rows ?? BARIS, bisaKelola: o.bisaKelola ?? true, bisaPeriksa: true }));
    });
    return kirim;
}
const potret = (page: Page, nama: string) => page.screenshot({ path: `test-results/program-toko/${nama}.png`, fullPage: true });
const rapi = async (page: Page) => expect(await page.evaluate(() => { const m = document.querySelector("main"); return Math.max(document.documentElement.scrollWidth - document.documentElement.clientWidth, m ? m.scrollWidth - m.clientWidth : 0); })).toBeLessThanOrEqual(1);
test.beforeEach(async ({ page }) => { await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" }); });

test("kantor: bukti yang menunggu didahulukan, foto mirip ditandai, terima lalu tersimpan", async ({ page }) => {
    const kirim = await mockProgram(page);
    await page.setViewportSize({ width: 1366, height: 900 }); await page.goto("/program-toko", NAV);
    const main = page.locator("main"), daftar = main.getByRole("list", { name: "Daftar program" });
    await expect(daftar.getByRole("listitem")).toHaveCount(2, NAV); await expect(daftar).toContainText("1 bukti menunggu"); await expect(daftar).toContainText("1 dari 3 toko terpenuhi");
    await daftar.getByText("PRG-2026-00001").click(); await expect(page).toHaveURL(new RegExp(`id=${ID1}`));
    const t = main.getByRole("list", { name: "Toko peserta" }); await expect(t.getByRole("listitem").first()).toContainText("TOKO MELATI CONTOH");
    await expect(t).toContainText("Fotonya mirip bukti lain."); await expect(main.getByText("Foto display di toko, tiap bulan")).toBeVisible(); await expect(main.getByLabel("Bukti bulan")).toHaveValue("2026-12");
    await potret(page, "kantor"); await rapi(page);
    await main.getByLabel("Tampilkan toko").selectOption("belum"); await expect(t.getByRole("listitem")).toHaveCount(1); await main.getByLabel("Tampilkan toko").selectOption("");
    await t.getByRole("button", { name: "Terima bukti TOKO MELATI CONTOH" }).click(); await expect(main.getByText("TOKO MELATI CONTOH: bukti diterima.")).toBeVisible();
    await t.getByRole("button", { name: "Kirim bukti TOKO MAWAR CONTOH" }).click();
    const d = page.getByRole("dialog"); await expect(d.getByRole("button", { name: "Kirim bukti" })).toBeDisabled(); await d.getByLabel("Foto bukti").setInputFiles({ name: "a.png", mimeType: "image/png", buffer: PNG }); await potret(page, "kirim-kantor");
    await d.getByRole("button", { name: "Kirim bukti" }).click(); await expect(d).toBeHidden();
    expect(kirim).toEqual([{ putusan: B1, terima: true }, { bukti: { id: UUID, programId: ID1, masa: "2026-12", fotoUrl: "/api/uploads/form-kontrol/contoh.jpg", keterangan: "" }, kode: "C-02" }]);
});

test("ponsel: menolak wajib beralasan; penolakan server tampil di dialognya", async ({ page }) => {
    const kirim = await mockProgram(page, { tolak: "Bukti ini sudah diperiksa. Muat ulang halaman." });
    await page.setViewportSize({ width: 390, height: 844 }); await page.goto(`/program-toko?id=${ID1}`, NAV);
    const main = page.locator("main"); await main.getByRole("button", { name: "Tolak bukti TOKO MELATI CONTOH" }).click(NAV);
    const d = page.getByRole("dialog"), simpan = d.getByRole("button", { name: "Tolak bukti" }); await expect(simpan).toBeDisabled(); await d.getByLabel("Alasan").fill("Rak depan tidak terlihat"); await potret(page, "ponsel-tolak"); await rapi(page);
    await simpan.click(); await expect(d.getByText("Bukti ini sudah diperiksa. Muat ulang halaman.")).toBeVisible(); expect(kirim).toEqual([{ putusan: B1, terima: false, alasan: "Rak depan tidak terlihat", semula: "menunggu" }]);
});

test("target pembelian: kekurangan dan retur yang dikurangkan disebut, tanpa tombol bukti", async ({ page }) => {
    await mockProgram(page, { bisaKelola: false }); await page.setViewportSize({ width: 390, height: 844 }); await page.goto(`/program-toko?id=${ID2}`, NAV);
    const main = page.locator("main"); await expect(main.getByText("Rp 3.250.000 dari Rp 5.000.000, kurang Rp 1.750.000. Sudah dikurangi retur Rp 400.000. 1 retur belum dikurangkan karena barangnya belum terbaca.")).toBeVisible(NAV); await expect(main.getByText(/Dihitung dari faktur dikurangi retur selama program/)).toContainText("Faktur yang terhitung mulai 03/11/2026.");
    for (const n of [/Kirim bukti/, /Keluarkan/, /Hentikan/, "Buat program"]) await expect(main.getByRole("button", { name: n })).toHaveCount(0);
    await potret(page, "ponsel-pembelian"); await rapi(page);
});

test("membuat program: isi diambil dari surat, yang kurang disebut, lalu tersimpan", async ({ page }) => {
    const kirim = await mockProgram(page); await page.setViewportSize({ width: 390, height: 844 }); await page.goto("/program-toko?baru=1", NAV);
    const main = page.locator("main"); await main.getByLabel("Ambil isi dari surat").selectOption({ index: 1 }, NAV); await expect(main.getByText(/Terisi dari SP-CONTOH-7: 2 barang dan 2 toko/)).toBeVisible();
    await expect(main.getByLabel("Jenis program")).toHaveValue("listing"); await expect(main.getByLabel("Kode toko peserta (2)")).toHaveValue("C-01\nC-02");
    await main.getByRole("button", { name: "Simpan program" }).click(); await expect(main.getByText("Tulis apa yang harus dilakukan toko, minimal 10 huruf.")).toBeVisible(); expect(kirim).toEqual([]);
    await main.getByLabel("Yang harus dilakukan toko").fill("Dua barang ini masuk dan dipajang"); await potret(page, "ponsel-buat"); await rapi(page);
    await main.getByRole("button", { name: "Simpan program" }).click(); await expect(main.getByText("PRG-2026-00003 tersimpan untuk 2 toko.")).toBeVisible();
    expect(kirim).toEqual([{ baru: { id: UUID, jenis: "listing", principal: "PRINCIPAL SATU", surat: "SP-CONTOH-7", nama: "Bonus pembelian pertama", kewajiban: "Dua barang ini masuk dan dipajang", manfaat: "", buktiMinta: "Foto dokumen listing yang sudah disetujui toko", tiapBulan: false, dari: "2026-12-01", sampai: "2026-12-31", target: null, satuan: null, barang: ["B-01", "B-02"], toko: ["C-01", "C-02"] } }]);
});

test("gagal dibaca dan daftar kosong punya kalimatnya sendiri", async ({ page }) => {
    await mockProgram(page, { gagal: true }); await page.goto("/program-toko", NAV); await expect(page.locator("main").getByText("Daftar program belum bisa ditampilkan")).toBeVisible(NAV);
    await page.unrouteAll(); await mockProgram(page, { rows: [] }); await page.goto("/program-toko", NAV); await expect(page.locator("main").getByText("Belum ada program yang berjalan")).toBeVisible(NAV);
});

const HARI = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(new Date()), KUNCI = { salesCode: "S-01", custCode: "C-01", principle: "PRINCIPAL SATU", date: HARI };
const PROMO = [{ surat: "SP-CONTOH-8", label: "Diskon bertingkat", sampai: "2026-12-31", barang: 12, poPertama: false, syarat: ["Beli minimal Rp 1.000.000: diskon 5%", "Beli minimal Rp 2.000.000: diskon 7%"], lain: 3 }];
async function bukaKunjungan(page: Page, o: { rows?: ProgramDiToko[]; promo?: object[]; checkin?: boolean; gagal?: boolean } = {}) {
    const kirim: Record<string, unknown>[] = [];
    await page.route("**/api/upload/form-kontrol", (r) => r.fulfill(json({ success: true, url: "/api/uploads/form-kontrol/bukti.jpg" })));
    await page.route("**/api/form-kontrol/**", (r) => {
        const p = new URL(r.request().url()).pathname.replace("/api/form-kontrol/", "");
        if (p === "my-scope") return r.fulfill(json({ role: "salesman", salesCode: "S-01", salesName: "SALES CONTOH", spvName: "SPV CONTOH", allowedSalesCodes: ["S-01"], principles: ["PRINCIPAL SATU"] }));
        if (p === "visit") return r.fulfill(json({ store: { id: "j1", ...KUNCI, salesName: "SALES CONTOH", custName: "TOKO MELATI CONTOH", market: "GT", alamat: "JL. CONTOH 1", kota: "KOTA A", visitFrequency: 4, targetToko: 0 }, sumberOrder: "accapi", titik: null, realisasi: { total: 0, faktur: 0 }, limit: null, stok: [], merch: null,
            ao: o.checkin === false ? null : { id: "a1", status: "not_visited", noOrderReasonCode: null, noOrderNote: null, checkinAt: `${HARI}T08:10:00+08:00`, checkinPhotoUrl: "/api/uploads/form-kontrol/in.jpg", checkoutAt: null, checkoutPhotoUrl: null, invoiceNumber: null, orderRef: null, orderDicatatPada: null } }));
        return r.fulfill(json({ success: true, rows: [] }));
    });
    await page.route((u) => u.pathname === "/api/program-toko", (r) => {
        if (r.request().method() === "POST") { kirim.push(r.request().postDataJSON()); return r.fulfill(json({ ok: true, nomor: "PRG-2026-00001", mirip: "" })); }
        expect(Object.fromEntries(new URL(r.request().url()).searchParams)).toEqual(KUNCI);
        return o.gagal ? r.fulfill(json({ error: "Program toko gagal dibaca." }, 500)) : r.fulfill(json({ ok: true, rows: o.rows ?? [], promo: o.promo ?? [] }));
    });
    await page.route((u) => u.pathname === "/api/keluhan", (r) => r.fulfill(json({ ok: true, rows: [], transaksi: [] })));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/form-kontrol/visit/C-01?${new URLSearchParams({ salesCode: "S-01", principle: "PRINCIPAL SATU", date: HARI })}`, NAV); await expect(page.getByRole("region", { name: "Keluhan toko ini" })).toBeVisible(NAV);
    return { kirim, kartu: page.getByRole("region", { name: "Program toko ini" }) };
}
const DI_TOKO: ProgramDiToko[] = [{ ...program(ID1), toko: toko(ID1, "C-01", "TOKO MELATI CONTOH", { status: "ulang", bukti: bukti({ status: "ditolak", alasan: "Rak depan tidak terlihat" }) }) }, { ...program(ID2, BELI), toko: toko(ID2, "C-01", "TOKO MELATI CONTOH", { masa: "", status: "kurang", realisasi: 3_250_000 }) }];

test("Sales di toko: alasan penolakan terbaca, foto bukti baru terkirim, promo tokonya tampil", async ({ page }) => {
    const { kirim, kartu } = await bukaKunjungan(page, { rows: DI_TOKO, promo: PROMO });
    await expect(kartu).toContainText("Rak depan tidak terlihat"); await expect(kartu).toContainText("kurang Rp 1.750.000"); await kartu.scrollIntoViewIfNeeded(); await potret(page, "kunjungan");
    await kartu.getByRole("button", { name: "Kirim bukti Display rak depan Desember" }).click(); await kartu.getByRole("button", { name: "Kirim bukti", exact: true }).click(); await expect(kartu.getByText("Ambil fotonya dulu.")).toBeVisible();
    await kartu.getByRole("button", { name: /Ambil foto bukti/ }).click(); const kamera = page.getByRole("dialog", { name: "Foto Bukti Kunjungan" }); await kamera.locator('input[type="file"]').setInputFiles({ name: "toko.png", mimeType: "image/png", buffer: PNG }); await kamera.getByRole("button", { name: /Gunakan/ }).click();
    await kartu.getByLabel("Keterangan").fill("Rak sebelah kasir"); await expect(kartu.getByText("Ambil fotonya dulu.")).toBeHidden(); await potret(page, "kunjungan-bukti"); await rapi(page);
    await kartu.getByRole("button", { name: "Kirim bukti", exact: true }).click(); await expect(kartu.getByText("Bukti PRG-2026-00001 terkirim dan menunggu pemeriksaan.")).toBeVisible();
    expect(kirim).toEqual([{ bukti: { id: UUID, programId: ID1, fotoUrl: "/api/uploads/form-kontrol/bukti.jpg", keterangan: "Rak sebelah kasir" }, kunjungan: KUNCI }]);
    await kartu.getByText("Promo yang berlaku untuk toko ini").click(); await expect(kartu).toContainText("Beli minimal Rp 2.000.000: diskon 7%"); await expect(kartu).toContainText("dan 3 tingkat lainnya"); await potret(page, "kunjungan-promo"); await rapi(page);
});

test("Sales di toko: sebelum check-in tombolnya tertutup; tanpa program kartunya tidak ada; gagal dibaca kunjungan tetap jalan", async ({ page }) => {
    const { kartu } = await bukaKunjungan(page, { rows: DI_TOKO, checkin: false }); await expect(kartu.getByRole("button", { name: "Kirim bukti Display rak depan Desember" })).toBeDisabled();
    await page.unrouteAll(); await expect((await bukaKunjungan(page)).kartu).toHaveCount(0);
    await page.unrouteAll(); await expect((await bukaKunjungan(page, { gagal: true })).kartu.getByRole("button", { name: "Baca program lagi" })).toBeVisible();
});
