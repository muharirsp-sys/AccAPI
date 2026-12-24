/* P0.1 (owner 21 Des 2026) — sync faktur (+ pelanggan dan retur, 25 Des) di Postgres EVALUASI (AM040_DATABASE_URL, bukan produksi): SKEMA SEKALI-PAKAI (sales_invoice,
 * customer, sales_return, sync_state disalin `LIKE public.*` + kolom 0036 sales_invoice + 0051, DROP di akhir). Accurate dipalsukan lewat globalThis.fetch; titik masuk ASLI
 * lib/sync.ts syncModule. Dibuktikan: list.do yang sama tidak menulis ulang baris (xmin tetap) dan synced_at tidak maju — termasuk faktur
 * yang raw_data-nya dari detail.do (dulu SELALU dianggap berubah: 303 rb baris/putaran di produksi); sisa/umur berubah = ditulis + rincian
 * dipertahankan; sesudah sapuan penuh hari itu hanya faktur yang berubah yang diminta; putaran kedua modul yang sama dilewati tanpa menyentuh sync_state; halaman gagal tercatat di log dan sync_state.
 * Data contoh generik. Tanpa env dilewati. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";

const PG_URL = process.env.AM040_DATABASE_URL ?? "";
const pgSkip = PG_URL ? false : "AM040_DATABASE_URL tidak di-set (Postgres evaluasi lokal AM-040)";
const skema = `uji_sf_${randomUUID().slice(0, 8)}`;
const CREDS = { databaseId: "db-uji-sf", sessionHost: "http://accurate.uji", sessionId: "s", apiKey: "k" };
const KUNCI = "sync-modul:sales_invoice";
const tanpaJeda = async () => {};
let admin: Pool;
let pool: Pool;
let sync: typeof import("./sync.ts");
let dbMod: typeof import("./db.ts");
const fetchAsli = globalThis.fetch;

const baris = (id: number, sisa: number, age: number) => ({ id, number: `INV/2612/UJ${id}`, transDate: "01/12/2026",
    customer: { customerNo: "C-UJI001-AA", name: "TOKO UJI" }, totalAmount: 100_000, primeOwing: sisa, statusName: sisa > 0 ? "Belum Lunas" : "Lunas",
    dueDate: "31/12/2026", age, lastUpdate: "05/12/2026 10:00:00", primeReceipt: 100_000 - sisa });

/** Accurate palsu: halaman list.do berurutan; `gagal` = halaman yang selalu HTTP 503. Mengembalikan daftar halaman yang diminta. */
function palsukan(halaman: Array<Array<Record<string, unknown>>>, gagal?: number) {
    const diminta: number[] = [];
    globalThis.fetch = (async (url: string | URL) => {
        const page = Number(new URL(String(url)).searchParams.get("sp.page"));
        diminta.push(page);
        if (page === gagal) return new Response("{}", { status: 503 });
        return new Response(JSON.stringify({ s: true, d: halaman[page - 1] ?? [], sp: { page, pageCount: halaman.length, rowCount: 0 } }),
            { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    return diminta;
}
/** Satu putaran PENUH: tanda sapuan hari ini dihapus dulu, kecuali sapuannya terputus (harus dilanjutkan). */
const jalan = async () => {
    await pool.query(`DELETE FROM sync_state WHERE module = 'sales_invoice_penuh' AND status = 'idle'`);
    return sync.syncModule("sales_invoice", CREDS, tanpaJeda);
};
const jejak = async (id: number) => (await pool.query(`SELECT xmin::text AS xmin, synced_at, outstanding::float AS sisa, age, jumlah_item,
    (raw_data #>> '{}') LIKE '%detailItem%' AS rinci FROM sales_invoice WHERE id = $1`, [id])).rows[0];
const status = async () => (await pool.query(`SELECT status, last_page FROM sync_state WHERE module = 'sales_invoice'`)).rows[0];

before(async () => {
    if (!PG_URL) return;
    admin = new Pool({ connectionString: PG_URL, max: 2 });
    await admin.query(`CREATE SCHEMA ${skema}`);
    for (const t of ["sales_invoice", "customer", "sales_return", "sync_state", "limit_hendra_ubah", "limit_menit_simpan"]) {
        await admin.query(`CREATE TABLE ${skema}."${t}" (LIKE public."${t}" INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING INDEXES)`);
    }
    const u = new URL(PG_URL);
    u.searchParams.set("options", `-c search_path=${skema}`);
    pool = new Pool({ connectionString: u.toString(), max: 2 });
    // Kolom ringkas yang ditulis upsert faktur: 0036 (salesman_id/qty_total/jumlah_item/dpp) + 0051 (cabang_faktur). 0036 juga mengubah
    // sales_profile, jadi hanya bagian sales_invoice-nya yang dipakai di sini (idempoten bila public sudah punya).
    await pool.query(`ALTER TABLE sales_invoice ADD COLUMN IF NOT EXISTS salesman_id bigint, ADD COLUMN IF NOT EXISTS qty_total numeric,
        ADD COLUMN IF NOT EXISTS jumlah_item integer, ADD COLUMN IF NOT EXISTS dpp numeric`);
    await pool.query(await readFile(new URL("../db/migrations/0051_cabang_faktur.sql", import.meta.url), "utf8"));
    process.env.DATABASE_URL = u.toString();
    dbMod = await import("./db.ts");
    sync = await import("./sync.ts");
});

after(async () => {
    if (!PG_URL) return;
    globalThis.fetch = fetchAsli;
    await pool?.end();
    await dbMod?.pool.end();
    await admin.query(`DROP SCHEMA IF EXISTS ${skema} CASCADE`);
    await admin.end();
});

test("list.do yang sama tidak menulis ulang; faktur ber-rincian tetap utuh dan synced_at tidak maju", { skip: pgSkip }, async () => {
    palsukan([[baris(1, 40_000, 20), baris(2, 0, 3)]]);
    assert.equal((await jalan()).success, true);
    // Webhook (detail.do) menyimpan rincian faktur 2 — tiruan langsung: raw_data string JSON + jumlah_item seperti ringkasFaktur.
    await pool.query(`UPDATE sales_invoice SET raw_data = to_jsonb($1::text), jumlah_item = 1 WHERE id = 2`,
        [JSON.stringify({ ...baris(2, 0, 3), detailItem: [{ id: 21, item: { no: "B1" }, quantity: 1 }] })]);
    const a1 = await jejak(1), a2 = await jejak(2);

    palsukan([[baris(1, 40_000, 20), baris(2, 0, 3)]]);
    assert.equal((await jalan()).success, true);
    const b1 = await jejak(1), b2 = await jejak(2);
    assert.equal(b1.xmin, a1.xmin, "faktur list-only yang sama tidak ditulis ulang");
    assert.equal(b2.xmin, a2.xmin, "faktur ber-rincian yang sama tidak ditulis ulang (dulu raw list.do != raw detail.do -> selalu ditulis)");
    assert.deepEqual(b2.synced_at, a2.synced_at);
    assert.equal(b2.rinci, true);
    assert.deepEqual(await status(), { status: "idle", last_page: 1 });
});

test("sisa atau umur berubah: baris ditulis, synced_at maju, rincian dipertahankan", { skip: pgSkip }, async () => {
    const a1 = await jejak(1), a2 = await jejak(2);
    palsukan([[baris(1, 40_000, 21), { ...baris(2, 0, 3), totalAmount: 90_000 }]]);
    assert.equal((await jalan()).success, true);
    const b1 = await jejak(1), b2 = await jejak(2);
    assert.notEqual(b1.xmin, a1.xmin);
    assert.ok(b1.synced_at > a1.synced_at, "umur faktur belum lunas bertambah = berubah (feed Web Sales membawa age)");
    assert.equal(b1.age, 21);
    assert.ok(b2.synced_at > a2.synced_at, "total berubah");
    assert.equal(b2.rinci, true, "jawaban tanpa rincian tidak menghapus rincian");
    assert.equal(b2.jumlah_item, 1);
});

test("faktur lama ber-rincian dengan kolom ringkas kosong tetap diisi walau jawabannya sama", { skip: pgSkip }, async () => {
    // ±55 rb faktur produksi: raw_data sudah memuat detailItem dari webhook lama, tetapi jumlah_item/qty_total/salesman NULL.
    const rinci = { ...baris(4, 0, 2), masterSalesmanId: 77, branchName: "CABANG UJI",
        detailItem: [{ id: 41, item: { no: "B4" }, quantity: 2, unitRatio: 1, dppAmount: 50_000 }] };
    palsukan([[baris(4, 0, 2)]]);
    await jalan();
    await pool.query(`UPDATE sales_invoice SET raw_data = to_jsonb($1::text), jumlah_item = NULL WHERE id = 4`, [JSON.stringify(rinci)]);
    palsukan([[rinci]]); // jawaban ber-rincian yang isinya PERSIS sama dengan raw_data tersimpan
    await jalan();
    const r = (await pool.query(`SELECT jumlah_item, salesman_id::int AS s, cabang_faktur FROM sales_invoice WHERE id = 4`)).rows[0];
    assert.deepEqual(r, { jumlah_item: 1, s: 77, cabang_faktur: "CABANG UJI" });
});

test("putaran kedua modul yang sama dilewati tanpa menyentuh sync_state", { skip: pgSkip }, async () => {
    const pemegang = await admin.connect();
    try {
        await pemegang.query(`SELECT pg_advisory_lock(hashtextextended($1, 0))`, [KUNCI]);
        await pool.query(`UPDATE sync_state SET status = 'syncing', last_page = 7 WHERE module = 'sales_invoice'`);
        const diminta = palsukan([[baris(1, 1, 22)]]);
        const r = await jalan() as { success: boolean; dilewati?: boolean };
        assert.equal(r.success, true);
        assert.equal(r.dilewati, true);
        assert.deepEqual(diminta, [], "Accurate tidak dipanggil");
        assert.deepEqual(await status(), { status: "syncing", last_page: 7 }, "status/halaman milik putaran pemegang kunci tetap");
    } finally {
        await pemegang.query(`SELECT pg_advisory_unlock(hashtextextended($1, 0))`, [KUNCI]);
        pemegang.release();
        await pool.query(`UPDATE sync_state SET status = 'idle', last_page = 1 WHERE module = 'sales_invoice'`);
    }
});

test("halaman gagal: tercatat di log dan sync_state, putaran berikut melanjutkan dari situ", { skip: pgSkip }, async () => {
    const log: string[] = [];
    const errAsli = console.error, warnAsli = console.warn, logAsli = console.log;
    console.error = (...a: unknown[]) => { log.push(a.join(" ")); };
    console.warn = () => {};
    console.log = (...a: unknown[]) => { log.push(a.join(" ")); };
    try {
        palsukan([[baris(1, 40_000, 22)], [baris(2, 0, 3)], [baris(3, 5_000, 1)]], 2);
        const r = await jalan() as { success: boolean; page?: number; message: string };
        assert.equal(r.success, false);
        assert.equal(r.page, 2);
        assert.match(r.message, /halaman 2 gagal 4x berturut-turut \(terakhir: HTTP 503\)/);
        assert.deepEqual(await status(), { status: "error", last_page: 2 });
        assert.ok(log.some((l) => /\[sync\] sales_invoice GAGAL di halaman 2 \(mulai 1, 1 baris tersimpan/.test(l)), log.join("\n"));

        const diminta = palsukan([[baris(1, 40_000, 22)], [baris(2, 0, 3)], [baris(3, 5_000, 1)]]);
        assert.equal((await jalan()).success, true);
        assert.deepEqual(diminta, [2, 3], "lanjut dari halaman yang gagal");
        assert.ok(log.some((l) => /\[sync\] sales_invoice selesai: halaman 2-3, 2 baris, .*lanjutan putaran sebelumnya/.test(l)), log.join("\n"));
        assert.deepEqual(await status(), { status: "idle", last_page: 1 });
    } finally {
        console.error = errAsli; console.warn = warnAsli; console.log = logAsli;
    }
});

const jejakDi = async (tabel: "customer" | "sales_return", id: number) => (await pool.query(`SELECT *, xmin::text AS xmin FROM ${tabel} WHERE id = $1`, [id])).rows[0];

test("pelanggan yang sama tidak ditulis ulang; saldo berubah atau kolom turunan rusak = ditulis; cabang dan alamat tangan bertahan", { skip: pgSkip }, async () => {
    const toko = (ubah: Record<string, unknown> = {}) => ({ id: 11, customerNo: "C-UJI011-AA", name: "TOKO UJI", balance: 1000, customerLimitAmount: true, customerLimitAmountValue: 5000,
        customerLimitAge: false, billStreet: "JL UJI 1", priceCategory: { id: 7, name: "TT" }, branch: { id: 101, name: "CABANG UJI" }, suspended: false, notes: "", ...ubah });
    const sinkron = async (row: Record<string, unknown>) => { palsukan([[row]]); assert.equal((await sync.syncModule("customer", CREDS, tanpaJeda)).success, true); return jejakDi("customer", 11); };
    await sinkron(toko());
    await pool.query(`UPDATE customer SET alamat = 'JL TANGAN, Kel. Uji' WHERE id = 11`); // alamat isian tangan tidak pernah ditimpa
    const a = await jejakDi("customer", 11);
    const b = await sinkron(toko());
    assert.deepEqual([b.xmin, b.synced_at, b.last_update], [a.xmin, a.synced_at, a.last_update], "isi sama = baris tidak disentuh");

    const c = await sinkron(toko({ balance: 2000 }));
    assert.ok(c.synced_at > b.synced_at, "saldo berubah = synced_at maju (feed Web Sales)");
    assert.equal(c.balance, 2000);

    const tanpaCabang = toko({ balance: 2000 }) as Record<string, unknown>; delete tanpaCabang.branch;
    const d = await sinkron(tanpaCabang);
    assert.deepEqual([Number(d.branch_id), d.branch_name, d.alamat], [101, "CABANG UJI", "JL TANGAN, Kel. Uji"], "jawaban tanpa cabang tidak mengosongkan");
    assert.equal((await sinkron(tanpaCabang)).xmin, d.xmin, "cabang yang dipertahankan tidak dianggap berubah terus-menerus");

    // Kolom turunan yang tidak lagi cocok dengan Accurate (mis. pemetaan lama keliru) tetap dibetulkan walau jawabannya sama.
    await pool.query(`UPDATE customer SET credit_limit_amount = 1, price_category_name = NULL WHERE id = 11`);
    const e = await sinkron(tanpaCabang);
    assert.deepEqual([e.credit_limit_amount, e.price_category_name], [5000, "TT"]);
    assert.ok(e.synced_at > d.synced_at, "kolom feed berubah = synced_at maju");
});

test("retur yang sama tidak ditulis ulang; nilai berubah = ditulis dan synced_at maju", { skip: pgSkip }, async () => {
    const retur = (total: number) => ({ id: 21, number: "RJN/2612/UJ21", transDate: "02/12/2026", customerNo: "C-UJI011-AA", totalAmount: total, lastUpdate: "05/12/2026 10:00:00" });
    const sinkron = async (row: Record<string, unknown>) => { palsukan([[row]]); assert.equal((await sync.syncModule("sales_return", CREDS, tanpaJeda)).success, true); return jejakDi("sales_return", 21); };
    const a = await sinkron(retur(10_000));
    const b = await sinkron(retur(10_000));
    assert.deepEqual([b.xmin, b.synced_at], [a.xmin, a.synced_at], "isi sama = baris tidak disentuh");
    const c = await sinkron(retur(9_000));
    assert.ok(c.synced_at > b.synced_at);
    assert.equal(c.total_amount, 9_000);
});

test("sejakSapuanPenuh: putaran pertama sesudah 05.00 WITA penuh, sisanya hanya perubahan", { skip: pgSkip }, () => {
    const s = (mulai: string | null, kini: string, status = "idle") => sync.sejakSapuanPenuh({ lastSyncTimestamp: mulai, status }, new Date(kini));
    const pagi = "2026-12-24T21:15:00.000Z"; // 25 Des 05.15 WITA
    assert.equal(s(pagi, "2026-12-25T03:15:00Z"), "25/12/2026 04:05:00", "11.15 WITA: sejak 05.05 WITA = 04.05 WIB");
    assert.equal(s(pagi, "2026-12-25T15:15:00Z"), "25/12/2026 04:05:00", "23.15 WITA");
    assert.equal(s(pagi, "2026-12-25T21:15:00Z"), null, "05.15 WITA besoknya penuh lagi");
    assert.equal(s("2026-12-25T03:15:00.000Z", "2026-12-25T21:15:00Z"), null, "sapuan penuh yang sempat telat ke siang kembali ke pagi");
    assert.equal(s(pagi, "2026-12-25T03:15:00Z", "syncing"), null, "sapuan penuh belum tuntas");
    assert.equal(s(null, "2026-12-25T03:15:00Z"), null);
    assert.equal(sync.sejakSapuanPenuh(undefined, new Date()), null);
});

test("sesudah sapuan penuh: hanya perubahan yang diminta; sapuan yang terputus dilanjutkan dengan jam mulai aslinya", { skip: pgSkip }, async () => {
    const penuh = async () => (await pool.query(`SELECT status, last_sync_timestamp AS mulai FROM sync_state WHERE module = 'sales_invoice_penuh'`)).rows[0];
    const url: URL[] = [];
    const rekam = (halaman: Array<Array<Record<string, unknown>>>, gagal?: number) => {
        palsukan(halaman, gagal);
        const palsu = globalThis.fetch;
        url.length = 0;
        globalThis.fetch = (async (u: string | URL) => { url.push(new URL(String(u))); return palsu(u); }) as typeof fetch;
    };
    const biasa = () => sync.syncModule("sales_invoice", CREDS, tanpaJeda);
    await pool.query(`DELETE FROM sync_state`);

    const errAsli = console.error, warnAsli = console.warn;
    console.error = console.warn = () => {};
    try {
        rekam([[baris(1, 40_000, 23)], [baris(2, 0, 3)]], 2);
        assert.equal((await biasa()).success, false);
        const awal = await penuh();
        assert.equal(awal.status, "syncing");
        rekam([[baris(1, 40_000, 23)], [baris(2, 0, 3)]]);
        assert.equal((await biasa()).success, true);
        assert.deepEqual(url.map((u) => u.searchParams.get("sp.page")), ["2"], "lanjut dari halaman gagal");
        assert.equal(url[0].searchParams.has("filter.lastUpdate.val"), false);
        assert.deepEqual(await penuh(), { status: "idle", mulai: awal.mulai }, "jam mulai = saat halaman 1 dibaca, bukan saat dilanjutkan");

        // Putaran perubahan yang gagal di halaman 2 tidak boleh membuat putaran berikutnya melewati halaman 1.
        rekam([[baris(1, 0, 23)], [baris(5, 9_000, 0)]], 2);
        assert.equal((await biasa()).success, false);
        rekam([[baris(1, 0, 23)], [baris(5, 9_000, 0)]]);
        assert.equal((await biasa()).success, true);
        assert.deepEqual(url.map((u) => u.searchParams.get("sp.page")), ["1", "2"]);
        assert.equal(url[0].searchParams.get("filter.lastUpdate.op"), "GREATER_EQUAL_THAN");
        assert.equal(url[0].searchParams.get("filter.lastUpdate.val"), sync.sejakSapuanPenuh({ lastSyncTimestamp: awal.mulai, status: "idle" }, new Date(awal.mulai)));
        assert.equal((await jejak(1)).sisa, 0);
        assert.equal((await jejak(5)).sisa, 9_000);

        // Gagal di tengah putaran perubahan lalu hari berganti: sapuan penuh mulai dari halaman 1, bukan dari nomor halaman daftar perubahan.
        await pool.query(`UPDATE sync_state SET last_page = 2, status = 'error' WHERE module = 'sales_invoice'`);
        await pool.query(`UPDATE sync_state SET last_sync_timestamp = '2026-01-01T00:00:00.000Z' WHERE module = 'sales_invoice_penuh'`);
        rekam([[baris(1, 0, 24)], [baris(2, 0, 4)]]);
        assert.equal((await biasa()).success, true);
        assert.deepEqual(url.map((u) => u.searchParams.get("sp.page")), ["1", "2"]);
        assert.equal(url[0].searchParams.has("filter.lastUpdate.val"), false);
    } finally { console.error = errAsli; console.warn = warnAsli; }
});
