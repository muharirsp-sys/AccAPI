/* Angka diambil dari ekspor Dome asli 1 Des 2026 (IN-217913 baris 3–4, IN-217915 baris 3). Bukti besar ada di luar tes:
   ekspor 30 Nov -> 17/17 faktur dan 137/137 baris sama persis dengan faktur admin HZ02762–02778 di Accurate. */
import { test } from "node:test";
import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import { bacaEksporZip, payloadHeinz, susunFakturHeinz, type PetaBerkas } from "./heinz-faktur.ts";

const PETA: PetaBerkas = {
    satuan: [
        { kodeBarangWin: "A1011000006210", kodePcpl: "100240", satuan: "PCH", isi: 48, kdWin: "A1011000006210" },
        { kodeBarangWin: "A1011000025010", kodePcpl: "100238", satuan: "PCH", isi: 24, kdWin: "A1011000025010" },
    ],
    pelanggan: [["MKS-001820", "C-SU0237"]],
    sales: [["HEINZ7", "M-ANH"]],
};
const KEPALA = "invoice_number,sales_order_number,type,retailer_code,retailer_name,sales_representative_code,invoice_date,line_count,net_value";
const ITEMS = "invoice_number,type,line_number,distributor_stock_keeping_unit,unit_quantity,unit,eaches_quantity,unit_price,gross_value,discount_percentage,net_value";

function zip(invoice: string, items: string) {
    type Cfb = { utils: { cfb_new: () => object; cfb_add: (c: object, nama: string, isi: Buffer) => void }; write: (c: object, o: object) => Buffer };
    const cfb = (XLSX as unknown as { CFB: Cfb }).CFB;
    const berkas = cfb.utils.cfb_new();
    cfb.utils.cfb_add(berkas, "dome651_invoice_20261201-1030.csv", Buffer.from(invoice));
    cfb.utils.cfb_add(berkas, "dome651_invoice_items_20261201-1030.csv", Buffer.from(items));
    return new Uint8Array(cfb.write(berkas, { type: "buffer", fileType: "zip" }));
}
const baris = [
    "IN-217913,SD,1,100240,1440,PC,1440,1441.44,2075670,0+4+0,2211833.95",
    "IN-217913,SD,2,100238,3,PC,3,6507.75,19523.25,0+2+0,21237.39",
];
const ekspor = (inv: string, items = baris) => bacaEksporZip(zip(`${KEPALA}\n${inv}\n`, `${ITEMS}\n${items.join("\n")}\n`));
const UNIT = new Map([["KRT", 100], ["PCH", 201]]);

test("zip ekspor -> faktur bentuk impor admin: pelanggan -HZ, keterangan IN, karton utuh, diskon tanpa nol, GD01, sales per baris", () => {
    const hasil = susunFakturHeinz(ekspor("IN-217913,SO-240398-HH,CS,MKS-001820,\"SUBUR JAYA, TK\",HEINZ7,2026-12-01,2,2233071.34"), PETA);
    assert.deepEqual(hasil.ditahan, []);
    const p = payloadHeinz(hasil.calon[0], { unitIds: UNIT, branchId: 401, typeAutoNumber: 302, masterSalesmanId: 1711 });
    assert.equal(p.customerNo, "C-SU0237-HZ");
    assert.equal(p.description, "IN-217913");
    assert.equal(p.charField1, "HEINZ:IN-217913");
    assert.equal(p.charField2, "SO-240398-HH");
    assert.equal(p.transDate, "01/12/2026");
    assert.deepEqual(p.detailItem.map((d) => [d.itemNo, d.quantity, d.unitPrice, d.itemUnitId, d.itemDiscPercent, d.warehouseName, d.salesmanListNumber?.[0]]), [
        ["A1011000006210", 30, 69189.1, 100, "4", "GD01", "M-ANH"], // 1440 PC / 48 = 30 KRT, harga 48 × 1441,44 dibulatkan 1 desimal
        ["A1011000025010", 3, 6507.8, 201, "2", "GD01", "M-ANH"],
    ]);
});

test("gagal tertutup per invoice: pelanggan tanpa mapping, baris kurang, net Dome tidak konsisten", () => {
    const kepala = (retailer: string, lineCount: number, net: number) => `IN-217913,SO-240398-HH,CS,${retailer},TK,HEINZ7,2026-12-01,${lineCount},${net}`;
    const alasan = (inv: string, items?: string[]) => susunFakturHeinz(ekspor(inv, items), PETA).ditahan.map((d) => d.reason).join();
    assert.match(alasan(kepala("MKS-999999", 2, 2233071.34)), /belum ada di Mapping Kode Cust/);
    assert.match(alasan(kepala("MKS-001820", 3, 2233071.34)), /jumlah baris tidak utuh/);
    assert.match(alasan(kepala("MKS-001820", 2, 2234000)), /tidak sama dengan bruto/);
    assert.match(alasan(kepala("MKS-001820", 2, 2233071.34), [baris[0], baris[1].replace("100238", "999999")]), /belum lengkap di mapping/);
});
