/* Uji ./struktur (tanpa jaringan dan basis data, nama rekaan): struktur kode principal terbaca dari barang yang sudah ada, dan kode barang baru tidak pernah memakai nomor yang sudah terpakai. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { angkaRapi } from "./nama.ts";
import { bedahNama, beriKode, carikan, kodeSingkatBaru, kodeUkuran, nomorBaru, pelajariStruktur, ringkasUkuran, samaNama, type Bagian, type Barang } from "./struktur.ts";

const FORM: Barang[] = [
    { no: "Z1011001010010", nama: "MELATIKU SHMP ROSE 100ML X 24 BTL" }, { no: "Z1011002010010", nama: "MELATIKU SHMP LILY 100ML X 24 BTL" }, { no: "Z1011001020010", nama: "MELATIKU SHMP ROSE 200ML X 12 BTL" },
    { no: "Z1012001008020", nama: "MELATIKU SOAP ROSE 80GR X 48 PCS" }, { no: "Z1012003008020", nama: "MELATIKU SOAP MINT 80GR X 48 PCS" },
    { no: "Z1021001025010", nama: "KENANGA LOTION ALOE 250ML X 12 BTL" }, { no: "Z1021002025010", nama: "KENANGA LOTION HONEY 250ML X 12 BTL" },
];
const LAMA: Barang[] = [
    { no: "77011010100010", nama: 'ANGGREK KRIM MINT 24 PCS X 100GR "900111"KM01' }, { no: "77011020100010", nama: 'ANGGREK KRIM ROSE 24 PCS X 100GR "900112"KM02' }, { no: "77011020200010", nama: 'ANGGREK KRIM ROSE 12 PCS X 200GR "900113"KM03' },
];
const bagian = (o: Partial<Bagian>): Bagian => ({ klp: "MELATIKU", sub: "SHAMPOO", sub2: "", varian: "ROSE", ukuran: "100ML", isi: "24", kemasan: "BTL", promo: "", revisi: "", ...o });
const kode = (o: Partial<Bagian>, s = pelajariStruktur(FORM, "Z1")) => beriKode(s, bagian(o)).kode;

test("nama dibaca dalam kedua urutan, termasuk ukuran rangkap, jumlah lembar, dan bonus", () => {
    const a = bedahNama("Melatiku Shmp Rose 100 ml x 24 btl"), b = bedahNama('B> ANGGREK KRIM MINT 24 PCS X 100GR "900111"KM01');
    assert.deepEqual([a.kata.join(" "), a.ukuran, a.isi, a.kemasan, a.isiDulu, a.bonus], ["MELATIKU SHMP ROSE", "100ML", "24", "BTL", false, false]);
    assert.deepEqual([b.kata.join(" "), b.ukuran, b.isi, b.kemasan, b.isiDulu, b.bonus, b.kodePrincipal, b.kodeSingkat], ["ANGGREK KRIM MINT", "100GR", "24", "PCS", true, true, "900111", "KM01"]);
    assert.equal(bedahNama("TISU LEMBUT 3PLY 36X480PLY").ukuran, "480S");
    assert.deepEqual(["100ML", "1KG", "135/130ML", "50S", "0.3GR"].map(kodeUkuran), ["0100", "1001", "0135", "0050", "0003"]);
});

test("varian baru memakai nomor sesudah yang terbesar; merek, jenis, dan ukuran yang sudah ada memakai kode lamanya", () => {
    assert.equal(kode({ varian: "ALOE" }), "Z1011003010010");
    assert.equal(kode({ sub: "SOAP", varian: "ALOE", ukuran: "80GR", isi: "48", kemasan: "PCS" }), "Z1012004008020", "nomor 2 yang kosong tidak diisi: bisa jadi milik barang yang sudah dihapus");
    assert.equal(kode({ varian: "LILY", ukuran: "200ML", isi: "12" }), "Z1011002020010");
    assert.equal(kode({ sub: "BALM", varian: "ROSE", ukuran: "5GR", isi: "96", kemasan: "PCS" }), "Z1013001000520");
    const merek = beriKode(pelajariStruktur(FORM, "Z1"), bagian({ klp: "CEMPAKA", sub: "MIST" }));
    assert.deepEqual([merek.kode, merek.baru], ["Z1031001010010", { klp: true, sub: true, varian: true }]);
});

test("varian, jenis, dan merek yang hanya mirip mendapat nomor sendiri; yang persis sama menang", () => {
    const dua = (): Barang[] => [...FORM, { no: "Z1011005010010", nama: "MELATIKU SHMP ROSEMARY 100ML X 24 BTL" }];
    assert.equal(kode({ varian: "ROSEMARY" }), "Z1011003010010", "ROSE sudah ada, ROSEMARY tetap barang baru");
    assert.deepEqual(["ROSE", "ROSEMARY", "ROSEMA"].map((varian) => kode({ varian }, pelajariStruktur(dua(), "Z1"))), ["Z1011001010010", "Z1011005010010", "Z1011006010010"]);
    const s = pelajariStruktur(FORM, "Z1"), hasil = ["BLUEBERRY", "BLUE"].map((varian) => beriKode(s, bagian({ varian })));
    assert.deepEqual(hasil.map((h) => [h.kode, h.sudahAda]), [["Z1011003010010", false], ["Z1011004010010", false]]);
    assert.notEqual(kode({ sub: "SOAPY" }).slice(0, 6), "Z10120");
    assert.equal(beriKode(pelajariStruktur(FORM, "Z1"), bagian({ klp: "MELATI" })).baru.klp, true);
});

test("kode yang sudah terpakai tidak pernah diberikan lagi, juga di antara barang yang ditambahkan bersamaan", () => {
    const s = pelajariStruktur(FORM, "Z1"); s.terpakai.add("Z1011007010010"); // hanya tersisa di Mapping Principal
    const hasil = ["ALOE", "MINT", "HONEY"].map((varian) => beriKode(s, bagian({ varian })).kode);
    assert.deepEqual(hasil, ["Z1011008010010", "Z1011009010010", "Z1011010010010"]);
    assert.equal(beriKode(s, bagian({ varian: "ALOE", ukuran: "200ML" })).kode, "Z1011008020010", "varian yang baru dibuat dikenali barang berikutnya");
    const sama = beriKode(pelajariStruktur(FORM, "Z1"), bagian({}));
    assert.deepEqual([sama.kode, sama.sudahAda], ["Z1011001010010", true], "barang yang sama persis menunjuk kode lamanya, jadi pemeriksaan bisa menolaknya sebagai barang ganda");
    const isiLain = beriKode(pelajariStruktur(FORM, "Z1"), bagian({ isi: "48" }));
    assert.deepEqual([isiLain.kode, isiLain.sudahAda], ["Z1011001010020", false], "isi karton berbeda mengganti angka kemasan");
    assert.equal(kode({ promo: "+1 SOAP" }), "Z1011001010011", "barang promo mengganti angka promo");
});

test("ukuran lain yang kode angkanya sama tidak mendapat kode barang lama", () => {
    const literan: Barang[] = [...FORM, { no: "Z1011001100110", nama: "MELATIKU SHMP ROSE 1L X 12 BTL" }], satu = (ukuran: string) => beriKode(pelajariStruktur(literan, "Z1"), bagian({ ukuran, isi: "12" }));
    assert.deepEqual(["1L", "1.5L", "1KG"].map((u) => [satu(u).kode, satu(u).sudahAda]), [["Z1011001100110", true], ["Z1011001100120", false], ["Z1011001100120", false]]);
    const s = pelajariStruktur(literan, "Z1"), dua = ["1.5L", "1KG", "1.25L"].map((ukuran) => beriKode(s, bagian({ ukuran, isi: "12" })).kode);
    assert.equal(new Set([...dua, "Z1011001100110"]).size, 4, "juga di antara barang yang ditambahkan bersamaan");
    // Principal yang tidak menulis ukuran di kodenya.
    const nol: Barang[] = ["ROSE", "LILY", "MINT"].map((v, i) => ({ no: `Z10110${`0${i + 1}`}000010`, nama: `MELATIKU SHMP ${v} 100ML X 24 BTL` })), h = beriKode(pelajariStruktur(nol, "Z1"), bagian({ ukuran: "200ML" }));
    assert.deepEqual([h.kode, h.sudahAda], ["Z1011001000020", false]);
});

test("titik ribuan dan nol di belakang koma dirapikan sebelum ukurannya dibaca", () => {
    assert.deepEqual(["SHMP 1.000ML X 12", "SHMP 1,500 ML", "SOAP 1.500KG", "SOAP 1.000 KG", "SOAP 0.5KG X 1.000", "SOAP 0.3GR", "SOAP 1.5KG X 24 PCS"].map(angkaRapi),
        ["SHMP 1000ML X 12", "SHMP 1500 ML", "SOAP 1.5KG", "SOAP 1 KG", "SOAP 0.5KG X 1000", "SOAP 0.3GR", "SOAP 1.5KG X 24 PCS"]);
    const b = bedahNama("MELATIKU SHMP ROSE 1.000ML X 12 BTL"); assert.deepEqual([b.ukuran, b.isi, kodeUkuran(b.ukuran)], ["1000ML", "12", kodeUkuran("1000ML")]);
});

test("nomor yang habis: jenis pindah ke nomor merek kedua, varian ditolak dengan jelas", () => {
    const penuh: Barang[] = "123456789".split("").map((n) => ({ no: `Z101${n}001010010`, nama: `MELATIKU JENIS${n}X ROSE 100ML X 24 BTL` }));
    assert.equal(beriKode(pelajariStruktur(penuh, "Z1"), bagian({ sub: "BALM" })).kode, "Z1021001010010");
    const varian: Barang[] = Array.from({ length: 99 }, (_, i) => ({ no: `Z10110${String(i + 1).padStart(2, "0")}010010`, nama: `MELATIKU SHMP WARNA${String.fromCharCode(65 + (i % 26), 65 + Math.floor(i / 26))} 100ML X 24 BTL` }));
    assert.throws(() => beriKode(pelajariStruktur(varian, "Z1"), bagian({ varian: "ALOE" })), /Nomor varian untuk MELATIKU sudah terpakai semua/);
    assert.deepEqual([nomorBaru(["01", "05"], 2), nomorBaru([], 2), nomorBaru(["1", "9"], 1), nomorBaru("123456789", 1)], ["06", "01", "2", null]);
});

test("pola lama: letak angka, urutan nama, dan kode singkatnya mengikuti barang yang sudah ada", () => {
    const s = pelajariStruktur(LAMA, "77");
    assert.deepEqual([s.pola, s.pakaiSingkat, s.pakaiKutip], ["lama", true, true]);
    const h = beriKode(s, bagian({ klp: "ANGGREK", sub: "KRIM", varian: "ALOE", ukuran: "100GR", kemasan: "PCS" }));
    assert.equal(h.kode, "77011030100010"); assert.equal(kodeSingkatBaru(s, "011"), "KM04");
});

test("principal yang belum punya barang sama sekali mulai dari nomor pertama", () => {
    const s = pelajariStruktur(FORM, "Q9");
    assert.deepEqual([s.jumlah, carikan(s, "MAWAR SERUM GLOW 20ML").length], [0, 0]);
    assert.equal(beriKode(s, bagian({ klp: "MAWAR", sub: "SERUM", varian: "GLOW", ukuran: "20ML" })).kode, "Q9011001002010");
    assert.equal(beriKode(s, bagian({ klp: "MAWAR", sub: "TONER", varian: "GLOW", ukuran: "100ML" })).kode, "Q9012001010010");
});

test("kata yang selalu sama di depan nama: merek bila mereknya cuma satu, awalan principal bila dipakai semua mereknya", () => {
    const satu: Barang[] = ["ROSE", "LILY", "MINT", "ALOE", "HONEY", "PLUM"].map((v, i) => ({ no: `Z1011${i % 2}0${i + 1}010010`, nama: `MELATIKU ${i % 2 ? "SHMP" : "SOAP"} ${v} 100ML X 24 BTL` }));
    const a = pelajariStruktur(satu, "Z1"); assert.equal(a.awalan, ""); assert.ok([...a.jalur.values()].every((j) => j.label.klp === "MELATIKU"));
    const semua = pelajariStruktur(FORM.map((x) => ({ ...x, nama: `ZZT ${x.nama}` })), "Z1"); assert.equal(semua.awalan, "ZZT");
    assert.deepEqual([...new Set([...semua.jalur.values()].map((j) => j.label.klp))], ["MELATIKU", "KENANGA"]);
});

test("kelompok lama yang disingkat dan nama baru yang utuh bertemu di kelompok yang sama, dan ukurannya ditulis seragam", () => {
    const s = pelajariStruktur(FORM, "Z1");
    assert.deepEqual(s.jalur.get("0110")!.label, { klp: "MELATIKU", sub: "SHAMPOO", sub2: "" }, "barang lama yang ditulis SHMP memakai kata utuh");
    for (const nama of ["MELATIKU SHAMPOO ALOE 100ML", "MELATIKU SHMP ALOE 100ML", "MELATIKU SHAMPO ALOE 100ML"]) assert.equal(carikan(s, nama)[0].jalur.kode, "0110", nama);
    assert.deepEqual(["100 G", "100 GRAM", "1 LTR", "65/68 G", "10'S"].map(ringkasUkuran), ["100GR", "100GR", "1L", "65/68GR", "10S"]);
    // X yang menempel di kode tipe bukan isi per karton.
    const b = bedahNama('B> ANGGREK CT X605/J DROPS 5KG X 2 PCS "4006947"KM09'); assert.deepEqual([b.ukuran, b.isi, b.kemasan, b.kodeSingkat], ["5KG", "2", "PCS", "KM09"]);
});

test("tanda tambah: PA+ dan PA+++ adalah varian berbeda, dan susu 1+ bukan bagian ukurannya", () => {
    assert.deepEqual([["PA+", "PA+++"], ["1+", "1"], ["1+3", "3+1"], ["BUY 1 GET 2", "BUY 2 GET 1"], ["WHITE + ALOE", "WHITE+ALOE"], ["ALOE & WHITE", "WHITE & ALOE"]].map(([a, b]) => samaNama(a, b)), [false, false, false, false, true, true]);
    const ukuran = (nama: string) => { const b = bedahNama(nama); return [b.kata.join(" "), b.ukuran, b.isi]; };
    assert.deepEqual(ukuran("MELATIKU SUSU MADU 1+ 400GR X 24 BOX"), ["MELATIKU SUSU MADU 1+", "400GR", "24"]);
    assert.deepEqual(ukuran("MELATIKU SUSU MADU 3+800GR X 12 BOX")[1], "800GR");
    assert.deepEqual(["GEL 36+9G X 12 TUBE", "GEL 15+5ML X 12 BTL", "TISU 4 + 2S X 24 PCS", "GEL 20 ML+5 ML X 12 BTL", "SAUS 135/130ML X 24 BTL", "GEL 1.5+0.5KG X 6 BAG", "GEL 90+110G X 6 BAG", "GEL 24 PCS X 1,5+0,5L", "GEL 24 PCS X 90+110G"].map((n) => bedahNama(n).ukuran),
        ["36+9GR", "15+5ML", "4+2S", "20ML+5ML", "135/130ML", "1.5+0.5KG", "90+110GR", "1.5+0.5L", "90+110GR"]);
});
