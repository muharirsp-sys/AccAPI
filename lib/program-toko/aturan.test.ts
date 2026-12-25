/* Uji aturan murni program toko: masa bukti, status satu toko, siapa boleh mengirim dan memeriksa, isian, dan ringkasan promo. */
import test from "node:test";
import assert from "node:assert/strict";
import { bolehKirim, daftarMasa, masaKini, periksaPutusan, rentangMasa, ringkasPromo, statusToko, uraiProgram, type AturanPromo, type Dinilai } from "./aturan";

const P: Dinilai = { jenis: "display", tiapBulan: false, dari: "2026-11-10", sampai: "2027-01-20", dihentikan: false }, B = { ...P, tiapBulan: true };

test("masa: sekali = kosong; tiap bulan = bulan berjalan, dijepit di dalam programnya, melewati pergantian tahun", () => {
    assert.equal(masaKini(P, "2026-12-25"), "");
    assert.deepEqual(["2026-11-01", "2026-12-25", "2027-03-01"].map((h) => masaKini(B, h)), ["2026-11", "2026-12", "2027-01"]);
    assert.deepEqual(daftarMasa(B, "2027-01-05"), ["2027-01", "2026-12", "2026-11"]); assert.deepEqual(daftarMasa(P, "2027-01-05"), [""]);
    assert.deepEqual([rentangMasa(B, "2026-11"), rentangMasa(B, "2026-12"), rentangMasa(B, "2027-01")], [{ dari: "2026-11-10", sampai: "2026-11-30" }, { dari: "2026-12-01", sampai: "2026-12-31" }, { dari: "2027-01-01", sampai: "2027-01-20" }]);
});
test("status: bukti yang diterima menang, bukti yang ditolak minta diulang, dan masa lewat tidak lagi menunggu Sales", () => {
    const s = (bukti: "menunggu" | "diterima" | "ditolak" | null, hari = "2026-12-25", p = P) => statusToko(p, "", { bukti }, hari);
    assert.deepEqual([s(null), s("menunggu"), s("ditolak"), s("diterima")], ["belum", "menunggu", "ulang", "terpenuhi"]);
    assert.deepEqual([s(null, "2026-11-09"), s(null, "2027-01-21"), s("menunggu", "2027-01-21"), s("ditolak", "2027-01-21"), s("diterima", "2027-01-21")], ["belum_mulai", "lewat", "menunggu", "lewat", "terpenuhi"]);
    assert.deepEqual([s(null, "2026-12-25", { ...P, dihentikan: true }), s("diterima", "2026-12-25", { ...P, dihentikan: true })], ["dihentikan", "terpenuhi"]);
    const beli = { ...P, jenis: "pembelian" as const }, n = (realisasi: number, target: number | null, hari = "2026-12-25") => statusToko(beli, "", { bukti: null, realisasi, target }, hari);
    assert.deepEqual([n(99, 100), n(100, 100), n(0, null), n(99, 100, "2027-01-21")], ["kurang", "terpenuhi", "kurang", "lewat"]);
});
test("kirim bukti: Sales hanya pada masanya, kantor boleh menyusulkan 30 hari, tidak dua kali", () => {
    const k = (masa: string, ada: "menunggu" | "diterima" | null, dari: "kunjungan" | "kantor", hari: string, p: Dinilai = B) => bolehKirim(p, masa, ada, dari, hari)?.status ?? 200;
    assert.deepEqual([k("2026-12", null, "kunjungan", "2026-12-25"), k("2026-11", null, "kunjungan", "2026-12-25"), k("2026-11", null, "kantor", "2026-12-25"), k("2026-11", null, "kantor", "2026-12-31")], [200, 409, 200, 409]);
    assert.deepEqual([k("2027-01", null, "kantor", "2026-12-25"), k("", null, "kantor", "2026-12-25"), k("2026-12", "menunggu", "kunjungan", "2026-12-25"), k("2026-12", "diterima", "kantor", "2026-12-25")], [400, 400, 409, 409]);
    assert.deepEqual([k("", null, "kunjungan", "2026-12-25", { ...P, jenis: "pembelian" }), k("", null, "kantor", "2026-12-25", { ...P, dihentikan: true }), k("", null, "kunjungan", "2026-11-09", P)], [409, 409, 409]);
});
test("memeriksa: butuh izin, bukan pengirimnya, menolak wajib beralasan, dan yang sudah diterima masih bisa dibatalkan", () => {
    assert.deepEqual(["menunggu", "diterima"].map((lihat) => periksaPutusan({ status: "diterima", dikirimId: "s" }, false, "Foto toko lain", { id: "p", periksa: true }, lihat)?.status ?? 200), [409, 200], "layar basi tidak membatalkan penerimaan orang lain");
    const x = (status: "menunggu" | "diterima" | "ditolak", terima: boolean, alasan = "", a = { id: "p", periksa: true }) => periksaPutusan({ status, dikirimId: "s" }, terima, alasan, a, status)?.status ?? 200;
    assert.deepEqual([x("menunggu", true), x("menunggu", false), x("menunggu", false, "foto buram"), x("diterima", false, "bukan toko ini"), x("diterima", true), x("ditolak", true)], [200, 400, 200, 200, 409, 409]);
    assert.deepEqual([x("menunggu", true, "", { id: "s", periksa: true }), x("menunggu", true, "", { id: "p", periksa: false })], [403, 403]);
});
test("isian: yang wajib ditolak bila kosong, kode dirapikan, target hanya untuk pembelian", () => {
    const D = { id: "00000000-0000-4000-8000-000000000001", jenis: "display", principal: "divisi a", surat: "SP-1", nama: "Display rak depan", kewajiban: "Pasang dua baris di rak depan", dari: "2026-12-01", sampai: "2026-12-31", toko: "c-1\nC-2; c-1", target: 5, satuan: "RP" };
    const ok = uraiProgram(D); assert.ok("isi" in ok); assert.deepEqual([ok.isi.toko, ok.isi.principal, ok.isi.target, ok.isi.satuan, ok.isi.buktiMinta], [["C-1", "C-2"], "DIVISI A", null, null, "Foto display di toko"]);
    const beli = uraiProgram({ ...D, jenis: "pembelian", tiapBulan: true }); assert.ok("isi" in beli); assert.deepEqual([beli.isi.target, beli.isi.satuan, beli.isi.tiapBulan, beli.isi.buktiMinta], [5, "RP", false, ""]);
    for (const [ubah, pola] of [[{ jenis: "lain" }, /jenis/], [{ toko: "" }, /kode toko/], [{ dari: "2026-02-30" }, /tanggal/], [{ dari: "2027-01-01" }, /lebih akhir/], [{ sampai: "2028-12-31" }, /400 hari/], [{ jenis: "listing" }, /kode barang/], [{ jenis: "pembelian", target: 0 }, /target/], [{ jenis: "pembelian", satuan: "X" }, /satuan/], [{ id: "x" }, /tidak terbaca/]] as const) {
        const h = uraiProgram({ ...D, ...ubah }); assert.ok("error" in h && pola.test(h.error), JSON.stringify(ubah));
    }
});
test("promo toko: satu baris per surat, hanya yang peserta dan channelnya cocok; potongan milik satu pelanggan tidak ikut", () => {
    const r = (x: Partial<AturanPromo>): AturanPromo => ({ surat: "S1", label: "Promo satu", barang: "B1", pelanggan: "", dari: "2026-12-01", sampai: "2026-12-31", batas: 0, satuan: "RP", jenis: "DISC_PCT", nilai: "5", unitBonus: "", channel: "", outletList: "", outletListMode: "", poPertama: false, ...x });
    const daftar = new Map([["LOYAL", new Set(["C-1"])]]), h = ringkasPromo([r({ batas: 2_000_000, nilai: "10" }), r({ batas: 1_000_000 }), r({ barang: "B2", batas: 1_000_000 }), r({ surat: "S2", outletList: "LOYAL", outletListMode: "INCLUDE", batas: 30, satuan: "PCS", jenis: "BONUS_QTY", nilai: "1", unitBonus: "PCS" }), r({ surat: "S3", outletList: "LOYAL", outletListMode: "EXCLUDE" }),
        r({ surat: "S4", pelanggan: "C-1-A" }), r({ surat: "S5", sampai: "2026-12-24" }), r({ surat: "S6", dari: null })], { kode: "C-1-A", channel: "GT" }, daftar, "2026-12-25");
    assert.deepEqual(h.map((x) => x.surat), ["S1", "S2"]); assert.equal(h[0].barang, 2); assert.equal(h[0].syarat.length, 2);
    assert.match(h[0].syarat[0], /^Beli minimal Rp 1\.000\.000: diskon /); assert.match(h[1].syarat[0], /^Beli minimal 30 PCS: /);
});
