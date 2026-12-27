/* Uji MURNI kasus antarbagian (P1.5): satu sebab = satu kasus, jam kerja dan eskalasi, siapa boleh apa, petugas cuti, sapuan berulang. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkLine, type LineInput } from "../principal-validation.ts";
import { AKSI_SAH, eskalasi, izinDivisi, IZIN_ATUR, menitKerja, menggantikan, periksaAksi, petugasUntuk, prioritasMasalah, rencanaSapuan, susunHambatan, tambahKerja, type Aktor, type KasusAda, type KasusAksi, type Masalah, type Petugas } from "./aturan.ts";
import { kelompokFaktur, kelompokKasir, kelompokOrder, kelompokPelunasan, kelompokRute, kelompokTanpaFaktur, orderBelumBerfaktur, type BarisTahan, type OrderKunjungan } from "./kelompok.ts";

const KAL = { ubahan: [], principal: "" };
/** Baris order yang lolos kecuali yang diubah; temuannya dari checkLine asli supaya perubahan kalimatnya ketahuan di sini. */
function barisUji(x: Partial<LineInput> & { soNo?: string } = {}): BarisTahan {
    const l: LineInput = { productCode: "P-OK", itemCode: "K-1", itemExists: true, customerCode: "OUT-1", customerNo: "C-1", customerExists: true, salesmanCode: "S-1", salesmanInternal: "M-1", unit: "PCS",
        knownUnits: ["PCS"], price: 1000, expectedPrice: 1000, gross: 1000, reportDiscount: 0, discounts: [], bonus: false, rules: [], ...x };
    return { batchId: "b1", berkas: "order.xls", principal: "PRINSIPAL A", kunciSo: `PRINSIPAL-A:${x.soNo ?? "SO-1"}`, soNo: x.soNo ?? "SO-1", customerCode: l.customerCode, customerName: "TOKO A", customerNo: l.customerNo,
        salesmanCode: l.salesmanCode, productCode: l.productCode, productName: "BARANG A", itemCode: l.itemCode, unit: l.unit, findings: checkLine(l).findings };
}
const peta = { item: new Set(["P-OK"]), customer: new Set(["OUT-1"]), salesman: new Set(["S-1"]), barangAccurate: new Set<string>(), pelangganAccurate: new Set<string>() };
/** Waktu WITA. 21 Des 2026 = Senin. */
const w = (tgl: string, jam: string) => new Date(`${tgl}T${jam}:00+08:00`);

test("jam kerja: tugas sore dilanjutkan hari kerja berikutnya, Minggu dan libur dilewati (Q43)", () => {
    assert.deepEqual(tambahKerja(w("2026-12-21", "16:45"), 240, KAL), w("2026-12-22", "11:45"));
    assert.deepEqual(tambahKerja(w("2026-12-21", "20:00"), 15, KAL), w("2026-12-22", "08:15"));
    assert.deepEqual(tambahKerja(w("2026-12-26", "16:30"), 60, KAL), w("2026-12-28", "08:30"), "Sabtu sore -> Senin pagi");
    assert.deepEqual(tambahKerja(w("2026-12-24", "16:30"), 60, KAL), w("2026-12-26", "08:30"), "25 Des libur nasional");
    const libur = { ubahan: [{ tanggal: "2026-12-22", principle: "PRINSIPAL A", kerja: false, keterangan: "libur principal" }], principal: "PRINSIPAL A" };
    assert.deepEqual(tambahKerja(w("2026-12-21", "16:45"), 240, libur), w("2026-12-23", "11:45"), "libur khusus principal");
    assert.equal(menitKerja(w("2026-12-21", "16:45"), w("2026-12-22", "11:45"), KAL), 240);
    assert.equal(menitKerja(w("2026-12-26", "18:00"), w("2026-12-28", "07:00"), KAL), 0);
    assert.equal(menitKerja(w("2026-12-22", "10:00"), w("2026-12-21", "10:00"), KAL), 0);
});

