/*
 * Tujuan: Self-check helper layar Pembayaran & SPPD: status rekaman (diajukan butuh nomor pengajuan), isian kurang = cermin
 *         cart/create, rekaman terkunci tidak bisa dipilih, angka ketat (NaN, bukan 0), izin → alasan, tanggal WITA, nomor SPPD,
 *         saringan rentang tanggal (Actual date / Tanggal bayar pabrik) dengan format tanggal ketat.
 * Caller: npm test
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { ISIAN, alasanHubungkanCbd, cbdBerjalan, angka, angkaJawaban, besokWita, bisaDiajukan, dalamRentang, galatTemplat, izinPembayaran, keYmd, kurangLengkap, namaAkun, nilaiAwal, pratinjauNomor, statusRekaman, tanggalTampil, transferPerVa, type Rekaman } from "@/lib/payments-ui";

const LENGKAP: Rekaman = { record_id: "LPB-1", tipe_pengajuan: "LPB", no_lpb: "LPB-1", tgl_setor: "2026-10-07", principle: "PRINCIPLE A", tgl_invoice: "2026-10-06", jt_invoice: "2026-11-05", invoice_no: "INV-1", nilai_invoice: "12.500.000", locked_reason: "" };

test("status: lengkap = siap; kurang = draf; diajukan butuh nomor pengajuan; transfer/posted menang", () => {
    assert.equal(statusRekaman(LENGKAP), "siap");
    assert.equal(statusRekaman({ ...LENGKAP, invoice_no: "" }), "draf");
    assert.equal(statusRekaman({ ...LENGKAP, status_pembayaran: "Belum Transfer", submission_id: "1f2e3d4c" }), "diajukan");
    // Data lama "Belum Transfer" tanpa pengajuan bisa diajukan (server _already_submitted = false).
    assert.equal(statusRekaman({ ...LENGKAP, status_pembayaran: "Belum Transfer" }), "siap");
    assert.equal(statusRekaman({ ...LENGKAP, status_pembayaran: "Ajukan Ulang", submission_id: "x" }), "ulang");
    assert.equal(statusRekaman({ ...LENGKAP, status_pembayaran: "Sudah Transfer" }), "transfer");
    assert.equal(statusRekaman({ ...LENGKAP, status_pembayaran: "Ajukan Ulang", accurate_post_status: "posted" }), "transfer");
});

test("owner 10 Des 2026: lunas di Accurate = tile sendiri, tidak bisa dipilih; transfer tetap menang; belum lunas tetap siap", () => {
    const lunas = { ...LENGKAP, accurate_status: "lunas" as const, accurate_lunas_tanggal: "2026-02-23", locked_reason: "sudah lunas di Accurate (23/02/2026)" };
    assert.equal(statusRekaman(lunas), "lunas");
    assert.equal(bisaDiajukan(lunas), false);
    // Bahkan tanpa kunci server (data lama di layar), status lunas sendiri sudah menahan pilihan.
    assert.equal(bisaDiajukan({ ...lunas, locked_reason: "" }), false);
    assert.equal(statusRekaman({ ...lunas, status_pembayaran: "Sudah Transfer", accurate_post_status: "posted" }), "transfer");
    assert.equal(statusRekaman({ ...LENGKAP, accurate_status: "belum_lunas" }), "siap");
    assert.equal(statusRekaman({ ...LENGKAP, accurate_status: "tidak_ada" }), "siap");
});

test("tahap 2: LPB tanpa Tanggal setor = Belum disetor (tidak bisa dipilih, Kurang ikut menyebutnya); CBD/NON_LPB tidak butuh setor", () => {
    const dariAccurate = { ...LENGKAP, tgl_setor: "", sumber: "accurate" };
    assert.equal(statusRekaman(dariAccurate), "setor");
    assert.equal(bisaDiajukan(dariAccurate), false);
    assert.deepEqual(kurangLengkap(dariAccurate), ["Tanggal setor"]);
    // Lunas/diajukan/transfer tetap menang atas "belum disetor".
    assert.equal(statusRekaman({ ...dariAccurate, accurate_status: "lunas" }), "lunas");
    assert.equal(statusRekaman({ ...dariAccurate, status_pembayaran: "Sudah Transfer" }), "transfer");
    assert.equal(statusRekaman({ record_id: "C", tipe_pengajuan: "CBD", principle: "P", invoice_no: "I", nilai_invoice: 1000 }), "siap");
    assert.equal(nilaiAwal({ ...LENGKAP, tgl_setor: "07/10/2026" }, "tgl_setor"), "2026-10-07");
});

test("isian kurang = cermin cart/create per tipe; nilai 0/tak terbaca = kurang", () => {
    assert.deepEqual(kurangLengkap(LENGKAP), []);
    assert.deepEqual(kurangLengkap({ record_id: "C", tipe_pengajuan: "CBD", principle: "P", nilai_invoice: 1000 }), ["No. invoice"]);
    assert.deepEqual(kurangLengkap({ record_id: "C", tipe_pengajuan: "CBD", principle: "P", no_lpb: "REF", nilai_invoice: 1000 }), []);
    assert.deepEqual(kurangLengkap({ record_id: "N", tipe_pengajuan: "NON_LPB", principle: "P", jenis_dokumen: "Nota Debet", nilai_invoice: "3.250.000" }), ["Nomor dokumen"]);
    assert.deepEqual(kurangLengkap({ ...LENGKAP, nilai_invoice: "" }), ["Nilai invoice"]);
    assert.deepEqual(kurangLengkap({ ...LENGKAP, nilai_invoice: "17.750.00O" }), ["Nilai invoice"]);
});

test("pilihan keranjang: hanya siap/ajukan ulang yang lengkap dan TIDAK dikunci server", () => {
    assert.equal(bisaDiajukan(LENGKAP), true);
    assert.equal(bisaDiajukan({ ...LENGKAP, status_pembayaran: "Ajukan Ulang" }), true);
    assert.equal(bisaDiajukan({ ...LENGKAP, status_pembayaran: "Ajukan Ulang", locked_reason: "posting Accurate tidak pasti (menunggu penyelesaian Finance)" }), false);
    assert.equal(bisaDiajukan({ ...LENGKAP, status_pembayaran: "Belum Transfer", submission_id: "a" }), false);
    assert.equal(bisaDiajukan({ ...LENGKAP, invoice_no: "" }), false);
});

test("angka ketat: rupiah Indonesia, NaN untuk teks rusak (bukan 0)", () => {
    assert.equal(angka("12.500.000"), 12_500_000);
    assert.equal(angka("Rp 1.250,50"), 1250.5);
    assert.equal(angka(3250000), 3_250_000);
    assert.equal(angka(""), 0);
    assert.ok(Number.isNaN(angka("17.750.00O")));
    assert.ok(Number.isNaN(angka("5 juta")));
});

test("angka dari jawaban server: null/kosong/bukan angka = tidak terbaca (bukan 0)", () => {
    assert.equal(angkaJawaban(30_000_000), 30_000_000);
    assert.equal(angkaJawaban(0), 0);
    assert.equal(angkaJawaban("46"), 46);
    for (const v of [null, undefined, "", " ", "abc", NaN, Infinity, {}, true]) assert.equal(angkaJawaban(v), undefined, JSON.stringify(v));
});

test("izin: tanpa kunci = alasan terlihat tanpa nama kunci mentah", () => {
    const iz = izinPembayaran(["payments.view", "payments.edit", "payments.create", "payments.upload", "payments.submit", "sppd.view"]);
    assert.equal(iz.keranjang, undefined);
    assert.equal(iz.unggah, undefined);
    assert.match(iz.ubah ?? "", /belum punya izin mengubah isian rekaman/);
    assert.match(iz.restore ?? "", /memulihkan cadangan/);
    assert.match(iz.setelan ?? "", /setelan dan nomor SPPD/);
    for (const alasan of Object.values(iz)) assert.doesNotMatch(alasan ?? "", /payments\.|sppd\./);
});

test("S7-1c: unggah/manual/keranjang/ekspor = kunci lama ∧ kunci baru (PK-2)", () => {
    const penuh = ["payments.view", "payments.edit", "payments.create", "payments.upload", "payments.submit", "payments.export"];
    const iz = izinPembayaran(penuh);
    for (const a of ["unggah", "manual", "keranjang", "ekspor"] as const) assert.equal(iz[a], undefined, a);
    const tanpa = (k: string) => izinPembayaran(penuh.filter((x) => x !== k));
    assert.ok(tanpa("payments.edit").unggah && tanpa("payments.edit").manual && tanpa("payments.edit").keranjang, "kunci lama tetap wajib");
    assert.ok(tanpa("payments.upload").unggah);
    assert.ok(tanpa("payments.create").manual);
    assert.ok(tanpa("payments.create").keranjang);
    assert.ok(tanpa("payments.submit").keranjang);
    assert.ok(tanpa("payments.export").ekspor);
    assert.ok(tanpa("payments.view").ekspor);
});

test("tanggal: tampil dd/mm/yyyy, isian YYYY-MM-DD, besok menurut WITA (bukan UTC)", () => {
    assert.equal(tanggalTampil("2026-10-06"), "06/10/2026");
    assert.equal(tanggalTampil("06/10/2026"), "06/10/2026");
    assert.equal(tanggalTampil(""), "-"); // KOSONG (lib/tampil), bukan em dash
    assert.equal(keYmd("6/10/2026"), "2026-10-06");
    // 9 Okt 23.30 UTC = 10 Okt 07.30 WITA → besok = 11 Okt (UTC akan menjawab 10 Okt).
    assert.equal(besokWita(new Date("2026-10-09T23:30:00Z")), "2026-10-11");
    assert.equal(namaAkun("betterauth|staff|a@x"), "a@x");
});

test("saringan rentang tanggal: kosong = semua lolos; batas inklusif; dibandingkan sebagai tanggal; tanpa tanggal tidak lolos", () => {
    const OKT = { dari: "2026-10-01", sampai: "2026-10-31" };
    // Tidak aktif: semua lolos, termasuk baris tanpa tanggal.
    assert.equal(dalamRentang("", { dari: "", sampai: "" }), true);
    assert.equal(dalamRentang(undefined, { dari: "", sampai: "" }), true);
    // Batas inklusif kedua sisi.
    assert.equal(dalamRentang("2026-10-01", OKT), true);
    assert.equal(dalamRentang("2026-10-31", OKT), true);
    assert.equal(dalamRentang("2026-09-30", OKT), false);
    assert.equal(dalamRentang("2026-11-01", OKT), false);
    // Satu sisi saja.
    assert.equal(dalamRentang("2026-12-25", { dari: "2026-10-01", sampai: "" }), true);
    assert.equal(dalamRentang("2026-09-30", { dari: "2026-10-01", sampai: "" }), false);
    assert.equal(dalamRentang("2026-09-30", { dari: "", sampai: "2026-10-31" }), true);
    assert.equal(dalamRentang("2026-11-01", { dari: "", sampai: "2026-10-31" }), false);
    // Data lama DD/MM/YYYY dibandingkan sebagai tanggal (sebagai teks "15/10/2026" < "2026-…" → salah).
    assert.equal(dalamRentang("15/10/2026", OKT), true);
    assert.equal(dalamRentang("15/11/2026", OKT), false);
    // Bercap waktu: tanggal kalender di depan dipakai apa adanya (tanpa geser zona waktu).
    assert.equal(dalamRentang("2026-10-31T23:30:00Z", OKT), true);
    // Aktif: kosong / teks bukan tanggal / tanggal mustahil = tanpa tanggal → tidak lolos.
    assert.equal(dalamRentang("", OKT), false);
    assert.equal(dalamRentang(undefined, { dari: "2026-10-01", sampai: "" }), false);
    // Hanya "sampai": teks kosong menurut urutan teks < tanggal mana pun → tanpa penjaga, baris tanpa tanggal ikut lolos.
    assert.equal(dalamRentang("", { dari: "", sampai: "2026-10-31" }), false);
    assert.equal(dalamRentang("belum", OKT), false);
    assert.equal(dalamRentang("2026-10-45", { dari: "2026-10-01", sampai: "" }), false);
    assert.equal(dalamRentang("2027-02-30", { dari: "2026-10-01", sampai: "" }), false);
    // Format ketat: hanya YYYY-MM-DD (boleh berjam), DD/MM/YYYY, DD-MM-YYYY, DD.MM.YYYY. Tebakan `new Date` ("0" → 2000,
    // "12" → 2001, "10/15/26") = tanpa tanggal, bukan tanggal acak yang lolos saringan satu sisi.
    const SEMUA = { dari: "1900-01-01", sampai: "2999-12-31" };
    for (const rusak of ["0", "1", "12", "10/15/26", "15/10/26", "Oct 15 2026", "2026/10/15", "10/15/2026"]) assert.equal(dalamRentang(rusak, SEMUA), false, rusak);
    for (const baik of ["2026-10-15", "2026-10-15 00:00:00", "15/10/2026", "15-10-2026", "15.10.2026", "5/1/2026"]) assert.equal(dalamRentang(baik, SEMUA), true, baik);
    assert.equal(dalamRentang("5/1/2026", { dari: "2026-01-05", sampai: "2026-01-05" }), true); // 5 Jan (DD/MM), bukan 1 Mei
    // Dari > sampai: tidak ada yang lolos (layar menampilkan galat).
    assert.equal(dalamRentang("2026-10-15", { dari: "2026-10-31", sampai: "2026-10-01" }), false);
});

test("label isian tgl_pembayaran = Tanggal bayar pabrik (owner 13 Okt); kunci data tetap", () => {
    assert.equal(ISIAN.find((i) => i.key === "tgl_pembayaran")?.label, "Tanggal bayar pabrik");
});

test("nomor SPPD: cermin templat server; tanpa nomor urut / isian asing ditolak", () => {
    assert.equal(pratinjauNomor("{seq:03d}/SPA/PDSB/{roman_month}/{year}", 32, "2026-10-10"), "032/SPA/PDSB/X/2026");
    assert.equal(pratinjauNomor("{seq}-{month}-{yy}", 7, "2027-01-02"), "7-1-27");
    assert.match(galatTemplat("SPA/PDSB/{year}") ?? "", /nomor urut/);
    assert.match(galatTemplat("{seq:03d}/{tahun}") ?? "", /tidak dikenal/);
    assert.equal(galatTemplat("{seq:03d}/SPA/PDSB/{roman_month}/{year}"), undefined);
});

test("owner 16 Des 2026: LPB bertanda CBD tidak bisa diajukan sampai dihubungkan; terhubung = terkunci; CBD berjalan bisa dihubungkan Finance ATAU admin SPPD", () => {
    const lpb: Rekaman = { record_id: "L", tipe_pengajuan: "LPB", principle: "P", no_lpb: "L", tgl_setor: "2026-12-10", tgl_invoice: "2026-12-10", jt_invoice: "2026-12-30", invoice_no: "I", nilai_invoice: 1000, accurate_status: "belum_lunas" };
    assert.equal(bisaDiajukan(lpb), true);
    const tanda = { ...lpb, accurate_cbd: "CBD TGL 4/12/26" };
    assert.deepEqual([statusRekaman(tanda), bisaDiajukan(tanda)], ["cbd_lepas", false]);
    assert.deepEqual([statusRekaman({ ...tanda, status_pembayaran: "Ajukan Ulang" }), bisaDiajukan({ ...tanda, status_pembayaran: "Ajukan Ulang" })], ["cbd_lepas", false]);
    assert.deepEqual([statusRekaman({ ...tanda, cbd_submission_id: "S1" }), bisaDiajukan({ ...lpb, cbd_submission_id: "S1" })], ["cbd", false]);
    assert.equal(statusRekaman({ ...tanda, cbd_submission_id: "S1", accurate_status: "lunas" }), "lunas");
    const cbd: Rekaman = { record_id: "C", tipe_pengajuan: "CBD", principle: "P", submission_id: "S1", status_pembayaran: "Sudah Transfer" };
    assert.equal(cbdBerjalan(cbd), true);
    for (const x of [{ status_pembayaran: "Ajukan Ulang" }, { accurate_post_status: "posted" }, { submission_id: "" }, { tipe_pengajuan: "LPB" }]) assert.equal(cbdBerjalan({ ...cbd, ...x }), false, JSON.stringify(x));
    assert.deepEqual([["finance.update"], ["payments.update"]].map(alasanHubungkanCbd), [undefined, undefined]);
    assert.match(alasanHubungkanCbd(["payments.view", "finance.view"]) ?? "", /belum punya izin/);
});

test("transfer per No. VA: nilai sesudah potongan, dibagi menurut nilai invoice seperti cart/submit", () => {
    const inv = (...x: Array<[string, number]>) => x.map(([va, nilai]) => ({ va, nilai }));
    const semua = inv(["70000001", 4_000_000], ["70000001", 1_000_000], ["70000001", 5_000_000]);
    assert.deepEqual(transferPerVa(semua, 10_000_000, 2_500_000), [{ va: "70000001", invoice: 3, jumlah: 2_500_000 }]);
    // Tanpa potongan = jumlah invoicenya, termasuk pecahan sen.
    assert.deepEqual(transferPerVa(inv(["70000001", 1_000_000.4], ["70000001", 2_500_000.2]), 3_500_000.6, 3_500_000.6), [{ va: "70000001", invoice: 2, jumlah: 3_500_000.6 }]);
    // Dua VA: potongan ikut terbagi, jumlahnya tetap sama dengan nilai bayar. Invoice tanpa VA tidak dihitung.
    assert.deepEqual(transferPerVa(inv(["70000001", 4_000_000], ["70000002", 6_000_000]), 10_000_000, 2_500_000),
        [{ va: "70000001", invoice: 1, jumlah: 1_000_000 }, { va: "70000002", invoice: 1, jumlah: 1_500_000 }]);
    assert.deepEqual(transferPerVa(inv(["70000001", 4_000_000], ["", 6_000_000]), 10_000_000, 10_000_000), [{ va: "70000001", invoice: 1, jumlah: 4_000_000 }]);
    // Potongan penuh = Rp 0; potongan belum sah = NaN, bukan angka karangan.
    assert.equal(transferPerVa(semua, 10_000_000, 0)[0].jumlah, 0);
    assert.ok(Number.isNaN(transferPerVa(semua, 10_000_000, NaN)[0].jumlah));
    assert.deepEqual(transferPerVa([], 0, 0), []);
});
