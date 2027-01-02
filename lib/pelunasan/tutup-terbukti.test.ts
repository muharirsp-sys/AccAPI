/*
 * Tujuan: Mengunci bukti murni penutupan otomatis: uang bersih per faktur dari sidik jari kunci, dan "sama persis" dengan satu penerimaan.
 * Caller: npm test. Dependensi: ./tutup-terbukti, lib/sales-receipt-fingerprint. Main Functions: -. Side Effects: tidak ada.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildSalesReceiptIdempotencyPayload } from "../sales-receipt-fingerprint.ts";
import { mungkinMilik, nettoDariKunci, samaPersis } from "./tutup-terbukti.ts";

const kirim = (detailInvoice: object[]) => buildSalesReceiptIdempotencyPayload({ customerNo: "C-A", transDate: "09/12/2026", detailInvoice });
const terima = (...faktur: [string | null, number][]) => ({ nomor: "PR.1", faktur: faktur.map(([no, nilai]) => ({ no, nilai })) });

test("uang bersih = bayar dikurangi potongan; retur dan selisih pembulatan boleh negatif", () => {
    const k = kirim([{ invoiceNo: "INV-1", paymentAmount: 1000, detailDiscount: [{ accountNo: "1", discountNotes: "Klaim", amount: 100 }, { accountNo: "2", amount: -0.41 }] }, { invoiceNo: "RJN-1", paymentAmount: -250 }]);
    assert.deepEqual([...nettoDariKunci(k)!], [["INV-1", 900.41], ["RJN-1", -250]]);
});

test("yang tidak terurai pasti tidak dipakai sebagai bukti", () => {
    const catatan = kirim([{ invoiceNo: "INV-1", paymentAmount: 1000, detailDiscount: [{ accountNo: "1", discountNotes: "a:b", amount: 100 }] }]);
    assert.equal(nettoDariKunci(catatan), null, "catatan berpemisah");
    const biasa = kirim([{ invoiceNo: "INV-1", paymentAmount: 1000 }]);
    assert.equal(nettoDariKunci({ ...biasa, amount: 999 }), null, "jumlah tidak sama dengan catatan");
    assert.equal(nettoDariKunci({ ...biasa, amount: null }), null, "tanpa jumlah");
    assert.equal(nettoDariKunci({ ...biasa, customerNo: "C-B" }), null, "kunci milik toko lain");
});

test("sama persis: himpunan faktur dan nilai tiap faktur; hanya pecahan rupiah yang dimaafkan", () => {
    const n = nettoDariKunci(kirim([{ invoiceNo: "inv-1", paymentAmount: 1000 }, { invoiceNo: "INV-2", paymentAmount: 500 }]))!;
    assert.equal(samaPersis(n, terima(["INV-2", 500], ["INV-1", 999.62])), true);
    assert.equal(samaPersis(n, terima(["INV-1", 600], ["INV-1", 400], ["INV-2", 500])), true, "faktur yang ditulis dua kali dijumlah");
    assert.equal(samaPersis(n, terima(["INV-1", 1000])), false, "faktur kurang");
    assert.equal(samaPersis(n, terima(["INV-1", 1000], ["INV-2", 500], ["INV-3", 0])), false, "faktur lebih");
    assert.equal(samaPersis(n, terima(["INV-1", 1001], ["INV-2", 499])), false, "jumlah sama, nilai per faktur beda");
    assert.equal(samaPersis(n, terima(["INV-1", 1000], [null, 500])), false, "faktur tanpa nomor");
});

test("pemilik lain: yang terurai dibandingkan isinya, yang tidak terurai dianggap mungkin bila fakturnya sama", () => {
    const lain = (catatan: string, bayar = 1000) => ({ ...kirim([{ invoiceNo: "INV-1", paymentAmount: bayar, detailDiscount: [{ accountNo: "1", discountNotes: catatan, amount: 100 }] }]), databaseId: null });
    assert.equal(mungkinMilik(lain("Klaim"), terima(["INV-1", 900])), true);
    assert.equal(mungkinMilik(lain("Klaim", 700), terima(["INV-1", 900])), false, "nilainya jelas lain");
    assert.equal(mungkinMilik(lain("a:b", 700), terima(["inv-1", 900])), true, "tidak terurai, faktur sama");
    assert.equal(mungkinMilik(lain("a:b"), terima(["INV-2", 900])), false, "tidak terurai, faktur lain");
});
