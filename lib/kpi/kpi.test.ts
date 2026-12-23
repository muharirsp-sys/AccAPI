/* Kamus, pengesahan, dan hitungan rekonsiliasi KPI (P0.6; owner Q285-Q294, Q678, Q1164). Murni; angka contoh. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { IZIN_KPI, KAMUS, KELOMPOK, PEMILIK, cariDefinisi, periksaPengesahan, statusDefinisi, type Pengesahan } from "./kamus.ts";
import { bandingTerbitan, jumlahkan, pemeriksaan, tanggalSetara, turunan, type NilaiPrincipal, type Rekonsiliasi } from "./nilai.ts";

const baris = (principal: string, x: Partial<NilaiPrincipal> = {}): NilaiPrincipal => ({ principal, faktur: 1, tanpaRincian: 0, nilaiTanpaRincian: 0, dpp: 100, total: 111, bruto: 120, dppBarang: 100, retur: 0, dokumenRetur: 0, realisasi: null, closing: x.realisasi === undefined ? null : { sampai: "2026-12-22", dpp: 100, bruto: 120, lengkap: true, salesBelum: 0 }, penerimaan: 0,
    bertarget: 100, tanpaTarget: 0, kantor: 0, ao: 1, aoSales: 1, ec: 1, outlet: 1, outletPeriksa: 0, setara: null, ...x });
const rekon = (b: NilaiPrincipal[], x: Partial<Rekonsiliasi> = {}): Rekonsiliasi => ({ periode: "2026-12", sampai: "2026-12-22", berjalan: true, targetDari: "jks", baris: b, total: jumlahkan(b, { outlet: 1, outletPeriksa: 0 }), nilaiJual: ["VINDA"],
    kelengkapan: { faktur: b.length, nomorGanda: 0, tanpaRincian: 0, nilaiTanpaRincian: 0, hariBelum: 0, hariKas: { terbaca: 22, perlu: 22 }, metodeAsing: 0, closingAsing: 0 }, ...x });

test("kamus: kode tunggal, semua kolom terisi, dan setiap definisi punya kelompok serta penanggung jawab yang dikenal", () => {
    assert.equal(new Set(KAMUS.map((d) => d.kode)).size, KAMUS.length);
    for (const d of KAMUS) {
        assert.ok(d.kelompok in KELOMPOK && d.pemilik in PEMILIK && d.versi >= 1, d.kode);
        for (const [k, v] of Object.entries(d)) assert.ok(typeof v === "number" || v.trim().length > 0, `${d.kode}.${k}`);
        assert.doesNotMatch(Object.values(d).join(" "), /—|undefined/, d.kode);
    }
});
test("pengesahan: hanya penanggung jawabnya, versi yang berlaku, perbaikan wajib beralasan, isi yang berubah tidak lagi sah", () => {
    const v = cariDefinisi("value")!, finance = new Set<string>([IZIN_KPI.finance]), p = { versi: v.versi, keputusan: "disahkan", catatan: "" };
    assert.equal(periksaPengesahan(v, p, finance), null);
    assert.deepEqual([periksaPengesahan(undefined, p, finance), periksaPengesahan(v, p, new Set([IZIN_KPI.sales, IZIN_KPI.lihat])), periksaPengesahan(v, { ...p, versi: 99 }, finance), periksaPengesahan(v, { ...p, keputusan: "x" }, finance),
        periksaPengesahan(v, { ...p, keputusan: "ditolak", catatan: "pendek" }, finance)].map((g) => g?.kode), ["INDIKATOR_TIDAK_ADA", "FORBIDDEN", "VERSI_BERUBAH", "PUTUSAN_TIDAK_VALID", "CATATAN_KURANG"]);
    const r = (x: Partial<Pengesahan>): Pengesahan => ({ kode: "value", versi: v.versi, keputusan: "disahkan", isi: v, catatan: "", nama: "A", pada: "2026-12-23", ...x });
    assert.deepEqual([statusDefinisi(v, []), statusDefinisi(v, [r({})]), statusDefinisi(v, [r({}), r({ keputusan: "ditolak" })]), statusDefinisi(v, [r({ isi: { ...v, rumus: "lama" } })]), statusDefinisi(v, [r({ versi: v.versi + 1 })]), statusDefinisi(v, [r({ kode: "ao" })])],
        ["menunggu", "disahkan", "ditolak", "berubah", "menunggu", "menunggu"]);
});
test("nilai: diskon, PPN, bersih, dan rata-rata; pembagi nol atau data belum ada = null, bukan nol", () => {
    const t = turunan(baris("A", { bruto: 125, retur: 11.1, ec: 4, total: 131, nilaiTanpaRincian: 20, tanpaTarget: 60, kantor: 40, setara: { hariKe: 5, sampai: "2026-11-06", nilai: 80, penuh: false } }));
    assert.deepEqual([t.diskon, t.persenDiskon, t.ppn, Math.round(t.bersih * 10) / 10, t.persenRetur, t.rataTransaksi, t.persenBertarget, t.tumbuh], [25, 20, 11, 119.9, 8.5, 25, 50, 25]);
    const k = turunan(baris("A", { bruto: null, ec: 0, total: 0, dpp: 0 }));
    assert.deepEqual([k.diskon, k.persenDiskon, k.rataTransaksi, k.persenRetur, k.tumbuh], [null, null, null, null, null]);
});
test("jumlah perusahaan: outlet tidak dijumlah dari principal; satu principal yang belum lengkap membuat totalnya belum dapat dinilai", () => {
    const j = jumlahkan([baris("A", { ao: 3, realisasi: 90 }), baris("B", { ao: 2, realisasi: 80 })], { outlet: 3, outletPeriksa: 1 });
    assert.deepEqual([j.ao, j.outlet, j.outletPeriksa, j.realisasi, j.penerimaan, j.bruto], [5, 3, 1, 170, 0, 240]);
    const b = jumlahkan([baris("A", { realisasi: 90 }), baris("B", { bruto: null, penerimaan: null })], { outlet: 1, outletPeriksa: 0 });
    assert.deepEqual([b.realisasi, b.penerimaan, b.bruto], [null, null, null]);
});
test("hari kerja setara: jumlah hari kerja sama, ikut libur dan hari pengganti, bulan lebih pendek = sampai akhir", () => {
    assert.deepEqual(tanggalSetara("2026-12-08", [], "A"), { hariKe: 7, sampai: "2026-11-09", penuh: false }); // 1 Nov hari Minggu
    assert.equal(tanggalSetara("2026-12-08", [{ tanggal: "2026-11-04", principle: "", kerja: false, keterangan: "libur" }], "A")?.sampai, "2026-11-10");
    assert.deepEqual([tanggalSetara("2026-11-01", [], "A"), tanggalSetara("2026-07-31", [], "A")?.penuh], [null, true]);
});
test("pemeriksaan silang: cocok, selisih, dan belum dapat dinilai dibedakan; closing memakai dasar principalnya", () => {
    const h = (r: Rekonsiliasi) => Object.fromEntries(pemeriksaan(r).map((x) => [x.kode, x.hasil]));
    assert.deepEqual(h(rekon([baris("VINDA", { realisasi: 120 }), baris("B", { realisasi: 95 }), baris("C")])), { barang: "cocok", rincian: "cocok", ganda: "cocok", kas: "cocok", "closing:VINDA": "cocok", "closing:B": "selisih", closing: "belum" });
    const r = rekon([baris("VINDA", { bruto: null, realisasi: 120, dppBarang: 50, closing: { sampai: "2026-12-22", dpp: 50, bruto: null, lengkap: true, salesBelum: 0 } })], { kelengkapan: { faktur: 9, nomorGanda: 2, tanpaRincian: 1, nilaiTanpaRincian: 10, hariBelum: 0, hariKas: { terbaca: 21, perlu: 22 }, metodeAsing: 0, closingAsing: 0 } });
    assert.deepEqual(h(r), { barang: "selisih", rincian: "belum", ganda: "selisih", kas: "belum", "closing:VINDA": "belum" });
    assert.equal(h({ ...r, kelengkapan: { ...r.kelengkapan, hariBelum: 1 } }).barang, "belum");
    // Closing yang baru sebagian bulan: selisih tetap terlihat, tetapi yang sama pun belum disebut cocok, dan jumlah perusahaan belum dapat dinilai.
    const sebagian = { sampai: "2026-12-15", dpp: 60, bruto: 70, lengkap: false, salesBelum: 1 }, c = rekon([baris("B", { realisasi: 60, closing: sebagian }), baris("D", { realisasi: 55, closing: sebagian })], { kelengkapan: { ...r.kelengkapan, metodeAsing: 1, closingAsing: 2, hariKas: { terbaca: 22, perlu: 22 } } });
    assert.deepEqual([h(c)["closing:B"], h(c)["closing:D"], h(c).kas, h(c)["closing-asing"], c.total.realisasi], ["belum", "selisih", "belum", "belum", null]);
});
test("laporan terbit: hanya yang berubah, principal baru atau hilang terlihat, belum dinilai tidak dibaca nol", () => {
    const lama = rekon([baris("A", { penerimaan: null }), baris("B")]), kini = rekon([baris("A", { retur: 5, penerimaan: 7, dpp: 100.4 }), baris("C", { total: 0, ao: 0, ec: 0, dpp: 50 })]);
    assert.deepEqual(bandingTerbitan(lama, kini), [{ principal: "A", kolom: "retur", lama: 0, kini: 5 }, { principal: "A", kolom: "penerimaan", lama: null, kini: 7 },
        { principal: "B", kolom: "dpp", lama: 100, kini: 0 }, { principal: "B", kolom: "total", lama: 111, kini: 0 }, { principal: "B", kolom: "ao", lama: 1, kini: 0 }, { principal: "B", kolom: "ec", lama: 1, kini: 0 },
        { principal: "C", kolom: "dpp", lama: 0, kini: 50 }]);
    assert.deepEqual(bandingTerbitan(lama, lama), []);
});
