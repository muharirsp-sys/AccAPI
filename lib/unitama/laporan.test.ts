/* Kunci: nilai baris sama dengan berkas admin "Laporan Unitama Sari Mas.xlsx" (Nov 2026) untuk faktur berdiskon dan retur,
 * barang principal lain dilewati, penanda AO/EC/Item Aktif/Jumlah Nota Retur hanya di baris pertama kombinasinya. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { barisDokumen, KOLOM_UNITAMA, lengkapi, totalDpp } from "./laporan.ts";

const kategori = new Map([[150, "TT"], [151, "MT"], [152, "NKA"]]);
const barang = (no: string, principal = "UNITAMA SARI MAS, PT") => ({ no, charField1: principal, unit1: { name: "PCS" } });
const sales = [{ number: "M-VIT" }];

const faktur = {
    number: "INV/2611/M200049", transDate: "02/11/2026", dueDate: "17/11/2026", branchName: "MIX NON FOOD", description: null,
    customer: { charField1: "C-SA0001", name: "PT. SATU SAMA JAYA ABADI {C-SA0001}", npwpNo: "0746935782804000", charField2: "MT",
        charField3: "LOKAL MINI MARKET_SELATAN PINGGIRAN", categoryId: 151,
        shipAddress: { street: "JL.TUN ABDUL RAZAK NO.8", address: "JL.TUN ABDUL RAZAK NO.8\nKAB.GOWA SULAWESI SELATAN\nINDONESIA", city: "KAB.GOWA" } },
    detailItem: [
        { item: barang("U3073203020010"), detailName: "K31N\"K31CL DH KPR TOILET 5P CLSC FRSH 200GRX120PCS", quantity: 1, unitPrice: 2439620.171635,
            itemCashDiscount: 146377.210298, grossAmount: 2439620.171635, dppAmount: 2293242.961337, tax1Amount: 252256.725747,
            itemUnit: { name: "KRT" }, unitRatio: 120, warehouse: { description: "GUDANG UTAMA" }, salesmanList: sales, salesmanName: "ANDI NOVITA SARI_ USM1_MT" },
        { item: barang("X-LAIN", "KINO INDONESIA. TBK, PT"), quantity: 9, unitPrice: 1, dppAmount: 9 },
        { item: barang("U3020008007010"), detailName: "F601ADN DH AIR F H ARUM DALU 70GRX24PCS", quantity: 3, unitPrice: 9260, grossAmount: 27780,
            dppAmount: 27780, tax1Amount: 3055.8, itemUnit: { name: "PCS" }, unitRatio: 1, warehouse: { description: "GUDANG UTAMA" }, salesmanList: sales },
    ],
};
const retur = {
    number: "RJN/2611/M200022", transDate: "02/11/2026", branchName: null, description: "R1/S001-26110008_input03/11/2026_*",
    invoice: { dueDate: "12/11/2026" },
    customer: { ...faktur.customer, charField3: null },
    detailItem: [
        { item: barang("U3073713004810"), detailName: "K241LV DH KAMPER TOILET REF LAVENDER 48GRX120PCS", quantity: 2, unitPrice: 6428.57,
            itemCashDiscount: 771.4284, dppAmount: 12085.7116, tax1Amount: 1329.428276, itemUnit: { name: "PCS" }, unitRatio: 1,
            warehouse: { description: "GUDANG BAD STOCK (RUSAK & ED)" }, salesmanList: sales },
        { item: barang("U3073715004810"), detailName: "K241OB DH KAMPER TOILET REF ORANGE 48GRX120PCS", quantity: 4, unitPrice: 6428.57,
            itemCashDiscount: 1542.8568, dppAmount: 24171.4232, tax1Amount: 2658.856552, itemUnit: { name: "PCS" }, unitRatio: 1,
            warehouse: { description: "GUDANG BAD STOCK (RUSAK & ED)" }, salesmanList: sales },
    ],
};

test("faktur berdiskon = baris admin INV/2611/M200049 (KRT → satuan kecil 120 PCS, NPWP tanpa nol depan, alamat jalan)", () => {
    const b = barisDokumen(faktur, false, kategori);
    assert.equal(b.length, 2, "barang principal lain dilewati");
    const [krt] = b;
    assert.deepEqual(Object.keys(krt), [...KOLOM_UNITAMA]);
    assert.equal(krt.TANGGAL, "2026-11-02");
    assert.equal(krt.TGL_JT, "2026-11-17");
    assert.equal(krt.POTONGAN, 146377.210298);
    assert.equal(krt.NILAI_JUAL, 2439620.171635);
    assert.ok(Math.abs(Number(krt.JUMLAH) - 2545499.687084) < 1e-6);
    assert.equal(krt.QTY_SATUANKECIL, 120);
    assert.equal(krt.SATUAN_KECIL, "PCS");
    assert.equal(krt.NPWP, "746935782804000");
    assert.equal(krt.ALAMAT, "JL.TUN ABDUL RAZAK NO.8");
    assert.equal(krt.JENISMARKET, "");
    assert.equal(krt.QTYBONUS, null);
    assert.equal(krt["Value Los"], null);
    assert.equal(krt.GOLONGAN, "STANLEY");
    assert.equal(krt["Mapping_PIC.NAMA SM"], "IRMAN");
});

test("retur = baris admin RJN/2611/M200022: negatif, TGL_JT = tanggal retur, alamat lengkap, NPWP teks, kategori pelanggan", () => {
    const [lv] = barisDokumen(retur, true, kategori);
    assert.equal(lv.QTY, -2);
    assert.equal(lv.HARGA, -6428.57);
    assert.equal(lv.POTONGAN, -771.4284);
    assert.equal(lv.NILAI_JUAL, -12857.14);
    assert.equal(lv.DPP, -12085.7116);
    assert.ok(Math.abs(Number(lv.JUMLAH) + 13415.139876) < 1e-6);
    assert.equal(lv["Value Retur Termasuk Batal (Exc.PPN)"], 12085.7116);
    assert.equal(lv.TGL_JT, "2026-11-02");
    assert.equal(lv.NPWP, "0746935782804000");
    assert.equal(lv.ALAMAT, "JL.TUN ABDUL RAZAK NO.8\nKAB.GOWA SULAWESI SELATAN\nINDONESIA");
    assert.equal(lv.JENISMARKET, "MT");
    assert.equal(lv.REGION, null);
    assert.equal(lv.JENISPRODUK, "MIX NON FOOD");
    assert.equal(lv.SATUAN_KECIL, null);
    assert.equal(lv.QTYBONUS, 0);
    assert.equal(lv.REM, "R1/S001-26110008_input03/11/2026_*");
});

test("penanda hanya di baris pertama kombinasi; Total Omset = jumlah DPP bersih retur", () => {
    const b = lengkapi([...barisDokumen(faktur, false, kategori), ...barisDokumen(retur, true, kategori)]);
    const jual = b.filter((r) => r.NO_NOTA.toString().startsWith("INV"));
    const ret = b.filter((r) => r.NO_NOTA.toString().startsWith("RJN"));
    assert.deepEqual(jual.map((r) => [r.AO, r.EC, r["Item Aktif"]]), [[1, 1, 1], [0, 0, 1]]);
    assert.deepEqual(ret.map((r) => [r.AO, r["Jumlah Nota Retur"], r["@ Toko Retur"]]), [[0, 1, 1], [0, 0, 0]]);
    assert.equal(totalDpp(b), Math.round(2293242.961337 + 27780 - 12085.7116 - 24171.4232));
});
