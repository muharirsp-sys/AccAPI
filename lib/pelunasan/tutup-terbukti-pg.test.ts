/*
 * Tujuan: Uji Postgres EVALUASI (AM040_DATABASE_URL, bukan produksi) penutupan otomatis pelunasan yang terbukti: yang sama persis menjadi SUCCESS beserta jejaknya, semua yang meragukan dibiarkan.
 * Caller: npm run test:pg. Dependensi: ./tutup-terbukti, pg. SKEMA SEKALI-PAKAI (LIKE public.*, DROP di akhir). Main Functions: -. Side Effects: membuat dan menghapus skema uji.
 */
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { buildSalesReceiptIdempotencyPayload } from "../sales-receipt-fingerprint.ts";
import { PELAKU_SISTEM, tutupTerbukti } from "./tutup-terbukti.ts";

const PG_URL = process.env.AM040_DATABASE_URL ?? "";
const skip = PG_URL ? false : "AM040_DATABASE_URL tidak di-set (Postgres evaluasi lokal AM-040)";
const skema = `uji_terbukti_${randomUUID().slice(0, 8)}`, TABEL = ["idempotency_log", "idempotency_override", "idempotency_resolution", "kasir_pelunasan", "kasir_pelunasan_faktur", "kasir_pelunasan_baca"];
const KINI = new Date("2026-12-10T03:00:00.000Z"), LAMA = "2026-12-09 05:06:07.123456";
let admin: Pool, pool: Pool, id = 0;
const q = async (s: string, v: unknown[] = []) => (await pool.query(s, v)).rows;
const sapu = () => tutupTerbukti(drizzle(pool) as never, KINI);

type Isi = [faktur: string, nilai: number, potongan?: number];
/** Baris idempotency_log seperti yang ditulis route lock; mengembalikan kuncinya. */
async function kiriman(isi: Isi[], x: { status?: string; toko?: string; db?: string | null; diubah?: string; catatan?: string; tanggal?: string } = {}) {
    const p = buildSalesReceiptIdempotencyPayload({ customerNo: x.toko ?? "C-A", transDate: x.tanggal ?? "09/12/2026",
        detailInvoice: isi.map(([invoiceNo, paymentAmount, potongan]) => ({ invoiceNo, paymentAmount, detailDiscount: potongan ? [{ accountNo: "61", discountNotes: x.catatan ?? "", amount: potongan }] : [] })) });
    await q(`INSERT INTO idempotency_log (key, status, "invoiceNo", "customerNo", amount, "transDate", "createdAt", "updatedAt", "lockId", "databaseId") VALUES ($1,$2,$3,$4,$5,$6,$7,$7,'L1',$8)`,
        [p.key, x.status ?? "UNKNOWN", p.invoiceNo, p.customerNo, p.amount, p.transDate, x.diubah ?? LAMA, x.db === undefined ? "DB-1" : x.db]);
    return p.key;
}
/** Satu penerimaan di salinan Accurate; `nilai` = invoicePayment (bersih). */
async function penerimaan(isi: Isi[], x: { tanggal?: string; db?: string } = {}) {
    const n = ++id, nomor = `PR.${n}`, db = x.db ?? "DB-1";
    await q(`INSERT INTO kasir_pelunasan (database_id, pelunasan_id, nomor, tanggal, metode, cheque_amount) VALUES ($1,$2,$3,$4,'BANK_TRANSFER',$5)`, [db, n, nomor, x.tanggal ?? "2026-12-09", isi.reduce((s, [, v]) => s + v, 0)]);
    for (const [i, [no, v]] of isi.entries()) await q(`INSERT INTO kasir_pelunasan_faktur (database_id, pelunasan_id, faktur_id, nomor_faktur, invoice_payment) VALUES ($1,$2,$3,$4,$5)`, [db, n, i + 1, no, v]);
    await dibaca(x.tanggal ?? "2026-12-09", "lengkap", "2026-12-10T02:59:50Z", db);
    return nomor;
}
/** Status baca salinan satu tanggal; yang sudah ada tidak ditimpa. */
const dibaca = (tanggal: string, statusBaca: "lengkap" | "sebagian", mulai: string, db = "DB-1") =>
    q(`INSERT INTO kasir_pelunasan_baca (database_id, tanggal, status, jumlah_daftar, sisa_detail, mulai_pada, selesai_pada, lengkap_pada, pemicu) VALUES ($1,$2,$3,9,$4,$5,$5,$5,'cron') ON CONFLICT DO NOTHING`,
        [db, tanggal, statusBaca, statusBaca === "lengkap" ? 0 : 1, mulai]);
