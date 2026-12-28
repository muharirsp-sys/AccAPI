/* Bentuk ringkas isi faktur dan retur (owner 28 Des 2026) di Postgres EVALUASI (AM040_DATABASE_URL, bukan produksi): skema sekali-pakai, Accurate dipalsukan lewat fetch, data rekaan.
 * Membuktikan: detail.do disimpan ringkas dan dibaca ulang tanpa perubahan = baris tidak ditulis lagi; retur menyimpan diskon dan keterangan; skrip meringkas data lama tanpa memajukan synced_at,
 * tidak menimpa baris yang berubah selagi diproses, aman diulang; antrean faktur dan retur lama; migrate-pg 0095 OK -> SKIP. Tanpa env dilewati. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";

const PG_URL = process.env.AM040_DATABASE_URL ?? "", skip = PG_URL ? false : "AM040_DATABASE_URL tidak di-set (Postgres evaluasi lokal AM-040)";
const skema = `uji_isi_${randomUUID().slice(0, 8)}`, CREDS = { databaseId: "db-uji-isi", sessionHost: "http://accurate.uji", sessionId: "s", apiKey: "k" }, fetchAsli = globalThis.fetch;
let admin: Pool, pool: Pool, sync: typeof import("./sync.ts"), sg: typeof import("./form-kontrol/omzet-segar.ts"), ringkas: (p: Pool, o: object) => Promise<Record<string, Record<string, number>>>;

const utuh = (id: number, x: Record<string, unknown> = {}) => ({ id, number: `INV/2604/UJ${id}`, transDate: "10/04/2026", customer: { id: 1, customerNo: "C-U1-AA", name: "TOKO UJI", notes: "n".repeat(3000) }, totalAmount: 111, primeOwing: 0, statusName: "Lunas", lastUpdate: "10/04/2026 10:00:00",
    branchName: "UJI", description: "Kirim pagi", cashDiscount: 5, arAccount: { name: "a".repeat(5000) }, detailItem: [{ id: 1, item: { no: "K1", name: "BARANG", category: "c".repeat(3000) }, quantity: 2, quantityDefault: 24, unitRatio: 12, unitPrice: 50, dppAmount: 100, itemDiscPercent: "4+2", itemCashDiscount: 3, detailNotes: "bonus menyusul", detailTax: [] }], ...x });
const jawab = (d: unknown) => { globalThis.fetch = (async () => new Response(JSON.stringify({ s: true, d }), { status: 200, headers: { "content-type": "application/json" } })) as typeof fetch; };
const isi = async (tabel: string, id: number) => (await pool.query(`SELECT raw_data #>> '{}' AS t, xmin::text AS x, synced_at AS s FROM ${tabel} WHERE id = $1`, [id])).rows[0] as { t: string; x: string; s: Date };

before(async () => {
    if (!PG_URL) return;
    admin = new Pool({ connectionString: PG_URL, max: 1 }); await admin.query(`CREATE SCHEMA ${skema}`);
    for (const t of ["sales_invoice", "sales_invoice_line_change", "invoice_outbox", "sales_return", "retur_barang", "jks_master", "sync_state"]) await admin.query(`CREATE TABLE ${skema}."${t}" (LIKE public."${t}" INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING INDEXES)`);
    const u = new URL(PG_URL); u.searchParams.set("options", `-c search_path=${skema}`); pool = new Pool({ connectionString: u.toString(), max: 2 });
    process.env.DATABASE_URL = u.toString();
    sync = await import("./sync.ts"); sg = await import("./form-kontrol/omzet-segar.ts"); ({ ringkas } = await import("../scripts/ringkas-isi-faktur.mjs") as unknown as { ringkas: typeof ringkas });
});
after(async () => {
    globalThis.fetch = fetchAsli;
    if (!PG_URL) return;
    await (await import("./db.ts")).pool.end().catch(() => undefined); await pool?.end(); await admin.query(`DROP SCHEMA IF EXISTS ${skema} CASCADE`); await admin.end();
});

test("PG 0095: migrate-pg menambah kolomnya sekali, dan sama dengan berkasnya", { skip }, async () => {
    const { migrations } = await import("../scripts/migrate-pg.mjs") as { migrations: { nama: string; sudahAda: string; sql: string }[] }, e = migrations.find((x) => x.nama === "diskon dan keterangan retur")!;
    await pool.query("ALTER TABLE retur_barang DROP COLUMN IF EXISTS diskon, DROP COLUMN IF EXISTS keterangan");
    assert.equal((await pool.query(e.sudahAda)).rowCount, 0);
    const ddl = await readFile(new URL("../db/migrations/0095_diskon_retur.sql", import.meta.url), "utf8"), rapi = (s: string) => s.replace(/--.*$/gm, "").replace(/\s+/g, " ").trim();
    assert.equal(rapi(e.sql), rapi(ddl));
    await pool.query(e.sql); await pool.query(ddl);
    assert.equal((await pool.query(e.sudahAda)).rowCount, 1);
});

test("PG faktur dan retur dari Accurate tersimpan ringkas beserta diskon dan keterangan; dibaca lagi tanpa perubahan = tidak ditulis", { skip }, async () => {
    jawab(utuh(1)); await sync.upsertSalesInvoiceById(1, CREDS);
    const a = await isi("sales_invoice", 1), f = JSON.parse(a.t);
    assert.ok(a.t.length < 1000, `${a.t.length} huruf`);
    assert.deepEqual([f.description, f.cashDiscount, f.detailItem[0].itemDiscPercent, f.detailItem[0].itemCashDiscount, f.detailItem[0].detailNotes, f.detailItem[0].item], ["Kirim pagi", 5, "4+2", 3, "bonus menyusul", { no: "K1", name: "BARANG" }]);
    await sync.upsertSalesInvoiceById(1, CREDS); assert.equal((await isi("sales_invoice", 1)).x, a.x);
    assert.equal((await pool.query("SELECT 1 FROM sales_invoice_line_change")).rowCount, 0);
    jawab(utuh(1, { detailItem: [{ ...utuh(1).detailItem[0], quantity: 3, quantityDefault: 36 }] })); await sync.upsertSalesInvoiceById(1, CREDS);
    assert.deepEqual((await pool.query("SELECT kind FROM sales_invoice_line_change")).rows, [{ kind: "changed" }], "perubahan yang sungguhan tetap tercatat");
    jawab({ id: 8, number: "RJN/2612/UJ8", customer: { customerNo: "C-U1-AA", name: "TOKO UJI", notes: "n".repeat(3000) }, transDate: "11/12/2026", totalAmount: 50, lastUpdate: "11/12/2026 10:00:00", cashDiscount: 2, description: "Barang rusak",
        detailItem: [{ item: { no: "K1" }, quantity: 1, unitRatio: 12, unitPrice: 50, dppAmount: 45, itemDiscPercent: "10", detailNotes: "bocor" }, { item: { no: "K2" }, quantity: 1, unitPrice: 0, dppAmount: 0 }] });
    await sync.upsertSalesReturnById(8, false, CREDS);
    assert.deepEqual((await pool.query("SELECT total, diskon, keterangan, barang FROM retur_barang WHERE retur_id = 8")).rows, [{ total: 50, diskon: 2, keterangan: "Barang rusak", barang: [{ no: "K1", dpp: 45, qty: 12, disc: "10", ket: "bocor" }, { no: "K2", dpp: 0, qty: 0 }] }]);
    assert.ok((await isi("sales_return", 8)).t.length < 300);
});

test("PG skrip: isi lama jadi ringkas, synced_at tetap, baris yang berubah selagi diproses tidak ditimpa, diulang = tidak ada yang ditulis", { skip }, async () => {
    const lama = new Date("2026-05-01T00:00:00Z"), masuk = (id: number, v: unknown) => pool.query("INSERT INTO sales_invoice (id, number, raw_data, synced_at, jumlah_item) VALUES ($1, 'INV/2604/UJ', to_jsonb($2::text), $3, 1)", [id, typeof v === "string" ? v : JSON.stringify(v), lama]);
    for (const id of [21, 22]) await masuk(id, utuh(id)); await masuk(23, "bukan json");
    await pool.query("INSERT INTO sales_return (id, number, raw_data, synced_at) VALUES (31, 'RJN/1', to_jsonb($1::text), $2)", [JSON.stringify({ id: 31, number: "RJN/1", customer: { customerNo: "C", notes: "n".repeat(900) } }), lama]);
    const utuh22 = JSON.stringify(utuh(22, { description: "dari webhook" }));
    const cek = await ringkas(pool, { cek: true, jedaMs: 0, log: () => {} }); assert.equal(cek.sales_invoice.diringkas, 2); assert.ok((await isi("sales_invoice", 21)).t.length > 9000, "--cek tidak menulis");
    // Webhook menulis faktur 22 di antara baca dan tulis skrip.
    let sela = true; const pool2 = { query: async (q: string, p: unknown[]) => { if (sela && q.startsWith("UPDATE sales_invoice")) { sela = false; await pool.query("UPDATE sales_invoice SET raw_data = to_jsonb($1::text) WHERE id = 22", [utuh22]); } return pool.query(q, p); } } as unknown as Pool;
    const h = await ringkas(pool2, { jedaMs: 0, log: () => {} });
    assert.deepEqual([h.sales_invoice.diringkas, h.sales_invoice.berubah, h.sales_invoice.rusak, h.sales_return.diringkas], [1, 1, 1, 1]);
    const s = await isi("sales_invoice", 21); assert.ok(s.t.length < 1000); assert.deepEqual(s.s, lama); assert.equal((await isi("sales_invoice", 22)).t, utuh22); assert.equal((await isi("sales_invoice", 23)).t, "bukan json");
    const lagi = await ringkas(pool, { jedaMs: 0, log: () => {} }); assert.equal(lagi.sales_invoice.diringkas, 1); assert.equal((await ringkas(pool, { jedaMs: 0, log: () => {} })).sales_invoice.diringkas, 0);
    const x = (await isi("sales_invoice", 21)).x; jawab(utuh(21)); await pool.query("UPDATE sales_invoice SET number = 'INV/2604/UJ21' WHERE id = 21");
    await sync.upsertSalesInvoiceById(21, CREDS); assert.equal(JSON.parse((await isi("sales_invoice", 21)).t).number, "INV/2604/UJ21"); assert.notEqual((await isi("sales_invoice", 21)).x, x);
    assert.equal((await isi("sales_invoice", 21)).t, s.t, "hasil skrip sama persis dengan hasil sinkron");
});

test("PG faktur lama dan retur tanpa keterangan: toko rute dulu lalu terbaru, saldo awal dilewati, selesai = antrean kosong", { skip }, async () => {
    await pool.query("TRUNCATE sales_invoice, sales_return, retur_barang");
    await pool.query("INSERT INTO jks_master (id, sales_code, sales_name, cust_code, cust_name, hari_kunjungan, minggu_pattern, principle, visit_frequency, is_active, created_at, updated_at) VALUES ('j', 'S', 'S', 'C-U1', 'TOKO', 'Selasa', 'all', 'UJI', 4, true, now(), now())");
    await pool.query("INSERT INTO sales_invoice (id, number, customer_no, raw_data, jumlah_item, cabang_faktur) VALUES (1, 'INV/2604/UJ00001', 'C-U1-AA', '\"{}\"', NULL, NULL), (2, 'INV/2604/UJ00002', 'C-X-AA', '\"{}\"', NULL, NULL), (3, 'INV/2604/UJ00003', 'C-U1-AA', '\"{}\"', NULL, NULL), (4, 'INV/2604/UJ0004', 'C-U1-AA', '\"{}\"', NULL, NULL), (5, 'INV/2604/UJ00005', 'C-U1-AA', '\"{}\"', 1, 'UJI')");
    const urut: number[] = []; const isiFaktur = async (id: number) => { urut.push(id); await pool.query("UPDATE sales_invoice SET jumlah_item = 1, cabang_faktur = 'UJI' WHERE id = $1", [id]); };
    assert.equal((await sg.isiFakturLama(isiFaktur, Date.now(), 0)).terisi, 3); assert.deepEqual(urut, [3, 1, 2]); assert.equal((await sg.isiFakturLama(isiFaktur, Date.now(), 0)).kosong, 0);
    await pool.query("INSERT INTO sales_return (id, number, customer_no, total_amount) VALUES (1, 'RJN/1', 'C-U1-AA', 10), (2, 'RJN/2', 'C-X-AA', 10), (3, 'RJN/3', 'C-U1-AA', 10), (4, 'RJN/4', 'C-U1-AA', 10)");
    await pool.query("INSERT INTO retur_barang (retur_id, total, barang, keterangan) VALUES (1, 10, '[]', NULL), (3, 10, '[]', ''), (4, 9, '[]', '')"); // 1 dibaca sebelum 0095; 4 nilainya berubah di Accurate
    urut.length = 0; const isiR = async (id: number) => { urut.push(id); await pool.query("INSERT INTO retur_barang (retur_id, total, barang, keterangan) VALUES ($1, 10, '[]', '') ON CONFLICT (retur_id) DO UPDATE SET total = 10, keterangan = ''", [id]); };
    assert.equal((await sg.isiReturLama(isiR, Date.now(), 0)).terisi, 3); assert.deepEqual(urut, [4, 1, 2]); assert.equal((await sg.isiReturLama(isiR, Date.now(), 0)).kosong, 0);
});

test("PG skrip: nomor dengan panjang angka berbeda dibaca berurutan sampai habis, tanpa ada yang terlewat", { skip }, async () => {
    const id = [...Array.from({ length: 130 }, (_, i) => 950 + i), ...Array.from({ length: 130 }, (_, i) => 99_950 + i)];
    await pool.query("INSERT INTO sales_invoice (id, number, raw_data, synced_at, jumlah_item) SELECT v.id, 'INV/2604/UR', to_jsonb(v.isi), now(), 1 FROM unnest($1::bigint[], $2::text[]) AS v(id, isi)", [id, id.map((n) => JSON.stringify(utuh(n)))]);
    const cek = await ringkas(pool, { cek: true, jedaMs: 0, log: () => {} }), h = await ringkas(pool, { jedaMs: 0, log: () => {} });
    assert.deepEqual([cek.sales_invoice.diringkas >= id.length, h.sales_invoice.diringkas >= id.length], [true, true]);
    assert.equal((await pool.query("SELECT 1 FROM sales_invoice WHERE number = 'INV/2604/UR' AND length(raw_data::text) > 1500")).rowCount, 0);
    assert.equal((await ringkas(pool, { jedaMs: 0, log: () => {} })).sales_invoice.diringkas, 0);
});
