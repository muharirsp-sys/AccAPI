// Aturan murni SuPer AI: kuota dan urutan fitur yang ditahan, perkiraan habis, dan preferensi yang boleh disimpan. Pemilihan keahlian diuji di ./acuan.test.ts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { SETELAN_BAWAAN, bolehKeahlian, cariKeahlian, keahlianHalaman, kuota, perkiraanHabis, periksaPreferensi, rapikanHalaman, tahanFitur, type Setelan } from "./aturan";

const S = (x: Partial<Setelan> = {}): Setelan => ({ ...SETELAN_BAWAAN, total: 1000, fitur: { saran: true, asisten: true, diagnosis: true }, ...x });
test("kuota: dihitung dari saldo yang dicocokkan bila ada; tanda 70, 85, 95", () => {
    assert.deepEqual([0, 699, 700, 850, 950, 5000].map((n) => [kuota(S(), n).sisa, kuota(S(), n).tanda]), [[1000, null], [301, null], [300, 70], [150, 85], [50, 95], [0, 95]]);
    assert.deepEqual(kuota(S({ saldo: { nilai: 200, pada: "2026-12-23T00:00:00Z" } }), 50), { sisa: 150, persen: 85, tanda: 85 });
});
test("kuota menipis: diagnosis berhenti di 85%, tanya jawab di 95%, saran order terakhir; sakelar mati menang", () => {
    const tahan = (p: number) => (["saran", "asisten", "diagnosis"] as const).map((f) => tahanFitur(S(), f, p));
    assert.deepEqual([tahan(84.9), tahan(85), tahan(95), tahan(100)], [[null, null, null], [null, null, "kuota"], [null, "kuota", "kuota"], ["kuota", "kuota", "kuota"]]);
    assert.equal(tahanFitur(SETELAN_BAWAAN, "asisten", 0), "mati", "tanya jawab AI bawaannya mati sampai dinyalakan pengelola");
});
test("perkiraan habis: tanpa pemakaian tidak ditebak", () => {
    assert.equal(perkiraanHabis(1000, 0, "2026-12-23"), null); assert.equal(perkiraanHabis(1000, 100, "2026-12-23"), "2027-01-02"); assert.equal(perkiraanHabis(1e9, 1, "2026-12-23"), "lebih dari 10 tahun");
});
test("preferensi: hanya pilihan yang dikenal; isi bebas tidak bisa disimpan sebagai ingatan", () => {
    for (const [k, v] of [["mode", "terpandu"], ["keaktifan", "tenang"], ["belajar", "ya"], ["awal:/kasus", "kasus"]]) assert.equal(periksaPreferensi(k, v), null, `${k}=${v}`);
    for (const [k, v] of [["mode", "bebas"], ["catatan", "Toko Uji suka diskon"], ["awal:/kasus", "hapus semua"], ["awal:kasus", "kasus"], ["awal:/<b>", "kasus"], [null, "x"], ["mode", 1], ["mode", "toString"], ["keaktifan", "constructor"]]) assert.notEqual(periksaPreferensi(k, v), null, `${k}=${v}`);
});
test("contoh pertanyaan halaman hanya yang diizinkan akun", () => {
    const izin = new Set(["kasus.master"]);
    for (const h of ["/", "/kasus", "/faktur", "/claim-workflow/123", "/tidak-ada"]) assert.ok(keahlianHalaman(h, izin).every((k) => bolehKeahlian(k, izin)), h);
    assert.equal(keahlianHalaman("/kasus", izin)[0].kode, "kasus"); assert.equal(bolehKeahlian(cariKeahlian("klaim")!, izin), false);
});
test("halaman dari peramban dibersihkan", () => { for (const x of [null, 5, "http://a.b/c", "//a.b", "/x?rahasia=1", `/${"a".repeat(500)}`]) assert.match(rapikanHalaman(x), /^\/[^?/]?[^?]{0,199}$/); });
