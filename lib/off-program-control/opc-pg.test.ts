/* Uji Postgres EVALUASI (AM040_DATABASE_URL, bukan produksi) rute tulis OPC dan pembuatan klaim. SKEMA SEKALI-PAKAI (LIKE public.*; DROP di akhir).
 * Yang dijaga: dua pengembalian bersamaan tidak melebihi selisih; pengembalian, verifikasi final, dan pengajuan baru tersimpan utuh atau tidak
 * sama sekali; "nomor sedang dipakai" hanya untuk galat 23505, galat lain tidak menyamar. Rute memakai headers(): dijalankan di lingkup
 * permintaan Next tiruan (sama dengan lib/promo-persetujuan-pg.test.ts). */
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";

const PG_URL = process.env.AM040_DATABASE_URL ?? "";
const skip = PG_URL ? false : "AM040_DATABASE_URL tidak di-set (Postgres evaluasi lokal AM-040)";
const skema = `uji_opc_${randomUUID().slice(0, 8)}`;
const TABEL = ["off_batch", "off_batch_item", "off_payment", "off_refund", "off_period_closure", "off_audit_log", "claim_workflow", "claim_workflow_item",
    "claim_submission", "claim_payment", "claim_audit_log", "app_setting", "user"];
let admin: Pool, pool: Pool, n: Awaited<ReturnType<typeof muatRute>>;

async function muatRute() {
    (globalThis as Record<string, unknown>).AsyncLocalStorage ??= AsyncLocalStorage;
    return {
        ...await import("next/dist/server/app-render/work-async-storage.external.js"),
        ...await import("next/dist/server/app-render/work-unit-async-storage.external.js"),
        batch: await import("../../app/api/off-program-control/batches/route.ts"),
        refund: await import("../../app/api/off-program-control/batches/[id]/refund/route.ts"),
        final: await import("../../app/api/off-program-control/batches/[id]/final-claim/route.ts"),
        klaim: await import("../../app/api/claim-workflow/from-off-batch/[offBatchId]/route.ts"),
    };
}
async function minta(rute: (r: never, c: never) => Promise<Response>, isi: unknown, method = "POST") {
    const store = { route: "/uji", forceStatic: false, dynamicShouldError: false };
    const unit = { type: "private-cache", phase: "render", headers: new Headers({ host: "localhost" }) };
    const req = new Request("http://localhost/uji", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(isi) });
    const konteks = { params: Promise.resolve({ id: "b1", offBatchId: "b1" }) };
    const res = await n.workAsyncStorage.run(store as never, () => n.workUnitAsyncStorage.run(unit as never, () => rute(req as never, konteks as never)));
    return { status: res.status, body: await res.json() as { error?: string; message?: string; code?: string; refundId?: string; noPengajuan?: string } };
}
const satu = async (sql: string) => (await pool.query(sql)).rows[0] as Record<string, unknown>;
/** Jalankan `fn` selagi baris tabel yang memenuhi `syarat` pasti gagal disimpan. */
async function gagalkan(tabel: string, syarat: string, fn: () => Promise<void>) {
    await pool.query(`ALTER TABLE ${tabel} ADD CONSTRAINT uji_gagal CHECK (NOT (${syarat}))`);
    try { await fn(); } finally { await pool.query(`ALTER TABLE ${tabel} DROP CONSTRAINT uji_gagal`); }
}

