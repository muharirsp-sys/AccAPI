/*
 * Tujuan: layar Dana Marketing (owner Q241-Q247): dana yang bisa dipakai, yang perlu diputuskan, sumber dana baru, buku dana, izin bayar saat dana kurang, sumber tiap dokumen, pindah dana, banding laporan principal, pilihan pemakaian,
 *   isian yang belum disimpan ditanya dulu, tombol sesuai izin, dan tidak ada yang melewati layar di ponsel.
 * Caller: Playwright lokal (LOCAL_AUTH_BYPASS=true). Dependensi: /api/dana di-mock page.route (tanpa DB, tanpa Accurate). Data contoh generik.
 * Side Effects: tangkapan di SHOT_DIR (bawaan test-results/dana).
 */
import { expect, test, type Page } from "@playwright/test";
import { hitungBuku, jumlahBuku, type Catatan } from "../lib/dana/aturan";
import type { BarisBuku, BarisDokumen, BarisPindah, BarisSumber, IsiDana, IsiPilihan, IsiRincian, LaporanIni } from "../lib/dana/lihat";
import { tambahHari } from "../lib/form-kontrol/saran-stok";

const json = (body: object, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify({ ok: status === 200, ...body }) }), NAV = { timeout: 60_000 } as const;
const HARI = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(new Date()), h = (n: number) => tambahHari(HARI, n), tgl = (d: string) => d.split("-").reverse().join("/"), UUID = expect.stringMatching(/^[0-9a-f-]{36}$/), PADA = new Date().toISOString();
const id = (n: number) => `11111111-2222-4333-8444-55555555555${n}`, JT = 1_000_000;
const buku = (x: Partial<Record<Catatan["jenis"], number>>) => hitungBuku(Object.entries(x).map(([jenis, nilai]) => ({ jenis: jenis as Catatan["jenis"], nilai: nilai! })));
const sumber = (n: number, nama: string, x: Partial<BarisSumber>): BarisSumber => ({ id: id(n), principal: "KNR", namaPrincipal: "PT PRINCIPAL KENARI SEJAHTERA", nama, jenis: "anggaran", cabang: "", area: "", merek: "", program: "", mulai: h(-60), berakhir: h(90), bolehPindah: false, ketentuan: "", bukti: `SK/00${n}/2026`, aktif: true, versi: `v${n}`, masa: "berlaku", kurang: {}, buku: buku({}), ...x } as BarisSumber);
const SUMBER = [
    sumber(1, "Anggaran promo triwulan 4", { buku: buku({ awal: 100 * JT, masuk: 50 * JT, realisasi: 30 * JT, cadang: 20 * JT, rencana: 15 * JT }), bolehPindah: true, ketentuan: "Boleh dipindah sesudah surat persetujuan principal" }),
    sumber(2, "Perjanjian dagang tahunan", { jenis: "perjanjian", berakhir: h(12), masa: "hampir", cabang: "DIVISI A", merek: "MEREK CONTOH", buku: buku({ awal: 40 * JT }) }),
    sumber(3, "Program khusus kasir", { principal: "MLT", namaPrincipal: "PT PRINCIPAL MELATI", jenis: "program", buku: buku({ awal: 5 * JT, cadang: 8 * JT }), kurang: { off1: 3 * JT } }),
    sumber(4, "Kompensasi lama", { aktif: false, masa: "lewat", berakhir: h(-10), buku: buku({ awal: 1 * JT, realisasi: 1 * JT }) }),
];
const POKOK = [{ code: "KNR", nama: "PT PRINCIPAL KENARI SEJAHTERA", aktif: true }, { code: "MLT", nama: "PT PRINCIPAL MELATI", aktif: true }];
const RINGKAS: IsiDana = { sumber: SUMBER, total: jumlahBuku(SUMBER.filter((s) => s.aktif).map((s) => s.buku)), klaim: { lengkap: false, hari: 40, semua: 112 } as IsiDana["klaim"], principal: POKOK, contoh: 12, tugas: [
    { kode: "kurang:off1", judul: "Dana kurang Rp 3.000.000 untuk OFF/2612/0001", ket: "Program khusus kasir. Sudah disetujui OM, pembayarannya ditahan.", mendesak: true, bagian: "dokumen", sumberId: id(3) },
    { kode: "pindah", judul: "1 permintaan pindah dana", ket: "Menunggu keputusan penyetuju.", mendesak: true, bagian: "pindah" }, { kode: `hampir:${id(2)}`, judul: "Perjanjian dagang tahunan hampir berakhir", ket: "Rp 40.000.000 belum terpakai.", mendesak: true, bagian: "pilihan", sumberId: id(2) }] };
