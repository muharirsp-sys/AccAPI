import assert from "node:assert/strict";
import { test } from "node:test";
import { bacaAngka, bacaTanggal, buktiCalon, cocokkan, sidikBaris, uraiRekening, type Calon, type Mutasi } from "./mutasi.ts";

test("angka: tulisan Indonesia, Inggris, kurung, dan DB/CR", () => {
    assert.deepEqual(["1.234.567,89", "1,234,567.89", "1.234", "1,234", "(500)", "500 DB", "2.500,00 CR", "Rp 5.000", "-75,5", "", "abc", "12.5"].map((x) => bacaAngka(x)),
        [1234567.89, 1234567.89, 1234, 1234, -500, -500, 2500, 5000, -75.5, null, null, 12.5]);
    // ",-" berarti tanpa sen, bukan minus.
    assert.deepEqual(["Rp 1.000,-", "5.000,-", "5.000,--", "-5.000,-", "(5.000,-)", "1.000,- DB", "1.000,00-"].map((x) => bacaAngka(x)), [1000, 5000, 5000, -5000, -5000, -1000, -1000]);
    assert.equal(bacaAngka(1000.005), 1000.01); assert.equal(bacaAngka(null), null);
});
test("tanggal: hari lebih dulu, nama bulan, tanpa tahun, dan tanggal Excel", () => {
    assert.deepEqual(["24/12/2026", "24-12-26", "24 Des 2026", "24-Dec-2026", "2026-12-24", "24 Agustus 2026"].map((x) => bacaTanggal(x)), ["2026-12-24", "2026-12-24", "2026-12-24", "2026-12-24", "2026-12-24", "2026-08-24"]);
    assert.deepEqual(["1 Nop 2026", "24 Pebruari 2026", "5 Agt 2026"].map((x) => bacaTanggal(x)), ["2026-11-01", "2026-02-24", "2026-08-05"]);
    assert.deepEqual([bacaTanggal("12/24/2026"), bacaTanggal("12/24/2026", undefined, true), bacaTanggal("24 Des 2026", undefined, true)], [null, "2026-12-24", "2026-12-24"]);
    assert.equal(bacaTanggal("24/12", 2026), "2026-12-24"); assert.equal(bacaTanggal("24/12"), null); assert.equal(bacaTanggal("31/02/2026"), null); assert.equal(bacaTanggal("TOTAL"), null);
    assert.equal(bacaTanggal(46380), "2026-12-24"); assert.equal(bacaTanggal(1500), null);
});

