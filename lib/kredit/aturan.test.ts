/* Aturan murni kredit lintas principal: keadaan divisi, ambang berat, pengecualian yang belum dikembalikan, dan pemisahan orang. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { berat, lebihLonggar, memenuhi, periksaAksi, periksaIsian, sebabDivisi, statusSesudah, type Pengajuan, type Posisi } from "./aturan.ts";

const pos = (piutang: number, umur: number | null, hari: number | null, nominal: number | null): Posisi => ({ piutang, umur, batas: { hari, nominal } });
const HARI = "2026-12-24", A = "alasan yang cukup";

test("keadaan divisi memakai batas Accurate: hari dihitung >=, nilai dihitung >, batas yang tidak dicentang tidak menahan", () => {
    assert.deepEqual(sebabDivisi(pos(100, 27, 28, 1000)), []);
    assert.deepEqual(sebabDivisi(pos(100, 28, 28, 1000)), ["hari"]);
    assert.deepEqual(sebabDivisi(pos(1000, 1, 28, 1000)), []);
    assert.deepEqual(sebabDivisi(pos(1001, 40, 28, 1000)), ["hari", "nominal"]);
    assert.deepEqual(sebabDivisi(pos(9e9, 900, null, null)), []);
    assert.deepEqual(sebabDivisi(pos(50, 2, 1, 1)), ["ditahan"], "limit 1/1 = ditahan owner, bukan sekadar lewat batas");
    assert.deepEqual(sebabDivisi(pos(0, null, 1, 1)), [], "ditahan tanpa sisa tagihan bukan risiko");
});
test("berat hanya 30 hari lewat batas atau ditahan; lewat nilai saja tidak", () => {
    assert.equal(berat(pos(100, 57, 28, 1000)), false); assert.equal(berat(pos(100, 58, 28, 1000)), true);
    assert.equal(berat(pos(5000, 3, 28, 1000)), false); assert.equal(berat(pos(50, 3, 1, 1)), true); assert.equal(berat(pos(50, 900, null, 1000)), false);
});
test("order memenuhi aturan divisinya dihitung bersama nilai order; toko yang ditahan tidak pernah memenuhi", () => {
    assert.equal(memenuhi(pos(600, 5, 28, 1000), 400), true); assert.equal(memenuhi(pos(600, 5, 28, 1000), 401), false);
    assert.equal(memenuhi(pos(0, null, 1, 1), 10), false); assert.equal(memenuhi(pos(0, null, null, null), 1e12), true);
});
test("batas yang belum dikembalikan: lebih besar atau tidak dicentang; lebih ketat dianggap sudah kembali", () => {
    const asal = { hari: 28, nominal: 1000 };
    assert.equal(lebihLonggar({ hari: 28, nominal: 1000 }, asal), false); assert.equal(lebihLonggar({ hari: null, nominal: 1000 }, asal), true);
    assert.equal(lebihLonggar({ hari: 28, nominal: 2000 }, asal), true); assert.equal(lebihLonggar({ hari: 14, nominal: 500 }, asal), false);
    assert.equal(lebihLonggar({ hari: null, nominal: null }, { hari: null, nominal: null }), false);
});
test("pengajuan sudah bayar wajib nomor bukti, nominal, dan tanggal yang sudah lewat", () => {
    const x = { sebab: "sudah_bayar", catatan: A, buktiRef: "TRF-1", buktiNominal: 5000, buktiTanggal: HARI };
    assert.equal(periksaIsian(x, HARI), null);
    for (const salah of [{ sebab: "toString" }, { catatan: "pendek" }, { buktiRef: " " }, { buktiNominal: 0 }, { buktiNominal: null }, { buktiTanggal: "2026-12-25" }, { buktiTanggal: "" }]) assert.ok(periksaIsian({ ...x, ...salah }, HARI), JSON.stringify(salah));
    assert.equal(periksaIsian({ sebab: "lintas", catatan: A, buktiRef: "", buktiNominal: null, buktiTanggal: "" }, HARI), null);
});

const p = (x: Partial<Pengajuan> = {}): Pengajuan => ({ sebab: "sudah_bayar", status: "putusan", buktiHasil: "cocok", pengaju: "sales", pemeriksa: "coll", verifikator: "kasir", nilai: null, ...x });
const orang = (id: string, ...izin: string[]) => ({ id, izin: new Set(izin) }), CC = orang("cc", "kredit.putus");
test("pengaju tidak memutus pengajuannya sendiri, dan satu orang tidak menangani dua langkah", () => {
    assert.match(periksaAksi("putus", p({ pengaju: "cc" }), { keputusan: "diteruskan", alasan: A }, CC, HARI)!, /sendiri/);
    assert.match(periksaAksi("putus", p({ verifikator: "cc" }), { keputusan: "diteruskan", alasan: A }, CC, HARI)!, /orang lain/);
    assert.match(periksaAksi("verifikasi", p({ status: "verifikasi", pemeriksa: "x", verifikator: null }), { cocok: true, alasan: "" }, orang("x", "kasir.catat"), HARI)!, /orang lain/);
    assert.equal(periksaAksi("putus", p(), { keputusan: "diteruskan", alasan: A }, CC, HARI), null);
});
test("izin dan urutan langkah", () => {
    assert.match(periksaAksi("putus", p(), { keputusan: "diteruskan", alasan: A }, orang("x", "kredit.lihat"), HARI)!, /izin/);
    assert.match(periksaAksi("putus", p({ status: "verifikasi" }), { keputusan: "diteruskan", alasan: A }, CC, HARI)!, /pindah langkah/);
    assert.match(periksaAksi("putus", p({ status: "pengecualian" }), { keputusan: "ditahan", alasan: A }, CC, HARI)!, /pindah langkah/);
    assert.equal(periksaAksi("putus", p({ status: "ditahan" }), { keputusan: "diteruskan", alasan: A }, CC, HARI), null, "yang ditahan boleh diputus ulang");
    assert.equal(periksaAksi("bukti", p({ status: "bukti", pemeriksa: null, verifikator: null }), { cocok: true, alasan: "" }, orang("c", "kredit.periksa_bukti"), HARI), null);
    assert.ok(periksaAksi("bukti", p({ status: "bukti", pemeriksa: null, verifikator: null }), { cocok: false, alasan: "" }, orang("c", "kredit.periksa_bukti"), HARI), "tidak cocok wajib beralasan");
});
test("pengecualian: bukan untuk lintas divisi, bukti harus cocok, bernilai, dan sementara", () => {
    const x = { keputusan: "pengecualian", alasan: A, nilai: 1e6, sampai: "2026-12-31" };
    assert.match(periksaAksi("putus", p({ sebab: "batas", nilai: 1e6 + 1 }), x, CC, HARI)!, /lebih kecil dari nilai order/); assert.equal(periksaAksi("putus", p({ sebab: "batas", nilai: 1e6 }), x, CC, HARI), null);
    assert.equal(periksaAksi("putus", p(), x, CC, HARI), null); assert.equal(periksaAksi("putus", p({ sebab: "batas", buktiHasil: null }), x, CC, HARI), null);
    assert.ok(periksaAksi("putus", p({ sebab: "lintas" }), x, CC, HARI)); assert.ok(periksaAksi("putus", p({ buktiHasil: "tidak_cocok" }), x, CC, HARI)); assert.ok(periksaAksi("putus", p({ buktiHasil: null }), x, CC, HARI));
    for (const salah of [{ nilai: 0 }, { nilai: null }, { sampai: "2026-12-23" }, { sampai: "2027-01-24" }, { sampai: "" }, { alasan: "ya" }]) assert.ok(periksaAksi("putus", p(), { ...x, ...salah }, CC, HARI), JSON.stringify(salah));
    assert.equal(periksaAksi("putus", p(), { ...x, sampai: "2027-01-23" }, CC, HARI), null);
});
test("batal hanya oleh pengaju dan sebelum diputus; yang sudah ditahan tidak bisa dilepas pengajunya", () => {
    const s = orang("sales");
    assert.equal(periksaAksi("batal", p(), { alasan: A }, s, HARI), null); assert.ok(periksaAksi("batal", p(), { alasan: A }, CC, HARI)); assert.ok(periksaAksi("batal", p({ status: "ditahan" }), { alasan: A }, s, HARI));
});
test("status sesudah langkah: bukti yang tidak cocok tetap sampai ke Credit Control", () => {
    assert.deepEqual([statusSesudah("bukti", { cocok: true, alasan: "" }), statusSesudah("bukti", { cocok: false, alasan: A }), statusSesudah("verifikasi", { cocok: true, alasan: "" }), statusSesudah("putus", { keputusan: "ditahan", alasan: A }), statusSesudah("batal", { alasan: A })],
        ["verifikasi", "putusan", "putusan", "ditahan", "batal"]);
});