before(async () => {
    if (!PG_URL) return;
    admin = new Pool({ connectionString: PG_URL, max: 1 });
    await admin.query(`CREATE SCHEMA ${skema}`);
    for (const t of TABEL) await admin.query(`CREATE TABLE ${skema}."${t}" (LIKE public."${t}" INCLUDING ALL)`);
    const u = new URL(PG_URL);
    u.searchParams.set("options", `-c search_path=${skema}`);
    pool = new Pool({ connectionString: u.toString(), max: 2 });
    Object.assign(process.env, { NODE_ENV: "development", LOCAL_AUTH_BYPASS: "true", DATABASE_URL: u.toString() });
    n = await muatRute();
});
after(async () => {
    if (!PG_URL) return;
    await pool?.end();
    await admin.query(`DROP SCHEMA ${skema} CASCADE`);
    await admin.end();
});
/** Satu pengajuan lunas Rp 1.000.000 yang menunggu verifikasi final. */
beforeEach(async () => {
    if (!PG_URL) return;
    await pool.query(TABEL.map((t) => `DELETE FROM "${t}"`).join(";"));
    await pool.query(`INSERT INTO off_batch (id, no_pengajuan, gelombang, principle_code, principle_name, bulan, tahun, supervisor_name, status, sm_status, claim_status, om_status, finance_status, final_status, locked, paid_amount, created_by, created_at, updated_at)
        VALUES ('b1', '001/UJI/09/2026', '001', 'UJI', 'PRINSIPAL UJI', '09', '2026', 'SPV A', 'Paid', 'Approved by SM', 'Approved', 'Approved', 'Paid', 'Waiting Claim Final Verification', true, 1000000, 'spv-1', now(), now())`);
    await pool.query(`INSERT INTO off_batch_item (id, batch_id, item_no, row_no, no_surat, nama_program, toko, nominal, cara_bayar, beban, finance_payment_status, created_at, updated_at)
        VALUES ('i1', 'b1', 1, 1, 'S-1', 'Program', 'Toko A', 1000000, 'Tunai', 'CL', 'paid', now(), now())`);
    await pool.query(`INSERT INTO off_payment (id, batch_id, payment_no, payment_date, paid_amount, payment_method, created_at, updated_at) VALUES ('p1', 'b1', 1, '2026-09-10', 1000000, 'Tunai', now(), now())`);
});

const KEMBALI = { refundAmount: 60_000, refundMethod: "Tunai", refundDate: "2026-09-20" };
const berselisih = () => pool.query("UPDATE off_batch SET verified_amount = 900000, status = 'Overpaid - Pending Refund', final_status = 'Pending Refund', refund_status = 'Pending Refund', refund_amount = 100000");
const SELESAI = { action: "complete", alasanSendiri: "uji", claimRefs: [{ itemId: "i1", noSurat: "S-1", noClaim: "KLM-1", finalKwt: true }] };
const BARU = {
    principleName: "DOLPHIN, PT", bulan: "09", tahun: "2026", supervisorName: "SPV A",
    items: [{ noSurat: "S-9", namaProgram: "Program", toko: "Toko A", nominal: "1.500.000,50", caraBayar: "Tunai", type: "Lainnya", typeNote: "uji" }],
};

test("dua pengembalian bersamaan: hanya satu yang tersimpan bila jumlahnya melebihi selisih", { skip }, async () => {
    await berselisih();
    const h = await Promise.all([minta(n.refund.POST, KEMBALI), minta(n.refund.POST, KEMBALI)]);
    assert.deepEqual(h.map((x) => x.status).sort(), [200, 400], JSON.stringify(h));
    assert.deepEqual(await satu("SELECT count(*)::int AS n, sum(refund_amount) AS jumlah FROM off_refund"), { n: 1, jumlah: 60_000 });
    // Sisanya tetap bisa diajukan, dengan nomor berikutnya.
    assert.equal((await minta(n.refund.POST, { ...KEMBALI, refundAmount: 40_000 })).status, 200);
    assert.deepEqual(await satu("SELECT max(refund_no) AS no FROM off_refund"), { no: 2 });
});

