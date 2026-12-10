/*
 * Tujuan: Self-check pendamping Pembayaran & SPPD: kelompok principal+JT ditawarkan (bukan yang sudah terpilih), kurang 1 isian,
 *         selisih WIN (tanpa WIN = bukan selisih), invoice kembar, keranjang (tanggal lampau → hari ini, potongan 0 padahal selisih
 *         negatif, TRF tanpa rekening = blokir, DF/VA), Format SPPD (unmatched = blokir), surat A4 (tanggal Indonesia, jatuh tempo
 *         huruf besar dijepit akhir bulan) dan perkiraan halaman = hasil Word 16 (1/3 penerima = 1 lembar, 15 @7 = 4 lembar).
 * Caller: npm test
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { perkiraanHalaman, saranFormatSppd, saranKeranjang, saranRekaman, suratSppd, tambahBulan, tanggalSurat } from "@/lib/payments-supervisor";
import type { Rekaman } from "@/lib/payments-ui";

const R = (id: string, p: Partial<Rekaman> = {}): Rekaman => ({
    record_id: id, tipe_pengajuan: "LPB", no_lpb: id, tgl_setor: "2026-11-02", principle: "PT A", tgl_invoice: "2026-11-01", jt_invoice: "2026-12-01",
    invoice_no: `INV-${id}`, nilai_invoice: "1.000.000", locked_reason: "", ...p,
});

test("Rekaman: kelompok principal+JT, kurang 1 isian, selisih WIN, invoice kembar; urut blokir → periksa → cepat", () => {
    const rows = [
        R("L1"), R("L2"), R("L3", { jt_invoice: "2026-12-15" }),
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
    assert.deepEqual(kelompok.aksi.jenis === "pilih" && kelompok.aksi.ids.sort(), ["L1", "L2", "L5", "L6", "L7"]);
    const selisih = s.find((x) => x.id === "selisih");
    assert.deepEqual(selisih?.aksi?.jenis === "sorot" && selisih.aksi.ids, ["L5"]);
    assert.match(s.find((x) => x.id === "hampir")!.isi, /L4 \(No\. invoice\)/);
    assert.equal(s.find((x) => x.id === "hampir")!.aksi?.jenis, "buka");
    // Kelompok yang sudah terpilih utuh tidak ditawarkan lagi.
    assert.equal(saranRekaman(rows, new Set(["L1", "L2", "L5", "L6", "L7"])).some((x) => x.id === "kelompok:PT A|2026-12-01"), false);
    // Terkunci/diajukan tidak ikut kelompok; kembar yang semuanya sudah ditransfer tidak diributkan.
    assert.equal(saranRekaman([R("A", { status_pembayaran: "Sudah Transfer" }), R("B", { status_pembayaran: "Sudah Transfer", invoice_no: "INV-A" })]).length, 0);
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
    assert.ok(pot?.jenis === "potongan" && pot.nilai === 500_000);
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

test("Surat A4: tanggal Indonesia, jatuh tempo dijepit akhir bulan & huruf besar, halaman = hasil Word 16", () => {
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
    assert.equal(surat.jatuhTempo, "28 FEBRUARI 2027");
    assert.equal(surat.penerima[0].jumlahTeks, "Rp 222.019.003");
    // Word 16: 1–6 di hlm 1, 7 sendirian di hlm 2, 8–14 di hlm 3, 15 + penutup di hlm 4.
    assert.deepEqual(surat.penerima.map((p) => p.halaman), [1, 1, 1, 1, 1, 1, 2, 3, 3, 3, 3, 3, 3, 3, 4]);
    assert.equal(surat.halaman, 4);
    assert.equal(perkiraanHalaman(1, 7), 1);
    assert.equal(perkiraanHalaman(3, 7), 1);
    assert.equal(perkiraanHalaman(6, 7), 2); // halaman 1 penuh: penutup + tanda tangan pindah
});
