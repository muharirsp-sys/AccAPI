/* Kunci: salah id berarti menimpa baris master yang SALAH. Bentuk payload SALES_INVOICE
   terbukti dari log produksi; bentuk CUSTOMER/ITEM belum pernah kita lihat, jadi yang tidak
   dikenali wajib dilewati, bukan ditebak. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { bacaEntriLogWebhook, barisPenandaFaktur, idFakturDariEntriLog, idFakturGagal, uraiLogWebhook, extractLoggedInvoiceIdsSince, flattenCustomerIds, flattenItemIds, flattenSalesInvoiceIds, kabarBerhenti, salesInvoiceEvents, stokSemuaGudang, stokDariWebhook, lpbDariWebhook, pindahDariWebhook, penyesuaianDariWebhook } from "./accurate-webhook.ts";

test("envelope faktur dibaca seperti bentuk nyata produksi", () => {
    const payload = [{
        databaseId: 1742775, type: "SALES_INVOICE", uuid: "x",
        data: [{ salesInvoiceId: 331710, salesInvoiceNo: "SI.1", action: "WRITE" },
               { salesInvoiceId: 331711, action: "WRITE" }],
    }];
    assert.deepEqual(flattenSalesInvoiceIds(payload), [331710, 331711]);
    assert.deepEqual(flattenCustomerIds(payload), []);
});

test("pelanggan dan barang dikenali dari kunci ber-Id maupun `id`", () => {
    assert.deepEqual(flattenCustomerIds([{ type: "CUSTOMER", data: [{ customerId: 50123 }] }]), [50123]);
    assert.deepEqual(flattenCustomerIds([{ type: "CUSTOMER", data: [{ id: 50124 }] }]), [50124]);
    assert.deepEqual(flattenItemIds([{ type: "ITEM", data: [{ itemId: 9001 }, { id: 9002 }] }]), [9001, 9002]);
    // Id yang sama dua kali dalam satu envelope cukup diproses sekali.
    assert.deepEqual(flattenItemIds([{ type: "ITEM", data: [{ itemId: 7 }, { itemId: 7 }] }]), [7]);
});

test("yang tidak dikenali DILEWATI, tidak ditebak dari field lain", () => {
    // Hanya nomor dokumen yang ada, bukan id pelanggan -> jangan dipakai sebagai id.
    assert.deepEqual(flattenCustomerIds([{ type: "CUSTOMER", data: [{ customerNo: "C-001" }] }]), []);
    assert.deepEqual(flattenCustomerIds([{ type: "SALES_INVOICE", data: [{ customerId: 5 }] }]), []);
    assert.deepEqual(flattenItemIds([{ type: "ITEM", data: [{ itemId: 0 }, { itemId: -3 }, { itemId: "abc" }] }]), []);
    assert.deepEqual(flattenItemIds(null), []);
    assert.deepEqual(flattenItemIds({ type: "ITEM" }), []);
});

test("penanda penyegaran: GAGAL dicoba lagi, PULIH / kiriman baru yang berhasil menutupnya, DELETE keluar dari antrean", () => {
    const at = (jam: string) => new Date(`2026-12-22T${jam}:00.000Z`);
    const kirim = (jam: string, id: number) => `${JSON.stringify({ receivedAt: at(jam).toISOString(), payload: [{ type: "SALES_INVOICE", data: [{ salesInvoiceId: id, action: "WRITE" }] }] })}\n`;
    const log = [1, 2, 3, 4].map((id) => kirim("01:00", id)).join("") + barisPenandaFaktur([1, 2, 3, 4], "GAGAL", at("01:01"))
        + barisPenandaFaktur([2], "PULIH", at("01:02")) + barisPenandaFaktur([3], "DELETE", at("01:02")) + kirim("01:03", 4);
    const entri = uraiLogWebhook(log), sejak = at("00:00").getTime();
    assert.deepEqual(idFakturGagal(entri, sejak), [1]);
    assert.deepEqual(idFakturDariEntriLog(entri, sejak), [1, 2, 4], "yang sudah tiada tidak diperiksa lagi");
    assert.deepEqual(idFakturGagal(entri, at("02:00").getTime()), [], "di luar jendela");
    // Penanda bukan kiriman Accurate: tidak pernah dibaca sebagai faktur yang harus disimpan.
    assert.deepEqual(flattenSalesInvoiceIds(JSON.parse(barisPenandaFaktur([9], "GAGAL")).payload), []);
});

test("penambal log melewati faktur yang aksi terakhirnya DELETE, dan jendela waktunya dihormati", () => {
    // Bentuk baris nyata webhook_events.log (produksi, September 2026).
    const baris = (at: string, id: number, action: string) => JSON.stringify({ receivedAt: at, payload: [{ type: "SALES_INVOICE",
        data: [{ salesInvoiceId: id, salesInvoiceNo: `INV/2609/KN${id}`, isDownPayment: false, action }] }] });
    const log = [
        baris("2026-09-25T01:00:00.000Z", 1, "WRITE"),
        baris("2026-09-25T01:00:00.000Z", 2, "WRITE"),
        baris("2026-09-25T02:00:00.000Z", 2, "DELETE"),
        // Dua objek dalam satu event: aksi tiap objek miliknya sendiri, tidak dipinjam tetangganya.
        JSON.stringify({ receivedAt: "2026-09-25T03:00:00.000Z", payload: [{ type: "SALES_INVOICE",
            data: [{ salesInvoiceId: 3, action: "DELETE" }, { salesInvoiceId: 4, action: "WRITE" }] }] }),
        baris("2026-09-20T00:00:00.000Z", 5, "WRITE"),
        // Terpotong di 100.000 karakter: tanpa aksi, tetap dicoba.
        '{"receivedAt":"2026-09-25T04:00:00.000Z","payload":[{"data":[{"salesInvoiceId":6,"salesInv',
    ].join("\n");
    assert.deepEqual(extractLoggedInvoiceIdsSince(log, Date.parse("2026-09-24T00:00:00.000Z")).sort(), [1, 4, 6]);
});

test("stok semua gudang: sekali per gudang dan barang, yang terbaru; LPB, pindah gudang, dan penyesuaian dari kuncinya sendiri", () => {
    const kini = Date.UTC(2026, 11, 25, 3, 0, 0), kirim = (jam: string, data: object[]) => ({ databaseId: 7, type: "ITEM_QUANTITY", timestamp: `25/12/2026 ${jam}`, data }), r = (itemId: number, warehouseName: string, quantity: unknown) => ({ itemId, itemNo: `B${itemId}`, warehouseName, quantity });
    const isi = [kirim("09:59:00", [r(1, "GD01", 5), r(1, "GD0BS", 2), r(2, "GD0BS", "x")]), kirim("09:59:30", [r(1, "GD0BS", 3)])];
    assert.deepEqual(stokSemuaGudang(isi, "7", kini).map((s) => [s.gudang, s.itemNo, s.qty]), [["GD01", "B1", 5], ["GD0BS", "B1", 3]]);
    assert.deepEqual([stokDariWebhook(isi, "GD01", "7", kini).map((s) => [s.id, s.qty]), stokSemuaGudang(isi, "8", kini)], [[[1, 5]], []]);
    const dok = [{ type: "PURCHASE_INVOICE", data: [{ purchaseInvoiceId: 4, action: "WRITE" }] }, { type: "ITEM_TRANSFER", data: [{ itemTransferId: 5, action: "DELETE" }] }, { type: "ITEM_ADJUSTMENT", data: [{ itemAdjustmentId: 6, action: "WRITE" }] }];
    assert.deepEqual([lpbDariWebhook(dok), pindahDariWebhook(dok), penyesuaianDariWebhook(dok)], [[{ id: 4, dihapus: false }], [{ id: 5, dihapus: true }], [{ id: 6, dihapus: false }]]);
});

test("event faktur membawa appKey dan jam simpan amplopnya (timestamp = WIB)", () => {
    // Bentuk amplop nyata produksi: appKey hanya ada bila disimpan aplikasi; timestamp "dd/MM/yyyy HH:mm:ss" WIB
    // (receivedAt 05:58:34Z <-> timestamp 12:58:34, spec 2026-10-23 §2).
    const payload = [
        { type: "SALES_INVOICE", timestamp: "17/10/2026 12:58:34", data: [{ salesInvoiceId: 101, action: "WRITE" }] },
        { type: "SALES_INVOICE", timestamp: "22/10/2026 13:49:06", appKey: "APP-A",
          data: [{ salesInvoiceId: 102, action: "WRITE" }, { salesInvoiceId: 103, action: "DELETE" }] },
        { type: "CUSTOMER", data: [{ customerId: 5 }] },
    ];
    assert.deepEqual(salesInvoiceEvents(payload).map((e) => [e.id, e.action, e.appKey, e.savedAt?.toISOString()]), [
        [101, "WRITE", "", "2026-10-17T05:58:34.000Z"],
        [102, "WRITE", "APP-A", "2026-10-22T06:49:06.000Z"],
        [103, "DELETE", "APP-A", "2026-10-22T06:49:06.000Z"],
    ]);
    // Tanpa timestamp/action: savedAt null, action WRITE. Id tidak sah dilewati.
    assert.deepEqual(salesInvoiceEvents([{ type: "SALES_INVOICE", data: [{ salesInvoiceId: 7 }, { salesInvoiceId: "x" }] }])
        .map((e) => [e.id, e.action, e.savedAt]), [[7, "WRITE", null]]);
    assert.deepEqual(flattenSalesInvoiceIds(payload), [101, 102, 103]);
    assert.deepEqual(salesInvoiceEvents(null), []);
});

test("log webhook dibaca BERTAHAP: hanya tambahan yang diurai, baris belum lengkap ditahan, rotasi = mulai lagi, entri tua dibuang", async () => {
    const fs = await import("node:fs");
    const os = await import("node:os");
    const path = await import("node:path");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "log-webhook-"));
    const file = path.join(dir, "webhook_events.log");
    const baris = (at: string, id: number, action: string) => JSON.stringify({ receivedAt: at, payload: [{ type: "SALES_INVOICE",
        data: [{ salesInvoiceId: id, action }] }] });
    const sejak = Date.parse("2026-09-24T00:00:00.000Z");
    let dibaca = 0;
    const hitung = { ...fs, readSync: ((...a: Parameters<typeof fs.readSync>) => { const n = fs.readSync(...a); dibaca += n; return n; }) as typeof fs.readSync };
    try {
        fs.writeFileSync(file, [baris("2026-09-20T00:00:00.000Z", 9, "WRITE"), baris("2026-09-25T01:00:00.000Z", 1, "WRITE"), baris("2026-09-25T01:10:00.000Z", 2, "WRITE")].join("\n") + "\n");
        const ukuranAwal = fs.statSync(file).size;
        assert.deepEqual(idFakturDariEntriLog(bacaEntriLogWebhook(file, sejak, hitung), sejak).sort(), [1, 2]);
        assert.equal(dibaca, ukuranAwal);
        assert.equal(bacaEntriLogWebhook(file, sejak, hitung).some((e) => e.id === 9), false, "entri lebih tua dari batas simpan dibuang dari memori");
        // Tanpa perubahan berkas: tidak ada byte yang dibaca lagi.
        bacaEntriLogWebhook(file, sejak, hitung);
        assert.equal(dibaca, ukuranAwal);
        // Tambahan: DELETE untuk id 2 + baris yang BELUM lengkap (tanpa ganti baris) untuk id 3.
        const utuh = baris("2026-09-25T02:00:00.000Z", 2, "DELETE") + "\n";
        const tiga = baris("2026-09-25T03:00:00.000Z", 3, "WRITE");
        fs.appendFileSync(file, utuh + tiga.slice(0, 40));
        assert.deepEqual(idFakturDariEntriLog(bacaEntriLogWebhook(file, sejak, hitung), sejak).sort(), [1], "aksi terakhir DELETE dilewati; baris terpotong menunggu");
        assert.equal(dibaca, ukuranAwal + utuh.length + 40, "hanya tambahan yang dibaca");
        fs.appendFileSync(file, tiga.slice(40) + "\n");
        assert.deepEqual(idFakturDariEntriLog(bacaEntriLogWebhook(file, sejak, hitung), sejak).sort(), [1, 3]);
        // Hasil bertahap = hasil membaca seluruh berkas sekaligus.
        assert.deepEqual(idFakturDariEntriLog(bacaEntriLogWebhook(file, sejak, hitung), sejak).sort(),
            extractLoggedInvoiceIdsSince(fs.readFileSync(file, "utf8"), sejak).sort());
        assert.deepEqual(uraiLogWebhook(fs.readFileSync(file, "utf8")).map((e) => [e.id, e.aksi]), [[9, "WRITE"], [1, "WRITE"], [2, "WRITE"], [2, "DELETE"], [3, "WRITE"]]);
        // Rotasi: berkas lama diganti nama, berkas baru (inode lain, lebih kecil) dibaca dari awal.
        fs.renameSync(file, file + ".1");
        fs.writeFileSync(file, baris("2026-09-26T01:00:00.000Z", 7, "WRITE") + "\n");
        assert.deepEqual(idFakturDariEntriLog(bacaEntriLogWebhook(file, sejak, hitung), sejak), [7]);
        assert.deepEqual(idFakturDariEntriLog([...bacaEntriLogWebhook(file + ".1", sejak, hitung), ...bacaEntriLogWebhook(file, sejak, hitung)], sejak).sort(), [1, 3, 7]);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("kabarBerhenti: hanya jam kerja Senin-Sabtu WITA, sesudah 45 menit tanpa kiriman", () => {
    const w = (t: string) => Date.parse(`2026-12-${t}:00+08:00`);
    assert.match(kabarBerhenti(w("22T21:09"), w("23T09:46")) ?? "", /^Kiriman terakhir 22 Desember.*21[.:]09 WITA\./);
    assert.equal(kabarBerhenti(w("22T21:09"), w("23T09:44")), null, "baru buka: diberi 45 menit");
    assert.equal(kabarBerhenti(w("23T10:00"), w("23T10:45")), null);
    assert.ok(kabarBerhenti(w("23T10:00"), w("23T10:46")));
    assert.equal(kabarBerhenti(w("22T21:09"), w("23T08:59")), null, "belum jam kerja");
    assert.equal(kabarBerhenti(w("22T21:09"), w("23T17:00")), null, "sudah tutup");
    assert.equal(kabarBerhenti(w("26T16:00"), w("27T11:00")), null, "Minggu");
    assert.equal(kabarBerhenti(null, w("23T11:00")), null, "belum pernah ada log");
});