test("eskalasi: 75% -> petugas, lewat -> atasan, lebih 1 hari kerja -> kepala bagian, menunggu dijeda sampai tindak lanjutnya (Q44, Q49)", () => {
    const k = { status: "terbuka" as const, prioritas: "normal" as const, tenggatRespons: w("2026-12-21", "12:00"), tenggatSelesai: w("2026-12-22", "17:00"), tindakLanjut: null };
    assert.equal(eskalasi(k, w("2026-12-21", "10:00"), KAL), 0);
    assert.equal(eskalasi(k, w("2026-12-21", "11:00"), KAL), 1);
    assert.equal(eskalasi(k, w("2026-12-21", "12:01"), KAL), 2);
    assert.equal(eskalasi(k, w("2026-12-22", "12:00"), KAL), 2, "tepat satu hari kerja belum lebih");
    assert.equal(eskalasi(k, w("2026-12-22", "12:05"), KAL), 3);
    assert.equal(eskalasi(k, w("2026-12-21", "12:01"), KAL, 2), 4);
    const tunggu = { ...k, status: "menunggu" as const, tindakLanjut: w("2026-12-23", "17:00") };
    assert.equal(eskalasi(tunggu, w("2026-12-22", "16:00"), KAL), 0, "dijeda walau tenggat selesainya lewat");
    assert.equal(eskalasi(tunggu, w("2026-12-23", "08:30"), KAL), 1, "hari tindak lanjut = diingatkan");
    assert.equal(eskalasi(tunggu, w("2026-12-23", "17:01"), KAL), 2);
    assert.equal(eskalasi({ ...k, status: "selesai" }, w("2027-01-21", "12:00"), KAL), 0);
});

test("petugas: resmi per principal, lalu divisi, lalu antrean; pengganti hanya dalam masanya (Q40, Q41)", () => {
    const p = (x: Partial<Petugas>): Petugas => ({ divisi: "master", principal: "", userId: "umum", penggantiId: null, penggantiDari: null, penggantiSampai: null, ...x });
    const semua = [p({}), p({ principal: "Prinsipal A", userId: "a", penggantiId: "b", penggantiDari: "2026-12-21", penggantiSampai: "2026-12-23" })];
    assert.equal(petugasUntuk(semua, "master", "PRINSIPAL A", "2026-12-20"), "a");
    assert.equal(petugasUntuk(semua, "master", "PRINSIPAL A", "2026-12-23"), "b");
    assert.equal(petugasUntuk(semua, "master", "PRINSIPAL A", "2026-12-24"), "a", "kembali ke petugas asal");
    assert.equal(petugasUntuk(semua, "master", "PRINSIPAL Z", "2026-12-21"), "umum");
    assert.equal(petugasUntuk(semua, "order", "PRINSIPAL A", "2026-12-21"), null, "tanpa petugas = antrean divisi");
    assert.deepEqual([...menggantikan(semua, "master", "b", "2026-12-22")], ["a"]);
    assert.equal(menggantikan(semua, "master", "b", "2026-12-24").size, 0);
});

test("siapa boleh apa: divisi, penanggung jawab, kepala bagian; pembuat permintaan tidak memutus miliknya sendiri", () => {
    const orang = (id: string, ...izin: string[]): Aktor => ({ id, nama: id, punya: (x) => izin.includes(x) });
    const k = (x: Partial<KasusAksi> = {}): KasusAksi => ({ status: "dikerjakan", divisi: "master", picId: "m1", picNama: "M1", serah: null, bantuan: [], ...x });
    const M = izinDivisi("master"), O = izinDivisi("order"), m1 = orang("m1", M), m2 = orang("m2", M), o1 = orang("o1", O), bos = orang("bos", IZIN_ATUR);
    const boleh = (x: KasusAksi, a: Aktor, ganti?: Set<string>) => AKSI_SAH.filter((aksi) => periksaAksi(x, aksi, a, ganti) === null);
    assert.deepEqual(boleh(k(), o1), [], "divisi lain tidak melihat");
    assert.deepEqual(boleh(k(), m1), ["catatan", "minta_bantuan", "serahkan", "tunggu"]);
    assert.deepEqual(boleh(k(), m2), ["catatan"]);
    assert.deepEqual(boleh(k({ status: "terbuka", picId: null }), m2), ["ambil", "catatan"]);
    assert.deepEqual(boleh(k({ status: "terbuka" }), m2), ["catatan"], "milik petugas resmi");
    assert.deepEqual(boleh(k({ status: "terbuka" }), m2, new Set(["m1"])), ["ambil", "catatan"], "pengganti yang sedang bertugas");
    assert.deepEqual(boleh(k({ status: "menunggu" }), m1), ["catatan", "minta_bantuan", "serahkan", "lanjut"]);
    assert.deepEqual(boleh(k({ status: "selesai" }), bos), ["catatan", "batal_kecuali"]);
    assert.ok(boleh(k(), bos).includes("kecualikan"));
    assert.ok(!boleh(k(), orang("m1", M, IZIN_ATUR)).includes("kecualikan"), "penanggung jawab tidak mengecualikan dokumennya sendiri");
    const serah = { divisi: "order" as const, alasan: "harga", oleh: "m1", nama: "M1", pada: "" };
    assert.deepEqual(boleh(k({ serah }), o1), ["catatan", "terima_serah", "tolak_serah"]);
    assert.equal(periksaAksi(k({ serah }), "terima_serah", orang("m1", M, O))?.status, 403);
    assert.deepEqual([m1, bos, m2].map((a) => boleh(k({ serah }), a).includes("tarik_serah")), [true, true, false], "yang menyerahkan atau kepala bagian bisa menariknya");
    assert.equal(periksaAksi(k({ serah }), "serahkan", m1)?.status, 409);
    const minta = [{ divisi: "order" as const, status: "diminta", pemintaId: "m1" }];
    assert.deepEqual(boleh(k({ bantuan: minta }), o1), ["catatan", "jawab_bantuan"]);
    assert.equal(periksaAksi(k({ bantuan: minta }), "jawab_bantuan", orang("m1", M, O))?.status, 403);
});

