// Kerja harian Sales di SuPer AI: hari yang ditanya, pokoknya, angka jawabannya, hari libur, jadwal yang diganti, dan fakta yang boleh ke AI. Data contoh generik.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fokusTanya, rentangTanya, susunKegiatan, type BahanKegiatan, type HariJadwal, type Kelompok } from "./kegiatan";
import { kataToko, tampakNamaToko } from "./aturan";
import { periksaKeluar } from "./samar";

const HARI_INI = "2026-12-31", KEMARIN = "2026-12-30";
test("hari yang ditanya", () => {
    const h = (s: string, t = HARI_INI) => rentangTanya(s, t).hari;
    assert.deepEqual(h("hasil kerja sales"), [HARI_INI]); assert.deepEqual(h("kunjungan kemarin"), [KEMARIN]);
    for (const s of ["hasil kerja sales selama 2 hari ini", "dua hari terakhir", "hari ini dan kemarin"]) assert.deepEqual(h(s), [KEMARIN, HARI_INI], s);
    assert.deepEqual(h("tanggal 30"), [KEMARIN]); assert.deepEqual(h("tanggal 31", "2027-01-02"), [HARI_INI], "lewat pergantian tahun"); assert.deepEqual(h("minggu ini"), ["2026-12-28", "2026-12-29", KEMARIN, HARI_INI]);
    assert.deepEqual([rentangTanya("bulan ini", HARI_INI).hari.length, rentangTanya("bulan ini", HARI_INI).terpotong, rentangTanya("7 hari", HARI_INI).terpotong, h("0 hari").length], [7, true, false, 1]);
});
test("pokok yang ditanya", () => {
    for (const [s, f] of [["siapa yang belum check-in", "belum"], ["sales yang belum cek in", "belum"], ["berapa toko yang order", "order"], ["berapa yang tertagih", "tagihan"], ["analisa order dan tagihan", "umum"], ["kunjungan sales", "umum"]]) assert.equal(fokusTanya(s), f, s);
});

const K = (x: Partial<Kelompok>): Kelompok => ({ tanggal: HARI_INI, kode: "S-A", alasan: null, tagih: null, n: 0, luar: 0, pesan: 0, tidak: 0, selesai: 0, singkat: 0, singkatPesan: 0, tertagih: 0, nominal: 0, ...x });
const J = (x: Partial<HariJadwal> = {}): HariJadwal => ({ tanggal: HARI_INI, sah: true, terjadwal: new Map([["S-A", 10], ["S-B", 20], ["S-C", 0]]), ...x });
const bahan = (x: Partial<BahanKegiatan> = {}): BahanKegiatan => ({ hari: [J()], hariIni: HARI_INI, jam: "14.00", tim: true, sebut: "", fokus: "umum", terpotong: false,
    orang: [{ kode: "S-A", nama: "SALES A", spv: "SPV A" }, { kode: "S-B", nama: "SALES B", spv: "SPV B" }, { kode: "S-C", nama: "SALES C", spv: "SPV B" }],
    kelompok: [K({ n: 4, luar: 1, pesan: 4, selesai: 4, singkat: 1, singkatPesan: 1, tertagih: 1, nominal: 1_500_000 }), K({ alasan: "R01", tagih: "JANJI_BAYAR", n: 3, tidak: 3, selesai: 3, singkat: 2 }), K({ alasan: "R15", n: 1, tidak: 1 })], ...x });
