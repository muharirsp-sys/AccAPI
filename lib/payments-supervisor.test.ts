/*
 * Tujuan: Self-check pendamping Pembayaran & SPPD: kelompok principal+tanggal bayar pabrik ditawarkan (bukan yang sudah terpilih), kurang 1 isian,
 *         selisih WIN (tanpa WIN = bukan selisih), invoice kembar (teks bukan nomor & invoice dipecah = diam; WIN sama/total/jauh = sebab), keranjang (tanggal lampau → hari ini, potongan 0 padahal selisih
 *         negatif, TRF tanpa rekening = blokir, DF/VA), Format SPPD (unmatched = blokir), surat A4 (tanggal Indonesia, jatuh tempo
 *         dijepit akhir bulan, tanpa huruf besar; nama bank/penerima namaSurat) dan perkiraan halaman = hasil Word 16 (1/3 penerima = 1 lembar, 15 @7 = 4 lembar).
 * Caller: npm test
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { namaSurat, perkiraanHalaman, saranFormatSppd, saranKeranjang, saranRekaman, suratSppd, tambahBulan, tanggalSurat } from "@/lib/payments-supervisor";
import type { Rekaman } from "@/lib/payments-ui";

const R = (id: string, p: Partial<Rekaman> = {}): Rekaman => ({
    record_id: id, tipe_pengajuan: "LPB", no_lpb: id, tgl_setor: "2026-11-02", principle: "PT A", tgl_invoice: "2026-11-01", jt_invoice: "2026-12-01", tgl_pembayaran: "2026-12-01",
    invoice_no: `INV-${id}`, nilai_invoice: "1.000.000", locked_reason: "", ...p,
});

test("Rekaman: kelompok principal+tanggal bayar pabrik, kurang 1 isian, selisih WIN, invoice kembar; urut blokir → periksa → cepat", () => {
    const rows = [
        R("L1"), R("L2"), R("L3", { tgl_pembayaran: "2026-12-15" }),
        R("L8", { jt_invoice: "2026-12-15" }), // JT invoice beda tidak memecah kelompok; yang menentukan tanggal bayar pabrik
        R("L9", { tgl_pembayaran: "" }), // tanpa tanggal bayar pabrik: tidak ikut kelompok
        R("L4", { invoice_no: "" }), // kurang 1: No. invoice
        R("L5", { nilai_win: 900_000 }), // selisih −100.000
        R("L6", { nilai_win: 0 }), // WIN belum ada: bukan selisih
        R("L7", { invoice_no: "inv-l1" }), // kembar dengan L1 (huruf/spasi diabaikan)
    ];
    const s = saranRekaman(rows);
    const ids = s.map((x) => x.id);
    assert.deepEqual(ids.slice(0, 2).sort(), ["kembar:PT A|INV-L1", "selisih"]);
    const kelompok = s.find((x) => x.id === "kelompok:PT A|2026-12-01");
    assert.ok(kelompok?.aksi?.jenis === "pilih");
    assert.deepEqual(kelompok.aksi.jenis === "pilih" && kelompok.aksi.ids.sort(), ["L1", "L2", "L5", "L6", "L7", "L8"]);
    const selisih = s.find((x) => x.id === "selisih");
    assert.deepEqual(selisih?.aksi?.jenis === "sorot" && selisih.aksi.ids, ["L5"]);
    assert.match(s.find((x) => x.id === "hampir")!.isi, /L4 \(No\. invoice\)/);
    assert.equal(s.find((x) => x.id === "hampir")!.aksi?.jenis, "buka");
    // Kelompok yang sudah terpilih utuh tidak ditawarkan lagi.
    assert.equal(saranRekaman(rows, new Set(["L1", "L2", "L5", "L6", "L7", "L8"])).some((x) => x.id === "kelompok:PT A|2026-12-01"), false);
    // Terkunci/diajukan tidak ikut kelompok; kembar yang semuanya sudah ditransfer tidak diributkan.
    assert.equal(saranRekaman([R("A", { status_pembayaran: "Sudah Transfer" }), R("B", { status_pembayaran: "Sudah Transfer", invoice_no: "INV-A" })]).length, 0);
});

test("Invoice kembar (owner 10 Des 2026): teks bukan nomor & invoice dipecah ke beberapa LPB = diam; WIN sama / nilai = total / jauh = sebab spesifik", () => {
    const kembar = (rows: Rekaman[]) => saranRekaman(rows).filter((x) => x.id.startsWith("kembar:"));
    // Teks pengganti tanpa angka bukan nomor invoice.
    assert.deepEqual(kembar([R("A", { invoice_no: "BELUM ADA" }), R("B", { invoice_no: "belum  ada" }), R("C", { invoice_no: "BARANG TAD" }), R("D", { invoice_no: "BARANG TAD" })]), []);
    // Satu invoice, tiga LPB, tiap nilai invoice cocok dengan WIN-nya sendiri (beda pembulatan ≤ Rp 1.000 / 0,5%).
    assert.deepEqual(kembar([
        R("U1", { invoice_no: "1000273274", nilai_win: 159_635_423, nilai_invoice: 159_635_423 }),
        R("U2", { invoice_no: "1000273274", nilai_win: 1_228_051, nilai_invoice: 1_228_069 }),
        R("U3", { invoice_no: "1000273274", nilai_win: 13_266_152, nilai_invoice: 13_268_924 }),
    ]), []);
    // WIN sama persis di dua faktur; kembarannya sudah lunas di Accurate = merah.
    const ganda = kembar([R("P2", { invoice_no: "26/10/X/1", nilai_win: 244_674_006, nilai_invoice: 244_674_000 }),
        R("P7", { invoice_no: "26/10/X/1", nilai_win: 244_674_006, nilai_invoice: 244_674_000, accurate_status: "lunas" })]);
    assert.equal(ganda.length, 1);
    assert.equal(ganda[0].tingkat, "blokir");
    assert.match(ganda[0].judul, /2 LPB bernilai sama persis di Accurate \(Rp 244\.674\.006\)/);
    assert.match(ganda[0].isi, /P7 sudah lunas di Accurate\. Kemungkinan faktur ganda/);
    assert.deepEqual(ganda[0].aksi?.jenis === "sorot" && ganda[0].aksi.ids, ["P2", "P7"]);
    const gandaBuka = kembar([R("V1", { invoice_no: "111", nilai_win: 283_548_986, nilai_invoice: 283_549_668 }), R("V2", { invoice_no: "111", nilai_win: 283_548_986, nilai_invoice: 283_549_668 })]);
    assert.equal(gandaBuka[0].tingkat, "periksa");
    // Nilai invoice = total dua LPB (bagian LPB lain ikut terketik).
    const total = kembar([R("G30", { invoice_no: "9991624", nilai_win: 258_875_791, nilai_invoice: 266_146_560 }), R("G34", { invoice_no: "9991624", nilai_win: 7_269_517, nilai_invoice: 7_270_769 })]);
    assert.equal(total.length, 1);
    assert.match(total[0].judul, /Nilai invoice G30 = total invoice 9991624 untuk 2 LPB/);
    assert.match(total[0].isi, /Rp 7\.270\.769 adalah bagian G34/);
    assert.deepEqual(total[0].aksi, { jenis: "buka", id: "G30", label: "Buka G30" });
    // Nilai invoice jauh dari WIN-nya sendiri, bukan total.
    const jauh = kembar([R("F4", { invoice_no: "10008439", nilai_win: 1_850_148_394, nilai_invoice: 1_850_148_394 }), R("F18", { invoice_no: "10008439", nilai_win: 12_047_604, nilai_invoice: 32_405_234 })]);
    assert.match(jauh[0].judul, /Nilai invoice F18 jauh dari nilainya di Accurate/);
    assert.equal(jauh[0].aksi?.jenis, "buka");
    // Semuanya sudah lunas/dibayar: tidak ada yang bisa dikerjakan, tidak diributkan.
    assert.deepEqual(kembar([R("Z1", { invoice_no: "5", nilai_win: 9, accurate_status: "lunas" }), R("Z2", { invoice_no: "5", nilai_win: 9, accurate_status: "lunas" })]), []);
});

test("Pendamping: peringatan bisa ditandai sudah dicek (sidik data) & faktur yang hilang dari Accurate (owner 10 Des 2026)", () => {
    const kembar = [R("V1", { invoice_no: "111", nilai_win: 283_548_986, nilai_invoice: 283_549_668 }), R("V2", { invoice_no: "111", nilai_win: 283_548_986, nilai_invoice: 283_549_668 })];
    const s = saranRekaman(kembar).find((x) => x.id === "kembar:PT A|111")!;
    assert.deepEqual(s.dicek, { kunci: "kembar:PT A|111", sidik: "V1=283548986/283549668;V2=283548986/283549668" });
    // Sudah dicek dengan data sama = tidak tampil; nilai berubah (sidik beda) = tampil lagi.
    assert.equal(saranRekaman(kembar, new Set(), { [s.dicek!.kunci]: s.dicek!.sidik }).some((x) => x.id === s.id), false);
    const berubah = [kembar[0], { ...kembar[1], nilai_invoice: 283_549_000 }];
    assert.equal(saranRekaman(berubah, new Set(), { [s.dicek!.kunci]: s.dicek!.sidik }).some((x) => x.id === s.id), true);
    // Faktur yang dihapus di Accurate (tidak_ada) bukan kembaran lagi; gantinya saran "tidak ditemukan di Accurate" (bisa dicek juga).
    const hapus = [kembar[0], { ...kembar[1], accurate_status: "tidak_ada" as const }];
    const h = saranRekaman(hapus);
    assert.equal(h.some((x) => x.id.startsWith("kembar:")), false);
    const tidak = h.find((x) => x.id === "tidak-ada")!;
    assert.match(tidak.judul, /1 LPB terbuka tidak ditemukan di Accurate/);
    assert.deepEqual(tidak.dicek, { kunci: "tidak-ada", sidik: "V2" });
    assert.equal(saranRekaman(hapus, new Set(), { "tidak-ada": "V2" }).some((x) => x.id === "tidak-ada"), false);
    // Saran kerja biasa (selisih, kurang isian, kelompok) tidak punya "sudah dicek": selesai saat datanya dibereskan.
    assert.equal(saranRekaman([R("Z", { nilai_win: 900_000 })]).find((x) => x.id === "selisih")?.dicek, undefined);
});

test("Keranjang: tanggal lampau → 1-klik hari ini; potongan 0 + selisih negatif; TRF tanpa rekening = blokir; DF/VA diperiksa", () => {
    const s = saranKeranjang({
        tanggal: "2026-12-01", hariIni: "2026-12-09", panin: true,
        baris: [
            { group_key: "PT A||LPB", principle: "PT A", total: 500_000, gap: -750_000, potongan: 0, jenis: "TRF" },
            { group_key: "PT B||LPB", principle: "PT B", total: 100, gap: -500, potongan: 0, jenis: "DF" },
            { group_key: "PT C||LPB", principle: "PT C", total: 100, potongan: 0, jenis: "DF" },
        ],
        rekening: { "PT A": { cocok: true, kosong: true }, "PT B": { cocok: true, kosong: true }, "PT C": { cocok: true, kosong: false } },
    });
    assert.equal(s[0].id, "trf:PT A||LPB");
    assert.equal(s[0].tingkat, "blokir");
    assert.deepEqual(s.find((x) => x.id === "tanggal")?.aksi, { jenis: "tanggal", nilai: "2026-12-09", label: "Pakai hari ini (WITA)" });
    // Potongan diusulkan = selisih, dijepit ke nilai invoice; selisih < Rp 1.000 = pembulatan.
    const pot = s.find((x) => x.id === "potongan:PT A||LPB")?.aksi;
    // LPB: jenis potongan dipilih admin lewat dua tombol (akun Accurate berbeda), bukan ditebak.
    assert.deepEqual(pot, { jenis: "potongan", group: "PT A||LPB", nilai: 500_000, ke: "klaim", label: "Isi potongan klaim Rp 500.000" });
    assert.deepEqual(s.find((x) => x.id === "potongan:PT A||LPB")?.aksiLain, { jenis: "potongan", group: "PT A||LPB", nilai: 500_000, ke: "pembelian", label: "Isi potongan pembelian Rp 500.000" });
    const cbd = saranKeranjang({ tanggal: "2026-12-09", hariIni: "2026-12-09", panin: false, rekening: {}, baris: [{ group_key: "PT A||CBD", principle: "PT A", total: 10_000, gap: -2_000, potongan: 0, jenis: "TRF" }] })[0];
    assert.deepEqual([cbd.aksi, cbd.aksiLain], [{ jenis: "potongan", group: "PT A||CBD", nilai: 2_000, label: "Isi potongan Rp 2.000" }, undefined]);
    assert.equal(s.some((x) => x.id === "potongan:PT B||LPB"), false);
    assert.ok(s.some((x) => x.id === "dfva:PT B||LPB" && x.tingkat === "periksa"));
    assert.deepEqual(s.find((x) => x.id === "jenis:PT C||LPB")?.aksi, { jenis: "jenisBayar", group: "PT C||LPB", nilai: "TRF", label: "Ubah ke TRF" });
    // Non Panin / rekening belum dicek: tanpa saran rekening.
    assert.equal(saranKeranjang({ tanggal: "2026-12-09", hariIni: "2026-12-09", panin: false, baris: [{ group_key: "g", principle: "PT A", total: 1, potongan: 0, jenis: "TRF" }], rekening: { "PT A": { cocok: true, kosong: true } } }).length, 0);
});

test("Keranjang VA per transaksi: jenis selain VA = blokir + Ubah ke VA; VA tanpa nomor / berpotongan = blokir; VA lengkap = tenang", () => {
    const rek = { "PT F": { cocok: true, kosong: false, vaPerTransaksi: true } };
    const dasar = { tanggal: "2026-12-09", hariIni: "2026-12-09", panin: true, rekening: rek };
    const trf = saranKeranjang({ ...dasar, baris: [{ group_key: "F", principle: "PT F", total: 100, potongan: 0, jenis: "TRF" }] });
    assert.deepEqual(trf.map((x) => [x.id, x.tingkat]), [["vapt:F", "blokir"]]);
    assert.deepEqual(trf[0].aksi, { jenis: "jenisBayar", group: "F", nilai: "VA", label: "Ubah ke VA" });
    const kurang = saranKeranjang({ ...dasar, baris: [{ group_key: "F", principle: "PT F", total: 100, potongan: 5, jenis: "VA", vaKurang: 2 }] });
    assert.deepEqual(kurang.map((x) => x.id).sort(), ["va:F", "vapot:F"]);
    assert.deepEqual(kurang.find((x) => x.id === "vapot:F")?.aksi, { jenis: "potongan", group: "F", nilai: 0, label: "Kosongkan potongan" });
    assert.equal(saranKeranjang({ ...dasar, baris: [{ group_key: "F", principle: "PT F", total: 100, potongan: 0, jenis: "VA", vaKurang: 0 }] }).length, 0);
});

test("Format SPPD: tidak cocok = blokir + samakan nama; per halaman > daya muat halaman 1 = saran 6", () => {
    const s = saranFormatSppd({ matched: [], unmatched: ["PRINCIPLE C"], ambiguous: ["PT D"], empty_rekening: [{ principle: "PT E" }] }, 7);
    assert.deepEqual(s.map((x) => x.id), ["unmatched", "ambiguous", "kosong", "perHalaman"]);
    assert.deepEqual(s[0].aksi, { jenis: "samakan", nama: "PRINCIPLE C", label: "Samakan nama PRINCIPLE C" });
    assert.equal(saranFormatSppd({ matched: [{}], unmatched: [], ambiguous: [], empty_rekening: [] }, 6).length, 0);
});

test("Surat A4: tanggal Indonesia, jatuh tempo dijepit akhir bulan (tanpa huruf besar), halaman = hasil Word 16", () => {
    assert.equal(tanggalSurat("2026-12-09"), "9 Desember 2026");
    assert.equal(tambahBulan("2026-08-31", 6), "2027-02-28");
    assert.equal(tambahBulan("2026-11-30", 3), "2027-02-28");
    assert.equal(tambahBulan("2027-08-31", 6), "2028-02-29");
    const surat = suratSppd({
        tanggal: "2026-08-31", nomor: "032/SPA/PDSB/VIII/2026", jaminan: "2026-02-19", jatuhTempoBulan: 6, perHalaman: 7,
        penerima: Array.from({ length: 15 }, (_, i) => ({ bank: "BCA", rekening: "00123", penerima: `PT ${i}`, jumlah: 222_019_003 })),
    });
    assert.equal(surat.tanggal, "Makassar, 31 Agustus 2026");
    assert.equal(surat.jaminan, "19 Februari 2026");
    assert.equal(surat.jatuhTempo, "28 Februari 2027"); // owner 14 Des 2026: bukan "28 FEBRUARI 2027"
    assert.equal(surat.penerima[0].jumlahTeks, "Rp 222.019.003");
    // Word 16: 1–6 di hlm 1, 7 sendirian di hlm 2, 8–14 di hlm 3, 15 + penutup di hlm 4.
    assert.deepEqual(surat.penerima.map((p) => p.halaman), [1, 1, 1, 1, 1, 1, 2, 3, 3, 3, 3, 3, 3, 3, 4]);
    assert.equal(surat.halaman, 4);
    assert.equal(perkiraanHalaman(1, 7), 1);
    assert.equal(perkiraanHalaman(3, 7), 1);
    assert.equal(perkiraanHalaman(6, 7), 2); // halaman 1 penuh: penutup + tanda tangan pindah
});

test("Surat SPPD: nama bank & penerima dari master HURUF BESAR ditulis seperti contoh owner (14 Des 2026)", () => {
    const kasus: Array<[string, string]> = [
        ["BANK PERMATA", "Bank Permata"], ["PT FORISA NUSAPERSADA", "PT Forisa Nusapersada"], ["PT KINO INDONESIA TBK", "PT Kino Indonesia Tbk"],
        ["PT DOLPHIN FOOD & BEVERAGES INDUSTRY", "PT Dolphin Food & Beverages Industry"], ["BANK JPMORGAN CHASE", "Bank JPMorgan Chase"],
        ["PT URC INDONESIA", "PT URC Indonesia"], ["PT. FORISA NUSAPERSADA (GT)", "PT. Forisa Nusapersada (GT)"], ["DF", "DF"],
        // Sudah berhuruf campuran di master = dipakai apa adanya (owner bisa mengatur ejaan khusus).
        ["PT Principle A Nusantara", "PT Principle A Nusantara"], ["", ""],
    ];
    for (const [masuk, keluar] of kasus) assert.equal(namaSurat(masuk), keluar, masuk);
    const surat = suratSppd({ tanggal: "2026-12-15", nomor: "011/SPA/PDSB/XII/2026", jaminan: "2026-02-19", jatuhTempoBulan: 4, perHalaman: 7,
        penerima: [{ bank: "BANK PERMATA", rekening: "7310093015122601", penerima: "PT FORISA NUSAPERSADA", jumlah: 575_349_287 }] });
    assert.deepEqual([surat.penerima[0].bank, surat.penerima[0].penerima, surat.jatuhTempo], ["Bank Permata", "PT Forisa Nusapersada", "15 April 2027"]);
});

test("Saran CBD (owner 16 Des 2026): LPB bertanda CBD tanpa pasangan selalu ditawarkan — buka CBD principal yang sama, atau minta dicatat dulu", () => {
    const l = (id: string, principle: string, extra = {}) => ({ record_id: id, no_lpb: id, tipe_pengajuan: "LPB", principle, nilai_win: 1_000_000, accurate_status: "belum_lunas" as const, accurate_cbd: "CBD TGL 4/12/26", ...extra });
    const rows = [l("L1", "PT A"), l("L2", "PT A"), l("L3", "PT B"), l("L4", "PT A", { cbd_submission_id: "S1" }),
        { record_id: "C1", tipe_pengajuan: "CBD", principle: "pt a", submission_id: "S1", status_pembayaran: "Sudah Transfer" }];
    const [a, b] = saranRekaman(rows).filter((s) => s.id.startsWith("cbd:"));
    assert.match(a.judul, /2 LPB PT A bertanda CBD belum dihubungkan \(Rp 2\.000\.000\)/);
    assert.deepEqual([a.aksi, a.aksiLain], [{ jenis: "buka", id: "C1", label: "Buka CBD PT A" }, { jenis: "sorot", ids: ["L1", "L2"], label: "Tampilkan 2 LPB" }]);
    assert.match(b.isi, /belum tercatat di aplikasi/);
    // Terlanjur diajukan biasa sebelum ditandai: tetap diperingatkan, bukan hilang karena terkunci.
    const [c] = saranRekaman([l("L9", "PT C", { submission_id: "SX", status_pembayaran: "Belum Transfer", locked_reason: "sudah diajukan" })]).filter((s) => s.id.startsWith("cbd:"));
    assert.match(c.isi, /L9 terlanjur diajukan: minta Finance mengembalikannya dulu/);
    assert.equal(a.dicek, undefined, "saran CBD tidak boleh disembunyikan dengan 'sudah dicek'");
    assert.equal(saranRekaman(rows.map((r) => ({ ...r, cbd_submission_id: "S1" }))).filter((s) => s.id.startsWith("cbd:")).length, 0);
});