const status = async (key: string) => (await q(`SELECT status FROM idempotency_log WHERE key = $1`, [key]))[0].status;
const jejak = () => q(`SELECT key, previous_status, decision, accurate_number, database_id, lock_id, actor FROM idempotency_resolution`);

before(async () => {
    if (!PG_URL) return;
    admin = new Pool({ connectionString: PG_URL, max: 1 });
    await admin.query(`CREATE SCHEMA ${skema}`);
    for (const t of TABEL) await admin.query(`CREATE TABLE ${skema}."${t}" (LIKE public."${t}" INCLUDING ALL)`);
    const w = new URL(PG_URL); w.searchParams.set("options", `-c search_path=${skema}`);
    pool = new Pool({ connectionString: w.toString(), max: 3 });
});
beforeEach(async () => { if (PG_URL) await pool.query(`TRUNCATE ${TABEL.join(", ")}`); });
after(async () => { if (!PG_URL) return; await pool.end(); await admin.query(`DROP SCHEMA ${skema} CASCADE`); await admin.end(); });

test("PG: satu penerimaan yang sama persis menutup barisnya, dengan nomor dan pelaku di jejak; putaran berikutnya tidak menulis lagi", { skip }, async () => {
    const key = await kiriman([["INV-1", 1000, 100], ["INV-2", 500, -0.4], ["RJN-1", -200]]), nomor = await penerimaan([["INV-2", 500.4], ["RJN-1", -200], ["INV-1", 900]]);
    assert.deepEqual(await sapu(), { diperiksa: 1, ditutup: 1 });
    assert.equal(await status(key), "SUCCESS");
    assert.deepEqual(await jejak(), [{ key, previous_status: "UNKNOWN", decision: "terposting", accurate_number: nomor, database_id: "DB-1", lock_id: "L1", actor: PELAKU_SISTEM }]);
    assert.deepEqual(await sapu(), { diperiksa: 0, ditutup: 0 });
    assert.equal((await jejak()).length, 1);
});

test("PG: yang bukan bukti dibiarkan: nilai per faktur beda, faktur kurang, tanggal lain, database lain, kiriman lama tanpa database", { skip }, async () => {
    const beda = [await kiriman([["INV-1", 1000]]), await kiriman([["INV-2", 300], ["INV-3", 300]]), await kiriman([["INV-4", 700]]), await kiriman([["INV-5", 800]]), await kiriman([["INV-6", 900]], { db: null })];
    await penerimaan([["INV-1", 990]]); await penerimaan([["INV-2", 300]]); await penerimaan([["INV-4", 700]], { tanggal: "2026-12-08" }); await penerimaan([["INV-5", 800]], { db: "DB-2" }); await penerimaan([["INV-6", 900]]);
    assert.equal((await sapu()).ditutup, 0);
    for (const k of beda) assert.equal(await status(k), "UNKNOWN");
    assert.equal((await jejak()).length, 0);
});

test("PG: penerimaan yang bisa milik lebih dari satu kiriman tidak dipakai", { skip }, async () => {
    // Dua penerimaan sama persis (mungkin dobel di Accurate): Finance yang memutuskan.
    const dobel = await kiriman([["INV-1", 1000]]); await penerimaan([["INV-1", 1000]]); await penerimaan([["INV-1", 1000]]);
    // Dua kiriman bernilai sama dengan catatan potongan berbeda, satu penerimaan.
    const a = await kiriman([["INV-2", 500, 50]], { catatan: "Klaim A" }), b = await kiriman([["INV-2", 500, 50]], { catatan: "Klaim B" }); await penerimaan([["INV-2", 450]]);
    // Kiriman kembar yang sudah SUCCESS sudah memiliki penerimaannya.
    await kiriman([["INV-3", 600, 60]], { catatan: "Klaim A", status: "SUCCESS" }); const c = await kiriman([["INV-3", 600, 60]], { catatan: "Klaim B" }); await penerimaan([["INV-3", 540]]);
    // Kembaran yang sudah SUCCESS tetap pemilik walau catatannya tidak terurai, atau barisnya lama tanpa database.
    await kiriman([["INV-5", 700, 70]], { catatan: "Klaim: A", status: "SUCCESS" }); const e = await kiriman([["INV-5", 700, 70]], { catatan: "Klaim B" }); await penerimaan([["INV-5", 630]]);
    await kiriman([["INV-6", 900, 90]], { catatan: "Klaim A", db: null }); const f = await kiriman([["INV-6", 900, 90]], { catatan: "Klaim B" }); await penerimaan([["INV-6", 810]]);
    // Nomornya sudah dipakai Finance untuk kiriman lain.
    const d = await kiriman([["INV-4", 800]]), no = await penerimaan([["INV-4", 800]]);
    await q(`INSERT INTO idempotency_resolution (id, key, previous_status, decision, accurate_number, database_id, checked_source, reason, actor) VALUES ('r1','PAY_lain','UNKNOWN','terposting',$1,'DB-1','Accurate','Sudah dicocokkan Finance','u1')`, [no]);
    assert.equal((await sapu()).ditutup, 0);
    for (const k of [dobel, a, b, c, d, e, f]) assert.equal(await status(k), "UNKNOWN");
});

