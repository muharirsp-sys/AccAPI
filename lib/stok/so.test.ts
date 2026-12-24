/* Bacaan Sales Order Accurate -> baris yang belum difakturkan, dan webhook SALES_ORDER. Bentuknya mengikuti jawaban nyata 24 Des 2026; isinya rekaan. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { soDariWebhook } from "../accurate-webhook.ts";
import { barisSo } from "./so.ts";

const L = (id: number, no: string, x: object = {}) => ({ id, item: { no }, quantityDefault: 48, shipQuantity: 0, closed: false, manualClosed: false, warehouse: { name: "GUDANG CONTOH" }, ...x });
const SO = (x: object = {}) => ({ number: "SO.1", transDate: "20/12/2026", status: "QUEUE", customer: { customerNo: "C-1", name: "TOKO CONTOH" }, detailItem: [L(1, "A")], ...x });

test("baris SO: sisa = pesanan dikurangi yang sudah difakturkan, satuan dasar", () => {
    assert.deepEqual(barisSo(SO()), [{ barisId: 1, soNo: "SO.1", tanggal: "2026-12-20", customerNo: "C-1", toko: "TOKO CONTOH", itemNo: "A", gudang: "GUDANG CONTOH", sisa: 48 }]);
    const h = barisSo(SO({ status: "WAITING", detailItem: [L(1, "A", { shipQuantity: 24 }), L(2, "B", { shipQuantity: 48 }), L(3, "C", { closed: true }), L(4, "D", { manualClosed: true }), L(5, "E", { shipQuantity: null, warehouse: null })] }))!;
    assert.deepEqual(h.map((b) => [b.itemNo, b.sisa, b.gudang]), [["A", 24, "GUDANG CONTOH"], ["E", 48, ""]]);
});
test("SO selesai, ditutup, atau draf tidak menahan stok; bentuk asing ditolak, bukan dianggap kosong", () => {
    for (const status of ["PROCEED", "CLOSED", "DRAFT"]) assert.deepEqual(barisSo(SO({ status })), [], status);
    for (const rusak of [SO({ transDate: "2026-12-20" }), SO({ number: "" }), SO({ detailItem: undefined }), SO({ status: undefined }), SO({ detailItem: [L(1, "A", { quantityDefault: "48" })] }), SO({ detailItem: [L(1, "")] })]) assert.equal(barisSo(rusak), null);
});
test("webhook SALES_ORDER: aksi terakhir per SO; jenis lain dan id rusak dilewati", () => {
    const kirim = (type: string, data: object[]) => ({ databaseId: 1, type, data });
    assert.deepEqual(soDariWebhook([kirim("SALES_ORDER", [{ salesOrderId: 7, salesOrderNo: "SO.7", action: "WRITE" }, { salesOrderId: 8, action: "WRITE" }, { salesOrderId: "x", action: "WRITE" }]),
        kirim("SALES_ORDER", [{ salesOrderId: 7, salesOrderNo: "SO.7", action: "DELETE" }]), kirim("SALES_RETURN", [{ salesReturnId: 9, action: "WRITE" }])]), [{ id: 7, dihapus: true }, { id: 8, dihapus: false }]);
    assert.deepEqual(soDariWebhook(null), []);
});
