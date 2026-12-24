/*
 * Tujuan: Isian angka Pusat Barang (dipakai juga Stok, Pengiriman, Retur, Kredit) dibaca menurut kebiasaan Indonesia: titik = pemisah ribuan.
 *   Dulu "12.500" menjadi 12,5 sehingga harga dan jumlah tersimpan seribu kali lebih kecil.
 * Caller: npm test. Dependensi: app/(dashboard)/pusat-barang/bersama. Main Functions: -. Side Effects: tidak ada.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { angkaIsian, keIsian } from "../../app/(dashboard)/pusat-barang/bersama.tsx";

test("titik ribuan dan koma desimal terbaca benar", () => {
    for (const [isi, hasil] of [["12.500", 12500], ["1.250.000", 1250000], ["Rp 12.500", 12500], ["12,5", 12.5], ["48", 48], [" 0 ", 0], ["0,125", 0.125], ["1,125", 1.125], ["12.5", 12.5], ["12.500,75", 12500.75]] as const) assert.equal(angkaIsian(isi), hasil, isi);
});

test("kosong dan teks yang bukan angka tetap null, tidak menjadi 0", () => {
    for (const isi of ["", "  ", "-", "abc", "12 krt", "1.2.3", "12.50.000"]) assert.equal(angkaIsian(isi), null, isi);
});

test("nilai awal isian terbaca kembali sebagai angka yang sama", () => {
    for (const n of [1.125, 0.5, 48, 1250, 12500.25]) assert.equal(angkaIsian(keIsian(n)), n);
});
