/* Webhook semua jenis (owner 24 Des 2026) di Postgres EVALUASI (AM040_DATABASE_URL, bukan produksi): SKEMA SEKALI-PAKAI, Accurate dipalsukan lewat
 * globalThis.fetch, titik masuk ASLI route webhook + penambal menitan. Dibuktikan: stok GD01 mengikuti kiriman tanpa memanggil Accurate dan tetap jalan
 * saat sesi Accurate mati; gudang lain, database lain, dan kiriman terlambat atau basi diabaikan; sapuan nol sync tidak menimpa stok yang baru masuk;
 * retur disegarkan, dan dibuang hanya bila dihapus DAN Accurate menyatakan tidak ada; piutang tanpa kiriman faktur tetap menyegarkan sisa; kiriman piutang tidak menghapus tanda GAGAL/DELETE; jenis lain tidak memanggil Accurate
 * dan tidak gagal; LPB, pindah gudang, penyesuaian, dan stok gudang lain masuk salinan layar Gudang; log tidak memuat rincian stok/mutasi/piutang. Data contoh generik. Tanpa env dilewati. */
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Pool } from "pg";

const PG_URL = process.env.AM040_DATABASE_URL ?? "";
const pgSkip = PG_URL ? false : "AM040_DATABASE_URL tidak di-set (Postgres evaluasi lokal AM-040)";
const skema = `uji_wj_${randomUUID().slice(0, 8)}`, DB_FAKTUR = "4242", RAHASIA = "rahasia-uji-wj";
const TABEL = ["sales_invoice", "sales_return", "retur_barang", "item", "sync_state", "accurate_oauth_session", "sales_invoice_line_change", "invoice_outbox", "barang_sementara", "kasus", "kasus_bantuan", "kasus_petugas"];
(globalThis as Record<string, unknown>).AsyncLocalStorage ??= AsyncLocalStorage; // sebelum modul Next mana pun dimuat
const fetchAsli = globalThis.fetch, LOG = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "uji-wj-")), "webhook_events.log");
let admin: Pool, pool: Pool, dbMod: typeof import("./db.ts"), hook: typeof import("../app/api/webhook/accurate/route.ts"), tambal: typeof import("../app/api/cron/webhook-backfill/route.ts");

/** Accurate palsu: faktur id -> sisa, retur id -> nilai; yang tak terdaftar = sudah dihapus. */
let faktur: Map<number, number>, retur: Map<number, number>, mati: boolean, panggilan: string[], jawabRetur: object | undefined, lpb: Map<number, object>, pindah: Map<number, object>, po: Map<number, object>;
const json = (isi: unknown) => new Response(JSON.stringify(isi), { status: 200, headers: { "content-type": "application/json" } });
const palsu = (async (alamat: string | URL) => {
    const u = new URL(String(alamat)), id = Number(u.searchParams.get("id"));
    panggilan.push(`${u.pathname.split("/").at(-2)} ${id}`);
    if (mati) throw new TypeError("fetch failed");
    const gudang = u.pathname.includes("/purchase-invoice/") ? lpb.get(id) : u.pathname.includes("/item-transfer/") ? pindah.get(id) : u.pathname.includes("/purchase-order/") ? po.get(id) : null;
    if (gudang !== null) return json(gudang ? { s: true, d: { id, transDate: "24/12/2026", ...gudang } } : { s: false, d: ["Tidak ditemukan"] });
    if (u.pathname.includes("/sales-return/")) return json(jawabRetur ?? (retur.has(id) ? { s: true, d: { id, number: `RJN/2612/CS${id}`, transDate: "24/12/2026", customer: { customerNo: "C-WJ1-CS", name: "TOKO UJI" },
        totalAmount: retur.get(id), detailItem: [{ id: 1, item: { no: " B1 " }, quantity: 2, unitRatio: 12, unitPrice: 5000, dppAmount: 10000 }, { id: 2, item: { no: "B2" }, quantity: 3, quantityDefault: 3, unitPrice: 0, dppAmount: 0 }] } } : { s: false, d: ["Retur Penjualan tidak tepat"] }));
    return json(faktur.has(id) ? { s: true, d: { id, number: `INV/2612/WJ${id}`, transDate: "24/12/2026", dueDate: "31/12/2026", totalAmount: 1_000_000, primeOwing: faktur.get(id), statusName: "Belum Lunas",
        customer: { customerNo: "C-WJ1-CS", name: "TOKO UJI" }, detailItem: [{ id: id * 10, item: { no: "B1", name: "BARANG" }, quantity: 1, unitRatio: 1 }] } } : { s: false, d: ["Faktur Penjualan tidak tepat."] });
}) as typeof fetch;

