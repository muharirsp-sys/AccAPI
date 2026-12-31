/* Akun Incaso (owner 30 Des 2026: akun Incaso hanya melihat tagihan sales yang dipegangnya) di Postgres EVALUASI (AM040_DATABASE_URL, bukan produksi):
 * route ASLI, sesi dipalsukan, izin dari tabel grup nyata, skema sekali-pakai. Yang dibuktikan: baca dan tulis disaring di server, termasuk PDF (datanya dari
 * GET form), Cocok Kasir, dan nota yang disebut lewat id; akun tanpa kaitan dan pengelola user tidak berubah. Data contoh generik. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";

const PG_URL = process.env.AM040_DATABASE_URL ?? "";
const pgSkip = PG_URL ? false : "AM040_DATABASE_URL tidak di-set (Postgres evaluasi lokal AM-040)";
const skema = `uji_akun_${randomUUID().slice(0, 8)}`;
const HARI_INI = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(new Date());
let admin: Pool, pool: Pool, sesi = "";
type Route = (req: Request) => Promise<Response>;
let r: { hasil: Route; form: Route; formTulis: Route; bagi: Route; bagiTulis: Route; kasir: Route };

before(async () => {
    if (!PG_URL) return;
    admin = new Pool({ connectionString: PG_URL, max: 1 });
    await admin.query(`CREATE SCHEMA ${skema}`);
    // Semua tabel disalin: route Form Tagihan juga membaca rute, cache faktur, setoran Kasir, dan jam sinkron.
    const { rows } = await admin.query(`SELECT tablename t FROM pg_tables WHERE schemaname = 'public'`);
    for (const { t } of rows) await admin.query(`CREATE TABLE ${skema}."${t}" (LIKE public."${t}" INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING INDEXES)`);
    const u = new URL(PG_URL);
    u.searchParams.set("options", `-c search_path=${skema}`);
    pool = new Pool({ connectionString: u.toString(), max: 2 });
    // 0099 dari CHECK lama, dua kali (idempoten).
    await pool.query(`ALTER TABLE incaso_bagian DROP CONSTRAINT incaso_bagian_jenis, ADD CONSTRAINT incaso_bagian_jenis CHECK (jenis IN ('sales', 'toko'))`);
    const ddl = await readFile(new URL("../../db/migrations/0099_incaso_akun.sql", import.meta.url), "utf8");
    await pool.query(ddl);
    await pool.query(ddl);
    await pool.query(`INSERT INTO "user" (id, name, email, "emailVerified", role, banned, "createdAt", "updatedAt") VALUES ('u-inc', 'INCASO A', 'a@uji.test', true, 'viewer', false, now(), now()),
        ('u-bebas', 'INCASO B', 'b@uji.test', true, 'viewer', false, now(), now()), ('u-admin', 'ADMIN', 'c@uji.test', true, 'viewer', false, now(), now()), ('u-lain', 'GUDANG', 'd@uji.test', true, 'viewer', false, now(), now())`);
    await pool.query(`INSERT INTO access_group (id, name, created_at, updated_at) VALUES ('g-inc', 'Admin Incaso', now(), now()), ('g-adm', 'Admin', now(), now()), ('g-lain', 'Gudang', now(), now())`);
    await pool.query(`INSERT INTO group_permission (group_id, permission_key) VALUES ('g-inc', 'pelunasan.kirim'), ('g-adm', 'pelunasan.kirim'), ('g-adm', 'users.manage'), ('g-lain', 'stock.view')`);
    await pool.query(`INSERT INTO user_group (user_id, group_id, assigned_at) VALUES ('u-inc', 'g-inc', now()), ('u-bebas', 'g-inc', now()), ('u-admin', 'g-adm', now()), ('u-lain', 'g-lain', now())`);
    await pool.query(`INSERT INTO accurate_employee (id, number, name, salesman, suspended, raw_data) VALUES (1, 'S-A', 'SALES A', true, false, '{}'), (2, 'S-B', 'SALES B', true, false, '{}')`);
    // S-A dipegang Incaso 1, S-B dan toko khusus C-9 dipegang Incaso 2.
    await pool.query(`INSERT INTO incaso_bagian (jenis, kode, incaso, oleh_nama, pada) VALUES ('sales', 'S-A', 'Incaso 1', 'UJI', now()), ('sales', 'S-B', 'Incaso 2', 'UJI', now()), ('toko', 'C-9', 'Incaso 2', 'UJI', now())`);
    await pool.query(`INSERT INTO form_tagihan (id, tanggal, sales_code, dibuat_oleh) OVERRIDING SYSTEM VALUE VALUES (1, $1, 'S-A', 'UJI'), (2, $1, 'S-B', 'UJI')`, [HARI_INI]);
    // Nota 31: rebutan yang belum dipilih. Nota 32: rebutan yang sudah dibawa S-B, jadi bukan rebutan lagi walau S-B tidak terlihat akun ini.
    await pool.query(`INSERT INTO form_tagihan_nota (form_id, faktur_id, nomor, cust_code, principle, customer_no, nilai, sisa, sumber, dibuang_pada, dibuang_oleh) VALUES
        (1, 11, 'INV/11', 'C-1', 'CABANG A', 'C-1-CA', 100, 100, 'otomatis', NULL, NULL), (1, 12, 'INV/12', 'C-9-CA', 'CABANG A', 'C-9-CA', 100, 100, 'otomatis', NULL, NULL),
        (2, 21, 'INV/21', 'C-2', 'CABANG A', 'C-2-CA', 100, 100, 'otomatis', NULL, NULL), (1, 31, 'INV/31', 'C-3', 'CABANG A', 'C-3-CA', 100, 100, 'otomatis', now(), 'Sistem: nota rebutan'),
        (2, 31, 'INV/31', 'C-3', 'CABANG A', 'C-3-CA', 100, 100, 'otomatis', now(), 'Sistem: nota rebutan'), (1, 32, 'INV/32', 'C-4', 'CABANG A', 'C-4-CA', 100, 100, 'otomatis', now(), 'Sistem: nota rebutan'),
        (2, 32, 'INV/32', 'C-4', 'CABANG A', 'C-4-CA', 100, 100, 'otomatis', NULL, NULL)`);
    for (const [s, c] of [["S-A", "C-1"], ["S-A", "C-9"], ["S-B", "C-2"]])
        await pool.query(`INSERT INTO ao_control_daily (id, sales_code, cust_code, principle, date, period_month, period_year, status, tagih_status, tagih_nominal, created_at, updated_at) VALUES ($1, $2, $3, 'CABANG A', $4, 1, 2027, 'not_order', 'tertagih', 50, now(), now())`, [randomUUID(), s, c, HARI_INI]);
    process.env.DATABASE_URL = u.toString();
    const { auth } = await import("../auth.ts");
    Object.defineProperty(auth.api, "getSession", { configurable: true, value: async () => ({ user: { id: sesi, name: sesi } }) });
    const m = (p: string) => import(p) as Promise<Record<"GET" | "POST", Route>>, dasar = "../../app/api/form-kontrol/tagihan/";
    const [a, b, c, d] = [await m(`${dasar}route.ts`), await m(`${dasar}form/route.ts`), await m(`${dasar}incaso/route.ts`), await m(`${dasar}kasir/route.ts`)];
    r = { hasil: a.GET, form: b.GET, formTulis: b.POST, bagi: c.GET, bagiTulis: c.POST, kasir: d.GET };
});
after(async () => {
    if (!PG_URL) return;
    await (await import("../db.ts")).pool.end().catch(() => undefined);
    await pool?.end();
    await admin.query(`DROP SCHEMA IF EXISTS ${skema} CASCADE`);
    await admin.end();
});
/* eslint-disable @typescript-eslint/no-explicit-any -- jawaban JSON route */
const panggil = async (siapa: string, rute: Route, isi?: unknown): Promise<any> => {
    sesi = siapa;
    const j = await rute(new Request("http://app.test/uji", isi === undefined ? {} : { method: "POST", body: JSON.stringify(isi) }));
    return { status: j.status, ...await j.json() };
};
const nota = (d: any) => d.form.map((f: any) => `${f.salesCode}:${f.nota.map((n: any) => n.fakturId).sort().join(",")}`);
const toko = (d: any) => d.rows.map((x: any) => x.custCode).sort();
const tulis = (siapa: string, isi: object) => panggil(siapa, r.formTulis, { tanggal: HARI_INI, ...isi });

