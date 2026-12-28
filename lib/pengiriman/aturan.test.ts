import { test } from "node:test";
import assert from "node:assert/strict";
import { batasKirim, bolehNota, fotoWajib, halanganTutup, uraiHasil, type NotaTutup } from "./aturan.ts";
import { lewatMasa, sisaAmbil, tahapRetur, tuntas, uraiAmbil } from "../retur/aturan.ts";

const isi = (x: object) => uraiHasil({ kiriman: "kiriman-0001", notaId: 1, hasil: "diterima", penerima: "Ibu Contoh", ...x });
const salah = (h: object) => (h as { error?: string }).error ?? null;

test("batas kirim: dua hari kerja, hari Minggu dan libur dilewati", () => {
    assert.equal(batasKirim("2026-12-21"), "2026-12-23", "Senin ke Rabu");
    assert.equal(batasKirim("2026-12-18"), "2026-12-21", "Jumat: Sabtu hari kerja, Minggu tidak");
    assert.equal(batasKirim("2026-12-23", [{ tanggal: "2026-12-25", principle: "", kerja: false, keterangan: "Natal" }]), "2026-12-26");
});
test("isian hasil: tiap hasil punya bukti wajibnya sendiri", () => {
    assert.equal(salah(isi({})), null);
    assert.match(salah(isi({ penerima: " " }))!, /penerima/);
    assert.match(salah(isi({ hasil: "gagal" }))!, /alasan/);
    assert.match(salah(isi({ hasil: "gagal", alasan: "lain" }))!, /catatan/);
    assert.match(salah(isi({ hasil: "gagal", alasan: "toString" }))!, /alasan/, "nama bawaan objek bukan alasan");
    assert.match(salah(isi({ hasil: "sebagian" }))!, /catatan/, "rincian belum terbaca: catatan wajib");
    assert.equal(salah(isi({ hasil: "sebagian", barang: [{ baris: 1, diterima: 2, alasan: "rusak" }] })), null);
    assert.match(salah(isi({ hasil: "sebagian", barang: [{ baris: 1, diterima: -1, alasan: "rusak" }] }))!, /Jumlah/);
    assert.match(salah(isi({ cod: { nominal: Number.NaN, metode: "tunai" } }))!, /COD/);
    assert.match(salah(isi({ hasil: "gagal", alasan: "toko_tutup", cod: { nominal: 1000, metode: "tunai" } }))!, /COD/, "gagal kirim tidak menerima uang");
    const g = isi({ hasil: "gagal", alasan: "toko_tutup", nota: "ditahan_toko", penerima: "X", lat: 200, lng: 1 }) as { isi: { nota: string; penerima: null; lat: null } };
    assert.deepEqual([g.isi.nota, g.isi.penerima, g.isi.lat], ["dibawa", null, null]);
    assert.equal(fotoWajib({ hasil: "gagal", alasan: "kendaraan" }), false);
    assert.equal(fotoWajib({ hasil: "gagal", alasan: "toko_tutup" }), true);
});
test("halangan penutupan: semua yang belum beres disebut, yang beres tidak", () => {
    const n = (x: Partial<NotaTutup>): NotaTutup => ({ nomor: "INV/1", hasil: "diterima", nota: "kembali", cod: false, codNominal: null, codKasirPada: null, barang: [], ...x });
    const b = (diterima: number | null, fisik: number | null) => ({ kode: "A", nama: "SABUN", satuan: "PCS", dikirim: 10, diterima, fisik });
    const kunci = (...x: NotaTutup[]) => halanganTutup(x).map((h) => h.kunci);
    assert.deepEqual(kunci(n({}), n({ nota: "incaso" }), n({ nota: "ditahan_toko" }), n({ nota: "hilang" })), []);
    assert.deepEqual(kunci(n({ hasil: "menunggu", nota: "dibawa" })), ["hasil", "nota"]);
    assert.deepEqual(kunci(n({ hasil: "sebagian", barang: [] })), ["rincian"]);
    assert.deepEqual(kunci(n({ hasil: "sebagian", barang: [b(null, null)] })), ["rincian"]);
    assert.deepEqual(kunci(n({ hasil: "sebagian", barang: [b(6, null), b(10, null)] })), ["hitung"], "yang diterima penuh tidak dihitung");
    assert.deepEqual(kunci(n({ hasil: "sebagian", barang: [b(6, 3)] })), ["selisih"]);
    assert.deepEqual(kunci(n({ hasil: "gagal", barang: [b(0, 10)] })), []);
    assert.deepEqual(kunci(n({ cod: true, codNominal: 5000 })), ["cod"]);
    assert.deepEqual(kunci(n({ cod: true, codNominal: 0 })), [], "toko belum membayar: tidak ada uang untuk diterima");
    assert.deepEqual(kunci(n({ cod: true, codNominal: 5000, codKasirPada: "x" })), []);
    assert.deepEqual(halanganTutup([], ["SRB/1: SABUN"], ["SRB/2"]).map((h) => [h.kunci, h.contoh]), [["ambil", ["SRB/2"]], ["retur", ["SRB/1: SABUN"]]]);
});
test("nota asli: Incaso hanya sesudah gudang; yang sudah kembali tidak bisa hilang lagi", () => {
    assert.equal(bolehNota("dibawa", "incaso"), false);
    assert.equal(bolehNota("kembali", "incaso"), true);
    assert.equal(bolehNota("hilang", "kembali"), true);
    assert.equal(bolehNota("kembali", "hilang"), false);
});
test("SRB: sisa izin, masa berlaku, tuntas, dan tahap untuk Sales", () => {
    const a = (jumlah: number, periksaPada: unknown = null) => ({ jumlah, periksaPada }), r = (x: object = {}) => ({ status: "disetujui", jumlahDisetujui: 8, ambil: [] as ReturnType<typeof a>[], ...x });
    assert.equal(sisaAmbil({ jumlahDisetujui: 8, ambil: [a(3), a(2)] }), 3);
    assert.equal(tuntas([]), false);
    assert.equal(tuntas([{ jumlahDisetujui: 8, ambil: [a(8)] }]), false, "belum diperiksa");
    assert.equal(tuntas([{ jumlahDisetujui: 8, ambil: [a(5, "x"), a(3, "x")] }]), true);
    const s = (x: object = {}) => ({ status: "terbit" as const, berlakuSampai: "2026-12-24", returAccurate: null, ...x });
    assert.equal(lewatMasa(s(), "2026-12-24"), false, "hari terakhir masih berlaku");
    assert.equal(lewatMasa(s(), "2026-12-25"), true);
    const tahap = (x: object, y: ReturnType<typeof s> | null, h = "2026-12-24") => tahapRetur(r(x), y, h).label;
    assert.equal(tahap({ status: "diajukan" }, null), "Menunggu putusan Admin");
    assert.equal(tahap({}, null), "Disetujui, SRB belum terbit");
    assert.equal(tahap({}, s(), "2026-12-25"), "SRB lewat masa berlaku");
    assert.equal(tahap({ ambil: [a(3)] }, s()), "Baru sebagian diambil");
    assert.equal(tahap({ ambil: [a(8)] }, s()), "Diambil, menunggu diperiksa gudang");
    assert.equal(tahap({ ambil: [a(8, "x")] }, s({ returAccurate: "RJN/1", status: "selesai" })), "Selesai, tercatat di Accurate");
    const amb = (x: object) => uraiAmbil({ kiriman: "kiriman-0001", srbId: 1, baris: [{ returId: "r1", jumlah: 2 }], ...x });
    assert.equal(salah(amb({})), null);
    assert.match(salah(amb({ baris: [{ returId: "r1", jumlah: 0 }] }))!, /Isi jumlah/);
    assert.match(salah(amb({ baris: [{ returId: "r1", jumlah: 1.5 }] }))!, /bulat/);
    assert.match(salah(amb({ baris: [{ returId: "r1", jumlah: 1 }, { returId: "r1", jumlah: 1 }] }))!, /dua kali/);
    assert.match(salah(amb({ baris: [{ returId: "r1", jumlah: 1, kondisi: "beda_kondisi" }] }))!, /kondisi/);
});
