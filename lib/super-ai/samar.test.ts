// Penyamaran SuPer AI (Q3): yang tidak dikenal sebagai kata umum menjadi sandi; isi jadi diperiksa lagi tepat sebelum dikirim.
import assert from "node:assert/strict";
import { test } from "node:test";
import { BAWAAN, kosakata } from "./panduan";
import { buatKosakata, pasangKembali, periksaKeluar, samarkan, satukanAngka } from "./samar";

test("nama toko, orang, kode, dan angka menjadi sandi; kata umum tetap; sandi dipasang kembali", () => {
    const s = samarkan("Kenapa Toko Melati Jaya kode C-MJ0099 order 1.250.000 tertahan? Tanya Budiman, toko melati jaya lagi", kosakata);
    assert.doesNotMatch(s.teks, /melati|jaya|budiman|C-MJ|1\.250/i);
    assert.match(s.teks, /^kenapa toko \[N1\] \[N2\] kode \[K1\] order \[K2\] tertahan\? tanya \[N3\], toko \[N1\] \[N2\] lagi$/);
    assert.equal(pasangKembali("Order [K1] milik [N1] [N2].", s.ganti), "Order C-MJ0099 milik Melati Jaya.");
    assert.equal(pasangKembali("[N9] tetap", s.ganti), "[N9] tetap");
});
test("kata yang lazim menjadi nama toko, nama orang, dan merek tidak pernah dianggap umum", () => {
    for (const k of ["jaya", "maju", "makmur", "sinar", "berkah", "abadi", "indah", "sejahtera", "sumber", "rejeki", "surya", "perkasa", "godrej", "kino", "heinz", "priskila", "cussons", "ahmad", "siti", "andi", "dewi", "makassar", "palu", "ariaseta"]) assert.equal(samarkan(k, kosakata).teks, "[N1]", k);
    // Nama yang ditulis dengan huruf besar di panduan tidak ikut menjadi kata umum.
    assert.equal(buatKosakata(["Hubungi Budiman di RB"]).has("budiman"), false);
});
test("pemeriksaan akhir menolak nominal, kontak, dan nilai asli; tanggal dan persen lolos", () => {
    assert.equal(periksaKeluar("sisa Rp 5", []), "nominal"); assert.equal(periksaKeluar("nilai 1.250.000", []), "nominal"); assert.equal(periksaKeluar("kode 12345", []), "nominal");
    assert.equal(periksaKeluar("tulis ke a@b.co", []), "kontak"); assert.equal(periksaKeluar("telepon 0812", []), "kontak");
    assert.equal(periksaKeluar("stok SABUN MELATI habis", ["Sabun Melati"]), "nama");
    assert.equal(periksaKeluar("berlaku 2026-12-01, laju 72.5% dari 21 hari", ["B1", "abc"]), null);
});
test("panduan bawaan aman dikirim: tanpa nominal, kontak, atau nama pemasok", () => {
    const bocor = BAWAAN.filter((a) => a.bolehAi && periksaKeluar(`${a.judul} ${a.isi}`, ["godrej", "reckitt", "heinz", "priskila", "cussons", "surya perkasa"]));
    assert.deepEqual(bocor.map((a) => a.judul), []);
});
test("angka berkoma dan berjuta ditulis utuh sebelum disamarkan, bukan terpotong di koma", () => {
    assert.deepEqual(["di atas 7,5 juta", "di atas 1.5jt", "di atas Rp500rb", "di atas 1.250 juta", "2 miliar", "terpakai 87,5 persen", "1,5 hari", "umur 30,60 hari", "5.000.000", "3 rbg"].map(satukanAngka), ["di atas 7.500.000", "di atas 1.500.000", "di atas Rp500.000", "di atas 1.250.000.000", "2.000.000.000", "terpakai 87.5 persen", "1.5 hari", "umur 30,60 hari", "5.000.000", "3 rbg"]);
    assert.deepEqual(Object.values(samarkan(satukanAngka("di atas 7,5 juta"), kosakata).ganti), ["7.500.000"]);
});