test("belum dikaitkan = semua; hanya pengelola user yang mengaitkan", { skip: pgSkip }, async () => {
    const d = await panggil("u-inc", r.form);
    assert.equal(d.status, 200, JSON.stringify(d));
    assert.deepEqual([nota(d), toko(await panggil("u-inc", r.hasil))], [["S-A:11,12,31,32", "S-B:21,31,32"], ["C-1", "C-2", "C-9"]]);
    assert.equal((await panggil("u-inc", r.bagi)).akun, undefined);
    assert.equal((await panggil("u-bebas", r.bagiTulis, { aksi: "akun", userId: "u-inc", incaso: "Incaso 1" })).status, 403);
    assert.deepEqual((await panggil("u-admin", r.bagi)).akun.map((a: any) => [a.id, a.incaso]), [["u-inc", null], ["u-bebas", null]], "tanpa pengelola user dan akun tanpa izin");
    assert.match((await panggil("u-admin", r.bagiTulis, { aksi: "akun", userId: "u-inc", incaso: "Tidak Ada" })).error, /belum memegang/);
    assert.equal((await panggil("u-admin", r.bagiTulis, { aksi: "akun", userId: "u-lain", incaso: "Incaso 1" })).status, 409);
    assert.equal((await panggil("u-admin", r.bagiTulis, { aksi: "akun", userId: "u-inc", incaso: "Incaso 1" })).berubah, 1);
});

