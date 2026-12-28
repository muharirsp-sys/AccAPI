/* Uji ./susun: jawaban SuPer AI hanya dipakai bila bentuknya benar, angkanya berasal dari kebijakan yang ditulis, dan kolomnya dikenal. */
import test from "node:test";
import assert from "node:assert/strict";
import { bacaJawaban } from "./susun.ts";

const GANTI = { "[K1]": "5.000.000", "[K2]": "30", "[K3]": "1.250.000", "[K4]": "7,5", "[K5]": "1.500.000", "[K6]": "C-12", "[K7]": "Rp500.000", "[K8]": "12/2028", "[N1]": "Sinar  Contoh" };
const jawab = (x: object = {}) => JSON.stringify({ objek: "toko", syarat: [{ kolom: "piutang", op: "min", nilai: "[K1]" }, { kolom: "umur", op: "min", nilai: "[K2]" }], tindakan: "tugas", nama: "Piutang besar", pesan: "Tagih [N1] lebih dulu", luar: ["Kecuali sedang dicicil"], ...x });
const nilai = (s: object) => bacaJawaban(jawab({ syarat: [s] }), GANTI)?.syarat[0].nilai;

test("jawaban yang benar menjadi rancangan, dengan nama dan angka aslinya", () => {
    assert.deepEqual(bacaJawaban(`Berikut hasilnya:\n${jawab()}\nSelesai`, GANTI), { objek: "toko", syarat: [{ kolom: "piutang", op: "min", nilai: 5_000_000 }, { kolom: "umur", op: "min", nilai: 30 }], tindakan: "tugas", nama: "Piutang besar", pesan: "Tagih Sinar Contoh lebih dulu", luar: ["Kecuali sedang dicicil"] });
    assert.deepEqual([nilai({ kolom: "batas", op: "maks", nilai: "[K3]" }), nilai({ kolom: "pakai", op: "min", nilai: "[K4]" }), nilai({ kolom: "piutang", op: "min", nilai: "[K5]" }), nilai({ kolom: "umur", op: "min", nilai: "[K2]" })], [1_250_000, 7.5, 1_500_000, 30]); assert.equal(nilai({ kolom: "piutang", op: "min", nilai: "[K7]" }), 500_000);
    assert.deepEqual(nilai({ kolom: "divisi", op: "salah", nilai: ["[N1]", "beta"] }), ["BETA", "SINAR CONTOH"]);
});
test("angka yang tidak ada di kebijakannya, kolom asing, dan bentuk yang menyimpang ditolak", () => {
    for (const s of [{ kolom: "piutang", op: "min", nilai: 5_000_000 }, { kolom: "piutang", op: "min", nilai: "[K9]" }, { kolom: "piutang", op: "min", nilai: "[N1]" }, { kolom: "piutang", op: "min", nilai: "[K6]" }, { kolom: "umur", op: "min", nilai: "[K8]" }, { kolom: "piutang", op: "min", nilai: "[K2]" }, { kolom: "piutang", op: "min", nilai: "5000000" }, { kolom: "omzet", op: "min", nilai: "[K1]" }, { kolom: "divisi", op: "min", nilai: "[K1]" }, { kolom: "piutang", op: "salah", nilai: ["[K1]"] }, { kolom: "umur", op: "lebih", nilai: "[K1]" }]) assert.equal(bacaJawaban(jawab({ syarat: [s] }), GANTI), null, JSON.stringify(s));
    assert.deepEqual([bacaJawaban(jawab({ pesan: "Tagih dalam 3 hari" }), GANTI)!.pesan, bacaJawaban(jawab({ nama: "Batas [K99]" }), GANTI)!.nama, bacaJawaban(jawab({ pesan: "Tagih dalam [K2] hari" }), GANTI)!.pesan], ["", "", "Tagih dalam 30 hari"]);
    for (const x of [{ objek: "gaji" }, { tindakan: "tahan" }, { syarat: [] }, { syarat: "x" }, { objek: "toString" }]) assert.equal(bacaJawaban(jawab(x), GANTI), null, JSON.stringify(x));
    for (const t of ["", "maaf", "{", "null", "[]"]) assert.equal(bacaJawaban(t, GANTI), null, t);
});