test("order tertahan: 100 SO karena satu kode = satu kasus dengan 100 dokumen; SO lain tidak ikut (Q38)", () => {
    const seratus = Array.from({ length: 100 }, (_, i) => [barisUji({ soNo: `SO-${i}`, productCode: "P-BARU", itemCode: null }), barisUji({ soNo: `SO-${i}`, productCode: "P-BARU", itemCode: null, unit: "PCS" })]).flat();
    const m = kelompokOrder([...seratus, barisUji({ soNo: "SO-X", customerCode: "OUT-9", customerNo: null })], () => peta);
    assert.deepEqual(m.map((x) => [x.kunci, x.divisi, x.dokumen.length]), [["mapping|PRINSIPAL A|item|P-BARU", "master", 100], ["mapping|PRINSIPAL A|customer|OUT-9", "master", 1]]);
    assert.equal(prioritasMasalah(m[0].dasar, m[0].dokumen.length), "tinggi");
    assert.equal(prioritasMasalah("kritis", 100), "kritis");
    assert.equal(prioritasMasalah("rendah", 700), "rendah", "perapian data tidak naik karena banyak");
});

test("order tertahan: sebab dibaca dari temuan validasi yang asli; akibatnya tidak jadi kasus sendiri", () => {
    const jadi = (x: Parameters<typeof barisUji>[0]) => kelompokOrder([barisUji(x)], () => peta).map((m) => `${m.kunci.split("|")[0]}:${m.divisi}`);
    assert.deepEqual(jadi({ itemCode: null }), ["validasi:order"], "kodenya sudah dipetakan sesudah validasi");
    assert.deepEqual(jadi({ itemExists: false }), ["master:master"]);
    assert.deepEqual(jadi({ customerExists: false }), ["master:master"]);
    const kini = { ...peta, pelangganAccurate: new Set(["C-1"]) };
    assert.deepEqual(kelompokOrder([barisUji({ customerExists: false, expectedPrice: 900 })], () => kini).map((m) => m.kunci), ["validasi|b1"], "pelanggannya sudah ada di master sesudah validasi");
    assert.deepEqual(jadi({ expectedPrice: 900 }), ["harga:order"]);
    assert.deepEqual(jadi({ expectedPrice: null }), ["harga:order"]);
    assert.deepEqual(jadi({ knownUnits: ["KRT"] }), ["harga:order"]);
    assert.deepEqual(jadi({ discounts: [{ position: 4, percent: 5 }] }), ["promo:promo"]);
    assert.deepEqual(jadi({ expectedPrice: 900, discounts: [{ position: 4, percent: 5 }] }), ["harga:order", "promo:promo"], "dua sebab = dua kasus untuk SO yang sama");
    assert.deepEqual(jadi({ reportChannel: "General Trade", outletChannel: "MT", discounts: [{ position: 1, percent: 3 }], reportDiscount: 30 }), ["kanal:master"]);
});

