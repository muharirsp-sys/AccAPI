/* Aturan Pusat Barang (P1.2): nama, pembanding barang baru, syarat ganti nama, dan pembanding rincian. Nama barang di sini rekaan. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { bandingkan, bedaRincian, bolehPindahGanti, cariMirip, kemiripan, periksaNamaBaru, rapiBarcode, syaratGanti, uraiNama, type BarangAda } from "./aturan.ts";

const ada = (x: Partial<BarangAda>): BarangAda => ({ no: "A1", nama: "SEGAR SAMPO ALOE 250ML X 24 BTL", nonaktif: false, barcode: [], kodeResmi: [], isi: null, harga: null, stok: 10, ...x });
const baru = (nama: string, x: object = {}) => ({ nama, barcode: "", kodePrincipal: "", isi: null, harga: null, ...x });

test("uraiNama: kode sesudah kutip, ukuran disamakan, isi karton, bonus, dan kata tanpa satuan", () => {
    assert.deepEqual(uraiNama('SEGAR SAMPO BAYAM 32 BTL X 75ML "100726'), { kode: ["100726"], ukuran: ["75 ML"], isi: 32, kata: ["SEGAR", "SAMPO", "BAYAM"], bonus: false });
    assert.deepEqual(uraiNama('TEH HIJAU 75 PCSX15\'S"1006061"TH04 ').kode, ["1006061", "TH04"]);
    assert.deepEqual(uraiNama("GULA CAIR 1KG X 12 PCS").ukuran, ["1000 GR"]);
    assert.deepEqual(uraiNama('KACANG 48 PCS X 60GR/70GR"KC18').ukuran, ["60 GR", "70 GR"]);
    assert.equal(uraiNama('B> BOLA NET 60PCSX15GR"BN01').bonus, true);
    assert.equal(uraiNama("TISU BAYI 50S X 24 PCS BOGOF").bonus, true);
    assert.deepEqual(uraiNama("SABUN SEGAR NEW 80G X 144 PCS").kata, ["SABUN", "SEGAR"]);
});

test("kemiripan: singkatan dihitung sama, kata lain tidak", () => {
    assert.equal(kemiripan(["SHMP", "ALOE"], ["SHAMPOO", "ALOE"]), 1);
    assert.equal(kemiripan(["SABUN"], ["SAMPO"]), 0);
    assert.equal(kemiripan([], ["A"]), 0);
});

test("bandingkan: barcode sama dengan nama baru = mungkin ganti nama, tidak pernah digabung sendiri", () => {
    const h = bandingkan(baru("SEGAR SAMPO ALOE VERA FRESH NEW 250ML X 24 BTL", { barcode: "899 1234 567 890" }), ada({ barcode: ["8991234567890"] }));
    assert.equal(h?.tingkat, "ganti_nama");
    assert.deepEqual(h?.sama.slice(0, 1), ["Barcode sama"]);
    assert.equal(bandingkan(baru("SEGAR SAMPO ALOE NEW 250ML X 24 BTL", { barcode: "8991234567890" }), ada({ barcode: ["8991234567890"] }))?.tingkat, "sama");
});

test("bandingkan: bukti kuat tetapi ukuran, isi, atau status bonus beda = bertentangan", () => {
    const b = { barcode: "8991234567890" }, a = ada({ barcode: ["8991234567890"] });
    assert.equal(bandingkan(baru("SEGAR SAMPO ALOE 500ML X 24 BTL", b), a)?.tingkat, "bertentangan");
    assert.equal(bandingkan(baru("SEGAR SAMPO ALOE 250ML X 12 BTL", b), a)?.tingkat, "bertentangan");
    assert.equal(bandingkan(baru("B> SEGAR SAMPO ALOE 250ML X 24 BTL", b), a)?.tingkat, "bertentangan");
});

test("bandingkan: ukuran lain bukan barang yang sama; nama lain tidak muncul; kode pendek butuh kesamaan nama", () => {
    assert.equal(bandingkan(baru("SEGAR SAMPO ALOE 500ML X 24 BTL"), ada({}))?.tingkat, "ukuran_lain");
    assert.equal(bandingkan(baru("SEGAR SAMPO ALOE 250ML X 24 BTL"), ada({}))?.tingkat, "mirip");
    assert.equal(bandingkan(baru("BISKUIT KELAPA 100G X 24 PCS"), ada({})), null);
    const kacang = ada({ no: "K1", nama: 'KACANG REBUS 48 PCS X 60GR"KR02' });
    assert.equal(bandingkan(baru("BISKUIT KELAPA", { kodePrincipal: "KR02" }), kacang), null);
    assert.equal(bandingkan(baru("BISKUIT KELAPA", { kodePrincipal: "kr 02" }), { ...kacang, kodeResmi: ["KR02"] })?.tingkat, "ganti_nama");
    assert.equal(bandingkan(baru("KACANG REBUS PEDAS 48 PCS X 60GR", { kodePrincipal: "KR02" }), kacang)?.tingkat, "ganti_nama");
});

test("cariMirip: bukti kuat di atas nama mirip, termasuk barang nonaktif", () => {
    const h = cariMirip(baru("SEGAR SAMPO ALOE 250ML X 24 BTL", { barcode: "8991234567890" }), [ada({ no: "MIRIP" }), ada({ no: "UKURAN", nama: "SEGAR SAMPO ALOE 500ML X 24 BTL" }), ada({ no: "MATI", nonaktif: true, barcode: ["8991234567890"] })]);
    assert.deepEqual(h.map((x) => x.no), ["MATI", "MIRIP", "UKURAN"]);
    assert.equal(h[0].nonaktif, true);
});

test("rapiBarcode: hanya 8 sampai 14 angka", () => {
    assert.deepEqual(["899-1234-567890", "1234567", "", null, "123456789012345"].map(rapiBarcode), ["8991234567890", "", "", "", ""]);
});

test("syaratGanti: gagal baca bukan nol, setiap gudang berisi wajib dicek, sisa/mutasi/pengecekan lama menahan", () => {
    const kini = new Date("2026-12-23T06:00:00Z"), cek = (gudang: string, x: object = {}) => ({ gudang, sisa: 0, bersih: true, pada: "2026-12-22T06:00:00Z", ...x });
    assert.deepEqual(syaratGanti(null, [cek("GD01")], kini), { siap: false, kurang: ["Stok Accurate belum terbaca"] });
    assert.deepEqual(syaratGanti([{ gudang: "GD01", jumlah: 170 }, { gudang: "GD0BS", jumlah: 2 }, { gudang: "GD02", jumlah: 0 }], [cek("gd01")], kini).kurang, ["GD0BS: belum dicek"]);
    assert.equal(syaratGanti([{ gudang: "GD01", jumlah: 170 }], [cek("GD01")], kini).siap, true);
    assert.equal(syaratGanti([{ gudang: "GD01", jumlah: -3 }], [], kini).siap, false, "stok minus juga harus dicek");
    assert.match(syaratGanti([{ gudang: "GD01", jumlah: 5 }], [cek("GD01", { sisa: 4 })], kini).kurang[0], /masih ada 4/);
    assert.match(syaratGanti([], [cek("GD01", { sisa: 4 })], kini).kurang[0], /masih ada 4/, "stok Accurate nol tetapi gudang menemukan barang lama");
    assert.match(syaratGanti([], [cek("GD01", { bersih: false })], kini).kurang[0], /mutasi atau retur/);
    assert.match(syaratGanti([], [cek("GD01", { pada: "2026-12-10T06:00:00Z" })], kini).kurang[0], /lebih dari 7 hari/);
    assert.deepEqual(syaratGanti([{ gudang: "GD01", jumlah: 0 }], [], kini).kurang, ["Belum ada pengecekan gudang"]);
    assert.match(syaratGanti([{ gudang: "GD01", jumlah: 5 }, { gudang: "Transit (AOL System)", jumlah: 12 }], [cek("GD01"), cek("Transit (AOL System)")], kini).kurang[0], /12 dalam perjalanan/);
    // Yang dipakai pengecekan terbaru per gudang, bukan urutan barisnya.
    assert.equal(syaratGanti([{ gudang: "GD01", jumlah: 5 }], [cek("GD01"), cek("GD01", { sisa: 9, pada: "2026-12-21T06:00:00Z" })], kini).siap, true);
});

test("periksaNamaBaru: menolak nama sama, ukuran lain, dan tukar barang bonus", () => {
    const l = "SEGAR SAMPO ALOE 250ML X 24 BTL";
    assert.equal(periksaNamaBaru(l, "SEGAR SAMPO ALOE FRESH 250ML X 24 BTL"), null);
    assert.match(periksaNamaBaru(l, "segar  sampo aloe 250ml x 24 btl")!, /sama dengan nama sekarang/);
    assert.match(periksaNamaBaru(l, "SEGAR SAMPO ALOE 200ML X 24 BTL")!, /buat kode baru/);
    assert.match(periksaNamaBaru(l, "B> SEGAR SAMPO ALOE 250ML X 24 BTL")!, /bonus/);
    assert.match(periksaNamaBaru(l, "X".repeat(101))!, /terlalu panjang/);
});

test("bedaRincian: nama, waktu, dan stok boleh bergerak; kolom lain yang berubah atau hilang dilaporkan", () => {
    const a = { id: 1, name: "LAMA", optLock: 3, balance: 9, detailWarehouseData: [{ balance: 9 }], unit1Name: "BTL", upcNo: "899", itemCategory: { id: 5 }, charField2: "DIV", unitCost: 5 };
    assert.deepEqual(bedaRincian(a, { ...a, name: "BARU", optLock: 4, balance: 8, detailWarehouseData: [], unitCost: 6 }), []);
    assert.deepEqual(bedaRincian(a, { id: 1, name: "BARU", unit1Name: "BTL", itemCategory: { id: 6 }, charField2: null, upcNo: "899", balance: 9, optLock: 4, unitCost: 5 }), ["charField2", "itemCategory"]);
});

test("bedaRincian: urutan larik dan versi di dalam objek bukan perubahan, isinya tetap dibandingkan", () => {
    const harga = [{ price: 5, unit: { id: 1, optLock: 1 } }, { price: 7, unit: { id: 2, optLock: 1 } }];
    assert.deepEqual(bedaRincian({ detailSellingPrice: harga }, { detailSellingPrice: [{ unit: { optLock: 9, id: 2 }, price: 7 }, harga[0]] }), []);
    assert.deepEqual(bedaRincian({ detailSellingPrice: harga }, { detailSellingPrice: [harga[0]] }), ["detailSellingPrice"]);
});

test("status ganti nama: hanya lewat pengesahan, dan yang selesai tidak dibuka lagi", () => {
    assert.equal(bolehPindahGanti("usulan", "dijalankan"), false);
    assert.equal(bolehPindahGanti("menunggu_stok", "dijalankan"), true);
    assert.equal(bolehPindahGanti("dijalankan", "menunggu_stok"), false);
    assert.equal(bolehPindahGanti("selesai", "menunggu_stok"), false);
});
