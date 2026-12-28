import assert from "node:assert/strict";
import test from "node:test";
import { awalPeriode, bulanJatuh, cekBerikut, nilaiRutin, periksaPesan, tanggalJatuh, uraiButir, type BulanRutin, type JadwalRutin } from "./tempat-aturan";

test("Q537: waktu pemesanan harus masuk akal", () => {
    const kini = new Date("2026-12-28T02:00:00Z"), t = (s: string) => new Date(s);
    assert.equal(periksaPesan(t("2026-12-28T03:00:00Z"), t("2026-12-28T05:00:00Z"), "ruang", kini), null);
    assert.equal(periksaPesan(t("2026-12-28T01:30:00Z"), t("2026-12-28T05:00:00Z"), "ruang", kini), null, "baru setengah jam lalu masih bisa dicatat");
    assert.match(String(periksaPesan(t("2026-12-28T00:30:00Z"), t("2026-12-28T05:00:00Z"), "ruang", kini)), /sudah lewat/);
    assert.match(String(periksaPesan(t("2026-12-28T05:00:00Z"), t("2026-12-28T05:00:00Z"), "ruang", kini)), /sesudah waktu mulai/);
    assert.match(String(periksaPesan(t("2026-12-29T00:00:00Z"), t("2026-12-30T00:00:00Z"), "ruang", kini)), /16 jam/);
    assert.equal(periksaPesan(t("2026-12-29T00:00:00Z"), t("2026-12-30T00:00:00Z"), "aset", kini), null);
    assert.match(String(periksaPesan(t("2027-06-01T00:00:00Z"), t("2027-06-01T02:00:00Z"), "aset", kini)), /90 hari/);
    assert.match(String(periksaPesan(null, null, "aset", kini)), /Isi waktu/);
});
test("Q543: pemeriksaan berikutnya dihitung dari yang terakhir, dan hal yang bermasalah wajib dijelaskan", () => {
    assert.deepEqual(cekBerikut({ mulai: "2026-12-20", tiap: 7 }, null, "2026-12-28"), { tanggal: "2026-12-20", telat: 8 });
    assert.deepEqual(cekBerikut({ mulai: "2026-12-01", tiap: 7 }, "2026-12-25", "2026-12-28"), { tanggal: "2027-01-01", telat: 0 });
    const butir = [{ nama: "Lampu", standar: "Menyala semua" }, { nama: "APAR", standar: "Jarum di hijau" }];
    assert.match(String(uraiButir([{ nama: "Lampu", baik: true }], butir)), /hasil APAR/);
    assert.match(String(uraiButir([{ nama: "Lampu", baik: true }, { nama: "APAR", baik: false }], butir)), /masalahnya di APAR/);
    assert.deepEqual(uraiButir([{ nama: "Lampu", baik: true }, { nama: "APAR", baik: false, ket: " Jarum  merah " }], butir), [{ nama: "Lampu", baik: true, ket: "" }, { nama: "APAR", baik: false, ket: "Jarum merah" }]);
});
const R: JadwalRutin = { tiap: 1, tanggal: 20, mulai: "2026-05-01", sampai: null }, isi = (n: (number | null)[], faktur = 100): BulanRutin[] => n.map((nilai, i) => ({ bulan: `2026-${String(i + 5).padStart(2, "0")}`, nilai, pakai: null, faktur }));
test("Q538: bulan dan tanggal jatuh tempo", () => {
    assert.equal(bulanJatuh({ ...R, tiap: 3 }, "2026-08"), true); assert.equal(bulanJatuh({ ...R, tiap: 3 }, "2026-09"), false); assert.equal(bulanJatuh({ ...R, tiap: 12 }, "2027-05"), true);
    assert.equal(bulanJatuh(R, "2026-04"), false); assert.equal(bulanJatuh({ ...R, sampai: "2026-10-15" }, "2026-11"), false);
    assert.deepEqual(["2026-05", "2026-07", "2026-08", "2027-01", "2026-04"].map((b) => awalPeriode({ ...R, tiap: 3 }, b)), ["2026-05", "2026-05", "2026-08", "2026-11", null], "pembayaran yang terlambat sebulan tetap masuk tagihannya sendiri"); assert.equal(awalPeriode({ ...R, sampai: "2026-10-15" }, "2026-11"), null);
    assert.equal(tanggalJatuh("2027-02", 31), "2027-02-28"); assert.equal(tanggalJatuh("2028-02", 30), "2028-02-29"); assert.equal(tanggalJatuh("2026-12", 5), "2026-12-05");
});
test("Q539: kenaikan ditandai hanya bila penjualannya tidak ikut naik", () => {
    const biasa = nilaiRutin(R, isi([100, 100, 100, 100, 100, 100, 130]), "2026-12-28");
    assert.deepEqual([biasa.akhir?.bulan, biasa.naik, biasa.periksa, biasa.biasa], ["2026-11", 30, true, 100]);
    const ramai = nilaiRutin(R, isi([100, 100, 100, 100, 100, 100, 130]).map((b, i) => (i === 6 ? { ...b, faktur: 125 } : b)), "2026-12-28");
    assert.equal(ramai.periksa, false, "fakturnya naik 25%, jadi wajar");
    assert.equal(nilaiRutin(R, isi([100, 100, 100, 100, 100, 100, 120]), "2026-12-28").periksa, false, "tepat 20% belum ditandai");
    assert.equal(nilaiRutin(R, isi([null, null, null, null, null, 100, 200]), "2026-12-28").naik, null, "satu tagihan sebelumnya belum cukup sebagai pembanding");
    assert.equal(nilaiRutin(R, isi([100, 100, 100, 100, 100, 100, 100]).map((b, i) => ({ ...b, pakai: i === 6 ? 90 : 60 })), "2026-12-28").periksa, true, "pemakaiannya naik walau rupiahnya tetap");
});
test("Q538: tagihan yang lewat sepuluh hari dan belum tercatat disebutkan, bulan berjalan tidak dinilai", () => {
    const n = nilaiRutin(R, isi([100, 100, 100, null, 100, 100, 100, 400]), "2026-12-28");
    assert.deepEqual(n.belum, ["2026-08"]); assert.equal(n.akhir?.bulan, "2026-11");
    assert.deepEqual(nilaiRutin(R, isi([100, 100, 100, 100, 100, 100, 100, null]), "2026-12-30").belum, [], "tanggal 20 ditambah 10 hari belum lewat");
    assert.deepEqual(nilaiRutin(R, isi([100, 100, 100, 100, 100, 100, 100, null]), "2026-12-31").belum, ["2026-12"]);
});