test("sumber lain dikumpulkan per kejadian", () => {
    const lunas = kelompokPelunasan([["a", "21/12/2026"], ["b", "21/12/2026"], ["c", "22/12/2026"]].map(([ref, transDate]) => ({ ref, transDate, customerNo: "C-1", invoiceNo: `INV-${ref}`, databaseId: "1", amount: 1000 })));
    assert.deepEqual(lunas.map((m) => [m.dokumen.length, m.dasar, m.divisi]), [[2, "kritis", "incaso"], [1, "kritis", "incaso"]]);
    const f = kelompokFaktur([{ orderId: "PRINSIPAL-A:SO-1", customerNo: "C-1", state: "unknown", lastError: "" }, { orderId: "PRINSIPAL-A:SO-2", customerNo: "C-2", state: "rejected", lastError: "Stok kurang" }]);
    assert.deepEqual(f.map((m) => [m.principal, m.dasar, m.dokumen[0].label]), [["PRINSIPAL A", "kritis", "SO-1 · C-1"], ["PRINSIPAL A", "tinggi", "SO-2 · C-2"]]);
    const kasir = kelompokKasir([1, 2].map((n) => ({ nomor: `KASUS-2026-0000${n}`, tanggal: "2026-12-21", jenis: "posting_terlambat", pic: "incaso" as const, orang: `S-${n}`, nominal: "1000.00" })));
    assert.deepEqual(kasir.map((m) => [m.judul, m.dokumen.length]), [["Setoran belum diposting 21/12/2026", 2]]);
    const rute = { custName: "TOKO A", principle: "PRINSIPAL A", karyawan: "aktif" as const };
    const r = kelompokRute([{ ...rute, salesCode: "S-1", custCode: "C-1", pelanggan: { status: "tidak_ada" } }, { ...rute, salesCode: "S-2", custCode: "C-1", pelanggan: { status: "tidak_ada" } },
        { ...rute, salesCode: "S-1", custCode: "C-2", pelanggan: { status: "cocok" } }, { ...rute, salesCode: "S-3", custCode: "C-3", pelanggan: null, karyawan: "nonaktif" }]);
    assert.deepEqual(r.map((m) => [m.kunci, m.dokumen.length]), [["toko|PRINSIPAL A|tidak_ada", 1], ["sales|S-3", 1]]);
    assert.equal(r[0].dokumen[0].rincian, "Rute S-1. Rute S-2.");
    const t = kelompokTanpaFaktur(["C-1", "C-2"].map((custCode) => ({ principle: "PRINSIPAL A", salesCode: "S-1", sales: "SALES A", sumberOrder: "accapi" as const, custCode, namaToko: "TOKO", tanggal: "2026-12-21", nomorOrder: null })));
    assert.deepEqual(t.map((m) => [m.judul, m.dokumen.length]), [["Order PRINSIPAL A tanggal 21/12/2026 belum ada fakturnya", 2]]);
});

test("order tanpa faktur: toko di luar JKS dan faktur susulan ikut dicocokkan; yang masih ditunggu bukan masalah dan bukan beres", () => {
    const o = (tanggal: string, x: Partial<OrderKunjungan> = {}): OrderKunjungan => ({ principle: "PRINSIPAL A", salesCode: "S-1", sales: "SALES A", sumberOrder: "accapi", custCode: "C-1", namaToko: "TOKO", tanggal, nomorOrder: null, ...x });
    const f = (tanggal: string, customerNo = "C-1", salesCode = "S-1") => ({ tanggal, customerNo, salesCode });
    const nilai = (order: OrderKunjungan[], faktur: ReturnType<typeof f>[], insiden: Parameters<typeof orderBelumBerfaktur>[2] = []) => { const h = orderBelumBerfaktur(order, faktur, insiden, "2026-12-21"); return [h.telat.map((x) => x.tanggal), [...h.ditunggu].map((r) => r.split("|")[0])]; };
    assert.deepEqual(nilai([o("2026-12-18"), o("2026-12-21")], []), [["2026-12-18"], ["2026-12-21"]], "hari ini masih ditunggu");
    assert.deepEqual(nilai([o("2026-12-18")], [f("2026-12-18", "C-1-HZ")]), [[], []], "akhiran divisi di kode faktur");
    assert.deepEqual(nilai([o("2026-12-18")], [f("2026-12-18", "C-1", "")]), [[], []], "faktur tanpa Sales terpetakan");
    assert.deepEqual(nilai([o("2026-12-18")], [f("2026-12-18", "C-1", "S-2"), f("2026-12-18", "C-2"), f("2026-12-17")]), [["2026-12-18"], []], "Sales lain, toko lain, atau sebelum ordernya");
    assert.deepEqual(nilai([o("2026-12-14")], [f("2026-12-16")]), [[], []], "faktur susulan menutupnya");
    assert.deepEqual(nilai([o("2026-12-14"), o("2026-12-16")], [f("2026-12-16")]), [["2026-12-14"], []], "faktur sesudah order berikutnya milik order berikutnya");
    const mati = (ditutupPada: string | null) => [{ id: 1, jenis: "accurate" as const, mulai: "2026-12-18T01:00:00Z", pulih: "2026-12-18T09:00:00Z", ditutupPada }];
    assert.deepEqual(nilai([o("2026-12-18")], [], mati(null)), [[], ["2026-12-18"]], "gangguannya belum ditutup");
    assert.deepEqual(nilai([o("2026-12-17")], [], mati("2026-12-19T01:00:00Z")), [["2026-12-17"], []], "di luar hari gangguan");
});

