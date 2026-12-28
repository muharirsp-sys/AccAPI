/**
 * Tujuan: berkas Retur Pembelian di Konsol — total retur satu barang di semua baris dan sheet tidak melebihi stok GD0BS (dulu stok 10 dengan
 *   tiga baris @10 = 30 diretur), dan stok per barang dari get-stock.do selalu menyebut gudang.
 * Caller: npm test (tsx --test). Side Effects: tidak ada; Accurate tiruan.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import { parsePurchaseReturnBulkSaveWorkbook } from "../app/(dashboard)/api-wrapper/parsers/purchaseReturnBulkSave.ts";

const KEPALA = ["KODE BARANG", "HARGA", "QTY", "BRANCHID", "BRANCHNAME", "VENDORNO"];
type Bebas = Record<string, unknown>;

async function baca(sheet: Record<string, Array<[string, number]>>, stokMassal: Bebas[], stokSatuan?: (p: Bebas) => unknown) {
    const wb = XLSX.utils.book_new();
    for (const [nama, baris] of Object.entries(sheet)) {
        XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([KEPALA, ...baris.map(([kode, qty]) => [kode, 1000, qty, 50, "CABANG A", "PEMASOK-1"])]), nama);
    }
    const satuan: Bebas[] = [];
    const accurateFetch = async (path: string, _m: string, p?: unknown) => {
        if (path.includes("warehouse")) return { s: true, d: [{ id: 7, name: "GD0BS" }] };
        if (path.includes("list-stock")) return { s: true, d: stokMassal, sp: { pageCount: 1 } };
        if (path.includes("get-stock") && stokSatuan) { satuan.push(p as Bebas); return stokSatuan(p as Bebas); }
        throw new Error(`tak terduga: ${path}`);
    };
    const hasil = await parsePurchaseReturnBulkSaveWorkbook({ workbook: wb, routeKey: "purchaseReturnBulkSave", trxDate: "2026-12-24", accurateFetch } as unknown as Parameters<typeof parsePurchaseReturnBulkSaveWorkbook>[0]);
    const dokumen = (hasil.payload as Array<{ detailItem: Array<{ itemNo: string; quantity: number }> }>).map((d) => d.detailItem.map((x) => [x.itemNo, x.quantity]));
    return { ...hasil, dokumen, satuan };
}

test("stok 10, barang sama di tiga baris dua sheet @ 6: retur 6 + 4, sisanya dan sheet kedua masuk peringatan", async () => {
    const r = await baca({ A: [["BRG001", 6], ["brg001", 6], ["BRG002", 2]], B: [["BRG001", 6]] }, [{ no: "BRG001", quantity: 10 }, { no: "BRG002", quantity: 5 }]);
    assert.deepEqual(r.dokumen, [[["BRG001", 6], ["brg001", 4], ["BRG002", 2]]]);
    assert.deepEqual(r.reportRows.map((x: Bebas) => [x.Sheet, x["Qty di Excel"], x["Qty yang Disesuaikan"], x["Sisa yang Harus Dipenuhi"]]), [["A", 6, 4, 2], ["B", 6, 0, 6]]);
    assert.match(r.warnings.join(" | "), /Sheet A: 1 barang disesuaikan.*Sheet B: .*tidak punya barang yang bisa diproses/);
});

test("stok cukup: jumlah di berkas tidak berubah dan tanpa peringatan", async () => {
    const r = await baca({ A: [["BRG001", 6], ["BRG001", 4]] }, [{ no: "BRG001", quantity: 10 }]);
    assert.deepEqual([r.dokumen, r.warnings], [[[["BRG001", 6], ["BRG001", 4]]], []]);
});

test("barang tidak ada di daftar stok: get-stock.do {availableStock} terbaca, selalu dengan nama gudang", async () => {
    const r = await baca({ A: [["BRG009", 8]] }, [], (p) => p.warehouseName ? { s: true, d: { availableStock: 3 } } : { s: true, d: { availableStock: 500 } });
    assert.deepEqual([r.dokumen, r.satuan], [[[["BRG009", 3]]], [{ no: "BRG009", warehouseName: "GD0BS" }]]);
    // Gudang tidak terbaca: ditolak dengan peringatan, bukan memakai stok semua gudang.
    await assert.rejects(baca({ A: [["BRG009", 8]] }, [], (p) => { if (p.warehouseName) throw new Error("Accurate sibuk"); return { s: true, d: { availableStock: 500 } }; }), /BRG009: Accurate sibuk/);
});
