/* P0.2 + P0.3 (owner 21 Des 2026), bagian murni yang juga jalan di CI (tanpa DB): status identitas toko vs pelanggan Accurate, kalimatnya,
 * dan daftar nota rebutan yang menunggu keputusan Incaso. Uji Postgres: identitas-nota-pg.test.ts. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { DIBUANG_REBUTAN, keteranganPelanggan, notaRebutanMenunggu, statusPelanggan } from "./constants.ts";

const c = (customerNo: string, divisi: string, aktif = true) => ({ customerNo, divisi, aktif });

test("statusPelanggan: satu aktif di divisi = cocok; lebih = ganda; nonaktif; divisi lain; tidak ada", () => {
    assert.deepEqual(statusPelanggan([c("C-1-CS", " cussons "), c("C-1-GD", "GODREJ")], "CUSSONS"), { status: "cocok" });
    assert.deepEqual(statusPelanggan([c("C-1-CS", "CUSSONS"), c("C-1", "CUSSONS")], "cussons"), { status: "ganda" });
    assert.deepEqual(statusPelanggan([c("C-1-CS", "CUSSONS", false), c("C-1-GD", "GODREJ")], "CUSSONS"), { status: "nonaktif" });
    assert.deepEqual(statusPelanggan([c("C-1-KN", "KINO NON FOOD"), c("C-1-GD", "GODREJ"), c("C-1-MS", "MSM", false)], "CUSSONS"),
        { status: "divisi_lain", divisi: ["GODREJ", "KINO NON FOOD"] });
    assert.deepEqual(statusPelanggan([c("C-1-GD", "GODREJ", false)], "CUSSONS"), { status: "tidak_ada" });
    assert.deepEqual(statusPelanggan([], "CUSSONS"), { status: "tidak_ada" });
    // Dua BARIS bernomor sama (customerNo tidak unik di skema) = ganda, sama dengan pencari limit/nota (bacaPelangganCabang).
    assert.deepEqual(statusPelanggan([c("C-1-CS", "CUSSONS"), c("c-1-cs ", "CUSSONS")], "CUSSONS"), { status: "ganda" });
});

test("keteranganPelanggan: cocok tanpa keterangan; lainnya menyebut divisi dan PIC", () => {
    assert.equal(keteranganPelanggan({ status: "cocok" }, "CUSSONS"), null);
    const k = keteranganPelanggan({ status: "divisi_lain", divisi: ["GODREJ", "MSM"] }, "cussons");
    assert.equal(k?.label, "Belum di divisi ini");
    assert.match(k?.kalimat ?? "", /pelanggan CUSSONS \(terdaftar di GODREJ, MSM\).*langsung didaftarkan ke CUSSONS/);
    assert.match(keteranganPelanggan({ status: "ganda" }, "CUSSONS")?.kalimat ?? "", /Admin Master/);
});

test("notaRebutanMenunggu: hanya baris berpenanda sistem yang belum aktif di form mana pun", () => {
    const n = (fakturId: number, dibuangOleh: string | null, nomor = `INV/${fakturId}`) =>
        ({ fakturId, nomor, custName: "TOKO A", sisa: "400000", dibuangPada: dibuangOleh ? "2026-12-22T00:00:00Z" : null, dibuangOleh });
    const forms = [
        { formId: 1, salesCode: "S-A", salesName: "SALES A", nota: [n(1, DIBUANG_REBUTAN), n(2, DIBUANG_REBUTAN), n(3, "INCASO"), n(4, null)] },
        { formId: 2, salesCode: "S-B", salesName: "SALES B", nota: [n(1, DIBUANG_REBUTAN), n(2, null)] },
    ];
    assert.deepEqual(notaRebutanMenunggu(forms), [{ fakturId: 1, nomor: "INV/1", custName: "TOKO A", sisa: 400000,
        pengklaim: [{ formId: 1, salesCode: "S-A", salesName: "SALES A" }, { formId: 2, salesCode: "S-B", salesName: "SALES B" }] }]);
});
