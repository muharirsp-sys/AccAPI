/* Uji bentuk dokumen Accurate yang dipakai layar gudang (bentuk nyata 25 Des 2026, isi contoh): LPB dan pindah gudang menjadi baris satuan dasar; bentuk yang tidak dikenal ditolak, tidak ditebak. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { barisLpb, barisPindah } from "./cermin.ts";

const lpb = (o: object = {}) => ({ id: 5, number: "LPB/2612/0005", transDate: "24/12/2026", vendor: { name: "PT CONTOH" }, branch: { name: "DIVISI A" }, detailItem: [
    { id: 51, item: { no: "B1", name: "BARANG 1" }, quantity: 2, unitRatio: 12, quantityDefault: 24, purchaseAmountBase: 48_000, warehouse: { name: "GD01" }, purchaseOrder: { number: "PO-9" } },
    { id: 52, item: { no: "B2", name: "BARANG 2" }, quantity: 3, unitRatio: 6, warehouse: { name: "GD01" } },
    { id: 53, item: { no: "JASA", name: "ONGKIR" }, quantity: 1, unitRatio: 1, warehouse: null }], ...o });
test("LPB: tiap baris dalam satuan dasar, baris tanpa gudang tidak ikut", () => {
    const b = barisLpb(lpb())!;
    assert.deepEqual(b.map((x) => [x.barisId, x.itemNo, x.jumlah, x.gudang, x.po, x.tanggal]), [[51, "B1", 24, "GD01", "PO-9", "2026-12-24"], [52, "B2", 18, "GD01", "", "2026-12-24"]]);
    assert.deepEqual([b[0].pemasok, b[0].divisi, b[0].nomor], ["PT CONTOH", "DIVISI A", "LPB/2612/0005"]);
    assert.deepEqual(b.map((x) => x.harga), [2000, null], "harga per satuan dasar; tidak ada nilainya = belum diketahui, bukan nol");
    assert.deepEqual(barisLpb(lpb({ detailItem: [] })), []);
});
test("LPB yang bentuknya tidak dikenal ditolak utuh, bukan sebagian", () => {
    for (const o of [{ transDate: "2026-12-24" }, { number: "" }, { id: 0 }, { detailItem: undefined }, { detailItem: [{ id: 1, item: { no: "B1" }, warehouse: { name: "GD01" } }] }, { detailItem: [{ id: 1, item: {}, quantityDefault: 1, warehouse: { name: "GD01" } }] }])
        assert.equal(barisLpb(lpb(o)), null, JSON.stringify(o));
});
const pindah = (o: object = {}) => ({ id: 8, number: "IT.2026.12.00008", transDate: "20/12/2026", itemTransferType: "TRANSFER_OUT", itemTransferOutStatus: "SENDING", warehouse: { name: "GD01" }, referenceWarehouse: { name: "GD0BS" }, description: " barang rusak ",
    detailItem: [{ item: { no: "B1", name: "BARANG 1" }, quantity: 2, unitRatio: 12, receivedQuantity: 1 }], ...o });
test("pindah gudang: dari kiriman, jumlah dan yang diterima dalam satuan dasar", () => {
    const p = barisPindah(pindah());
    assert.ok(p && p !== "masuk");
    assert.deepEqual([p.asal, p.tujuan, p.status, p.keterangan, p.barang], ["GD01", "GD0BS", "SENDING", "barang rusak", [{ itemNo: "B1", nama: "BARANG 1", jumlah: 24, diterima: 12 }]]);
    assert.equal(barisPindah(pindah({ itemTransferType: "TRANSFER_IN" })), "masuk");
    for (const o of [{ itemTransferType: "LAIN" }, { itemTransferOutStatus: "" }, { referenceWarehouse: null }, { detailItem: [{ item: { no: "B1" } }] }]) assert.equal(barisPindah(pindah(o)), null, JSON.stringify(o));
});