test("PG: kiriman yang masih berjalan tidak disentuh; yang macet lebih dari 2 menit (terkirim) atau 15 menit (belum terkirim) ditutup", { skip }, async () => {
    const baru = "2026-12-10 02:59:30", jalan = await kiriman([["INV-1", 100]], { status: "SENDING", diubah: baru }), siap = await kiriman([["INV-2", 200]], { status: "PROCESSING", diubah: "2026-12-10 02:50:00" });
    const macet = await kiriman([["INV-3", 300]], { status: "SENDING", diubah: "2026-12-10 02:57:00" }), yatim = await kiriman([["INV-4", 400]], { status: "PROCESSING" });
    for (const [no, v] of [["INV-1", 100], ["INV-2", 200], ["INV-3", 300], ["INV-4", 400]] as Isi[]) await penerimaan([[no, v]]);
    assert.deepEqual(await sapu(), { diperiksa: 4, ditutup: 2 });
    assert.deepEqual([await status(jalan), await status(siap), await status(macet), await status(yatim)], ["SENDING", "PROCESSING", "SUCCESS", "SUCCESS"]);
});

test("PG: salinan yang belum lengkap atau dibaca sebelum kirimannya bukan bukti; begitu lengkap, barisnya ditutup", { skip }, async () => {
    const sebagian = await kiriman([["INV-1", 100]]), basi = await kiriman([["INV-2", 200]], { tanggal: "08/12/2026" });
    await dibaca("2026-12-09", "sebagian", "2026-12-10T02:59:00Z"); await dibaca("2026-12-08", "lengkap", "2026-12-09T05:00:00Z");
    await penerimaan([["INV-1", 100]]); await penerimaan([["INV-2", 200]], { tanggal: "2026-12-08" });
    assert.deepEqual(await sapu(), { diperiksa: 0, ditutup: 0 });
    await q(`UPDATE kasir_pelunasan_baca SET status = 'lengkap', sisa_detail = 0, mulai_pada = '2026-12-10T02:59:50Z'`);
    assert.deepEqual(await sapu(), { diperiksa: 2, ditutup: 2 });
    assert.deepEqual([await status(sebagian), await status(basi)], ["SUCCESS", "SUCCESS"]);
});

test("PG: kiriman yang diizinkan dobel tetap untuk Finance; tanggal mustahil tidak menggagalkan sapuan kiriman lain", { skip }, async () => {
    const dobel = await kiriman([["INV-1", 1000]]), wajar = await kiriman([["INV-2", 300]]), rusak = [await kiriman([["INV-3", 1]], { tanggal: "12/25/2026" }), await kiriman([["INV-4", 1]], { tanggal: "31/02/2026" })];
    await q(`INSERT INTO idempotency_override (id, lock_id, key, actor, reason, block_reason, action, database_id) VALUES ('o1','L1',$1,'u1','Pelunasan kedua yang sah','ACCURATE_HISTORY','allow_duplicate','DB-1')`, [dobel]);
    await penerimaan([["INV-1", 1000]]); await penerimaan([["INV-2", 300]]); await penerimaan([["INV-4", 1]], { tanggal: "2026-03-03" });
    assert.equal((await sapu()).ditutup, 1);
    assert.deepEqual([await status(dobel), await status(wajar), await status(rusak[0]), await status(rusak[1])], ["UNKNOWN", "SUCCESS", "UNKNOWN", "UNKNOWN"]);
});
