/* Pembagian Incaso di Postgres EVALUASI (AM040_DATABASE_URL, bukan produksi): SKEMA SEKALI-PAKAI, tabel disalin `LIKE public.*` + 0076, DROP di akhir.
 * Lewat titik masuk ASLI (simpanPembagian, muatPembagian, gantiNamaIncaso). Data contoh generik. Tanpa env dilewati. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";

const PG_URL = process.env.AM040_DATABASE_URL ?? "";
const pgSkip = PG_URL ? false : "AM040_DATABASE_URL tidak di-set (Postgres evaluasi lokal AM-040)";
const skema = `uji_inc_${randomUUID().slice(0, 8)}`, oleh = { id: "u1", nama: "INCASO" };
let admin: Pool, pool: Pool, m: typeof import("./incaso-db.ts");

before(async () => {
    if (!PG_URL) return;
    admin = new Pool({ connectionString: PG_URL, max: 1 });
    await admin.query(`CREATE SCHEMA ${skema}`);
    for (const t of ["sales_profile", "jks_master", "customer", "accurate_employee", "form_tagihan", "kontrol_audit_log"])
        await admin.query(`CREATE TABLE ${skema}."${t}" (LIKE public."${t}" INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING INDEXES)`);
    const u = new URL(PG_URL);
    u.searchParams.set("options", `-c search_path=${skema}`);
    pool = new Pool({ connectionString: u.toString(), max: 1 });
    const ddl = await readFile(new URL("../../db/migrations/0076_incaso_bagian.sql", import.meta.url), "utf8");
    await pool.query(ddl);
    await pool.query(ddl); // idempoten
    await pool.query(`INSERT INTO customer (id, "customerNo", name, raw_data, last_update, suspended) VALUES (1, 'C-1-AA', 'TOKO SATU', '{}', '', false), (2, 'C-10-AA', 'TOKO SEPULUH', '{}', '', false)`);
    await pool.query(`INSERT INTO accurate_employee (id, number, name, salesman, suspended, raw_data) VALUES (1, 'S-A', 'SALES A', true, false, '{}'), (2, 'S-B', 'SALES B', true, false, '{}')`);
    await pool.query(`INSERT INTO jks_master (id, sales_code, sales_name, cust_code, cust_name, hari_kunjungan, minggu_pattern, principle, visit_frequency, is_active, created_at, updated_at) VALUES
        ('a', 'S-A', 'SALES A', 'C-1', 'TOKO SATU', 'Selasa', 'all', 'AA', 4, true, now(), now()), ('b', 'S-B', 'SALES B', 'C-1', 'TOKO SATU', 'Selasa', 'all', 'AA', 4, true, now(), now())`);
    process.env.DATABASE_URL = u.toString();
    m = await import("./incaso-db.ts");
});
after(async () => {
    if (!PG_URL) return;
    await (await import("../db.ts")).pool.end().catch(() => undefined);
    await pool?.end();
    await admin.query(`DROP SCHEMA IF EXISTS ${skema} CASCADE`);
    await admin.end();
});
const ringkas = async () => (await m.muatPembagian()).map((b) => `${b.jenis} ${b.kode} ${b.nama} = ${b.incaso}`);
const catatan = async () => Number((await pool.query("SELECT count(*) n FROM kontrol_audit_log WHERE entity = 'incaso_bagian'")).rows[0].n);

test("bagi, tolak utuh bila ada kode asing, lepas, ganti nama", { skip: pgSkip }, async () => {
    assert.deepEqual(await ringkas(), ["sales S-A SALES A = null", "sales S-B SALES B = null"]);
    // Satu kode asing = tidak ada yang tersimpan.
    assert.match(String(await m.simpanPembagian([{ kode: "S-A", incaso: "Incaso 1" }, { kode: "C-99", incaso: "Incaso 1" }], oleh)), /tidak ada di data sales maupun toko: C-99\./);
    assert.deepEqual([await ringkas(), await catatan()], [["sales S-A SALES A = null", "sales S-B SALES B = null"], 0]);
    // Kode dan ejaan dirapikan; jenis dikenali dari datanya; C-1 tidak tertukar dengan C-10.
    assert.deepEqual(await m.simpanPembagian([{ kode: " s-a ", incaso: "Incaso  1" }, { kode: "S-B", incaso: "INCASO 1" }, { kode: "C-1", incaso: "Incaso NKA" }], oleh), { berubah: 3 });
    assert.deepEqual(await ringkas(), ["sales S-A SALES A = Incaso 1", "sales S-B SALES B = Incaso 1", "toko C-1 TOKO SATU = Incaso NKA"]);
    // Isi yang sama = tidak ada perubahan dan tidak ada catatan baru.
    assert.deepEqual([await m.simpanPembagian([{ kode: "S-A", incaso: "incaso 1" }], oleh), await catatan()], [{ berubah: 0 }, 1]);
    assert.deepEqual(await m.simpanPembagian([{ kode: "S-B", incaso: null }, { kode: "C-1", incaso: "" }], oleh), { berubah: 2 });
    assert.deepEqual(await ringkas(), ["sales S-A SALES A = Incaso 1", "sales S-B SALES B = null"]);
    await m.simpanPembagian([{ kode: "S-B", incaso: "Incaso 2" }], oleh);
    assert.match(String(await m.gantiNamaIncaso("Incaso 1", "incaso 2", oleh)), /sudah dipakai/);
    assert.match(String(await m.gantiNamaIncaso("Tidak Ada", "Baru", oleh)), /tidak ditemukan/);
    assert.deepEqual(await m.gantiNamaIncaso("Incaso 1", "INCASO 1", oleh), { berubah: 1 });
    assert.deepEqual(await m.gantiNamaIncaso("INCASO 1", "Sari", oleh), { berubah: 1 });
    assert.deepEqual(await ringkas(), ["sales S-A SALES A = Sari", "sales S-B SALES B = Incaso 2"]);
    // Kode Accurate berakhiran divisi disimpan sebagai kode dasarnya; toko tanpa JKS tetap dikenali; satu toko tidak bisa menunjuk dua Incaso; "-" = dilepas.
    assert.match(String(await m.simpanPembagian([{ kode: "C-1-AA", incaso: "Incaso 2" }, { kode: "C-1", incaso: "Sari" }], oleh)), /Toko C-1 tertulis dengan dua Incaso/);
    assert.deepEqual(await m.simpanPembagian([{ kode: "C-1-AA", incaso: "Incaso 2" }, { kode: "C-10-AA", incaso: "Incaso 2" }, { kode: "S-B", incaso: "-" }], oleh), { berubah: 3 });
    assert.deepEqual((await ringkas()).slice(1), ["sales S-B SALES B = null", "toko C-1 TOKO SATU = Incaso 2", "toko C-10 TOKO SEPULUH = Incaso 2"]);
    assert.match(String(await m.simpanPembagian([{ kode: "C", incaso: "Sari" }], oleh)), /tidak ada di data sales maupun toko: C/, "salah ketik kode toko");
    assert.match(String(await m.simpanPembagian([{ kode: "S-A", incaso: "x".repeat(41) }], oleh)), /paling panjang/);
});
