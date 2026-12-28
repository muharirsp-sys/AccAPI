/*
 * Tujuan: Mengunci pembantu isian Summary: nama master yang memuat "&" tidak terbelah, dan gabungan surat dengan baris yang disunting saat menyimpan.
 * Caller: `npx tsx --test "app/(dashboard)/summary/pilihan.test.ts"`. Dependensi: ./pilihan. Side Effects: tidak ada.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { bacaAngka, gabungTersimpan, pecahPilihan, pisahKoma } from "./pilihan.ts";

const opsi = (...n: string[]) => n.map((v) => ({ value: v, text: v }));

test("nama master yang memuat & atau koma tetap satu pilihan", () => {
    const o = opsi("B&B KIDS", "SMOOTH & SHINY", "SHINY", "ROSE", "GOLD, WHITE");
    assert.deepEqual(pecahPilihan("B&B KIDS & ROSE", o), ["B&B KIDS", "ROSE"]);
    assert.deepEqual(pecahPilihan("smooth & shiny & Rose", o), ["SMOOTH & SHINY", "ROSE"]);
    assert.deepEqual(pecahPilihan("ROSE, SHINY", o), ["ROSE", "SHINY"]);
    assert.deepEqual(pecahPilihan("GOLD, WHITE & ROSE", o), ["GOLD, WHITE", "ROSE"]);
    assert.deepEqual(pecahPilihan("TIDAK DIKENAL & ROSE", o), ["TIDAK DIKENAL", "ROSE"]);
    assert.deepEqual(pecahPilihan("", o), []);
});

test("ketikan selama menyimpan tidak hilang; baris lain memakai hasil server", () => {
    const dikirim = [{ id: "a", benefit: "5%" }, { id: "b", benefit: "3%" }, { id: "c", benefit: "1%" }];
    const server = [{ id: "a", benefit: "5%", kode_barangs: "X1" }, { id: "b", benefit: "3%", kode_barangs: "X2" }, { id: "c", benefit: "1%", kode_barangs: "X3" }];
    // b disunting, c dihapus, d ditambah selagi permintaan berjalan
    const layar = [dikirim[0], { ...dikirim[1], benefit: "4%" }, { id: "d", benefit: "9%" }];
    assert.deepEqual(gabungTersimpan(layar, dikirim, server), [server[0], { id: "b", benefit: "4%" }, { id: "d", benefit: "9%" }]);
    // baris a dipecah server jadi dua (satu per merek)
    const pecah = [server[0], { id: "a2", benefit: "5%", kode_barangs: "X9" }, server[1], server[2]];
    assert.deepEqual(gabungTersimpan(dikirim, dikirim, pecah), pecah);
});

test("angka: 2,5 bukan 25; persen memakai koma atau titik; bukan angka ditolak", () => {
    assert.equal(bacaAngka("2,5", "%"), 2.5);
    assert.equal(bacaAngka("5,125", "%"), 5.125);
    assert.equal(bacaAngka("8.75", "%"), 8.75);
    assert.equal(bacaAngka("20.000", "RP"), 20000);
    assert.equal(bacaAngka("2,5"), 2.5);
    assert.equal(bacaAngka(" "), null);
    assert.ok(Number.isNaN(bacaAngka("2x", "%")) && Number.isNaN(bacaAngka("abc")) && Number.isNaN(bacaAngka("150", "%")));
});

test("daftar berpisah koma", () => assert.deepEqual(pisahKoma(" A, ,B ,"), ["A", "B"]));
