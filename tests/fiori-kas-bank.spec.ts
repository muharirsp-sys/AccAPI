/*
 * Tujuan: layar Kas dan Bank (owner Q109, Q110, Q141, Q142, Q304-Q314): saldo hanya yang dikonfirmasi, kekurangan kas beserta sebab dan langkahnya, percobaan keadaan, urutan bayar, tagihan toko, impor rekening koran dan pasangannya,
 *   pengaturan, isian yang belum disimpan ditanya dulu, dan tidak ada yang melewati layar di 390 px.
 * Caller: Playwright lokal (LOCAL_AUTH_BYPASS=true). Dependensi: /api/kas di-mock page.route (tanpa DB, tanpa Accurate). Data contoh generik.
 * Side Effects: tangkapan di SHOT_DIR (bawaan test-results/kas-bank).
 */
import { expect, test, type Page } from "@playwright/test";
import { tambahHari } from "../lib/form-kontrol/saran-stok";
import { SKENARIO } from "../lib/kas/aturan";
import type { AkunIni, BarisRencana } from "../lib/kas/db";
import type { BarisModal, IsiArus, IsiBayar, IsiCoba, IsiHariIni, IsiModal, IsiTelusur, IsiTerima, IsiToko } from "../lib/kas/lihat";
import type { BarisBerkas, BarisMutasiIni, CalonLihat } from "../lib/kas/mutasi-db";

const json = (body: object, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify({ ok: status === 200, ...body }) }), NAV = { timeout: 60_000 } as const;
const HARI = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(new Date()), h = (n: number) => tambahHari(HARI, n), tgl = (d: string) => d.split("-").reverse().join("/"), UUID = expect.stringMatching(/^[0-9a-f-]{36}$/), PADA = new Date().toISOString();
const U2 = "11111111-2222-4333-8444-555555555552";
const k = (akun: string, saldo: number, danaKhusus = 0) => ({ id: "11111111-2222-4333-8444-555555555551", akun, tanggal: h(-1), saldo, danaKhusus, sumber: "lihat_bank" as const, catatan: "", olehNama: "PETUGAS CONTOH", pada: PADA });
const akun = (no: string, nama: string, x: Partial<AkunIni>): AkunIni => ({ akun: no, nama, jenis: "bank", buku: 1_234_567_890, bukuPada: PADA, konfirmasi: null, lama: false, masuk: 0, keluar: 0, kini: null, ...x });
const AKUN = [akun("110901", "BANK CONTOH REKENING OPERASIONAL SATU", { konfirmasi: k("110901", 4_200_000_000, 200_000_000), masuk: 300_000_000, keluar: 0, kini: 4_500_000_000 }), akun("110902", "BANK CONTOH DUA", {}), akun("110801", "KAS KECIL CONTOH", { jenis: "tunai", konfirmasi: k("110801", 25_000_000), kini: 25_000_000, lama: true }), akun("110999", "CEK DAN BG", { jenis: "tidak" })];
const HARIINI: IsiHariIni = {
    tersedia: null, belum: ["BANK CONTOH DUA"], minimum: 2_000_000_000, akun: AKUN,
    posisi: [{ kunci: "bank", nama: "Saldo bank", nilai: null, ket: "1 dari 2 akun belum dikonfirmasi" }, { kunci: "tunai", nama: "Kas fisik", nilai: 25_000_000, ket: "1 akun, akhir kemarin" }, { kunci: "setoran", nama: "Setoran dalam perjalanan", nilai: null, ket: "Baru bisa dihitung sesudah rekening koran diimpor" }, { kunci: "giro", nama: "Giro belum cair", nilai: 80_000_000, jumlah: 3, ket: "Masih dipegang atau sudah disetor ke bank" }, { kunci: "piutang", nama: "Piutang toko", nilai: 9_800_000_000, jumlah: 2134, ket: "Tagihan yang belum lunas" }],
    tugas: [{ kunci: "saldo", judul: "Saldo belum dikonfirmasi", ket: "Isi saldo bank dan kas supaya kas yang tersedia bisa dihitung", jumlah: 1, bagian: "hari", mendesak: true }, { kunci: "bayar", judul: "Pembayaran jatuh dalam 7 hari", ket: "Termasuk yang sudah lewat jatuh tempo", nilai: 3_100_000_000, jumlah: 14, bagian: "bayar", mendesak: false }],
    sumber: [{ nama: "Saldo buku Accurate", pada: PADA, lama: false }, { nama: "Pembayaran ke pemasok", pada: "2026-12-01T00:00:00Z", lama: true }, { nama: "Pengajuan pembayaran", pada: null, lama: true }],
};
/** Kas turun sampai di bawah minimum pada hari ke-9, lalu pulih. */
function arus(panjang: number, saldo: number | null): IsiArus {
    const awal = saldo ?? 0, harian = Array.from({ length: panjang }, (_, i) => { const utama = awal - 3.1e9 * Math.sin(Math.min(i, 18) / 18 * Math.PI) + i * 2e7; return { hari: h(i), hati: Math.round(utama - i * 4e7), utama: Math.round(utama), baik: Math.round(utama + i * 2.5e7) }; }), lebar = panjang <= 30 ? 1 : panjang === 91 ? 7 : 30;
    const rows = Array.from({ length: Math.ceil(panjang / lebar) }, (_, i) => { const a = harian[i * lebar], b = harian[Math.min((i + 1) * lebar, panjang) - 1]; return { dari: a.hari, sampai: b.hari, masuk: 1_250_000_000, keluar: 1_100_000_000, saldo: { hati: b.hati, utama: b.utama, baik: b.baik } }; });
    const s = (kode: keyof typeof SKENARIO) => { const r = harian.reduce((a, x) => (x[kode] < a[kode] ? x : a)); return { kode, label: SKENARIO[kode].label, ket: SKENARIO[kode].ket, masuk: 37_500_000_000, keluar: 33_000_000_000, akhir: harian[panjang - 1][kode], terendah: { hari: r.hari, masuk: 0, keluar: 0, saldo: r[kode] }, kurang: saldo !== null && r[kode] < 2e9 ? { mulai: h(6), nilai: 2e9 - r[kode], pada: r.hari } : null }; };
    return { hari: panjang, sampai: h(panjang - 1), saldo, belum: saldo === null ? ["BANK CONTOH DUA"] : [], minimum: 2_000_000_000, adaRencana: saldo !== null, info: { dasar: h(-1), pada: PADA, takFaktur: 120, takNilai: 640_000_000 }, ketepatan: [{ dari: h(-7), sampai: h(-1), hari: 7, perkiraan: 11_000_000_000, nyata: 10_000_000_000 }], rows, harian, utangLama: { n: 12, nilai: 900_000_000 },
        skenario: [s("hati"), s("utama"), s("baik")], rincian: { lama: 21_000_000_000, baru: 16_000_000_000, pasti: 500_000_000, utang: 24_000_000_000, rencana: 1_000_000_000, beli: 8_000_000_000 },
        sebab: saldo === null ? [] : [{ jenis: "bayar", teks: "PT PEMASOK CONTOH SATU: 4 pembayaran jatuh sebelum tanggal itu", nilai: 2_100_000_000 }, { jenis: "telat", teks: "TOKO CONTOH BESAR biasanya membayar 12 hari lewat jatuh tempo", nilai: 450_000_000 }], langkah: saldo === null ? [] : [{ teks: "Tagih 5 toko dengan tagihan lewat terbesar", nilai: 1_300_000_000 }, { teks: "Mundurkan pembayaran yang belum mendesak, paling lama 14 hari", nilai: 800_000_000 }] };
}
const ringkas = (akhir: number, rendah: number, kurang: IsiCoba["hasil"]["kurang"]) => ({ masuk: 100_000_000_000, keluar: 98_000_000_000, akhir, terendah: { hari: h(20), masuk: 0, keluar: 0, saldo: rendah }, kurang });
const COBA = (buruk: boolean): IsiCoba => ({ saldo: 4_500_000_000, belum: [], minimum: 2_000_000_000, normal: ringkas(6e9, 2.5e9, null), hasil: buruk ? ringkas(3e9, 0.7e9, { mulai: h(12), nilai: 1_300_000_000, pada: h(20) }) : ringkas(6e9, 2.5e9, null), tambahan: buruk ? 1_800_000_000 : 0, besar: [{ nama: "TOKO CONTOH BESAR", nilai: 900_000_000 }], rows: [{ dari: h(0), sampai: h(6), normal: 4e9, hasil: buruk ? 3e9 : 4e9 }], langkah: buruk ? [{ teks: "Tahan pembelian barang yang stoknya masih cukup", nilai: 5_000_000_000 }] : [] });
const u = (n: number, tingkat: 1 | 2 | 3 | 4, x: Partial<IsiBayar["rows"][number]>): IsiBayar["rows"][number] => ({ id: String(n), nomor: `LPB/2612/000${n}`, pemasok: "PT PEMASOK CONTOH SATU", divisi: "DIVISI A", jatuhTempo: h(n), nilai: 500_000_000, diajukan: null, kosong: 0, tingkat, alasan: [`Jatuh tempo ${n} hari lagi`], semula: h(n), usul: h(n), takCukup: false, ...x });
const BAYAR: IsiBayar = { rows: [u(1, 1, { diajukan: h(1), alasan: ["Sudah diajukan untuk ditransfer dalam 1 hari", "Jatuh tempo 1 hari lagi"] }), u(2, 2, { jatuhTempo: h(-3), semula: h(-3), usul: h(0), alasan: ["Lewat jatuh tempo 3 hari", "4 barang DIVISI A sedang kosong, kiriman berikutnya bisa tertahan"] }), u(5, 4, { pemasok: "PT PEMASOK CONTOH DUA", usul: h(9) }), u(6, 4, { pemasok: "PT PEMASOK CONTOH DUA", takCukup: true })],
    bisa: true, belum: [], minimum: 2_000_000_000, lama: [{ pemasok: "PT PEMASOK CONTOH TIGA", n: 12, nilai: 900_000_000, tertua: "2025-03-01" }], retur: [{ pemasok: "PT PEMASOK CONTOH EMPAT", n: 5, nilai: 310_000_000, tertua: "2026-01-10" }], ajuan: [{ id: "a1", nomor: "LPB/2602/0009", jenis: "SPPD", principal: "PRINCIPAL CONTOH", tanggal: "2026-02-03", nilai: 75_000_000, ditransfer: false, sppd: "009/II/2026", bayarNomor: "", dibukukan: false, muka: false }] };