const b = (n: number, macam: string, nilai: number, x: Partial<BarisBuku>): BarisBuku => ({ id: id(n), tanggal: h(-n), macam, nomor: `NK/2612/000${n}`, ket: "Sesuai laporan principal", nilai, tahap: "tercatat", oleh: "PETUGAS CONTOH", ...x });
const BUKU: BarisBuku[] = [b(1, "Pengajuan OFF Program", -8 * JT, { nomor: "OFF/2612/0001", tahap: "cadang", kurang: 3 * JT, kaitan: { id: id(8), jenis: "off", rujukan: "off1" } }), b(2, "Dana masuk", 50 * JT, { mutasi: "masuk" }), b(3, "Koreksi", -1 * JT, { mutasi: "koreksi", tahap: "batal", ket: "Dibatalkan KEPALA CONTOH: salah ketik" }), b(5, "Kwitansi promo toko", -4 * JT, { nomor: "110901.2026.12.00005", tahap: "abai", kaitan: { id: id(6), jenis: "toko", rujukan: "5:1" }, ket: "Sebelum saldo awal, jadi sudah termasuk di dalamnya" }), b(4, "Kwitansi promo toko", -2 * JT, { nomor: "110901.2026.12.00071", kaitan: { id: id(7), jenis: "toko", rujukan: "71:1" }, ket: "TOKO CONTOH BESAR SEJAHTERA ABADI. INV/2612/0001" })];
const LAPORAN: LaporanIni[] = [{ id: id(6), nama: "laporan-saldo-principal-contoh-desember-2026.xlsx", dari: h(-30), sampai: h(-1), saldoAkhir: 97 * JT, saldoKita: 100 * JT, olehNama: "PETUGAS CONTOH", pada: PADA, baris: 9, banding: {
    cocok: 4, bedaTanggal: [{ laporan: { tanggal: h(-9), ket: "PROMO 0003", nilai: -2 * JT }, kita: { id: "k1", tanggal: h(-6), nomor: "OFF/2612/0003", ket: "", nilai: -2 * JT }, hari: 3 }], bedaNilai: [{ laporan: { tanggal: h(-5), ket: "PROMO 0004", nilai: -5 * JT }, kita: { id: "k2", tanggal: h(-5), nomor: "OFF/2612/0004", ket: "", nilai: -4 * JT }, selisih: -1 * JT }],
    ganda: [{ tanggal: h(-4), ket: "PROMO 0005", nilai: -1 * JT }], tidakDiKita: [{ tanggal: h(-3), ket: "BIAYA ADMIN PAMERAN DESEMBER", nilai: -1 * JT }], tidakDiPrincipal: [] } as unknown as LaporanIni["banding"] }];
const dok = (n: number, jenis: BarisDokumen["jenis"], x: Partial<BarisDokumen>): BarisDokumen => ({ jenis, rujukan: `off${n}`, nomor: `OFF/2612/000${n}`, tanggal: h(-n), principal: "KNR", pihak: "3 toko", ket: "PROMO PAKET LEBARAN CONTOH", nilai: 4 * JT, keadaan: "Menunggu persetujuan", kaitan: null, sudahDi: "", ...x });
const DOKUMEN: Record<string, BarisDokumen[]> = { off: [dok(2, "off", {}), dok(1, "off", { principal: "MLT", keadaan: "Disetujui OM, belum dibayar", kaitan: { id: id(8), sumberId: id(3), nama: "Program khusus kasir", kurang: 3 * JT, izin: null } })],
    toko: [dok(3, "toko", { rujukan: "71:1", nomor: "110901.2026.12.00071", pihak: "TOKO CONTOH BESAR SEJAHTERA ABADI", keadaan: "", sudahDi: "OFF/2612/0009" }), dok(4, "toko", { rujukan: "72:1", nomor: "110901.2026.12.00072", keadaan: "", principal: "" })], beli: [] };
