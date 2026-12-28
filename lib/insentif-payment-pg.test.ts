/* Uji Postgres EVALUASI (AM040_DATABASE_URL, bukan produksi) rute POST /api/insentif-sales/payments. SKEMA SEKALI-PAKAI (LIKE public.*; DROP di akhir).
 * Yang dijaga: nominal baris yang SUDAH lunas tidak tertimpa layar yang belum dimuat ulang (409, juga saat dua kiriman bersamaan), dan nominal
 * yang berubah lewat jalur sah (baris belum lunas) tercatat lama -> baru di kontrol_audit_log. */
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { Pool } from "pg";

const PG_URL = process.env.AM040_DATABASE_URL ?? "";
const skip = PG_URL ? false : "AM040_DATABASE_URL tidak di-set (Postgres evaluasi lokal AM-040)";
const skema = `uji_bayar_insentif_${randomUUID().slice(0, 8)}`;
let admin: Pool, pool: Pool, POST: (r: NextRequest) => Promise<Response>;

const kirim = async (totalIncentive: number, over: Record<string, unknown> = {}) => {
    const res = await POST(new NextRequest("http://localhost/api/insentif-sales/payments", {
        method: "POST", headers: { host: "localhost:3000", "content-type": "application/json" },
        body: JSON.stringify({ salesCode: "SPV:SPV A", salesName: "SPV A", principle: "*", branch: "*", periodMonth: 9, periodYear: 2026, totalIncentive, paymentStatus: "lunas", ...over }),
    }));
    return { status: res.status, body: await res.json() as { error?: string } };
};
const baris = async () => (await pool.query("SELECT total_incentive, payment_status FROM incentive_payments")).rows;
const jejak = async () => (await pool.query("SELECT action, payload FROM kontrol_audit_log ORDER BY created_at")).rows;

before(async () => {
    if (!PG_URL) return;
    admin = new Pool({ connectionString: PG_URL, max: 1 });
    await admin.query(`CREATE SCHEMA ${skema}`);
    for (const t of ["incentive_payments", "kontrol_audit_log", "app_setting", "user"]) await admin.query(`CREATE TABLE ${skema}."${t}" (LIKE public."${t}" INCLUDING ALL)`);
    const u = new URL(PG_URL);
    u.searchParams.set("options", `-c search_path=${skema}`);
    pool = new Pool({ connectionString: u.toString(), max: 2 });
    Object.assign(process.env, { NODE_ENV: "development", LOCAL_AUTH_BYPASS: "true", DATABASE_URL: u.toString() });
    ({ POST } = await import("../app/api/insentif-sales/payments/route.ts"));
});
after(async () => {
    if (!PG_URL) return;
    await pool?.end();
    await admin.query(`DROP SCHEMA ${skema} CASCADE`);
    await admin.end();
});
beforeEach(async () => { if (PG_URL) await pool.query("DELETE FROM incentive_payments; DELETE FROM kontrol_audit_log"); });

test("baris lunas dengan nominal lain ditolak 409 dan tidak berubah; nominal sama tetap boleh", { skip }, async () => {
    assert.equal((await kirim(800_000)).status, 201);
    const lama = await kirim(950_000);
    assert.equal(lama.status, 409);
    assert.match(lama.body.error ?? "", /sudah lunas.*[Mm]uat ulang/);
    // Tanpa paymentStatus pun nominal baris lunas tidak boleh berubah.
    assert.equal((await kirim(950_000, { paymentStatus: undefined })).status, 409);
    assert.deepEqual(await baris(), [{ total_incentive: 800_000, payment_status: "lunas" }]);
    assert.equal((await kirim(800_000)).status, 200);
});

test("nominal baris yang belum lunas boleh berubah dan jejaknya memuat nominal lama dan baru", { skip }, async () => {
    assert.equal((await kirim(800_000, { paymentStatus: "belum" })).status, 201);
    assert.deepEqual(await jejak(), []);
    assert.equal((await kirim(950_000)).status, 200);
    assert.deepEqual(await baris(), [{ total_incentive: 950_000, payment_status: "lunas" }]);
    assert.deepEqual(await jejak(), [{ action: "ubah_nominal", payload: { totalIncentive: { lama: 800_000, baru: 950_000 } } }]);
});

test("dua kiriman bersamaan untuk penerima yang belum tercatat: satu menang, nominalnya tidak ditimpa", { skip }, async () => {
    // Kunci tabel menahan kedua INSERT sampai keduanya lolos pemeriksaan "belum ada baris".
    const kunci = await pool.connect();
    await kunci.query("BEGIN; LOCK TABLE incentive_payments IN SHARE ROW EXCLUSIVE MODE");
    const dua = Promise.all([kirim(800_000), kirim(950_000)]);
    await new Promise((r) => setTimeout(r, 1500));
    await kunci.query("COMMIT");
    kunci.release();
    const [a, b] = await dua;
    assert.deepEqual([a.status, b.status].sort(), [201, 409]);
    assert.deepEqual(await baris(), [{ total_incentive: a.status === 201 ? 800_000 : 950_000, payment_status: "lunas" }]);
});
