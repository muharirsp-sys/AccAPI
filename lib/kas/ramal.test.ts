import assert from "node:assert/strict";
import { test } from "node:test";
import { susunRamal, type Baris } from "./ramal.ts";

// Dasar Jumat 25 Desember 2026; hari ke-2 = Minggu.
const D = "2026-12-25", umur = (kunci: string, n: number, v: number): Baris => ({ j: "umur", kunci, toko: "", n, sisa: null, v, f: 0 }), buka = (kunci: string, n: number, v: number, sisa: number | null = null, toko = kunci): Baris => ({ j: "buka", kunci, toko, n, sisa, v, f: 1 });
const isi = (r: ReturnType<typeof susunRamal>, siapa = "") => Object.fromEntries(r.hari.filter((h) => h.siapa === siapa).map((h) => [h.hari.slice(5), [h.lama, h.tepat, h.baru].map((x) => Math.round(x))]));

test("tagihan dibagi ke umur bayar yang lebih tua daripada umurnya sekarang; Minggu pindah ke Senin", () => {
    const r = susunRamal([umur("A", 5, 50), umur("A", 10, 30), umur("A", 12, 20), buka("A", 10, 100), buka("A", 4, 100)], D);
    // Umur 10 -> tinggal umur 12 (2 hari lagi = Minggu, jadi Senin). Umur 4 -> 1 hari 50, 6 hari 30, 8 hari 20.
    assert.deepEqual(isi(r), { "12-26": [50, 50, 0], "12-28": [100, 100, 0], "12-31": [30, 30, 0], "01-02": [20, 20, 0] });
    assert.deepEqual(isi(r, "A"), isi(r)); assert.deepEqual([r.takFaktur, r.takNilai], [0, 0]);
});
test("bila tepat waktu, yang belum jatuh tempo dibayar pada jatuh temponya", () => {
    const r = susunRamal([umur("A", 20, 100), buka("A", 1, 100, 6), buka("A", 15, 40)], D);
    assert.deepEqual(isi(r), { "12-30": [40, 40, 0], "12-31": [0, 100, 0], "01-13": [100, 0, 0] });
});
test("tagihan yang lebih tua daripada semua kebiasaan, atau tanpa kebiasaan, tidak diperkirakan dan disebut jumlahnya", () => {
    const r = susunRamal([umur("A", 20, 100), buka("A", 20, 70), buka("B", 1, 30)], D);
    assert.deepEqual([r.hari.length, r.takFaktur, r.takNilai], [0, 2, 100]);
});
test("penjualan berikutnya dibayar menurut sebaran umur yang sama, dan jumlahnya tidak pernah melebihi penjualannya", () => {
    const r = susunRamal([umur("A", 0, 25), umur("A", 3, 75), { j: "jual", kunci: "A", toko: "", n: 0, sisa: null, v: 100, f: 0 }], D), h = isi(r);
    // Sabtu 25 (tunai), Minggu + Senin 50, lalu 100 per hari sejak hari ke-4.
    assert.deepEqual([h["12-26"], h["12-27"], h["12-28"], h["12-29"], h["01-04"]], [[0, 0, 25], undefined, [0, 0, 50], [0, 0, 100], [0, 0, 200]]);
    assert.ok(r.hari.reduce((t, x) => t + x.baru, 0) <= 365 * 100);
});
test("hanya sepuluh toko terbesar yang dipisahkan, dan jumlahnya tetap bagian dari semua", () => {
    const r = susunRamal([umur("C:X", 9, 1), ...Array.from({ length: 12 }, (_, i) => buka("C:X", 1, 100 + i, null, `T${i}`))], D), toko = new Set(r.hari.filter((h) => h.siapa).map((h) => h.siapa));
    assert.equal(toko.size, 10); assert.ok(!toko.has("T0") && !toko.has("T1") && toko.has("T11"));
    assert.equal(Math.round(isi(r)["01-02"][0]), 1266);
});