/** Jam simpan Accurate (WIB), `detik` dari sekarang. */
const jam = (detik: number) => { const [t, w] = new Date(Date.now() + 7 * 3_600_000 + detik * 1000).toISOString().split("T"); return `${t.split("-").reverse().join("/")} ${w.slice(0, 8)}`; };
const amplop = (type: string, data: object[], o: object = {}) => ({ databaseId: Number(DB_FAKTUR), type, timestamp: jam(0), uuid: randomUUID(), data, ...o });
const kirim = async (...isi: object[]) => { const r = await hook.POST(new Request("http://uji.local/api/webhook/accurate", { method: "POST", headers: { "content-type": "application/json", "x-real-ip": "127.0.0.1" }, body: JSON.stringify(isi) })); return r.status; };
const stok = (id: number, quantity: number, warehouseName = "GD01") => ({ itemId: id, itemNo: `B${id}`, warehouseId: 1, warehouseName, quantity });
const piutang = (id: number, sisa: number) => ({ salesInvoiceId: id, salesInvoiceNumber: `INV/2612/WJ${id}`, customerId: 1, customerNo: "C-WJ1-CS", customerName: "TOKO UJI", primeOwing: String(sisa), totalAmount: "1000000", outstanding: sisa > 0 });
const isiStok = async () => Object.fromEntries((await pool.query("SELECT id, quantity::float AS q, quantity_in_all_unit AS t FROM item ORDER BY id")).rows.map((r) => [r.id, [r.q, r.t]]));
const isiRetur = async () => (await pool.query("SELECT id::int, number, trans_date AS t, customer_no AS no, total_amount::float AS n FROM sales_return ORDER BY id")).rows;
const sisa = async (id: number) => (await pool.query("SELECT outstanding::float AS s FROM sales_invoice WHERE id = $1", [id])).rows[0]?.s;
const menitan = async () => { panggilan = []; await tambal.GET(new Request("http://uji.local/api/cron/webhook-backfill?jeda=0", { headers: { authorization: `Bearer ${RAHASIA}` } })); return panggilan; };

before(async () => {
    if (!PG_URL) return;
    admin = new Pool({ connectionString: PG_URL, max: 1 });
    await admin.query(`CREATE SCHEMA ${skema}`);
    for (const t of TABEL) await admin.query(`CREATE TABLE ${skema}."${t}" (LIKE public."${t}" INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING INDEXES)`);
    const u = new URL(PG_URL);
    u.searchParams.set("options", `-c search_path=${skema}`);
    pool = new Pool({ connectionString: u.toString(), max: 2 });
    await pool.query(`ALTER TABLE sales_invoice ADD COLUMN IF NOT EXISTS salesman_id bigint, ADD COLUMN IF NOT EXISTS qty_total numeric, ADD COLUMN IF NOT EXISTS jumlah_item integer, ADD COLUMN IF NOT EXISTS dpp numeric`);
    await pool.query(await readFile(new URL("../db/migrations/0051_cabang_faktur.sql", import.meta.url), "utf8"));
    for (const n of ["0075_gudang", "0077_pembelian"]) await pool.query(await readFile(new URL(`../db/migrations/${n}.sql`, import.meta.url), "utf8"));
    process.env.DATABASE_URL = u.toString();
    Object.assign(process.env, { CRON_SECRET: RAHASIA, ACCURATE_INVOICE_DB_ID: DB_FAKTUR, ACCURATE_SYNC_USER_ID: "uji-wj", ACCURATE_TOKEN_ENCRYPTION_KEY: "kunci-uji-wj" });
    dbMod = await import("./db.ts");
    const { upsertAccurateSession } = await import("./accurate-session.ts");
    await upsertAccurateSession("uji-wj", { accessToken: "t", sessionHost: "http://accurate.uji", sessionId: "s", databaseId: DB_FAKTUR });
    hook = await import("../app/api/webhook/accurate/route.ts");
    tambal = await import("../app/api/cron/webhook-backfill/route.ts");
    process.chdir(path.dirname(LOG));
});
after(async () => {
    if (!PG_URL) return;
    globalThis.fetch = fetchAsli;
    await pool?.end();
    await dbMod?.pool.end();
    await admin.query(`DROP SCHEMA IF EXISTS ${skema} CASCADE`);
    await admin.end();
});
beforeEach(async () => {
    if (!PG_URL) return;
    globalThis.fetch = palsu;
    [faktur, retur, mati, panggilan, jawabRetur] = [new Map([[1, 500_000]]), new Map([[7, 90_000]]), false, [], undefined];
    [lpb, pindah, po] = [new Map(), new Map(), new Map()];
    fs.writeFileSync(LOG, "");
    await pool.query("DELETE FROM sales_invoice; DELETE FROM sales_return; DELETE FROM item");
    await pool.query(`INSERT INTO item (id, no, name, quantity, quantity_in_all_unit, unit1_name, unit2_name, ratio2, raw_data, last_update) VALUES (1, 'B1', 'BARANG 1', 143, '143 PCS', 'PCS', 'KRT', 72, '{}', ''),
        (2, 'B2', 'BARANG 2', 10, '10', NULL, NULL, NULL, '{}', '')`);
});

