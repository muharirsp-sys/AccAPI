import assert from "node:assert/strict";
import test from "node:test";
import { BATAS_TAUTAN, alurDokumen, bedaVersi, bolehBuka, keadaanTautan, tahapIngat, tolakBagikan, uraiRingkas, type HakDokumen, type IsiVersi } from "./aturan";

const TANPA: HakDokumen = { lihat: false, kelola: false, sahkan: false, rahasia: false, bagikan: false };
test("Q740, Q741: dokumen berlaku sesudah disahkan, dan yang berlaku diakhiri dengan alasan", () => {
    const p = { pencatat: false, kelola: false, sahkan: true };
    assert.equal(alurDokumen("diterima", "sah", p, ""), null); assert.match(String(alurDokumen("diterima", "sah", { ...p, pencatat: true }, "")), /alasan mengesahkannya sendiri/); assert.equal(alurDokumen("diterima", "sah", { ...p, pencatat: true }, "hanya saya yang bertugas"), null);
    assert.match(String(alurDokumen("diterima", "sah", { ...p, sahkan: false, kelola: true }, "")), /belum diberi izin/); assert.match(String(alurDokumen("diterima", "tolak", p, "")), /alasan/);
    assert.match(String(alurDokumen("berlaku", "sah", p, "")), /sudah berstatus berlaku/); assert.equal(alurDokumen("berlaku", "akhiri", p, "Sewa selesai"), null); assert.match(String(alurDokumen("diterima", "akhiri", p, "x")), /menunggu diperiksa/);
});
test("Dokumen rahasia hanya untuk penanggung jawab, pencatat, dan izin rahasia", () => {
    const d = { rahasia: true, picId: "k1", olehId: "u1" }, a = (hak: Partial<HakDokumen>, id = "u9", karyawanId: string | null = "k9") => ({ id, karyawanId, hak: { ...TANPA, ...hak } });
    assert.equal(bolehBuka(d, a({ lihat: true, kelola: true, sahkan: true })), false); assert.equal(bolehBuka(d, a({ rahasia: true })), true); assert.equal(bolehBuka(d, a({}, "u9", "k1")), true); assert.equal(bolehBuka(d, a({}, "u1")), true);
    assert.equal(bolehBuka({ ...d, rahasia: false }, a({ lihat: true })), true); assert.equal(bolehBuka({ ...d, rahasia: false }, a({})), false); assert.equal(bolehBuka({ rahasia: false, picId: null, olehId: "u1" }, a({}, "u9", null)), false, "tanpa penanggung jawab dan tanpa data karyawan");
});
test("Q743: yang rahasia, belum berlaku, atau tanpa berkas tidak keluar, dan tautan menutup sendiri", () => {
    const d = { status: "berlaku", rahasia: false, berkasId: "b" } as const; assert.equal(tolakBagikan(d), null); assert.match(tolakBagikan({ ...d, rahasia: true })!, /rahasia/); assert.match(tolakBagikan({ ...d, status: "diterima" })!, /berlaku/); assert.match(tolakBagikan({ ...d, berkasId: null })!, /Berkasnya/);
    const kini = new Date("2026-12-28T00:00:00Z"), t = { sampai: new Date("2026-12-29T00:00:00Z"), cabutPada: null, salah: 0 };
    assert.deepEqual([keadaanTautan(t, d, kini), keadaanTautan({ ...t, sampai: kini }, d, kini), keadaanTautan({ ...t, cabutPada: kini }, d, kini), keadaanTautan({ ...t, salah: BATAS_TAUTAN.salah }, d, kini), keadaanTautan({ ...t, salah: BATAS_TAUTAN.salah - 1 }, d, kini), keadaanTautan(t, { ...d, status: "diganti" }, kini), keadaanTautan(t, { ...d, rahasia: true }, kini)], ["aktif", "lewat", "cabut", "kunci", "aktif", "tutup", "tutup"]);
});
test("Q521: pengingat 60, 30, 14, dan 7 hari", () => {
    const h = "2026-12-28";
    assert.deepEqual([null, "2027-03-01", "2027-02-26", "2027-01-27", "2027-01-11", "2027-01-04", "2026-12-28", "2026-12-27"].map((s) => tahapIngat(s, h)), [null, null, 60, 30, 14, 7, 7, 0]);
});
test("Q739: hanya yang berubah yang disebut", () => {
    const x: IsiVersi = { judul: "Sewa gudang", nomorAsli: "1", dari: "A", untuk: "B", tanggal: "2026-01-01", mulai: null, sampai: "2026-12-31", nilai: 100, ringkas: { wajib: "Bayar tiap tiga bulan" } }, tampil = { uang: (n: number | null) => String(n), tanggal: (t: string | null) => t ?? "tanpa batas" };
    assert.deepEqual(bedaVersi("kontrak", x, { ...x, sampai: null, nilai: 120, ringkas: { wajib: "Bayar tiap bulan" } }, tampil), [{ nama: "Berlaku sampai", lama: "2026-12-31", baru: "tanpa batas" }, { nama: "Nilai", lama: "100", baru: "120" }, { nama: "Kewajiban kedua pihak", lama: "Bayar tiap tiga bulan", baru: "Bayar tiap bulan" }]);
    assert.deepEqual(uraiRingkas("langganan", { pengguna: " 12 ", sandi: "x", admin: "" }), { pengguna: "12" }, "isian yang tidak dikenal dibuang");
});
