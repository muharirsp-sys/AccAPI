/* KPI, kalender kerja, pola beli, usulan frekuensi (owner 22 Des 2026). Murni; tanggal contoh. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { diagnosis, jumlahKunjungan, laju, periksaBukti, perubahanPenugasan, rasioKunjungan, statusLaju, teksSampai, type Bukti, type HariKunjungan } from "./kpi-sales.ts";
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
    const nol = jumlahKunjungan([]);
    assert.deepEqual(rasioKunjungan({ ...nol, terjadwal: 32, terlaksana: 30, menghasilkanOrder: 6, ditemukan: 5, difakturkan: 4 }), { cakupan: 93.8, konversi: 20, orderKeFaktur: 66.7 });
    assert.deepEqual(rasioKunjungan(nol), { cakupan: null, konversi: null, orderKeFaktur: null });
    const kosong: Bukti = { konsentrasi: null, tokoRepeat: 0, tokoAktif: 0, tokoTurun: 0, tokoLewatTempo: 0, tokoJks: 0, tokoJksBelumBeli: 0, kunjungan: nol,
        alasanTeratas: null, retur: null, nilaiFaktur: null, value: 0, rataTim: null, fakturTanpaRincian: 0 };
    assert.deepEqual(periksaBukti(kosong), []);
    assert.deepEqual(periksaBukti({ ...kosong, konsentrasi: 0.6, tokoAktif: 5, tokoLewatTempo: 2, value: 100, nilaiFaktur: 111, retur: 6 }).map((t) => t.kode), ["konsentrasi", "kredit", "retur"]);
    // Retur termasuk PPN dibanding nilai faktur termasuk PPN, bukan DPP: 5,4 dari 111 belum 5%.
    assert.deepEqual(periksaBukti({ ...kosong, value: 100, nilaiFaktur: 111, retur: 5.4 }), []);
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
test("corong kunjungan: hari libur tidak dijadwalkan, luar jadwal tidak menaikkan cakupan, cek outlet bukan pembagi, hari pengganti dipisah (Q398, Q1165)", () => {
    const h = (x: Partial<HariKunjungan>): HariKunjungan => ({ kerja: true, ganti: false, terjadwal: 0, perkiraan: false, datang: 0, luar: 0, cek: 0, pesan: 0, ditemukan: 0, difakturkan: 0, ...x });
    const k = jumlahKunjungan([h({ terjadwal: 10, datang: 9, luar: 1, cek: 2, pesan: 3, ditemukan: 2, difakturkan: 1 }), h({ kerja: false, terjadwal: 10, datang: 2, perkiraan: true }), h({ ganti: true, terjadwal: 10, datang: 7, pesan: 4 })], 5);
    assert.deepEqual(k, { terjadwal: 10, terlaksana: 8, luarJadwal: 3, cekOutlet: 2, menghasilkanOrder: 3, ditemukan: 2, difakturkan: 1, tanpaKunjungan: 5, digantikan: { terjadwal: 10, terlaksana: 7 }, perkiraan: false });
    assert.deepEqual(rasioKunjungan(k), { cakupan: 80, konversi: 33.3, orderKeFaktur: 33.3 });
    assert.equal(jumlahKunjungan([h({ perkiraan: true })]).perkiraan, true);
});
test("mutasi tengah bulan: awal, sekarang, dan tanggal perubahan terakhir; tetap atau belum tercatat = tidak ada (Q390)", () => {
    const h = (tanggal: string, toko: number, target: number) => ({ tanggal, toko, target });
    assert.deepEqual(perubahanPenugasan([h("2026-12-01", 10, 500), h("2026-12-08", 10, 500), h("2026-12-15", 12, 700), h("2026-12-16", 12, 700)]), { sejak: "2026-12-15", toko: [10, 12], target: [500, 700] });
    assert.deepEqual([perubahanPenugasan([]), perubahanPenugasan([h("2026-12-01", 10, 500)]), perubahanPenugasan([h("2026-12-01", 10, 500), h("2026-12-02", 11, 500), h("2026-12-03", 10, 500)])], [null, null, null]);
});
test("umur angka: penjualan termasuk hari ini, laju berhenti kemarin, dan tanggal 1 belum punya laju", () => {
    const k = { sampai: "2026-12-24", jam: "14.10", tuntas: "2026-12-23", hari: { lewat: 19, total: 25 } }, t = (x: string) => x.slice(8);
    assert.equal(teksSampai(k, t), "Faktur sampai 24 pukul 14.10. Pencapaian dibanding target sampai 23, hari kerja 19 dari 25");
    assert.equal(teksSampai({ ...k, sampai: "2026-12-23", jam: null }, t), "Faktur sampai 23, hari kerja 19 dari 25");
    assert.equal(teksSampai({ ...k, tuntas: null }, t), "Faktur sampai 24 pukul 14.10. Pencapaian mulai dinilai besok");
});