test("stok GD01 mengikuti kiriman tanpa Accurate; gudang lain, database lain, kiriman terlambat, dan barang tak dikenal diabaikan", { skip: pgSkip }, async () => {
    process.env.ACCURATE_SYNC_USER_ID = "akun-tanpa-sesi"; // stok dan jenis yang hanya dicatat tidak membutuhkan Accurate; faktur tetap 503
    try {
        assert.equal(await kirim(amplop("ITEM_QUANTITY", [stok(2, 8)], { timestamp: jam(-60) })), 200);
        assert.equal(await kirim(amplop("SALES_RECEIPT", [{ salesReceiptId: 3, action: "WRITE" }])), 200);
        assert.equal(await kirim(amplop("SALES_ORDER", [{ salesOrderId: 4, action: "WRITE" }])), 200, "SO diisi lagi oleh pencocokan terjadwal");
        assert.equal(await kirim(amplop("SALES_INVOICE", [{ salesInvoiceId: 1, action: "WRITE" }]), amplop("SALES_ORDER", [{ salesOrderId: 4, action: "WRITE" }])), 503);
        assert.equal((await isiStok())[2][0], 8);
    } finally { process.env.ACCURATE_SYNC_USER_ID = "uji-wj"; }
    assert.equal(await kirim(amplop("ITEM_QUANTITY", [stok(1, 743), stok(2, 5.5), stok(1, 9, "GD0BS"), stok(99, 3)], { timestamp: jam(-30) }), amplop("STOCK_MUTATION", [{ id: 1, itemNo: "B1", mutation: 600, transactionId: 5, transactionType: "RI" }])), 200);
    assert.deepEqual(await isiStok(), { 1: [743, "10 KRT 23 PCS"], 2: [5.5, "5,5"] });
    await kirim(amplop("ITEM_QUANTITY", [stok(1, 700)], { timestamp: jam(-40) })); // disimpan lebih dulu di Accurate, tiba belakangan
    await kirim(amplop("ITEM_QUANTITY", [stok(1, 1)], { databaseId: 777 }));
    assert.deepEqual((await isiStok())[1], [743, "10 KRT 23 PCS"]);
    await kirim(amplop("ITEM_QUANTITY", [stok(1, 0)]));
    assert.deepEqual([(await isiStok())[1], panggilan], [[0, "0 PCS"], []]);
});

test("kiriman stok basi (ulangan, atau tiba sesudah server hidup lagi) tidak menimpa hasil sync", { skip: pgSkip }, async () => {
    await pool.query(`INSERT INTO item (id, no, name, quantity, quantity_in_all_unit, raw_data, last_update, synced_at) VALUES (3, 'B3', 'BARANG 3', 50, '50', '{}', '', now())`);
    assert.equal(await kirim(amplop("ITEM_QUANTITY", [stok(3, 3)], { timestamp: jam(-3600) })), 200);
    assert.deepEqual((await isiStok())[3], [50, "50"]);
});

