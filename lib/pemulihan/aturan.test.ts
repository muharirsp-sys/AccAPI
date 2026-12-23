/* Uji aturan murni Pusat Pemulihan + cetakan formulir (Q962, Q971, Q976, Q979, Q1097). Caller: npm test. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { PDFDocument } from "pdf-lib";
import { JENIS_GANGGUAN, STATUS_DOKUMEN, awalanNomor, bolehKe, formulirUntuk, galatTutup, gangguanOrder, nomorFormulir, unitSah, type StatusDokumen } from "./aturan";
import { FORMULIR } from "./formulir";
import { formulirPdf } from "./formulir-pdf";

const SQL = readFileSync(new URL("../../db/migrations/0058_pemulihan.sql", import.meta.url), "utf8");

test("20 formulir F01–F20 lengkap, satu nomor satu lembar", () => {
    assert.deepEqual(FORMULIR.map((f) => f.kode), Array.from({ length: 20 }, (_, i) => `F${String(i + 1).padStart(2, "0")}`));
    for (const f of FORMULIR) assert.ok(f.kepala.length === 4 && f.kolom.length >= 5 && f.ttd.length >= 3 && f.petunjuk, f.kode);
    assert.equal(nomorFormulir(awalanNomor("2026-12-23", "KINO", "F03"), 7), "MAN-20261223-KINO-F03-00007");
    assert.equal(unitSah(" kino "), "KINO");
    assert.equal(unitSah("GUDANG 1"), null);
});
test("status dan jenis gangguan sama dengan CHECK migrasi", () => {
    const daftar = (nama: string) => [...SQL.match(new RegExp(`CONSTRAINT ${nama} CHECK \\(\\w+ IN \\(([^)]*)\\)`))![1].matchAll(/'(\w+)'/g)].map((m) => m[1]).sort();
    assert.deepEqual(daftar("dokumen_manual_status"), Object.keys(STATUS_DOKUMEN).sort());
    assert.deepEqual(daftar("insiden_gangguan_jenis"), Object.keys(JENIS_GANGGUAN).sort());
});
test("perpindahan status: yang selesai tidak berubah, yang hilang boleh ditemukan lagi", () => {
    for (const s of ["sudah_ada", "diproses", "batal", "rusak"] as StatusDokumen[]) for (const ke of Object.keys(STATUS_DOKUMEN)) assert.equal(bolehKe(s, ke), false, `${s} -> ${ke}`);
    assert.ok(bolehKe("dicetak", "dicatat") && bolehKe("hilang", "dicatat") && bolehKe("tidak_pasti", "diproses"));
    assert.equal(bolehKe("dicetak", "diproses"), false);
});
test("galatTutup: harus pulih, formulir selesai, susulan diputus", () => {
    const i = { pulih: "x", ditutupPada: null };
    assert.equal(galatTutup(i, { dokumen: 0, susulan: 0 }), null);
    assert.match(galatTutup({ ...i, pulih: null }, { dokumen: 0, susulan: 0 })!, /jam pulih/);
    assert.match(galatTutup(i, { dokumen: 2, susulan: 0 })!, /2 formulir/);
    assert.match(galatTutup(i, { dokumen: 0, susulan: 1 })!, /susulan/);
    assert.ok(galatTutup({ ...i, ditutupPada: "x" }, { dokumen: 0, susulan: 0 }));
});
test("gangguanOrder: tanggal WITA, AI tidak dihitung, yang belum ditutup didahulukan", () => {
    const g = { id: 1, jenis: "accurate", mulai: "2026-12-21T17:00:00Z", pulih: "2026-12-22T04:00:00Z", ditutupPada: null }; // 22 Des 01.00–12.00 WITA
    assert.equal(gangguanOrder("2026-12-22", [g])?.id, 1);
    assert.equal(gangguanOrder("2026-12-21", [g]), null);
    assert.equal(gangguanOrder("2026-12-23", [g]), null);
    assert.equal(gangguanOrder("2026-12-30", [{ ...g, pulih: null }])?.id, 1);
    assert.equal(gangguanOrder("2026-12-22", [{ ...g, jenis: "ai" }]), null);
    assert.equal(gangguanOrder("2026-12-22", [{ ...g, ditutupPada: "x" }, { ...g, id: 2, jenis: "dms" }])?.id, 2);
});
test("formulirUntuk: halaman anak ikut, halaman lain kosong", () => {
    assert.ok(formulirUntuk("/form-kontrol/visit/C-1").includes("F02"));
    assert.deepEqual(formulirUntuk("/kasir-lain"), []);
    assert.deepEqual(formulirUntuk(null), []);
});
test("formulirPdf: paket = sampul + 20 lembar; F01 dari JKS menambah halaman bila tidak muat", async () => {
    const hal = async (b: Uint8Array) => (await PDFDocument.load(b)).getPages();
    const paket = await hal(await formulirPdf(FORMULIR.map((f) => ({ kode: f.kode })), { sampul: true }));
    assert.equal(paket.length, 21);
    assert.ok(paket[16].getWidth() > paket[16].getHeight(), "F16 mendatar");
    assert.equal((await hal(await formulirPdf([{ kode: "F01", baris: Array.from({ length: 25 }, (_, i) => [`TOKO ${i} – “uji” 店`]) }]))).length, 3);
    await assert.rejects(formulirPdf([{ kode: "F99" }]));
});
