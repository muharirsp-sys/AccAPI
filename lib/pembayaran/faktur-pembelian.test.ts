/*
 * Tujuan: Self-check pembaca status Faktur Pembelian Accurate: lunas ditentukan dari angka sisa tagihan (≤ Rp 0,5), draf dari statusName,
 *         tanggal dd/mm/yyyy -> ISO, tanggal lunas hanya untuk yang lunas, sisa tak terbaca jatuh ke statusName, tanpa nomor dilewati.
 * Caller: npm test
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { tandaCbd } from "@/lib/finance-ui";
import { FIELDS, barisStatus, keIso, petaRincian } from "@/lib/pembayaran/faktur-pembelian";

const VENDOR = { vendorNo: "S-FKS", name: "Fks Food Sejahtera Tbk P", id: 11653 };

test("status: sisa 0 = lunas (+ tanggal lunas), sisa > 0 = belum lunas, draf dari statusName", () => {
    assert.deepEqual(barisStatus({ id: 7004, number: "LPB/2601/MT0035", statusName: "Lunas", totalAmount: 169168848.12, primeOwing: 0, lastPaymentDate: "23/02/2026", transDate: "07/01/2026", dueDate: "21/02/2026", vendor: VENDOR }), {
        number: "LPB/2601/MT0035", id: "7004", status: "lunas", total: 169168848.12, sisa: 0, tanggal: "2026-01-07", jatuhTempo: "2026-02-21",
        lunasTanggal: "2026-02-23", vendorNo: "S-FKS", vendorName: "Fks Food Sejahtera Tbk P", cbd: "",
    });
    const belum = barisStatus({ id: 1, number: "LPB/2612/CL00003", statusName: "Belum Lunas", totalAmount: 38843357.1, primeOwing: 38843357.1, lastPaymentDate: null });
    assert.equal(belum?.status, "belum_lunas");
    assert.equal(belum?.lunasTanggal, "");
    // Sisa receh (pembulatan Accurate) tetap lunas; sisa Rp 1 tidak.
    assert.equal(barisStatus({ number: "X", primeOwing: 0.4 })?.status, "lunas");
    assert.equal(barisStatus({ number: "X", primeOwing: 1 })?.status, "belum_lunas");
    // Teks bisa menipu: "Lunas" dengan sisa > 0 = belum lunas (angka menang).
    assert.equal(barisStatus({ number: "X", statusName: "Lunas", primeOwing: 5000 })?.status, "belum_lunas");
    assert.equal(barisStatus({ number: "X", statusName: "Draf", primeOwing: 0 })?.status, "draf");
    // Sisa tidak terbaca: statusName "Lunas" persis = lunas, selain itu belum lunas (fail-closed ke "boleh diperiksa", kunci di server).
    assert.equal(barisStatus({ number: "X", statusName: "Lunas" })?.status, "lunas");
    assert.equal(barisStatus({ number: "X", statusName: "Belum Lunas" })?.status, "belum_lunas");
    assert.equal(barisStatus({ number: " ", primeOwing: 0 }), null);
});

test("owner 16 Des 2026: tanda CBD dibaca dari keterangan faktur; bukan CBD = kosong", () => {
    assert.equal(tandaCbd("SI 1 (PO.2026.12.00113) /DO-1 (CBD TGL 4/12/26)"), "CBD TGL 4/12/26");
    assert.equal(tandaCbd("SI 1 /DO-2 (cbd tgl 10-12-26\nbaris lain"), "cbd tgl 10-12-26");
    assert.equal(tandaCbd("Kirim ke SCBD (lantai 2)"), "");
    assert.equal(tandaCbd(undefined), "");
    assert.equal(barisStatus({ number: "X", primeOwing: 5, description: "DO (CBD 17/9/26)" })?.cbd, "CBD 17/9/26");
    assert.ok(FIELDS.split(",").includes("description"), "keterangan tidak ikut diminta ke Accurate");
});

test("tanggal Accurate dd/mm/yyyy -> yyyy-mm-dd; selain itu kosong", () => {
    assert.equal(keIso("09/12/2026"), "2026-12-09");
    assert.equal(keIso(null), "");
    assert.equal(keIso("2026-12-09"), "");
});

test("tahap 2: rincian barang dari detail.do (bentuk Accurate, nilai rekaan): item.no/name, itemUnit.name, warehouse.name", () => {
    const status = barisStatus({ id: 7, number: "LPB/2612/XX0001", statusName: "Belum Lunas", totalAmount: 1234567.5, primeOwing: 1000, transDate: "22/12/2025", dueDate: "21/01/2026", vendor: { vendorNo: "S-UJI", name: "PT Pemasok Uji" } })!;
    const r = petaRincian({
        billNumber: "DO-000001", description: "PO.2026.01.00001 /DO-000001",
        detailItem: [
            { item: { no: "BRG-001", name: "BARANG UJI 500GR X 20 PCS" }, quantity: 100, itemUnit: { name: "KRT" }, unitPrice: 12345.678,
              itemDiscPercent: "1.5", itemCashDiscount: 18518.517, totalPrice: 1216049.283, warehouse: { name: "GD01" } },
            { detailName: "Ongkos bongkar", quantity: "2", unitPrice: null },
        ],
    }, status);
    assert.equal(r.noPemasok, "DO-000001");
    assert.equal(r.vendorName, "PT Pemasok Uji");
    assert.equal(r.tanggal, "2025-12-22");
    assert.deepEqual(r.barang[0], { kode: "BRG-001", nama: "BARANG UJI 500GR X 20 PCS", jumlah: 100, satuan: "KRT", harga: 12345.678, diskonPersen: "1.5", diskon: 18518.517, total: 1216049.283, gudang: "GD01" });
    // Baris tanpa barang terdaftar: nama dari detailName, angka tak terbaca = 0 (tampilan saja), bukan galat.
    assert.deepEqual([r.barang[1].nama, r.barang[1].jumlah, r.barang[1].harga, r.barang[1].kode], ["Ongkos bongkar", 2, 0, ""]);
});
