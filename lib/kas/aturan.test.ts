import assert from "node:assert/strict";
import { test } from "node:test";
import { NORMAL, SKENARIO, hariRencana, jadwalBayar, jenisAkun, langkah, penyebab, proyeksi, simulasi, umurModal, uraiKeadaan, urutBayar, type Bahan, type Utang } from "./aturan.ts";

const hari = (n: number) => new Date(Date.UTC(2026, 11, 26 + n)).toISOString().slice(0, 10);
const bahan = (x: Partial<Bahan> = {}): Bahan => ({
    mulai: hari(0), saldo: 100, minimum: 0, masuk: [{ hari: hari(0), lama: 10, tepat: 30, baru: 0 }, { hari: hari(2), lama: 50, tepat: 0, baru: 20 }],
    besar: [{ kode: "A", nama: "Toko A", perHari: { [hari(2)]: 40 } }], pasti: [{ hari: hari(1), nilai: 5 }],
    keluar: [{ id: "1", siapa: "PT Satu", hari: hari(1), nilai: 90, jenis: "utang" }, { id: "2", siapa: "Gaji", hari: hari(1), nilai: 40, jenis: "rencana" }], beli: [0, 0, 0, 10], ...x,
});

test("perkiraan harian: saldo berjalan, titik terendah, dan hari pertama di bawah minimum", () => {
    const p = proyeksi(bahan(), 4);
    assert.deepEqual(p.hari.map((h) => h.saldo), [110, -15, 55, 45]);
    assert.deepEqual(p.kurang, { mulai: hari(1), nilai: 15, pada: hari(1) });
    assert.deepEqual([p.masuk, p.keluar], [85, 140]);
    assert.equal(proyeksi(bahan({ minimum: 60 }), 4).kurang?.nilai, 75);
    // Yang jatuh sebelum hari pertama dihitung di hari pertama, yang di luar jangka tidak ikut.
    assert.equal(proyeksi(bahan({ keluar: [{ id: "x", siapa: "x", hari: hari(-9), nilai: 7, jenis: "utang" }, { id: "y", siapa: "y", hari: hari(9), nilai: 7, jenis: "utang" }], beli: [] }), 4).hari[0].saldo, 103);
});
test("saldo yang belum dikonfirmasi tidak dianggap nol: kekurangan tidak dinyatakan", () => {
    const p = proyeksi(bahan({ saldo: null }), 4);
    assert.equal(p.kurang, null); assert.equal(p.hari[1].saldo, -115);
});
test("tujuh keadaan buruk menambah kebutuhan kas, tidak pernah menguranginya", () => {
    const b = bahan(), tambah = (k: object) => simulasi(b, 40, { ...NORMAL, ...k }).tambahan;
    assert.equal(proyeksi(b, 4, { ...NORMAL, mundur: 1 }).hari[0].masuk, 0);
    assert.equal(tambah({ mundur: 7 }), 20, "100 + 5 - 130 - 10 = -35, sebelumnya -15");
    assert.equal(proyeksi(b, 4, { ...NORMAL, jualTurun: 50 }).masuk, 75);
    assert.equal(tambah({ termin: 30 }), 10, "pembelian hari ke-3 ikut maju ke depan");
    assert.equal(proyeksi(b, 4, { ...NORMAL, termin: 30 }).hari[0].keluar, 100);
    assert.equal(proyeksi(b, 4, { ...NORMAL, stokNaik: 50 }).hari[3].keluar, 15);
    assert.equal(tambah({ biayaNaik: 50 }), 20);
    assert.equal(proyeksi(b, 4, { ...NORMAL, gagal: 1 }).hari[2].masuk, 30);
    assert.equal(Math.round(proyeksi(b, 40, { ...NORMAL, klaim: 30 }).keluar), 170);
    for (const k of [{ mundur: 30 }, { jualTurun: 30 }, { termin: 60 }, { stokNaik: 100 }, { klaim: 1e6 }, { biayaNaik: 100 }, { gagal: 10 }]) assert.ok(tambah(k) >= 0);
    assert.ok(proyeksi(b, 4, SKENARIO.hati.keadaan).masuk <= proyeksi(b, 4).masuk);
    assert.equal(proyeksi(b, 4, SKENARIO.baik.keadaan).hari[0].masuk, 30);
});
test("isian keadaan dibatasi dan dibulatkan", () => {
    assert.deepEqual(uraiKeadaan({ mundur: 99, jualTurun: -5, gagal: "3", klaim: "x", tepat: true }), { ...NORMAL, mundur: 30, gagal: 3 });
    assert.deepEqual(uraiKeadaan(null), NORMAL);
});
test("penyebab dan langkah: tiga pembayaran terbesar, dua toko terlambat, tidak ada langkah bila kas cukup", () => {
    const telat = [{ nama: "Toko A", nilai: 40, hari: 40 }, { nama: "Toko B", nilai: 30, hari: 0 }];
    assert.deepEqual(penyebab(bahan(), hari(1), telat).map((s) => [s.jenis, s.nilai]), [["bayar", 90], ["bayar", 40], ["telat", 40]]);
    assert.deepEqual(langkah(0, bahan(), telat, 5), []);
    assert.equal(langkah(10, bahan(), telat, 5).length, 3);
});
const u = (id: string, jt: number, x: Partial<Utang> = {}): Utang => ({ id, nomor: id, pemasok: "PT", divisi: "HEINZ", jatuhTempo: hari(jt), nilai: 50, diajukan: null, kosong: 0, ...x });
test("urutan bayar: yang sudah diajukan, lewat dan barangnya kosong, lewat, lalu yang belum", () => {
    const h = urutBayar([u("belum", 5), u("lewat", -2), u("kosong", -1, { kosong: 3 }), u("ajuan", 9, { diajukan: hari(1) })], hari(0));
    assert.deepEqual(h.map((x) => x.id), ["ajuan", "kosong", "lewat", "belum"]);
    assert.deepEqual(h[1].alasan, ["Lewat jatuh tempo 1 hari", "3 barang HEINZ sedang kosong, kiriman berikutnya bisa tertahan"]);
    assert.match(h[0].alasan[0], /dalam 1 hari/); assert.deepEqual(h[3].alasan, ["Jatuh tempo 5 hari lagi"]);
});
test("usulan jadwal menjaga saldo minimum dan tidak menggeser yang sudah diajukan", () => {
    const urut = urutBayar([u("a", 0), u("b", 0, { nilai: 60 }), u("c", 1, { diajukan: hari(1), nilai: 20 })], hari(0));
    const h = jadwalBayar(urut, [80, 80, 80, 140, 140], hari(0), 10);
    assert.deepEqual(h.map((x) => [x.id, x.usul, x.takCukup]), [["c", hari(1), false], ["b", hari(3), false], ["a", hari(0), false]], "b menunggu uang masuk; a tetap muat pada tanggalnya");
    assert.deepEqual(jadwalBayar(urutBayar([u("z", 0, { nilai: 500 })], hari(0)), [80, 80], hari(0), 10).map((x) => [x.usul, x.takCukup]), [[hari(0), true]]);
});
test("pengeluaran rutin: tanggal 31 jatuh di akhir bulan, mingguan mengikuti hari pertamanya, berhenti di batasnya", () => {
    assert.deepEqual(hariRencana({ mulai: "2026-01-31", ulang: "bulanan", sampai: null }, "2027-02-01", "2027-04-30"), ["2027-02-28", "2027-03-31", "2027-04-30"]);
    assert.deepEqual(hariRencana({ mulai: "2026-12-01", ulang: "mingguan", sampai: "2027-01-05" }, "2026-12-26", "2027-02-01"), ["2026-12-29", "2027-01-05"]);
    assert.deepEqual(hariRencana({ mulai: "2026-12-20", ulang: "sekali", sampai: null }, "2026-12-26", "2027-02-01"), []);
    assert.deepEqual(hariRencana({ mulai: "2027-01-10", ulang: "mingguan", sampai: null }, "2026-12-26", "2027-01-20"), ["2027-01-10", "2027-01-17"]);
});
test("modal kerja: hari persediaan + penagihan - pemasok; yang tidak bisa dihitung tetap kosong", () => {
    assert.deepEqual(umurModal({ piutang: 90, penjualan: 180, persediaan: 60, pokok: 180, utang: 45, pembelian: 90 }), { stok: 30, tagih: 45, bayar: 45, siklus: 30 });
    assert.equal(umurModal({ piutang: 90, penjualan: 0, persediaan: 60, pokok: 180, utang: 45, pembelian: 90 }).siklus, null);
});
test("jenis akun dari namanya: penampungan, bon, cek dan BG tidak dihitung", () => {
    assert.deepEqual(["Bank Maybank No.Acc 2115001", "Kas Besar", "Kas Kecil", "Kas Koin", "Kas Penampungan PPN Retur", "Cek & BG", "Bank", "Bon Sementara", "Deposito Bank"].map(jenisAkun),
        ["bank", "tunai", "tunai", "tunai", "tidak", "tidak", "tidak", "tidak", "tidak"]);
});
