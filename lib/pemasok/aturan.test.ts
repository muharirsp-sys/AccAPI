import assert from "node:assert/strict";
import test from "node:test";
import { alurUsul, dugaanSama, nilaiHarga, normaNama, normaTelepon, persen, samarRekening, syaratKurang, tahanBeli, type Ciri } from "./aturan";

test("Q480: nama tanpa badan usaha dan jalur GT atau MT dianggap sama", () => {
    assert.equal(normaNama("PT. Contoh Jaya, Tbk (GT)"), "CONTOH JAYA"); assert.equal(normaNama("Contoh Jaya (MT)"), "CONTOH JAYA");
    assert.equal(normaTelepon("+62 812-3456-7890"), normaTelepon("0812 3456 7890"));
    const c = (id: string, x: Partial<Ciri>): Ciri => ({ id, nama: `Usaha ${id}`, npwp: "", telepon: "", rekening: [], ...x });
    const d = dugaanSama([c("a", { nama: "PT Contoh Jaya", rekening: ["111-222-333"] }), c("b", { nama: "CONTOH JAYA (MT)", rekening: ["111222333"] }), c("c", { telepon: "0411 555 666" }), c("d", { telepon: "+62411555666" }), c("e", { npwp: "00.000.000.0-000.000" }), c("f", { npwp: "00.000.000.0-000.000" })]);
    assert.deepEqual(d, [{ a: "a", b: "b", sebab: ["nama", "nomor rekening"] }, { a: "c", b: "d", sebab: ["nomor telepon"] }], "NPWP nol bukan tanda pemasok yang sama");
    assert.deepEqual(dugaanSama(["1", "2", "3", "4", "5", "6"].map((i) => c(i, { telepon: "0411 700 700" }))), [], "nomor yang dipakai enam pemasok bukan ciri");
});
test("Q481: kelengkapan mengikuti jenis pemasoknya", () => {
    assert.deepEqual(syaratKurang("lain", "orang", ["KTP pemilik usaha", "Alamat dan nomor kontak sudah dihubungi"]), []);
    assert.deepEqual(syaratKurang("ekspedisi", "badan", ["NPWP atau NIB perusahaan"]), ["Alamat dan nomor kontak sudah dihubungi", "Nomor rekening atas nama pemasok", "Perjanjian atau penawaran tertulis"]);
});
test("Q482: usulan sendiri tidak bisa disahkan sendiri", () => {
    const p = { pengusul: false, kelola: false, sahkan: true };
    assert.equal(alurUsul("menunggu", "sah", p, ""), null); assert.match(String(alurUsul("menunggu", "sah", { ...p, pengusul: true }, "sudah saya cek")), /orang lain/);
    assert.match(String(alurUsul("menunggu", "sah", { ...p, sahkan: false, kelola: true }, "")), /belum diberi izin/); assert.match(String(alurUsul("menunggu", "ditolak", p, "")), /alasan/);
    assert.equal(alurUsul("menunggu", "batal", { pengusul: true, kelola: false, sahkan: false }, "salah ketik"), null); assert.match(String(alurUsul("sah", "batal", p, "x")), /sudah berstatus disahkan/);
});
test("Q491: hanya pembelian baru yang tertahan", () => {
    assert.deepEqual((["aktif", "evaluasi", "terbatas", "tahan", "mati"] as const).filter(tahanBeli), ["tahan", "mati"]);
    assert.equal(samarRekening("1234567890"), "•••• 7890");
});
test("Q485: harga dibanding nilai tengah pembelian sebelumnya", () => {
    const t = (tanggal: string, harga: number) => ({ tanggal, harga, nomor: tanggal });
    assert.equal(nilaiHarga([]), null);
    const satu = nilaiHarga([t("2026-10-01", 100), t("2026-11-01", 150)]); assert.deepEqual([satu?.naik, satu?.jauh], [null, false], "satu pembelian sebelumnya belum cukup");
    const n = nilaiHarga([t("2026-12-01", 112), t("2026-10-01", 100), t("2026-11-01", 100), t("2026-11-15", 40)]); assert.deepEqual([n?.biasa, n?.naik, n?.jauh], [100, 12, true], "harga promo sekali tidak menjadi pembanding");
    assert.equal(nilaiHarga([t("2026-10-01", 100), t("2026-11-01", 100), t("2026-12-01", 109)])?.jauh, false);
    assert.equal(persen({ baik: 2, semua: 3 }), 67); assert.equal(persen({ baik: 0, semua: 0 }), null);
});