const PINDAH = (mintaId: string): BarisPindah[] => [{ id: id(5), principal: "KNR", dariId: id(1), dari: "Anggaran promo triwulan 4", keId: id(2), ke: "Perjanjian dagang tahunan", nilai: 10 * JT, alasan: "Sisa triwulan tidak terpakai", bukti: "Surat 12/KNR", ketentuan: "Boleh dipindah sesudah surat persetujuan principal", status: "menunggu", mintaId, mintaNama: "PETUGAS CONTOH", mintaPada: PADA, putusNama: null, putusPada: null, putusCatatan: "", saldo: { dariSebelum: 100 * JT, dariSesudah: 90 * JT, keSebelum: 40 * JT, keSesudah: 50 * JT } }];
const PILIHAN: IsiPilihan = { sampai: h(-1), barang: 30, pilihan: [{ cara: "stok", biasa: 60 * JT, danaBiasa: 3 * JT, sanggup: 800 * JT, naik: 1233, untung: 70 * JT, risiko: ["2 barang tidak terjual 28 hari terakhir"], barang: [{ itemNo: "K1", nama: "SABUN CUCI PIRING CONTOH 800 ML ISI 12", dpp28: 40 * JT, stokNilai: 90 * JT, cukupHari: 140, margin: 0.1, tokoBerhenti: 4 }, { itemNo: "K2", nama: "BARANG DIAM", dpp28: 0, stokNilai: 5 * JT, cukupHari: null, margin: null, tokoBerhenti: 0 }] }] };

