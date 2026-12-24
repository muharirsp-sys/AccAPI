import assert from "node:assert/strict";
import test from "node:test";
import { namaSaja, pisahNama } from "./nama.ts";

test("kode pelanggan dalam kurung kurawal dipisah dari namanya", () => {
    assert.deepEqual(pisahNama("TOKO SATU, CV {C-XX0001}"), { nama: "TOKO SATU, CV", kode: "C-XX0001" });
    assert.deepEqual(pisahNama("TOKO DUA{C-XX0002} "), { nama: "TOKO DUA", kode: "C-XX0002" });
});

test("kode Sales sesudah garis bawah dan spasi dipisah", () => {
    assert.deepEqual(pisahNama("SALES A_ CS2"), { nama: "SALES A", kode: "CS2" });
    assert.deepEqual(pisahNama("SALES B_ KOD2_HZ"), { nama: "SALES B", kode: "KOD2_HZ" });
});

test("nama lain, nomor dokumen, dan nama kosong tidak diubah", () => {
    for (const s of ["TOKO TIGA", "ADMIN_SALES13", "KN2_SALES C", "SALES D_ KANTOR", "INV/2610/KN01412", "UKURAN {L} BESAR"]) assert.deepEqual(pisahNama(s), { nama: s, kode: "" });
    assert.equal(namaSaja(null), "");
    assert.equal(namaSaja("{C-XX0003}"), "{C-XX0003}");
});
