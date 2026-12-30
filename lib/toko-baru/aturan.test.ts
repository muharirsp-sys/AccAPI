/* Tujuan: uji aturan murni toko baru (kode outlet, toko yang sama, isi NIK). Caller: npm test. Dependensi: ./aturan. Data contoh generik. Side Effects: tidak ada. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { awalanKode, bacaNik, bandingkanToko, bedaPelanggan, kirimanPelanggan, kodeBerikut, KOTA, miripNama, namaAccurate, provinsiKota, samaToko, terminTerketat, type DataPelanggan } from "./aturan.ts";

test("kode outlet: tiga huruf kata pertama, atau huruf yang ada bila katanya 1 atau 2 huruf, TOKO dan sejenisnya dilewati", () => {
    const h = (n: string) => awalanKode(n);
    assert.deepEqual(["TOKO CONTOH JAYA", "Contoh, TK", "UD. CONTOH", "AB CONTOH", "TK. A CONTOH", "TOKO 88", "88 CONTOH", "TOKO", "99"].map(h), ["CON", "CON", "CON", "AB", "A", "TOK", "CON", "TOK", "TOK"]);
    assert.deepEqual(["C Mart, Tk", "AL CONTOH"].map((n) => kodeBerikut(h(n), ["C-CON007", "C-AL0112-XX", "C-ALA900"])), ["C-C00001", "C-AL0113"], "owner 30 Des 2026");
});
test("kode outlet: nomor sesudah yang tertinggi di semua divisi, selalu enam karakter sesudah C-", () => {
    assert.equal(kodeBerikut("CON", []), "C-CON001");
    assert.equal(kodeBerikut("CON", ["C-CON007-AB", "c-con012", "C-CONX99", "C-CO0999", "C-CONT99"]), "C-CON013");
    assert.equal(kodeBerikut("A", ["C-A00041-XX", "C-ABC900"]), "C-A00042");
    assert.equal(kodeBerikut("CON", ["C-CON999", "C-CON001", "C-CON002-AB"]), "C-CON003", "angka habis: nomor kosong terkecil");
    assert.equal(namaAccurate(" toko  contoh {C-LAMA01} ", "C-CON013"), "TOKO CONTOH {C-CON013}");
});
test("nama mirip: spasi, TOKO, dan sapaan tidak membedakan; lapak lain di pasar yang sama tetap berbeda", () => {
    assert.equal(miripNama("TOKO SINAR CONTOH", "SINARCONTOH, TK {C-SIN001}"), 1);
    assert.ok(miripNama("MEGAH CONTOH", "MEGA CONTOH") > 0.8);
    assert.ok(miripNama("STAND BUDI", "STAND ANI") < 0.3);
    assert.equal(miripNama("A", "B"), 0);
});
test("toko yang sama: butuh nama mirip DAN tempat yang sama; nama saja tidak cukup", () => {
    const baru = { nama: "SINAR CONTOH", alamat: "JL. MELATI NO. 5", lat: -5.15, lng: 119.43 }, lama = { nama: "TK. SINAR CONTOH", alamat: "MELATI 5, MAKASSAR", lat: null, lng: null };
    assert.deepEqual(bandingkanToko(baru, lama)?.sebab, ["namanya sama", "alamatnya mirip"]);
    assert.equal(bandingkanToko(baru, { ...lama, alamat: "KENANGA RAYA 90, MAKASSAR" }), null, "nama umum di jalan lain");
    assert.deepEqual(bandingkanToko(baru, { ...lama, alamat: "KENANGA 90", lat: -5.1503, lng: 119.43 })?.sebab, ["namanya sama", "jaraknya 33 m"]);
    assert.equal(bandingkanToko(baru, { nama: "TOKO BUDI", alamat: "MELATI 5", lat: -5.15, lng: 119.43 }), null, "tetangga bernama lain");
    assert.deepEqual(bandingkanToko(baru, { nama: "TOKO BUDI", alamat: "KENANGA 90", lat: null, lng: null }, true)?.sebab, ["nomor HP-nya sama"]);
    assert.ok(bandingkanToko(baru, { nama: "SINAR CONTOH", alamat: null, lat: null, lng: null }), "data lama tanpa alamat dan titik: tetap ditanyakan");
});
test("isi NIK: tanggal lahir dan jenis kelamin; susunan yang tidak mungkin disebut, tidak menolak", () => {
    assert.deepEqual(bacaNik("7371014505900001", "2026-12-29"), { lahir: "5 Mei 1990", kelamin: "Perempuan", sulsel: true, janggal: [] });
    assert.equal(bacaNik("7371010101050001", "2026-12-29").lahir, "1 Januari 2005");
    assert.equal(bacaNik("7371010101200001", "2026-12-29").lahir, "1 Januari 1920", "belum 17 tahun berarti kelahiran 1900-an");
    assert.deepEqual(bacaNik("0000003213990000", "2026-12-29").janggal.length, 4);
    assert.deepEqual(bacaNik("7371013002900001", "2026-12-29"), { lahir: null, kelamin: null, sulsel: true, janggal: ["Tanggal lahir di dalam NIK tidak mungkin."] });
});

const CONTOH: DataPelanggan = { customerNo: "C-CON013-AB", nama: "TOKO CONTOH {C-CON013}", tanggal: "2026-12-29", branchName: "DIVISI CONTOH", tipe: "TT", golongan: null, termin: "net 10", limit: 200000, umur: 14,
    alamat: "JL. MELATI NO. 5", kota: "KAB.GOWA", provinsi: "SULAWESI SELATAN", hp: "081200000000", pemilik: "BUDI", pajak: { nomor: "1234567890123456", nama: "BUDI", alamat: "JL. KENANGA" } };
test("isi pelanggan Accurate: kode dasar tanpa akhiran divisi, tanggal dd/mm/yyyy, kode pajak 22 angka hanya untuk NIK", () => {
    const k = kirimanPelanggan(CONTOH);
    assert.deepEqual([k.customerNo, k.charField1, k.charField2, k.transDate, k.nitku, k.billStreet, k.shipStreet, k.taxStreet, k.customerLimitAmountValue, k.customerLimitAgeValue],
        ["C-CON013-AB", "C-CON013", "TT", "29/12/2026", "1234567890123456000000", "JL. MELATI NO. 5", "JL. MELATI NO. 5", "JL. KENANGA", 200000, 14]);
    assert.ok(!("charField3" in k), "golongan kosong tidak dikirim");
    assert.ok(!("nitku" in kirimanPelanggan({ ...CONTOH, pajak: { nomor: "012345678901234", nama: "BUDI", alamat: "JL. KENANGA" } })), "NPWP 15 angka tanpa kode pajak 22 angka");
    const tanpa = kirimanPelanggan({ ...CONTOH, pajak: null, hp: null });
    assert.ok(!["npwpNo", "wpName", "nitku", "taxStreet", "mobilePhone"].some((x) => x in tanpa), "yang tidak dimiliki tidak dikirim kosong");
    assert.deepEqual([provinsiKota("KAB.MAMUJU"), provinsiKota("MAKASSAR"), KOTA.includes(CONTOH.kota)], ["SULAWESI BARAT", "SULAWESI SELATAN", true]);
});
test("baca ulang dari Accurate: sama = kosong; yang berbeda disebut nama isiannya saja, tanpa nilainya", () => {
    const r = { name: "TOKO CONTOH {C-CON013}", customerBranchName: "DIVISI CONTOH", category: { name: "TT" }, priceCategory: { name: "TT" }, term: { name: "net 10" }, customerLimitAmount: true, customerLimitAmountValue: 200000,
        customerLimitAge: true, customerLimitAgeValue: 14, billStreet: "JL. MELATI NO. 5", npwpNo: "1234567890123456", wpName: "BUDI", taxStreet: "JL. KENANGA", charField1: "C-CON013", charField2: "TT" };
    assert.deepEqual(bedaPelanggan(CONTOH, r), []);
    const beda = bedaPelanggan(CONTOH, { ...r, customerBranchName: "Kantor Pusat", customerLimitAmount: false, npwpNo: "", term: null });
    assert.deepEqual(beda, ["Divisi", "Termin", "Batas piutang", "NIK atau NPWP"]);
    assert.ok(!beda.join().includes("1234567890123456"));
    assert.deepEqual(bedaPelanggan({ ...CONTOH, pajak: null }, { ...r, npwpNo: null, wpName: null, taxStreet: null }), [], "toko lama tanpa data pajak");
});

test("pelanggan berkode sama belum tentu toko yang sama: NIK menentukan, nama hanya bila NIK-nya kosong", () => {
    const nik = "7371010101010012";
    assert.equal(samaToko("SINAR CONTOH {C-SIN001}", nik, { npwpNo: "7371.0101.0101.0012", name: "NAMA LAIN {C-SIN001}" }), true);
    assert.equal(samaToko("SINAR CONTOH {C-SIN001}", nik, { npwpNo: "7371020202020034", name: "SINAR CONTOH {C-SIN001}" }), false);
    assert.equal(samaToko("SINAR CONTOH {C-SIN001}", nik, { npwpNo: "", name: "SINAR CONTOH {C-SIN001}" }), true);
    assert.equal(samaToko("SINAR CONTOH {C-SIN001}", null, { name: "BINTANG LAUT {C-SIN001}" }), false);
});

test("termin salinan memakai yang paling ketat dari divisi asalnya", () => {
    assert.equal(terminTerketat(["net 30", "C.B.D", "C.O.D"]), "C.B.D");
    assert.equal(terminTerketat(["net 30", "Set Manual", "net 7"]), "net 7");
    assert.equal(terminTerketat(["", "Set Manual"]), "Set Manual");
    assert.equal(terminTerketat([""]), null);
});