test("satu pengembalian hanya bisa diputuskan sekali, dan gagal di tengah tidak meninggalkan apa pun", { skip }, async () => {
    await berselisih();
    await gagalkan("off_audit_log", "action = 'submit_refund'", async () => { await assert.rejects(minta(n.refund.POST, KEMBALI)); });
    assert.deepEqual(await satu("SELECT count(*)::int AS n FROM off_refund"), { n: 0 });
    const { body } = await minta(n.refund.POST, { ...KEMBALI, refundAmount: 100_000 });
    const putus = (action: string) => minta(n.refund.PATCH, { refundId: body.refundId, action }, "PATCH");
    const h = await Promise.all([putus("verify"), putus("reject")]);
    assert.deepEqual(h.map((x) => x.status).sort(), [200, 409], JSON.stringify(h));
    const [r, b] = [await satu("SELECT status FROM off_refund"), await satu("SELECT refund_status, status FROM off_batch")];
    assert.deepEqual(b, r.status === "Verified" ? { refund_status: "Fully Refunded", status: "Completed" } : { refund_status: "Pending Refund", status: "Overpaid - Pending Refund" });
});

test("verifikasi final: item, batch, dan jejak satu kesatuan; dua kiriman bersamaan hanya satu yang menang", { skip }, async () => {
    await gagalkan("off_audit_log", "action = 'complete'", async () => { assert.equal((await minta(n.final.POST, SELESAI)).status, 500); });
    assert.deepEqual(await satu("SELECT no_claim, final_kwt FROM off_batch_item"), { no_claim: null, final_kwt: false });
    assert.deepEqual(await satu("SELECT status FROM off_batch"), { status: "Paid" });
    const h = await Promise.all([minta(n.final.POST, { ...SELESAI, verifiedAmount: 0 }), minta(n.final.POST, { ...SELESAI, verifiedAmount: 0 })]);
    assert.deepEqual(h.map((x) => x.status).sort(), [200, 409], JSON.stringify(h));
    assert.deepEqual(await satu("SELECT final_status, verified_amount, refund_amount FROM off_batch"), { final_status: "Pending Refund", verified_amount: 0, refund_amount: 1_000_000 });
    // Pengingat dari layar lama tidak membuka kembali pengajuan yang sudah selesai.
    assert.equal((await minta(n.final.POST, { action: "remind_incomplete_documents", note: "kurang" })).status, 409);
});

test("pengajuan baru: dua bersamaan mendapat nomor berbeda; item gagal berarti batch tidak tersisa", { skip }, async () => {
    const h = await Promise.all([minta(n.batch.POST, BARU), minta(n.batch.POST, { ...BARU, forceDuplicateNoSurat: true })]);
    assert.deepEqual(h.map((x) => x.status), [200, 200], JSON.stringify(h));
    assert.equal(new Set(h.map((x) => x.body.noPengajuan)).size, 2);
    assert.deepEqual(await satu("SELECT count(*)::int AS n, min(nominal) AS nominal FROM off_batch_item WHERE no_surat = 'S-9'"), { n: 2, nominal: 1_500_000.5 });
    await gagalkan("off_batch_item", "no_surat = 'S-GAGAL'", async () => {
        const g = await minta(n.batch.POST, { ...BARU, items: [{ ...BARU.items[0], noSurat: "S-GAGAL" }] });
        assert.deepEqual([g.status, g.body.code], [500, undefined], JSON.stringify(g));
    });
    assert.deepEqual(await satu("SELECT count(*)::int AS n FROM off_batch"), { n: 3 });
});

test("galat simpan selain nomor kembar tidak dibaca sebagai nomor kembar", { skip }, async () => {
    await gagalkan("off_batch", "supervisor_name = 'GAGAL'", async () => {
        const g = await minta(n.batch.POST, { ...BARU, supervisorName: "GAGAL" });
        assert.deepEqual([g.status, g.body.code], [500, undefined], JSON.stringify(g));
        assert.doesNotMatch(g.body.message ?? "", /sudah pernah|sedang dipakai/);
    });
});

test("klaim dari pengajuan yang sama dibuat bersamaan: satu jadi, satu 409 'sudah ada'", { skip }, async () => {
    const h = await Promise.all([minta(n.klaim.POST, {}), minta(n.klaim.POST, {})]);
    assert.deepEqual(h.map((x) => x.status).sort(), [201, 409], JSON.stringify(h));
    assert.equal(h.find((x) => x.status === 409)?.body.code, "CLAIM_WORKFLOW_ALREADY_EXISTS");
});
