/* Tujuan: Uji aturan pelatihan dan kemampuan. Caller: npm test. Dependensi: ./aturan. Main Functions: test. Side Effects: tidak ada. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { keadaanBelajar, periksaJawaban, satuOrang, tanpaKunci, untukJabatan, uraiSoal, usulMentor, versiMinimal, type MilikKemampuan } from "./aturan";

const soal = [{ id: "1", kasus: "", tanya: "Kapan setoran dihitung?", pilihan: ["Pagi", "Sore"], benar: 1, sebab: "Sesudah semua Sales kembali." }, { id: "2", kasus: "Toko menolak nota.", tanya: "Apa yang dicatat?", pilihan: ["Alasan", "Tidak ada"], benar: 0, sebab: "" }];
test("soal dan jawabannya", () => {
    assert.equal(typeof uraiSoal(soal), "object");
    assert.match(uraiSoal([{ ...soal[0], benar: 2 }]) as string, /jawaban yang benar/);
    assert.match(uraiSoal([{ ...soal[0], pilihan: ["Sama", "Sama"] }]) as string, /berbeda/);
    assert.ok(!JSON.stringify(tanpaKunci(soal)).includes("benar") && !JSON.stringify(tanpaKunci(soal)).includes("Sesudah semua"));
    assert.equal(periksaJawaban(soal, { 1: 1 }, 80), null);
    assert.equal(periksaJawaban(soal, { 1: 1, 2: 5 }, 80), null);
    assert.deepEqual([periksaJawaban(soal, { 1: 1, 2: 1 }, 80)!.nilai, periksaJawaban(soal, { 1: 1, 2: 1 }, 80)!.lulus, periksaJawaban(soal, { 1: 1, 2: 0 }, 80)!.lulus], [50, false, true]);
    assert.equal(periksaJawaban([], {}, 80)!.lulus, true);
});
test("perubahan kecil tidak menuntut belajar ulang, perubahan besar iya", () => {
    const v = [{ versi: 1, ulangi: true, terbit: "2026-01-01" }, { versi: 2, ulangi: true, terbit: "2026-06-01" }, { versi: 3, ulangi: false, terbit: "2026-09-01" }];
    assert.equal(versiMinimal(v, 3)!.versi, 2); assert.equal(versiMinimal(v, 1)!.versi, 1);
    const m = { versi: 3, versiMin: 2, terbitMin: "2026-06-01", batasHari: 14, ulangBulan: null };
    assert.equal(keadaanBelajar(m, [{ versi: 2, lulus: true, tanggal: "2026-06-05" }], null, "2026-12-27").keadaan, "lulus");
    assert.deepEqual(keadaanBelajar(m, [{ versi: 1, lulus: true, tanggal: "2026-02-05" }], null, "2026-06-10"), { keadaan: "ulang", batas: "2026-06-15", berlaku: null });
    assert.equal(keadaanBelajar(m, [], null, "2026-06-16").keadaan, "lewat");
    assert.deepEqual(keadaanBelajar(m, [], "2026-12-20", "2026-12-27"), { keadaan: "belum", batas: "2027-01-03", berlaku: null });
    assert.equal(keadaanBelajar(m, [{ versi: 3, lulus: false, tanggal: "2026-12-22" }], "2026-12-20", "2026-12-27").keadaan, "gagal");
});
test("yang harus diulang berkala habis masa berlakunya", () => {
    const m = { versi: 1, versiMin: 1, terbitMin: "2026-01-01", batasHari: 10, ulangBulan: 6 }, c = [{ versi: 1, lulus: true, tanggal: "2026-08-31" }];
    assert.deepEqual(keadaanBelajar(m, c, null, "2027-02-27"), { keadaan: "lulus", batas: "", berlaku: "2027-02-28" });
    assert.equal(keadaanBelajar(m, c, null, "2027-02-28").keadaan, "ulang");
    assert.equal(keadaanBelajar(m, c, null, "2027-03-11").keadaan, "lewat");
});
test("jabatan, pekerjaan yang hanya dikuasai satu orang, dan usulan mentor", () => {
    assert.ok(untukJabatan([], []) && untukJabatan(["a"], ["b", "a"]) && !untukJabatan(["a"], ["b"]));
    const m = (karyawanId: string, tingkat: number, mentor = false, bagianId = "x"): MilikKemampuan => ({ karyawanId, nama: karyawanId, kemampuanId: "k", tingkat, mentor, bagianId }), milik = [m("A", 4, true, "y"), m("B", 3, true), m("C", 3, true), m("D", 4), m("E", 2)];
    assert.deepEqual(usulMentor(milik, { karyawanId: "E", bagianId: "x", kemampuanId: "k" }, new Map([["B", 2]])).map((x) => x.karyawanId), ["C", "B", "A"]);
    assert.deepEqual(satuOrang([{ id: "k", penting: true }, { id: "l", penting: true }, { id: "z", penting: false }], [m("D", 4), m("E", 2)]).map((x) => [x.id, x.bisa]), [["k", ["D"]], ["l", []]]);
});
