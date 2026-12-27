import { test } from "node:test";
import assert from "node:assert/strict";
import { LANGKAH, STATUS_TEMUAN, UJI, UJI_SAH, izinBertabrakan, jatuhTempoBerikut, keadaanKewajiban, langkahTemuan, periksaLangkah, tingkatRisiko, type StatusTemuan } from "./aturan.ts";

const pemeriksa = { id: "p", catat: true, tanggapi: false }, bagian = { id: "b", catat: false, tanggapi: true }, dua = { id: "b", catat: true, tanggapi: true };

test("Q593, Q594: temuan berjalan bergantian, dan yang diperiksa tidak bisa memutus temuannya sendiri", () => {
    const urut: [StatusTemuan, typeof pemeriksa][] = [["indikasi", pemeriksa], ["terbukti", bagian], ["dijelaskan", pemeriksa], ["perbaikan", bagian], ["diuji", pemeriksa]];
    for (const [status, siapa] of urut) {
        const t = { status, picId: status === "indikasi" ? null : "b", diri: false }, lawan = siapa === pemeriksa ? bagian : pemeriksa;
        assert.ok(langkahTemuan(t, siapa).length > 0, status); assert.deepEqual(langkahTemuan(t, lawan), [], status); assert.equal(STATUS_TEMUAN[status].giliran, siapa === pemeriksa ? "pemeriksa" : "bagian");
        if (siapa === pemeriksa) { assert.deepEqual(langkahTemuan({ ...t, diri: true }, pemeriksa), [], "pokok temuan tidak memutusnya"); assert.match(periksaLangkah({ ...t, diri: true }, langkahTemuan(t, pemeriksa)[0], pemeriksa) ?? "", /akun Anda sendiri/); }
        if (status !== "indikasi") assert.ok(langkahTemuan(t, dua).every((l) => LANGKAH[l].oleh === "bagian"), "pemeriksa yang menjadi penanggung jawab hanya bisa menjawab");
    }
    assert.match(periksaLangkah({ status: "diuji", picId: "b", diri: false }, "tutup", dua) ?? "", /pemeriksa lain/); assert.match(periksaLangkah({ status: "selesai", picId: "b", diri: false }, "tutup", pemeriksa) ?? "", /berubah/);
    assert.deepEqual(langkahTemuan({ status: "selesai", picId: "b", diri: false }, pemeriksa), []);
});

test("Q596: izin yang bertabrakan disebut menurut pekerjaannya", () => {
    assert.deepEqual(izinBertabrakan(new Set(["buku.catat", "buku.setuju", "dana.catat"])), ["Mengajukan dan mengesahkan tutup buku"]); assert.deepEqual(izinBertabrakan(new Set(["buku.lihat", "dana.catat"])), []);
});

test("Q611: tiap pemeriksaan otomatis menyebut penjelasan yang wajar dan cara memastikannya, tanpa menuduh", () => {
    for (const k of UJI_SAH) { const u = UJI[k], semua = [u.nama, u.kenapa, u.sah, u.cara].join(" "); assert.ok(u.sah.length > 10 && u.cara.length > 10, k); assert.doesNotMatch(semua, /curang|penipuan|pelanggar|bersalah|menggelapkan|mencuri/i, k); }
});

test("Q615, Q621: tingkat risiko dan jatuh tempo berulang", () => {
    assert.deepEqual([4, 8, 14, 15, 25].map((n) => tingkatRisiko(n).label), ["Rendah", "Sedang", "Sedang", "Tinggi", "Tinggi"]);
    assert.equal(jatuhTempoBerikut("2026-12-31", "bulan"), "2027-01-31"); assert.equal(jatuhTempoBerikut("2027-01-31", "bulan"), "2027-02-28"); assert.equal(jatuhTempoBerikut("2026-11-30", "triwulan"), "2027-02-28"); assert.equal(jatuhTempoBerikut("2028-02-29", "tahun"), "2029-02-28"); assert.equal(jatuhTempoBerikut("2026-12-31", "tidak"), null);
    assert.deepEqual([keadaanKewajiban("2026-12-26", 14, "2026-12-27"), keadaanKewajiban("2026-12-27", 14, "2026-12-27"), keadaanKewajiban("2027-01-10", 14, "2026-12-27"), keadaanKewajiban("2027-01-11", 14, "2026-12-27")], ["lewat", "dekat", "dekat", "aman"]);
});
