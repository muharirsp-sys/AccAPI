/* P0.3 butir 2 (owner 21 Des 2026, aturan (a) ketat) di Postgres EVALUASI (AM040_DATABASE_URL, bukan produksi): SKEMA SEKALI-PAKAI (tabel
 * disalin `LIKE public.*` + 0051; search_path hanya skema itu; DROP di akhir). Lewat titik masuk ASLI (pastikanFormTagihan, tambahNotaForm,
 * ubahNotaForm, notaBelumKembali, kembaliSemua): nota tetap dipegang salesman sampai ditandai kembali, salesman lain tidak menerimanya,
 * pemegang mengalahkan aturan rebutan, form sebelum PEMEGANG_LINTAS_HARI_MULAI tidak dihitung. Satu toko, satu nota (pemilik faktur S-A);
 * rute berganti tiap Selasa. Data contoh generik. Tanpa env dilewati. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";
import { PEMEGANG_LINTAS_HARI_MULAI } from "./constants.ts";

const PG_URL = process.env.AM040_DATABASE_URL ?? "";
const pgSkip = PG_URL ? false : "AM040_DATABASE_URL tidak di-set (Postgres evaluasi lokal AM-040)";
const TABEL = ["sales_profile", "jks_master", "ao_control_daily", "kunjungan_luar_rute", "noo_toko", "toko_koordinat", "customer", "branch",
    "accurate_employee", "sales_invoice", "form_tagihan", "form_tagihan_nota"];
const skema = `uji_pgg_${randomUUID().slice(0, 8)}`;
// Selasa berturut-turut: H0 sebelum tanggal mulai aturan, H1..H4 sesudahnya.
const [H0, H1, H2, H3, H4] = ["2026-12-22", "2026-12-29", "2027-01-05", "2027-01-12", "2027-01-19"];
let admin: Pool;
let pool: Pool;
let nota: typeof import("./nota-db.ts");

before(async () => {
    if (!PG_URL) return;
    admin = new Pool({ connectionString: PG_URL, max: 1 });
    await admin.query(`CREATE SCHEMA ${skema}`);
    for (const t of TABEL) await admin.query(`CREATE TABLE ${skema}."${t}" (LIKE public."${t}" INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING INDEXES)`);
    const u = new URL(PG_URL);
    u.searchParams.set("options", `-c search_path=${skema}`);
    pool = new Pool({ connectionString: u.toString(), max: 2 });
    await pool.query(await readFile(new URL("../../db/migrations/0051_cabang_faktur.sql", import.meta.url), "utf8"));
    await pool.query(`INSERT INTO branch (id, name, default_branch, suspended, raw_data, last_update) VALUES (1, 'CUSSONS', false, false, '{}', '')`);
    await pool.query(`INSERT INTO customer (id, "customerNo", name, raw_data, last_update, branch_id, branch_name, suspended)
        VALUES (11, 'C-A1-CS', 'TOKO A', '{}', '', 1, 'CUSSONS', false)`);
    await pool.query(`INSERT INTO accurate_employee (id, number, name, branch_id, salesman, suspended, raw_data) VALUES
        (101, 'S-A', 'SALES A', 1, true, false, '{}'), (102, 'S-B', 'SALES B', 1, true, false, '{}')`);
    await pool.query(`INSERT INTO sales_profile (id, user_id, sales_code, sales_name, principle, branch, accurate_linked, created_at, updated_at) VALUES
        ('p1', 'u1', 'S-A', 'SALES A', 'CUSSONS', 'CUSSONS', true, now(), now()), ('p2', 'u2', 'S-B', 'SALES B', 'CUSSONS', 'CUSSONS', true, now(), now())`);
    await pool.query(`INSERT INTO jks_master (id, sales_code, sales_name, cust_code, cust_name, hari_kunjungan, minggu_pattern, principle,
        visit_frequency, is_active, created_at, updated_at) VALUES
        ('ja', 'S-A', 'SALES A', 'C-A1', 'TOKO A', 'Selasa', 'all', 'CUSSONS', 4, false, now(), now()),
        ('jb', 'S-B', 'SALES B', 'C-A1', 'TOKO A', 'Selasa', 'all', 'CUSSONS', 4, true, now(), now())`);
    await pool.query(`INSERT INTO sales_invoice (id, number, trans_date, customer_no, customer_name, total_amount, outstanding, status, due_date, raw_data,
        last_update, salesman_id) VALUES (9101, 'INV/2612/UJ9101', '01/12/2026', 'C-A1-CS', 'TOKO A', 1000000, 400000, 'Belum Lunas', '31/12/2026', '"{}"', '', 101)`);
    process.env.DATABASE_URL = u.toString();
    nota = await import("./nota-db.ts");
});

after(async () => {
    if (!PG_URL) return;
    await (await import("../db.ts")).pool.end().catch(() => undefined);
    await pool?.end();
    await admin.query(`DROP SCHEMA IF EXISTS ${skema} CASCADE`);
    await admin.end();
});

const rute = (a: boolean, b: boolean) => pool.query(`UPDATE jks_master SET is_active = (id = 'ja' AND $1) OR (id = 'jb' AND $2)`, [a, b]);
const baris = async (tanggal: string) => (await pool.query(`SELECT f.sales_code s, n.dibuang_pada IS NOT NULL dibuang, n.kembali_pada IS NOT NULL kembali
    FROM form_tagihan f JOIN form_tagihan_nota n ON n.form_id = f.id WHERE f.tanggal = $1 AND n.faktur_id = 9101 ORDER BY 1`, [tanggal])).rows;
const formId = async (tanggal: string, s: string) => Number((await pool.query(`SELECT id FROM form_tagihan WHERE tanggal = $1 AND sales_code = $2`, [tanggal, s])).rows[0].id);

test("PG aturan (a): dipegang sampai kembali, pemegang mengalahkan rebutan, form sebelum tanggal mulai tidak dihitung", { skip: pgSkip }, async () => {
    assert.ok(H0 < PEMEGANG_LINTAS_HARI_MULAI && PEMEGANG_LINTAS_HARI_MULAI <= H1, "tanggal uji mengapit tanggal mulai");
    // H0 (sebelum mulai): S-B membawa, tidak ditandai kembali — tidak mengunci H1.
    await rute(false, true);
    await nota.pastikanFormTagihan(H0);
    assert.deepEqual(await baris(H0), [{ s: "S-B", dibuang: false, kembali: false }]);
    await rute(true, false);
    await nota.pastikanFormTagihan(H1);
    assert.deepEqual(await baris(H1), [{ s: "S-A", dibuang: false, kembali: false }]);

    // H2: hanya rute S-B; S-A belum mengembalikan nota H1 -> S-B tidak menerimanya (penyusunan, tambah, Pulihkan).
    await rute(false, true);
    await nota.pastikanFormTagihan(H2);
    assert.deepEqual(await baris(H2), []);
    const formB2 = await formId(H2, "S-B");
    assert.match(await nota.tambahNotaForm(formB2, "INV/2612/UJ9101", H2, "INCASO") ?? "", /masih dipegang S-A sejak form 2026-12-29/);
    await pool.query(`INSERT INTO form_tagihan_nota (form_id, faktur_id, nomor, cust_code, principle, customer_no, nilai, sisa, sumber, dibuang_pada, dibuang_oleh)
        VALUES ($1, 9101, 'INV/2612/UJ9101', 'C-A1', 'CUSSONS', 'C-A1-CS', 1000000, 400000, 'otomatis', now(), 'INCASO')`, [formB2]);
    assert.equal(await nota.ubahNotaForm("pulihkan", formB2, 9101, "INCASO"), 0);
    const belum = await nota.notaBelumKembali(H2);
    assert.deepEqual(belum.map((b) => [b.fakturId, b.salesCode, b.tanggal, b.sisaSekarang]), [[9101, "S-A", H1, 400000]]);
    // Incaso menandai kembali di form H1 -> bebas; Pulihkan di form S-B berhasil.
    assert.equal(await nota.ubahNotaForm("kembali", belum[0].formId, 9101, "INCASO"), 1);
    assert.deepEqual(await nota.notaBelumKembali(H2), []);
    assert.equal(await nota.ubahNotaForm("pulihkan", formB2, 9101, "INCASO"), 1);

    // H3: dua rute; S-B memegang (H2 belum kembali) -> hanya form S-B, walau pemilik faktur S-A ikut mengklaim; form S-A tanpa baris rebutan.
    await rute(true, true);
    await nota.pastikanFormTagihan(H3);
    assert.deepEqual(await baris(H3), [{ s: "S-B", dibuang: false, kembali: false }]);
    assert.equal(await nota.lengkapiFormTagihan(await formId(H3, "S-A"), H3), 0);
    assert.deepEqual(await baris(H3), [{ s: "S-B", dibuang: false, kembali: false }]);
    // Tandai semua kembali: hanya nota yang disebut layar (form bisa berisi nota milik Incaso lain); ulang = 0.
    assert.equal(await nota.kembaliSemua(await formId(H3, "S-B"), "INCASO", []), 0);
    assert.equal(await nota.kembaliSemua(await formId(H3, "S-B"), "INCASO", [9999]), 0);
    assert.equal(await nota.kembaliSemua(await formId(H3, "S-B"), "INCASO", [9101]), 1);
    assert.equal(await nota.kembaliSemua(await formId(H3, "S-B"), "INCASO", [9101]), 0);

    // H4: tanpa pemegang -> aturan biasa: pemilik faktur S-A ikut mengklaim, hanya form S-A.
    await nota.pastikanFormTagihan(H4);
    assert.deepEqual(await baris(H4), [{ s: "S-A", dibuang: false, kembali: false }]);
});
