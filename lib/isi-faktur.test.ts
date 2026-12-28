/* Uji bentuk ringkas isi faktur dan retur (owner 28 Des 2026): hasil semua pembaca sama untuk jawaban Accurate yang utuh dan yang diringkas. Jalankan: tsx --test lib/isi-faktur.test.ts. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { ANAK_BARIS, ANAK_KEPALA, BARIS, KEPALA, diskonBaris, isiFaktur, isiRetur } from "./isi-faktur";
import { cocokFaktur, fakturLuarAntrean } from "./invoice-search";
import { readAccurateInvoice } from "./invoice-verify";
import { invoiceLines } from "./promo-recap";
import { deletedInvoiceLines, diffInvoiceLines, type ChangeContext } from "./sales-invoice-change";
import { fakturKeHistory } from "./sales-history/accurate";
import { ringkasFaktur } from "./supervisor-review/ringkas-faktur";

/** Susunan jawaban detail.do; nama, nomor, dan nilainya karangan. */
const baris = (n: number, x: Record<string, unknown> = {}) => ({
    id: 9000 + n, seq: n, itemNo: null, detailName: `BARANG UJI ${n}`, item: { id: n, no: `BRG-${n}`, name: `BARANG UJI ${n}`, itemCategory: { id: 1, name: "UMUM" }, unit1: { id: 5, name: "PCS" }, notes: null },
    itemUnit: { id: 7, name: "DUS", nameWithIndentStrip: "DUS" }, itemUnitId: 7, quantity: 2, quantityDefault: 48, unitRatio: 24, returnQuantity: 0, unitPrice: 120000, grossAmount: 240000, itemDiscPercent: "4+0+2.25", itemCashDiscount: 14850,
    totalPrice: 225150, dppAmount: 202837.84, tax1Amount: 22312.16, warehouse: { id: 50, name: "GD UJI", pic: null }, warehouseId: 50, charField1: null, charField2: "x".repeat(300), detailNotes: `order UJI:SO-1 baris ${n}`,
    salesmanList: [{ id: 1, number: "s-01", name: "SALES UJI", contactInfo: { email: null } }], detailTax: [{ taxId: 50 }], ...x });
const utuh = {
    id: 777, number: "INV/2612/UJ00001", transDate: "20/12/2026", customer: { id: 3, customerNo: "C-UJI01-KN", name: "TOKO UJI {C-UJI01}", npwpNo: "00123", contactInfo: { x: "y".repeat(500) } }, customerNo: null, totalAmount: 500000, subTotal: 510000,
    tax1Amount: 49549.55, totalExpense: 0, cashDiscPercent: null, cashDiscount: 10000, primeOwing: 250000, statusName: "Belum Lunas", dueDate: "19/01/2027", age: 8, lastUpdate: "20/12/2026 10:00:00", createDate: "20/12/2026 09:00:00", branchId: 4, branchName: "KINO UJI",
    masterSalesmanId: 11, masterSalesmanName: null, salesman: { id: 11, name: "SALES UJI", number: "S-01" }, charField1: null, poNumber: "PO/SOP-260016032", description: "Order UJI:SO-1 | GT", taxable: true, inclusiveTax: false, invoiceDp: false, printedTimeView: "20 Dec 2026 10:05:00",
    printUserName: "ADMIN UJI", paymentTerm: { id: 1, name: "net 30", netDays: 30 }, arAccount: { id: 1, no: "110301", name: "z".repeat(900) }, receiptHistory: [{ id: 1 }], detailTax: [], currency: { code: "IDR" },
    detailItem: [baris(1), baris(2, { unitPrice: 0, grossAmount: 0, dppAmount: 0, itemDiscPercent: null, itemCashDiscount: 0, detailNotes: null, item: null, itemNo: "BRG-2" }), baris(3, { quantityDefault: null })],
};
const ctx: ChangeContext = { appKey: null, source: "webhook" as ChangeContext["source"], savedAt: null };
const kini = new Date("2026-12-20T03:00:00Z");

