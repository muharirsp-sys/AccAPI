/* Uji aturan Profil Principal. Yang dijaga: yang belum diketahui tidak pernah menjadi nol, penilaian memakai batas yang disebut di layar, dan nilai untung, utang, dan pembelian tidak bocor ke akun tanpa izin angka. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { bahanNegosiasi, hitungUntung, kondisiPrincipal, margin, nilaiSehat, pertumbuhan, perputaran, susunKesepakatan, tanggalDi, untungKlaim, type Angka, type Fakta, type KodeNilai } from "./aturan.ts";

const JT = 1_000_000;
const angka = (x: Partial<Angka> = {}): Angka => ({ dari: "2026-11-01", sampai: "2026-11-28", dpp: 100 * JT, bruto: 110 * JT, dppPokok: 100 * JT, pokok: 90 * JT, toko: 50, barang: 10, retur: 0, pembelian: 90 * JT, ...x });
const fakta = (x: Partial<Fakta> = {}): Fakta => ({ rentang: [angka(), angka(), angka(), angka()], total: [1000 * JT, 1000 * JT, 1000 * JT, 1000 * JT], marginSemua: 0.1, stok: { nilai: 90 * JT, barang: 10, tanpaHarga: 0, menumpuk: 0 }, utang: null, klaim: { toko: [0, 0, 0, 0], ganti: [0, 0, 0, 0] }, dana: null, pesanan: null, kasus: null, retur: [], returTerbaca: 1, ...x });
const nilai = (f: Fakta, kode: KodeNilai, izin = true) => nilaiSehat(f, izin).find((s) => s.kode === kode)?.nilai;
const kode = (f: Fakta, izin = true) => kondisiPrincipal(f, izin).map((k) => k.kode);

test("Q250: untung bersih baru ada bila semua bagiannya diketahui, dan yang belum diketahui disebut", () => {
    const biaya = { distribusi: 2, simpan: 1, dasar: "Laporan", oleh: "FIN", pada: "" }, a = angka({ retur: 10 * JT }), u = hitungUntung(a, 60 * JT, 3 * JT, biaya);
    assert.ok(Math.abs(u.margin! - 0.1) < 1e-9);
    assert.equal(Math.round(u.kotor!), 9 * JT, "retur mengurangi untung kotor");
    assert.equal(Math.round(u.distribusi!), 2 * JT);
    assert.equal(Math.round(u.simpan!), 560_000, "28 hari dari 30");
    assert.equal(Math.round(u.bersih!), 9 * JT + 3 * JT - 2 * JT - 560_000);
    for (const [x, kata] of [[hitungUntung(a, 0, 3 * JT, null), /distribusi/], [hitungUntung(a, 0, null, biaya), /klaim/], [hitungUntung(angka({ dppPokok: 70 * JT }), 0, 0, biaya), /Harga beli/]] as const) { assert.equal(x.bersih, null); assert.ok(x.belum.some((b) => kata.test(b))); }
    assert.equal(margin(angka({ dppPokok: 79 * JT })), null, "kurang dari 80% penjualan yang harga belinya diketahui");
});

test("untung sesudah klaim memakai semua rentang, karena penggantian datang belakangan", () => {
    const rugi = angka({ pokok: 105 * JT });
    assert.ok(Math.abs(untungKlaim([rugi, rugi], [0, 20 * JT])! - 0.05) < 1e-9);
    assert.equal(untungKlaim([rugi, rugi], null), null);
    assert.equal(untungKlaim([rugi, rugi], [0]), null, "penggantian yang belum lengkap tidak dianggap nol");
    assert.equal(untungKlaim([angka(), angka({ dppPokok: 0, pokok: 0 })], [0, 0]), null);
    // Sama dengan Keuntungan di profil: margin dari penjualan sesudah retur, lalu dibagi penjualan sesudah retur.
    // Berhenti terjual tetapi masih menerima retur: marginnya tetap, bukan tampak lebih untung.
    const kosong = angka({ dpp: 0, bruto: 0, dppPokok: 0, pokok: 0, retur: 50 * JT });
    assert.ok(Math.abs(untungKlaim([kosong, angka()], [0, 0])! - 0.1) < 1e-9);
    assert.equal(untungKlaim([angka({ dpp: 0, dppPokok: 0, pokok: 0 })], [0]), null);
    const r = angka({ retur: 20 * JT });
    assert.ok(Math.abs(untungKlaim([r], [4 * JT])! - (hitungUntung(r, 0, 4 * JT, null).kotor! + 4 * JT) / (80 * JT)) < 1e-9);
});

test("retur yang belum semuanya terbaca disebut, dan tidak membuat untung tampak turun", () => {
    const u = hitungUntung(angka(), 0, 0, null, 0.4);
    assert.ok(u.belum.some((b) => /Baru 40% retur/.test(b)));
    assert.ok(!hitungUntung(angka(), 0, 0, null, 1).belum.some((b) => /retur/.test(b)));
    // Penjualan naik, retur bulan ini sudah terbaca sedangkan retur lama belum.
    const f = (terbaca: number) => fakta({ rentang: [angka({ dpp: 110 * JT, dppPokok: 110 * JT, pokok: 99 * JT, retur: 20 * JT }), angka(), angka(), angka()], returTerbaca: terbaca });
    assert.deepEqual([kode(f(1)).includes("untung_turun"), kode(f(0.4)).includes("untung_turun")], [true, false]);
    const turun = (terbaca: number) => kondisiPrincipal(fakta({ rentang: [angka({ dpp: 110 * JT, dppPokok: 110 * JT, pokok: 105 * JT }), angka(), angka(), angka()], returTerbaca: terbaca }), true).find((k) => k.kode === "untung_turun")!;
    assert.deepEqual([/sebelum dikurangi retur/.test(turun(1).bukti), /sebelum dikurangi retur/.test(turun(0.4).bukti), turun(0.4).dampak.startsWith("Untung kotor sebelum")], [false, true, true]);
});

test("principal yang berhenti terjual dinilai bermasalah, bukan memakai angka lama", () => {
    const henti = fakta({ rentang: [angka({ dpp: 0, bruto: 0, dppPokok: 0, pokok: 0, toko: 0, barang: 0, pembelian: 0 }), angka(), angka(), angka()] });
    assert.equal(pertumbuhan(henti), -1);
    assert.deepEqual([nilai(henti, "pertumbuhan"), nilai(henti, "stok")], ["buruk", "buruk"]);
    assert.match(nilaiSehat(henti, true).find((s) => s.kode === "stok")!.alasan, /Tidak ada penjualan dalam 28 hari terakhir, sedangkan 10 barang/);
    assert.ok(hitungUntung(henti.rentang[0], 0, 0, null).belum.includes("Tidak ada penjualan dalam 28 hari terakhir."));
    // Tidak pernah terjual dalam empat bulan, stoknya masih ada; bila penjualan perusahaan pun belum terbaca, belum dinilai.
    assert.deepEqual([nilai(fakta({ rentang: [] }), "stok"), nilai(fakta({ rentang: [], total: [0, 0, 0, 0] }), "stok"), nilai(fakta({ rentang: [], stok: { nilai: 0, barang: 0, tanpaHarga: 0, menumpuk: 0 } }), "stok")], ["buruk", "belum", "belum"]);
    // Banyak barang tanpa harga beli: harinya tidak ditebak.
    assert.equal(perputaran(fakta({ rentang: [angka({ dppPokok: 50 * JT, pokok: 45 * JT }), angka()] })).kini, null);
    assert.match(nilaiSehat(fakta({ stok: { nilai: 90 * JT, barang: 10, tanpaHarga: 3, menumpuk: 0 } }), true).find((s) => s.kode === "stok")!.catatan!, /^3 barang belum punya harga beli/);
});

test("Q251: tiap penilaian memakai batas yang disebutnya", () => {
    const jual = (n: number) => fakta({ rentang: [angka({ dpp: n * JT }), angka(), angka(), angka()] });
    assert.deepEqual([96, 94, 86, 84].map((n) => nilai(jual(n), "pertumbuhan")), ["baik", "perhatian", "perhatian", "buruk"]);
    assert.equal(pertumbuhan(fakta({ rentang: [angka(), angka()] })), null, "satu rentang pembanding belum cukup");
    assert.deepEqual([20, 100, 200, 400].map((n) => nilai(fakta({ stok: { nilai: n * JT, barang: 1, tanpaHarga: 0, menumpuk: 0 } }), "stok")), ["perhatian", "baik", "perhatian", "buruk"]);
    assert.deepEqual([0, 5, 20].map((n) => nilai(fakta({ utang: { nilai: 100 * JT, lewat: n * JT, faktur: 3 } }), "uang")), ["baik", "perhatian", "buruk"]);
    assert.deepEqual([0, 3, 8].map((h) => nilai(fakta({ pesanan: { jalan: 2, telat: h ? 1 : 0, hari: h } }), "beli")), ["baik", "perhatian", "buruk"]);
    for (const k of ["klaim", "beli", "uang", "kerja"] as const) assert.equal(nilai(fakta(), k), "belum", `${k} tanpa catatan`);
    assert.equal(nilai(fakta({ klaim: null }), "untung"), "belum");
    assert.equal(perputaran(fakta({ rentang: [angka({ pembelian: null }), angka()] })).lalu, null, "pembelian yang belum terbaca tidak menjadi nol");
});

const BANYAK = fakta({
    rentang: [angka({ dpp: 200 * JT, dppPokok: 200 * JT, bruto: 240 * JT, pokok: 196 * JT, pembelian: 2400 * JT }), angka(), angka(), angka()], marginSemua: 0.2, stok: { nilai: 2500 * JT, barang: 9, tanpaHarga: 0, menumpuk: 50 * JT },
    klaim: { toko: [30 * JT, 10 * JT, 10 * JT, 10 * JT], ganti: [1 * JT, 9 * JT, 9 * JT, 9 * JT] }, utang: { nilai: 77 * JT, lewat: 33 * JT, faktur: 2 }, dana: { tersedia: 5 * JT, hampir: { nilai: 4 * JT, berakhir: "2026-12-31" }, kurang: 0 }, pesanan: { jalan: 3, telat: 1, hari: 9 }, retur: [{ nama: "SABUN", bagian: 0.08, nilai: 2 * JT }] });
test("Q253: delapan kondisi muncul bersama buktinya; tanpa sebab tidak ada yang muncul", () => {
    assert.deepEqual(kode(BANYAK).sort(), ["bergantung", "dana", "klaim", "promo_beban", "retur", "stok_lambat", "telat", "untung_turun"]);
    assert.deepEqual(kode(fakta()), []);
    for (const k of kondisiPrincipal(BANYAK, true)) assert.ok(k.bukti && k.dampak && k.pic && k.saran, k.kode);
});

test("tanpa izin angka: untung, utang, dan pembelian tidak disebut", () => {
    const k = kondisiPrincipal(BANYAK, false), s = nilaiSehat(BANYAK, false), semua = JSON.stringify([k, s]);
    assert.ok(!k.some((x) => x.kode === "untung_turun" || x.kode === "promo_beban"));
    assert.ok(!s.some((x) => x.kode === "untung"));
    for (const n of ["77.000.000", "33.000.000", "2.400.000.000", "2.500.000.000", "30.000.000", "margin", "untung kotor"]) assert.ok(!semua.toLowerCase().includes(n), n);
    assert.equal(s.find((x) => x.kode === "uang")!.alasan, "Ada utang yang sudah lewat jatuh tempo.");
    assert.deepEqual(nilaiSehat(BANYAK, true).filter((x) => x.kode !== "untung").map((x) => x.nilai), s.map((x) => x.nilai), "penilaiannya sama, hanya angkanya yang tidak disebut");
});

test("Q255: bahan negosiasi hanya yang ada dasarnya", () => {
    assert.deepEqual(bahanNegosiasi(fakta()), []);
    const h = bahanNegosiasi(BANYAK);
    assert.deepEqual(h.map((x) => x.usul), ["Tambahan margin", "Dukungan distribusi", "Pengurangan target pembelian", "Tambahan anggaran promo", "Ketentuan klaim", "Kepastian pengiriman"]);
    assert.ok(h.every((x) => /\d/.test(x.dasar)), "tiap usul menyebut angkanya");
});

test("Q256: janji disusun dari catatan rapat dengan pihak, orang, dan batas waktunya", () => {
    const j = susunKesepakatan("Hadir: tim sales\n1. Kenari akan mengirim daftar harga paling lambat 5 Januari\n- Kita menyiapkan data stok ke Kenari sebelum 30/12/2026 (Budi)\nCuaca cerah sekali hari itu\n* Target naik 10%, PIC: Sari Dewi", "2026-12-27", ["PT. KENARI SEJAHTERA TBK"]);
    assert.deepEqual(j.map((x) => [x.pihak, x.pic, x.batas]), [["principal", "", "2027-01-05"], ["kita", "Budi", "2026-12-30"], ["kita", "Sari Dewi", null]]);
    assert.deepEqual([tanggalDi("selesai 31/02/2026", "2026-01-01"), tanggalDi("tgl 1 Mei 2027", "2026-12-01"), tanggalDi("tanpa tanggal", "2026-12-01"), tanggalDi("3 toko dan 5 agt", "2026-07-01")], [null, "2027-05-01", null, "2026-08-05"]);
    // Angka biasa di catatan rapat bukan tanggal.
    for (const x of ["Principal akan menambah diskon 10-12 persen", "Target naik 2.5 persen", "Kirim 1/2 karton contoh", "Target 10.12 miliar", "Batas 5-10 hari", "Batas waktu 7-10 hari kerja", "Kirim per 3/4 karton", "Telepon 0812-11-12", "Harga 12.500 sampai 1.500.000", "Rasio 24/7", "Kode 01-02-1950", "Pakai versi 2.1.25", "Pakai versi 12.01.25", "VERSI: 12.01.25"]) assert.equal(tanggalDi(x, "2026-12-27"), null, x);
    for (const [x, t] of [["Kirim sebelum 5/1", "2027-01-05"], ["Tanggal 30-12 kirim data", "2026-12-30"], ["paling lambat 15/1.", "2027-01-15"], ["selesai 5.1.2027", "2027-01-05"], ["batas waktu: 3/2", "2027-02-03"], ["Diskon 10-12 persen sampai 31/01/2027", "2027-01-31"], ["selesai 05.01.27", "2027-01-05"],
        ["Berlaku 1/1/2027-31/3/2027", "2027-03-31"], ["Berlaku 1 Januari sampai 31 Maret 2027", "2027-03-31"], ["Program 5-12 Februari", "2027-02-12"], ["Mulai 5 Januari sampai 10 karton", "2027-01-05"]]) assert.equal(tanggalDi(x, "2026-12-27"), t, x);
    const pic = (x: string) => susunKesepakatan(x, "2026-12-27", ["PT KENARI SEJAHTERA"])[0].pic;
    assert.deepEqual([pic("Data harus dikirim oleh tim sales"), pic("Data harus dikirim oleh Budi Santoso ke gudang"), pic("Laporan wajib masuk, pic sari dewi"), pic("Laporan wajib masuk, PIC: Sari"), pic("Barang akan dikirim oleh Principal Senin depan"), pic("Data harus dikirim oleh Budi Santoso Jumat"), pic("Data harus dikirim oleh Budi Januari nanti"), pic("Barang akan dikirim oleh Kenari Sejahtera"), pic("Barang akan dikirim oleh Budi Kenari"), pic("Barang akan dikirim oleh PT. Kenari."), pic("Data harus dikirim oleh M. Budi Jumat."), pic("Data harus dikirim oleh Budi Santoso.")], ["", "Budi Santoso", "", "Sari", "", "Budi Santoso", "Budi", "", "Budi", "", "M. Budi", "Budi Santoso"]);
    assert.equal(susunKesepakatan("PT. Kenari akan mengirim barang. Kita akan membayar.", "2026-12-27", ["PT KENARI SEJAHTERA"]).length, 2);
});