test("hambatan: dihitung per pasangan bagian, yang masih menunggu paling banyak di atas (Q763)", () => {
    const t = (kasusId: number, ke: "order" | "luar", menit: number, buka = false) => ({ kasusId, nomor: `KA-${kasusId}`, selesai: !buka, dari: "master" as const, ke, menit, buka });
    assert.deepEqual(susunHambatan([]), []);
    assert.deepEqual(susunHambatan([t(1, "order", 60), t(1, "order", 180), t(2, "order", 30), t(3, "luar", 20, true)]).map((h) => [h.ke, h.kasus, h.buka, h.rataTeks, h.lama.nomor, h.lama.teks, h.lama.selesai]),
        [["luar", 1, 1, "20 menit", "KA-3", "20 menit", false], ["order", 2, 0, "1 jam kerja", "KA-1", "3 jam kerja", true]]);
});

test("sapuan: ulang = tidak ada perubahan; sebagian beres = tetap terbuka; kambuh = dibuka lagi; yang dikecualikan diam (Q38, Q53)", () => {
    const m = (refs: string[], x: Partial<Masalah> = {}): Masalah => ({ kunci: "k", judul: "j", divisi: "master", principal: "", dasar: "normal", dokumen: refs.map((ref) => ({ ref, label: ref, rincian: "", tautan: null })), ...x });
    const ada = (dok: Record<string, "bermasalah" | "beres" | "dikecualikan">, x: Partial<KasusAda> = {}): KasusAda => ({ id: 1, kunci: "k", status: "dikerjakan", prioritas: "normal", prioritasManual: false, dokumen: new Map(Object.entries(dok)), ...x });
    const satu = (k: KasusAda, masalah: Masalah[]) => { const r = rencanaSapuan([k], masalah); assert.equal(r.baru.length, 0); return r.ubah.map((u) => [u.tambah.length, u.kambuh.length, u.beres.length, u.sisa, u.jadi, u.prioritas]); };
    assert.equal(rencanaSapuan([], [m(["a"]), m([], { kunci: "kosong" })]).baru.length, 1);
    assert.deepEqual(satu(ada({ a: "bermasalah", b: "bermasalah" }), [m(["a", "b"])]), []);
    assert.deepEqual(satu(ada({ a: "bermasalah", b: "bermasalah" }), [m(["b"])]), [[0, 0, 1, 1, "tetap", "normal"]]);
    assert.deepEqual(satu(ada({ a: "bermasalah", b: "bermasalah" }), []), [[0, 0, 2, 0, "selesai", "normal"]]);
    assert.deepEqual(satu(ada({ a: "beres" }, { status: "selesai", prioritas: "tinggi" }), [m(["a", "c"])]), [[1, 1, 0, 2, "dibuka_lagi", "normal"]]);
    assert.deepEqual(satu(ada({ a: "dikecualikan" }, { status: "selesai" }), [m(["a"])]), [], "yang dikecualikan tidak membuka kasus lagi");
    assert.deepEqual(satu(ada({ a: "bermasalah", b: "dikecualikan" }), [m(["b"])]), [[0, 0, 1, 0, "selesai", "normal"]]);
    assert.deepEqual(rencanaSapuan([ada({ a: "bermasalah", b: "bermasalah" })], [], (ref) => ref === "b").ubah.map((u) => [u.beres, u.sisa, u.jadi]), [[["b"], 1, "tetap"]], "yang tidak terjangkau tidak dianggap beres");
    const banyak = Array.from({ length: 12 }, (_, i) => `d${i}`);
    assert.deepEqual(satu(ada({ d0: "bermasalah" }), [m(banyak)]), [[11, 0, 0, 12, "tetap", "tinggi"]]);
    assert.deepEqual(satu(ada({ d0: "bermasalah" }, { prioritas: "rendah", prioritasManual: true }), [m(banyak)]), [[11, 0, 0, 12, "tetap", "rendah"]], "prioritas pilihan kepala bagian tidak ditimpa");
});