test("berkas debit dan kredit terpisah: kepala berkas, sambungan keterangan, dan baris jumlah dilewati", () => {
    const u = uraiRekening([["Rekening", "123"], ["Periode 01/12/2026 - 24/12/2026"], ["Posting Date", "Description", "Debit", "Credit", "Balance"],
        ["", "SALDO AWAL", "", "", "1.000.000,00"], ["23/12/2026", "TRF DARI TOKO KENARI TERATAI", "", "250.000,00", "1.250.000,00"], ["", "INV/2612/XX00012", "", "", ""],
        ["24/12/2026", "BIAYA ADM", "15.000,00", "", "1.235.000,00"], ["", "TOTAL", "15.000,00", "250.000,00", ""]])!;
    assert.deepEqual(u.baris.map((b) => [b.tanggal, b.nilai, b.saldo]), [["2026-12-23", 250000, 1250000], ["2026-12-24", -15000, 1235000]]);
    assert.match(u.baris[0].ket, /KENARI TERATAI INV\/2612\/XX00012$/);
    assert.deepEqual([u.saldoAwal, u.saldoAkhir, u.putus, u.dilewati, u.terbalik], [1000000, 1235000, 0, 0, false]);
});
test("satu kolom nilai dengan DB/CR, terbaru di atas, tahun dari luar", () => {
    const u = uraiRekening([["Tanggal", "Keterangan", "Mutasi", "Saldo"], ["24/12", "KELUAR", "30.00 DB", "120.00"], ["23/12", "MASUK", "50.00 CR", "150.00"]], 2026)!;
    assert.deepEqual([u.terbalik, u.putus, u.saldoAwal, u.saldoAkhir], [true, 0, 100, 120]); assert.deepEqual(u.baris.map((b) => b.nilai), [50, -30]);
    const d = uraiRekening([["Tgl", "Uraian", "Nominal", "D/K", "Saldo"], [46380, "A", 10, "K", 110], [46380, "B", 40, "D", 70]])!;
    assert.deepEqual(d.baris.map((b) => b.nilai), [10, -40]);
});
test("baris bernilai yang tanggalnya tidak terbaca dihitung, tidak dibuang diam-diam", () => {
    const kepala = ["Tanggal", "Keterangan", "Debit", "Kredit", "Saldo"];
    const u = uraiRekening([kepala, ["10/12/2026", "A", "", "200", "200"], ["32/12/2026", "JUMLAH PINDAHAN", "150", "", "50"], ["", "B", "25", "", "25"], ["", "TOTAL", "175", "200", ""]])!;
    assert.deepEqual([u.baris.length, u.dilewati, u.saldoAkhir], [1, 2, 200], "yang terlewat menahan saldo akhir dari konfirmasi");
    // Bulan lebih dulu, terbukti dari tanggal di atas 12.
    const b = uraiRekening([kepala, ["12/11/2026", "A", "", "200", "200"], ["12/13/2026", "B", "150", "", "50"]])!;
    assert.deepEqual([b.baris.map((x) => x.tanggal), b.dilewati, b.mundur, b.saldoAkhir], [["2026-12-11", "2026-12-13"], 0, 0, 50]);
    // Semua tanggalnya 1 sampai 12: tetap hari lebih dulu, dan yang bisa berarti dua ditandai.
    const dua = (...t: string[]) => { const x = uraiRekening([kepala, ...t.map((d) => [d, "A", "", "10", ""])])!; return [x.baris.map((y) => y.tanggal), x.duaArti]; };
    assert.deepEqual(dua("10/11/2026", "10/12/2026"), [["2026-11-10", "2026-12-10"], true]); assert.deepEqual(dua("12/01/2026", "12/09/2026"), [["2026-01-12", "2026-09-12"], true]);
    assert.deepEqual(dua("01/12/2026", "09/12/2026"), [["2026-12-01", "2026-12-09"], false]); assert.deepEqual(dua("05/12/2026"), [["2026-12-05"], false]);
    // "Biaya saldo minimum" tanpa tanggal tetap uang; baris jumlah dan catatan kaki bukan.
    const s = uraiRekening([kepala, ["10/12/2026", "A", "", "200", "200"], ["", "BIAYA SALDO MINIMUM", "25", "", "175"], ["Total 2 transaksi", "", "25", "200", ""], ["", "SALDO AKHIR", "", "175", ""], ["", "", "Sub total", "", "175"]])!;
    assert.equal(s.dilewati, 1);
    // Sebagian tanggal sudah dibalik Excel (angka murni), sebagian masih tulisan: urutannya rusak dan dilaporkan.
    assert.equal(uraiRekening([kepala, ["30/11/2026", "A", "", "10", "10"], [46123, "B", "", "10", "20"], ["13/12/2026", "C", "", "10", "30"]])!.mundur, 1);
});
test("saldo yang tidak menyambung dilaporkan, dan tabel yang tidak dikenali ditolak", () => {
    assert.equal(uraiRekening([["Tanggal", "Keterangan", "Debit", "Kredit", "Saldo"], ["1/12/2026", "A", "", "10", "10"], ["2/12/2026", "B", "", "10", "50"]])!.putus, 1);
    assert.equal(uraiRekening([["Nama", "Alamat"], ["a", "b"]]), null); assert.equal(uraiRekening([]), null);
    assert.equal(uraiRekening([["Tanggal", "Keterangan", "Debit", "Kredit"], ["1/12/2026", "A", "x", ""]]), null);
});
test("baris kembar dalam satu berkas tetap dua, berkas yang diulang menghasilkan pengenal yang sama", () => {
    const b = { tanggal: "2026-12-24", ket: "TRF  a", nilai: 5, saldo: null }, s = sidikBaris([b, { ...b, ket: "trf A" }]);
    assert.notEqual(s[0], s[1]); assert.deepEqual(sidikBaris([b, b]), s); assert.deepEqual(sidikBaris([{ ...b, saldo: 10 }, { ...b, saldo: 15 }]), s, "ekspor dengan dan tanpa kolom saldo dikenali sama");
});

