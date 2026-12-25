/* Uji murni bantuan menjawab keberatan toko (owner Q61): jumlah hanya dari stok yang sudah diisi, promo hanya dari Aturan Promo, pesan tanpa janji, dan penulis materi tidak mengesahkan sendiri. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { NO_ORDER_REASONS } from "../form-kontrol/constants.ts";
import type { BarangStok } from "../form-kontrol/saran-stok.ts";
import { faktaKeberatan, jelaskan } from "../super-ai/jelaskan.ts";
import { KEBERATAN, KODE_KEBERATAN, buatPesan, dariAlasan, periksaPutusan, susunJawaban, uraiMateri, type Bahan } from "./aturan.ts";

const KRT = { nama: "KRT", isi: 12 };
const barang = (kode: string, x: Partial<BarangStok> = {}): BarangStok => ({ kode, nama: `BARANG ${kode}`, satuan: [{ nama: "PCS", isi: 1 }, KRT], pesan: KRT, harian: 2, terakhirBeli: "2026-12-10", utama: true, tanda: [], harga: 1000, stokGudang: 500, perjalanan: 0, stok: null, ...x });
const PROMO = { surat: "SP-1", label: "Potongan 5%", sampai: "2026-12-31", barang: 1, poPertama: false, syarat: ["Beli 3 karton."], lain: 0 };
const bahan = (x: Partial<Bahan> = {}): Bahan => ({ barang: [barang("A"), barang("B")], stok: { A: 4, B: 200 }, jarak: 7, program: [], promo: [PROMO], ...x });
const isi = (j: { data: string[] }) => j.data.join(" ");

test("alasan tidak order yang artinya sama langsung membuka keberatannya", () => {
    assert.equal(dariAlasan("R01"), "stok"); assert.equal(dariAlasan("R05"), "belum_kenal"); assert.equal(dariAlasan("R15"), null); assert.equal(dariAlasan(""), null);
    const ada = new Set<string>(NO_ORDER_REASONS.map((r) => r.reasonCode));
    for (const k of KODE_KEBERATAN) for (const r of KEBERATAN[k].alasan) assert.ok(ada.has(r), r);
});
test("yang ditawarkan hanya barang yang habis sebelum kunjungan berikutnya, nilainya sama dengan daftarnya", () => {
    const j = susunJawaban("stok", bahan());
    assert.match(isi(j), /1 dari 2 barang yang bisa dihitung masih cukup sampai kunjungan berikutnya \(7 hari lagi\)\. Habis sebelum .*BARANG A \(sekitar 2 hari\).*Paling lama habis: BARANG B \(sekitar 100 hari\)/);
    assert.deepEqual(j.tawaran?.jumlah, { A: 24 }); assert.equal(j.tawaran?.nilai, 24_000);
});
test("stok belum diisi: tidak ada jumlah yang ditebak", () => {
    for (const k of KODE_KEBERATAN) { const j = susunJawaban(k, bahan({ stok: { A: null, B: null } })); assert.equal(j.tawaran, null, k); }
    assert.match(isi(susunJawaban("tunggu_habis", bahan({ stok: {} }))), /Stok toko belum diisi/);
});
test("semua cukup atau belum diketahui: tidak memaksa order dan tidak mengaku cukup tanpa data", () => {
    const cukup = susunJawaban("tunggu_habis", bahan({ stok: { A: 100, B: 100 } }));
    assert.match(isi(cukup), /Semua barang yang dicek masih cukup.*Tidak perlu memaksa/); assert.equal(cukup.tawaran, null);
    const gelap = susunJawaban("belum_ada_uang", bahan({ barang: [barang("A", { harian: 0 })], stok: { A: 3 } }));
    assert.match(isi(gelap), /1 barang belum diketahui/); assert.doesNotMatch(isi(gelap), /cukup/);
    const campur = susunJawaban("tunggu_habis", bahan({ barang: [barang("A"), barang("B", { harian: 0 })], stok: { A: 100, B: 5 } })); assert.match(isi(campur), /^1 dari 1 barang .*1 barang belum diketahui/); assert.doesNotMatch(isi(campur), /Tidak perlu memaksa/);
    const belumPernah = susunJawaban("stok", bahan({ barang: [barang("A", { harian: 0, terakhirBeli: "", tanda: ["item_super"] }), barang("B")], stok: { A: 0, B: 200 } })); assert.doesNotMatch(isi(belumPernah), /\(kosong\)|Habis sebelum/);
    for (const kode of ["stok", "tunggu_habis", "belum_ada_uang", "kurang_laku"] as const) assert.deepEqual(susunJawaban(kode, bahan({ barang: [barang("A", { utama: false, harian: 0, terakhirBeli: "", tanda: ["item_super"] })], stok: { A: 0 } })), { data: ["1 barang diisi kosong, tetapi tidak ada pembeliannya dalam 200 hari terakhir."], tawaran: null });
    const kosong = susunJawaban("tunggu_habis", bahan({ barang: [barang("A"), barang("B", { harian: 0 })], stok: { A: 100, B: 0 } }));
    assert.match(isi(kosong), /BARANG B \(kosong\)/); assert.doesNotMatch(isi(kosong), /Tidak perlu memaksa/);
    const salahKetik = susunJawaban("tunggu_habis", bahan({ stok: { A: Number.NaN, B: Number.NaN } })); assert.deepEqual(salahKetik.data, ["Stok toko belum diisi, jadi jumlah yang cocok ditawarkan belum bisa dihitung."]);
    assert.match(isi(susunJawaban("stok", bahan({ stok: { A: 1, B: 200 } }))), /BARANG A \(kurang dari 1 hari\)/);
    const jalan = susunJawaban("tunggu_habis", bahan({ barang: [barang("A", { perjalanan: 60 })], stok: { A: 0 } })); assert.match(isi(jalan), /Semua barang .*termasuk kiriman yang sedang jalan/); assert.equal(jalan.tawaran, null);
    const tanpaHarga = susunJawaban("belum_ada_uang", bahan({ barang: [barang("A", { harga: null })] })); assert.match(isi(tanpaHarga), /1 barang, harganya belum lengkap\./); assert.doesNotMatch(isi(tanpaHarga), /Rp/);
});
test("promo: yang belum terbaca tidak disebut tidak ada, dan keduanya melarang janji", () => {
    assert.match(isi(susunJawaban("promo_lain", bahan({ promo: null }))), /belum terbaca\. Jangan menjanjikan/);
    assert.match(isi(susunJawaban("promo_lain", bahan({ promo: [] }))), /Belum ada promo untuk toko ini di Aturan Promo\. Tanyakan ke kantor/);
    assert.match(isi(susunJawaban("promo_lain", bahan({ promo: [], barang: [], stok: {} }))), /belum terbaca/);
    const luring = { program: [{ nama: "PRG", kode: ["A"], ambang: 48, manfaat: "Diskon 5%" }], stok: { A: 4, B: null } };
    assert.match(isi(susunJawaban("promo_lain", bahan(luring))), /Tambah .* untuk mendapat Diskon 5%/);
    const belumBaca = susunJawaban("promo_lain", bahan({ ...luring, promo: null })); assert.doesNotMatch(isi(belumBaca) + belumBaca.tawaran?.alasan, /Tambah|Diskon|syarat promonya/);
    const ngawur = susunJawaban("promo_lain", bahan({ stok: { A: Number.NaN, B: null }, program: [{ nama: "PRG", kode: ["A"], ambang: 24, manfaat: "Diskon 5%" }] })); assert.doesNotMatch(isi(ngawur), /NaN|Tambah/); assert.equal(ngawur.tawaran, null);
    assert.match(isi(susunJawaban("promo_lain", bahan({ promo: [], barang: [barang("A", { tanda: ["promo"] })] }))), /Ada potongan lain di Aturan Promo.*Pastikan syaratnya ke kantor/);
    assert.match(isi(susunJawaban("mahal", bahan())), /BARANG A: Rp 1\.000 per PCS, Rp 12\.000 per KRT isi 12\..*Promo yang berlaku: Potongan 5%: Beli 3 karton, sampai 31\/12\/2026\./);
});
test("belum membeli dalam riwayat yang dibaca: menyebut barang yang laku di toko sejenis saja", () => {
    const j = susunJawaban("belum_kenal", bahan({ barang: [barang("A", { terakhirBeli: "", tanda: ["item_super"] }), barang("B", { terakhirBeli: "" })] }));
    assert.match(isi(j), /Tidak ada pembelian barang principal ini dalam 200 hari terakhir.*jenis toko yang sama: BARANG A\./); assert.doesNotMatch(isi(j), /BARANG B/);
});
test("pesan: jumlah, harga daftar, promo sah, dan catatan harga; total hilang bila ada barang tanpa harga", () => {
    const d = bahan(), t = susunJawaban("stok", d).tawaran, x = { salesName: "SALES CONTOH", custName: "TOKO CONTOH", barang: d.barang, promo: d.promo };
    const p = buatPesan({ ...x, tawaran: t });
    assert.match(p, /- BARANG A: 2 KRT, Rp 24\.000\nPerkiraan total: Rp 24\.000\n\nPromo yang berlaku untuk barang tertentu:\n- Potongan 5%/); assert.match(p, /dipastikan lagi saat order diproses\.$/); assert.doesNotMatch(p, /BARANG B|\u00a0/);
    const tanpa = bahan({ barang: [barang("A", { harga: null })] }); assert.doesNotMatch(buatPesan({ ...x, barang: tanpa.barang, tawaran: susunJawaban("stok", tanpa).tawaran, promo: null }), /total|Promo yang/);
});
test("SuPer AI: klaim mutu atau promo dibuang, namanya disamarkan, dan tanpa AI tetap ada jawabannya", async () => {
    const f = faktaKeberatan("stok", [barang("A", { stok: 4 })], 7), untuk = { fitur: "saran", keahlian: "saran_order", pemakai: { id: "u", peran: "Sales" } } as const;
    let kirim = ""; const jawab = (isi: string) => ({ kunci: "k", pintu: { tahan: async () => null, catat: async () => {} }, ambil: (async (_u: string, o: RequestInit) => { kirim = String(o.body); return new Response(JSON.stringify({ choices: [{ message: { content: isi } }] })); }) as unknown as typeof fetch });
    assert.deepEqual(await jelaskan(f, untuk, jawab('{"poin":["B1 kualitasnya terbaik."]}')), { sumber: "aturan", poin: f.cadangan });
    for (const klaim of ["B1 lebih hemat.", "B1 best seller di sini.", "Ada diskon untuk B1."]) assert.equal((await jelaskan(f, untuk, jawab(JSON.stringify({ poin: [klaim] })))).sumber, "aturan", klaim);
    assert.deepEqual(await jelaskan(f, untuk, jawab('{"poin":["Tunjukkan bahwa B1 cukup 2 hari."]}')), { sumber: "ai", poin: ["Tunjukkan bahwa BARANG A cukup 2 hari."] });
    assert.doesNotMatch(kirim, /BARANG A|1000/); assert.equal(f.cadangan[0], KEBERATAN.stok.tanya); assert.deepEqual(faktaKeberatan("belum_kenal", [], 7).cadangan, [KEBERATAN.belum_kenal.tanya]);
});

const BARU = { id: "11111111-2222-4333-8444-555555555551", principal: "principal satu", keberatan: ["mahal", "ngawur"], judul: "Isi lebih banyak", isi: "Satu bungkus isinya 90 gram menurut brosur.", sumber: "Brosur Desember", dari: "2026-12-01", sampai: "" };
test("isian materi: yang tidak dikenal dibuang, sumber dan masa wajib benar", () => {
    const u = uraiMateri(BARU); assert.ok("isi" in u); assert.deepEqual([u.isi.principal, u.isi.keberatan, u.isi.sampai, u.isi.mengganti], ["PRINCIPAL SATU", ["mahal"], null, null]);
    for (const [x, pesan] of [[{ keberatan: ["ngawur"] }, /keberatan/], [{ sumber: "" }, /sumber/], [{ dari: "2026-02-30" }, /mulai/], [{ sampai: "2026-11-01" }, /lebih awal/], [{ sampai: "besok" }, /tidak terbaca/], [{ isi: "pendek" }, /isinya/], [{ mengganti: "x" }, /tidak terbaca/]] as const) {
        const h = uraiMateri({ ...BARU, ...x }); assert.ok("error" in h && pesan.test(h.error), JSON.stringify(x)); }
});
test("putusan materi: bukan penulisnya, beralasan, dan hanya dari status yang dilihat", () => {
    const m = { status: "menunggu" as const, dibuatId: "a" }, sah = { id: "b", sahkan: true }, penulis = { id: "a", sahkan: true };
    assert.equal(periksaPutusan(m, "sahkan", "", sah, "menunggu"), null);
    assert.equal(periksaPutusan(m, "sahkan", "", penulis, "menunggu")?.status, 403);
    assert.equal(periksaPutusan(m, "tolak", "", sah, "menunggu")?.status, 400);
    assert.equal(periksaPutusan(m, "cabut", "salah tulis", { id: "a", sahkan: false }, "menunggu"), null);
    assert.equal(periksaPutusan(m, "cabut", "salah tulis", { id: "c", sahkan: false }, "menunggu")?.status, 403);
    assert.equal(periksaPutusan({ ...m, status: "berlaku" }, "cabut", "sudah lama", { id: "a", sahkan: false }, "berlaku")?.status, 403);
    assert.equal(periksaPutusan({ ...m, status: "berlaku" }, "sahkan", "", sah, "menunggu")?.status, 409);
    assert.equal(periksaPutusan({ ...m, status: "dicabut" }, "cabut", "sudah lama", sah, "dicabut")?.status, 409);
});
