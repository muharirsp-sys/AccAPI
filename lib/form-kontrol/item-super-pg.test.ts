/* Item Super dari faktur Accurate (owner 22 Des 2026; 0055) di Postgres EVALUASI (AM040_DATABASE_URL, bukan produksi): skema sekali-pakai.
 * Membuktikan: rincian faktur -> omzet_barang_hari (bonus tak dihitung qty, faktur tanpa rincian dihitung terpisah), sidik isi (bukan synced_at)
 * menentukan hitung ulang, daftar per channel / salesman, daftar kosong tidak menghapus daftar lama, NKA lama -> OFFICE, migrate-pg OK -> SKIP.
 * Tanpa env dilewati. Data contoh rekaan. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";

const PG_URL = process.env.AM040_DATABASE_URL ?? "";
const pgSkip = PG_URL ? false : "AM040_DATABASE_URL tidak di-set (Postgres evaluasi lokal AM-040)";
const skema = `uji_isacc_${randomUUID().slice(0, 8)}`;
let admin: Pool, pool: Pool;
const urlSkema = () => { const u = new URL(PG_URL); u.searchParams.set("options", `-c search_path=${skema}`); return u.toString(); };
const berkas = (p: string) => readFile(new URL(p, import.meta.url), "utf8");
let m: typeof import("./item-super-db.ts"), o: typeof import("./omzet-barang.ts");

type Baris = { no: string; dpp: number; qty?: number; harga?: number };
let id = 0;
async function faktur(tgl: string, cust: string, sales: number, barang: Baris[] | null, cabang = "PRINCIPLE A") {
    const j = JSON.stringify({ masterSalesmanId: sales, branchName: cabang, detailItem: (barang ?? []).map((b) => ({ item: { no: b.no }, dppAmount: b.dpp,
        quantity: b.qty ?? 1, unitRatio: 12, unitPrice: b.harga ?? 1000 })) });
    const total = (barang ?? []).reduce((n, b) => n + b.dpp, 0);
    await pool.query(`INSERT INTO sales_invoice (id, number, trans_date, customer_no, salesman_id, dpp, cabang_faktur, raw_data, synced_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, to_jsonb($8::text), now())`, [++id, `INV/${id}`, tgl, cust, sales, total, barang ? cabang : null, j]);
    return id;
}

before(async () => {
    if (!PG_URL) return;
    admin = new Pool({ connectionString: PG_URL, max: 1 });
    await admin.query(`CREATE SCHEMA ${skema}`);
    for (const t of ["user", "sales_profile", "jks_master", "ao_control_daily", "merchandising_check", "kontrol_audit_log", "customer", "branch", "accurate_employee", "item", "sales_invoice"]) {
        await admin.query(`CREATE TABLE ${skema}."${t}" (LIKE public."${t}" INCLUDING DEFAULTS INCLUDING INDEXES)`);
        const wajib = await admin.query(`SELECT column_name FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 AND is_nullable = 'NO' AND column_default IS NULL`, [skema, t]);
        if (["customer", "accurate_employee", "item", "sales_invoice"].includes(t)) {
            for (const { column_name: k } of wajib.rows) if (k !== "id") await admin.query(`ALTER TABLE ${skema}."${t}" ALTER COLUMN "${k}" DROP NOT NULL`);
        }
    }
    pool = new Pool({ connectionString: urlSkema(), max: 2 });
    for (const f of ["0033_order_cabang", "0034_kunjungan_luar_rute", "0036_supervisor_review", "0041_jks_item_super", "0051_cabang_faktur"]) await pool.query(await berkas(`../../db/migrations/${f}.sql`));
    await pool.query(`INSERT INTO item_super (id, principle, channel, sales_code, kode_barang, nama_barang, peringkat, periode, diunggah_oleh)
        VALUES ('lama', 'PRINCIPLE A', 'NKA', '', 'OLD', 'LAMA', 1, 'lama', 'u')`);
    await pool.query(await berkas("../../db/migrations/0055_item_super_accurate.sql"));
    await pool.query(`INSERT INTO accurate_employee (id, number, name) VALUES (1, 'S-1', 'SALES A_ X1'), (2, 'S-2', 'OFFICE_ X')`);
    await pool.query(`INSERT INTO customer (id, "customerNo", name, category_name) VALUES (1, 'T1', 'T1', 'TT'), (2, 'M1', 'M1', 'MT'), (3, 'N1', 'N1', 'NKA')`);
    await pool.query(`INSERT INTO item (id, no, name, suspended) VALUES (1, 'A', 'BARANG A', false), (2, 'B', 'BARANG B', false), (3, 'ABCDEFGHIJKLM1', 'VARIAN 1', true),
        (4, 'ABCDEFGHIJKLM2', 'VARIAN 2', false)`);
    process.env.DATABASE_URL = urlSkema();
    [m, o] = [await import("./item-super-db.ts"), await import("./omzet-barang.ts")];
});

after(async () => {
    if (!PG_URL) return;
    await (await import("../db.ts")).pool.end().catch(() => undefined);
    await pool?.end();
    await admin.query(`DROP SCHEMA IF EXISTS ${skema} CASCADE`);
    await admin.end();
});

test("PG 0055: baris NKA lama tetap sah (image lama), channel lain ditolak, jalan ulang aman, migrate-pg SKIP", { skip: pgSkip }, async () => {
    assert.equal((await pool.query(`SELECT channel FROM item_super`)).rows[0].channel, "NKA");
    await assert.rejects(pool.query(`UPDATE item_super SET channel = 'XX'`), /item_super_channel/);
    await pool.query(await berkas("../../db/migrations/0055_item_super_accurate.sql"));
    const { migrations } = await import("../../scripts/migrate-pg.mjs") as { migrations: { nama: string; sudahAda: string; sql: string }[] };
    const e = migrations.find((x) => x.nama === "item super dari accurate")!;
    assert.equal((await pool.query(e.sudahAda)).rowCount, 1);
    await pool.query("DROP TABLE omzet_barang_hari, omzet_hari_status");
    assert.equal((await pool.query(e.sudahAda)).rowCount, 0);
    await pool.query(e.sql);
    assert.equal((await pool.query(e.sudahAda)).rowCount, 1);
    await pool.query(await berkas("../../db/migrations/0061_kamus_kpi.sql")); // kolom bruto yang ditulis hitungHari
});

test("PG hitung: faktur kosong tidak menghapus daftar lama; lalu 80% per channel dan salesman; varian digabung", { skip: pgSkip }, async () => {
    await m.hitungUlangItemSuper("u", "2026-12-22", true, 0);
    assert.match((await m.statusHitung("2026-12-22")).kerja?.galat ?? "", /daftar lama/);
    assert.equal((await pool.query(`SELECT count(*)::int n FROM item_super WHERE id = 'lama'`)).rows[0].n, 1);

    for (let d = 1; d <= 30; d++) await faktur(`${String(d).padStart(2, "0")}/11/2026`, "T1", 1, [{ no: "A", dpp: 80, qty: 2 }, { no: "B", dpp: 20 }, { no: "B", dpp: 0, harga: 0, qty: 9 }]);
    await faktur("15/07/2026", "M1", 1, [{ no: "ABCDEFGHIJKLM1", dpp: 70 }, { no: "ABCDEFGHIJKLM2", dpp: 30 }]);
    await faktur("16/07/2026", "N1", 1, [{ no: "B", dpp: 50 }]);
    await faktur("16/07/2026", "T1", 2, [{ no: "B", dpp: 50 }]);
    await faktur("17/07/2026", "T1", 1, null);
    await faktur("31/05/2026", "T1", 1, [{ no: "B", dpp: 999999 }]);          // di luar jendela
    await faktur("01/12/2026", "T1", 1, [{ no: "B", dpp: 999999 }]);          // bulan berjalan: diringkas, tidak ikut daftar
    assert.equal(await m.hitungUlangItemSuper("u", "2026-12-22", true, 0), true);
    const s = await m.statusHitung("2026-12-22");
    assert.deepEqual([s.periodeDaftar, s.faktur, s.tanpaRincian, s.belum, s.kerja?.galat], ["Jun s/d Nov 2026", 34, 1, 0, null]);
    const r = await m.daftarItemSuper("PRINCIPLE A");
    assert.deepEqual(r.map((x) => [x.channel, x.salesCode, x.kodeBarang, x.kodeLain, x.jumlahToko]), [
        ["GT", "", "A", [], 1], ["GT", "S-1", "A", [], 1],                      // A tepat 80%; S-1 punya 30 transaksi
        ["MT", "", "ABCDEFGHIJKLM2", ["ABCDEFGHIJKLM1"], 1],                   // varian 1 nonaktif: kode utama varian 2
        ["OFFICE", "", "B", [], 2]]);                                          // toko NKA + akun kantor
    const b = (await pool.query(`SELECT qty::float8 qty, dpp::float8 dpp, faktur FROM omzet_barang_hari WHERE tanggal = '2026-11-01' ORDER BY item_no`)).rows;
    assert.deepEqual(b, [{ qty: 24, dpp: 80, faktur: 1 }, { qty: 12, dpp: 20, faktur: 1 }]);   // satuan terkecil; bonus tidak dihitung
});

test("PG basi: sync tanpa perubahan tidak memicu hitung ulang; isi berubah, faktur dihapus, dan rincian menyusul memicunya", { skip: pgSkip }, async () => {
    const basi = () => o.tanggalBasi("2026-06-01", "2026-11-30");
    assert.deepEqual(await basi(), []);
    await pool.query(`UPDATE sales_invoice SET synced_at = now() + interval '1 day'`);
    assert.deepEqual(await basi(), []);
    await pool.query(`UPDATE sales_invoice SET dpp = dpp + 1 WHERE trans_date = '05/11/2026'`);
    await pool.query(`DELETE FROM sales_invoice WHERE trans_date = '16/07/2026'`);
    await pool.query(`UPDATE sales_invoice SET cabang_faktur = 'PRINCIPLE A' WHERE trans_date = '17/07/2026'`);
    assert.deepEqual(await basi(), ["2026-11-05", "2026-07-17", "2026-07-16"]);
    for (const t of await basi()) await o.hitungHari(t);
    assert.deepEqual(await basi(), []);
    assert.equal((await pool.query(`SELECT count(*)::int n FROM omzet_barang_hari WHERE tanggal = '2026-07-16'`)).rows[0].n, 0);
});