test("ringkasan tim: angka, yang belum check-in, dan tabel per tanggal", () => {
    const r = susunKegiatan(bahan());
    assert.deepEqual(r.kalimat, ["Hari ini sampai pukul 14.00: 1 dari 2 Sales check-in, 8 kunjungan, dan 4 di antaranya order (50%).", "1 Sales belum check-in hari ini.", "Paling sering tidak order karena stok masih cukup: 3 dari 4 kunjungan.", "Tertagih Rp 1.500.000 dari 1 kunjungan, dan 3 kunjungan lain belum tertagih.", "3 dari 7 kunjungan yang selesai berlangsung di bawah 5 menit."]);
    assert.deepEqual(r.tabel!.baris, [["31 Des 2026", "1 dari 2", "8", "7 dari 30 (23%)", "4 (50%)", "Rp 1.500.000"]]); assert.deepEqual(r.peringatan, []);
    const dua = susunKegiatan(bahan({ kelompok: [K({ kode: "S-Z", n: 1 })], hari: [J({ terjadwal: new Map([["S-B", 1], ["S-C", 1]]) })] })); assert.match(dua.kalimat[1], /^2 Sales belum check-in hari ini, terbanyak di tim SPV B \(2\)\.$/);
    const kirim = JSON.stringify({ t: r.fakta!.tugas, f: r.fakta!.fakta }); assert.equal(periksaKeluar(kirim, ["SALES A", "SALES B", "SPV A", "SPV B"]), null); assert.doesNotMatch(kirim, /1500000|S-A/);
});
test("jadwal yang diganti atau tidak tercatat tidak dijadikan persentase; hari libur tidak menagih siapa pun", () => {
    const ganti = susunKegiatan(bahan({ hari: [J({ tanggal: KEMARIN, sah: false }), J()] })); assert.equal(ganti.tabel!.baris[0][3], "Tidak dihitung"); assert.match(ganti.peringatan[0], /^Jadwal 30 Des 2026 diganti/); assert.match(ganti.kalimat[0], /^30 Des 2026 sampai 31 Des 2026: 1 Sales check-in, 8 kunjungan/);
    const libur = J({ terjadwal: new Map() }); assert.match(susunKegiatan(bahan({ hari: [libur], kelompok: [], fokus: "belum" })).kalimat[0], /tidak ada jadwal kunjungan/);
    assert.deepEqual(susunKegiatan(bahan({ hari: [libur], kelompok: [] })).kalimat, ["Belum ada kunjungan yang tercatat hari ini sampai pukul 14.00.", "Tidak ada jadwal kunjungan pada hari itu."]);
});
test("pokok khusus: belum check-in, order, tagihan, dan Sales yang menanyakan dirinya", () => {
    const b = susunKegiatan(bahan({ fokus: "belum" })); assert.match(b.kalimat[0], /^Hari ini sampai pukul 14\.00, 1 dari 2 Sales belum check-in, dengan 20 toko/); assert.deepEqual(b.tabel!.baris, [["SALES B (S-B)", "SPV B", "20"]]);
    const lalu = susunKegiatan(bahan({ fokus: "belum", hari: [J({ tanggal: KEMARIN })], kelompok: [] })); assert.match(lalu.kalimat[0], /^Pada 30 Des 2026, 2 dari 2 Sales tidak check-in/);
    const o = susunKegiatan(bahan({ fokus: "order" })); assert.match(o.kalimat[0], /4 dari 8 kunjungan berakhir order \(50%\), 4 tidak order\.$/); assert.deepEqual(o.tabel!.baris, [["Stok masih cukup", "3 (75%)"], ["Toko tutup", "1 (25%)"]]); assert.match(o.peringatan[0], /Nilai rupiah order tidak tersimpan/);
    const g = susunKegiatan(bahan({ fokus: "tagihan" })); assert.match(g.kalimat[0], /tertagih Rp 1\.500\.000 dari 1 kunjungan/); assert.deepEqual(g.tabel!.baris, [["Janji bayar di kunjungan berikut", "3 (100%)"]]);
    const diri = { tim: false, orang: [{ kode: "S-A", nama: "SALES A", spv: "SPV A" }] }; assert.match(susunKegiatan(bahan(diri)).kalimat[0], /^Hari ini sampai pukul 14\.00 \(Anda\): 8 kunjungan/);
    assert.equal(susunKegiatan(bahan({ ...diri, kelompok: [], fokus: "belum" })).kalimat[0], "Hari ini sampai pukul 14.00 Anda belum check-in. Ada 10 toko di jadwal Anda.");
});
test("nama toko dikenali dari ketikan pendek tanpa kata tanya", () => {
    for (const s of ["sinar jaya", "UD Sinar Jaya", "c mart", "sinar"]) assert.equal(tampakNamaToko(s), true, s);
    for (const s of ["ud", "toko mana", "berapa toko sinar jaya", "kenapa sinar jaya", "cara buat order", "toko sinar jaya di jalan merdeka raya blok a"]) assert.equal(tampakNamaToko(s), false, s);
    assert.deepEqual([kataToko("cari toko UD Sinar Jaya"), kataToko("Cari toko di jadwal saya"), kataToko("toko C 1")], [["sinar", "jaya"], [], ["c", "1"]]);
});
