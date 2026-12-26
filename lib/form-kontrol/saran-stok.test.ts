/*
 * Tujuan: Uji aturan murni langkah Stok kunjungan (owner 22 Des 2026; Q1115–Q1125, Q1154, Q1076). Data rekaan.
 * Caller: npx tsx --test lib/form-kontrol/saran-stok.test.ts. Dependensi: ./saran-stok. Main Functions: test. Side Effects: tidak ada.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { bahanAlasan, kebutuhanHarian, ketahanan, kunjunganBerikutnya, nilaiStok, pecahKarton, periksaAlasan, periksaCekOutlet, periksaRetur, pilihanSaran,
    saranAlasan, saranIdeal, satuanPesan, teksJumlah, totalKecil, type BarangStok } from "./saran-stok";

const PCS = { nama: "PCS", isi: 1 }, KRT = { nama: "KRT", isi: 24 };
const b = (x: Partial<BarangStok>): BarangStok => ({ kode: "A", nama: "BARANG A", satuan: [PCS, KRT], pesan: KRT, harian: 4, terakhirBeli: "2026-12-01", utama: true,
    tanda: [], harga: 1000, stokGudang: 1000, perjalanan: 0, stok: null, ...x });

test("isian karton + satuan kecil digabung; kosong = belum diperiksa, 0 = kosong", () => {
    assert.equal(totalKecil("1", "6", 24), 30);
    assert.equal(totalKecil("", "", 24), null);
    assert.equal(totalKecil("", "0", 24), 0);
    assert.ok(Number.isNaN(totalKecil("1,5", "", 24)!));
    assert.deepEqual(pecahKarton(30, 24), { besar: "1", kecil: "6" });
    assert.deepEqual(pecahKarton(null, 24), { besar: "", kecil: "" });
    assert.equal(teksJumlah(54, [PCS, KRT]), "2 KRT 6 PCS");
    assert.equal(teksJumlah(0, [PCS, KRT]), "0 PCS");
});

test("contoh owner Q1120: 4/hari, 14 hari + 2 kirim, pengaman 8, stok 24 -> 48 PCS = 2 KRT", () => {
    assert.equal(saranIdeal(b({}), 24, 14), 48);
    assert.equal(saranIdeal(b({ perjalanan: 24 }), 24, 14), 24);
    assert.equal(saranIdeal(b({}), 100, 14), 0);
    assert.equal(ketahanan(24, 4), 6);
    assert.equal(ketahanan(24, 0), null);
});

test("satuan pesan mengikuti kebiasaan beli; kebutuhan dibagi hari teramati", () => {
    assert.equal(satuanPesan([PCS, KRT], [24, 48]).nama, "KRT");
    assert.equal(satuanPesan([PCS, KRT], [24, 30]).nama, "PCS");
    assert.equal(satuanPesan([PCS, KRT], []).nama, "PCS");
    assert.equal(kebutuhanHarian(90, "2026-01-01", "2026-12-22"), 1);
    assert.equal(kebutuhanHarian(80, "2026-11-12", "2026-12-22"), 2);
    assert.equal(kebutuhanHarian(30, "2026-12-20", "2026-12-22"), 1);
});

test("nilai stok menyebut cakupan; barang tanpa harga tidak dianggap nol", () => {
    const r = nilaiStok([b({}), b({ kode: "B", harga: null }), b({ kode: "C" })], { A: 30, B: 5, C: null });
    assert.deepEqual(r, { nilai: 30_000, diperiksa: 2, total: 3, tanpaHarga: 1 });
});

test("tiga pilihan: minimum hanya barang utama; promo hanya bila gudang cukup dan masih masuk akal", () => {
    const barang = [b({}), b({ kode: "B", nama: "BARANG B", utama: false })], stok = { A: 24, B: 0 };
    const program = [{ nama: "PROMO X", kode: ["A"], ambang: 72, manfaat: "Diskon 3%" }];
    const r = pilihanSaran(barang, stok, 14, program);
    assert.deepEqual(r.minimum.jumlah, { A: 48 });
    assert.deepEqual(r.ideal.jumlah, { A: 48, B: 72 });
    assert.equal(r.ideal.nilai, 120_000);
    assert.equal(r.promo?.jumlah.A, 72);
    assert.equal(r.promo?.hari, 24);
    assert.equal(pilihanSaran([b({ stokGudang: 60 })], stok, 14, program).promo, null);
    assert.equal(pilihanSaran([b({ stokGudang: null })], stok, 14, program).promo, null);
    assert.equal(pilihanSaran([b({})], stok, 14, [{ ...program[0], ambang: 2400 }]).promo, null);
    assert.deepEqual(pilihanSaran(barang, { A: null, B: null }, 14, program).ideal.jumlah, {});
    const salahKetik = pilihanSaran(barang, { A: Number.NaN, B: null }, 14, program); assert.deepEqual(salahKetik.ideal.jumlah, {}); assert.equal(salahKetik.promo, null);
});

test("kunjungan berikutnya dari JKS; luar rute = 14 hari", () => {
    const r = kunjunganBerikutnya({ hariKunjungan: "Selasa", mingguPattern: "all" }, "2026-12-22");
    assert.deepEqual(r, { hari: 7, tanggal: "2026-12-29" });
    assert.deepEqual(kunjunganBerikutnya(null, "2026-12-22"), { hari: 14, tanggal: null });
});

test("saran dan pemeriksaan alasan tidak order", () => {
    const barang = ["A", "B", "C", "D"].map((kode) => b({ kode }));
    const cukup = bahanAlasan(barang, { A: 200, B: 200, C: 200, D: 0 }, 14, { tahan: false, teks: "Nota tertua 21 hari, batas kreditnya 30 hari." });
    assert.equal(saranAlasan(cukup)?.kode, "R01");
    assert.equal(saranAlasan({ ...cukup, kredit: { tahan: true, teks: "x" } })?.kode, "R07");
    const kosong = bahanAlasan(barang, { A: 0, B: 0, C: 200, D: 200 }, 14, null);
    assert.match(periksaAlasan("R01", kosong)!, /2 dari 4/);
    assert.equal(periksaAlasan("R07", kosong), null);
    assert.match(periksaAlasan("R07", cukup)!, /21 hari.*masih bisa diinput/);
    assert.equal(saranAlasan(kosong), null);
});

test("cek outlet dan retur: isian wajib", () => {
    const lengkap = [{ butir: "ketersediaan", hasil: "sesuai" }, { butir: "display", hasil: "sesuai", fotoUrl: "/x.jpg" }, { butir: "harga", hasil: "sesuai" },
        { butir: "promo", hasil: "tidak_dicek", catatan: "tidak ada promo" }];
    assert.ok("baris" in periksaCekOutlet(lengkap));
    assert.ok("error" in periksaCekOutlet(lengkap.map((x) => ({ ...x, fotoUrl: undefined }))));
    assert.ok("error" in periksaCekOutlet(lengkap.slice(1)));
    const r = { id: "abcd-1234", kodeBarang: "A", satuan: "pcs", jumlah: 3, kondisi: "rusak", fotoUrl: "/x.jpg" };
    assert.ok("isi" in periksaRetur(r));
    for (const buruk of [{ jumlah: 0 }, { jumlah: 1.5 }, { kondisi: "x" }, { fotoUrl: "" }, { kondisi: "kedaluwarsa" }, { kondisi: "lainnya" }]) assert.ok("error" in periksaRetur({ ...r, ...buruk }), JSON.stringify(buruk));
});
