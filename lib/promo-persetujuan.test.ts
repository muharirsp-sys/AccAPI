/*
 * Tujuan: Mengunci aturan persetujuan promo: pemisahan orang, kembali ke SM hanya bila materi berubah, uji batas periode, konflik peserta, beda versi.
 * Caller: npm test. Dependensi: node:test. Main Functions: kasus uji. Side Effects: tidak ada.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { BridgeRow } from "./summary-bridge.ts";
import { IZIN_PROMO, aksiBoleh, bandingkanAturan, konflikPromo, materiAturan, periksaAksi, tahapAwal, ujiAmbang, ujiPeriode, type Pengajuan } from "./promo-persetujuan.ts";

const r = (x: Partial<BridgeRow> = {}): BridgeRow => ({ principal: "P", suratProgram: "S-1", promoLabel: "", promoGroupId: "", promoGroup: "G", itemCode: "A", itemName: "BARANG A", customerCode: "",
    periodStart: "2026-12-01", periodEnd: "2026-12-15", active: true, tierNo: 1, triggerQty: "0", triggerUnit: "PCS", benefitType: "DISC_PCT", benefitValue: "3", benefitUnit: "", benefitBeban: "PRINCIPAL",
    channel: "", outletList: "", outletListMode: "", firstPo: false, note: "", ...x });
const p = (x: Partial<Pengajuan> = {}): Pengajuan => ({ status: "menunggu_sm", diajukanId: "u1", smId: null, konflik: 0, ...x });
const orang = (id: string, ...izin: string[]) => ({ id, punya: (k: string) => izin.includes(k) });
const SM = IZIN_PROMO.sm, ACC = IZIN_PROMO.accounting, semua = Object.values(IZIN_PROMO);
const kode = (h: ReturnType<typeof periksaAksi>) => ("ke" in h ? h.ke : h.galat.status);

test("persetujuan: Admin Promo -> SM -> Accounting, tiap langkah orang yang berbeda walau izinnya lengkap", () => {
    assert.equal(kode(periksaAksi(p(), "setujui", orang("u2", SM), "")), "menunggu_accounting");
    assert.equal(kode(periksaAksi(p(), "setujui", orang("u2", ACC), "")), 403);
    assert.equal(kode(periksaAksi(p(), "setujui", orang("u1", ...semua), "")), 409, "pengaju");
    const a = p({ status: "menunggu_accounting", smId: "u2" });
    assert.equal(kode(periksaAksi(a, "setujui", orang("u2", ...semua), "")), 409, "SM yang sama");
    assert.equal(kode(periksaAksi(a, "setujui", orang("u3", SM), "")), 403);
    assert.equal(kode(periksaAksi(a, "setujui", orang("u3", ACC), "")), "disetujui");
    for (const status of ["disetujui", "dikembalikan", "dihentikan", "diganti"] as const) assert.equal(kode(periksaAksi(p({ status }), "setujui", orang("u3", ...semua), "")), 409, status);
});
test("persetujuan: mengembalikan, menghentikan, dan menyetujui yang bertabrakan wajib beralasan; hanya Accounting yang melanjutkan", () => {
    assert.equal(kode(periksaAksi(p(), "kembalikan", orang("u2", SM), "salah")), 422);
    assert.equal(kode(periksaAksi(p(), "kembalikan", orang("u2", SM), "persen tidak sesuai surat")), "dikembalikan");
    assert.equal(kode(periksaAksi(p({ konflik: 2 }), "setujui", orang("u2", SM), " ")), 422);
    assert.equal(kode(periksaAksi(p({ konflik: 2 }), "setujui", orang("u2", SM), "surat lama tidak dipakai")), "menunggu_accounting");
    assert.equal(kode(periksaAksi(p({ status: "disetujui" }), "hentikan", orang("u1", IZIN_PROMO.ajukan), "potongan di luar periode")), "dihentikan");
    assert.equal(kode(periksaAksi(p({ status: "dihentikan" }), "lanjutkan", orang("u2", SM), "sudah diperiksa ulang")), 403);
    assert.deepEqual(aksiBoleh(p({ status: "dihentikan" }), orang("u3", ACC)), ["lanjutkan"]);
    assert.deepEqual(aksiBoleh(p(), orang("u1", ...semua)), ["kembalikan"]);
});
test("persetujuan: koreksi tanpa perubahan materi sesudah dikembalikan Accounting tidak mengulang SM; perubahan materi mengulang", () => {
    const x = materiAturan(r()), balik = { status: "dikembalikan" as const, smId: "u2", sidik: x };
    assert.equal(tahapAwal(balik, materiAturan(r({ promoLabel: "Nama baru", note: "x", itemName: "Ejaan baru" })), "u1"), "menunggu_accounting");
    for (const y of [{ benefitValue: "5" }, { periodEnd: "2026-12-16" }, { benefitBeban: "DISTRIBUTOR" }, { outletList: "L" }, { firstPo: true }]) assert.equal(tahapAwal(balik, materiAturan(r(y)), "u1"), "menunggu_sm", JSON.stringify(y));
    assert.equal(tahapAwal({ ...balik, smId: null }, x, "u1"), "menunggu_sm", "dikembalikan SM");
    assert.equal(tahapAwal(balik, x, "u2"), "menunggu_sm", "SM lama kini menjadi pengaju");
    assert.equal(tahapAwal({ ...balik, status: "disetujui" }, x, "u1"), "menunggu_sm");
    assert.equal(tahapAwal(undefined, x, "u1"), "menunggu_sm");
});
test("uji periode: batas awal dan akhir, tahun salah, tanggal kosong, periode terbalik, akhir tahun", () => {
    const [u] = ujiPeriode([r(), r({ itemCode: "B" })]);
    assert.equal(u.galat, null);
    assert.deepEqual(u.kasus.map((k) => [k.tanggal, k.jadi]), [["2026-11-30", false], ["2026-12-01", true], ["2026-12-15", true], ["2026-12-16", false], ["2025-12-01", false], ["", false]]);
    assert.equal(ujiPeriode([r({ periodStart: "2027-01-01", periodEnd: "2027-01-15" })])[0].kasus[0].tanggal, "2026-12-31");
    assert.match(ujiPeriode([r({ periodStart: "2026-12-16" })])[0].galat ?? "", /lebih akhir/);
    for (const y of [{ periodEnd: "" }, { periodStart: "2026-02-30" }, { periodEnd: "31/12/2026" }]) assert.match(ujiPeriode([r(y)])[0].galat ?? "", /tidak lengkap/, JSON.stringify(y));
});
test("uji ambang: pas di ambang berhak, kurang satu belum; ambang karton ditolak karena tidak bisa ditegakkan", () => {
    assert.deepEqual(ujiAmbang([r(), r({ triggerQty: "0" })]), [], "tanpa ambang tidak diuji");
    assert.deepEqual(ujiAmbang([r({ triggerQty: "30" }), r({ itemCode: "B", triggerQty: "30" })]).map((x) => [x.ambang, x.galat]), [["30 PCS", null]]);
    assert.equal(ujiAmbang([r({ triggerQty: "500000", triggerUnit: "RP" })])[0].galat, null);
    assert.match(ujiAmbang([r({ triggerQty: "5", triggerUnit: "KRT" })])[0].galat ?? "", /karton/);
});
test("konflik: hanya bila barang, masa, channel, penanggung, dan pesertanya sama-sama kena dan manfaatnya berbeda", () => {
    const anggota = new Map([["L1", new Set(["C-1", "C-2"])], ["L2", new Set(["C-2"])], ["L3", new Set(["C-9"])]]), k = (a: Partial<BridgeRow>, b: Partial<BridgeRow>) => konflikPromo([r(a)], [r({ suratProgram: "S-2", benefitValue: "5", ...b })], anggota);
    assert.deepEqual(k({}, { periodStart: "2026-12-10", periodEnd: "2026-12-31" }), [{ suratLain: "S-2", dari: "2026-12-10", sampai: "2026-12-15", baru: "DISC_PCT:3", lain: "DISC_PCT:5", barang: ["A"] }]);
    for (const [a, b] of [[{}, { benefitValue: "3" }], [{}, { itemCode: "B" }], [{}, { periodStart: "2026-12-16", periodEnd: "2026-12-31" }], [{}, { benefitBeban: "DISTRIBUTOR" }], [{ channel: "GT" }, { channel: "MT" }], [{}, { suratProgram: "S-1" }],
        [{ outletList: "L1", outletListMode: "INCLUDE" }, { outletList: "L3", outletListMode: "INCLUDE" }], [{ outletList: "L2", outletListMode: "INCLUDE" }, { outletList: "L1", outletListMode: "EXCLUDE" }],
        [{ outletList: "TIDAK ADA", outletListMode: "INCLUDE" }, {}], [{ outletList: "TIDAK ADA", outletListMode: "EXCLUDE" }, {}]] as [Partial<BridgeRow>, Partial<BridgeRow>][]) assert.deepEqual(k(a, b), [], JSON.stringify([a, b]));
    assert.equal(k({ outletList: "L1", outletListMode: "INCLUDE" }, { outletList: "L2", outletListMode: "INCLUDE" }).length, 1, "C-2 ada di keduanya");
    assert.equal(k({ outletList: "L1", outletListMode: "INCLUDE" }, { outletList: "L2", outletListMode: "EXCLUDE" }).length, 1, "C-1 kena keduanya");
    assert.equal(k({ outletList: "L1,L3", outletListMode: "EXCLUDE" }, { outletList: "L2,L3", outletListMode: "EXCLUDE" }).length, 1, "toko di luar daftar kena keduanya");
    assert.equal(k({ channel: "GT" }, { channel: "ALL", benefitType: "BONUS_QTY", benefitValue: "1" }).length, 1, "diskon bersama bonus surat lain");
});
test("beda versi: tambah, hilang, dan kolom yang berubah disebut dari dan jadinya", () => {
    const h = bandingkanAturan([r(), r({ itemCode: "B" }), r({ itemCode: "C" })], [r({ benefitValue: "5", periodEnd: "2026-12-31" }), r({ itemCode: "B", note: "beda catatan" }), r({ itemCode: "D" })]);
    assert.deepEqual([h.baru, h.hilang, h.sama], [1, 1, 1]);
    assert.deepEqual(h.berubah.map((x) => [x.kode, x.apa, x.dari, x.jadi]), [["A", "manfaat", "DISC_PCT:3", "DISC_PCT:5"], ["A", "periode", "2026-12-01 s/d 2026-12-15", "2026-12-01 s/d 2026-12-31"]]);
});