test("dikaitkan: baca hanya bagiannya, toko khusus Incaso lain tidak ikut", { skip: pgSkip }, async () => {
    const d = await panggil("u-inc", r.form);
    assert.deepEqual([nota(d), d.tersusun, d.tujuanLain], [["S-A:11,31,32"], true, []]);
    assert.deepEqual(d.rebutan.map((x: any) => [x.fakturId, x.pengklaim.map((p: any) => p.salesCode)]), [[31, ["S-A"]]]);
    assert.deepEqual(toko(await panggil("u-inc", r.hasil)), ["C-1"]);
    assert.deepEqual((await panggil("u-inc", r.kasir)).rows.map((x: any) => x.kode), [["S-A"]]);
    // S-A dilipat ke kode baru S-A2 bulan itu; setorannya tercatat di sana dan tetap terlihat walau tidak ada kunjungan S-A pada tanggal itu.
    await pool.query(`INSERT INTO sales_code_merge (id, period_month, period_year, prefix, from_sales_code, to_sales_code, decision, created_at, updated_at) VALUES ('m1', 1, 2027, 'S', 'S-A', 'S-A2', 'merge', now(), now())`);
    await pool.query(`INSERT INTO kasir_setoran (tanggal, salesman_kode, revisi, tunai, transfer, giro, no_form_kasir, dicatat_oleh) VALUES ('2027-01-05', 'S-A2', 1, 50, 0, 0, 'F1', 'UJI'), ('2027-01-05', 'S-B', 1, 50, 0, 0, 'F1', 'UJI')`);
    sesi = "u-inc";
    const k = await (await r.kasir(new Request("http://app.test/uji?tanggal=2027-01-05"))).json();
    assert.deepEqual(k.rows.map((x: any) => x.kode), [["S-A2"]]);
    const b = await panggil("u-inc", r.bagi);
    assert.deepEqual([b.batas, b.bolehUbah, b.bagian.map((x: any) => x.kode)], ["Incaso 1", false, ["S-A"]]);
    // Akun lain dan pengelola user tidak berubah.
    for (const u of ["u-bebas", "u-admin"]) assert.deepEqual(toko(await panggil(u, r.hasil)), ["C-1", "C-2", "C-9"]);
});

