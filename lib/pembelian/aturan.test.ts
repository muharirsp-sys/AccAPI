/*
 * Tujuan: Uji aturan murni pembelian: saran beli, stok pengaman, minimum, anggaran, pasangan LPB, selisih, program principal, dan pembaca isian.
 * Caller: npm test. Dependensi: ./aturan. Main Functions: test. Side Effects: tidak ada.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { alokasikan, aturanUntuk, bagiAnggaran, hitungProgram, hitungSaran, kelompokPo, nilaiPesanan, penuhiMinimum, perkiraanHarian, stokBerlebih, uraiAturanBeli, uraiKonfirmasi, uraiPesanan, uraiTempelan, usulPengaman, type AturanBeli, type BahanSaran, type BarisLpbBeli, type BarisPilih, type PesananIni } from "./aturan";

const bahan: BahanSaran = { stok: 120, ditahan: 0, dipesan: 0, perjalanan: 50, perHari: 250 / 30, kebutuhanHari: 30, pengamanHari: 0, minimum: null, kelipatan: 1, berhenti: false };
test("contoh owner Q444: kebutuhan dikurangi stok dan yang dalam perjalanan", () => {
    assert.deepEqual([hitungSaran(bahan).saran, hitungSaran({ ...bahan, stok: 300, perjalanan: 100, perHari: 5 }).saran, hitungSaran({ ...bahan, stok: 20, perjalanan: 0, perHari: 4 }).saran], [80, 0, 100]);
    assert.equal(hitungSaran(bahan).habisHari, 14);
});
test("order pelanggan tidak dihitung dua kali, yang ditahan tidak dianggap stok, dan kelipatan dibulatkan ke atas", () => {
    assert.equal(hitungSaran({ ...bahan, dipesan: 200 }).saran, 80, "order 200 sudah termasuk perkiraan 250");
    assert.equal(hitungSaran({ ...bahan, dipesan: 400 }).saran, 230, "order melebihi perkiraan: ordernya yang dipakai");
    assert.equal(hitungSaran({ ...bahan, ditahan: 20 }).saran, 100);
    assert.equal(hitungSaran({ ...bahan, kelipatan: 24 }).saran, 96);
    assert.equal(hitungSaran({ ...bahan, minimum: 200, kelipatan: 24 }).saran, 216);
    assert.equal(hitungSaran({ ...bahan, pengamanHari: 3 }).saran, 105);
    assert.equal(hitungSaran({ ...bahan, stok: -40 }).saran, 200, "stok minus bukan kebutuhan beli");
    assert.equal(hitungSaran({ ...bahan, stok: null }).saran, 0);
    assert.equal(hitungSaran({ ...bahan, berhenti: true }).saran, 0);
    const jarang = { ...bahan, stok: 0, perjalanan: 0, perHari: 0.1, dipesan: 0, kelipatan: 72 };
    assert.deepEqual([hitungSaran(jarang), hitungSaran({ ...jarang, dipesan: 5 }).saran, hitungSaran({ ...jarang, perHari: 0.4 }).saran].map((x) => (typeof x === "number" ? x : [x.saran, x.jarang])), [[0, 720], 72, 72], "satu karton cukup dua tahun = tidak disarankan, kecuali ada order pelanggan yang kurang");
    assert.equal(hitungSaran({ ...bahan, perHari: 0 }).habisHari, null);
});
test("perkiraan penjualan dan stok pengaman", () => {
    assert.equal(perkiraanHarian({ laku: 900, laku30: 600 }), 15);
    assert.equal(perkiraanHarian({ laku: 10, laku30: -40 }), 0, "retur lebih besar daripada penjualan");
    const rata = { laku: 900, laku30: 300, hari: 90, kuadrat: 90 * 100 };
    assert.equal(usulPengaman(rata, 9), 0, "penjualan yang selalu sama tidak butuh cadangan");
    assert.equal(usulPengaman({ ...rata, kuadrat: 90 * 200 }, 9), 5);
    assert.equal(usulPengaman({ ...rata, kuadrat: 90 * 200 }, 51), 12, "makin lama menunggu kiriman, makin banyak cadangannya");
    assert.equal(usulPengaman({ ...rata, kuadrat: 90 * 90_000 }, 9), 45);
    assert.equal(usulPengaman({ ...rata, hari: 5 }, 9), null);
});
test("stok berlebih: di atas empat bulan ditawarkan, disisakan tiga bulan atau sasarannya, per karton utuh", () => {
    assert.equal(stokBerlebih(1200, 0, 10, 66, 24), 0, "tepat empat bulan belum berlebih");
    assert.equal(stokBerlebih(1300, 0, 10, 66, 24), 384, "1.300 - 900 = 400");
    assert.equal(stokBerlebih(100, 1300, 10, 66, 24), 96, "yang masih dalam perjalanan belum bisa diretur");
    assert.equal(stokBerlebih(1300, 0, 10, 140, 24), 0, "sasarannya sendiri lebih panjang");
    assert.equal(stokBerlebih(1300, 0, 0, 66, 24), 0);
});
const aturan = (x: Partial<AturanBeli> & Pick<AturanBeli, "jenis" | "kode">): AturanBeli => ({ kebutuhanHari: null, pengamanHari: null, kirimHari: null, minimum: null, kelipatan: null, minimumNilai: null, berhenti: false, alasan: "", bandingItemNo: null, bandingPersen: null, ...x });
test("aturan barang menang atas pemasok, pemasok atas divisi, per isian", () => {
    const peta = new Map([aturan({ jenis: "divisi", kode: "D", kebutuhanHari: 20, kirimHari: 5 }), aturan({ jenis: "pemasok", kode: "P", kebutuhanHari: 14, minimumNilai: 1e6 }), aturan({ jenis: "barang", kode: "B", pengamanHari: 7, kelipatan: 12 })].map((a) => [`${a.jenis}|${a.kode}`, a]));
    const u = aturanUntuk(peta, "D", "P", "B");
    assert.deepEqual([u.kebutuhanHari, u.pengamanHari, u.kirimHari, u.minimumNilai, u.kelipatan], [14, 7, 5, 1e6, 12]);
    assert.equal(aturanUntuk(peta, "D", "X", "Z").kebutuhanHari, 20);
});
const pilih = (x: Partial<BarisPilih> & Pick<BarisPilih, "itemNo">): BarisPilih => ({ jumlah: 10, kelipatan: 10, harga: 100, perHari: 1, punya: 0, kurangOrder: false, margin: null, ...x });
test("minimum pesanan dipenuhi dengan barang yang paling cepat habis", () => {
    const h = penuhiMinimum([pilih({ itemNo: "A" }), pilih({ itemNo: "B", punya: 100 }), pilih({ itemNo: "C", harga: null })], 5000)!;
    assert.deepEqual([h.get("A"), h.get("B"), h.get("C")], [40, 10, 10]);
    assert.equal(penuhiMinimum([pilih({ itemNo: "A" })], 1e6), null, "tidak membuat stok menumpuk demi minimum");
});
test("anggaran terbatas: order pelanggan dulu, lalu yang cepat habis atau margin terbesar", () => {
    const b = [pilih({ itemNo: "A", punya: 5, margin: 0.1 }), pilih({ itemNo: "B", punya: 50, margin: 0.3 }), pilih({ itemNo: "C", punya: 90, kurangOrder: true }), pilih({ itemNo: "D", harga: null })];
    assert.deepEqual([...bagiAnggaran(b, 2000, "kosong").values()], [10, 0, 10, 0]);
    assert.deepEqual([...bagiAnggaran(b, 2000, "margin").values()], [0, 10, 10, 0]);
    assert.deepEqual([...bagiAnggaran([pilih({ itemNo: "A", jumlah: 50 })], 3500, "kosong").values()], [30]);
});

const pesanan = (id: string, tanggal: string, baris: Partial<PesananIni["baris"][number]>[], x: Partial<PesananIni> = {}): PesananIni => ({ id, nomor: `BL-2612-${id}`, tanggal, janji: null, status: "dipesan", tutup: null, ...x, baris: baris.map((b, i) => ({ baris: i + 1, itemNo: "A", ganti: null, dipesan: 100, dikonfirmasi: null, dibatalkan: 0, harga: null, ...b })) });
const lpb = (lpbId: number, tanggal: string, itemNo: string, jumlah: number, harga: number | null = 1000): BarisLpbBeli => ({ lpbId, nomor: `L${lpbId}`, tanggal, itemNo, nama: itemNo, jumlah, harga });
const isi = (p: ReturnType<typeof alokasikan>, k: string) => (p.baris.get(k) ?? []).map((l) => [l.lpbId, l.jumlah]);
test("LPB mengisi pesanan terlama dulu, bertahap, dan boleh terbagi ke dua pesanan", () => {
    const p = [pesanan("2", "2026-12-10", [{}]), pesanan("1", "2026-12-01", [{}])], h = alokasikan(p, [lpb(1, "2026-12-05", "A", 60), lpb(2, "2026-12-12", "A", 90), lpb(3, "2026-11-30", "A", 10)], new Map());
    assert.deepEqual([isi(h, "1|1"), isi(h, "2|1"), h.lepas.map((l) => l.lpbId)], [[[1, 60], [2, 40]], [[2, 50]], [3]]);
    assert.equal(nilaiPesanan(p[1], h, false, "2026-12-20").keadaan, "lengkap");
    const n = nilaiPesanan({ ...p[0], janji: "2026-12-18" }, h, false, "2026-12-20");
    assert.deepEqual([n.keadaan, n.telat, n.baris[0].sisa], ["sebagian", 2, 50]);
});
test("kelebihan, barang pengganti, barang yang tidak dipesan, dan harga naik terlihat", () => {
    const p = pesanan("1", "2026-12-01", [{ harga: 1000 }, { itemNo: "B", ganti: "B2" }]), h = alokasikan([p], [lpb(1, "2026-12-05", "A", 110, 1100), lpb(1, "2026-12-05", "A", 5, 0), lpb(1, "2026-12-05", "B2", 100), lpb(1, "2026-12-05", "Z", 7)], new Map());
    const n = nilaiPesanan(p, h, true, "2026-12-06");
    assert.deepEqual([n.keadaan, n.selisih, n.baris[0].lebih, n.baris[0].bonus, n.baris[0].hargaLpb, h.lain.get("1")?.map((l) => l.itemNo)], ["lengkap", ["lebih", "harga", "lain", "gudang"], 10, 5, 1100, ["Z"]]);
});
test("jumlah yang disanggupi principal, pembatalan, dan penutupan mengurangi yang ditunggu", () => {
    const kosong = alokasikan([], [], new Map()), n = (x: Partial<PesananIni["baris"][number]>, s: Partial<PesananIni> = {}) => nilaiPesanan(pesanan("1", "2026-12-01", [x], s), kosong, false, "2026-12-20");
    assert.equal(n({ dikonfirmasi: 60, dibatalkan: 10 }).baris[0].sisa, 50);
    assert.deepEqual([n({ dikonfirmasi: 0 }).keadaan, n({ dibatalkan: 100 }).keadaan], ["nihil", "nihil"], "yang tidak pernah datang tidak disebut sudah datang semua");
    assert.equal(n({}, { status: "selesai", tutup: "2026-12-15" }).baris[0].sisa, 0);
    const tutup = pesanan("1", "2026-12-01", [{}], { status: "selesai", tutup: "2026-12-10" });
    assert.deepEqual(alokasikan([tutup], [lpb(1, "2026-12-12", "A", 5)], new Map()).lepas.length, 1, "LPB sesudah pesanan ditutup bukan miliknya");
    assert.equal(alokasikan([pesanan("1", "2026-12-01", [{}], { status: "batal" })], [lpb(1, "2026-12-12", "A", 5)], new Map()).lepas.length, 1);
});
test("pasangan yang ditentukan orang menang atas hitungan sendiri", () => {
    const p = [pesanan("1", "2026-12-01", [{}]), pesanan("2", "2026-12-02", [{}])], l = [lpb(1, "2026-12-05", "A", 120), lpb(2, "2026-12-06", "A", 30), lpb(3, "2026-12-07", "Q", 1)];
    const h = alokasikan(p, l, new Map([[1, "2"], [2, null], [3, "1"]]));
    assert.deepEqual([isi(h, "1|1"), isi(h, "2|1"), h.lepas.map((x) => x.lpbId), h.lain.get("1")?.map((x) => x.lpbId)], [[], [[1, 120]], [2], [3]]);
});
test("PO Accurate yang belum selesai dikelompokkan menurut umurnya", () => {
    assert.deepEqual([kelompokPo([{ jumlah: 5, sisa: 5 }], "2026-12-01", "2026-12-26"), kelompokPo([{ jumlah: 5, sisa: 5 }], "2026-10-01", "2026-12-26"), kelompokPo([{ jumlah: 5, sisa: 0 }, { jumlah: 5, sisa: 5 }], "2025-10-01", "2026-12-26")], ["baru", "lama", "sebagian"]);
});
test("contoh program owner Q450", () => {
    const h = hitungProgram({ normal: 500, hargaNormal: 100_000, program: 700, hargaProgram: 97_000, perHari: 500 / 30, punya: 0, bungaPersen: 12 });
    assert.deepEqual([h.totalNormal, h.totalProgram, h.tambahanModal, h.umurNormal, h.umurProgram, h.hemat, h.berlebih], [50_000_000, 67_900_000, 17_900_000, 30, 42, 2_100_000, false]);
    assert.ok(h.biayaModal! > 200_000 && h.biayaModal! < 220_000 && h.untung! < h.hemat);
    assert.equal(hitungProgram({ normal: 1, hargaNormal: 1, program: 2, hargaProgram: 1, perHari: 0, punya: 0, bungaPersen: 12 }).untung, null);
});
test("isian pesanan, konfirmasi, dan aturan ditolak dengan sebabnya", () => {
    const x = { id: "11111111-1111-4111-8111-111111111111", divisi: "d", pemasok: "P", sumber: "wa", tanggal: "2026-12-20", janji: "2026-12-24", baris: [{ itemNo: "A", dipesan: 5, harga: 10 }] }, coba = (y: object) => { const u = uraiPesanan({ ...x, ...y }, "2026-12-26"); return "error" in u ? u.error : u.isi; };
    assert.deepEqual((coba({}) as { baris: unknown[] }).baris, [{ itemNo: "A", sementaraId: null, dipesan: 5, saran: null, alasan: "", harga: 10 }]);
    const beda = (saran: number | null, alasan: string) => coba({ baris: [{ itemNo: "A", dipesan: 5, saran, alasan }] }), sebab = (h: unknown) => (h as { baris: { alasan: string }[] }).baris[0].alasan;
    assert.match(String(beda(0, "")), /pilih alasan/); assert.match(String(beda(4, "toString")), /pilih alasan/);
    assert.deepEqual([sebab(beda(4, "nka")), sebab(beda(5, "nka")), sebab(beda(null, "nka"))], ["nka", "", ""], "alasan hanya untuk yang berbeda dari saran");
    assert.match(String(coba({ janji: "2026-12-19" })), /sebelum tanggal pesan/);
    assert.match(String(coba({ tanggal: "2026-12-27" })), /60 hari terakhir/);
    assert.match(String(coba({ baris: [{ itemNo: "A", dipesan: 0 }] })), /Baris 1: isi jumlah/);
    assert.match(String(coba({ baris: [{ itemNo: "A", dipesan: 1 }, { itemNo: "A", dipesan: 2 }] })), /sudah ada di baris lain/);
    assert.ok("error" in uraiKonfirmasi({ baris: [{ baris: 1, dikonfirmasi: null }] }));
    const at = (y: object) => { const u = uraiAturanBeli({ jenis: "barang", kode: "A", ...y }); return "error" in u ? u.error : u.isi; };
    assert.match(String(at({ berhenti: true })), /alasan/);
    assert.match(String(at({ kebutuhanHari: 0 })), /angka bulat/);
    assert.match(String(at({ bandingItemNo: "B" })), /persen/);
    assert.equal((uraiAturanBeli({ jenis: "divisi", kode: "D", kelipatan: 5, berhenti: true }) as { isi: AturanBeli }).isi.berhenti, false);
});
test("tempelan Excel: kode, nama, jumlah, satuan", () => {
    assert.deepEqual(uraiTempelan("A1\tSabun 100 g\t1.200\tPCS\nB2\t10 krt\n\nC3\t2,5\nD4\tTanpa angka\n").baris, [{ kode: "A1", jumlah: 1200, satuan: "PCS" }, { kode: "B2", jumlah: 10, satuan: "KRT" }, { kode: "C3", jumlah: 2.5, satuan: "" }]);
    assert.deepEqual(uraiTempelan("D4\tTanpa angka").gagal, ["D4\tTanpa angka"]);
    const u = uraiTempelan("A1\tSabun\t10\tKRT\t120.000\nA1\t10\t120.000\nA1\t5 KRT\t2 PCS\nA1\tSabun\t24 PCS\t10\nA1\t10\t120000\tPPN");
    assert.deepEqual([u.baris, u.gagal.length], [[], 5], "harga atau isi per karton tidak pernah dibaca sebagai jumlah");
});
