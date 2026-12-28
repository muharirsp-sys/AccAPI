/* Aturan pembagian Incaso (owner 26 Des 2026). Data contoh generik. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { cocokPilihan, pencariIncaso, uraiTempelan } from "./incaso.ts";

test("toko khusus menang atas sales; yang tidak ada = belum dibagi; yang dilepas tidak dihitung", () => {
    const cari = pencariIncaso([{ jenis: "sales", kode: "S-A", incaso: "Incaso 1" }, { jenis: "toko", kode: "C-9", incaso: "Incaso NKA" }, { jenis: "toko", kode: "C-8", incaso: null },
        { jenis: "sales", kode: "C-7", incaso: "Incaso 2" }]);
    assert.equal(cari("C-1", "S-A"), "Incaso 1");
    assert.equal(cari("C-9", "S-A"), "Incaso NKA");
    assert.equal(cari("C-9", "S-LAIN"), "Incaso NKA");
    assert.equal(cari("c-9-aa", "S-A"), "Incaso NKA", "kode pelanggan Accurate berakhiran divisi = toko yang sama");
    assert.equal(cari("C-90-AA", "S-A"), "Incaso 1");
    assert.equal(cari("C-8", "S-A"), "Incaso 1");
    assert.equal(cari("C-7", "S-LAIN"), null, "kode sales tidak dianggap kode toko");
    assert.equal(cari(null, "S-A"), "Incaso 1");
    assert.ok(cocokPilihan(null, null) && cocokPilihan(null, "Incaso 1") && cocokPilihan("", null) && cocokPilihan("Incaso 1", "Incaso 1"));
    assert.ok(!cocokPilihan("", "Incaso 1") && !cocokPilihan("Incaso 1", null) && !cocokPilihan("Incaso 1", "Incaso 2"));
});

test("tempelan Excel: judul dan baris kosong dilewati, kosong atau - = dilepas, dua Incaso untuk satu kode disebut", () => {
    assert.deepEqual(uraiTempelan("Kode\tIncaso\r\n m-a01 \t Incaso  1 \r\n\r\nC-B02;Incaso 2\nC-C03\t-\nC-D04\nM-A01\tIncaso 1"), {
        rows: [{ kode: "M-A01", incaso: "Incaso 1" }, { kode: "C-B02", incaso: "Incaso 2" }, { kode: "C-C03", incaso: null }, { kode: "C-D04", incaso: null }], ganda: [] });
    assert.deepEqual(uraiTempelan("M-A01\tSari, S.E.\tNAMA SALES\t97%").rows, [{ kode: "M-A01", incaso: "Sari, S.E." }], "kolom ketiga dan seterusnya diabaikan");
    assert.deepEqual(uraiTempelan("M-A01\tIncaso 1\nM-A01\tIncaso 2").ganda, ["M-A01"]);
    assert.deepEqual(uraiTempelan(" \n\t\n"), { rows: [], ganda: [] });
});
