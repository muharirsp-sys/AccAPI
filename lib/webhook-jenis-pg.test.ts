/* Webhook semua jenis (owner 24 Des 2026) di Postgres EVALUASI (AM040_DATABASE_URL, bukan produksi): SKEMA SEKALI-PAKAI, Accurate dipalsukan lewat
 * globalThis.fetch, titik masuk ASLI route webhook + penambal menitan. Dibuktikan: stok GD01 mengikuti kiriman tanpa memanggil Accurate dan tetap jalan
 * saat Accurate mati; gudang lain, database lain, dan kiriman terlambat diabaikan; retur disegarkan, dan dibuang hanya bila dihapus DAN tidak ada lagi di
 * Accurate; piutang tanpa kiriman faktur tetap menyegarkan sisa; kiriman piutang tidak menghapus tanda GAGAL/DELETE; jenis lain tidak memanggil Accurate
 * dan tidak gagal; log tidak memuat rincian stok/mutasi/piutang. Data contoh generik. Tanpa env dilewati. */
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
const TABEL = ["sales_invoice", "sales_return", "item", "sync_state", "accurate_oauth_session", "sales_invoice_line_change", "invoice_outbox"];
(globalThis as Record<string, unknown>).AsyncLocalStorage ??= AsyncLocalStorage; // sebelum modul Next mana pun dimuat
const fetchAsli = globalThis.fetch, LOG = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "uji-wj-")), "webhook_events.log");
let admin: Pool, pool: Pool, dbMod: typeof import("./db.ts"), hook: typeof import("../app/api/webhook/accurate/route.ts"), tambal: typeof import("../app/api/cron/webhook-backfill/route.ts");

/** Accurate palsu: faktur id -> sisa, retur id -> nilai; yang tak terdaftar = sudah dihapus. */
let faktur: Map<number, number>, retur: Map<number, number>, mati: boolean, panggilan: string[];
const json = (isi: unknown) => new Response(JSON.stringify(isi), { status: 200, headers: { "content-type": "application/json" } });
const palsu = (async (alamat: string | URL) => {
    const u = new URL(String(alamat)), id = Number(u.searchParams.get("id"));
    panggilan.push(`${u.pathname.split("/").at(-2)} ${id}`);
    if (mati) throw new TypeError("fetch failed");
    if (u.pathname.includes("/sales-return/")) return json(retur.has(id) ? { s: true, d: { id, number: `RJN/2612/CS${id}`, transDate: "24/12/2026", customer: { customerNo: "C-WJ1-CS", name: "TOKO UJI" },
        totalAmount: retur.get(id), detailItem: [{ id: 1 }] } } : { s: false, d: ["Retur Penjualan tidak tepat."] });
    return json(faktur.has(id) ? { s: true, d: { id, number: `INV/2612/WJ${id}`, transDate: "24/12/2026", dueDate: "31/12/2026", totalAmount: 1_000_000, primeOwing: faktur.get(id), statusName: "Belum Lunas",
        customer: { customerNo: "C-WJ1-CS", name: "TOKO UJI" }, detailItem: [{ id: id * 10, item: { no: "B1", name: "BARANG" }, quantity: 1, unitRatio: 1 }] } } : { s: false, d: ["Faktur Penjualan tidak tepat."] });
}) as typeof fetch;

const amplop = (type: string, data: object[], o: object = {}) => ({ databaseId: Number(DB_FAKTUR), type, timestamp: "24/12/2026 08:36:10", uuid: randomUUID(), data, ...o });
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
    [faktur, retur, mati, panggilan] = [new Map([[1, 500_000]]), new Map([[7, 90_000]]), false, []];
    fs.writeFileSync(LOG, "");
    await pool.query("DELETE FROM sales_invoice; DELETE FROM sales_return; DELETE FROM item");
    await pool.query(`INSERT INTO item (id, no, name, quantity, quantity_in_all_unit, unit1_name, unit2_name, ratio2, raw_data, last_update) VALUES (1, 'B1', 'BARANG 1', 143, '143 PCS', 'PCS', 'KRT', 72, '{}', ''),
        (2, 'B2', 'BARANG 2', 10, '10', NULL, NULL, NULL, '{}', '')`);
});

test("stok GD01 mengikuti kiriman tanpa Accurate; gudang lain, database lain, kiriman terlambat, dan barang tak dikenal diabaikan", { skip: pgSkip }, async () => {
    mati = true; // stok tidak membutuhkan Accurate
    assert.equal(await kirim(amplop("ITEM_QUANTITY", [stok(1, 743), stok(2, 5.5), stok(1, 9, "GD0BS"), stok(99, 3)]), amplop("STOCK_MUTATION", [{ id: 1, itemNo: "B1", mutation: 600, transactionId: 5, transactionType: "RI" }])), 200);
    assert.deepEqual(await isiStok(), { 1: [743, "10 KRT 23 PCS"], 2: [5.5, "5,5"] });
    await kirim(amplop("ITEM_QUANTITY", [stok(1, 700)], { timestamp: "24/12/2026 08:36:01" })); // disimpan lebih dulu di Accurate, tiba belakangan
    await kirim(amplop("ITEM_QUANTITY", [stok(1, 1)], { timestamp: "24/12/2026 09:00:00", databaseId: 777 }));
    assert.deepEqual((await isiStok())[1], [743, "10 KRT 23 PCS"]);
    await kirim(amplop("ITEM_QUANTITY", [stok(1, 0)], { timestamp: "24/12/2026 09:00:00" }));
    assert.deepEqual([(await isiStok())[1], panggilan], [[0, "0 PCS"], []]);
});

test("retur disegarkan; dibuang hanya bila dihapus dan tidak ada lagi di Accurate", { skip: pgSkip }, async () => {
    const r = (action: string) => amplop("SALES_RETURN", [{ salesReturnId: 7, salesReturnNo: "RJN/2612/CS7", action }]);
    assert.equal(await kirim(r("WRITE")), 200);
    assert.deepEqual(await isiRetur(), [{ id: 7, number: "RJN/2612/CS7", t: "24/12/2026", no: "C-WJ1-CS", n: 90_000 }]);
    assert.equal(await kirim(r("DELETE")), 200);
    assert.equal((await isiRetur()).length, 1, "masih ada di Accurate: tidak dibuang");
    retur.clear();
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
    assert.equal(await kirim(amplop("SALES_RECEIPT", [{ salesReceiptId: 3, salesReceiptNo: "P.1", action: "WRITE" }]), amplop("PURCHASE_INVOICE", [{ purchaseInvoiceId: 4, action: "WRITE" }]),
        amplop("ITEM_QUANTITY", [stok(1, 143)]), amplop("SALES_INVOICE_OWING", [])), 200);
    assert.deepEqual(panggilan, []);
    const catat = JSON.parse(fs.readFileSync(LOG, "utf8").trim()).payload as { type: string; data?: unknown[]; jumlah?: number; uuid?: string }[];
    assert.deepEqual(catat.map((e) => [e.type, e.data?.length, e.jumlah, Boolean(e.uuid)]), [["SALES_RECEIPT", 1, undefined, true], ["PURCHASE_INVOICE", 1, undefined, true],
        ["ITEM_QUANTITY", undefined, 1, true], ["SALES_INVOICE_OWING", undefined, 0, true]]);
});