async function mock(page: Page, isi: { hak?: object; ringkas?: Partial<IsiDana>; gagal?: string; mintaId?: string } = {}) {
    const kirim: { aksi: string; [k: string]: unknown }[] = [], minta: URLSearchParams[] = [];
    await page.route((x) => x.pathname === "/api/dana", (r) => {
        if (r.request().method() === "POST") { const x = r.request().postDataJSON(); kirim.push(x); return r.fulfill(isi.gagal === x.aksi ? json({ error: "Datanya baru saja diubah orang lain. Muat ulang lalu coba lagi." }, 409) : json({ versi: "baru" })); }
        const q = new URL(r.request().url()).searchParams, bagian = q.get("bagian") ?? ""; minta.push(q);
        const s = SUMBER.find((x) => x.id === q.get("id")) ?? SUMBER[0], rincian: IsiRincian = { sumber: s, buku: BUKU, laporan: LAPORAN }, rows = (DOKUMEN[q.get("jenis") ?? "off"] ?? []).filter((x) => q.get("belum") !== "1" || !x.kaitan);
        const jawab: Record<string, object> = { ringkas: { ...RINGKAS, ...isi.ringkas, hariIni: HARI, hak: { catat: true, setuju: true, id: "saya", ...isi.hak } }, rincian, dokumen: { rows, jumlah: rows.length, nilai: rows.reduce((n, x) => n + x.nilai, 0) }, pindah: { rows: PINDAH(isi.mintaId ?? "lain") }, pilihan: PILIHAN };
        return r.fulfill(isi.gagal === bagian ? json({ error: "Data belum bisa dibaca. Coba lagi sebentar." }, 503) : json(jawab[bagian] ?? {}));
    });
    return { kirim, minta };
}
/** Layarnya digulung di dalam `main`: tingginya disamakan dulu supaya seluruh isinya terpotret. */
async function potret(page: Page, nama: string) {
    const v = page.viewportSize()!, tinggi = await page.evaluate(() => Math.max(document.querySelector("main")?.scrollHeight ?? 0, document.documentElement.scrollHeight)); await page.setViewportSize({ width: v.width, height: Math.min(tinggi + 80, 4000) });
    await page.screenshot({ path: `${process.env.SHOT_DIR ?? "test-results/dana"}/dana-${nama}.png` }); await page.setViewportSize(v);
}
const rapi = async (page: Page) => expect(await page.evaluate(() => { const x = document.querySelector("main"); return Math.max(document.documentElement.scrollWidth - document.documentElement.clientWidth, x ? x.scrollWidth - x.clientWidth : 0); })).toBeLessThanOrEqual(1);
const buka = async (page: Page, kueri: string, lebar = 1366) => { await page.setViewportSize({ width: lebar, height: 900 }); await page.goto(`/dana-marketing?${kueri}`, NAV); return page.locator("main"); };
/** Peringatan React (kunci kembar, susunan HTML salah) ikut menggagalkan uji. */
let keluhan: string[] = [];
test.beforeEach(async ({ page }) => { keluhan = []; page.on("console", (x) => { if (x.type() === "error" && !/Failed to load resource/.test(x.text())) keluhan.push(x.text().slice(0, 400)); }); page.on("pageerror", (x) => keluhan.push(x.message)); await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" }); });
test.afterEach(() => expect(keluhan).toEqual([]));

test("saldo: jumlah dari sumber yang dibuka, tugas membuka tempatnya, sumber baru disimpan lengkap", async ({ page }) => {
    const { kirim } = await mock(page), main = await buka(page, "bagian=sumber"), dialog = page.getByRole("dialog");
    // 100 + 40 - 3 juta; sumber yang ditutup tidak ikut.
    await expect(main.getByText("Rp 137.000.000", { exact: true })).toBeVisible(NAV); await expect(main.getByText("Kompensasi lama")).toHaveCount(0); await expect(main.getByText(/baru terbaca 40 dari 112 hari/)).toBeVisible(); await potret(page, "saldo"); await rapi(page);
    await main.getByRole("button", { name: "Termasuk yang ditutup (1)" }).click(); await expect(main.getByText("Kompensasi lama").first()).toBeVisible();
    await main.getByRole("button", { name: "Tambah sumber dana" }).click(); const simpan = dialog.getByRole("button", { name: "Simpan" }); await expect(simpan).toHaveAttribute("title", "Pilih principalnya");
    await dialog.getByLabel(/^Principal/).selectOption("KNR"); await dialog.getByLabel(/^Nama sumber dana/).fill("Anggaran 2027"); await dialog.getByLabel(/^Nomor surat/).fill("SK/77/2026"); await dialog.getByLabel(/^Mulai berlaku/).fill(h(0)); await dialog.getByLabel(/^Berakhir/).fill(h(-1)); await expect(simpan).toHaveAttribute("title", "Tanggal berakhir sebelum tanggal mulai");
    await dialog.getByLabel(/^Berakhir/).fill(h(30)); await dialog.getByLabel(/membolehkan dana ini dipindah/).check(); await expect(simpan).toHaveAttribute("title", "Tulis ketentuan pemindahannya"); await dialog.getByLabel(/^Ketentuan pemakaian/).fill("Boleh sesudah surat"); await potret(page, "sumber-baru");
    await dialog.getByRole("button", { name: "Batal", exact: true }).click(); await expect(page.getByText("Tinggalkan isian ini?")).toBeVisible(); await page.getByRole("button", { name: "Lanjut mengisi" }).click(); await simpan.click();
    await expect(main.getByText("Anggaran 2027 tersimpan. Catat saldo awalnya.")).toBeVisible(); await expect(page.getByText("Tinggalkan isian ini?")).toHaveCount(0); expect(kirim.at(-1)).toEqual({ aksi: "sumber", id: UUID, principal: "KNR", nama: "Anggaran 2027", jenis: "anggaran", cabang: "", area: "", merek: "", program: "", mulai: h(0), berakhir: h(30), bolehPindah: true, ketentuan: "Boleh sesudah surat", bukti: "SK/77/2026", aktif: true, versi: "" });
    await expect(page).toHaveURL(/sumber=[0-9a-f-]{36}/);
});

test("tugas membuka dokumen, pindah, dan pilihan; belum ada sumber menjelaskan langkahnya", async ({ page }) => {
    await mock(page); const main = await buka(page, "bagian=sumber");
    await main.getByRole("button", { name: /Dana kurang Rp 3.000.000/ }).click(NAV); await expect(page).toHaveURL(/bagian=dokumen&principal=MLT/); await expect(main.getByRole("heading", { name: "Sumber dana tiap dokumen" })).toBeVisible();
    await page.goto("/dana-marketing", NAV); await main.getByRole("button", { name: /hampir berakhir/ }).click(NAV); await expect(page).toHaveURL(/bagian=pilihan/); await expect(main.getByText(/berakhir .* 13 hari lagi/)).toBeVisible();
    await page.unrouteAll(); await mock(page, { ringkas: { sumber: [], tugas: [], total: buku({}) } }); await page.goto("/dana-marketing", NAV); await expect(main.getByText("Belum ada sumber dana")).toBeVisible(NAV); await expect(main.getByRole("button", { name: "Tambah sumber dana" })).toHaveCount(1); await expect(main.getByText("Perlu diputuskan")).toHaveCount(0); await potret(page, "kosong");
});

test("buku: catat dana, izinkan pembayaran yang dananya kurang, lepaskan kwitansi, batalkan catatan", async ({ page }) => {
    const { kirim } = await mock(page), main = await buka(page, `bagian=sumber&sumber=${id(1)}`), dialog = page.getByRole("dialog");
    await expect(main.getByRole("heading", { name: "Anggaran promo triwulan 4" })).toBeVisible(NAV); await expect(main.getByText("Menjadi Rp 85.000.000 bila pengajuan senilai Rp 15.000.000 yang masih menunggu disetujui semua.")).toBeVisible(); await expect(main.getByText("Dana kurang Rp 3.000.000").first()).toBeVisible(); await potret(page, "buku"); await rapi(page);
    await expect(main.getByText("Tidak dihitung", { exact: true }).first()).toBeVisible(); await expect(main.getByText("Sebelum saldo awal, jadi sudah termasuk di dalamnya").first()).toBeVisible();
    await main.getByRole("button", { name: "Catat dana" }).click(); const simpan = dialog.getByRole("button", { name: "Simpan" }); await expect(dialog.getByLabel(/^Jenis/).locator("option")).toHaveText(["Dana masuk", "Dikembalikan ke principal", "Koreksi"]);
    await dialog.getByLabel(/^Jenis/).selectOption("kembali"); await dialog.getByLabel(/^Nilai/).fill("150.000.000"); await dialog.getByLabel(/^Nomor bukti/).fill("NK/1"); await expect(simpan).toHaveAttribute("title", "Melebihi dana yang bisa dipakai");
    await dialog.getByLabel(/^Jenis/).selectOption("koreksi"); await dialog.getByLabel(/^Nilai/).fill("-2.500.000"); await expect(simpan).toHaveAttribute("title", "Tulis alasan koreksinya"); await dialog.getByLabel(/^Keterangan/).fill("Salah catat"); await expect(dialog.getByText("Rp 97.500.000")).toBeVisible(); await simpan.click();
    await expect(main.getByText("Koreksi Rp 2.500.000 tersimpan.")).toBeVisible(); expect(kirim.at(-1)).toEqual({ aksi: "mutasi", id: UUID, sumberId: id(1), jenis: "koreksi", tanggal: HARI, nilai: -2_500_000, bukti: "NK/1", keterangan: "Salah catat" });
    await main.getByRole("button", { name: "Izinkan bayar" }).click(); await dialog.getByLabel(/^Asal dana tambahan/).fill("Surat tambahan 9/KNR"); await dialog.getByRole("button", { name: "Izinkan bayar" }).click(); await expect(main.getByText("Pembayaran OFF/2612/0001 diizinkan.")).toBeVisible(); expect(kirim.at(-1)).toEqual({ aksi: "izinkan", kaitanId: id(8), alasan: "Surat tambahan 9/KNR", kurang: 3 * JT });
    await main.getByRole("button", { name: "Lepaskan" }).last().click(); await dialog.getByRole("button", { name: "Lepaskan" }).click(); await expect(main.getByText("Dokumen dilepas dari sumber dana ini.")).toBeVisible(); expect(kirim.at(-1)).toEqual({ aksi: "pilih_sumber", jenis: "toko", rujukan: "71:1", kaitanId: id(7), sumberId: null });
    await main.getByRole("button", { name: "Batalkan", exact: true }).click(); await dialog.getByLabel(/^Alasannya/).fill("Salah bukti"); await dialog.getByRole("button", { name: "Batalkan catatan" }).click(); await expect(main.getByText("Catatan dibatalkan.")).toBeVisible(); expect(kirim.at(-1)).toEqual({ aksi: "batal_mutasi", id: id(2), alasan: "Salah bukti" });
    await main.getByRole("button", { name: "Kembali ke daftar sumber dana" }).click(); await expect(main.getByRole("heading", { name: "Dana yang bisa dipakai" })).toBeVisible();
});

test("laporan principal: yang berbeda dikelompokkan, berkas diperiksa arahnya sebelum dikirim", async ({ page }) => {
    const { kirim } = await mock(page), main = await buka(page, `bagian=sumber&sumber=${id(1)}`), dialog = page.getByRole("dialog");
    for (const t of ["Tidak ada di catatan kita (1)", "Nilainya berbeda (1)", "Tertulis dua kali di laporan principal (1)", "Tanggalnya berbeda (1)"]) await expect(main.getByRole("heading", { name: t })).toBeVisible(NAV);
    await expect(main.getByText("4 dari 9")).toBeVisible();
    await main.getByRole("button", { name: "Unggah laporan" }).click(); const kirimnya = dialog.getByRole("button", { name: "Bandingkan" }); await expect(kirimnya).toHaveAttribute("title", "Pilih berkasnya");
    await dialog.getByLabel(/^Berkas/).setInputFiles({ name: "rusak.csv", mimeType: "text/csv", buffer: Buffer.from("nama,umur\nA,1\n") }); await expect(dialog.getByText("Kolomnya tidak dikenali.", { exact: false })).toBeVisible();
    const csv = `Tanggal,Keterangan,Debit,Kredit,Saldo\n${tgl(h(-5))},SALDO TAMBAHAN,0,"5000000","105000000"\n${tgl(h(-3))},PROMO 0009,"2000000",0,"103000000"\n`;
    await dialog.getByLabel(/^Berkas/).setInputFiles({ name: "saldo.csv", mimeType: "text/csv", buffer: Buffer.from(csv) }); await expect(dialog.getByText("Masuk Rp 5.000.000")).toBeVisible(); await dialog.getByLabel(/Arahnya terbalik/).check(); await expect(dialog.getByText("Keluar Rp 5.000.000")).toBeVisible(); await dialog.getByLabel(/Arahnya terbalik/).uncheck(); await expect(dialog.getByLabel(/^Saldo akhir menurut principal/)).toHaveValue("103.000.000"); await potret(page, "laporan"); await kirimnya.click();
    await expect(main.getByText("Laporan principal dibandingkan.")).toBeVisible(); expect(kirim.at(-1)).toEqual({ aksi: "laporan", id: UUID, sumberId: id(1), nama: "saldo.csv", saldoAkhir: 103 * JT, baris: [{ tanggal: h(-5), ket: "SALDO TAMBAHAN", nilai: 5 * JT }, { tanggal: h(-3), ket: "PROMO 0009", nilai: -2 * JT }] });
    await main.getByRole("button", { name: "Hapus laporan ini" }).click(); await dialog.getByRole("button", { name: "Hapus laporan" }).click(); await expect(main.getByText("Laporan dihapus.")).toBeVisible(); expect(kirim.at(-1)).toEqual({ aksi: "batal_laporan", id: id(6) });
});

test("dokumen: sumbernya dipilih per dokumen, yang sudah dihitung lewat OFF tidak bisa dipilih", async ({ page }) => {
    const { kirim } = await mock(page), main = await buka(page, "bagian=dokumen"), dialog = page.getByRole("dialog");
    await main.getByRole("button", { name: "Pilih sumber dana OFF/2612/0002" }).click(NAV); await expect(dialog.getByLabel(/^Sumber dana/).locator("option")).toHaveCount(3); await dialog.getByLabel(/^Sumber dana/).selectOption(id(1)); await expect(dialog.getByText("Memotong dana sesudah disetujui OM")).toBeVisible(); await dialog.getByRole("button", { name: "Simpan" }).click();
    await expect(main.getByText("OFF/2612/0002 memakai Anggaran promo triwulan 4.")).toBeVisible(); expect(kirim.at(-1)).toEqual({ aksi: "pilih_sumber", jenis: "off", rujukan: "off2", kaitanId: null, sumberId: id(1) });
    await main.getByLabel("Hanya yang belum dipilih").uncheck(); await expect(main.getByText("Kurang Rp 3.000.000").first()).toBeVisible(); await potret(page, "dokumen"); await rapi(page);
    await main.getByRole("button", { name: "Kwitansi promo toko" }).click(); await expect(main.getByText("Sudah dihitung di OFF/2612/0009").first()).toBeVisible(); await expect(main.getByRole("button", { name: "Pilih sumber dana 110901.2026.12.00071" })).toHaveCount(0); await expect(main.getByText(/Principalnya belum dikenali/).first()).toBeVisible();
    await main.getByRole("button", { name: "Diganti principal" }).click(); await expect(main.getByText(/Accurate baru terbaca 40 dari 112 hari terakhir/)).toBeVisible();
});

test("dokumen: yang sudah dibayar hanya bisa diganti penyetuju", async ({ page }) => {
    const lunas = dok(8, "off", { keadaan: "Sudah dibayar", terkunci: true, kaitan: { id: id(9), sumberId: id(1), nama: "Dana contoh", kurang: 0, izin: null, abai: "" } });
    for (const [setuju, lebar] of [[false, 1366], [false, 344], [true, 1366]] as const) {
        await page.unrouteAll(); await mock(page, { hak: { setuju } }); await page.route(/\/api\/dana\?bagian=dokumen/, (r) => r.fulfill({ json: { ok: true, rows: [lunas], jumlah: 1, nilai: lunas.nilai } }));
        const main = await buka(page, "bagian=dokumen", lebar); await expect(main.getByText(lunas.nomor).filter({ visible: true }).first()).toBeVisible();
        await expect(main.getByRole("button", { name: `Ganti sumber dana ${lunas.nomor}` })).toHaveCount(setuju ? 1 : 0);
        await expect(main.getByText("Sudah dibayar, hanya penyetuju yang bisa menggantinya").filter({ visible: true })).toHaveCount(setuju ? 0 : 1); await potret(page, `terkunci-${setuju}-${lebar}`); await rapi(page);
    }
});
test("pindah: penyetuju lain memutuskan, peminta hanya bisa membatalkan", async ({ page }) => {
    const { kirim } = await mock(page), main = await buka(page, "bagian=pindah"), dialog = page.getByRole("dialog");
    await expect(main.getByText("Rp 100.000.000 menjadi Rp 90.000.000")).toBeVisible(NAV); await potret(page, "pindah"); await main.getByRole("button", { name: "Setujui" }).click(); await dialog.getByRole("button", { name: "Setujui" }).click(); await expect(main.getByText("Pemindahan dana disetujui.")).toBeVisible(); expect(kirim.at(-1)).toMatchObject({ aksi: "putus_pindah", id: id(5), putusan: "disetujui" });
    await main.getByRole("button", { name: "Minta pindah dana" }).click(); const kirimnya = dialog.getByRole("button", { name: "Kirim permintaan" }); await dialog.getByLabel(/^Dari/).selectOption(id(1)); await dialog.getByLabel(/^Ke/).selectOption(id(2)); await dialog.getByLabel(/^Nilai/).fill("200.000.000"); await expect(kirimnya).toHaveAttribute("title", "Melebihi dana yang bisa dipakai"); await dialog.getByLabel(/^Nilai/).fill("10.000.000"); await expect(dialog.getByText("Rp 40.000.000 menjadi Rp 50.000.000")).toBeVisible();
    await dialog.getByLabel(/^Bukti/).fill("Surat 13"); await dialog.getByLabel(/^Alasan/).fill("Sisa triwulan"); await kirimnya.click(); await expect(main.getByText("Permintaan pindah dana dikirim ke penyetuju.")).toBeVisible(); expect(kirim.at(-1)).toEqual({ aksi: "minta_pindah", id: UUID, dariId: id(1), keId: id(2), nilai: 10 * JT, alasan: "Sisa triwulan", bukti: "Surat 13" });
    await page.unrouteAll(); await mock(page, { mintaId: "saya" }); await page.goto("/dana-marketing?bagian=pindah", NAV); await expect(main.getByText("Permintaan Anda sendiri diputuskan orang lain.")).toBeVisible(NAV); await expect(main.getByRole("button", { name: "Setujui" })).toHaveCount(0);
});

test("pilihan: dihitung dari dana yang dipilih, tanpa menjanjikan kenaikan", async ({ page }) => {
    const { minta } = await mock(page), main = await buka(page, `bagian=pilihan&principal=KNR&sumber=${id(2)}`);
    await expect(main.getByText("Dana ini baru habis bila penjualannya naik 1.233% dari biasanya selama 13 hari.")).toBeVisible(NAV); expect(Object.fromEntries(minta.at(-1)!)).toEqual({ bagian: "pilihan", principal: "KNR", dana: String(40 * JT), potongan: "5", hari: "13" }); await potret(page, "pilihan"); await rapi(page);
    await main.getByLabel(/^Potongan harga/).fill("10"); await expect(main.getByText(/Tekan Hitung pilihan untuk memperbarui/)).toBeVisible(); await main.getByRole("button", { name: "Hitung pilihan" }).click(); await expect.poll(() => minta.at(-1)!.get("potongan")).toBe("10");
    await main.getByLabel(/^Lama program/).fill("0"); await expect(main.getByRole("button", { name: "Hitung pilihan" })).toBeDisabled();
});

test("hanya melihat: tidak ada tombol yang mengubah; gagal dibaca menyebut sebabnya", async ({ page }) => {
    await mock(page, { hak: { catat: false, setuju: false } }); const main = await buka(page, `bagian=sumber&sumber=${id(1)}`);
    await expect(main.getByRole("heading", { name: "Buku dana" })).toBeVisible(NAV); for (const n of ["Catat dana", "Ubah", "Izinkan bayar", "Lepaskan", "Batalkan", "Unggah laporan", "Hapus laporan ini"]) await expect(main.getByRole("button", { name: n, exact: true })).toHaveCount(0);
    await main.getByRole("button", { name: "Sumber tiap dokumen" }).click(); await expect(main.getByText("OFF/2612/0002").first()).toBeVisible(); await expect(main.getByRole("button", { name: /^Pilih sumber/ })).toHaveCount(0);
    await page.unrouteAll(); await mock(page, { gagal: "ringkas" }); await page.goto("/dana-marketing", NAV); await expect(main.getByText(/Data belum bisa dibaca/)).toBeVisible(NAV); await expect(main.getByRole("button", { name: "Coba lagi" })).toBeVisible();
});

test("gagal disimpan: isian tetap ada dan sebabnya tertulis", async ({ page }) => {
    await mock(page, { gagal: "mutasi" }); const main = await buka(page, `bagian=sumber&sumber=${id(1)}`), dialog = page.getByRole("dialog");
    await main.getByRole("button", { name: "Catat dana" }).click(NAV); await dialog.getByLabel(/^Nilai/).fill("1.000.000"); await dialog.getByLabel(/^Nomor bukti/).fill("NK/2"); await dialog.getByRole("button", { name: "Simpan" }).click(); await expect(dialog.getByText(/baru saja diubah orang lain/)).toBeVisible(); await expect(dialog.getByLabel(/^Nilai/)).toHaveValue("1.000.000");
});

test("ponsel: tiap bagian muat di layar", async ({ page }) => {
    await mock(page);
    for (const [bagian, tunggu] of [["bagian=sumber", "Dana yang bisa dipakai"], [`bagian=sumber&sumber=${id(1)}`, "Laporan principal"], ["bagian=dokumen", "Sumber dana tiap dokumen"], ["bagian=pindah", "Pindah dana"], [`bagian=pilihan&principal=KNR&sumber=${id(2)}`, "Dana dan programnya"]] as const) {
        const main = await buka(page, bagian, 390); await expect(main.getByRole("heading", { name: tunggu, exact: true })).toBeVisible(NAV); await expect(main.getByRole("combobox", { name: "Bagian", exact: true })).toBeVisible(); await rapi(page); await potret(page, `hp-${bagian.replace(/[^a-z]+/g, "-").slice(0, 30)}`);
    }
});
test("ponsel: tiap dialog muat di layar", async ({ page }) => {
    await mock(page); const dialog = page.getByRole("dialog"), muat = async (nama: string) => { await rapi(page); expect(await dialog.evaluate((x) => x.scrollWidth - x.clientWidth)).toBeLessThanOrEqual(1); await potret(page, nama); await page.keyboard.press("Escape"); };
    let main = await buka(page, "bagian=sumber", 390); await main.getByRole("button", { name: "Tambah sumber dana" }).click(NAV); await muat("hp-dialog-sumber");
    main = await buka(page, `bagian=sumber&sumber=${id(1)}`, 390); await main.getByRole("button", { name: "Catat dana" }).click(NAV); await muat("hp-dialog-catat"); await main.getByRole("button", { name: "Izinkan bayar" }).click(); await muat("hp-dialog-izin"); await main.getByRole("button", { name: "Unggah laporan" }).click(); await dialog.getByLabel(/^Berkas/).setInputFiles({ name: "laporan-saldo-dana-principal-contoh-triwulan-empat.csv", mimeType: "text/csv", buffer: Buffer.from(`Tanggal,Keterangan,Debit,Kredit\n${tgl(h(-5))},SALDO TAMBAHAN UNTUK PROGRAM AKHIR TAHUN TOKO MODERN,0,5000000\n`) }); await expect(dialog.getByText("Masuk Rp 5.000.000")).toBeVisible(); await muat("hp-dialog-laporan");
    main = await buka(page, "bagian=dokumen", 390); await main.getByRole("button", { name: "Pilih sumber dana OFF/2612/0002" }).click(NAV); await dialog.getByLabel(/^Sumber dana/).selectOption(id(2)); await muat("hp-dialog-pilih");
    main = await buka(page, "bagian=pindah", 390); await main.getByRole("button", { name: "Minta pindah dana" }).click(NAV); await dialog.getByLabel(/^Dari/).selectOption(id(1)); await dialog.getByLabel(/^Ke/).selectOption(id(2)); await dialog.getByLabel(/^Nilai/).fill("10.000.000"); await muat("hp-dialog-pindah");
});