test("semua pembaca di kode mendapat hasil yang sama dari isi utuh dan isi ringkas", () => {
    const ringkas = isiFaktur(utuh), teks = JSON.stringify(ringkas), asal = JSON.stringify(utuh);
    assert.deepEqual(ringkasFaktur(teks), ringkasFaktur(asal));
    assert.deepEqual(invoiceLines(teks), invoiceLines(asal));
    assert.deepEqual(readAccurateInvoice(teks), readAccurateInvoice(asal));
    assert.equal(readAccurateInvoice(teks).salesmanName, "SALES UJI");
    assert.deepEqual(fakturKeHistory(teks, () => "", new Set()), fakturKeHistory(asal, () => "", new Set()));
    for (const k of ["UJI:SO-1", "UJI:SO-12"]) assert.equal(cocokFaktur(teks, k), cocokFaktur(asal, k));
    for (const so of ["SOP-260016032", "SOP-26001603"]) assert.equal(fakturLuarAntrean(teks, so, "LAIN:1"), fakturLuarAntrean(asal, so, "LAIN:1"));
    assert.deepEqual(deletedInvoiceLines(teks, ctx, kini), deletedInvoiceLines(asal, ctx, kini));
    assert.deepEqual(diffInvoiceLines(teks, utuh, ctx, kini), [], "isi ringkas yang tersimpan lalu dibaca lagi utuh bukan perubahan faktur");
    const diubah = { ...utuh, detailItem: [baris(1, { quantity: 3 }), utuh.detailItem[2]] };
    assert.deepEqual(diffInvoiceLines(teks, diubah, ctx, kini), diffInvoiceLines(asal, diubah, ctx, kini));
    assert.ok(diffInvoiceLines(teks, diubah, ctx, kini).length >= 2);
    assert.ok(teks.length < asal.length / 2);
});

test("diskon dan keterangan ikut disimpan; meringkas dua kali tidak mengubah apa pun; daftar tanpa rincian tetap tanpa rincian", () => {
    const r = isiFaktur(utuh), d = (r.detailItem as Record<string, unknown>[])[0];
    assert.deepEqual([r.cashDiscount, r.description, d.itemDiscPercent, d.itemCashDiscount, d.detailNotes], [10000, "Order UJI:SO-1 | GT", "4+0+2.25", 14850, "order UJI:SO-1 baris 1"]);
    assert.deepEqual(isiFaktur(r), r);
    const daftar = { ...utuh, detailItem: undefined };
    assert.equal("detailItem" in isiFaktur(daftar), false);
    assert.equal("masterSalesmanName" in r, false, "isian kosong tidak ditulis");
    assert.deepEqual(isiFaktur({ id: 1, charField1: "", taxable: false, totalAmount: 0 }), { id: 1, charField1: "", taxable: false, totalAmount: 0 });
});

test("retur: kepala saja, dan diskon serta keterangan tiap barang", () => {
    assert.deepEqual(isiRetur({ id: 5, number: "RJN/1", customer: { customerNo: "C-1", name: "TOKO", kota: "X" }, totalAmount: 10, transDate: "01/12/2026", lastUpdate: "02/12/2026", detailItem: [1] }),
        { id: 5, number: "RJN/1", transDate: "01/12/2026", totalAmount: 10, lastUpdate: "02/12/2026", customer: { customerNo: "C-1", name: "TOKO" } });
    assert.deepEqual(diskonBaris({ itemDiscPercent: "4+2.25", itemCashDiscount: 100, detailNotes: "  kemasan \n rusak " }), { disc: "4+2.25", pot: 100, ket: "kemasan rusak" });
    for (const kosong of [null, "", "0", "0.0", "0+0", 0]) assert.deepEqual(diskonBaris({ itemDiscPercent: kosong, itemCashDiscount: 0, detailNotes: "" }), {});
});

/** Kunci JSON dari kolom atau tabel LAIN di berkas yang juga membaca isi faktur. Isian faktur baru: tambahkan di lib/isi-faktur.ts, bukan di sini. */
const BUKAN_FAKTUR: Record<string, string[]> = { "lib/nka/db.ts": ["butir", "hasil", "catatan", "fotoUrl"], "lib/pengiriman/db.ts": ["sebelum", "kiriman"], "lib/retur/sisa-db.ts": ["qty", "boleh", "disc", "pot", "ket"] };
test("setiap isian faktur yang dibaca kueri SQL ada di bentuk ringkas", () => {
    const simpan = new Set<string>([...KEPALA, ...BARIS, "detailItem", ...[ANAK_KEPALA, ANAK_BARIS].flatMap((o) => Object.entries(o).flatMap(([k, v]) => [k, ...v]))]);
    const berkas = execFileSync("git", ["grep", "-lE", "raw_data|rawData", "--", "app", "lib", ":!*.test.ts", ":!*.tsx"], { encoding: "utf8" }).trim().split("\n");
    const kurang: string[] = [];
    let diperiksa = 0;
    for (const f of berkas) {
        const isi = readFileSync(f, "utf8");
        if (f === "lib/sync.ts" || !/sales_invoice|salesInvoiceCache/.test(isi)) continue;
        diperiksa++;
        for (const m of isi.matchAll(/(?:->>?|#>>?)\s*'(\{[^']*\}|[^']+)'/g)) for (const k of m[1].replace(/[{}]/g, "").split(",")) {
            if (k && !/^\d+$/.test(k) && !simpan.has(k) && !BUKAN_FAKTUR[f]?.includes(k)) kurang.push(`${f}: ${k}`);
        }
    }
    assert.deepEqual([...new Set(kurang)], []);
    assert.ok(diperiksa >= 10, `hanya ${diperiksa} berkas yang diperiksa`);
});