test("sapuan nol sync stok: barang yang baru berstok lewat webhook selama putaran dibiarkan, stok lama yang tak terdaftar dinolkan", { skip: pgSkip }, async () => {
    await pool.query(`INSERT INTO item (id, no, name, quantity, quantity_in_all_unit, raw_data, last_update, synced_at) VALUES (4, 'B4', 'BARANG 4', 0, '0', '{}', '', now() - interval '1 day')`);
    globalThis.fetch = (async () => { // daftar GD01 dibaca (hanya barang 1), lalu barang 4 masuk gudang sebelum putaran selesai
        await kirim(amplop("ITEM_QUANTITY", [stok(4, 24)]));
        return json({ s: true, d: [{ id: 1, no: "B1", quantity: 143 }], sp: { page: 1, pageCount: 1, rowCount: 1 } });
    }) as typeof fetch;
    const { syncModule } = await import("./sync.ts");
    await syncModule("item_stock", { databaseId: DB_FAKTUR, sessionHost: "http://accurate.uji", sessionId: "s", apiKey: "k" }, async () => {});
    assert.deepEqual(Object.entries(await isiStok()).map(([id, [q]]) => [id, q]), [["1", 143], ["2", 0], ["4", 24]]);
});

test("retur disegarkan; dibuang hanya bila dihapus dan tidak ada lagi di Accurate", { skip: pgSkip }, async () => {
    const r = (action: string) => amplop("SALES_RETURN", [{ salesReturnId: 7, salesReturnNo: "RJN/2612/CS7", action }]);
    assert.equal(await kirim(r("WRITE")), 200);
    assert.deepEqual(await isiRetur(), [{ id: 7, number: "RJN/2612/CS7", t: "24/12/2026", no: "C-WJ1-CS", n: 90_000 }]);
    assert.deepEqual((await pool.query("SELECT retur_id::int AS id, total, barang FROM retur_barang")).rows, [{ id: 7, total: 90_000, barang: [{ no: "B1", dpp: 10_000, qty: 24 }, { no: "B2", dpp: 0, qty: 0 }] }], "barangnya disimpan dalam satuan terkecil; bonus bernilai nol");
    assert.equal(await kirim(r("DELETE")), 200);
    assert.equal((await isiRetur()).length, 1, "masih ada di Accurate: tidak dibuang");
    retur.clear();
    for (const j of [{ s: false, d: ["Batas penggunaan API terlampaui"] }, { s: false, d: ["Data Session Key tidak tepat"] }, { s: false }, { s: true, d: { id: 7, number: "RJN/2612/CS7" } }]) {
        jawabRetur = j;
        assert.equal(await kirim(r("DELETE")), 502, JSON.stringify(j));
    }
    jawabRetur = undefined;
    assert.deepEqual((await isiRetur()).map((x) => [x.t, x.no, x.n]), [["24/12/2026", "C-WJ1-CS", 90_000]], "galat lain atau jawaban tak lengkap: baris tetap utuh");
    assert.equal(await kirim(r("WRITE")), 502, "hilang tanpa kabar hapus: galat, bukan bukti");
    mati = true; assert.equal(await kirim(r("DELETE")), 502); assert.equal((await isiRetur()).length, 1, "Accurate putus: bukan bukti");
    mati = false; assert.equal(await kirim(r("DELETE")), 200); assert.deepEqual(await isiRetur(), []);
});

test("piutang tanpa kiriman faktur menyegarkan sisa; berpasangan = faktur dibaca sekali", { skip: pgSkip }, async () => {
    assert.equal(await kirim(amplop("SALES_INVOICE", [{ salesInvoiceId: 1, action: "WRITE" }]), amplop("SALES_INVOICE_OWING", [piutang(1, 500_000)])), 200);
    assert.deepEqual([await sisa(1), panggilan], [500_000, ["sales-invoice 1"]]);
    faktur.set(1, 200_000);
    assert.equal(await kirim(amplop("SALES_INVOICE_OWING", [piutang(1, 200_000)])), 200);
    assert.equal(await sisa(1), 200_000);
});

