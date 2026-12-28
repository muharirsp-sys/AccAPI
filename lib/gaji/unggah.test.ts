/* Uji membaca lembar Excel gaji. Nama dan angkanya karangan. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { angkaSel, uraiLembar, type Lembar } from "./unggah.ts";

const K = ["Bonus", "Uang jalan"], urai = (rows: unknown[][]) => uraiLembar(rows, K) as Lembar;
test("angka ditulis Indonesia maupun angka Excel terbaca sama; yang meragukan ditolak", () => {
    assert.deepEqual([1_500_000, "1.500.000", "Rp 1.500.000", "1500000", "12,5", "", "-", null].map(angkaSel), [1_500_000, 1_500_000, 1_500_000, 1_500_000, 12.5, null, null, null]);
    for (const t of ["1,500,000", "1.5", "sejuta", "12.34.56"]) assert.ok(Number.isNaN(angkaSel(t)), t);
});
test("judul boleh di bawah baris pembuka, sel kosong bukan nol", () => {
    const r = urai([["Gaji Maret"], [], ["Nomor", "Nama", "BONUS", "Uang jalan", ""], ["K-1", "Orang  Satu", 100_000, "", ""], ["K-2", "Orang Dua", 0, "50.000", ""], ["", "", "", "", ""]]);
    assert.deepEqual(r.galat, []); assert.deepEqual(r.kolom, K); assert.deepEqual(r.rows.map((x) => [x.baris, x.nomor, x.nama, x.isi]), [[4, "K-1", "Orang Satu", { Bonus: 100_000 }], [5, "K-2", "Orang Dua", { Bonus: 0, "Uang jalan": 50_000 }]]);
});
test("kolom asing, nomor kembar, nilai minus, dan baris tanpa nomor disebut satu per satu", () => {
    const r = urai([["Nomor", "Nama", "Bonus", "Kasbon"], ["K-1", "A", 1, 5], ["k-1", "A", 2, ""], ["", "B", 3, ""], ["K-3", "C", -4, ""], ["K-4", "D", "1,000,000", ""]]);
    assert.equal(r.galat.length, 5); assert.match(r.galat[0], /Kasbon/); assert.match(r.galat[1], /Baris 3: nomor k-1/); assert.match(r.galat[2], /B tanpa nomor/); assert.match(r.galat[3], /Baris 5/); assert.match(r.galat[4], /1,000,000/);
    assert.match(uraiLembar([["Nama", "Bonus"]], K) as string, /Nomor/); assert.match(uraiLembar([["Nomor", "Bonus"]], K) as string, /Nama/);
});
