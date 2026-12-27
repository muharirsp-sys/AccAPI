/* Uji aturan Pusat Persetujuan (Q794-Q803, Q1136). Semua nama dan angka karangan. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { HARI_WAKIL, JENIS_SETUJU, MASSAL, bolehPutus, hariTunggu, isiBukti, periksaWakil, urutkan, wakilBerlaku, type BarisTunggu, type Wakil } from "./aturan.ts";

const H = "2026-12-28", izin = new Set(["umum.setuju", "manajemen.setuju"]), kosong = new Set<string>();
const b = (x: Partial<BarisTunggu> = {}): BarisTunggu => ({ jenis: "beli", id: "1", judul: "Kertas", nilai: 500_000, izin: "umum.setuju", pengaju: "USUL", pengajuId: "usul", milik: ["usul"], terlarang: false, wajib: "", cek: null, diajukan: "2026-12-20T00:00:00.000Z", rinci: [["Keperluan", "Kantor"]], perhatian: [], ...x });
const w = (x: Partial<Wakil> = {}): Wakil => ({ id: "w", dariId: "bos", dariNama: "BOS", keId: "wakil", keNama: "WAKIL", jenis: ["beli"], batas: 1_000_000, mulai: "2026-12-27", sampai: "2026-12-30", dicabut: false, ...x });

test("Q795: izin bagiannya yang menentukan; pengajuan sendiri tertutup bila bagiannya mewajibkan orang lain", () => {
    assert.equal(bolehPutus(b(), "bos", izin, null, H), null); assert.match(bolehPutus(b(), "bos", kosong, null, H)!, /belum diberi izin/); assert.match(bolehPutus(b({ izin: "umum.setuju_atas" }), "bos", izin, null, H)!, /belum diberi izin/);
    assert.equal(bolehPutus(b(), "usul", izin, null, H), null, "boleh asal beralasan"); assert.match(bolehPutus(b({ terlarang: true }), "usul", izin, null, H)!, /orang lain/);
});
test("Q801: pengganti tidak pernah lebih berwenang dari yang diwakilinya", () => {
    const p = (x: Partial<BarisTunggu> = {}, y: Partial<Wakil> = {}, akun = "wakil", hak: ReadonlySet<string> = izin, hari = H) => bolehPutus(b(x), akun, hak, w(y), hari);
    assert.equal(p(), null); assert.equal(p({ nilai: 1_000_000 }), null); assert.match(p({ nilai: 1_000_001 })!, /di atas batas/); assert.match(p({ nilai: null })!, /di atas batas/, "nilai tidak diketahui"); assert.equal(p({ nilai: 9e9 }, { batas: null }), null);
    assert.match(p({ nilai: 900_000, dasar: 1_800_000 })!, /di atas batas/, "pembelian yang dipecah dihitung bersama yang serupa"); assert.equal(p({ nilai: 900_000, dasar: 900_000 }), null);
    const sdm = { jenis: "butuh", izin: "rekrutmen.sahkan" } as const, hakSdm = new Set(["rekrutmen.sahkan"]); assert.match(p({ ...sdm, nilai: 5_000_000 }, { jenis: ["butuh"] }, "wakil", hakSdm)!, /di atas batas/); assert.equal(p({ ...sdm, nilai: 1_000_000 }, { jenis: ["butuh"] }, "wakil", hakSdm), null);
    assert.match(p({}, {}, "wakil", kosong)!, /BOS tidak punya izin/); assert.match(p({}, {}, "lain")!, /tidak berlaku/); assert.match(p({ jenis: "anggaran", izin: "manajemen.setuju" })!, /tidak termasuk/); assert.match(p({ milik: ["wakil"] })!, /orang lain/); assert.match(p({ milik: ["bos"] })!, /orang lain/);
    for (const [y, hari] of [[{ dicabut: true }, H], [{}, "2026-12-26"], [{}, "2026-12-31"]] as const) assert.match(p({}, y, "wakil", izin, hari)!, /tidak berlaku/);
    assert.ok(wakilBerlaku(w(), "2026-12-27") && wakilBerlaku(w(), "2026-12-30"));
});
test("Q801: penunjukan pengganti dibatasi jenis, lama, dan alasannya", () => {
    const p = (x: object = {}) => periksaWakil({ dariId: "bos", keId: "wakil", jenis: ["beli"], batas: null, mulai: H, sampai: "2026-12-30", alasan: "Cuti tahunan", ...x }, izin, H);
    assert.equal(p(), null); assert.match(p({ keId: "bos" })!, /orang lain/); assert.match(p({ jenis: [] })!, /jenis/); assert.match(p({ jenis: ["ngawur"] })!, /jenis/); assert.match(p({ jenis: ["beli", "jurnal"] })!, /tidak berwenang/); assert.match(p({ mulai: "2026-12-27" })!, /paling cepat hari ini/); assert.match(p({ sampai: "2026-12-27" })!, /selesai/);
    assert.equal(p({ sampai: "2027-01-26" }), null); assert.match(p({ sampai: "2027-01-27" })!, new RegExp(`${HARI_WAKIL} hari`)); assert.match(p({ batas: 0 })!, /lebih dari nol/); assert.match(p({ alasan: "cuti" })!, /alasan/);
});
test("Q797, Q1136: yang perlu diperhatikan di atas, lalu yang paling lama; yang menyangkut uang tidak bisa sekaligus; bukti ikut berubah bila isinya berubah", () => {
    const rows = [b({ id: "1" }), b({ id: "2", diajukan: "2026-12-01T00:00:00.000Z" }), b({ id: "3", perhatian: ["Di atas anggaran"] })]; assert.deepEqual(urutkan(rows).map((x) => x.id), ["3", "2", "1"]); assert.ok(MASSAL.every((j) => !JENIS_SETUJU[j].uang));
    assert.notEqual(isiBukti(b()), isiBukti(b({ nilai: 500_001 }))); assert.notEqual(isiBukti(b()), isiBukti(b({ perhatian: ["Nilai pernah berubah"] }))); assert.equal(isiBukti(b()), isiBukti(b({ cek: 5, wajib: "x" })));
    assert.deepEqual([hariTunggu("2026-12-20T00:00:00.000Z", Date.parse("2026-12-28T00:00:00.000Z")), hariTunggu("2026-12-29T00:00:00.000Z", Date.parse("2026-12-28T00:00:00.000Z"))], [8, 0]);
});
