/* P0.2 + P0.3 (owner 21 Des 2026) di Postgres EVALUASI (AM040_DATABASE_URL, bukan produksi): SKEMA SEKALI-PAKAI (tabel disalin `LIKE public.*`
 * + 0051; search_path hanya skema itu; DROP di akhir). Dibuktikan lewat titik masuk ASLI:
 * - getTodayRoute: status pelanggan per toko (cocok, belum di divisi ini, nonaktif, tidak ada, ganda; NOO tidak dinilai);
 * - kesiapanIdentitas: ringkasan + karyawan Accurate nonaktif, cakupan SPV;
 * - Form Tagihan: nota rebutan tanpa salesman faktur di antara pengklaim tidak dibawa siapa pun (dibuang berpenanda di setiap form pengklaim),
 *   salesman faktur yang ikut mengklaim membawanya sendiri, Pulihkan Incaso hanya berhasil di satu form, Lengkapi tidak mengaktifkannya.
 * Data contoh generik. Tanpa env dilewati. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";
import { DIBUANG_REBUTAN, notaRebutanMenunggu } from "./constants.ts";

const PG_URL = process.env.AM040_DATABASE_URL ?? "";
const pgSkip = PG_URL ? false : "AM040_DATABASE_URL tidak di-set (Postgres evaluasi lokal AM-040)";
const TABEL = ["sales_profile", "jks_master", "ao_control_daily", "kunjungan_luar_rute", "noo_toko", "toko_koordinat", "customer", "branch",
    "accurate_employee", "sales_invoice", "form_tagihan", "form_tagihan_nota"];
const skema = `uji_idn_${randomUUID().slice(0, 8)}`;
const SELASA = "2026-12-22";
let admin: Pool;
let pool: Pool;
let fk: typeof import("./db.ts");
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
    await pool.query(`INSERT INTO branch (id, name, default_branch, suspended, raw_data, last_update) VALUES
        (1, 'CUSSONS', false, false, '{}', ''), (2, 'GODREJ', false, false, '{}', '')`);
    await pool.query(`INSERT INTO customer (id, "customerNo", name, raw_data, last_update, branch_id, suspended) VALUES
        (11, 'C-A1-CS', 'TOKO A', '{}', '', 1, false),
        (12, 'C-B1-GD', 'TOKO B', '{}', '', 2, false),
        (13, 'C-C1-CS', 'TOKO C', '{}', '', 1, true),
        (14, 'C-E1-CS', 'TOKO E', '{}', '', 1, false), (15, 'C-E1', 'TOKO E LAMA', '{}', '', 1, false)`);
    await pool.query(`INSERT INTO accurate_employee (id, number, name, branch_id, salesman, suspended, raw_data) VALUES
        (101, 'S-A', 'SALES A', 1, true, false, '{}'), (102, 'S-B', 'SALES B', 1, true, true, '{}'), (103, 'S-C', 'SALES C', 1, true, false, '{}')`);
    await pool.query(`INSERT INTO sales_profile (id, user_id, sales_code, sales_name, principle, branch, spv_name, accurate_linked, created_at, updated_at) VALUES
        ('p1', 'u1', 'S-A', 'SALES A', 'CUSSONS', 'CUSSONS', 'SPV A', true, now(), now()),
        ('p2', 'u2', 'S-B', 'SALES B', 'CUSSONS', 'CUSSONS', 'SPV B', true, now(), now())`);
    const jks = (id: string, sales: string, kode: string) =>
        `('${id}', '${sales}', 'SALES', '${kode}', 'TOKO ${kode}', 'Selasa', 'all', 'CUSSONS', 4, true, now(), now())`;
    await pool.query(`INSERT INTO jks_master (id, sales_code, sales_name, cust_code, cust_name, hari_kunjungan, minggu_pattern, principle,
        visit_frequency, is_active, created_at, updated_at) VALUES
        ${["C-A1", "C-B1", "C-C1", "C-D1", "C-E1", "NOO-ABCD1234"].map((k, i) => jks(`ja${i}`, "S-A", k)).join(", ")}, ${jks("jb0", "S-B", "C-A1")}`);
    // Nota toko C-A1-CS (dua salesman merutekan toko itu): 9001 salesman faktur S-C (bukan pengklaim), 9002 salesman S-A, 9003 tanpa salesman.
    const faktur = (id: number, sales: number | null) => `(${id}, 'INV/2612/UJ${id}', '01/12/2026', 'C-A1-CS', 'TOKO A', 1000000, 400000, 'Belum Lunas',
        '31/12/2026', '"{}"', '', ${sales ?? "NULL"})`;
    await pool.query(`INSERT INTO sales_invoice (id, number, trans_date, customer_no, customer_name, total_amount, outstanding, status, due_date, raw_data,
        last_update, salesman_id) VALUES ${faktur(9001, 103)}, ${faktur(9002, 101)}, ${faktur(9003, null)}`);
    process.env.DATABASE_URL = u.toString();
    fk = await import("./db.ts");
    nota = await import("./nota-db.ts");
});

after(async () => {
    if (!PG_URL) return;
    await (await import("../db.ts")).pool.end().catch(() => undefined);
    await pool?.end();
    await admin.query(`DROP SCHEMA IF EXISTS ${skema} CASCADE`);
    await admin.end();
});

test("PG rute: status pelanggan per toko; NOO tidak dinilai", { skip: pgSkip }, async () => {
    const rute = await fk.getTodayRoute("S-A", "CUSSONS", SELASA);
    const status = Object.fromEntries(rute.map((r) => [r.custCode, r.statusPelanggan]));
    assert.deepEqual(status, {
        "C-A1": { status: "cocok" },
        "C-B1": { status: "divisi_lain", divisi: ["GODREJ"] },
        "C-C1": { status: "nonaktif" },
        "C-D1": { status: "tidak_ada" },
        "C-E1": { status: "ganda" },
        "NOO-ABCD1234": null,
    });
    // Aturan lama tetap: limit hanya untuk satu pelanggan aktif di divisi itu.
    assert.equal(rute.find((r) => r.custCode === "C-A1")?.adaLimit, true);
    assert.equal(rute.find((r) => r.custCode === "C-E1")?.adaLimit, false);
});

test("PG kesiapan: ringkasan, karyawan nonaktif, cakupan SPV", { skip: pgSkip }, async () => {
    const semua = await fk.kesiapanIdentitas(SELASA, null);
    assert.deepEqual(semua.ringkas, { penugasan: 7, sales: 2, cocok: 2, ganda: 1, nonaktif: 1, divisiLain: 1, tidakAda: 1,
        karyawanBermasalah: 1, terdampak: 5, salesTerdampak: 2 });
    assert.deepEqual(semua.masalah.find((m) => m.salesCode === "S-B"), { salesCode: "S-B", principle: "CUSSONS", custCode: "C-A1",
        custName: "TOKO C-A1", pelanggan: { status: "cocok" }, karyawan: "nonaktif" });
    const spv = await fk.kesiapanIdentitas(SELASA, ["S-B"]);
    assert.equal(spv.ringkas.penugasan, 1);
    assert.deepEqual(spv.masalah.map((m) => m.salesCode), ["S-B"]);
    assert.equal((await fk.statusKaryawanSales(["S-A", "S-B", "S-X"])).get("S-X"), undefined, "tanpa profil = tidak dinilai");
});

test("PG Form Tagihan: nota rebutan ditahan untuk Incaso, pemilik membawa sendiri, satu Pulihkan", { skip: pgSkip }, async () => {
    assert.equal(await nota.pastikanFormTagihan(SELASA), 2);
    const baris = async () => (await pool.query(`SELECT f.sales_code s, n.faktur_id::int id, n.dibuang_oleh oleh, n.dibuang_pada IS NOT NULL dibuang
        FROM form_tagihan f JOIN form_tagihan_nota n ON n.form_id = f.id ORDER BY 2, 1`)).rows;
    assert.deepEqual(await baris(), [
        { s: "S-A", id: 9001, oleh: DIBUANG_REBUTAN, dibuang: true }, { s: "S-B", id: 9001, oleh: DIBUANG_REBUTAN, dibuang: true },
        { s: "S-A", id: 9002, oleh: null, dibuang: false },
        { s: "S-A", id: 9003, oleh: DIBUANG_REBUTAN, dibuang: true }, { s: "S-B", id: 9003, oleh: DIBUANG_REBUTAN, dibuang: true },
    ]);
    const form = async () => await nota.muatFormTagihan(SELASA);
    assert.deepEqual(notaRebutanMenunggu(await form()).map((r) => [r.fakturId, r.pengklaim.map((p) => p.salesCode)]),
        [[9001, ["S-A", "S-B"]], [9003, ["S-A", "S-B"]]]);
    // Incaso memilih S-B untuk 9001; Pulihkan di form S-A sesudahnya ditolak (satu pemegang aktif per tanggal).
    const formId = async (s: string) => Number((await pool.query(`SELECT id FROM form_tagihan WHERE sales_code = $1`, [s])).rows[0].id);
    assert.equal(await nota.ubahNotaForm("pulihkan", await formId("S-B"), 9001, "INCASO"), 1);
    assert.equal(await nota.ubahNotaForm("pulihkan", await formId("S-A"), 9001, "INCASO"), 0);
    assert.deepEqual(notaRebutanMenunggu(await form()).map((r) => r.fakturId), [9003]);
    // Lengkapi form S-A tidak mengaktifkan nota rebutan yang tersisa.
    assert.equal(await nota.lengkapiFormTagihan(await formId("S-A"), SELASA), 0);
    assert.equal((await pool.query(`SELECT count(*)::int n FROM form_tagihan_nota WHERE faktur_id = 9003 AND dibuang_pada IS NULL`)).rows[0].n, 0);
});

test("PG Form Tagihan: form pengklaim yang sudah ada ikut mencatat nota rebutan; susun ulang & Lengkapi tidak mengubah", { skip: pgSkip }, async () => {
    const SELASA2 = "2026-12-29";
    // Form S-B sudah ada lebih dulu (mis. dibuka layar Incaso sebelum rute S-A dimuat): penyusunan berikutnya hanya membuat form S-A.
    await pool.query(`INSERT INTO form_tagihan (tanggal, sales_code, dibuat_oleh) VALUES ($1, 'S-B', 'uji')`, [SELASA2]);
    assert.equal(await nota.pastikanFormTagihan(SELASA2), 1);
    const baris = async () => (await pool.query(`SELECT f.sales_code s, n.faktur_id::int id, n.dibuang_pada IS NOT NULL dibuang
        FROM form_tagihan f JOIN form_tagihan_nota n ON n.form_id = f.id WHERE f.tanggal = $1 ORDER BY 2, 1`, [SELASA2])).rows;
    const awal = await baris();
    assert.deepEqual(awal, [
        { s: "S-A", id: 9001, dibuang: true }, { s: "S-B", id: 9001, dibuang: true },
        { s: "S-A", id: 9002, dibuang: false },
        { s: "S-A", id: 9003, dibuang: true }, { s: "S-B", id: 9003, dibuang: true },
    ]);
    assert.deepEqual(notaRebutanMenunggu(await nota.muatFormTagihan(SELASA2)).map((r) => [r.fakturId, r.pengklaim.map((p) => p.salesCode)]),
        [[9001, ["S-A", "S-B"]], [9003, ["S-A", "S-B"]]]);
    assert.equal(await nota.pastikanFormTagihan(SELASA2), 0);
    const formB = Number((await pool.query(`SELECT id FROM form_tagihan WHERE tanggal = $1 AND sales_code = 'S-B'`, [SELASA2])).rows[0].id);
    assert.equal(await nota.lengkapiFormTagihan(formB, SELASA2), 0);
    assert.deepEqual(await baris(), awal);
});