test("dikaitkan: tulis ke nota Incaso lain ditolak dan tidak mengubah apa pun", { skip: pgSkip }, async () => {
    const isi = async () => (await pool.query("SELECT form_id, faktur_id, dibuang_pada, kembali_pada FROM form_tagihan_nota ORDER BY 1, 2")).rows, awal = await isi();
    for (const x of [{ formId: 2, fakturId: 21, aksi: "kembali" }, { formId: 1, fakturId: 12, aksi: "buang" }, { formId: 2, fakturId: 31, aksi: "pulihkan" }, { formId: 1, aksi: "kembali_semua", fakturIds: [11, 12] },
        { formId: 2, aksi: "lengkapi" }, { aksi: "lengkapi_semua", formIds: [1, 2] }]) assert.equal((await tulis("u-inc", x)).kode, "BUKAN_BAGIAN_ANDA", JSON.stringify(x));
    assert.match((await tulis("u-inc", { formId: 2, aksi: "tambah", nomor: "INV/99" })).error, /bagian Incaso Anda/);
    assert.equal((await panggil("u-inc", r.bagiTulis, { aksi: "simpan", rows: [{ kode: "S-B", incaso: "Incaso 1" }] })).status, 403);
    assert.deepEqual(await isi(), awal);
    assert.equal((await tulis("u-inc", { formId: 1, fakturId: 11, aksi: "kembali" })).status, 200);
    assert.equal((await tulis("u-inc", { aksi: "lengkapi_semua", formIds: [1] })).status, 200);
});

test("ganti nama ikut ke akunnya; dilepas = semua lagi", { skip: pgSkip }, async () => {
    assert.equal((await panggil("u-admin", r.bagiTulis, { aksi: "ganti_nama", dari: "Incaso 1", ke: "Sari" })).status, 200);
    assert.deepEqual([(await panggil("u-inc", r.bagi)).batas, toko(await panggil("u-inc", r.hasil))], ["Sari", ["C-1"]]);
    // Salesnya dipindah semua: akun melihat daftar kosong, bukan semuanya.
    assert.equal((await panggil("u-admin", r.bagiTulis, { aksi: "simpan", rows: [{ kode: "S-A", incaso: "Incaso 2" }] })).status, 200);
    const d = await panggil("u-inc", r.form);
    assert.deepEqual([d.form, d.tersusun, toko(await panggil("u-inc", r.hasil))], [[], true, []]);
    // Nama yang hanya tersisa di akun tidak boleh diam-diam mendapat bagian Incaso lain.
    assert.match((await panggil("u-admin", r.bagiTulis, { aksi: "ganti_nama", dari: "Incaso 2", ke: "Sari" })).error, /masih dikaitkan ke sebuah akun/);
    // Memegang toko khusus C-9 = bisa menambah notanya ke form sales mana pun, dan akun nonaktif tetap bisa dilepas.
    await pool.query(`UPDATE incaso_bagian SET incaso = 'Sari' WHERE kode = 'C-9'`);
    const t = await panggil("u-inc", r.form);
    assert.deepEqual([nota(t), t.tujuanLain.map((x: any) => x.formId)], [["S-A:12"], [1, 2]]);
    await pool.query(`UPDATE "user" SET banned = true WHERE id = 'u-inc'`);
    assert.equal((await panggil("u-admin", r.bagiTulis, { aksi: "akun", userId: "u-inc", incaso: null })).berubah, 1);
    // Blokir yang sudah lewat waktunya = akun aktif, jadi tetap bisa dikaitkan.
    await pool.query(`UPDATE "user" SET "banExpires" = now() - interval '1 day' WHERE id = 'u-inc'`);
    assert.ok((await panggil("u-admin", r.bagi)).akun.some((a: any) => a.id === "u-inc"));
    assert.deepEqual(toko(await panggil("u-inc", r.hasil)), ["C-1", "C-2", "C-9"]);
});
