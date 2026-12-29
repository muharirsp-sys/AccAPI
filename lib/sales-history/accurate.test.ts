import assert from "node:assert/strict";
import test from "node:test";
import { fakturKeHistory, HAPUS_SALINAN, SUMBER_ACCURATE } from "./accurate";

// Potongan nyata INV/2605/HZ00075 (produksi) — nilai harapan = baris berkas closing Mei 2026 untuk faktur yang sama.
const faktur = {
    number: "INV/2605/HZ00075", transDate: "02/05/2026", branchName: "HEINZ", description: "IN-186062",
    customer: { name: "ANNISA, TK {C-ANN028}", customerNo: "C-ANN028-HZ", npwpNo: "" },
    detailItem: [
        { item: { no: "X-SAMPAH", name: "BARANG LAIN" }, quantity: 1, itemUnit: { name: "PCS" }, unitPrice: 10, grossAmount: 10, itemCashDiscount: 0, dppAmount: 10, tax1Amount: 1.1 },
        { item: { no: "A1011000060010", name: "ABC KECAP MANIS 600 GR X 12 PCH" }, quantity: 5, itemUnit: { name: "KRT" }, unitPrice: 205875.6,
          itemDiscPercent: "0+10+0", itemCashDiscount: 102937.8, grossAmount: 1029378, salesAmount: 926440.2, dppAmount: 926440.2, tax1Amount: 101908.422 },
    ],
};
const principal = (kode: string) => ({ "X-SAMPAH": "Toko Aswan", A1011000060010: "HEINZ ABC INDONESIA, PT" } as Record<string, string>)[kode] ?? "";

test("faktur Accurate dipetakan sama dengan baris berkas closing", () => {
    const h = fakturKeHistory(JSON.stringify(faktur), principal, new Set(["HEINZ ABC INDONESIA, PT"]));
    assert.ok(h);
    assert.equal(h.kodeCust, "C-ANN028");
    assert.equal(h.tanggal, "2026-05-02");
    assert.equal(h.principal, "HEINZ ABC INDONESIA, PT"); // charField1 sampah di baris pertama tidak menang
    const b = h.items[1];
    assert.deepEqual([b.qty, b.satuan, b.hargaSatuan, b.hargaTotal, b.diskonRp, b.dpp, b.ppn, b.keterangan],
        [5, "KRT", 205875.6, 1029378, 102937.8, 926440.2, 101908.422, "IN-186062"]);
});

test("ADNA SENTRAL NIAGA disatukan ke GUMINDO BOGAMANIS; tanpa rincian = null", () => {
    const h = fakturKeHistory(faktur, () => "ADNA SENTRAL NIAGA, PT", new Set());
    assert.equal(h?.principal, "GUMINDO BOGAMANIS, PT");
    assert.equal(fakturKeHistory({ ...faktur, detailItem: undefined }, principal, new Set()), null);
    assert.equal(fakturKeHistory({ ...faktur, number: "SR/2605/1" }, principal, new Set()), null);
});

test("menghapus salinan satu faktur mencari lewat nomor faktur dan tidak menyentuh baris berkas closing", async () => {
    process.env.SALES_HISTORY_DATABASE_URL = ":memory:";
    const { ensureSalesHistorySchema, salesClient } = await import("./db");
    await ensureSalesHistorySchema();
    for (const [ref, asal] of [["INV/1", SUMBER_ACCURATE], ["INV/1", "closing.csv"], ["INV/2", SUMBER_ACCURATE]]) await salesClient.execute({
        sql: `INSERT INTO sales_history_item (referensi, nomor_faktur, tanggal, customer_nama, customer_npwp, kode_objek, nama_produk, qty, harga_satuan, harga_total, diskon_rp, dpp, ppn, source_file)
              VALUES (?, '', '2026-01-01', 'TOKO A', '', 'X1', 'BARANG A', 1, 1, 1, 0, 1, 0, ?)`, args: [ref, asal] });
    const args = ["INV/1", SUMBER_ACCURATE], cara = (await salesClient.execute({ sql: `EXPLAIN QUERY PLAN ${HAPUS_SALINAN}`, args })).rows.map((r) => String(r.detail)).join();
    assert.match(cara, /idx_shi_referensi/, cara);
    await salesClient.execute({ sql: HAPUS_SALINAN, args });
    assert.deepEqual((await salesClient.execute("SELECT referensi, source_file FROM sales_history_item ORDER BY id")).rows.map((r) => [r.referensi, r.source_file]), [["INV/1", "closing.csv"], ["INV/2", SUMBER_ACCURATE]]);
});
