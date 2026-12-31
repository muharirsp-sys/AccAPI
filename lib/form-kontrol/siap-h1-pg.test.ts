/* Form Tagihan disiapkan H-1 (owner 30 Des 2026) di Postgres EVALUASI (AM040_DATABASE_URL, bukan produksi): skema sekali-pakai, pola sama dengan
 * ./pemegang-pg.test.ts. Yang dibuktikan: penyusunan pagi tidak menggandakan form atau mengembalikan nota yang dibuang; nota yang terbit sesudah
 * disiapkan masuk lewat lengkapiNota; nota yang masih dibawa salesman hari ini tidak masuk form salesman lain sampai ditandai kembali; nota yang
 * terlanjur dipegang dua salesman terbaca di notaDipegangLain; batas tanggal melewati Minggu dan libur. Data contoh generik. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";

const PG_URL = process.env.AM040_DATABASE_URL ?? "";
const pgSkip = PG_URL ? false : "AM040_DATABASE_URL tidak di-set (Postgres evaluasi lokal AM-040)";
const TABEL = ["sales_profile", "jks_master", "ao_control_daily", "kunjungan_luar_rute", "noo_toko", "toko_koordinat", "customer", "branch",
    "accurate_employee", "sales_invoice", "form_tagihan", "form_tagihan_nota", "kalender_kerja"];
const skema = `uji_h1_${randomUUID().slice(0, 8)}`;
const [SELASA, RABU] = ["2027-01-05", "2027-01-06"];
let admin: Pool, pool: Pool, nota: typeof import("./nota-db.ts"), batas: typeof import("./batas-form.ts");

const faktur = (id: number, toko: string, salesman: number) => pool.query(`INSERT INTO sales_invoice (id, number, trans_date, customer_no, customer_name, total_amount,
    outstanding, status, due_date, raw_data, last_update, salesman_id) VALUES ($1::bigint, 'INV/2701/UJ' || ($1::bigint)::text, '01/01/2027', $2, 'TOKO', 1000000, 400000, 'Belum Lunas', '31/01/2027', '"{}"', '', $3)`, [id, toko, salesman]);

before(async () => {
    if (!PG_URL) return;
    admin = new Pool({ connectionString: PG_URL, max: 1 });
    await admin.query(`CREATE SCHEMA ${skema}`);
    for (const t of TABEL) await admin.query(`CREATE TABLE ${skema}."${t}" (LIKE public."${t}" INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING INDEXES)`);
    const u = new URL(PG_URL);
    u.searchParams.set("options", `-c search_path=${skema}`);
    pool = new Pool({ connectionString: u.toString(), max: 2 });
    await pool.query(await readFile(new URL("../../db/migrations/0051_cabang_faktur.sql", import.meta.url), "utf8"));
    await pool.query(`INSERT INTO branch (id, name, default_branch, suspended, raw_data, last_update) VALUES (1, 'CABANG A', false, false, '{}', '')`);
    await pool.query(`INSERT INTO customer (id, "customerNo", name, raw_data, last_update, branch_id, branch_name, suspended) VALUES
        (11, 'C-1-CA', 'TOKO SATU', '{}', '', 1, 'CABANG A', false), (12, 'C-2-CA', 'TOKO DUA', '{}', '', 1, 'CABANG A', false)`);
    await pool.query(`INSERT INTO accurate_employee (id, number, name, branch_id, salesman, suspended, raw_data) VALUES
        (101, 'S-A', 'SALES A', 1, true, false, '{}'), (102, 'S-B', 'SALES B', 1, true, false, '{}')`);
    await pool.query(`INSERT INTO sales_profile (id, user_id, sales_code, sales_name, principle, branch, accurate_linked, created_at, updated_at) VALUES
        ('p1', 'u1', 'S-A', 'SALES A', 'CABANG A', 'CABANG A', true, now(), now()), ('p2', 'u2', 'S-B', 'SALES B', 'CABANG A', 'CABANG A', true, now(), now())`);
    // Toko 1: Selasa S-A, Rabu S-B. Toko 2: Rabu S-B.
    await pool.query(`INSERT INTO jks_master (id, sales_code, sales_name, cust_code, cust_name, hari_kunjungan, minggu_pattern, principle, visit_frequency, is_active, created_at, updated_at) VALUES
        ('j1', 'S-A', 'SALES A', 'C-1', 'TOKO SATU', 'Selasa', 'all', 'CABANG A', 4, true, now(), now()),
        ('j2', 'S-B', 'SALES B', 'C-1', 'TOKO SATU', 'Rabu', 'all', 'CABANG A', 4, true, now(), now()),
        ('j3', 'S-B', 'SALES B', 'C-2', 'TOKO DUA', 'Rabu', 'all', 'CABANG A', 4, true, now(), now())`);
    await faktur(1, "C-1-CA", 101); await faktur(2, "C-2-CA", 102); await faktur(3, "C-2-CA", 102);
    process.env.DATABASE_URL = u.toString();
    nota = await import("./nota-db.ts");
    batas = await import("./batas-form.ts");
});
after(async () => {
    if (!PG_URL) return;
    await (await import("../db.ts")).pool.end().catch(() => undefined);
    await pool?.end();
    await admin.query(`DROP SCHEMA IF EXISTS ${skema} CASCADE`);
    await admin.end();
});
const isi = async (t: string) => (await pool.query(`SELECT f.sales_code s, n.faktur_id::int id, n.dibuang_pada IS NOT NULL buang FROM form_tagihan f JOIN form_tagihan_nota n ON n.form_id = f.id
    WHERE f.tanggal = $1 ORDER BY 1, 2`, [t])).rows.map((r) => `${r.s}:${r.id}${r.buang ? ":buang" : ""}`);
const idForm = async (t: string) => Number((await pool.query(`SELECT id FROM form_tagihan WHERE tanggal = $1`, [t])).rows[0].id);

test("PG H-1: pagi tidak menggandakan atau mengembalikan yang dibuang, nota baru lewat lengkapi, pemegang dihormati", { skip: pgSkip }, async () => {
    // Disiapkan Selasa sore, dua klik serentak. Form Selasa ikut dipastikan ada, jadi nota 1 terbaca dipegang S-A dan tidak masuk form S-B.
    await Promise.all([nota.siapkanFormTagihan(RABU, SELASA, "INCASO"), nota.siapkanFormTagihan(RABU, SELASA, "INCASO")]);
    assert.deepEqual([await isi(SELASA), await isi(RABU)], [["S-A:1"], ["S-B:2", "S-B:3"]]);
    const fSelasa = await idForm(SELASA), fRabu = await idForm(RABU);
    assert.equal(await nota.ubahNotaForm("buang", fRabu, 3, "INCASO"), 1);
    // Malamnya terbit nota 4. Pagi: salesman membuka rute, layar Incaso dibuka.
    await faktur(4, "C-2-CA", 102);
    assert.equal(await nota.pastikanFormTagihan(RABU, { perlu: "S-B" }), 0);
    assert.equal(await nota.pastikanFormTagihan(RABU), 0);
    assert.deepEqual(await isi(RABU), ["S-B:2", "S-B:3:buang"]);
    assert.deepEqual(await nota.lengkapiNota([fRabu], RABU, () => false), [], "akun Incaso tidak menarik nota Incaso lain");
    assert.deepEqual((await nota.lengkapiNota([fRabu], RABU))?.map((x) => x.nomor), ["INV/2701/UJ4"]);
    assert.deepEqual(await isi(RABU), ["S-B:2", "S-B:3:buang", "S-B:4"]);
    // Nota 1 ditandai kembali -> ikut lewat lengkapi; tanda kembali dibatalkan -> terbaca dipegang salesman lain.
    await nota.ubahNotaForm("kembali", fSelasa, 1, "INCASO");
    assert.deepEqual((await nota.lengkapiNota([fRabu], RABU))?.map((x) => x.nomor), ["INV/2701/UJ1"]);
    assert.deepEqual(await nota.notaDipegangLain(RABU, await nota.muatFormTagihan(RABU)), []);
    await nota.ubahNotaForm("batal_kembali", fSelasa, 1, "INCASO");
    assert.deepEqual((await nota.notaDipegangLain(RABU, await nota.muatFormTagihan(RABU))).map((x) => [x.nomor, x.salesCode, x.pemegang, x.sejak]), [["INV/2701/UJ1", "S-B", "S-A", SELASA]]);
    assert.equal(await nota.lengkapiNota([fRabu], SELASA), null, "form tanggal lain tidak tersentuh");
});

test("PG H-1: batas dua hari kerja, melewati Minggu dan libur kalender", { skip: pgSkip }, async () => {
    assert.equal(await batas.batasFormTagihan("2026-12-31"), "2027-01-02", "1 Januari belum tercatat: 2 Januari tetap bisa disiapkan");
    assert.equal(await batas.batasFormTagihan("2027-01-08"), "2027-01-11");
    await pool.query(`INSERT INTO kalender_kerja (tanggal, principle, kerja, keterangan, dibuat_oleh) VALUES ('2027-01-11', '', false, 'Libur uji', 'uji')`);
    assert.equal(await batas.batasFormTagihan("2027-01-08"), "2027-01-12");
});