test("kiriman piutang tidak menghapus tanda GAGAL, dan tidak membuat faktur terhapus diminta tiap menit", { skip: pgSkip }, async () => {
    const f = (id: number, action: string) => amplop("SALES_INVOICE", [{ salesInvoiceId: id, action }]);
    await kirim(f(1, "WRITE"));
    faktur.set(1, 50_000); mati = true;
    assert.equal(await kirim(f(1, "WRITE"), amplop("SALES_INVOICE_OWING", [piutang(1, 50_000)])), 502);
    // Baris log versi lama (24 Des 2026, sebelum diringkas) memuat piutang utuh sesudah tanda GAGAL.
    fs.appendFileSync(LOG, `${JSON.stringify({ receivedAt: new Date().toISOString(), payload: [amplop("SALES_INVOICE_OWING", [piutang(1, 50_000)])] })}\n`);
    mati = false;
    assert.deepEqual(await menitan(), ["sales-invoice 1"]);
    assert.equal(await sisa(1), 50_000);
    assert.deepEqual(await menitan(), [], "sudah pulih");
    faktur.clear();
    assert.equal(await kirim(f(1, "DELETE")), 200);
    fs.appendFileSync(LOG, `${JSON.stringify({ receivedAt: new Date().toISOString(), payload: [amplop("SALES_INVOICE_OWING", [piutang(1, 0)])] })}\n`);
    assert.deepEqual([await sisa(1), await menitan()], [undefined, []]);
});

test("jenis tanpa salinan hanya dicatat; log tidak memuat rincian stok, mutasi, dan piutang", { skip: pgSkip }, async () => {
    assert.equal(await kirim(amplop("SALES_RECEIPT", [{ salesReceiptId: 3, salesReceiptNo: "P.1", action: "WRITE" }]), amplop("PURCHASE_PAYMENT", [{ purchasePaymentId: 4, action: "WRITE" }]),
        amplop("ITEM_QUANTITY", [stok(1, 143)]), amplop("SALES_INVOICE_OWING", [])), 200);
    assert.deepEqual(panggilan, []);
    const catat = JSON.parse(fs.readFileSync(LOG, "utf8").trim()).payload as { type: string; data?: unknown[]; jumlah?: number; uuid?: string }[];
    assert.deepEqual(catat.map((e) => [e.type, e.data?.length, e.jumlah, Boolean(e.uuid)]), [["SALES_RECEIPT", 1, undefined, true], ["PURCHASE_PAYMENT", 1, undefined, true],
        ["ITEM_QUANTITY", undefined, 1, true], ["SALES_INVOICE_OWING", undefined, 0, true]]);
});

test("PO yang belum selesai disalin; diterima penuh, ditutup, atau dihapus = dibuang; gagal baca tidak menggagalkan kiriman; harga LPB ikut disimpan", { skip: pgSkip }, async () => {
    const isi = async () => (await pool.query({ text: "SELECT id::int, nomor, barang FROM beli_po ORDER BY id", rowMode: "array" })).rows, tulis = (action = "WRITE") => kirim(amplop("PURCHASE_ORDER", [{ purchaseOrderId: 6, action }]));
    const dok = (status: string, sisa: number) => ({ number: "PO.6", status, vendor: { name: "PT CONTOH" }, detailItem: [{ item: { no: "B1", name: "BARANG 1" }, quantity: 2, quantityDefault: 144, remainingQuantity: sisa }] }), salinan = (sisa: number) => [[6, "PO.6", [{ itemNo: "B1", nama: "BARANG 1", jumlah: 144, sisa }]]];
    po.set(6, dok("ONPROCESS", 144)); assert.equal(await tulis(), 200); assert.deepEqual([await isi(), panggilan], [salinan(144), ["purchase-order 6"]]);
    po.set(6, dok("WAITING", 72)); await tulis(); assert.deepEqual(await isi(), salinan(72));
    mati = true; assert.equal(await tulis(), 200); mati = false; assert.deepEqual(await isi(), salinan(72), "salinan lama tetap");
    po.set(6, dok("PROCESSED", 0)); await tulis(); assert.deepEqual(await isi(), [], "selesai");
    po.set(6, dok("ONPROCESS", 144)); await tulis(); await tulis("DELETE"); assert.deepEqual(await isi(), [], "dihapus");
    lpb.set(8, { number: "LPB/8", vendor: { name: "PT CONTOH" }, detailItem: [{ id: 81, item: { no: "B1", name: "BARANG 1" }, quantity: 2, unitRatio: 72, quantityDefault: 144, purchaseAmountBase: 288_000, warehouse: { name: "GD01" } }] });
    await kirim(amplop("PURCHASE_INVOICE", [{ purchaseInvoiceId: 8, action: "WRITE" }]));
    assert.deepEqual((await pool.query("SELECT harga::float AS h FROM gudang_lpb WHERE lpb_id = 8")).rows, [{ h: 2000 }], "per satuan terkecil");
    await kirim(amplop("PURCHASE_INVOICE", [{ purchaseInvoiceId: 8, action: "DELETE" }]));
});

