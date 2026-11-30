/* Baris mapping dan baris Detail di bawah diambil dari workbook admin (`Integrasi\Heinz\Heinz.xlsx`, invoice IN-217758 dst.,
   dibaca 28 Nov 2026) beserta FixB Qty / FixB Sat / FixB Harga yang dihitung Excel-nya — bukan angka karangan.
   Cabang JRG dan 900053 diuji langsung pada rumusnya karena contoh workbook tidak memuatnya. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { fixBarisHeinz, parseInvoiceHeinz, siapkanPeta } from "./heinz-dome-invoice.ts";

const PETA = siapkanPeta([
    { kodeBarangWin: "A1011000045010", kodePcpl: "100241", satuan: "PCH", isi: 12, kdWin: "A1011000045010" },
    // Kode barang yang sama punya dua kode principal: acuan + ISI diambil dari baris PERTAMA (100225), bukan baris SKU-nya.
    { kodeBarangWin: "A1011000060010", kodePcpl: "100225", satuan: "PCH", isi: 12, kdWin: "A1011000060010" },
    { kodeBarangWin: "A1011000060010", kodePcpl: "100242", satuan: "PCH", isi: 99, kdWin: "A1011000060010" },
    { kodeBarangWin: "A1041005009010", kodePcpl: "460172", satuan: "PCS", isi: 48, kdWin: "A1041005009010" },
    { kodeBarangWin: "A1011000006210", kodePcpl: "100189", satuan: "PCH", isi: 48, kdWin: "A1011000006210" },
    { kodeBarangWin: "A1011000006210", kodePcpl: "100240", satuan: "PCH", isi: 48, kdWin: "A1011000006210" },
    { kodeBarangWin: "A1092001045010", kodePcpl: "400129", satuan: "BTL", isi: 12, kdWin: "A1092001045010" },
    { kodeBarangWin: "A1092001045010", kodePcpl: "400135", satuan: "BTL", isi: 12, kdWin: "A1092001045010" },
    { kodeBarangWin: "A1011000060011", kodePcpl: "100999", satuan: "PCH", isi: Number("(blank)"), kdWin: "A1011000060011" },
]);
const item = (sku: string, eaches: number, harga: string, diskon = "", lain: Record<string, unknown> = {}) => ({
    invoice_number: "IN-217758", type: "SD", line_number: "1", distributor_stock_keeping_unit: sku, unit_quantity: eaches, unit: "PC",
    eaches_quantity: eaches, unit_price: harga, discount_percentage: diskon, ...lain,
});

test("aturan workbook: tidak utuh = satuan mapping harga apa adanya; karton utuh = KRT, harga × ISI", () => {
    const hasil = parseInvoiceHeinz([
        item("100241", 2, "11135.17"), item("100242", 2, "17156.25"), item("460172", 48, "1467.06"),
        item("100240", 48, "1441.44", "0+2+0"), item("400135", 6, "13574.33", "0+23.68+0"),
    ], PETA);
    assert.deepEqual(hasil.issues, []);
    // Harga = FixB Harga Win dibulatkan 1 desimal menjauhi nol, persis faktur Accurate 30 Nov (HZ02776: 69189.1; 17156.25 -> 17156.3).
    assert.deepEqual(hasil.lines.map((line) => [line.itemNo, line.qty, line.unit, line.price]), [
        ["A1011000045010", 2, "PCH", 11135.2], ["A1011000060010", 2, "PCH", 17156.3], ["A1041005009010", 1, "KRT", 70418.9],
        ["A1011000006210", 1, "KRT", 69189.1], ["A1092001045010", 6, "BTL", 13574.3],
    ]);
    assert.deepEqual(hasil.lines[3].discounts, [{ position: 2, percent: 2 }]);
    assert.deepEqual(hasil.lines[4].discounts, [{ position: 2, percent: 23.68 }]);
});

test("cabang rumus FixB Sat / FixB Harga: 900053 selalu PCS, JRG tetap JRG, unit CTN tidak dikali ISI lagi", () => {
    assert.deepEqual(fixBarisHeinz({ eaches: 24, unit: "PC", price: 1000, satuan: "PCH", isi: 12, kodeAcuan: "900053" }), { qty: 2, unit: "PCS", price: 1000 });
    assert.deepEqual(fixBarisHeinz({ eaches: 5, unit: "CTN", price: 102528, satuan: "JRG", isi: 1, kodeAcuan: "190070" }), { qty: 5, unit: "JRG", price: 102528 });
    assert.deepEqual(fixBarisHeinz({ eaches: 24, unit: "CTN", price: 300000, satuan: "PCH", isi: 12, kodeAcuan: "1" }), { qty: 2, unit: "KRT", price: 300000 });
    assert.deepEqual(fixBarisHeinz({ eaches: 3, unit: "PC", price: 50000, satuan: "KRT", isi: 12, kodeAcuan: "1" }), { qty: 3, unit: "KRT", price: 600000 });
});

test("gagal tertutup: SKU tak termapping, ISI kosong, atau diskon berbentuk lain menahan INVOICE-nya utuh", () => {
    const lain = { invoice_number: "IN-217759" };
    const hasil = parseInvoiceHeinz([
        item("100241", 2, "11135.17"), item("999999", 1, "5000"),
        item("100242", 2, "17156.25", "", lain),
        item("100999", 2, "1000", "", { invoice_number: "IN-217760" }),
        item("100241", 2, "11135.17", "5%", { invoice_number: "IN-217761" }),
    ], PETA);
    assert.deepEqual(hasil.lines.map((line) => line.invoiceNo), ["IN-217759"]);
    assert.deepEqual(hasil.unmappedProducts, ["999999"]);
    assert.equal(hasil.issues.length, 3);
    assert.match(hasil.issues[0], /IN-217758 ditahan utuh \(1 baris lain ikut ditahan\).*999999/);
});
