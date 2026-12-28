/* Uji ./susun: jawaban SuPer AI hanya dipakai bila bentuknya benar, petugasnya dicocokkan dengan daftar yang ada tanpa ditebak, dan batas waktunya berasal dari prosedur yang ditulis. */
import test from "node:test";
import assert from "node:assert/strict";
import { bacaLangkah, periksaAlur } from "./aturan.ts";
import { bacaJawaban, cocokPetugas } from "./susun.ts";

const GANTI = { "[K1]": "2", "[K2]": "5", "[K3]": "1.500.000", "[K4]": "900", "[N1]": "Gudang Contoh" };
const PILIHAN = { jabatan: [{ id: "j1", nama: "Kepala Gudang" }, { id: "j2", nama: "Kasir" }, { id: "j3", nama: "Kepala Kantor" }], bagian: [{ id: "b1", nama: "Pembelian" }, { id: "b2", nama: "Kantor" }], grup: [{ id: "g1", nama: "Kasir" }, { id: "g2", nama: "Admin Pembelian" }] };
const L = (x: object = {}) => ({ nama: "Periksa dokumen", tugas: "Cocokkan di [N1]", petugas: "kepala gudang", waktu: "[K1]", satuan: "jam", tunggu: "semua", hasil: [{ nama: "Lengkap", ke: [2], tutup: false }], ...x });
const AKHIR = L({ nama: "Bayar", petugas: "pemulai", waktu: "[K2]", satuan: "hari", hasil: [{ nama: "Selesai", ke: [], tutup: false }, { nama: "Kembalikan", ke: [1], tutup: false }, { nama: "Tolak", ke: [1], tutup: true }] });
const jawab = (langkah: unknown = [L(), AKHIR], x: object = {}) => JSON.stringify({ nama: "Bayar tagihan", tujuan: "Tagihan [N1]", langkah, luar: ["Simpan arsipnya"], ...x }), baca = (t: string) => bacaJawaban(t, GANTI, PILIHAN);

test("prosedur menjadi langkah yang bisa langsung disusun, dengan nama aslinya", () => {
    const r = baca(`Hasilnya:\n${jawab()}\nSelesai`)!; assert.deepEqual([r.nama, r.tujuan, r.luar], ["Bayar tagihan", "Tagihan Gudang Contoh", ["Simpan arsipnya"]]);
    assert.deepEqual(r.langkah.map((l) => [l.kode, l.tugas, l.petugas, l.jam]), [["l1", "Cocokkan di Gudang Contoh", { jenis: "jabatan", id: "j1", nama: "Kepala Gudang" }, 2], ["l2", "Cocokkan di Gudang Contoh", { jenis: "pemulai", id: "", nama: "" }, 45]]);
    assert.deepEqual(r.langkah[1].hasil, [{ nama: "Selesai", ke: [], tutup: false }, { nama: "Kembalikan", ke: ["l1"], tutup: false }, { nama: "Tolak", ke: [], tutup: true }]);
    const susunan = bacaLangkah(r.langkah.map((l) => ({ ...l, bersama: null }))); assert.ok(typeof susunan !== "string", String(susunan)); assert.deepEqual(periksaAlur(susunan), []);
});
test("petugas hanya dicocokkan dengan nama yang sama persis, selain itu dikosongkan", () => {
    const c = (s: string) => { const p = cocokPetugas(s, PILIHAN); return p && `${p.jenis}:${p.id}`; };
    assert.deepEqual(["Kepala Gudang", "KASIR", "bagian pembelian", "Kantor", "atasan", "Pemulai"].map(c), ["jabatan:j1", "jabatan:j2", "bagian:b1", "bagian:b2", "atasan:", "pemulai:"]);
    assert.deepEqual(["Kepala", "Sopir", "", "GA", "Kepala Gudang dan Kasir", "Kepala Pembelian", "Staf Kasir", "jabatan Pembelian"].map(c), Array(8).fill(null)); assert.equal(baca(jawab([L({ petugas: "Sopir" }), AKHIR]))!.langkah[0].sebut, "Sopir");
});
test("batas waktu yang tidak ditulis di prosedurnya dikosongkan, dan jawaban yang menyimpang ditolak", () => {
    const jam = (waktu: unknown, satuan = "jam") => baca(jawab([L({ waktu, satuan }), AKHIR]))!.langkah[0].jam; assert.deepEqual([jam("[K1]", "hari"), jam(""), jam("3"), jam(3), jam("[K9]"), jam("[K3]"), jam("[K4]"), jam("[N1]")], [18, null, null, null, null, null, null, null]);
    // Angka biasa atau sandi yang tidak dikenal pada kalimatnya berarti karangan: dikosongkan supaya orang yang menulis.
    for (const tugas of ["Periksa dalam 3 hari", "Batasnya [K9]"]) assert.equal(baca(jawab([L({ tugas }), AKHIR]))!.langkah[0].tugas, ""); assert.equal(baca(jawab([L({ tugas: "Paling lama [K1] hari" }), AKHIR]))!.langkah[0].tugas, "Paling lama 2 hari");
    for (const l of [[], "x", [L({ nama: "" }), AKHIR], [L({ hasil: [] }), AKHIR], [L({ hasil: [{ nama: "Lanjut", ke: [3] }] }), AKHIR], [L({ hasil: [{ nama: "Lanjut", ke: ["2"] }] }), AKHIR], [L({ hasil: [{ nama: "", ke: [2] }] }), AKHIR], [null, AKHIR], Array.from({ length: 26 }, () => AKHIR)]) assert.equal(baca(jawab(l)), null, JSON.stringify(l).slice(0, 120));
    for (const t of ["", "maaf", "{", "null", "[]"]) assert.equal(baca(t), null, t); assert.equal(baca(jawab([L({ tunggu: "jumlah" }), AKHIR]))!.langkah[0].tunggu.jenis, "semua");
});