const m = (id: number, nilai: number, ket: string, x: Partial<Mutasi> = {}): Mutasi => ({ id, akun: "B1", tanggal: "2026-12-10", ket, nilai, ...x });
const c = (rujukan: string, nilai: number, nama: string, x: Partial<Calon> = {}): Calon => ({ jenis: "pelunasan", rujukan, masuk: true, akun: "B1", tanggal: "2026-12-10", nilai, nama, pihak: nama, nomor: [], ...x });
const satu = (mu: Mutasi[], ca: Calon[]) => cocokkan(mu, ca).map((h) => [h.mutasiId, h.yakin, h.pasang.map((p) => `${p.jenis}:${p.rujukan}:${p.nilai}`).join(",")]);

test("nominal yang sama saja tidak pernah memasangkan (Q142)", () => {
    const h = cocokkan([m(1, 500, "TRF 0099")], [c("P1", 500, "TOKO KENARI TERATAI")]);
    assert.equal(h[0].yakin, false); assert.match(h[0].bukti, /Hanya nominalnya/);
    assert.deepEqual(cocokkan([m(1, 500, "TRF 0099")], [c("P1", 500, "TOKO SATU DUA"), c("P2", 500, "TOKO TIGA EMPAT")]), []);
    assert.deepEqual(cocokkan([m(1, 500, "TRF")], [c("P1", 500, "TOKO X", { akun: "B2" }), c("P2", 500, "TOKO Y", { tanggal: "2026-11-01" }), c("P3", 500, "TOKO Z", { masuk: false })]), []);
});
test("nama atau nomor di keterangan memasangkan: satu, banyak faktur, dan beberapa transfer untuk satu faktur", () => {
    assert.deepEqual(satu([m(1, 500, "TRF KENARI TERATAI")], [c("P1", 500, "TOKO KENARI TERATAI"), c("P2", 500, "TOKO LAIN SAJA")]), [[1, true, "pelunasan:P1:500"]]);
    assert.deepEqual(satu([m(1, 700, "TRF KENARI TERATAI")], [c("P1", 500, "TOKO KENARI TERATAI"), c("P2", 200, "TOKO KENARI TERATAI")]), [[1, true, "pelunasan:P1:500,pelunasan:P2:200"]]);
    assert.deepEqual(satu([m(1, 700, "TRF KENARI TERATAI")], [c("P1", 500, "TOKO KENARI TERATAI"), c("P2", 200, "TOKO KENARI TERATAI"), c("P3", 90, "TOKO KENARI TERATAI")]), [[1, true, "pelunasan:P1:500,pelunasan:P2:200"]]);
    assert.deepEqual(satu([m(1, 300, "INV261200012"), m(2, 200, "BAYAR INV/2612/00012")], [c("P1", 500, "TOKO", { nomor: ["INV/2612/00012"] })]), [[1, true, "pelunasan:P1:300"], [2, true, "pelunasan:P1:200"]]);
});
test("yang meragukan menunggu Finance", () => {
    // Dua gabungan berbeda dengan jumlah sama.
    assert.deepEqual(satu([m(1, 300, "KENARI TERATAI")], [c("P1", 300 - 100, "KENARI TERATAI"), c("P2", 100, "KENARI TERATAI"), c("P3", 100, "KENARI TERATAI")]), [[1, false, ""]]);
    // Dua dokumen toko itu bernilai sama: tidak ada yang diajukan lebih dulu, Finance memilih sendiri.
    assert.deepEqual(satu([m(1, 300, "KENARI TERATAI")], [c("P1", 300, "KENARI TERATAI"), c("P2", 300, "KENARI TERATAI")]), [[1, false, ""]]);
    // Kata yang umum di keterangan bank tidak memasangkan walau nominalnya sama; dokumen yang namanya lengkap tetap menang.
    for (const [ket, nama] of [["TRF VIA BANK MANDIRI CV LAIN", "TOKO MANDIRI"], ["TRF MAKASSAR 0099", "TOKO MAKASSAR"], ["TRF BANK MANDIRI KCP MAKASSAR", "TOKO MANDIRI MAKASSAR"], ["TRF SEJAHTERA", "TOKO SEJAHTERA"]]) assert.deepEqual(satu([m(1, 500, ket)], [c("P1", 500, nama)]), [[1, false, "pelunasan:P1:500"]], ket);
    assert.deepEqual(satu([m(1, 500, "TRF BANK MANDIRI KENARI TERATAI")], [c("P1", 500, "TOKO MANDIRI"), c("P2", 500, "TOKO KENARI TERATAI")]), [[1, true, "pelunasan:P2:500"]]);
    assert.deepEqual(satu([m(1, 300, "SEJAHTERA"), m(2, 200, "SEJAHTERA")], [c("P1", 500, "TOKO SEJAHTERA")]), [], "transfer bertahap butuh nama yang khas");
    // Satu dokumen diperebutkan dua mutasi (Q307).
    assert.deepEqual(cocokkan([m(1, 300, "KENARI TERATAI"), m(2, 300, "KENARI TERATAI")], [c("P1", 300, "KENARI TERATAI")]).map((h) => h.yakin), [false, false]);
    // Transfer sebagian tanpa pelunasnya: tidak dipasang.
    assert.deepEqual(cocokkan([m(1, 100, "KENARI TERATAI")], [c("P1", 300, "KENARI TERATAI")]), []);
});
test("biaya bank, setoran tunai, dan transfer antar rekening sendiri", () => {
    assert.deepEqual(satu([m(1, -15, "BIAYA ADM BULANAN"), m(2, 3, "BUNGA"), m(3, 500, "TRF BUNGA MAWAR")], [c("P1", 500, "TOKO BUNGA MAWAR")]), [[1, true, "bank::15"], [2, true, "bank::3"], [3, true, "pelunasan:P1:500"]]);
    assert.deepEqual(cocokkan([m(1, 500, "TOKO BUNGA")], []), []);
    assert.deepEqual(satu([m(1, 900, "SETOR TUNAI")], [c("2026-12-09", 900, "Setoran Kasir", { jenis: "setoran", akun: null, tanggal: "2026-12-09" })]), [[1, false, "setoran:2026-12-09:900"]]);
    assert.deepEqual(satu([m(1, -800, "PB"), m(2, 800, "PB", { akun: "B2", tanggal: "2026-12-11" })], []), [[1, false, "antarbank:2:800"], [2, false, "antarbank:1:800"]]);
    assert.deepEqual(cocokkan([m(1, -800, "PB"), m(2, 800, "PB", { akun: "B2" }), m(3, 800, "PB", { akun: "B3" })], []), []);
});
test("satu kata pendek bukan bukti, dan satu kata panjang bukan kepastian", () => {
    assert.equal(buktiCalon("TRF TOKO INDONESIA", { nama: "TOKO INDONESIA", nomor: [] }), null); assert.equal(buktiCalon("TRF BUDI", { nama: "TOKO BUDI", nomor: [] }), null);
    assert.equal(buktiCalon("TRF SEJAHTERA", { nama: "TOKO SEJAHTERA", nomor: [] })?.kuat, false); assert.equal(buktiCalon("TRF KENARI TERATAI", { nama: "TOKO KENARI TERATAI", nomor: [] })?.kuat, true); assert.equal(buktiCalon("TRF CV SINAR JAYA ABADI", { nama: "TOKO SINAR JAYA", nomor: [] })?.kuat, false, "kata dagang umum bisa bagian nama orang lain"); assert.equal(buktiCalon("REF 123", { nama: "X", nomor: ["123"] }), null);
});
test("5.000 mutasi lawan 8.000 dokumen selesai cepat", () => {
    const hari = (i: number) => new Date(Date.UTC(2026, 11, 1 + (i % 24))).toISOString().slice(0, 10), t = performance.now();
    const h = cocokkan(Array.from({ length: 5000 }, (_, i) => m(i, 1000 + i, `TRF KODE${i} NAMA${i}`, { tanggal: hari(i) })), Array.from({ length: 8000 }, (_, i) => c(`P${i}`, 1000 + i, `KODE${i} NAMA${i}`, { tanggal: hari(i) })));
    assert.equal(h.filter((x) => x.yakin).length, 5000); assert.ok(performance.now() - t < 5_000, `${Math.round(performance.now() - t)} ms`);
});