test("layar Gudang: stok gudang lain tanpa Accurate; LPB dan pindah gudang dibaca, diganti, dan dibuang bila dihapus; gagal baca tidak menggagalkan kiriman", { skip: pgSkip }, async () => {
    const isi = async (q: string) => (await pool.query({ text: q, rowMode: "array" })).rows;
    await kirim(amplop("ITEM_QUANTITY", [stok(1, 9, "GD0BS"), stok(1, 50)]), amplop("ITEM_QUANTITY", [stok(1, 7, "GD0BS")], { timestamp: jam(-40) }));
    assert.deepEqual([await isi("SELECT gudang, item_no, jumlah::float FROM gudang_stok"), (await isiStok())[1][0], panggilan], [[["GD0BS", "B1", 9]], 50, []], "kiriman yang lebih lama tidak menimpa");
    const baris = (id: number, quantity: number) => ({ id, item: { no: "B1", name: "BARANG 1" }, quantity, unitRatio: 72, quantityDefault: quantity * 72, warehouse: { name: "GD01" } });
    lpb.set(4, { number: "LPB/4", vendor: { name: "PT CONTOH" }, detailItem: [baris(41, 1), baris(42, 2)] });
    const isiLpb = () => isi("SELECT baris_id::int, jumlah::float FROM gudang_lpb ORDER BY 1");
    assert.equal(await kirim(amplop("PURCHASE_INVOICE", [{ purchaseInvoiceId: 4, action: "WRITE" }])), 200);
    assert.deepEqual([await isiLpb(), panggilan], [[[41, 72], [42, 144]], ["purchase-invoice 4"]]);
    lpb.set(4, { number: "LPB/4", vendor: { name: "PT CONTOH" }, detailItem: [baris(41, 3)] });
    await kirim(amplop("PURCHASE_INVOICE", [{ purchaseInvoiceId: 4, action: "WRITE" }]));
    assert.deepEqual(await isiLpb(), [[41, 216]], "baris yang dihapus di Accurate ikut hilang");
    mati = true;
    assert.equal(await kirim(amplop("PURCHASE_INVOICE", [{ purchaseInvoiceId: 4, action: "WRITE" }])), 200, "diisi pencocokan terjadwal, jadi tidak minta kirim ulang");
    mati = false;
    assert.deepEqual(await isiLpb(), [[41, 216]]);
    await kirim(amplop("PURCHASE_INVOICE", [{ purchaseInvoiceId: 4, action: "DELETE" }]));
    assert.deepEqual(await isiLpb(), []);

    const kiriman = (status: string, receivedQuantity: number) => ({ number: "IT.1", itemTransferType: "TRANSFER_OUT", itemTransferOutStatus: status, warehouse: { name: "GD01" }, referenceWarehouse: { name: "GD0BS" }, detailItem: [{ item: { no: "B1", name: "BARANG 1" }, quantity: 2, unitRatio: 72, receivedQuantity }] });
    const isiPindah = () => isi("SELECT nomor, status FROM gudang_pindah");
    pindah.set(5, kiriman("SENDING", 0));
    await kirim(amplop("ITEM_TRANSFER", [{ itemTransferId: 5, action: "WRITE" }]));
    assert.deepEqual(await isiPindah(), [["IT.1", "SENDING"]]);
    pindah.set(5, kiriman("FULL_RECEIVED", 2)).set(6, { number: "IT.2", itemTransferType: "TRANSFER_IN", warehouse: { name: "GD0BS" }, referenceWarehouse: { name: "GD01" }, detailItem: [] });
    await kirim(amplop("ITEM_TRANSFER", [{ itemTransferId: 6, action: "WRITE" }]));
    assert.deepEqual(await isiPindah(), [["IT.1", "FULL_RECEIVED"]], "penerimaan membaca ulang kirimannya");
    await kirim(amplop("ITEM_TRANSFER", [{ itemTransferId: 5, action: "DELETE" }]));
    assert.deepEqual(await isiPindah(), []);
});
