/* Uji ./nama (nama rekaan): kata utuh, urutan ukuran lalu isi, dan kode, angka, serta kata yang artinya tidak pasti tetap seperti aslinya. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { kataSama, perjelas, rapikanNama, tandaHilang } from "./nama.ts";

test("singkatan yang dikenal ditulis utuh, sesuai principalnya", () => {
    const uji: [string, string, string][] = [
        ["MELATIKU SHMP B.MIST ORI", "Z1", "MELATIKU SHAMPOO BODY MIST ORIGINAL"], ["MELATIKU B. WASH F.WASH", "Z1", "MELATIKU BODY WASH FACE WASH"],
        ["MELATIKU BCL REF", "F4", "MELATIKU BODY CLEANSER REFILL"], ["MELATIKU BCL REF", "Z1", "MELATIKU BCL REF"], ["MELATIKU FRESH&CLEAN", "Z1", "MELATIKU FRESH & CLEAN"],
    ];
    for (const [asal, kode2, jadi] of uji) assert.equal(perjelas(asal, kode2), jadi, `${kode2} ${asal}`);
});

test("yang bukan singkatan tidak tersentuh: bagian kata, kode barang di depan, merek dua huruf, dan kode di ujung nama", () => {
    for (const nama of ["MELATIKU CONDENSED DW 100GR X 24 PCS", "A&B ROSE 100GR X 24 PCS", 'MELATIKU ROSE 100GR X 24 PCS "SHMP01"SHMP']) assert.equal(rapikanNama(nama, "Z1"), nama);
    assert.equal(rapikanNama("F601A-BND DH AIR F APPLE 75GRX72PCS BND", "U3"), "F601A-BND DAHLIA AIR FRESHENER APPLE 75GR X 72 PCS BANDED");
    for (const nama of ["F60G-BND SABUN", "AB12 L SABUN"]) assert.equal(rapikanNama(nama, "Z1"), nama, "angka yang menempel pada huruf adalah kode");
    for (const [nama, kode2] of [["VITAMIN C GEL 100ML", "K1"], ["VITAMIN C AMERICA", "K1"], ["SIRUP VITAMIN C PANDAN", "A1"], ["VITAMIN A DANDRUFF", "19"]]) assert.equal(rapikanNama(nama, kode2), nama, "huruf tunggal tanpa titik bukan singkatan");
});

test("kata yang hurufnya berurutan tetapi berbeda tidak dianggap sama", () => {
    for (const [a, b] of [["ROSE", "ROSEMARY"], ["COCO", "COCONUT"], ["BLUE", "BLUEBERRY"], ["CARE", "CARAMEL"], ["SOFT", "SOFTENER"], ["PEA", "PEARL"], ["CREAM", "CREAMER"]]) assert.ok(!kataSama(a, b) && !kataSama(b, a), `${a} ${b}`);
    assert.ok(kataSama("SHMP", "SHAMPOO") && kataSama("LVNDR", "LAVENDER") && kataSama("ROSE", "ROSE"));
});

test("nama lama ditulis ulang: ukuran dulu lalu isi per karton, satuannya seragam, angkanya tetap", () => {
    const uji: [string, string][] = [
        ['ANGGREK KRIM MINT 24 PCS X 100G "900111"KM01', 'ANGGREK KRIM MINT 100GR X 24 PCS "900111"KM01'], ['B>ANGGREK KRIM 12PCSX1LTR"900112"KM02', 'B> ANGGREK KRIM 1L X 12 PCS "900112"KM02'],
        ["MELATIKU BISKUIT 30 PCS X 70/68GR", "MELATIKU BISKUIT 70/68GR X 30 PCS"], ["MELATIKU BISKUIT 42X208GR PACK", "MELATIKU BISKUIT 208GR X 42 PACK"], ["MELATIKU TISU 45'S X24 PACK", "MELATIKU TISU 45S X 24 PACK"],
        ["MELATIKU SHMP 1.000 ML X 12BTL +50ML", "MELATIKU SHAMPOO 1000ML X 12 BTL +50ML"], ["ANGGREK CT X605/J DROPS 5KG X 2 PCS", "ANGGREK CT X605/J DROPS 5KG X 2 PCS"],
        ["MELATIKU TISU BASAH 3X10'S X 48 PACK", "MELATIKU TISU BASAH 3X10S X 48 PACK"], ["MELATIKU PERMEN 12X8S COOL X 576 PCS", "MELATIKU PERMEN 12X8S COOL X 576 PCS"], ["MELATIKU TISU 48 PACK X 3X10S", "MELATIKU TISU 48 PACK X 3X10S"],
        ["MELATIKU CHOCO MIX 12 PCSX500GR", "MELATIKU CHOCO MIX 500GR X 12 PCS"], ["MELATIKU B. WSH", "MELATIKU BODY WASH"],
    ];
    for (const [asal, jadi] of uji) { assert.equal(rapikanNama(asal, "Z1"), jadi); assert.equal(rapikanNama(jadi, "Z1"), jadi, "diulang hasilnya sama"); }
});

test("angka, huruf tunggal, dan tanda tambah yang berbeda diketahui; singkatan satu huruf dan jarak penulisan tidak dihitung beda", () => {
    assert.deepEqual([["VITAMIN C", "VITAMIN E"], ["SPF 30 PA+++", "SPF 30 PA+"], ["LILIN 8H", "LILIN 10H"], ["MADU 1+", "MADU 1"]].map(([a, b]) => tandaHilang(a, b)), [["C"], ["PA+++"], ["8H"], ["1+"]]);
    assert.deepEqual([["S. FLOWER", "SWEET FLOWER"], ["WHITE + ALOE", "WHITE+ALOE"], ["ROSE", "MELATI"]].map(([a, b]) => tandaHilang(a, b)), [[], [], []]);
    assert.deepEqual([["DRY", "DAIRY"], ["SKY", "SILKY"], ["SLKY", "SILKY"], ["SHMP", "SHAMPOO"]].map(([a, b]) => kataSama(a, b)), [false, false, true, true]);
});
