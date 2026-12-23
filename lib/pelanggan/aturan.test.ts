import { test } from "node:test";
import assert from "node:assert/strict";
import { batasRisiko, kondisiToko, periksaCatatan, sebabMungkin, type BahanSebab } from "./aturan.ts";
import { tambahHari } from "../form-kontrol/saran-stok.ts";

const INI = "2026-12-22";
/** Pembelian sekian hari lalu, urut lama ke baru. */
const hari = (...x: (number | [number, number])[]) => x.map((v) => (Array.isArray(v) ? v : [v, 1_000_000])).sort((a, b) => b[0] - a[0]).map(([n, dpp]) => ({ tanggal: tambahHari(INI, -n), dpp }));
const k = (h: ReturnType<typeof hari>, barangKini = 5, barangDulu = 5) => kondisiToko({ hari: h, hariIni: INI, barangKini, barangDulu });

test("contoh owner Q65: biasa 10-14 hari, sudah 32 hari = berisiko, dengan alasan yang bisa dibaca", () => {
    const h = k(hari(80, 68, 56, 44, 32));
    assert.equal(h.kondisi, "berisiko");
    assert.equal(h.alasan, "Biasanya membeli tiap ±12 hari. Sekarang sudah 32 hari.");
});
test("batas mengikuti kebiasaan toko: jeda 32 hari normal untuk toko yang membeli tiap 30 hari", () => {
    assert.equal(k(hari(152, 122, 92, 62, 32)).kondisi === "berisiko", false);
    assert.deepEqual([batasRisiko(3), batasRisiko(7), batasRisiko(30)], [10, 14, 60]);
});
test("tepat di batas belum berisiko; sehari sesudahnya berisiko", () => {
    const di = (n: number) => k(hari(n + 40, n + 30, n + 20, n + 10, n)).kondisi;
    assert.notEqual(di(20), "berisiko"); assert.equal(di(21), "berisiko");
});
test("tidak aktif: 90 hari, kecuali toko yang memang jarang membeli", () => {
    assert.equal(k(hari(130, 120, 110, 100, 90)).kondisi, "tidak_aktif");
    assert.equal(k(hari(100)).kondisi, "tidak_aktif", "sekali membeli lalu berhenti");
    assert.equal(k(hari(91 + 80, 91 + 40, 91 + 10, 91)).kondisi, "tidak_aktif");
    assert.equal(kondisiToko({ hari: hari(215, 175, 135, 95), hariIni: INI }).kondisi, "berisiko", "tiap 40 hari: batasnya 120 hari");
});
test("nilai turun, barang berkurang, berkembang, dan stabil", () => {
    assert.equal(k(hari(110, 95, 80, 65, 50, 35, [5, 300_000], [20, 300_000])).kondisi, "perhatian");
    assert.equal(k(hari(110, 95, 80, 65, 50, 35, 20, 5), 3, 6).alasan, "Jenis barang yang dibeli turun 50% dari kebiasaannya.");
    assert.equal(k(hari(110, 95, 80, 65, 50, 35, [20, 2_000_000], [5, 2_000_000])).kondisi, "berkembang");
    assert.equal(k(hari(110, 95, 80, 65, 50, 35, [20, 2_000_000], [5, 2_000_000]), 4, 5).kondisi, "stabil", "naik nilainya tetapi jenis barangnya berkurang");
    assert.equal(k(hari(110, 95, 80, 65, 50, 35, 20, 5)).kondisi, "stabil");
    assert.equal(k(hari(40, 30, 20, 10, 2)).kondisi, "stabil", "toko yang baru mulai 40 hari lalu belum punya pembanding penuh");
});
test("data belum cukup tidak dipaksa menjadi kesimpulan; kembali aktif dikenali", () => {
    assert.deepEqual([k(hari()).kondisi, k(hari(10)).kondisi, k(hari(40, 20, 10)).kondisi], ["kurang", "kurang", "kurang"]);
    const h = k(hari(170, 160, 150, 10));
    assert.deepEqual([h.kembali, h.kondisi], [true, "stabil"]);
    assert.equal(k(hari(170, 160, 150, 60, 45)).kembali, false, "kembalinya sudah lewat 30 hari");
});
test("kemungkinan sebab: hanya yang benar-benar ada", () => {
    const nol: BahanSebab = { hariData: 1, barangKosong: 0, barangRutin: 4, retur60: 0, beli60: 0, kodeLain: [], notaLewat: 0, kunjunganTanpaOrder: 2, tertunda: 0 };
    assert.deepEqual(sebabMungkin(nol), []);
    assert.equal(sebabMungkin({ ...nol, hariData: 5, barangKosong: 2, retur60: 300, beli60: 1000, kodeLain: ["C-9-A"], notaLewat: 1, kunjunganTanpaOrder: 3, tertunda: 1 }).length, 7);
    assert.equal(sebabMungkin({ ...nol, retur60: 100, beli60: 1000 }).length, 0, "retur 10% belum besar");
    assert.match(sebabMungkin({ ...nol, hariData: null })[0], /belum pernah/);
});
test("catatan toko menolak nomor pribadi dan nominal, menerima jam dan hari", () => {
    const c = (isi: string) => periksaCatatan({ jenis: "jam_kunjungan", isi, sumber: "kunjungan" });
    assert.equal(c("Buka jam 08.00 sampai 17.30, ramai sesudah jam 10"), null);
    for (const x of ["Hubungi 0812-3456-7890", "KTP 7371 0123 4567 8901", "Utangnya Rp 2 juta", "Biasa bayar 1.500.000", "kirim ke toko@contoh.id", "Buka"]) assert.notEqual(c(x), null, x);
    assert.notEqual(periksaCatatan({ jenis: "toString", isi: "isi yang cukup", sumber: "kunjungan" }), null);
});
