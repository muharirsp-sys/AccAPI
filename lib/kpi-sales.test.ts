/* KPI, kalender kerja, pola beli, usulan frekuensi (owner 22 Des 2026). Murni; tanggal contoh. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { diagnosis, laju, periksaBukti, rasioKunjungan, statusLaju, type Bukti } from "./kpi-sales.ts";
import { hariKerja, hariKerjaBerikutnya, progresBulan } from "./kalender-kerja.ts";
import { polaBeli, usulanFrekuensi } from "./form-kontrol/pola-beli.ts";

test("kalender: Sabtu kerja, Minggu dan Natal libur, ubahan tim mengalahkan semua tim, yang terbaru berlaku", () => {
    assert.deepEqual(["2026-12-26", "2026-12-27", "2026-12-25"].map((t) => hariKerja(t)), [true, false, false]);
    const u = [{ tanggal: "2026-12-26", principle: "", kerja: false, keterangan: "cuti" }, { tanggal: "2026-12-26", principle: "Kino", kerja: true, keterangan: "masuk" }, { tanggal: "2026-12-27", principle: "", kerja: true, keterangan: "ganti" },
        { tanggal: "2026-12-27", principle: "", kerja: false, keterangan: "batal" }];
    assert.deepEqual([hariKerja("2026-12-26", u), hariKerja("2026-12-26", u, "KINO"), hariKerja("2026-12-27", u)], [false, true, false]);
    assert.deepEqual(progresBulan("2026-12-22"), { lewat: 19, total: 26 });
    assert.deepEqual([hariKerjaBerikutnya("2026-12-24"), hariKerjaBerikutnya("2026-12-26")], ["2026-12-26", "2026-12-28"]);
});
test("laju: dibanding hari kerja yang lewat; target kosong = belum dinilai; ambang 80 dan 100", () => {
    assert.equal(laju(50, 100, 13, 26), 100);
    assert.deepEqual([laju(50, null, 13, 26), laju(50, 0, 13, 26), laju(5, 100, 0, 26)], [null, null, null]);
    assert.deepEqual([100, 99.9, 80, 79.9, null].map(statusLaju), ["sesuai", "perhatian", "perhatian", "tertinggal", "belum"]);
});
test("matriks dan bukti: data kurang tidak didiagnosis; rasio tanpa penyebut = null", () => {
    assert.equal(diagnosis({ value: 120, ao: null, ec: 90 }), null);
    assert.equal(diagnosis({ value: 120, ao: 60, ec: 90 })?.pola, "TRR");
    assert.deepEqual(rasioKunjungan({ terjadwal: 32, terlaksana: 30, menghasilkanOrder: 6, difakturkan: 4 }), { cakupan: 93.8, konversi: 20, orderKeFaktur: 66.7 });
    assert.equal(rasioKunjungan({ terjadwal: 0, terlaksana: 0, menghasilkanOrder: 0, difakturkan: 0 }).cakupan, null);
    const kosong: Bukti = { konsentrasi: null, tokoRepeat: 0, tokoAktif: 0, tokoTurun: 0, tokoLewatTempo: 0, tokoJks: 0, tokoJksBelumBeli: 0, kunjungan: { terjadwal: 0, terlaksana: 0, menghasilkanOrder: 0, difakturkan: 0 },
        alasanTeratas: null, retur: null, value: 0, rataTim: null, fakturTanpaRincian: 0 };
    assert.deepEqual(periksaBukti(kosong), []);
    assert.deepEqual(periksaBukti({ ...kosong, konsentrasi: 0.6, tokoAktif: 5, tokoLewatTempo: 2, value: 100, retur: 6 }).map((t) => t.kode), ["konsentrasi", "kredit", "retur"]);
});
test("pola beli: interval perlu tiga jarak, repeat, turun; usulan frekuensi", () => {
    const h = (...t: [string, number][]) => t.map(([tanggal, dpp]) => ({ tanggal, dpp }));
    const rutin = polaBeli(h(["2026-11-03", 100], ["2026-11-17", 100], ["2026-12-01", 100], ["2026-12-08", 100]), "2026-12-22");
    assert.deepEqual([rutin.interval, rutin.repeat, rutin.hariSejak, rutin.rata], [14, true, 14, 100]);
    assert.equal(polaBeli(h(["2026-12-01", 1], ["2026-12-08", 1]), "2026-12-22").interval, null);
    assert.equal(polaBeli(h(["2026-09-10", 300], ["2026-10-10", 300], ["2026-12-10", 50]), "2026-12-22").turun, 75);
    assert.deepEqual([polaBeli([], "2026-12-22").terakhir, polaBeli([], "2026-12-22").repeat], [null, false]);
    const pola = (interval: number | null) => ({ ...rutin, interval });
    assert.deepEqual([usulanFrekuensi(2, pola(7), false)?.usulan, usulanFrekuensi(4, pola(14), false)?.usulan, usulanFrekuensi(2, pola(14), false), usulanFrekuensi(4, pola(14), true)?.jenis, usulanFrekuensi(4, pola(null), false)],
        [4, 2, null, "evaluasi", null]);
});