const TERIMA: IsiTerima = { semua: 2, rows: [{ kode: "C-CT0001", nama: "TOKO CONTOH BESAR SEJAHTERA ABADI", divisi: "DIVISI A", faktur: 9, sisa: 450_000_000, lewat: 120_000_000, tempo: h(2), kira: h(14), umur: 42, umurAkhir: 60, lewatBiasa: 12 }, { kode: "C-CT0002", nama: "TOKO CONTOH BARU", divisi: "DIVISI A", faktur: 1, sisa: 2_500_000, lewat: 0, tempo: h(20), kira: null, umur: null, umurAkhir: null, lewatBiasa: null }] };
const TOKO: IsiToko = { faktur: [{ id: 1, nomor: "INV/2612/0001", nama: "TOKO CONTOH BESAR", tanggal: h(-28), tempo: h(2), total: 50_000_000, sisa: 50_000_000, kira: h(14) }], tagih: [{ tanggal: h(-4), status: "tidak", nominal: null, alasan: "JANJI_BAYAR", catatan: "Minta minggu depan" }], kebiasaan: { faktur: 34, awal: 20, umur: 42, akhir: 60, lewat: 12 } };
const m = (id: number, ket: string, nilai: number, x: Partial<BarisMutasiIni> = {}): BarisMutasiIni => ({ id, akun: "110901", namaAkun: "BANK CONTOH REKENING OPERASIONAL SATU", tanggal: h(-2), ket, nilai, pasangan: [], usulan: null, ...x });
const MUTASI: Record<string, BarisMutasiIni[]> = { asing: [m(1, "TRSF E-BANKING CR 2412/FTSCY/WS95031 TOKO CONTOH BESAR", 5_002_500)], usulan: [m(2, "SETORAN TUNAI", 7_000_000, { usulan: { pasang: [{ jenis: "setoran", rujukan: h(-3), nilai: 7_000_000, judul: tgl(h(-3)) }], bukti: "Nilainya sama dengan setoran Kasir tanggal itu" } }), m(4, "TRF DARI TOKO CONTOH KEMBAR", 2_000_000, { usulan: { pasang: [], bukti: "2 dokumen bernilai sama, pilih yang benar" } })], pasang: [m(3, "BIAYA ADM", -15_000, { pasangan: [{ jenis: "bank", rujukan: "", nilai: 15_000, judul: "", cara: "otomatis", bukti: "Keterangannya biaya bank", olehNama: "" }] })] };
const CALON: CalonLihat[] = [{ jenis: "pelunasan", rujukan: "71", judul: "110901.2026.12.00071", nama: "TOKO CONTOH BESAR", tanggal: h(-2), nilai: 3_000_000 }, { jenis: "pelunasan", rujukan: "72", judul: "110901.2026.12.00072", nama: "TOKO CONTOH BESAR", tanggal: h(-2), nilai: 2_000_000 }, { jenis: "pelunasan", rujukan: "73", judul: "110901.2026.12.00073", nama: "TOKO CONTOH LAIN", tanggal: h(-1), nilai: 9_000_000 }];
const BERKAS: BarisBerkas[] = [{ id: 4, akun: "110901", namaAkun: "BANK CONTOH REKENING OPERASIONAL SATU", nama: "mutasi-contoh-desember-2026.csv", dari: h(-9), sampai: h(-2), saldoAkhir: 4_200_000_000, baris: 210, baru: 198, olehNama: "PETUGAS CONTOH", pada: PADA, batalNama: null, batalAlasan: "" }];
const mk = (bulan: string, divisi: string, siklus: number): BarisModal => ({ bulan, divisi, piutang: 9e9, penjualan: 1.8e10, persediaan: 6e9, pokok: 1.5e10, utang: 7e9, pembelian: 1.6e10, stok: 36, tagih: 45, bayar: 39, siklus });
const MODAL: IsiModal = { bulan: ["2026-12", "2026-11"], total: [mk("2026-12", "", 42), mk("2026-11", "", 47)], rows: [mk("2026-12", "?", 12), mk("2026-12", "DIVISI A", 50)], lalu: [mk("2026-11", "DIVISI A", 44)], cakupan: { ada: 900, semua: 1000 } };
const TELUSUR: IsiTelusur = { temuan: [{ jenis: "jual", judul: "INV/2612/0001", pihak: "TOKO CONTOH BESAR", sisa: 0, langkah: [{ nama: "Faktur penjualan", nomor: "INV/2612/0001", tanggal: h(-28), nilai: 50_000_000, ket: `Jatuh tempo ${tgl(h(2))}` }, { nama: "Pelunasan", nomor: "110901.2026.12.00071", tanggal: h(-2), nilai: 50_000_000, ket: "" }], ujung: "Lunas di Accurate. Mutasi banknya belum dipasangkan." }] };
const RENCANA: BarisRencana[] = [{ id: "11111111-2222-4333-8444-555555555559", masuk: false, jenis: "gaji", keterangan: "Gaji karyawan", akun: "110901", nominal: 600_000_000, mulai: "2026-12-28", ulang: "bulanan", sampai: null, aktif: true, diubahNama: "KEPALA CONTOH", versi: "v1" }];
const PERIKSA = { jumlah: 3, baru: 2, dari: h(-3), sampai: h(-1), masuk: 12_000_000, keluar: 15_000, saldoAwal: 1, saldoAkhir: 4_211_985_000, putus: 0, dilewati: 0, mundur: 0, duaArti: false, contoh: [{ tanggal: h(-3), ket: "SETORAN TUNAI", nilai: 7_000_000, saldo: null, kembar: 0, sidik: "" }], buku: 1_234_567_890 };

