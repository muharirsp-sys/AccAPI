/* Aturan murni stok yang bisa dipesan. Contoh angka = contoh owner di Q1064 dan Q1065. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { PILIHAN, bagiBaris, bolehTutup, hitungTersedia, jumlahKurang, pilihanSah } from "./aturan.ts";

test("contoh Q1065: 1.000 dikurangi order 250, pemeriksaan 50, cadangan 25 = 675", () => {
    const t = hitungTersedia(1000, [{ qty: 200 }, { qty: 50 }], [{ jenis: "pemeriksaan", jumlah: 50 }, { jenis: "cadangan", jumlah: 25 }]);
    assert.deepEqual(t, { stok: 1000, dipesan: 250, pemeriksaan: 50, cadangan: 25, bisa: 675 });
    assert.equal(hitungTersedia(10, [{ qty: 15 }], []).bisa, -5, "dipesan melebihi stok terlihat, tidak dipotong jadi nol");
    assert.equal(hitungTersedia(null, [{ qty: 5 }], []).bisa, null, "stok belum terbaca bukan nol");
    assert.equal(hitungTersedia(0.3, [{ qty: 0.1 }], []).bisa, 0.2);
});
test("contoh Q1064: pesanan 100, 50, 25 dengan stok 100, 35, 0", () => {
    const r = { rasio: { PCS: 1 } }, h = bagiBaris([["A", 100], ["B", 50], ["C", 25]].map(([code, n]) => ({ code: String(code), unit: "PCS", quantity: String(n) })), { A: { bisa: 100, ...r }, B: { bisa: 35, ...r }, C: { bisa: 0, ...r } });
    assert.deepEqual(h.map((x) => [x?.muat, x?.kurang]), [[100, 0], [35, 15], [0, 25]]);
});
test("barang yang sama di dua baris berbagi stok, dan satuan besar dibulatkan ke bawah", () => {
    const barang = { A: { bisa: 100, rasio: { PCS: 1, KRT: 24 } } };
    const [krt, pcs] = bagiBaris([{ code: "A", unit: "krt", quantity: "3" }, { code: "A", unit: "PCS", quantity: "40" }], barang);
    assert.deepEqual([krt?.muat, krt?.kurang, pcs?.muat, pcs?.kurang], [3, 0, 28, 12]);
    const [lima] = bagiBaris([{ code: "A", unit: "KRT", quantity: "5" }], barang);
    assert.deepEqual([lima?.muat, lima?.kurang], [4, 20]);
    assert.equal(jumlahKurang("tunggu", lima!), 20, "order utuh: yang kurang hanya 20 PCS");
    assert.equal(jumlahKurang("menyusul", lima!), 24, "order turun ke 4 KRT: satu karton penuh yang menyusul");
    assert.equal(bagiBaris([{ code: "A", unit: "PCS", quantity: "1" }], { A: { bisa: -5, rasio: { PCS: 1 } } })[0]?.muat, 0);
});
test("yang tidak pasti tidak dinilai", () => {
    const rasio = { PCS: 1 };
    for (const [b, t] of [[{ code: "A", unit: "KRT", quantity: "1" }, { bisa: 0, rasio }], [{ code: "A", unit: "PCS", quantity: "" }, { bisa: 0, rasio }], [{ code: "A", unit: "PCS", quantity: "1,5" }, { bisa: 0, rasio }],
        [{ code: "A", unit: "PCS", quantity: "1" }, { bisa: null, rasio }], [{ code: "B", unit: "PCS", quantity: "1" }, { bisa: 0, rasio }]] as const) assert.equal(bagiBaris([b], { A: t })[0], null);
});
test("pilihan dan hak menutup", () => {
    assert.deepEqual(Object.entries(PILIHAN).filter(([, p]) => p.status !== "terbuka").map(([k]) => k), ["ganti", "batal"]);
    for (const x of ["", "toString", "__proto__", null]) assert.equal(pilihanSah(x), false);
    assert.equal(bolehTutup(new Set(["websales.create"]), "u1", "u1"), true);
    assert.equal(bolehTutup(new Set(["websales.create", "order.view"]), "u1", "u2"), false);
    assert.equal(bolehTutup(new Set(["order.edit"]), "u1", "u2"), true);
});
