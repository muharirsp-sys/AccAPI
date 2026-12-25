/* Uji aturan murni gudang: sisa per tanggal kedaluwarsa, LPB yang cocok, hitung stok dua orang, dan persediaan yang perlu dilihat. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { aturanBarang, bandingLpb, keadaanTanggal, keluarDokumen, lpbCocok, nilaiHitung, nilaiPersediaan, pilihKeluar, pilihLpb, prioritasHitung, susut, terimaCocok, tidakHabis, uraiAturan, uraiDatang, uraiHitung, type Hitungan, type Lot } from "./aturan";

const HARI = "2026-12-25", U = "11111111-1111-4111-8111-111111111111";
const lot = (id: number, sisa: number, kedaluwarsa: string | null = null, masuk = "2026-12-01"): Lot => ({ id, sisa, kedaluwarsa, masuk });

test("sisa turun dari yang keluar lebih dulu dan tidak pernah naik", () => {
    const semua = [lot(1, 10, "2027-06-01"), lot(2, 5, "2027-01-10"), lot(3, 4), lot(4, 6, null, "2026-11-01")];
    assert.deepEqual(susut(semua, 25), [], "stok sama dengan catatan");
    assert.deepEqual(susut(semua, 40), [], "stok bertambah: barang lama tidak kembali");
    // Tanpa tanggal menurut hari masuk (4 lalu 3), sesudah itu tanggal terdekat (2).
    assert.deepEqual(susut(semua, 13), [{ id: 4, sisa: 0 }, { id: 3, sisa: 0 }, { id: 2, sisa: 3 }]);
    assert.deepEqual(susut(semua, -3).map((x) => x.sisa), [0, 0, 0, 0], "stok minus = habis");
    assert.deepEqual(susut([lot(1, 0.3), lot(2, 0.1)], 0.1), [{ id: 1, sisa: 0 }], "pecahan tidak menyisakan debu");
});

test("keadaan tanggal dan yang tidak akan habis", () => {
    assert.deepEqual([null, "2026-12-24", "2026-12-25", "2027-03-25", "2027-03-26"].map((t) => keadaanTanggal(t, HARI, 90)), [null, "lewat", "dekat", "dekat", "aman"]);
    // 1 per hari: 10 hari pertama habis 10 dari 30; sisanya baru boleh dijual sesudah tanggalnya lewat. Lot kedua punya 90 hari berikutnya.
    assert.deepEqual([...tidakHabis([lot(1, 30, "2027-01-04"), lot(2, 50, "2027-04-04")], 1, HARI)], [[1, 20]]);
    assert.deepEqual([...tidakHabis([lot(1, 30, "2027-01-04"), lot(2, 100, "2027-04-04")], 1, HARI)], [[1, 20], [2, 10]]);
    assert.deepEqual([...tidakHabis([lot(1, 5, "2026-12-01"), lot(2, 9)], 1, HARI)], [[1, 5]], "yang lewat tanggal tidak dihitung terjual, yang tanpa tanggal tidak dinilai");
});

test("persediaan yang perlu dilihat", () => {
    const a = { ingatHari: 90, tumpukHari: 180 }, nilai = (x: Partial<Parameters<typeof nilaiPersediaan>[0]>) => nilaiPersediaan({ stok: 100, laku: 90, baru: false, lot: [], ...x }, a, HARI);
    assert.deepEqual(nilai({}).masalah, []);
    assert.deepEqual(nilai({ stok: -2 }).masalah, ["minus"]);
    assert.deepEqual(nilai({ laku: 0 }).masalah, ["diam"]);
    assert.deepEqual(nilai({ laku: 0, baru: true }).masalah, [], "barang yang baru datang belum disebut tidak laku");
    assert.deepEqual(nilai({ laku: -3 }).masalah, ["diam"], "lebih banyak retur daripada jual");
    assert.deepEqual([nilai({ stok: 181 }).masalah, nilai({ stok: 180 }).masalah], [["menumpuk"], []]);
    const d = nilai({ lot: [lot(1, 40, "2027-01-04"), lot(2, 7, "2026-12-01"), lot(3, 0, "2026-11-01")] });
    assert.deepEqual([d.masalah, d.tanggal, d.jumlahTanggal, d.takHabis], [["lewat", "dekat", "tak_habis"], "2026-12-01", 7, 30]);
});

test("aturan kategori menang atas divisi, tanpa aturan memakai bawaan", () => {
    const semua = [{ divisi: "A", kategori: "", wajibTanggal: true, wajibBatch: false, ingatHari: 60, tumpukHari: 100 }, { divisi: "A", kategori: "SUSU", wajibTanggal: true, wajibBatch: true, ingatHari: 120, tumpukHari: 90 }];
    assert.deepEqual([aturanBarang(semua, "A", "SUSU").ingatHari, aturanBarang(semua, "A", "").ingatHari, aturanBarang(semua, "A", "LAIN").ingatHari, aturanBarang(semua, "B", "SUSU").wajibTanggal, aturanBarang(semua, "B", "").ingatHari], [120, 60, 60, false, 90]);
    assert.ok("error" in uraiAturan({ divisi: "A", ingatHari: 0, tumpukHari: 180 }) && "error" in uraiAturan({ divisi: "A", ingatHari: 90, tumpukHari: 1.5 }) && "error" in uraiAturan({ ingatHari: 90, tumpukHari: 180 }) && "isi" in uraiAturan({ divisi: "a", ingatHari: 90, tumpukHari: 180 }));
});

test("barang datang dibandingkan dengan LPB per barang, bukan per baris", () => {
    const datang = [{ itemNo: "B1", nama: "SATU", baik: 10, masalah: 2 }, { itemNo: "B1", nama: "SATU", baik: 8, masalah: 0 }, { itemNo: "B2", nama: "DUA", baik: 5, masalah: 0 }];
    const lpb = [{ itemNo: "B1", nama: "SATU", jumlah: 20 }, { itemNo: "B2", nama: "DUA", jumlah: 5 }];
    assert.ok(lpbCocok(bandingLpb(datang, lpb)));
    assert.deepEqual(bandingLpb(datang, [lpb[0]])[0], { itemNo: "B2", nama: "DUA", datang: 5, lpb: 0 }, "yang berbeda di atas");
    assert.ok(!lpbCocok(bandingLpb([...datang, { itemNo: null, nama: "BARU", baik: 1, masalah: 0 }], lpb)), "barang tanpa kode belum bisa cocok");
    const k = (n: string, barang = lpb) => ({ n, barang });
    assert.equal(pilihLpb(datang, [k("satu"), k("dua", [lpb[0]])])?.n, "satu");
    assert.equal(pilihLpb(datang, [k("satu"), k("kembar")]), null, "dua LPB yang sama persis dipilih orang");
});

test("isian barang datang", () => {
    const b = { itemNo: "B1", baik: 5, masalah: 0 }, isi = (x: object = {}, barang: object[] = [b]) => uraiDatang({ id: U, gudang: "GD01", divisi: "divisi a", tanggal: HARI, barang, ...x }, HARI);
    const ok = isi({}, [{ ...b, masalah: 2, sebab: "rusak", kedaluwarsa: "2027-05-01", batch: " l1 " }]);
    assert.ok("isi" in ok); assert.deepEqual([ok.isi.divisi, ok.isi.barang[0].batch, ok.isi.barang[0].sebab], ["DIVISI A", "L1", "rusak"]);
    for (const [x, barang] of [[{ tanggal: "2026-12-26" }], [{ tanggal: "2026-11-01" }], [{ divisi: "" }], [{ id: "x" }], [{}, []], [{}, [{ ...b, baik: 0 }]], [{}, [{ ...b, baik: -1 }]], [{}, [{ ...b, baik: "5" }]], [{}, [{ ...b, masalah: 1 }]],
        [{}, [{ ...b, kedaluwarsa: "2027-02-30" }]], [{}, [{ ...b, itemNo: "" }]], [{}, [{ ...b, sementaraId: 3 }]]] as [object, object[]?][]) assert.ok("error" in isi(x, barang), JSON.stringify([x, barang]));
});

test("hitung stok: selisih dipercaya sesudah orang lain mendapat angka yang sama", () => {
    const h = (olehId: string, jumlah: number, x: Partial<Hitungan> = {}): Hitungan => ({ olehId, jumlah, disiapkan: 0, stok: 100, bergerak: 0, ...x });
    assert.deepEqual(nilaiHitung([h("a", 100)]), { status: "cocok", selisih: 0 });
    assert.deepEqual(nilaiHitung([h("a", 110, { disiapkan: 10 })]), { status: "cocok", selisih: 0 }, "yang sudah difaktur bukan stok");
    assert.deepEqual(nilaiHitung([h("a", 97)]), { status: "ulang", selisih: -3 });
    assert.deepEqual(nilaiHitung([h("a", 97), h("b", 97)]), { status: "beda", selisih: -3 });
    assert.equal(nilaiHitung([h("a", 97), h("a", 97)]).status, "ulang", "orang yang sama tidak menguatkan dirinya");
    assert.equal(nilaiHitung([h("a", 97), h("b", 95)]).status, "ulang");
    assert.deepEqual(nilaiHitung([h("a", 97), h("b", 95), h("c", 96)]), { status: "beda", selisih: -4 });
    assert.equal(nilaiHitung([h("a", 97), h("b", 100)]).status, "cocok");
    // Stok 110 saat mulai, 100 saat selesai: hasil di antaranya wajar, di luarnya dihitung ulang.
    for (const [n, status] of [[110, "cocok"], [104, "cocok"], [100, "cocok"], [111, "ulang"], [99, "ulang"]] as const) assert.equal(nilaiHitung([h("a", n, { bergerak: -10 })]).status, status, String(n));
    // Selisih yang sama walau stoknya sudah berubah di antara dua hitungan.
    assert.deepEqual(nilaiHitung([h("a", 97), h("b", 87, { stok: 90 })]), { status: "beda", selisih: -3 });
});

test("isian hitungan", () => {
    const isi = (x: object) => uraiHitung({ id: U, hitungId: U, itemNo: "B1", ...x });
    const ok = isi({ rincian: [{ jumlah: 5, kedaluwarsa: "2027-01-01" }, { jumlah: 7 }], disiapkan: 2 });
    assert.ok("isi" in ok); assert.equal(ok.jumlah, 12);
    assert.ok("isi" in isi({ rincian: [{ jumlah: 0 }] }), "nol sah: barangnya tidak ada");
    for (const x of [{}, { rincian: [] }, { rincian: [{ jumlah: null }] }, { rincian: [{ jumlah: 5 }], disiapkan: 6 }, { rincian: [{ jumlah: 5, kedaluwarsa: "besok" }] }]) assert.ok("error" in isi(x), JSON.stringify(x));
});

test("prioritas hitung punya alasan dan yang baru dihitung turun", () => {
    const b = { stok: 10, nilai: 0, hariLaku: 0, terakhirHitung: "2026-12-20", selisihTerakhir: false, dekat: false }, skor = (x: object) => prioritasHitung({ ...b, ...x }, HARI);
    assert.ok(skor({ stok: -1 }).skor > skor({ selisihTerakhir: true }).skor && skor({ selisihTerakhir: true }).skor > skor({ nilai: 60_000_000, terakhirHitung: null }).skor && skor({}).skor < 0);
    assert.deepEqual(skor({ hariLaku: 60, terakhirHitung: "2026-06-01" }).alasan, ["Keluar hampir setiap hari", "Terakhir dihitung 207 hari lalu"]);
});

test("penerimaan pindah gudang cocok per barang", () => {
    const kirim = [{ itemNo: "B1", nama: "", jumlah: 5, diterima: 0 }, { itemNo: "B1", nama: "", jumlah: 3, diterima: 0 }];
    assert.ok(terimaCocok(kirim, [{ itemNo: "B1", jumlah: 8 }]) && !terimaCocok(kirim, [{ itemNo: "B1", jumlah: 7 }]) && !terimaCocok(kirim, []) && !terimaCocok(kirim, [{ itemNo: "B1", jumlah: 8 }, { itemNo: "B2", jumlah: 1 }]));
});

test("barang keluar menurut dokumen Accurate", () => {
    const isi = (jenis: string, quantity: number, unitRatio = 1) => ({ item: { no: "A" }, warehouse: { name: "GD01" }, quantity, unitRatio, itemAdjustmentType: jenis });
    assert.deepEqual(keluarDokumen({ detailItem: [isi("ADJUSTMENT_OUT", 2, 24), isi("ADJUSTMENT_IN", 5)] }, "item-adjustment").map((b) => b.n), [48, -5], "yang menambah stok bukan bukti barang keluar");
    assert.deepEqual(keluarDokumen({ detailItem: [isi("", 2, 12)] }, "purchase-return").map((b) => b.n), [24]);
    const c = [{ id: 1, jumlah: 3 }, { id: 2, jumlah: 5 }], pilih = (n: number) => pilihKeluar(c, n).map((x) => x.id);
    assert.deepEqual([pilih(8), pilih(5), pilih(4), pilih(0), pilih(-3)], [[1, 2], [2], [], [], []]);
});