async function mock(page: Page, isi: { hak?: object; hari?: Partial<IsiHariIni>; saldo?: number | null; bayar?: Partial<IsiBayar>; gagal?: string; periksa?: object } = {}) {
    const kirim: { aksi: string; [k: string]: unknown }[] = [];
    await page.route((x) => x.pathname === "/api/kas", (r) => {
        if (r.request().method() === "POST") { const x = r.request().postDataJSON(); kirim.push(x); return isi.gagal === x.aksi ? r.fulfill(json({ error: "Datanya sudah diubah orang lain. Muat ulang lalu coba lagi." }, 409)) : r.fulfill(json(x.aksi === "periksa_berkas" ? { ...PERIKSA, ...isi.periksa } : x.aksi === "simpan_berkas" ? { id: 5, baru: 2, terpasang: isi.periksa ? null : 1, dikonfirmasi: x.konfirmasi === true } : x.aksi === "batal_berkas" ? { dilepas: 3 } : {})); }
        const q = new URL(r.request().url()).searchParams, b = q.get("bagian") ?? "", jawab: Record<string, object> = {
            hari: { ...HARIINI, ...isi.hari, hariIni: HARI, hak: { catat: true, atur: true, ...isi.hak } }, arus: arus(Number(q.get("hari") ?? 1), isi.saldo === undefined ? 4_500_000_000 : isi.saldo), coba: COBA(q.has("mundur")), bayar: { ...BAYAR, ...isi.bayar }, terima: q.get("cari") ? { rows: [], semua: 0 } : TERIMA, toko: TOKO,
            mutasi: { rows: MUTASI[q.get("keadaan") ?? "asing"], hitung: { asing: 1, usulan: 1, pasang: 1 } }, calon: { rows: q.get("cari") ? [CALON[2]] : CALON }, berkas: { rows: BERKAS }, modal: MODAL, telusur: q.get("cari") === "INV/2612/0001" ? TELUSUR : { temuan: [] }, riwayat: { rows: [{ ...k("110901", 4_200_000_000, 200_000_000), batalNama: null }, { ...k("110901", 1_000), id: U2, batalNama: "KEPALA CONTOH" }] },
            atur: { setelan: { minimum: 2_000_000_000, akun: {}, versi: "s1" }, akun: AKUN, rencana: RENCANA } };
        return r.fulfill(isi.gagal === b ? json({ error: "Data belum bisa dibaca. Coba lagi sebentar." }, 503) : json(jawab[b] ?? {}));
    });
    return kirim;
}
/** Layarnya digulung di dalam `main`: tingginya disamakan dulu supaya seluruh isinya terpotret. */
async function potret(page: Page, nama: string) {
    const v = page.viewportSize()!, tinggi = await page.evaluate(() => Math.max(document.querySelector("main")?.scrollHeight ?? 0, document.documentElement.scrollHeight)); await page.setViewportSize({ width: v.width, height: Math.min(tinggi + 80, 4000) });
    await page.screenshot({ path: `${process.env.SHOT_DIR ?? "test-results/kas-bank"}/kas-${nama}.png` }); await page.setViewportSize(v);
}
const rapi = async (page: Page) => expect(await page.evaluate(() => { const x = document.querySelector("main"); return Math.max(document.documentElement.scrollWidth - document.documentElement.clientWidth, x ? x.scrollWidth - x.clientWidth : 0); })).toBeLessThanOrEqual(1);
const buka = async (page: Page, bagian: string, lebar = 1366) => { await page.setViewportSize({ width: lebar, height: 900 }); await page.goto(`/kas-bank?bagian=${bagian}`, NAV); return page.locator("main"); };
/** Peringatan React (kunci kembar, susunan HTML salah) ikut menggagalkan uji. */
let keluhan: string[] = [];
test.beforeEach(async ({ page }) => { keluhan = []; page.on("console", (x) => { if (x.type() === "error" && !/Failed to load resource/.test(x.text())) keluhan.push(x.text().slice(0, 400)); }); page.on("pageerror", (x) => keluhan.push(x.message)); await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" }); });
test.afterEach(() => expect(keluhan).toEqual([]));

test("hari ini: tanpa konfirmasi tidak ada angka, saldo diisi lewat dialog, riwayatnya bisa dibatalkan", async ({ page }) => {
    const kirim = await mock(page), main = await buka(page, "hari"), dialog = page.getByRole("dialog");
    await expect(main.getByText("Belum bisa dihitung. 1 dari 3 akun belum dikonfirmasi.")).toBeVisible(NAV); await expect(main.getByText("CEK DAN BG")).toHaveCount(0); await expect(main.getByText("Lebih lama dari biasanya")).toBeVisible(); await expect(main.getByText("Belum pernah terbaca")).toBeVisible(); await potret(page, "hari"); await rapi(page);
    await main.getByRole("button", { name: "Semua akun (4)" }).click(); await expect(main.getByText("CEK DAN BG").first()).toBeVisible();
    await main.getByRole("button", { name: "Isi saldo", exact: true }).nth(1).click(); const simpan = dialog.getByRole("button", { name: "Konfirmasi saldo" }), hariIni = dialog.getByText("Pengeluaran rutin bertanggal hari ini dianggap sudah keluar dari saldo ini."), tanggal = dialog.getByLabel("Saldo akhir tanggal"); await expect(hariIni).toHaveCount(0); await tanggal.fill(HARI); await expect(hariIni).toBeVisible(); await rapi(page); await tanggal.fill(h(-1)); await expect(hariIni).toHaveCount(0); await expect(simpan).toHaveAttribute("title", "Isi saldonya dengan angka");
    await dialog.getByLabel(/^Saldo \(Rp\)/).fill("1.250.000.000,50"); await dialog.getByLabel(/^Dana khusus/).fill("2.000.000.000"); await expect(simpan).toHaveAttribute("title", "Dana khusus melebihi saldonya"); await dialog.getByLabel(/^Dana khusus/).fill("50.000.000"); await expect(dialog.getByText("Selisih dengan buku")).toBeVisible();
    await dialog.getByRole("button", { name: "Batal", exact: true }).click(); await expect(page.getByText("Tinggalkan isian ini?")).toBeVisible(); await page.getByRole("button", { name: "Lanjut mengisi" }).click(); await simpan.click();
    await expect(main.getByText("Saldo BANK CONTOH DUA dikonfirmasi.")).toBeVisible(); expect(kirim.at(-1)).toEqual({ aksi: "konfirmasi", id: UUID, akun: "110902", tanggal: h(-1), saldo: 1_250_000_000.5, danaKhusus: 50_000_000, catatan: "" });
    await main.getByRole("button", { name: "Rincian BANK CONTOH REKENING OPERASIONAL SATU" }).first().click(); await expect(main.getByText(/Diganti atau dibatalkan KEPALA CONTOH/).filter({ visible: true }).first()).toBeVisible(); await main.getByRole("button", { name: "Batalkan", exact: true }).click(); await dialog.getByRole("button", { name: "Batalkan konfirmasi" }).click();
    expect(kirim.at(-1)).toEqual({ aksi: "batal_konfirmasi", id: "11111111-2222-4333-8444-555555555551" });
    await main.getByRole("button", { name: /Pembayaran jatuh dalam 7 hari/ }).click(); await expect(page).toHaveURL(/bagian=bayar/); await expect(main.getByRole("heading", { name: "Urutan pembayaran" })).toBeVisible();
});

test("hari ini: saldo di bawah minimum, dan akun yang hanya melihat tidak diberi tombol", async ({ page }) => {
    await mock(page, { hak: { catat: false, atur: false }, hari: { tersedia: 1_500_000_000, belum: [], tugas: [] } }); const main = await buka(page, "hari");
    await expect(main.getByText("Rp 1.500.000.000")).toBeVisible(NAV); await expect(main.getByText("Di bawah saldo minimum Rp 2.000.000.000.")).toBeVisible(); await expect(main.getByText("Tidak ada yang menunggu")).toBeVisible(); await expect(main.getByRole("button", { name: "Isi saldo", exact: true })).toHaveCount(0);
    await main.getByRole("button", { name: "Mutasi bank" }).click(); await expect(main.getByText("TRSF E-BANKING", { exact: false }).first()).toBeVisible(); await expect(main.getByRole("button", { name: /Impor rekening koran|Pilih dokumen|Batalkan impor/ })).toHaveCount(0);
    await main.getByRole("button", { name: "Atur", exact: true }).click(); await expect(main.getByRole("textbox", { name: /^Saldo minimum/ })).toBeDisabled(); await expect(main.getByRole("button", { name: /^Tambah$|Simpan pengaturan/ })).toHaveCount(0);
});

test("arus kas: kekurangan disebut waktunya, nilainya, sebabnya, dan langkahnya; grafiknya bisa dibaca dengan papan ketik", async ({ page }) => {
    await mock(page); const main = await buka(page, "arus");
    await expect(main.getByRole("heading", { name: "Kas diperkirakan kurang" })).toBeVisible(NAV); await expect(main.getByText(`Mulai di bawah batas ${tgl(h(6))}.`, { exact: false })).toBeVisible(); await expect(main.getByText("Tagih 5 toko dengan tagihan lewat terbesar")).toBeVisible(); await expect(main.getByText("Terlalu tinggi 10%")).toBeVisible(); await expect(main.getByText("Pengeluaran rutin belum diisi.")).toHaveCount(0);
    const grafik = main.getByRole("group", { name: /^Grafik perkiraan saldo/ }); await grafik.focus(); await page.keyboard.press("ArrowRight"); await page.keyboard.press("ArrowRight"); await expect(grafik.getByRole("status")).toContainText(tgl(h(2))); await expect(grafik.getByRole("status")).toContainText("Hati-hati"); await potret(page, "arus"); await rapi(page);
    await main.getByRole("button", { name: "13 minggu" }).click(); await expect(main.getByRole("heading", { name: "Per minggu" })).toBeVisible(); await main.getByRole("button", { name: "12 bulan" }).click(); await expect(main.getByRole("heading", { name: "Per bulan" })).toBeVisible(); await rapi(page);
    await main.getByRole("button", { name: "Hari ini" }).last().click(); await expect(main.getByRole("heading", { name: "Per hari" })).toBeVisible(); await expect(main.getByRole("group", { name: /^Grafik/ })).toHaveCount(0);
    await page.emulateMedia({ colorScheme: "dark" }); await main.getByRole("button", { name: "30 hari" }).click(); await grafik.hover(); await potret(page, "arus-gelap");
});

test("arus kas: tanpa saldo tidak ada grafik dan tidak ada klaim cukup atau kurang", async ({ page }) => {
    await mock(page, { saldo: null }); const main = await buka(page, "arus");
    await expect(main.getByText("Saldo belum dikonfirmasi.")).toBeVisible(NAV); await expect(main.getByText("Pengeluaran rutin belum diisi.")).toBeVisible(); await expect(main.getByRole("group", { name: /^Grafik/ })).toHaveCount(0); await expect(main.getByText("Saldo terendah")).toHaveCount(0); await expect(main.getByText("Selisih berjalan").first()).toBeVisible();
    await main.getByRole("button", { name: "Buka daftar saldo" }).click(); await expect(page).toHaveURL(/bagian=hari/);
});

test("coba keadaan: isian diperiksa, hasilnya dibandingkan, tidak ada yang dikirim untuk disimpan", async ({ page }) => {
    const kirim = await mock(page), main = await buka(page, "coba"), mundur = main.getByLabel(/^Penerimaan pelanggan mundur/), hitung = main.getByRole("button", { name: "Hitung" });
    await mundur.fill("45", NAV); await expect(main.getByText("Paling besar 30")).toBeVisible(); await expect(hitung).toBeDisabled(); await mundur.fill("14"); await hitung.click();
    await expect(main.getByText("Akibatnya dalam 13 minggu")).toBeVisible(); await expect(main.getByText("Rp 1.800.000.000").first()).toBeVisible(); await expect(main.getByText("Tahan pembelian barang yang stoknya masih cukup")).toBeVisible(); await potret(page, "coba"); await rapi(page);
    await main.getByRole("button", { name: "Kosongkan" }).click(); await expect(mundur).toHaveValue(""); await expect(main.getByRole("heading", { name: "13 minggu ke depan" })).toBeVisible(); expect(kirim).toEqual([]);
});

test("pembayaran: urutan, usulan tanggal, kas yang belum cukup, dan yang perlu diperiksa", async ({ page }) => {
    await mock(page); const main = await buka(page, "bayar");
    await expect(main.getByText("Kas belum cukup untuk 1 pembayaran senilai Rp 500.000.000.")).toBeVisible(NAV); await expect(main.getByText(`Mundur ke ${tgl(h(9))}`).first()).toBeVisible(); await expect(main.getByText("Dahulukan").filter({ visible: true }).first()).toBeVisible(); await expect(main.getByRole("heading", { name: "Pengajuan lama belum ditransfer" })).toBeVisible(); await expect(main.getByText("PT PEMASOK CONTOH TIGA").first()).toBeVisible(); await potret(page, "bayar"); await rapi(page);
    await main.getByRole("combobox", { name: "Pemasok" }).selectOption("PT PEMASOK CONTOH DUA"); await expect(main.getByText("Dahulukan").filter({ visible: true })).toHaveCount(0); await main.getByRole("combobox", { name: "Keadaan" }).selectOption("1"); await expect(main.getByText("Tidak ada yang cocok").filter({ visible: true }).first()).toBeVisible();
});

test("penerimaan: jatuh tempo resmi dan perkiraan terpisah, rincian toko, dan pencarian yang kosong", async ({ page }) => {
    await mock(page); const main = await buka(page, "terima");
    await expect(main.getByText("Umur 42 hari, paling lama 60 hari").filter({ visible: true }).first()).toBeVisible(NAV); await expect(main.getByText("Belum cukup riwayat").filter({ visible: true }).first()).toBeVisible(); await main.getByRole("button", { name: /Rincian TOKO CONTOH BESAR/ }).first().click(); await expect(main.getByText("Janji bayar di kunjungan berikut. Minta minggu depan").filter({ visible: true }).first()).toBeVisible(); await expect(main.getByText(/Biasanya 12 hari lewat jatuh tempo/).filter({ visible: true }).first()).toBeVisible(); await potret(page, "terima"); await rapi(page);
    await main.getByLabel("Cari toko").fill("tidak ada"); await main.getByRole("button", { name: "Cari", exact: true }).click(); await expect(main.getByText("Toko tidak ditemukan").filter({ visible: true }).first()).toBeVisible();
});

test("mutasi: usulan diterima, dua dokumen dan biaya bank menutup satu mutasi, dilepas, dan berkas dibatalkan", async ({ page }) => {
    const kirim = await mock(page), main = await buka(page, "mutasi"), dialog = page.getByRole("dialog");
    await main.getByRole("button", { name: "Pilih dokumen" }).first().click(NAV); const simpan = dialog.getByRole("button", { name: "Simpan pasangan" }); await expect(simpan).toHaveAttribute("title", "Pilih dokumennya"); await dialog.getByRole("checkbox").nth(0).check(); await expect(simpan).toHaveAttribute("title", "Masih kurang Rp 2.002.500");
    await dialog.getByRole("checkbox").nth(1).check(); await dialog.getByLabel("Selisih Rp 2.500 adalah biaya bank").check(); await potret(page, "pasang"); await simpan.click();
    expect(kirim.at(-1)).toEqual({ aksi: "pasang", mutasiId: 1, pasang: [{ jenis: "pelunasan", rujukan: "71", nilai: 3_000_000 }, { jenis: "pelunasan", rujukan: "72", nilai: 2_000_000 }, { jenis: "bank", rujukan: "", nilai: 2500 }], catatan: "" }); await expect(main.getByText("Pasangan mutasi tersimpan.")).toBeVisible();
    await main.getByRole("button", { name: "Pilih dokumen" }).first().click(); await dialog.getByLabel("Cari dokumen").fill("LAIN"); await dialog.getByRole("button", { name: "Cari", exact: true }).click(); await expect(dialog.getByRole("checkbox")).toHaveCount(1); await dialog.getByRole("checkbox").check(); await expect(dialog.getByText(/Sisa dokumennya Rp 3\.997\.500 menunggu transfer lain/)).toBeVisible();
    await dialog.getByLabel(/^Milik apa/).selectOption("lain"); await expect(simpan).toHaveAttribute("title", "Isi catatannya"); await dialog.getByLabel(/^Catatan/).fill("Pinjaman pemilik"); await simpan.click(); expect(kirim.at(-1)).toEqual({ aksi: "pasang", mutasiId: 1, pasang: [{ jenis: "lain", rujukan: "", nilai: 5_002_500 }], catatan: "Pinjaman pemilik" });
    await main.getByRole("button", { name: /Ada usulan/ }).click(); await expect(main.getByText("Beberapa dokumen cocok").filter({ visible: true }).first()).toBeVisible(); await expect(main.getByRole("button", { name: "Terima usulan" }).filter({ visible: true })).toHaveCount(1); await potret(page, "usulan"); await main.getByRole("button", { name: "Terima usulan" }).first().click(); await expect(main.getByText("Usulan pasangan diterima.")).toBeVisible(); expect(kirim.at(-1)).toEqual({ aksi: "pasang", mutasiId: 2, pasang: [{ jenis: "setoran", rujukan: h(-3), nilai: 7_000_000 }], catatan: "" });
    await main.getByRole("button", { name: /Terpasang/ }).click(); await potret(page, "mutasi"); await main.getByRole("button", { name: "Lepaskan" }).first().click(); await dialog.getByRole("button", { name: "Lepaskan" }).click(); expect(kirim.at(-1)).toEqual({ aksi: "lepas", mutasiId: 3 });
    await main.getByRole("button", { name: "Batalkan impor" }).first().click(); await dialog.getByLabel(/^Alasannya/).fill("Salah rekening"); await dialog.getByRole("button", { name: "Batalkan impor" }).click(); expect(kirim.at(-1)).toEqual({ aksi: "batal_berkas", id: 4, alasan: "Salah rekening" }); await expect(main.getByText(/3 pasangan dilepas/)).toBeVisible(); await rapi(page);
});

test("impor: CSV dibaca sebagai teks, diperiksa dulu, lalu disimpan beserta saldonya", async ({ page }) => {
    const kirim = await mock(page), main = await buka(page, "mutasi"), dialog = page.getByRole("dialog");
    await main.getByRole("button", { name: "Impor rekening koran" }).click(NAV); const simpan = dialog.getByRole("button", { name: "Simpan mutasi" }); await expect(simpan).toHaveAttribute("title", "Pilih rekeningnya"); await dialog.getByLabel(/^Rekening/).selectOption("110901");
    await dialog.getByLabel(/^Berkas/).setInputFiles({ name: "contoh.csv", mimeType: "text/csv", buffer: Buffer.from("Tanggal,Keterangan,Debet,Kredit,Saldo\n03/04/2026,SETORAN TUNAI,,\"7.000.000,00\",\"8.000.000,00\"\n") }); await expect(dialog.getByText("2 dari 3")).toBeVisible();
    expect(kirim.at(-1)).toEqual({ aksi: "periksa_berkas", akun: "110901", nama: "contoh.csv", rows: [["Tanggal", "Keterangan", "Debet", "Kredit", "Saldo"], ["03/04/2026", "SETORAN TUNAI", expect.anything(), "7.000.000,00", "8.000.000,00"].map((x) => (typeof x === "string" ? x : null))] });
    await expect(dialog.getByLabel("Pakai saldo akhirnya sebagai saldo yang dikonfirmasi")).toBeChecked(); await potret(page, "impor"); await simpan.click(); expect(kirim.at(-1)).toMatchObject({ aksi: "simpan_berkas", akun: "110901", konfirmasi: true }); await expect(main.getByText("2 mutasi tersimpan. 1 langsung terpasang. Saldonya dikonfirmasi.")).toBeVisible();
});

test("impor: baris yang tidak terbaca dan tanggal yang tertukar diberitahukan, dan saldonya tidak dipakai", async ({ page }) => {
    const kirim = await mock(page, { periksa: { dilewati: 2, mundur: 1, duaArti: true } }), main = await buka(page, "mutasi"), dialog = page.getByRole("dialog");
    await main.getByRole("button", { name: "Impor rekening koran" }).click(NAV); await dialog.getByLabel(/^Rekening/).selectOption("110901"); await dialog.getByLabel(/^Berkas/).setInputFiles({ name: "contoh.csv", mimeType: "text/csv", buffer: Buffer.from("a,b\n1,2\n") });
    await expect(dialog.getByText("2 baris tidak terbaca.")).toBeVisible(); await expect(dialog.getByText("Tanggalnya bisa dibaca dua cara.")).toBeVisible(); await expect(dialog.getByText("Tanggal tidak berurutan di 1 baris.")).toBeVisible(); await expect(dialog.getByLabel("Pakai saldo akhirnya sebagai saldo yang dikonfirmasi")).toHaveCount(0); await potret(page, "impor-peringatan"); await rapi(page);
    await page.setViewportSize({ width: 344, height: 780 }); await expect(dialog.getByText("Tanggal tidak berurutan di 1 baris.")).toBeVisible(); await potret(page, "ponsel-impor-peringatan"); await rapi(page); await page.setViewportSize({ width: 1366, height: 900 });
    await dialog.getByRole("button", { name: "Simpan mutasi" }).click(); expect(kirim.at(-1)).toMatchObject({ aksi: "simpan_berkas", konfirmasi: false }); await expect(main.getByText("2 mutasi tersimpan. Pasangannya belum sempat dicari, dan dicoba lagi paling lama satu jam.")).toBeVisible();
});

test("impor: berkas yang ditolak server menyebut sebabnya dan tidak bisa disimpan", async ({ page }) => {
    await mock(page, { gagal: "periksa_berkas" }); const main = await buka(page, "mutasi"), dialog = page.getByRole("dialog");
    await main.getByRole("button", { name: "Impor rekening koran" }).click(NAV); await dialog.getByLabel(/^Rekening/).selectOption("110901"); await dialog.getByLabel(/^Berkas/).setInputFiles({ name: "contoh.csv", mimeType: "text/csv", buffer: Buffer.from("a,b\n1,2\n") });
    await expect(dialog.getByText("Berkasnya belum bisa dipakai.")).toBeVisible(); await expect(dialog.getByRole("button", { name: "Simpan mutasi" })).toBeDisabled();
});

test("modal kerja dan telusur", async ({ page }) => {
    await mock(page); const main = await buka(page, "modal");
    await expect(main.getByText("100 dari 1.000 baris LPB belum punya harga beli.")).toBeVisible(NAV); await expect(main.getByText("Naik 6 hari dari bulan lalu").first()).toBeVisible(); await expect(main.getByText("Divisi belum diketahui").first()).toBeVisible(); await potret(page, "modal"); await rapi(page);
    await main.getByRole("button", { name: "Telusur" }).click(); await main.getByLabel("Nomor faktur penjualan atau LPB").fill("INV/2612/0001"); await main.getByRole("button", { name: "Telusuri" }).click(); await expect(main.getByText("Lunas di Accurate. Mutasi banknya belum dipasangkan.")).toBeVisible(); await potret(page, "telusur"); await rapi(page);
    await main.getByLabel("Nomor faktur penjualan atau LPB").fill("TIDAKADA"); await main.getByRole("button", { name: "Telusuri" }).click(); await expect(main.getByText("Dokumen tidak ditemukan")).toBeVisible();
});

test("atur: pengeluaran rutin ditambah dan dihentikan, setelan disimpan, penolakan server tidak menghapus isian", async ({ page }) => {
    const kirim = await mock(page, { gagal: "setelan" }), main = await buka(page, "atur"), dialog = page.getByRole("dialog");
    await main.getByRole("button", { name: "Tambah", exact: true }).click(NAV); await dialog.getByLabel(/^Jenis/).selectOption("sewa"); await dialog.getByLabel(/^Keterangan/).fill("Sewa gudang contoh"); await dialog.getByLabel(/^Nominal/).fill("12.500.000"); await dialog.getByLabel(/^Tanggal pertama/).fill(h(5)); await expect(dialog.getByRole("button", { name: "Simpan", exact: true })).toHaveAttribute("title", "Pilih rekeningnya"); await expect(dialog.getByLabel(/^Dibayar dari/).locator("option")).toHaveCount(4); await dialog.getByLabel(/^Dibayar dari/).selectOption("110902"); await potret(page, "rencana"); await dialog.getByRole("button", { name: "Simpan", exact: true }).click();
    expect(kirim.at(-1)).toEqual({ aksi: "rencana", id: UUID, masuk: false, jenis: "sewa", keterangan: "Sewa gudang contoh", akun: "110902", nominal: 12_500_000, mulai: h(5), ulang: "bulanan", sampai: null, aktif: true, versi: "" }); await expect(main.getByText("Sewa gudang contoh tersimpan.")).toBeVisible();
    await main.getByRole("button", { name: /Gaji karyawan/ }).click(); await dialog.getByLabel("Berhenti dihitung").check(); await dialog.getByRole("button", { name: "Simpan", exact: true }).click(); expect(kirim.at(-1)).toMatchObject({ aksi: "rencana", akun: "110901", aktif: false, versi: "v1", nominal: 600_000_000 }); await potret(page, "atur"); await rapi(page);
    const minimum = main.getByRole("textbox", { name: /^Saldo minimum/ }); await expect(minimum).toHaveValue("2.000.000.000"); await minimum.fill("3.000.000.000"); await main.getByLabel("BANK CONTOH DUA").selectOption("tidak"); await main.getByRole("button", { name: "Simpan pengaturan" }).click();
    await expect(main.getByText("Datanya sudah diubah orang lain.", { exact: false })).toBeVisible(); await expect(minimum).toHaveValue("3.000.000.000"); expect(kirim.at(-1)).toMatchObject({ aksi: "setelan", minimum: 3_000_000_000, versi: "s1", akun: { "110902": "tidak", "110901": "bank" } });
    // Dialog lain yang dibuka lalu ditutup tidak mematikan penjaga isian pengaturan.
    await main.getByRole("button", { name: "Tambah", exact: true }).click(); await dialog.getByRole("button", { name: "Batal", exact: true }).click(); await expect(dialog).toHaveCount(0);
    await main.getByRole("button", { name: "Arus kas" }).click(); await expect(page.getByText("Tinggalkan isian ini?")).toBeVisible(); await page.getByRole("button", { name: "Tinggalkan", exact: true }).click(); await expect(page).toHaveURL(/bagian=arus/);
});

test("gagal dimuat menyebut sebabnya dan bisa dicoba lagi", async ({ page }) => {
    await mock(page, { gagal: "arus" }); const main = await buka(page, "arus"); await expect(main.getByText("Arus kas belum bisa ditampilkan")).toBeVisible(NAV); await expect(main.getByText(/Data belum bisa dibaca/)).toBeVisible();
});

test("ponsel 390: semua bagian muat dan tombolnya bisa disentuh", async ({ page }) => {
    await mock(page); await buka(page, "hari", 390); const main = page.locator("main"), pilih = main.getByRole("combobox", { name: "Bagian" });
    for (const [kode, tanda] of [["hari", "Yang bisa dipakai"], ["arus", "Kas diperkirakan kurang"], ["coba", "Keadaan yang dicoba"], ["bayar", "Urutan pembayaran"], ["terima", "Tagihan per toko"], ["mutasi", "Berkas yang sudah diimpor"], ["modal", "Berapa lama uang tertahan"], ["telusur", "Telusuri dokumen"], ["atur", "Saldo minimum dan akun"]] as const) {
        await pilih.selectOption(kode, NAV); await expect(main.getByRole("heading", { name: kode === "hari" ? "Uang yang bisa dipakai" : tanda })).toBeVisible(); await potret(page, `ponsel-${kode}`); await rapi(page);
    }
});

test("ponsel 390: tiap dialog dan rincian tetap muat sesudah diisi", async ({ page }) => {
    await mock(page); const main = await buka(page, "hari", 390), dialog = page.getByRole("dialog"), pilih = main.getByRole("combobox", { name: "Bagian" });
    const muat = async (nama: string) => { await expect(dialog).toBeVisible(); expect(await dialog.evaluate((e) => Math.max(e.scrollWidth - e.clientWidth, e.getBoundingClientRect().right - window.innerWidth))).toBeLessThanOrEqual(1); await page.screenshot({ path: `${process.env.SHOT_DIR ?? "test-results/kas-bank"}/kas-ponsel-dialog-${nama}.png` }); await rapi(page); };
    await main.getByRole("button", { name: "Isi saldo", exact: true }).first().click(NAV); await dialog.getByLabel(/^Saldo \(Rp\)/).fill("123.456.789.012,75"); await dialog.getByLabel(/^Dana khusus/).fill("999.999.999.999"); await muat("saldo"); await dialog.getByRole("button", { name: "Batal", exact: true }).click(); await page.getByRole("button", { name: "Tinggalkan", exact: true }).click();
    await main.getByRole("button", { name: /Rincian BANK CONTOH REKENING/ }).first().click(); await expect(main.getByText(/Diganti atau dibatalkan/).filter({ visible: true }).first()).toBeVisible(); await rapi(page);
    await pilih.selectOption("arus"); const grafik = main.getByRole("group", { name: /^Grafik/ }); await grafik.click({ position: { x: 30, y: 60 } }); await expect(grafik.getByRole("status")).toBeVisible(); await rapi(page);
    await pilih.selectOption("coba"); await main.getByLabel(/^Klaim tertunda/).fill("999.999.999.999.999"); await expect(main.getByText("Paling besar 100.000.000.000")).toBeVisible(); await rapi(page);
    await pilih.selectOption("terima"); await main.getByRole("button", { name: /Rincian TOKO CONTOH BESAR/ }).first().click(); await expect(main.getByText(/Biasanya 12 hari lewat jatuh tempo/).filter({ visible: true }).first()).toBeVisible(); await rapi(page);
    await pilih.selectOption("mutasi"); await main.getByRole("button", { name: "Pilih dokumen" }).first().click(); await dialog.getByRole("checkbox").nth(0).check(); await dialog.getByRole("checkbox").nth(1).check(); await muat("pasang"); await dialog.getByRole("button", { name: "Batal", exact: true }).click(); await page.getByRole("button", { name: "Tinggalkan", exact: true }).click();
    await main.getByRole("button", { name: "Impor rekening koran" }).click(); await dialog.getByLabel(/^Rekening/).selectOption("110901"); await dialog.getByLabel(/^Berkas/).setInputFiles({ name: "rekening-koran-bank-contoh-operasional-desember-2026.csv", mimeType: "text/csv", buffer: Buffer.from("a,b\n1,2\n") }); await expect(dialog.getByText("2 dari 3")).toBeVisible(); await muat("impor"); await dialog.getByRole("button", { name: "Batal", exact: true }).click(); await page.getByRole("button", { name: "Tinggalkan", exact: true }).click();
    await main.getByRole("button", { name: /Ada usulan/ }).click(); await expect(main.getByRole("button", { name: "Terima usulan" }).filter({ visible: true }).first()).toBeVisible(); await rapi(page); await main.getByRole("button", { name: /Terpasang/ }).click(); await expect(main.getByRole("button", { name: "Lepaskan" }).filter({ visible: true }).first()).toBeVisible(); await rapi(page);
    await pilih.selectOption("telusur"); await main.getByLabel("Nomor faktur penjualan atau LPB").fill("INV/2612/0001"); await main.getByRole("button", { name: "Telusuri" }).click(); await expect(main.getByText("Lunas di Accurate. Mutasi banknya belum dipasangkan.")).toBeVisible(); await rapi(page);
    await pilih.selectOption("atur"); await main.getByRole("button", { name: "Tambah", exact: true }).click(); await dialog.getByLabel(/^Keterangan/).fill("Cicilan kendaraan operasional kantor pusat dan cabang"); await dialog.getByLabel(/^Nominal/).fill("999.999.999.999"); await dialog.getByLabel(/^Dibayar dari/).selectOption("110901"); await muat("rencana");
});
