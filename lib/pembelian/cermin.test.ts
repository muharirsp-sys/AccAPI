/* Uji bentuk PO Accurate (bentuk nyata 26 Des 2026, isi contoh): sisa dalam satuan terkecil, baris yang sudah ditutup tidak ditunggu, bentuk yang tidak dikenal ditolak. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { barisPo } from "./cermin.ts";

const po = (o: object = {}) => ({ id: 7, number: "PO.2026.12.00007", transDate: "12/12/2026", status: "WAITING", vendor: { name: "PT CONTOH" }, description: "", detailItem: [
    { item: { no: "B1", name: "BARANG 1" }, quantity: 2, unitRatio: 48, quantityDefault: 96, remainingQuantity: 48, closed: false, manualClosed: false },
    { item: { no: "B2", name: "BARANG 2" }, quantity: 1, unitRatio: 12, quantityDefault: 12, remainingQuantity: 12, closed: false, manualClosed: true }], ...o });
test("PO yang belum selesai: sisa per barang", () => {
    const p = barisPo(po());
    assert.ok(p && p !== "selesai");
    assert.deepEqual([p.nomor, p.tanggal, p.pemasok, p.barang.map((b) => [b.itemNo, b.jumlah, b.sisa])], ["PO.2026.12.00007", "2026-12-12", "PT CONTOH", [["B1", 96, 48], ["B2", 12, 0]]]);
});
test("PO selesai dibuang, bentuk asing ditolak", () => {
    assert.equal(barisPo(po({ status: "FULLRECEIVED" })), "selesai");
    assert.equal(barisPo(po({ detailItem: [{ item: { no: "B1" }, quantityDefault: 5, remainingQuantity: 0 }] })), "selesai");
    for (const o of [{ transDate: "" }, { status: "" }, { detailItem: undefined }, { detailItem: [{ item: { no: "B1" }, quantityDefault: 5 }] }]) assert.equal(barisPo(po(o)), null, JSON.stringify(o));
});
