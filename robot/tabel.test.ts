/* Angka dan judul di bawah diambil dari halaman asli: daftar order Cussons (28 Nov 2026) dan rincian order Bizom 5480436 (27 Nov 2026). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { angkaId, petakan } from "./tabel.ts";
import { cukupStok } from "./bizom.ts";

test("petakan: kolom dicari lewat nama — urutan boleh berubah, spasi/huruf besar diabaikan, baris pager tersisih", () => {
    const judul = ["", " Status ", "No\n Order", "TOTAL JUMLAH NET", "Kolom Baru"];
    const baris = [["", "Open", "SOSP1M-GN022672", "IDR 55,778", "x"], ["Record(s) : 1 - 1 of 1"]];
    assert.deepEqual(petakan(judul, baris, ["No Order", "Total Jumlah Net", "Status"]),
        [{ "No Order": "SOSP1M-GN022672", "Total Jumlah Net": "IDR 55,778", Status: "Open" }]);
});

test("petakan: kolom wajib hilang = galat yang menyebut namanya, bukan kolom kosong", () => {
    assert.throws(() => petakan(["No Order", "Status"], [["A", "Open"]], ["No Order", "Total Jumlah Net"]), /Total Jumlah Net/);
});

test("angkaId: ribuan koma atau titik, desimal, dan yang bukan angka", () => {
    assert.equal(angkaId("IDR 1,454,238"), 1454238);
    assert.equal(angkaId("20.072"), 20072);
    assert.equal(angkaId("213"), 213);
    assert.equal(angkaId("1.250,5"), 1250.5);
    assert.equal(angkaId("11.00"), 11);
    assert.ok(Number.isNaN(angkaId("-")));
    assert.ok(Number.isNaN(angkaId("")));
});

const sku = (lain: Record<string, string>) => ({
    "Sku Code": "4502085_P", "Sku Name": "STELLA", Unitspercase: "72", Innerpercase: "0",
    "Available Inventory (CRT)": "7", "Available Inventory (Inner)": "0", "Available Inventory (Pcs)": "21",
    "Ordered CRT": "0", "Ordered Inner": "0", "Ordered Pcs": "1", ...lain,
});

test("cukupStok: stok dan pesanan disamakan ke pcs; kurang, tak terbaca, dan kosong = tidak cukup", () => {
    assert.deepEqual(cukupStok([sku({})]), { cukup: true, kurang: [] });
    // 7 karton × 72 + 21 = 525 pcs tersedia; pesan 8 karton = 576 pcs.
    assert.deepEqual(cukupStok([sku({ "Ordered CRT": "8", "Ordered Pcs": "0" })]).kurang, ["4502085_P: pesan 576 pcs, stok 525 pcs"]);
    assert.equal(cukupStok([sku({}), sku({ "Sku Code": "X", "Available Inventory (Pcs)": "-" })]).cukup, false);
    assert.equal(cukupStok([sku({ "Ordered Pcs": "0" })]).cukup, false);
    assert.equal(cukupStok([]).cukup, false);
});
